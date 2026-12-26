import { describe, expect, it } from "vitest";
import { type Edit, type ScoreEdit, applyEdit, findMatch, mayEdit, parseEdit } from "./shared";
import { addRound, createTournament, deactivatePlayer, removePlayer, reshuffleRound, setScore } from "./tournament";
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

  it.each(["americano", "mix"] as const)("%s сходится при любом порядке прихода: ни один счёт не теряется", (format) => {
    for (let seed = 0; seed < 200; seed++) {
      const rng = seededRng(seed);
      const seen = start(8 + (seed % 5), 2, 5, format);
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
      { kind: "end" },
    ])
      expect(parseEdit(bad)).toBeNull();
  });
});
