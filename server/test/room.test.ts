import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { liveMatches } from "../../src/domain/mix";
import { parseTournament } from "../../src/domain/parse";
import { seededRng } from "../../src/domain/rng";
import { type ClientMessage, type NewRoom, PING, PONG, type ScoreEdit, type ServerMessage, applyEdit } from "../../src/domain/shared";
import { createTournament, deactivatePlayer } from "../../src/domain/tournament";
import type { Format, Tournament } from "../../src/domain/types";
import type { Env } from "../src/env";

const ORIGIN = "https://alektas.github.io";

const start = (format: Format): Tournament =>
  createTournament(
    {
      name: "Суббота",
      format,
      courts: ["Корт 1", "Корт 2"],
      players: Array.from({ length: 9 }, (_, i) => ({ name: `Игрок ${i + 1}`, rating: 3 + i / 10 })),
      rounds: 4,
    },
    seededRng(1),
  );

const tournament = start("americano");

const scoreEdit = (match: number, was: ScoreEdit["was"], score: ScoreEdit["score"], round = 0, from = tournament): ScoreEdit => ({
  kind: "score",
  round,
  teams: from.rounds[round].matches[match].teams,
  was,
  score,
});

/** Телефон: складывает пришедшие сообщения в очередь и отдаёт их по одному. */
class Phone {
  private readonly inbox: Array<ServerMessage | string> = [];
  private waiting: Array<() => void> = [];
  closed: number | null = null;

  private constructor(readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const text = String(event.data);
      this.inbox.push(text.startsWith("{") ? (JSON.parse(text) as ServerMessage) : text);
      this.wake();
    });
    socket.addEventListener("close", (event) => {
      this.closed = event.code;
      this.wake();
    });
  }

  static async open(base: URL, id: string, key?: string): Promise<Phone> {
    const url = new URL(`/rooms/${id}`, base);
    url.protocol = "ws:";
    // Второй аргумент с заголовками понимает WebSocket из Node.js; браузер ставит Origin сам.
    const socket = new WebSocket(url, { headers: { Origin: ORIGIN } } as unknown as string[]);
    const phone = new Phone(socket);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", () => reject(new Error("соединение не открылось")));
    });
    if (key !== undefined) phone.say({ type: "hello", key });
    return phone;
  }

  private wake() {
    for (const resolve of this.waiting.splice(0)) resolve();
  }

  say(message: ClientMessage) {
    this.socket.send(JSON.stringify(message));
  }

  async next(): Promise<ServerMessage | string> {
    const deadline = Date.now() + 5000;
    while (this.inbox.length === 0) {
      if (Date.now() > deadline) throw new Error("сообщение не пришло");
      await Promise.race([new Promise<void>((resolve) => this.waiting.push(resolve)), new Promise((r) => setTimeout(r, 200))]);
    }
    return this.inbox.shift()!;
  }

  async closing(): Promise<number> {
    const deadline = Date.now() + 5000;
    while (this.closed === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    return this.closed ?? -1;
  }
}

const harness = (vars: Record<string, string> = {}) =>
  createTestHarness({ root: new URL("..", import.meta.url).pathname, workers: [{ configPath: "./wrangler.jsonc", vars }] });

const create = (base: URL, body: string = JSON.stringify(tournament), origin = ORIGIN) =>
  fetch(new URL("/rooms", base), { method: "POST", body, headers: { Origin: origin, "Content-Type": "application/json" } });

describe("сервер общего ввода счёта", () => {
  const server = harness();
  let base: URL;
  let room: NewRoom;

  beforeAll(async () => {
    base = (await server.listen()).url;
    room = (await (await create(base)).json()) as NewRoom;
  });
  afterAll(() => server.close());

  it("узнаёт роль по ключу и отдаёт турнир", async () => {
    for (const role of ["owner", "scorer", "viewer"] as const) {
      const phone = await Phone.open(base, room.id, room.keys[role]);
      expect(await phone.next()).toEqual({ type: "welcome", role, tournament });
      phone.socket.close();
    }
  });

  it("сохраняет счёт двух кортов, отправленный одновременно, и показывает его всем", async () => {
    const own = (await (await create(base)).json()) as NewRoom;
    const [first, second, watcher] = await Promise.all([
      Phone.open(base, own.id, own.keys.scorer),
      Phone.open(base, own.id, own.keys.scorer),
      Phone.open(base, own.id, own.keys.viewer),
    ]);
    await Promise.all([first.next(), second.next(), watcher.next()]);
    first.say({ type: "edit", id: "a", edit: scoreEdit(0, null, [11, 7]) });
    second.say({ type: "edit", id: "b", edit: scoreEdit(1, null, [4, 11]) });
    await watcher.next();
    const seen = (await watcher.next()) as Extract<ServerMessage, { type: "state" }>;
    expect(seen.type).toBe("state");
    expect(seen.tournament.rounds[0].matches.map((match) => match.score)).toEqual([[11, 7], [4, 11]]);

    // Второй счёт того же матча не затирает первый.
    second.say({ type: "edit", id: "c", edit: scoreEdit(0, null, [11, 9]) });
    let answer = await second.next();
    while (typeof answer === "string" || answer.type !== "done" || answer.id !== "c") answer = await second.next();
    expect(answer.outcome).toEqual({ kind: "conflict", current: [11, 7] });

    // Телефон, который подключился заново, видит то же самое.
    const late = await Phone.open(base, own.id, own.keys.viewer);
    expect(await late.next()).toMatchObject({ type: "welcome", tournament: seen.tournament });
    for (const phone of [first, second, watcher, late]) phone.socket.close();
  });

  it("не теряет ни одного счёта, когда десять телефонов вносят их разом", async () => {
    const own = (await (await create(base)).json()) as NewRoom;
    const phones = await Promise.all(Array.from({ length: 10 }, () => Phone.open(base, own.id, own.keys.scorer)));
    await Promise.all(phones.map((phone) => phone.next()));
    const matches = tournament.rounds.flatMap((round, r) => round.matches.map((_, m) => [r, m] as const));
    matches.forEach(([r, m], index) => phones[index % 10].say({ type: "edit", id: `e${index}`, edit: scoreEdit(m, null, [11, index % 10], r) }));
    await new Promise((resolve) => setTimeout(resolve, 700));
    const late = await Phone.open(base, own.id, own.keys.viewer);
    const welcome = (await late.next()) as Extract<ServerMessage, { type: "welcome" }>;
    expect(welcome.tournament.rounds.flatMap((round) => round.matches.map((match) => match.score))).toEqual(
      matches.map((_, index) => [11, index % 10]),
    );
    for (const phone of [...phones, late]) phone.socket.close();
  });

  it("в миксе после счёта рассылает новые матчи такими же, какими их собрал телефон", async () => {
    const mix = start("mix");
    const edits = [scoreEdit(0, null, [11, 2], 0, mix), scoreEdit(1, null, [3, 11], 0, mix)];
    const onPhone = edits.reduce((state, edit) => applyEdit(state, edit).tournament, mix);
    expect(liveMatches(onPhone)).toHaveLength(2);

    const own = (await (await create(base, JSON.stringify(mix))).json()) as NewRoom;
    const scorer = await Phone.open(base, own.id, own.keys.scorer);
    const viewer = await Phone.open(base, own.id, own.keys.viewer);
    await Promise.all([scorer.next(), viewer.next()]);
    edits.forEach((edit, index) => scorer.say({ type: "edit", id: `m${index}`, edit }));
    await viewer.next();
    expect(await viewer.next()).toEqual({ type: "state", tournament: onPhone });
    for (const phone of [scorer, viewer]) phone.socket.close();
  });

  it("микс с расписанием наперёд, сохранённый прежней версией, продолжает без расписания", async () => {
    const { stopped: _, ...old } = { ...start("americano"), format: "mix" as const };
    const env = await server.getWorker<Env>().getEnv();
    const keys = { owner: "o", scorer: "s", viewer: "v" };
    await env.ROOMS.getByName("staryymiks").create(keys, old as Tournament);

    const scorer = await Phone.open(base, "staryymiks", keys.scorer);
    const welcome = (await scorer.next()) as Extract<ServerMessage, { type: "welcome" }>;
    expect(welcome.tournament).toEqual(parseTournament(old));
    expect(welcome.tournament.rounds).toEqual(old.rounds.slice(0, 1));

    const edits = [scoreEdit(0, null, [11, 2], 0, old as Tournament), scoreEdit(1, null, [3, 11], 0, old as Tournament)];
    edits.forEach((edit, index) => scorer.say({ type: "edit", id: `s${index}`, edit }));
    await scorer.next();
    const { tournament: after } = (await scorer.next()) as Extract<ServerMessage, { type: "done" }>;
    expect(after).toEqual(edits.reduce((state, edit) => applyEdit(state, edit).tournament, welcome.tournament));
    expect(liveMatches(after)).toHaveLength(2);
    scorer.socket.close();
  });

  it("не принимает состав от помощника, счёт от зрителя и чужой турнир", async () => {
    const scorer = await Phone.open(base, room.id, room.keys.scorer);
    const viewer = await Phone.open(base, room.id, room.keys.viewer);
    const owner = await Phone.open(base, room.id, room.keys.owner);
    await Promise.all([scorer.next(), viewer.next(), owner.next()]);
    const lineup = deactivatePlayer(tournament, "p1", seededRng(2), 0).tournament;
    const refused = { type: "done", outcome: { kind: "no-match" }, tournament };

    scorer.say({ type: "edit", id: "1", edit: { kind: "lineup", tournament: lineup } });
    expect(await scorer.next()).toEqual({ ...refused, id: "1" });
    viewer.say({ type: "edit", id: "2", edit: scoreEdit(0, null, [11, 0]) });
    expect(await viewer.next()).toEqual({ ...refused, id: "2" });
    owner.say({ type: "edit", id: "3", edit: { kind: "lineup", tournament: { ...lineup, id: "chuzhoy" } } });
    expect(await owner.next()).toEqual({ ...refused, id: "3" });
    owner.say({ type: "edit", id: "4", edit: { kind: "lineup", tournament: lineup } });
    expect(await owner.next()).toMatchObject({ id: "4", outcome: { kind: "applied" }, tournament: { players: lineup.players } });
    expect(await viewer.next()).toMatchObject({ type: "state", tournament: { players: lineup.players } });
    scorer.say({ type: "end" });
    scorer.socket.send(PING);
    // Рассылка состава, затем ответ на проверку связи: турнир помощник не закрыл.
    expect(await scorer.next()).toMatchObject({ type: "state" });
    expect(await scorer.next()).toBe(PONG);
    for (const phone of [scorer, viewer, owner]) phone.socket.close();
  });

  it("закрывает соединение при неверном ключе, неизвестном турнире и правке без ключа", async () => {
    const stranger = await Phone.open(base, room.id, "nepravilnyy");
    expect(await stranger.next()).toEqual({ type: "gone" });
    expect(await stranger.closing()).toBe(4404);
    const lost = await Phone.open(base, "aaaaaaaaaa", room.keys.owner);
    expect(await lost.next()).toEqual({ type: "gone" });
    const silent = await Phone.open(base, room.id);
    silent.say({ type: "edit", id: "1", edit: scoreEdit(0, null, [11, 0]) });
    expect(await silent.closing()).toBe(4400);
  });

  it("стирает турнир, когда организатор выключает общий ввод", async () => {
    const own = (await (await create(base)).json()) as NewRoom;
    const owner = await Phone.open(base, own.id, own.keys.owner);
    const viewer = await Phone.open(base, own.id, own.keys.viewer);
    await Promise.all([owner.next(), viewer.next()]);
    owner.say({ type: "end" });
    expect(await viewer.next()).toEqual({ type: "gone" });
    expect(await owner.next()).toEqual({ type: "gone" });
    const late = await Phone.open(base, own.id, own.keys.viewer);
    expect(await late.next()).toEqual({ type: "gone" });
  });

  it("отвечает только своему сайту и не принимает повреждённый турнир", async () => {
    expect((await create(base, JSON.stringify(tournament), "https://example.com")).status).toBe(403);
    expect((await create(base, "{")).status).toBe(400);
    expect((await create(base, JSON.stringify({ ...tournament, players: [] }))).status).toBe(400);
    expect((await create(base, JSON.stringify({ ...tournament, name: "я".repeat(200_000) }))).status).toBe(413);
    const preflight = await fetch(new URL("/rooms", base), { method: "OPTIONS", headers: { Origin: ORIGIN } });
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });
});

describe("срок хранения и частота", () => {
  it("удаляет турнир по истечении срока и отсчитывает срок от последней правки", async () => {
    const server = harness({ KEEP_MS: "2500" });
    try {
      const base = (await server.listen()).url;
      const own = (await (await create(base)).json()) as NewRoom;
      const phone = await Phone.open(base, own.id, own.keys.scorer);
      await phone.next();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      phone.say({ type: "edit", id: "a", edit: scoreEdit(0, null, [11, 7]) });
      expect(await phone.next()).toMatchObject({ type: "done" });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      phone.socket.send(PING);
      expect(await phone.next()).toBe(PONG);
      expect(await phone.next()).toEqual({ type: "gone" });
      // Проверка частоты на том же сервере: одиннадцатый турнир за минуту не создаётся.
      const statuses: number[] = [];
      for (let index = 0; index < 11; index++) statuses.push((await create(base)).status);
      expect(statuses).toContain(429);
    } finally {
      await server.close();
    }
  });
});
