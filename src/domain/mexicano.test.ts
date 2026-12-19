import { describe, expect, it } from "vitest";
import { matchPlayers } from "./history";
import { currentRatings } from "./rating";
import { seededRng } from "./rng";
import { addPlayers, addRound, createTournament, reshuffleRound, setScore } from "./tournament";
import type { Match, Tournament } from "./types";

const courts = (count: number) => Array.from({ length: count }, (_, i) => `Корт ${i + 1}`);

function mexicano(ratings: number[], courtCount: number, seed = 1): Tournament {
  return createTournament(
    {
      name: "Тест",
      format: "mexicano",
      courts: courts(courtCount),
      rounds: 8,
      players: ratings.map((rating, index) => ({ name: `Игрок ${index + 1}`, rating })),
    },
    seededRng(seed),
  );
}

const pairs = (match: Match) => match.teams.map((team) => [...team].sort());
const last = (tournament: Tournament) => tournament.rounds[tournament.rounds.length - 1].matches;

/** Ставит раунду заданные матчи и счёт, чтобы ожидания не зависели от жеребьёвки. */
function withRound(tournament: Tournament, matches: Match[]): Tournament {
  return { ...tournament, rounds: [...tournament.rounds.slice(0, -1), { matches }] };
}

describe("мексикано", () => {
  it("не повторяет пары прошлого раунда, когда на корте собралась та же четвёрка", () => {
    const start = withRound(mexicano([3.5, 2.5, 2.5, 2.5], 1), [
      { court: 0, teams: [["p1", "p2"], ["p3", "p4"]], score: [3, 11] },
    ]);

    const [match] = last(addRound(start, seededRng(2)));

    // По силе первый p1, последний p2: правило «первый с четвёртым» повторило бы прошлый матч целиком.
    expect(pairs(match)).not.toContainEqual(["p1", "p2"]);
    expect(pairs(match)).not.toContainEqual(["p3", "p4"]);
  });

  it("перемешивание не сводит двух сильнейших четвёрки в одну пару, даже если иначе повторится прошлый раунд", () => {
    const start = withRound(mexicano([5, 2.5, 4.5, 2], 1), [
      { court: 0, teams: [["p1", "p4"], ["p2", "p3"]], score: [11, 9] },
    ]);
    // По силе p1, p3, p2, p4: новый раунд уходит от пар прошлого и ставит p1 с p2 против p3 с p4.
    const next = addRound(start, seededRng(2));
    expect(pairs(last(next)[0])).toEqual(expect.arrayContaining([["p1", "p2"], ["p3", "p4"]]));

    const reshuffled = reshuffleRound(next, 1, seededRng(3));

    // Третий способ деления — p1 с p3 — собрал бы двух сильнейших против двух слабейших.
    expect(pairs(last(reshuffled)[0])).not.toContainEqual(["p1", "p3"]);
    expect(pairs(last(reshuffled)[0])).toEqual(expect.arrayContaining([["p1", "p4"], ["p2", "p3"]]));
  });

  it("перемешивание меняет пары внутри четвёрки, а не оставляет матч прежним", () => {
    const start = mexicano([5, 4.5, 4.25, 4], 1);
    const before = pairs(start.rounds[0].matches[0]);

    const first = pairs(reshuffleRound(start, 0, seededRng(3)).rounds[0].matches[0]);

    for (const pair of before) expect(first).not.toContainEqual(pair);
  });

  it("начинается с одного раунда: следующие зависят от результатов", () => {
    expect(mexicano([3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5], 2).rounds).toHaveLength(1);
  });

  it("первый раунд собирает на корте соседей по рейтингу и делит их на равные пары", () => {
    const [top, bottom] = mexicano([5, 4.5, 4.25, 4, 3.5, 3, 2.5, 2], 2).rounds[0].matches;

    expect(pairs(top)).toEqual([["p1", "p4"], ["p2", "p3"]]);
    expect(pairs(bottom)).toEqual([["p5", "p8"], ["p6", "p7"]]);
  });

  it("при равных рейтингах следующий раунд сводит на первом корте набравших больше очков", () => {
    const start = withRound(mexicano([3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5], 2), [
      { court: 0, teams: [["p1", "p2"], ["p3", "p4"]], score: [11, 9] },
      { court: 1, teams: [["p5", "p6"], ["p7", "p8"]], score: [11, 2] },
    ]);

    const [top, bottom] = last(addRound(start, seededRng(2)));

    // 11 очков у p1, p2, p5, p6; при равных очках выше тот, у кого больше разница: p5 и p6.
    expect(matchPlayers(top).sort()).toEqual(["p1", "p2", "p5", "p6"]);
    expect(matchPlayers(bottom).sort()).toEqual(["p3", "p4", "p7", "p8"]);
    for (const team of top.teams) expect(team.some((id) => id === "p5" || id === "p6")).toBe(true);
    for (const team of bottom.teams) expect(team.some((id) => id === "p3" || id === "p4")).toBe(true);
  });

  it("после первого матча рейтинг ещё весит больше одного результата", () => {
    // Сильная четвёрка сыграла вничью по очкам с разгромом на слабом корте: слабые победители не обгоняют сильных.
    const start = withRound(mexicano([5, 5, 5, 5, 2, 2, 2, 2], 2), [
      { court: 0, teams: [["p1", "p4"], ["p2", "p3"]], score: [11, 9] },
      { court: 1, teams: [["p5", "p8"], ["p6", "p7"]], score: [11, 0] },
    ]);

    const [top] = last(addRound(start, seededRng(3)));

    expect(matchPlayers(top).sort()).toEqual(["p1", "p2", "p3", "p4"]);
  });

  it("после четырёх матчей пары зависят только от очков", () => {
    let tournament = mexicano([5, 5, 5, 5, 2, 2, 2, 2], 2);
    // Четыре раунда подряд игроки с рейтингом 2 набирают больше очков, чем игроки с рейтингом 5.
    for (let round = 0; round < 4; round++) {
      tournament = withRound(tournament, [
        { court: 0, teams: [["p1", "p2"], ["p3", "p4"]], score: [4, 3] },
        { court: 1, teams: [["p5", "p6"], ["p7", "p8"]], score: [11, 9] },
      ]);
      tournament = addRound(tournament, seededRng(4 + round));
    }

    expect(matchPlayers(last(tournament)[0]).sort()).toEqual(["p5", "p6", "p7", "p8"]);
  });

  it("при девяти игроках отдыхает тот, кто сыграл больше", () => {
    let tournament = mexicano(Array(9).fill(3.5), 2, 5);
    const rng = seededRng(6);
    const rested: string[] = [];
    for (let round = 0; round < 9; round++) {
      const playing = new Set(last(tournament).flatMap(matchPlayers));
      rested.push(...tournament.players.filter((player) => !playing.has(player.id)).map((player) => player.id));
      tournament = setScore(setScore(tournament, round, 0, [11, 7]), round, 1, [11, 5]);
      tournament = addRound(tournament, rng);
    }

    expect(new Set(rested).size).toBe(9);
  });

  it("опоздавший встаёт в четвёрку по своему рейтингу", () => {
    let tournament = withRound(mexicano([5, 5, 5, 5, 2, 2, 2, 2], 2), [
      { court: 0, teams: [["p1", "p4"], ["p2", "p3"]], score: [11, 9] },
      { court: 1, teams: [["p5", "p8"], ["p6", "p7"]], score: [11, 9] },
    ]);
    tournament = addPlayers(tournament, [{ name: "Опоздавший", rating: 5 }], seededRng(7), 0);

    const next = last(addRound(tournament, seededRng(8)));
    const late = next.find((match) => matchPlayers(match).includes("p9"));

    expect(late?.court).toBe(0);
  });
});

describe("рейтинг игроков", () => {
  const four = (ratings: number[], score: [number, number]) =>
    withRound(mexicano(ratings, 1), [{ court: 0, teams: [["p1", "p2"], ["p3", "p4"]], score }]);

  it("без счёта рейтинги остаются стартовыми", () => {
    expect([...currentRatings(mexicano([4, 4, 2.5, 2.5], 1)).values()]).toEqual([4, 4, 2.5, 2.5]);
  });

  it("при разнице рейтингов пар 0,5 счёт 11:5 ожидаем и рейтинги не меняет", () => {
    const ratings = currentRatings(four([4, 4, 3.5, 3.5], [11, 5]));

    expect(ratings.get("p1")).toBeCloseTo(4);
    expect(ratings.get("p3")).toBeCloseTo(3.5);
  });

  it("слабая пара, проиграв 9:11, прибавляет, а победившая сильная теряет", () => {
    const ratings = currentRatings(four([4, 4, 3.5, 3.5], [11, 9]));

    expect(ratings.get("p3")!).toBeGreaterThan(3.5);
    expect(ratings.get("p1")!).toBeLessThan(4);
  });

  it("победа 11:5 над равными прибавляет около 0,1", () => {
    const ratings = currentRatings(four([3.5, 3.5, 3.5, 3.5], [11, 5]));

    expect(ratings.get("p1")! - 3.5).toBeCloseTo(0.094, 3);
    expect(3.5 - ratings.get("p4")!).toBeCloseTo(0.094, 3);
  });

  it("сила пары — средний рейтинг напарников", () => {
    const mixed = currentRatings(four([5, 3, 4, 4], [8, 8]));
    expect(mixed.get("p1")).toBeCloseTo(5);
    expect(mixed.get("p3")).toBeCloseTo(4);
  });

  it("рейтинг не выходит за границы шкалы от 2 до 8", () => {
    const base = mexicano([8, 8, 2, 2], 1);
    const rounds = Array.from({ length: 12 }, () => ({
      matches: [{ court: 0, teams: [["p3", "p4"], ["p1", "p2"]], score: [11, 0] } as Match],
    }));

    const ratings = [...currentRatings({ ...base, rounds }).values()];
    expect(Math.max(...ratings)).toBeLessThanOrEqual(8);
    expect(Math.min(...ratings)).toBeGreaterThanOrEqual(2);
  });
});
