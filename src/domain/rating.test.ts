import { describe, expect, it } from "vitest";
import { currentRatings, ratingLog, topRatingGain } from "./rating";
import type { Match, Tournament } from "./types";

function tournament(ratings: number[], rounds: Match[][]): Tournament {
  return {
    id: "t",
    rev: 0,
    name: "Тест",
    format: "americano",
    ratingScale: "dupr",
    stopped: false,
    courts: ["Корт 1", "Корт 2"],
    players: ratings.map((rating, index) => ({
      id: `p${index + 1}`,
      name: `Игрок ${index + 1}`,
      active: true,
      credit: 0,
      rating,
    })),
    rounds: rounds.map((matches) => ({ matches })),
  };
}

const match = (first: [string, string], second: [string, string], score: Match["score"], court = 0): Match => ({
  court,
  teams: [first, second],
  score,
});

describe("изменение рейтинга за матч", () => {
  it("победа 11:5 над равными прибавляет победителям столько же, сколько отнимает у проигравших", () => {
    const played = match(["p1", "p2"], ["p3", "p4"], [11, 5]);
    const changes = ratingLog(tournament([3.5, 3.5, 3.5, 3.5], [[played]])).byMatch.get(played)!;

    expect([...changes.keys()]).toEqual(["p1", "p2", "p3", "p4"]);
    expect(changes.get("p1")).toBeCloseTo(0.094, 3);
    expect(changes.get("p2")).toBeCloseTo(0.094, 3);
    expect(changes.get("p3")).toBeCloseTo(-0.094, 3);
    expect(changes.get("p4")).toBeCloseTo(-0.094, 3);
  });

  it("сильная пара, выиграв меньше ожидаемого, теряет рейтинг", () => {
    const played = match(["p1", "p2"], ["p3", "p4"], [11, 9]);
    const changes = ratingLog(tournament([4, 4, 3.5, 3.5], [[played]])).byMatch.get(played)!;

    expect(changes.get("p1")!).toBeLessThan(0);
    expect(changes.get("p3")!).toBeGreaterThan(0);
  });

  it("у игрока на границе шкалы изменение меньше, чем у напарника", () => {
    const played = match(["p1", "p2"], ["p3", "p4"], [11, 0]);
    const changes = ratingLog(tournament([8, 7, 7.5, 7.5], [[played]])).byMatch.get(played)!;

    expect(changes.get("p1")).toBe(0);
    expect(changes.get("p2")).toBeCloseTo(0.25, 3);
  });

  it("изменения за матчи складываются в изменение с начала турнира", () => {
    const first = match(["p1", "p2"], ["p3", "p4"], [11, 5]);
    const second = match(["p1", "p3"], ["p2", "p4"], [7, 11]);
    const source = tournament([3.5, 4, 3, 3.5], [[first], [second]]);
    const log = ratingLog(source);

    for (const player of source.players) {
      const perMatch = [first, second].reduce((sum, item) => sum + log.byMatch.get(item)!.get(player.id)!, 0);
      expect(log.changes.get(player.id)).toBeCloseTo(perMatch, 10);
      expect(log.ratings.get(player.id)! - player.rating).toBeCloseTo(perMatch, 10);
    }
    expect(log.ratings).toEqual(currentRatings(source));
  });

  it("матч без счёта и матч 0:0 рейтинг не меняют, а не игравших в изменениях нет", () => {
    const open = match(["p1", "p2"], ["p3", "p4"], null);
    const empty = match(["p5", "p6"], ["p7", "p8"], [0, 0], 1);
    const log = ratingLog(tournament([3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5], [[open, empty]]));

    expect(log.byMatch.size).toBe(0);
    expect(log.changes.size).toBe(0);
  });
});

describe("наибольший прирост рейтинга", () => {
  it("пока нет счёта, прироста нет", () => {
    expect(topRatingGain(tournament([3.5, 3.5, 3.5, 3.5], [[match(["p1", "p2"], ["p3", "p4"], null)]]))).toBeNull();
  });

  it("после одного матча прирост делят оба победителя", () => {
    const top = topRatingGain(tournament([3.5, 3.5, 3.5, 3.5], [[match(["p1", "p2"], ["p3", "p4"], [11, 5])]]));

    expect(top?.players.map((player) => player.id)).toEqual(["p1", "p2"]);
    expect(top?.gain).toBe(0.09);
  });

  it("выбирается игрок, прибавивший больше всех за весь турнир", () => {
    const top = topRatingGain(
      tournament(
        [3.5, 3.5, 3.5, 3.5],
        [[match(["p1", "p2"], ["p3", "p4"], [11, 5])], [match(["p1", "p3"], ["p2", "p4"], [11, 2])]],
      ),
    );

    expect(top?.players.map((player) => player.id)).toEqual(["p1"]);
    expect(top?.gain).toBeGreaterThan(0.2);
  });

  it("если никто не прибавил, прироста нет", () => {
    // Победители уже на верхней границе шкалы, проигравшие только теряют.
    expect(topRatingGain(tournament([8, 8, 8, 8], [[match(["p1", "p2"], ["p3", "p4"], [11, 0])]]))).toBeNull();
  });
});
