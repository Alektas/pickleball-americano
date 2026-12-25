import { describe, expect, it } from "vitest";
import { parseTournament } from "./parse";
import { matchPlayers, pairKey } from "./history";
import { seededRng } from "./rng";
import { createTournament, reshuffleRound, setScore, updatePlayer } from "./tournament";
import type { Format, Match, Tournament } from "./types";

const courts = (count: number) => Array.from({ length: count }, (_, i) => `Корт ${i + 1}`);

function start(format: Format, ratings: number[], courtCount: number, rounds: number, seed = 1): Tournament {
  return createTournament(
    {
      name: "Тест",
      format,
      courts: courts(courtCount),
      rounds,
      players: ratings.map((rating, index) => ({ name: `Игрок ${index + 1}`, rating })),
    },
    seededRng(seed),
  );
}

/** Восемь игроков с шагом рейтинга 0,25: от 4,50 до 2,75. */
const LADDER = [4.5, 4.25, 4, 3.75, 3.5, 3.25, 3, 2.75];

const ratingOf = (tournament: Tournament, id: string) => tournament.players.find((player) => player.id === id)!.rating;

/** Разница среднего рейтинга пар в матче. */
function gap(tournament: Tournament, match: Match): number {
  const [first, second] = match.teams.map((team) => (ratingOf(tournament, team[0]) + ratingOf(tournament, team[1])) / 2);
  return Math.abs(first - second);
}

const allMatches = (tournament: Tournament) => tournament.rounds.flatMap((round) => round.matches);

describe("микс: пары меняются, а силы пар в матче равны", () => {
  it("составляет все раунды сразу, как американо", () => {
    const tournament = start("mix", LADDER, 2, 7);

    expect(tournament.rounds).toHaveLength(7);
    expect(tournament.rounds.every((round) => round.matches.length === 2)).toBe(true);
  });

  it("первый раунд делит игроков на равные по сумме рейтингов пары", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const tournament = start("mix", LADDER, 2, 1, seed);

      for (const match of tournament.rounds[0].matches) expect(gap(tournament, match)).toBe(0);
    }
  });

  it("двое сильных не играют против двоих слабых, даже когда напарники уже повторяются", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const tournament = start("mix", [4.5, 4.5, 3, 3], 1, 8, seed);

      for (const match of allMatches(tournament)) expect(gap(tournament, match)).toBe(0);
    }
  });

  it("за семь раундов на восьмерых матчи остаются ровными, а напарники разными", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const tournament = start("mix", LADDER, 2, 7, seed);
      const gaps = allMatches(tournament).map((match) => gap(tournament, match));
      const partners = new Map<string, Set<string>>();
      const met = new Map<string, Set<string>>();
      for (const match of allMatches(tournament)) {
        for (const [a, b] of match.teams) {
          partners.set(a, (partners.get(a) ?? new Set()).add(b));
          partners.set(b, (partners.get(b) ?? new Set()).add(a));
        }
        for (const id of matchPlayers(match)) {
          const others = met.get(id) ?? new Set<string>();
          for (const other of matchPlayers(match)) if (other !== id) others.add(other);
          met.set(id, others);
        }
      }

      // Разница 0,25 среднего рейтинга пар — это ожидаемый счёт около 11:7.
      expect(Math.max(...gaps)).toBeLessThanOrEqual(0.25);
      for (const player of tournament.players) {
        expect(partners.get(player.id)!.size).toBeGreaterThanOrEqual(4);
        // Каждый встретился на корте с каждым: сильные и слабые не замыкаются в своих четвёрках.
        expect(met.get(player.id)!.size).toBe(7);
      }
    }
  });

  it("американо на тех же игроках рейтинг не учитывает", () => {
    const gaps = Array.from({ length: 30 }, (_, index) => start("americano", LADDER, 2, 7, index + 1)).flatMap(
      (tournament) => allMatches(tournament).map((match) => gap(tournament, match)),
    );

    expect(Math.max(...gaps)).toBeGreaterThan(0.5);
  });

  it("перемешивание раунда меняет пары и сохраняет равенство сил", () => {
    const tournament = start("mix", LADDER, 2, 3);
    const before = tournament.rounds[1].matches.flatMap((match) => match.teams.map(([a, b]) => pairKey(a, b)));

    const next = reshuffleRound(tournament, 1, seededRng(5));

    const after = next.rounds[1].matches.flatMap((match) => match.teams.map(([a, b]) => pairKey(a, b)));
    expect(after.some((key) => !before.includes(key))).toBe(true);
    for (const match of next.rounds[1].matches) expect(gap(next, match)).toBeLessThanOrEqual(0.25);
  });
});

describe("микс: смена рейтинга посреди турнира", () => {
  /** Четверо: по стартовому рейтингу все равны, поэтому любые пары считаются ровными. */
  const equal = () => start("mix", [3.5, 3.5, 3.5, 3.5], 1, 6);

  it("раунды после текущего без счёта составляются заново по новому рейтингу", () => {
    const tournament = setScore(equal(), 0, 0, [11, 5]);

    // Двое оказались заметно сильнее двух других.
    const stronger = updatePlayer(tournament, "p1", { rating: 4.5 }, seededRng(2), 0);
    const next = updatePlayer(stronger, "p2", { rating: 4.5 }, seededRng(3), 0);

    expect(next.rounds[0]).toEqual(tournament.rounds[0]);
    for (const round of next.rounds.slice(1)) {
      for (const match of round.matches) {
        const together = match.teams.some((team) => team.includes("p1") && team.includes("p2"));
        expect(together).toBe(false);
      }
    }
  });

  it("смена имени раунды не трогает", () => {
    const tournament = equal();

    const next = updatePlayer(tournament, "p1", { name: "Новое имя" }, seededRng(2), 0);

    expect(next.rounds).toEqual(tournament.rounds);
  });

  it("в американо смена рейтинга раунды не трогает", () => {
    const tournament = start("americano", [3.5, 3.5, 3.5, 3.5], 1, 6);

    const next = updatePlayer(tournament, "p1", { rating: 4.5 }, seededRng(2), 0);

    expect(next.rounds).toEqual(tournament.rounds);
  });
});

describe("микс: сохранённые данные", () => {
  it("турнир формата микс читается как микс", () => {
    const tournament = start("mix", LADDER, 2, 2);

    expect(parseTournament(JSON.parse(JSON.stringify(tournament)))).toEqual(tournament);
  });

  it("турнир с неизвестным форматом открывается как американо", () => {
    const tournament = start("mix", LADDER, 2, 2);

    expect(parseTournament({ ...tournament, format: "что-то новое" })?.format).toBe("americano");
  });
});
