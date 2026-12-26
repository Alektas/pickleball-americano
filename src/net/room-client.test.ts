import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seededRng } from "../domain/rng";
import { liveMatches } from "../domain/mix";
import { type ClientMessage, type Edit, type RoomRole, type ScoreEdit, applyEdit, lineupEdit } from "../domain/shared";
import { addMatchFromResting, createTournament, reshuffleRound, updateSettings } from "../domain/tournament";
import type { Tournament } from "../domain/types";
import { RoomClient, type RoomSession, joinRoom, parseSession } from "./room-client";

const tournament = createTournament(
  {
    name: "Суббота",
    format: "americano",
    courts: ["Корт 1", "Корт 2"],
    players: Array.from({ length: 8 }, (_, i) => ({ name: `Игрок ${i + 1}`, rating: 3.5 })),
    rounds: 3,
  },
  seededRng(1),
);

/** Сервер в памяти с теми же правилами; связь с ним можно оборвать, как в телефоне. */
class FakeServer {
  state: Tournament = tournament;
  reachable = true;
  /** Соединение живо, но ответы не приходят: так выглядит телефон, который вышел из зоны Wi-Fi. */
  mute = false;
  readonly sockets: FakeSocket[] = [];
  readonly received: ClientMessage[] = [];

  open = (): WebSocket => {
    const socket = new FakeSocket(this);
    this.sockets.push(socket);
    return socket as unknown as WebSocket;
  };

  change(edit: Edit) {
    this.state = applyEdit(this.state, edit).tournament;
    for (const socket of this.sockets) socket.deliver({ type: "state", tournament: this.state });
  }
}

class FakeSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  private open = false;

  constructor(private readonly server: FakeServer) {
    setTimeout(() => {
      this.open = server.reachable;
      if (this.open) this.onopen?.();
      else this.onclose?.();
    }, 10);
  }

  deliver(message: unknown) {
    if (this.open && !this.server.mute) setTimeout(() => this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) }), 10);
  }

  send(text: string) {
    if (text === "ping") return this.deliver("pong");
    const message = JSON.parse(text) as ClientMessage;
    if (!this.open || !this.server.reachable) return;
    this.server.received.push(message);
    if (message.type === "hello") this.deliver({ type: "welcome", role: "scorer" satisfies RoomRole, tournament: this.server.state });
    if (message.type !== "edit") return;
    const { tournament: next, outcome } = applyEdit(this.server.state, message.edit);
    this.server.state = next;
    this.deliver({ type: "done", id: message.id, outcome, tournament: next });
  }

  close() {
    this.open = false;
  }

  break() {
    this.open = false;
    this.onclose?.();
  }
}

const score = (view: Tournament, match: number, value: [number, number] | null, round = 0): ScoreEdit => {
  const target = view.rounds[round].matches[match];
  return { kind: "score", round, teams: target.teams, was: target.score, score: value };
};

const scores = (view: Tournament) => view.rounds[0].matches.map((match) => match.score);

function setup(server: FakeServer, session: Partial<RoomSession> = {}) {
  const hooks = { onChange: vi.fn(), onGone: vi.fn(), onKept: vi.fn() };
  const client = new RoomClient(
    { id: "room", key: "key", role: "scorer", server: tournament, queue: [], ...session },
    hooks,
    server.open,
  );
  client.start();
  return { client, hooks };
}

const sentEdits = (server: FakeServer) => server.received.filter((message) => message.type === "edit");

describe("соединение с общим турниром", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("показывает счёт сразу и подтверждает его ответом сервера", async () => {
    const server = new FakeServer();
    const { client } = setup(server);
    await vi.advanceTimersByTimeAsync(50);
    expect(client.online).toBe(true);
    client.edit(score(client.view, 0, [11, 7]));
    expect(scores(client.view)[0]).toEqual([11, 7]);
    expect(client.pending).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(client.pending).toHaveLength(0);
    expect(scores(server.state)[0]).toEqual([11, 7]);
    client.stop();
  });

  it("досылает счёт, внесённый без связи, и не теряет чужой", async () => {
    const server = new FakeServer();
    server.reachable = false;
    const { client } = setup(server);
    await vi.advanceTimersByTimeAsync(50);
    expect(client.online).toBe(false);
    client.edit(score(client.view, 0, [11, 7]));
    server.state = applyEdit(server.state, score(tournament, 1, [3, 11])).tournament;
    server.reachable = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.online).toBe(true);
    expect(scores(server.state)).toEqual([[11, 7], [3, 11]]);
    expect(scores(client.view)).toEqual([[11, 7], [3, 11]]);
    client.stop();
  });

  it("переживает закрытие вкладки с неотправленным счётом", async () => {
    const server = new FakeServer();
    server.reachable = false;
    const { client } = setup(server);
    client.edit(score(client.view, 0, [11, 7]));
    client.stop();
    const restored = parseSession(JSON.stringify(client.session))!;
    expect(restored).toEqual(JSON.parse(JSON.stringify(client.session)));
    server.reachable = true;
    const { client: next } = setup(server, restored);
    expect(scores(next.view)[0]).toEqual([11, 7]);
    await vi.advanceTimersByTimeAsync(100);
    expect(scores(server.state)[0]).toEqual([11, 7]);
    next.stop();
  });

  it("повторяет правку, если ответ потерялся, и не вносит её дважды", async () => {
    const server = new FakeServer();
    const { client } = setup(server);
    await vi.advanceTimersByTimeAsync(50);
    server.mute = true;
    client.edit(score(client.view, 0, [11, 7]));
    await vi.advanceTimersByTimeAsync(8100);
    expect(client.online).toBe(false);
    expect(client.pending).toHaveLength(1);
    server.mute = false;
    await vi.advanceTimersByTimeAsync(3000);
    expect(client.pending).toHaveLength(0);
    expect(client.refused).toBeUndefined();
    expect(sentEdits(server)).toHaveLength(2);
    expect(server.state.rev).toBe(tournament.rev + 1);
    client.stop();
  });

  it("спрашивает, если матч успели внести с другим счётом", async () => {
    const server = new FakeServer();
    server.reachable = false;
    const { client } = setup(server);
    client.edit(score(client.view, 0, [11, 9]));
    server.state = applyEdit(server.state, score(tournament, 0, [11, 7])).tournament;
    server.reachable = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.refused?.refused).toEqual({ kind: "conflict", current: [11, 7] });
    expect(scores(client.view)[0]).toEqual([11, 7]);

    client.settle(client.refused!.id, true);
    await vi.advanceTimersByTimeAsync(100);
    expect(client.refused).toBeUndefined();
    expect(scores(server.state)[0]).toEqual([11, 9]);
    client.stop();
  });

  it("сообщает, что матча больше нет, и продолжает отправлять остальное", async () => {
    const server = new FakeServer();
    server.reachable = false;
    const { client } = setup(server);
    client.edit(score(client.view, 0, [11, 9], 1));
    client.edit(score(client.view, 0, [11, 2]));
    server.state = applyEdit(server.state, { kind: "lineup", tournament: reshuffleRound(tournament, 1, seededRng(9)) }).tournament;
    server.reachable = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.refused?.refused).toEqual({ kind: "no-match" });
    expect(scores(server.state)[0]).toEqual([11, 2]);
    client.settle(client.refused!.id, false);
    expect(client.session.queue).toEqual([]);
    client.stop();
  });

  it("сливает правки одного матча и набор названия по букве, пока нет связи", async () => {
    const server = new FakeServer();
    server.reachable = false;
    const { client } = setup(server, { role: "owner" });
    client.edit(score(client.view, 0, [11, 7]));
    client.edit(score(client.view, 1, [2, 11]));
    client.edit(score(client.view, 0, [11, 8]));
    for (const name of ["В", "Во", "Вос"]) client.edit({ kind: "lineup", tournament: updateSettings(client.view, { name }) });
    expect(client.session.queue).toHaveLength(3);
    server.reachable = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(server.state.name).toBe("Вос");
    expect(scores(server.state)).toEqual([[11, 8], [2, 11]]);
    client.stop();
  });

  it("в миксе не теряет матч, собранный без связи, когда следом меняют что-то ещё", async () => {
    const mix = createTournament(
      { name: "Микс", format: "mix", courts: ["1", "2", "3", "4"], rounds: 1, players: Array.from({ length: 17 }, (_, i) => ({ name: `Игрок ${i + 1}`, rating: 3.5 })) },
      seededRng(1),
    );
    const server = new FakeServer();
    server.state = mix;
    server.reachable = false;
    const { client } = setup(server, { role: "owner", server: mix });
    client.edit(score(client.view, 0, [11, 7]));
    client.edit(lineupEdit(client.view, addMatchFromResting(client.view, 0, seededRng(2))));
    const gathered = liveMatches(client.view).map((match) => match.teams);
    client.edit(lineupEdit(client.view, updateSettings(client.view, { name: "Финал" })));
    expect(gathered).toHaveLength(4);
    server.reachable = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(server.state.name).toBe("Финал");
    expect(liveMatches(server.state).map((match) => match.teams)).toEqual(gathered);
    client.stop();
  });

  it("показывает чужие правки и переподключается после обрыва", async () => {
    const server = new FakeServer();
    const { client } = setup(server);
    await vi.advanceTimersByTimeAsync(50);
    server.change(score(tournament, 1, [5, 11]));
    await vi.advanceTimersByTimeAsync(20);
    expect(scores(client.view)[1]).toEqual([5, 11]);
    server.sockets[0].break();
    expect(client.online).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(client.online).toBe(true);
    client.stop();
    const opened = server.sockets.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(server.sockets).toHaveLength(opened);
  });

  it("замечает соединение, которое молча умерло, пока телефон спал", async () => {
    const server = new FakeServer();
    const { client } = setup(server);
    await vi.advanceTimersByTimeAsync(50);
    server.mute = true;
    client.wake();
    await vi.advanceTimersByTimeAsync(3100);
    expect(client.online).toBe(false);
    server.mute = false;
    client.wake();
    await vi.advanceTimersByTimeAsync(50);
    expect(client.online).toBe(true);
    client.stop();
  });

  it("останавливается, когда турнира на сервере больше нет", async () => {
    const server = new FakeServer();
    const { client, hooks } = setup(server);
    await vi.advanceTimersByTimeAsync(50);
    server.sockets[0].deliver({ type: "gone" });
    await vi.advanceTimersByTimeAsync(20);
    expect(hooks.onGone).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60000);
    expect(server.sockets).toHaveLength(1);
  });

  it("открывает турнир по ссылке или говорит, что связи нет", async () => {
    const server = new FakeServer();
    const opened = joinRoom("room", "key", server.open);
    await vi.advanceTimersByTimeAsync(50);
    expect(await opened).toEqual({ id: "room", key: "key", role: "scorer", server: tournament, queue: [] });
    server.reachable = false;
    const failed = joinRoom("room", "key", server.open);
    await vi.advanceTimersByTimeAsync(50);
    expect(await failed).toBe("offline");
  });
});
