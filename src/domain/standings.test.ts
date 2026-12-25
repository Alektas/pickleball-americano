import { describe, expect, it } from "vitest";
import { decideLink, decodeShare, encodeShare, parseSaved } from "./codec";
import { parseTournament } from "./parse";
import { seededRng } from "./rng";
import { standings } from "./standings";
import { addRound, createTournament, setScore } from "./tournament";
import type { Tournament } from "./types";

function fourPlayers(): Tournament {
  const tournament = createTournament(
    {
      name: "Тест",
      format: "americano",
      courts: ["Корт 1"],
      rounds: 1,
      players: ["Аня", "Борис", "Вика", "Гена"].map((name) => ({ name, rating: 3.5 })),
    },
    seededRng(1),
  );
  // Фиксированные пары, чтобы ожидания не зависели от жеребьёвки.
  return {
    ...tournament,
    rounds: [
      { matches: [{ court: 0, teams: [["p1", "p2"], ["p3", "p4"]], score: [11, 7] }] },
      { matches: [{ court: 0, teams: [["p1", "p3"], ["p2", "p4"]], score: [9, 11] }] },
      { matches: [{ court: 0, teams: [["p1", "p4"], ["p2", "p3"]], score: null }] },
    ],
  };
}

describe("таблица турнира", () => {
  it("считает очки, победы и разницу только по матчам со счётом", () => {
    const table = standings(fourPlayers(), "points");

    expect(table.map((row) => [row.player.name, row.games, row.wins, row.pointsFor, row.diff])).toEqual([
      ["Борис", 2, 2, 22, 6],
      ["Аня", 2, 1, 20, 2],
      ["Гена", 2, 1, 18, -2],
      ["Вика", 2, 0, 16, -6],
    ]);
    expect(table.map((row) => row.place)).toEqual([1, 2, 3, 4]);
  });

  it("при полном равенстве игроки делят место", () => {
    const tournament = { ...fourPlayers(), rounds: fourPlayers().rounds.slice(0, 1) };
    expect(standings(tournament, "points").map((row) => row.place)).toEqual([1, 1, 3, 3]);
  });

  it("по среднему за матч опоздавший сравнивается с остальными на равных", () => {
    const base = fourPlayers();
    const tournament: Tournament = {
      ...base,
      players: [...base.players, { id: "p5", name: "Дима", active: true, credit: 2, rating: 3.5 }],
      rounds: [...base.rounds.slice(0, 2), { matches: [{ court: 0, teams: [["p5", "p1"], ["p2", "p3"]], score: [15, 3] }] }],
    };

    expect(standings(tournament, "points")[0].player.name).toBe("Аня");
    expect(standings(tournament, "average")[0].player.name).toBe("Дима");
  });
});

describe("сохранение и ссылка", () => {
  const played = (): Tournament => {
    const rng = seededRng(2);
    const tournament = createTournament(
      {
        name: "Суббота",
        format: "mexicano",
        courts: ["Корт 1", "Корт 2"],
        rounds: 1,
        players: ["Аня", "Борис", "Вика", "Гена", "Дима", "Егор", "Жанна", "Зоя", "Илья"].map((name, index) => ({
          name,
          rating: 2.5 + index * 0.25,
        })),
      },
      rng,
    );
    return addRound(setScore(tournament, 0, 0, [12, 9]), rng);
  };

  it("турнир переживает сохранение и чтение", () => {
    const tournament = played();
    const text = JSON.stringify({ role: "owner", tournament });
    expect(parseSaved(text)).toEqual({ role: "owner", tournament });
  });

  it("турнир переживает упаковку в ссылку", async () => {
    const tournament = played();
    const packed = await encodeShare(tournament);
    expect(packed).toMatch(/^[01][A-Za-z0-9_-]+$/);
    expect(await decodeShare(packed)).toEqual(tournament);
  });

  it("повреждённые данные не превращаются в турнир", async () => {
    const tournament = played();
    const unknownPlayer = structuredClone(tournament);
    unknownPlayer.rounds[0].matches[0].teams[0][0] = "p99";

    expect(parseTournament(unknownPlayer)).toBeNull();
    expect(parseTournament({ ...tournament, courts: [] })).toBeNull();
    expect(parseTournament({ ...tournament, rev: -1 })).toBeNull();
    expect(parseSaved("{не json")).toBeNull();
    expect(await decodeShare("1@@@")).toBeNull();
  });

  it("турнир, сохранённый до появления мексикано и рейтингов, читается как американо", () => {
    const { format: _format, ratingScale: _scale, ...old } = played();
    const legacy = {
      ...old,
      scoring: { mode: "total", points: 21 },
      players: old.players.map(({ rating: _rating, ...player }) => player),
    };

    const parsed = parseTournament(legacy);

    expect(parsed?.format).toBe("americano");
    expect(parsed?.players.every((player) => player.rating === 3.5)).toBe(true);
    expect(parsed?.rounds).toEqual(old.rounds);
  });

  it("уровни прежней шкалы от 1 до 5 переводятся в рейтинг, а рейтинг новой шкалы не меняется", () => {
    const tournament = played();
    const { ratingScale: _scale, ...unmarked } = tournament;
    const legacy = { ...unmarked, players: tournament.players.map((player, index) => ({ ...player, rating: 1 + (index % 5) })) };

    expect(parseTournament(legacy)?.players.slice(0, 5).map((player) => player.rating)).toEqual([2.5, 3, 3.5, 4, 4.5]);
    expect(parseTournament(tournament)?.players.map((player) => player.rating)).toEqual(
      tournament.players.map((player) => player.rating),
    );
  });

  it("ссылка не заменяет молча турнир, который ведётся на устройстве", () => {
    const tournament = played();
    const newer = { ...tournament, rev: tournament.rev + 3 };
    const other = { ...tournament, id: "other" };

    expect(decideLink(null, tournament)).toBe("open-as-viewer");
    expect(decideLink({ role: "viewer", tournament }, newer)).toBe("open-as-viewer");
    expect(decideLink({ role: "owner", tournament: newer }, tournament)).toBe("ignore-older");
    expect(decideLink({ role: "owner", tournament }, newer)).toBe("ask-replace");
    expect(decideLink({ role: "owner", tournament }, other)).toBe("ask-replace");
  });
});
