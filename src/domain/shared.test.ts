import { describe, expect, it } from "vitest";
import { matchPlayers } from "./history";
import { freePlayers, liveMatches } from "./mix";
import { type Edit, type ScoreEdit, applyEdit, editsBetween, findMatch, lineupEdit, mayEdit, parseEdit } from "./shared";
import {
  activatePlayer,
  addMatchFromResting,
  addPlayers,
  addRound,
  createTournament,
  deactivatePlayer,
  removePlayer,
  reshuffleRound,
  seatResting,
  setScore,
  swapPlayers,
  updateSettings,
} from "./tournament";
import { seededRng } from "./rng";
import type { Format, Tournament } from "./types";

const start = (players = 8, courts = 2, rounds = 4, format: Format = "americano"): Tournament =>
  createTournament(
    {
      name: "Суббота",
      format,
      courts: Array.from({ length: courts }, (_, i) => `Корт ${i + 1}`),
      players: Array.from({ length: players }, (_, i) => ({ name: `Игрок ${i + 1}`, rating: 3.5 })),
      rounds,
    },
    seededRng(7),
  );

const scoreOf = (tournament: Tournament, round: number, match: number, score: [number, number] | null): ScoreEdit => {
  const target = tournament.rounds[round].matches[match];
  return { kind: "score", round, teams: target.teams, was: target.score, score };
};

const run = (tournament: Tournament, ...edits: Edit[]) =>
  edits.reduce((state, edit) => applyEdit(state, edit).tournament, tournament);

const scored = (tournament: Tournament) =>
  tournament.rounds.flatMap((round, index) =>
    round.matches.filter((match) => match.score).map((match) => `${index}:${match.teams.flat().join("+")}=${match.score!.join(":")}`),
  );

describe("общий ввод счёта", () => {
  it("сохраняет счёт двух кортов, внесённый одновременно с двух телефонов", () => {
    const seen = start();
    const result = run(seen, scoreOf(seen, 0, 0, [11, 7]), scoreOf(seen, 0, 1, [9, 11]));
    expect(result.rounds[0].matches.map((match) => match.score)).toEqual([[11, 7], [9, 11]]);
    expect(result.rev).toBe(seen.rev + 2);
  });

  it("не затирает чужой счёт того же матча, а сообщает о нём", () => {
    const seen = start();
    const first = run(seen, scoreOf(seen, 0, 0, [11, 7]));
    const { tournament, outcome } = applyEdit(first, scoreOf(seen, 0, 0, [11, 9]));
    expect(outcome).toEqual({ kind: "conflict", current: [11, 7] });
    expect(tournament).toBe(first);
    // Вносивший увидел чужой счёт и решил его заменить.
    expect(run(first, scoreOf(first, 0, 0, [11, 9])).rounds[0].matches[0].score).toEqual([11, 9]);
  });

  it("принимает повтор той же правки после обрыва связи и ничего не меняет", () => {
    const seen = start();
    const edit = scoreOf(seen, 0, 0, [11, 7]);
    const once = run(seen, edit);
    const twice = applyEdit(once, edit);
    expect(twice.outcome).toEqual({ kind: "applied", kept: [] });
    expect(twice.tournament).toBe(once);
  });

  it("не вносит счёт матча, которого в раунде больше нет", () => {
    const seen = start();
    const edit = scoreOf(seen, 1, 0, [11, 7]);
    const reshuffled = run(seen, { kind: "lineup", tournament: reshuffleRound(seen, 1, seededRng(99)) });
    expect(findMatch(reshuffled, 1, edit.teams)).toBeUndefined();
    expect(applyEdit(reshuffled, edit)).toEqual({ tournament: reshuffled, outcome: { kind: "no-match" } });
  });

  it("сохраняет счёт, внесённый, пока организатор менял состав без связи", () => {
    const seen = start(9);
    const played = run(seen, scoreOf(seen, 0, 0, [11, 7]), scoreOf(seen, 0, 1, [5, 11]));
    const offline = deactivatePlayer(seen, "p1", seededRng(3), 1).tournament;
    const { tournament, outcome } = applyEdit(played, { kind: "lineup", tournament: offline });
    expect(outcome).toEqual({ kind: "applied", kept: [] });
    expect(tournament.rounds[0].matches.map((match) => match.score)).toEqual([[11, 7], [5, 11]]);
    expect(tournament.players.find((player) => player.id === "p1")?.active).toBe(false);
    expect(tournament.rounds.slice(1)).toEqual(offline.rounds.slice(1));
  });

  it("оставляет прежним раунд, который сыграли по старому расписанию", () => {
    const seen = start();
    const played = run(seen, scoreOf(seen, 2, 0, [11, 4]));
    const redrawn = reshuffleRound(seen, 2, seededRng(99));
    const { tournament, outcome } = applyEdit(played, { kind: "lineup", tournament: redrawn });
    expect(outcome).toEqual({ kind: "applied", kept: [2] });
    expect(tournament.rounds[2]).toEqual(played.rounds[2]);
  });

  it("возвращает выбывшим удалённого игрока, если его матч успели сыграть", () => {
    const seen = start();
    const match = seen.rounds[0].matches[0];
    const gone = match.teams[0][0];
    const played = run(seen, scoreOf(seen, 0, 0, [11, 4]));
    const { tournament } = applyEdit(played, { kind: "lineup", tournament: removePlayer(seen, gone, seededRng(5), 0) });
    expect(scored(tournament)).toEqual(scored(played));
    expect(tournament.players.find((player) => player.id === gone)).toMatchObject({ active: false });
  });

  it("не берёт счёт из состава организатора и не теряет раунд со счётом при отмене его добавления", () => {
    const seen = start();
    const forged = setScore(seen, 0, 0, [11, 0]);
    expect(scored(run(seen, { kind: "lineup", tournament: forged }))).toEqual([]);

    const longer = run(seen, { kind: "lineup", tournament: addRound(seen, seededRng(4)) });
    const played = run(longer, scoreOf(longer, 4, 0, [11, 8]));
    // Отмена шлёт прежний состав без пятого раунда, но в пятом раунде уже есть счёт.
    expect(applyEdit(longer, { kind: "lineup", tournament: seen }).tournament.rounds).toHaveLength(4);
    const undone = applyEdit(played, { kind: "lineup", tournament: seen });
    expect(undone.tournament.rounds).toHaveLength(5);
    expect(undone.outcome).toEqual({ kind: "applied", kept: [4] });
  });

  it("сходится при любом порядке прихода: ни один счёт не теряется", () => {
    for (let seed = 0; seed < 200; seed++) {
      const rng = seededRng(seed);
      const seen = start(8 + (seed % 5), 2, 5);
      let server = seen;
      const accepted = new Map<string, string>();
      for (let step = 0; step < 12; step++) {
        // Телефон видит то случайно свежее, то устаревшее состояние.
        const view = rng() < 0.5 ? server : seen;
        const round = Math.floor(rng() * view.rounds.length);
        const count = view.rounds[round].matches.length;
        let edit: Edit;
        if (rng() < 0.6 && count > 0) edit = scoreOf(view, round, Math.floor(rng() * count), [11, Math.floor(rng() * 10)]);
        else if (rng() < 0.5) edit = { kind: "lineup", tournament: reshuffleRound(view, round, rng) };
        else edit = { kind: "lineup", tournament: deactivatePlayer(view, `p${1 + Math.floor(rng() * 8)}`, rng, round).tournament };
        const result = applyEdit(server, edit);
        server = result.tournament;
        if (edit.kind === "score" && result.outcome.kind === "applied")
          accepted.set(`${edit.round}:${edit.teams.flat().join("+")}`, edit.score!.join(":"));
        expect(new Set(scored(server))).toEqual(new Set([...accepted].map(([match, score]) => `${match}=${score}`)));
        for (const item of server.rounds) {
          const ids = item.matches.flatMap((match) => match.teams.flat());
          expect(new Set(ids).size).toBe(ids.length);
          expect(ids.every((id) => server.players.some((player) => player.id === id))).toBe(true);
        }
      }
    }
  });

  it("разрешает помощнику только счёт, а зрителю ничего", () => {
    const seen = start();
    const score = scoreOf(seen, 0, 0, [11, 7]);
    const lineup: Edit = { kind: "lineup", tournament: seen };
    expect([mayEdit("owner", score), mayEdit("owner", lineup)]).toEqual([true, true]);
    expect([mayEdit("scorer", score), mayEdit("scorer", lineup)]).toEqual([true, false]);
    expect([mayEdit("viewer", score), mayEdit("viewer", lineup)]).toEqual([false, false]);
  });

  it("отбрасывает повреждённые правки", () => {
    const seen = start();
    const good = scoreOf(seen, 0, 0, [11, 7]);
    expect(parseEdit(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseEdit(JSON.parse(JSON.stringify({ kind: "lineup", tournament: seen })))).toEqual({ kind: "lineup", tournament: seen });
    for (const bad of [
      null,
      "score",
      { ...good, round: -1 },
      { ...good, round: 0.5 },
      { ...good, score: [11] },
      { ...good, score: [11, 1000] },
      { ...good, score: ["11", 7] },
      { ...good, was: undefined },
      { ...good, teams: [["p1"], ["p2", "p3"]] },
      { kind: "lineup", tournament: { ...seen, players: [] } },
      { kind: "lineup", tournament: seen, seen: [["p1", "p2"]] },
      { kind: "end" },
    ])
      expect(parseEdit(bad)).toBeNull();
  });
});

describe("правки, внесённые, пока турнир отправлялся на сервер", () => {
  it.each(["americano", "mexicano", "mix"] as const)("доносят до сервера счёт и состав: %s", (format) => {
    const sent = start(17, 4, 4, format);
    let latest = run(sent, scoreOf(sent, 0, 0, [11, 7]), scoreOf(sent, 0, 1, [4, 11]));
    latest = addPlayers(latest, [{ name: "Опоздавший", rating: 3.5 }], seededRng(3), 0);
    const onServer = run(sent, ...editsBetween(sent, latest));
    expect(scored(onServer)).toEqual(scored(latest));
    expect(scored(onServer)).toHaveLength(2);
    expect({ ...onServer, rev: 0 }).toEqual({ ...latest, rev: 0 });
  });

  it("доносят счёт матча микса, который собрали уже после отправки", () => {
    const sent = start(17, 4, 4, "mix");
    let latest = run(sent, scoreOf(sent, 0, 0, [11, 7]), scoreOf(sent, 0, 1, [4, 11]));
    latest = run(latest, scoreOf(latest, 1, 0, [11, 5]));
    expect(scored(run(sent, ...editsBetween(sent, latest)))).toEqual(scored(latest));
    expect(scored(latest)).toHaveLength(3);
  });
});

describe("общий микс: состав от организатора и счёт с других телефонов", () => {
  const last = (tournament: Tournament) => tournament.rounds.length - 1;
  const live = (tournament: Tournament) => liveMatches(tournament).map((match) => match.teams);
  const courtOf = (tournament: Tournament, court: number) => liveMatches(tournament).find((match) => match.court === court)!;
  const finish = (tournament: Tournament, court: number): Tournament => {
    const match = courtOf(tournament, court);
    const round = tournament.rounds.findIndex((item) => item.matches.includes(match));
    return run(tournament, { kind: "score", round, teams: match.teams, was: null, score: [11, 8] });
  };
  const mix = (players = 17) => start(players, 4, 1, "mix");
  const rng = () => seededRng(5);

  it("матчи, собранные, пока организатор был без связи, остаются на кортах", () => {
    const seen = finish(mix(), 0);
    const server = finish(seen, 1);

    const { tournament } = applyEdit(server, lineupEdit(seen, updateSettings(seen, { name: "Финал" })));

    expect(tournament.name).toBe("Финал");
    expect(live(tournament)).toEqual(live(server));
    expect(scored(tournament)).toEqual(scored(server));
  });

  it("отмена снимает собранный действием матч, а собранные тем временем оставляет", () => {
    const before = finish(mix(), 0);
    const gathered = addMatchFromResting(before, last(before), rng());
    const server = finish(finish(run(before, lineupEdit(before, gathered)), 1), 2);

    const { tournament } = applyEdit(server, lineupEdit(gathered, before));

    const own = live(gathered).filter((teams) => !live(before).includes(teams));
    expect(live(tournament)).not.toEqual(expect.arrayContaining(own));
    for (const teams of live(server)) if (!own.some((other) => other.join() === teams.join())) expect(live(tournament)).toContainEqual(teams);
  });

  it("матчи, снятые после стёртого счёта, правка организатора не возвращает", () => {
    const one = finish(mix(), 0);
    const seen = finish(one, 1);
    const mistaken = seen.rounds[0].matches.find((match) => match.court === 1)!;
    const server = run(seen, { kind: "score", round: 0, teams: mistaken.teams, was: mistaken.score, score: null });

    const { tournament } = applyEdit(server, lineupEdit(seen, updateSettings(seen, { name: "Финал" })));

    expect(live(tournament)).toEqual(live(one));
  });

  it("замена в матче, который уже сыграли, не применяется, и организатор узнаёт об этом", () => {
    const seen = mix();
    const player = courtOf(seen, 0).teams[0][0];
    const swapped = swapPlayers(seen, last(seen), player, freePlayers(seen)[0].id);
    const server = finish(seen, 0);

    const { tournament, outcome } = applyEdit(server, lineupEdit(seen, swapped));

    expect(outcome).toEqual({ kind: "applied", kept: [0] });
    expect(scored(tournament)).toEqual(scored(server));
    expect(live(tournament)).toEqual(live(server));
  });

  it("если свободного поставили в матч, а его уже собрали в другой, остаётся замена организатора", () => {
    const seen = finish(mix(), 0);
    const server = finish(seen, 1);
    const spare = freePlayers(seen).find((player) => liveMatches(server).some((match) => matchPlayers(match).includes(player.id)))!.id;
    const playing = courtOf(seen, 3).teams[0][0];

    const { tournament } = applyEdit(server, lineupEdit(seen, swapPlayers(seen, last(seen), playing, spare)));

    expect(matchPlayers(courtOf(tournament, 3))).toContain(spare);
    const ids = liveMatches(tournament).flatMap(matchPlayers);
    expect(new Set(ids).size).toBe(ids.length);
    expect(liveMatches(tournament)).toHaveLength(4);
  });

  it("ни один счёт не теряется и никто не стоит на двух кортах при любом порядке правок", () => {
    for (let seed = 0; seed < 150; seed++) {
      const random = seededRng(seed);
      let server = start(9 + (seed % 12), 2 + (seed % 3), 1, "mix");
      let view = server;
      const accepted = new Map<string, string>();
      for (let step = 0; step < 25; step++) {
        // Телефон то обновляется, то работает с устаревшим состоянием.
        if (random() < 0.6) view = server;
        const matches = liveMatches(view);
        let edit: Edit;
        if (random() < 0.6 && matches.length > 0) {
          const match = matches[Math.floor(random() * matches.length)];
          const round = view.rounds.findIndex((item) => item.matches.includes(match));
          edit = { kind: "score", round, teams: match.teams, was: null, score: [11, Math.floor(random() * 10)] };
        } else {
          const id = `p${1 + Math.floor(random() * 9)}`;
          const active = view.players.find((player) => player.id === id)!.active;
          const other = `p${1 + Math.floor(random() * 9)}`;
          const changes = [
            () => reshuffleRound(view, last(view), random),
            () => swapPlayers(view, last(view), id, other),
            () => addMatchFromResting(view, last(view), random),
            () =>
              active
                ? deactivatePlayer(view, id, random, last(view)).tournament
                : seatResting(activatePlayer(view, id, random, last(view)), last(view), random),
            () => seatResting(addPlayers(view, [{ name: `Новый ${step}`, rating: 3.5 }], random, last(view)), last(view), random),
          ];
          const next = changes[Math.floor(random() * changes.length)]();
          edit = random() < 0.2 ? lineupEdit(next, view) : lineupEdit(view, next);
        }
        const result = applyEdit(server, edit);
        server = result.tournament;
        if (edit.kind === "score" && result.outcome.kind === "applied")
          accepted.set(`${edit.round}:${edit.teams.flat().join("+")}`, edit.score!.join(":"));

        expect(new Set(scored(server))).toEqual(new Set([...accepted].map(([match, score]) => `${match}=${score}`)));
        const onCourt = liveMatches(server);
        const ids = onCourt.flatMap(matchPlayers);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.every((playerId) => server.players.find((player) => player.id === playerId)?.active)).toBe(true);
        expect(parseEdit(JSON.parse(JSON.stringify({ kind: "lineup", tournament: server })))).toEqual({ kind: "lineup", tournament: server });
      }
    }
  });
});
