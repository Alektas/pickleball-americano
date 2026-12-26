import { describe, expect, it } from "vitest";
import { matchPlayers, buildHistory, pairKey } from "./history";
import { freePlayers, gatheredSince, liveMatches, newestMatches, resumeDrawing, stopDrawing, waitsFor } from "./mix";
import { parseTournament } from "./parse";
import { currentRatings } from "./rating";
import { seededRng } from "./rng";
import { applyEdit } from "./shared";
import {
  activatePlayer,
  addMatchFromResting,
  addPlayers,
  canAddMatchFromResting,
  createTournament,
  deactivatePlayer,
  removePlayer,
  reshuffleRound,
  resizeCourts,
  seatResting,
  swapPlayers,
  updatePlayer,
} from "./tournament";
import type { Match, Rng, Tournament } from "./types";

const courts = (count: number) => Array.from({ length: count }, (_, i) => `Корт ${i + 1}`);

function start(ratings: number[], courtCount: number, seed = 1): Tournament {
  return createTournament(
    {
      name: "Тест",
      format: "mix",
      courts: courts(courtCount),
      rounds: 8,
      players: ratings.map((rating, index) => ({ name: `Игрок ${index + 1}`, rating })),
    },
    seededRng(seed),
  );
}

const equal = (count: number) => Array.from({ length: count }, () => 3.5);
/** Состав с заметной разницей в силе: по нему проверяется, что матчи остаются ровными. */
const CLUB = [3, 3.2, 3.5, 3.5, 3.5, 3.2, 2.8, 3.2, 2.5, 3.5, 3.5, 3, 2.2, 2.2, 3.2, 3.2, 2.2];
const club = (count: number) => Array.from({ length: count }, (_, i) => CLUB[i % CLUB.length]);

const last = (tournament: Tournament) => tournament.rounds.length - 1;
const allMatches = (tournament: Tournament) => tournament.rounds.flatMap((round) => round.matches);
const onCourt = (tournament: Tournament, court: number) => liveMatches(tournament).find((match) => match.court === court)!;
const teamsOf = (matches: Match[]) => matches.map((match) => match.teams);

/** Вносит счёт так же, как экран и сервер общего ввода. */
function score(tournament: Tournament, match: Match, points: [number, number] | null): Tournament {
  const round = tournament.rounds.findIndex((item) => item.matches.includes(match));
  return applyEdit(tournament, { kind: "score", round, teams: match.teams, was: match.score, score: points }).tournament;
}

const finish = (tournament: Tournament, court: number, points: [number, number] = [11, 9]) =>
  score(tournament, onCourt(tournament, court), points);

/** Разница сумм рейтингов пар по рейтингам, которые были до этого матча. */
function gap(tournament: Tournament, match: Match): number {
  const ratings = currentRatings(tournament);
  const [first, second] = match.teams.map(([a, b]) => ratings.get(a)! + ratings.get(b)!);
  return Math.abs(first - second);
}

function expectConsistent(tournament: Tournament): void {
  const live = liveMatches(tournament);
  const ids = live.flatMap(matchPlayers);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(live.map((match) => match.court)).size).toBe(live.length);
  const active = new Set(tournament.players.filter((player) => player.active).map((player) => player.id));
  expect(ids.every((id) => active.has(id))).toBe(true);
  expect(parseTournament(JSON.parse(JSON.stringify(tournament)))).toEqual(tournament);
}

/** Разыгрывает матчи по времени, как в жизни: каждый длится около 12 минут, первым освобождается самый быстрый корт. */
function playByClock(tournament: Tournament, matches: number, rng: Rng): Tournament {
  const ends = new Map<string, number>();
  let now = 0;
  let state = tournament;
  for (let i = 0; i < matches; i++) {
    const endOf = (match: Match) => {
      const key = match.teams.join();
      if (!ends.has(key)) ends.set(key, now + 8 + 9 * rng());
      return ends.get(key)!;
    };
    const [next] = liveMatches(state).sort((x, y) => endOf(x) - endOf(y));
    now = endOf(next);
    ends.delete(next.teams.join());
    state = score(state, next, rng() < 0.5 ? [11, 7] : [8, 11]);
  }
  return state;
}

/** Доигрывает случайный корт за кортом. */
function play(tournament: Tournament, matches: number, rng: Rng, check: (state: Tournament) => void = () => {}): Tournament {
  let state = tournament;
  for (let i = 0; i < matches; i++) {
    const live = liveMatches(state);
    const loser = 5 + Math.floor(rng() * 5);
    state = score(state, live[Math.floor(rng() * live.length)], rng() < 0.5 ? [11, loser] : [loser, 11]);
    check(state);
  }
  return state;
}

describe("микс: первые матчи", () => {
  it("занимает все корты равными по рейтингу парами и не составляет расписание наперёд", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const tournament = start(club(17), 4, seed);

      expect(tournament.rounds).toHaveLength(1);
      expect(liveMatches(tournament)).toHaveLength(4);
      expect(freePlayers(tournament)).toHaveLength(1);
      for (const match of liveMatches(tournament)) expect(gap(tournament, match)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it("ставит пары «сильный и слабый» друг против друга, а не против двух средних", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const tournament = start([3.5, 3.5, 2.2, 2.2, 2.85, 2.85, 2.85, 2.85], 2, seed);
      const contrast = (team: string[]) => team.some((id) => id === "p1" || id === "p2");

      for (const match of liveMatches(tournament)) expect(contrast(match.teams[0])).toBe(contrast(match.teams[1]));
    }
  });
});

describe("микс: следующие матчи собираются из свободных игроков", () => {
  it("когда запасных почти нет, ждёт второй корт и занимает оба", () => {
    const before = start(club(17), 4);
    const one = finish(before, 0);
    expect(liveMatches(one)).toHaveLength(3);
    expect(freePlayers(one)).toHaveLength(5);
    expect(waitsFor(one)).toBe("next");

    const two = finish(one, 2);

    expect(liveMatches(two)).toHaveLength(4);
    expect(waitsFor(two)).toBeNull();
    // Матчи, которые уже идут, не меняются.
    expect(onCourt(two, 1)).toBe(onCourt(before, 1));
    expect(onCourt(two, 3)).toBe(onCourt(before, 3));
    // Отдыхавший выходит на корт.
    expect(liveMatches(two).flatMap(matchPlayers)).toContain(freePlayers(before)[0].id);
  });

  it("когда запасных хватает, собирает матч сразу после одного корта и смешивает четвёрку", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const before = start(equal(20), 4, seed);
      const finished = matchPlayers(onCourt(before, 1));

      const after = finish(before, 1);

      expect(liveMatches(after)).toHaveLength(4);
      const same = matchPlayers(onCourt(after, 1)).filter((id) => finished.includes(id));
      expect(same.length).toBeLessThanOrEqual(2);
    }
  });

  it("на трёх кортах без запасных ждёт все три: иначе один корт простаивал бы каждый раз", () => {
    const one = finish(start(equal(13), 3), 0);
    expect(waitsFor(one)).toBe("all");
    const two = finish(one, 1);
    expect(liveMatches(two)).toHaveLength(1);
    expect(waitsFor(two)).toBe("next");
    expect(liveMatches(finish(two, 2))).toHaveLength(3);
  });

  it("на одном корте следующий матч собирается сразу", () => {
    expect(liveMatches(finish(start(equal(6), 1), 0))).toHaveLength(1);
  });

  it.each([
    [8, 2],
    [10, 2],
    [13, 3],
    [14, 3],
    [16, 4],
    [17, 4],
    [20, 4],
    [22, 5],
  ])("%i игроков, %i кортов: никто не стоит на двух кортах, и сыграно почти поровну", (players, courtCount) => {
    for (let seed = 1; seed <= 6; seed++) {
      const random = play(start(club(players), courtCount, seed), 30, seededRng(seed), expectConsistent);
      expect(liveMatches(random).length).toBeGreaterThan(0);

      const state = playByClock(start(club(players), courtCount, seed), 28, seededRng(seed));
      const games = buildHistory(state.rounds).games;
      const counts = state.players.map((player) => games.get(player.id) ?? 0);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(3);
    }
  });

  it("на 17 игроках и 4 кортах напарники повторяются редко", () => {
    let repeats = 0;
    let pairs = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const partners = buildHistory(playByClock(start(club(17), 4, seed), 28, seededRng(seed)).rounds).partners;
      for (const count of partners.values()) {
        repeats += count - 1;
        pairs += count;
      }
    }
    expect(repeats / pairs).toBeLessThan(0.12);
  });

  it("пара, разгромившая соперников, дальше играет порознь", () => {
    const before = start(equal(4), 1);
    const [a, b] = onCourt(before, 0).teams[0];

    const after = finish(before, 0, [11, 0]);

    expect(liveMatches(after)[0].teams.map(([x, y]) => pairKey(x, y))).not.toContain(pairKey(a, b));
  });

  it("телефон и сервер собирают одни и те же матчи", () => {
    const before = start(club(17), 4);
    const run = () => finish(finish(before, 0, [11, 3]), 1, [4, 11]);

    expect(run()).toEqual(run());
  });
});

describe("микс: какие матчи только что собраны", () => {
  const gathered = (before: Tournament, after: Tournament) => gatheredSince(before, after).map((match) => match.court);

  it("после счёта называет только новые матчи, а пока корт ждёт — ни одного", () => {
    const begun = start(club(17), 4);
    const waiting = finish(begun, 2);
    expect(gathered(begun, waiting)).toEqual([]);
    expect(gathered(waiting, finish(waiting, 0))).toEqual([0, 2]);
  });

  it("не принимает за новые матчи замену, исправленный счёт и матч, вернувшийся после стёртого счёта", () => {
    const begun = start(club(17), 4);
    const [free] = freePlayers(begun);
    expect(gathered(begun, swapPlayers(begun, 0, free.id, onCourt(begun, 0).teams[0][0]))).toEqual([]);
    const played = finish(finish(begun, 0), 1);
    const first = played.rounds[0].matches[0];
    expect(gathered(played, score(played, first, [11, 2]))).toEqual([]);
    expect(gathered(played, score(played, first, null))).toEqual([]);
  });

  it("называет первые матчи, когда набралось четыре игрока", () => {
    const few = start(equal(3), 1);
    expect(gathered(few, seatResting(addPlayers(few, [{ name: "Четвёртый", rating: 3.5 }], seededRng(1), 0), 0, seededRng(1)))).toEqual([0]);
  });
});

describe("микс: исправление и отмена счёта", () => {
  it("исправление счёта не меняет матчи, которые уже идут", () => {
    const before = start(club(17), 4);
    const first = onCourt(before, 0);
    const after = finish(finish(before, 0), 1);
    const scored = allMatches(after).find((match) => match.court === 0 && match.teams === first.teams)!;

    const fixed = score(after, scored, [2, 11]);

    expect(teamsOf(liveMatches(fixed))).toEqual(teamsOf(liveMatches(after)));
  });

  it("счёт, внесённый по ошибке и стёртый, возвращает матч на корт и снимает собранные после него", () => {
    const one = finish(start(club(17), 4), 0);
    const two = finish(one, 1);
    const mistaken = allMatches(two).find((match) => match.score && match.court === 1)!;

    const undone = score(two, mistaken, null);

    expect(teamsOf(liveMatches(undone))).toEqual(teamsOf(liveMatches(one)));
    expect(undone.rounds).toHaveLength(1);
    // Повторно внесённый счёт собирает те же матчи.
    expect(teamsOf(liveMatches(score(undone, onCourt(undone, 1), [11, 9])))).toEqual(teamsOf(liveMatches(two)));
    expectConsistent(undone);
  });

  it("стёртый счёт давнего матча идущие матчи не трогает", () => {
    const state = play(start(club(17), 4), 16, seededRng(3));
    const old = state.rounds[0].matches[0];

    const erased = score(state, old, null);

    expect(teamsOf(liveMatches(erased))).toEqual(teamsOf(liveMatches(state)));
    expect(erased.rounds[0].matches[0].score).toBeNull();
    expectConsistent(erased);
  });

  it("при любом порядке счёта, исправлений и отмен никто не стоит на двух кортах", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const rng = seededRng(seed);
      let state = start(club(12 + (seed % 9)), 2 + (seed % 3), seed);
      for (let step = 0; step < 40; step++) {
        const matches = allMatches(state);
        const points: [number, number] | null = rng() < 0.25 ? null : [11, Math.floor(rng() * 10)];
        state = score(state, matches[matches.length - 1 - Math.floor(rng() * Math.min(8, matches.length))], points);
        expectConsistent(state);
      }
    }
  });
});

describe("микс: состав и корты посреди игры", () => {
  it("вместо ушедшего выходит свободный, остальные матчи прежние", () => {
    const before = start(equal(17), 4);
    const gone = onCourt(before, 2).teams[0][0];
    const spare = freePlayers(before)[0].id;

    const { tournament, outcome } = deactivatePlayer(before, gone, seededRng(2), last(before));

    expect(outcome).toEqual({ kind: "substituted", by: spare, court: 2 });
    expect(matchPlayers(onCourt(tournament, 2))).toContain(spare);
    expect(liveMatches(tournament)).toHaveLength(4);
    expectConsistent(tournament);
  });

  it("если заменить некем, матч снимается, а трое ждут следующего", () => {
    const before = start(equal(16), 4);
    const gone = onCourt(before, 3).teams[1][1];

    const { tournament, outcome } = deactivatePlayer(before, gone, seededRng(2), last(before));

    expect(outcome).toEqual({ kind: "match-cancelled", court: 3 });
    expect(liveMatches(tournament)).toHaveLength(3);
    expect(freePlayers(tournament)).toHaveLength(3);
    expectConsistent(tournament);
  });

  it("ушедшего заменяют и тогда, когда его матч начат раньше последних", () => {
    const state = finish(finish(start(equal(17), 4), 0), 1);
    const gone = onCourt(state, 3).teams[0][0];

    const { tournament, outcome } = deactivatePlayer(state, gone, seededRng(2), last(state));

    expect(outcome.kind).toBe("substituted");
    expect(liveMatches(tournament)).toHaveLength(4);
    expectConsistent(tournament);
  });

  it("пришедший попадает в ближайший матч и не догоняет пропущенное", () => {
    const state = play(start(equal(16), 4), 12, seededRng(5));

    const joined = seatResting(addPlayers(state, [{ name: "Опоздавший", rating: 3.5 }], seededRng(1), last(state)), last(state), seededRng(1));

    const newcomer = joined.players[joined.players.length - 1];
    expect(newcomer.credit).toBeGreaterThan(0);
    expect(teamsOf(liveMatches(joined)).slice(0, liveMatches(state).length)).toEqual(teamsOf(liveMatches(state)));
    expectConsistent(joined);
  });

  it("вернувшийся игрок снова выходит на корт", () => {
    const before = start(equal(16), 4);
    const away = deactivatePlayer(before, "p1", seededRng(2), last(before)).tournament;

    const back = seatResting(activatePlayer(away, "p1", seededRng(3), last(away)), last(away), seededRng(3));

    // Трое ждали четвёртого: их матч собирается сразу.
    expect(liveMatches(back)).toHaveLength(4);
    expect(liveMatches(back).flatMap(matchPlayers)).toContain("p1");
    expectConsistent(back);
  });

  it("не дожидаясь второго корта, матч можно собрать вручную", () => {
    const one = finish(start(equal(17), 4), 0);
    expect(canAddMatchFromResting(one, last(one))).toBe(true);

    const gathered = addMatchFromResting(one, last(one), seededRng(1));

    expect(liveMatches(gathered)).toHaveLength(4);
    expect(canAddMatchFromResting(gathered, last(gathered))).toBe(false);
    expectConsistent(gathered);
  });

  it("меняет местами игроков матчей, начатых в разное время, и свободного с играющим", () => {
    const state = finish(finish(start(equal(17), 4), 0), 1);
    const [early, late, free] = [onCourt(state, 3).teams[0][0], onCourt(state, 0).teams[0][0], freePlayers(state)[0].id];

    const crossed = swapPlayers(state, last(state), early, late);
    expect(matchPlayers(onCourt(crossed, 0))).toContain(early);
    expect(matchPlayers(onCourt(crossed, 3))).toContain(late);
    expectConsistent(crossed);

    const swapped = swapPlayers(state, last(state), free, early);
    expect(matchPlayers(onCourt(swapped, 3))).toContain(free);
    expect(freePlayers(swapped).map((player) => player.id)).toEqual([early]);
    expectConsistent(swapped);
  });

  it("«Перемешать» меняет только последние собранные матчи", () => {
    const state = finish(finish(start(equal(17), 4), 0), 1);

    const next = reshuffleRound(state, last(state), seededRng(9));

    expect(onCourt(next, 2)).toBe(onCourt(state, 2));
    expect(onCourt(next, 3)).toBe(onCourt(state, 3));
    expect(teamsOf([onCourt(next, 0), onCourt(next, 1)])).not.toEqual(teamsOf([onCourt(state, 0), onCourt(state, 1)]));
    expect(liveMatches(next)).toHaveLength(4);
    expectConsistent(next);
  });

  it("«Перемешать» не трогает матчи, если один из собранных вместе с ними уже доигран", () => {
    const begun = start(club(17), 4);
    expect(newestMatches(begun)).toEqual(liveMatches(begun));
    const playing = finish(begun, 0);
    expect(newestMatches(playing)).toEqual([]);
    expect(reshuffleRound(playing, last(playing), seededRng(9)).rounds).toEqual(playing.rounds);
  });

  it("убранный корт доигрывает свой матч и больше не занимается", () => {
    const before = start(equal(16), 4);

    const smaller = resizeCourts(before, courts(3), seededRng(1), last(before));
    expect(teamsOf(liveMatches(smaller))).toEqual(teamsOf(liveMatches(before)));

    const after = play(smaller, 12, seededRng(4), expectConsistent);
    expect(liveMatches(after).every((match) => match.court < 3)).toBe(true);
  });

  it("новый корт занимают свободные", () => {
    const before = start(equal(16), 3);

    const wider = seatResting(resizeCourts(before, courts(4), seededRng(1), last(before)), last(before), seededRng(1));

    expect(liveMatches(wider)).toHaveLength(4);
  });

  it("смена рейтинга начатые матчи не меняет", () => {
    const before = start(club(17), 4);

    expect(updatePlayer(before, "p1", { rating: 5 }).rounds).toEqual(before.rounds);
  });

  it("игрока из давнего матча без счёта удалить нельзя: матч остался бы без имени", () => {
    const state = play(start(equal(8), 2), 6, seededRng(1));
    const erased = score(state, state.rounds[0].matches[0], null);
    const [id] = erased.rounds[0].matches[0].teams[0];

    expectConsistent(removePlayer(erased, id, seededRng(1), last(erased)));
    expectConsistent(removePlayer(start(equal(8), 2), "p1", seededRng(1), 0));
  });
});

describe("микс: окончание турнира", () => {
  it("после остановки начатые матчи доигрываются, а новые не собираются", () => {
    const stopped = stopDrawing(start(equal(17), 4));
    const done = [0, 1, 2, 3].reduce((state, court) => finish(state, court), stopped);

    expect(liveMatches(done)).toEqual([]);
    expect(waitsFor(done)).toBeNull();
    expect(canAddMatchFromResting(done, last(done))).toBe(false);

    expect(liveMatches(resumeDrawing(done))).toHaveLength(4);
  });
});

describe("микс: сохранённые турниры", () => {
  const plain = (tournament: Tournament) => JSON.parse(JSON.stringify(tournament)) as Record<string, unknown>;
  /** Турнир прежней версии: раунды составлены наперёд, отметки об остановке нет. */
  function legacy(scores: Array<Array<[number, number] | null>>) {
    const { stopped: _, ...rest } = plain(start(equal(8), 2)) as { stopped: boolean };
    const rounds = scores.map((round) => ({
      matches: round.map((points, court) => ({
        court,
        teams: court === 0 ? [["p1", "p2"], ["p3", "p4"]] : [["p5", "p6"], ["p7", "p8"]],
        score: points,
      })),
    }));
    return parseTournament({ ...rest, rounds })!;
  }

  it("турнир читается таким же, каким сохранён", () => {
    const tournament = stopDrawing(finish(start(club(17), 4), 0));
    expect(parseTournament(plain(tournament))).toEqual(tournament);
  });

  it("в прежнем турнире остаётся идущий раунд, а расписание после него убирается", () => {
    const tournament = legacy([[[11, 5], [11, 6]], [[11, 7], null], [null, null], [null, null]]);

    expect(tournament.rounds).toHaveLength(2);
    expect(liveMatches(tournament)).toHaveLength(1);
    expect(tournament.stopped).toBe(false);
  });

  it("счёт раундов, сыгранных не по порядку, сохраняется", () => {
    const tournament = legacy([[[11, 5], null], [null, null], [[11, 3], null], [null, null]]);

    expect(allMatches(tournament).filter((match) => match.score)).toHaveLength(2);
    expect(tournament.rounds).toHaveLength(3);
    expectConsistent(tournament);
  });

  it("доигранный турнир остаётся законченным", () => {
    const tournament = legacy([[[11, 5], [11, 6]], [[11, 7], [4, 11]]]);

    expect(tournament.stopped).toBe(true);
    expect(liveMatches(tournament)).toEqual([]);
  });

  it("турнир с неизвестным форматом открывается как американо", () => {
    expect(parseTournament({ ...plain(start(equal(8), 2)), format: "что-то новое" })?.format).toBe("americano");
  });
});
