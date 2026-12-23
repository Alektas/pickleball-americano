import { describe, expect, it } from "vitest";
import { buildHistory, matchPlayers } from "./history";
import { seededRng } from "./rng";
import {
  activatePlayer,
  addMatchFromResting,
  addPlayers,
  addRound,
  canAddMatchFromResting,
  createTournament,
  deactivatePlayer,
  defaultRound,
  duplicateNames,
  parseNames,
  splitNewNames,
  removePlayer,
  reshuffleRound,
  resizeCourts,
  restingPlayers,
  seatResting,
  setScore,
  swapPlayers,
} from "./tournament";
import type { Rng, Tournament } from "./types";

const names = (count: number) => Array.from({ length: count }, (_, i) => `Игрок ${i + 1}`);
const courts = (count: number) => Array.from({ length: count }, (_, i) => `Корт ${i + 1}`);
const newcomer = (name: string) => ({ name, rating: 3.5 });

function start(players: number, courtCount: number, rng: Rng, rounds = 1): Tournament {
  return createTournament(
    {
      name: "Тест",
      format: "americano",
      courts: courts(courtCount),
      rounds,
      players: names(players).map(newcomer),
    },
    rng,
  );
}

function playRounds(tournament: Tournament, rounds: number, rng: Rng): Tournament {
  let result = tournament;
  for (let i = 0; i < rounds; i++) result = addRound(result, rng);
  return result;
}

const lastRound = (tournament: Tournament) => tournament.rounds.length - 1;
const lastMatches = (tournament: Tournament) => tournament.rounds[lastRound(tournament)].matches;
const playersOf = (tournament: Tournament, round: number) => tournament.rounds[round].matches.flatMap(matchPlayers);

function gamesSpread(tournament: Tournament): number {
  const history = buildHistory(tournament.rounds);
  const games = tournament.players.filter((p) => p.active).map((p) => (history.games.get(p.id) ?? 0) + p.credit);
  return Math.max(...games) - Math.min(...games);
}

function expectValidRound(tournament: Tournament, round = lastRound(tournament)): void {
  const matches = tournament.rounds[round].matches;
  const ids = matches.flatMap(matchPlayers);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(matches.map((m) => m.court)).size).toBe(matches.length);
  const active = new Set(tournament.players.filter((p) => p.active).map((p) => p.id));
  for (const id of ids) expect(active.has(id)).toBe(true);
}

describe("жеребьёвка раунда", () => {
  it.each([
    [4, 1, 1],
    [8, 2, 2],
    [14, 3, 3],
    [7, 3, 1],
    [22, 4, 4],
    [3, 2, 0],
  ])("при %i игроках и %i кортах собирает %i матчей", (players, courtCount, expected) => {
    const tournament = start(players, courtCount, seededRng(1));
    expect(lastMatches(tournament)).toHaveLength(expected);
    expectValidRound(tournament);
  });

  it.each([
    [5, 1],
    [6, 1],
    [10, 2],
    [13, 3],
    [22, 4],
  ])("при %i игроках и %i кортах число матчей у игроков расходится не больше чем на один", (players, courtCount) => {
    const rng = seededRng(7);
    let tournament = start(players, courtCount, rng);
    for (let round = 0; round < 12; round++) {
      expect(gamesSpread(tournament)).toBeLessThanOrEqual(1);
      tournament = addRound(tournament, rng);
      expectValidRound(tournament);
    }
  });

  it("не повторяет напарников, пока хватает новых сочетаний", () => {
    const rng = seededRng(3);
    const tournament = playRounds(start(8, 2, rng), 3, rng);
    const repeats = [...buildHistory(tournament.rounds).partners.values()].filter((count) => count > 1);
    expect(repeats).toEqual([]);
  });

  it("за семь раундов на восьмерых почти не повторяет напарников", () => {
    const rng = seededRng(11);
    const tournament = playRounds(start(8, 2, rng), 6, rng);
    const partners = [...buildHistory(tournament.rounds).partners.values()];
    expect(Math.max(...partners)).toBeLessThanOrEqual(2);
  });
});

describe("расписание американо на все раунды", () => {
  it("составляет заданное число раундов сразу и делит отдых поровну", () => {
    const tournament = start(10, 2, seededRng(21), 8);

    expect(tournament.rounds).toHaveLength(8);
    tournament.rounds.forEach((_, round) => expectValidRound(tournament, round));
    expect(gamesSpread(tournament)).toBeLessThanOrEqual(1);
    expect(Math.max(...buildHistory(tournament.rounds).partners.values())).toBeLessThanOrEqual(2);
  });

  it("открывается на первом раунде, в котором не весь счёт внесён", () => {
    let tournament = start(8, 2, seededRng(22), 4);
    expect(defaultRound(tournament)).toBe(0);

    tournament = setScore(setScore(tournament, 0, 0, [11, 4]), 0, 1, [11, 9]);
    expect(defaultRound(tournament)).toBe(1);

    // Третий раунд сыграли раньше второго: открывается пропущенный второй.
    tournament = setScore(setScore(tournament, 2, 0, [11, 4]), 2, 1, [11, 9]);
    expect(defaultRound(tournament)).toBe(1);
  });

  it("перемешивание меняет только выбранный раунд", () => {
    const rng = seededRng(23);
    const tournament = start(12, 3, rng, 5);

    const reshuffled = reshuffleRound(tournament, 2, rng);

    expect(reshuffled.rounds[2]).not.toEqual(tournament.rounds[2]);
    expect(reshuffled.rounds.filter((_, round) => round !== 2)).toEqual(tournament.rounds.filter((_, round) => round !== 2));
    expectValidRound(reshuffled, 2);
  });

  it("новый игрок попадает в раунды после текущего, а текущий и прошлые не меняются", () => {
    const rng = seededRng(24);
    const tournament = start(8, 2, rng, 8);

    const after = addPlayers(tournament, [newcomer("Опоздавший")], rng, 2);
    const late = after.players[8].id;

    expect(after.rounds.slice(0, 3)).toEqual(tournament.rounds.slice(0, 3));
    const played = after.rounds.slice(3).filter((_, index) => playersOf(after, index + 3).includes(late));
    // Отдыхает один из девяти за раунд, поэтому в пяти раундах новичок играет четыре или пять раз.
    expect(played.length).toBeGreaterThanOrEqual(4);
    after.rounds.forEach((_, round) => expectValidRound(after, round));
    expect(gamesSpread(after)).toBeLessThanOrEqual(1);
  });

  it("раунд после текущего, где уже есть счёт, не составляется заново", () => {
    const rng = seededRng(25);
    const scored = setScore(start(9, 2, rng, 6), 3, 0, [11, 6]);

    const after = addPlayers(scored, [newcomer("Опоздавший")], rng, 0);

    expect(after.rounds[3]).toEqual(scored.rounds[3]);
    expect(after.rounds[1]).not.toEqual(scored.rounds[1]);
  });

  it("выбывший заменяется в текущем раунде, исчезает из следующих и остаётся в прошлых", () => {
    const rng = seededRng(26);
    const tournament = start(10, 2, rng, 8);
    const leaving = tournament.rounds[2].matches[0].teams[0][0];

    const { tournament: after, outcome } = deactivatePlayer(tournament, leaving, rng, 2);

    expect(outcome.kind).toBe("substituted");
    expect(after.rounds.slice(0, 2)).toEqual(tournament.rounds.slice(0, 2));
    expect(after.rounds[2].matches[1]).toEqual(tournament.rounds[2].matches[1]);
    for (let round = 2; round < 8; round++) {
      expect(playersOf(after, round)).not.toContain(leaving);
      expectValidRound(after, round);
    }
    expect(gamesSpread(after)).toBeLessThanOrEqual(1);
  });

  it("при меньшем числе кортов раунды после текущего сокращаются, текущий остаётся", () => {
    const rng = seededRng(27);
    const tournament = start(12, 3, rng, 4);

    const after = resizeCourts(tournament, courts(2), rng, 1);

    expect(after.rounds.map((round) => round.matches.length)).toEqual([3, 3, 2, 2]);
    expect(after.courts).toHaveLength(2);
  });
});

describe("перемешивание раунда", () => {
  it("оставляет матчи со счётом и переставляет остальные", () => {
    const rng = seededRng(5);
    const scored = setScore(start(12, 3, rng), 0, 0, [11, 7]);
    const reshuffled = reshuffleRound(scored, 0, rng);

    expect(lastMatches(reshuffled)[0]).toEqual(lastMatches(scored)[0]);
    expect(lastMatches(reshuffled)).toHaveLength(3);
    expect(lastMatches(reshuffled).slice(1)).not.toEqual(lastMatches(scored).slice(1));
    expectValidRound(reshuffled);
  });
});

describe("игрок уходит посреди раунда", () => {
  it("его место занимает отдыхающий, остальные матчи не меняются", () => {
    const rng = seededRng(2);
    const tournament = start(10, 2, rng);
    const before = lastMatches(tournament);
    const leaving = before[0].teams[0][0];
    const resting = restingPlayers(tournament, 0).map((p) => p.id);

    const { tournament: after, outcome } = deactivatePlayer(tournament, leaving, rng, 0);

    expect(outcome.kind).toBe("substituted");
    const substitute = outcome.kind === "substituted" ? outcome.by : "";
    expect(resting).toContain(substitute);
    expect(matchPlayers(lastMatches(after)[0])).toContain(substitute);
    expect(matchPlayers(lastMatches(after)[0])).not.toContain(leaving);
    expect(lastMatches(after)[1]).toEqual(before[1]);
    expectValidRound(after);
  });

  it("на замену выходит отдыхающий с наименьшим числом матчей", () => {
    const rng = seededRng(9);
    let tournament = playRounds(start(9, 2, rng), 4, rng);
    const current = lastRound(tournament);
    tournament = addPlayers(tournament, [newcomer("Новичок"), newcomer("Ещё новичок")], rng, current);
    const history = buildHistory(tournament.rounds.slice(0, -1));
    const games = (id: string) =>
      (history.games.get(id) ?? 0) + (tournament.players.find((p) => p.id === id)?.credit ?? 0);
    const lowest = Math.min(...restingPlayers(tournament, current).map((p) => games(p.id)));

    const leaving = lastMatches(tournament)[0].teams[1][1];
    const { outcome } = deactivatePlayer(tournament, leaving, rng, current);

    expect(outcome.kind === "substituted" && games(outcome.by)).toBe(lowest);
  });

  it("без отдыхающих матч снимается, а трое оставшихся отдыхают", () => {
    const rng = seededRng(4);
    const tournament = start(8, 2, rng);
    const leaving = lastMatches(tournament)[1].teams[0][1];

    const { tournament: after, outcome } = deactivatePlayer(tournament, leaving, rng, 0);

    expect(outcome).toEqual({ kind: "match-cancelled", court: 1 });
    expect(lastMatches(after)).toHaveLength(1);
    expect(restingPlayers(after, 0)).toHaveLength(3);
  });

  it("ушедший из матча со счётом сохраняет результат и не попадает в следующий раунд", () => {
    const rng = seededRng(6);
    const scored = setScore(start(8, 2, rng), 0, 0, [11, 5]);
    const leaving = scored.rounds[0].matches[0].teams[0][0];

    const { tournament: after, outcome } = deactivatePlayer(scored, leaving, rng, 0);
    const next = addRound(after, rng);

    expect(outcome.kind).toBe("not-in-match");
    expect(matchPlayers(after.rounds[0].matches[0])).toContain(leaving);
    expect(playersOf(next, 1)).not.toContain(leaving);
  });
});

describe("новые и вернувшиеся игроки", () => {
  it("опоздавший не играет все раунды подряд, догоняя остальных", () => {
    const rng = seededRng(8);
    let tournament = playRounds(start(9, 2, rng), 5, rng);
    tournament = addPlayers(tournament, [newcomer("Опоздавший")], rng, lastRound(tournament));
    const late = tournament.players[tournament.players.length - 1].id;

    tournament = playRounds(tournament, 10, rng);

    const played = tournament.rounds.slice(-10).filter((round) => round.matches.flatMap(matchPlayers).includes(late));
    expect(played.length).toBeLessThanOrEqual(9);
    expect(gamesSpread(tournament)).toBeLessThanOrEqual(1);
  });

  it("новый игрок отдыхает в идущем раунде и из отдыхающих собирается ещё матч", () => {
    const rng = seededRng(10);
    let tournament = start(7, 2, rng);
    expect(canAddMatchFromResting(tournament, 0)).toBe(false);

    tournament = addPlayers(tournament, [newcomer("Восьмой")], rng, 0);
    expect(restingPlayers(tournament, 0)).toHaveLength(4);
    expect(canAddMatchFromResting(tournament, 0)).toBe(true);

    const first = lastMatches(tournament)[0];
    tournament = addMatchFromResting(tournament, 0, rng);
    expect(lastMatches(tournament)).toHaveLength(2);
    expect(lastMatches(tournament)[0]).toEqual(first);
    expectValidRound(tournament);
  });

  it("вернувшийся после паузы не получает преимущества за пропущенные раунды", () => {
    const rng = seededRng(12);
    let tournament = start(9, 2, rng);
    const paused = restingPlayers(tournament, 0)[0].id;
    tournament = deactivatePlayer(tournament, paused, rng, 0).tournament;
    tournament = playRounds(tournament, 6, rng);

    tournament = playRounds(activatePlayer(tournament, paused, rng, lastRound(tournament)), 8, rng);

    expect(gamesSpread(tournament)).toBeLessThanOrEqual(1);
  });

  it("игрок без результатов удаляется из списка и из всех матчей, игрок с результатом остаётся", () => {
    const rng = seededRng(13);
    const tournament = setScore(start(9, 2, rng, 4), 0, 0, [11, 8]);
    const scored = tournament.rounds[0].matches[0].teams[0][0];
    const unscored = tournament.rounds[0].matches[1].teams[0][0];

    expect(removePlayer(tournament, scored, rng, 1)).toBe(tournament);

    const after = removePlayer(tournament, unscored, rng, 1);
    expect(after.players).toHaveLength(8);
    expect(after.rounds.flatMap((round) => round.matches.flatMap(matchPlayers))).not.toContain(unscored);
    after.rounds.forEach((_, round) => expectValidRound(after, round));
  });
});

describe("возврат игроков в идущий раунд", () => {
  it("вернувшийся снова собирает матч, который сняли из-за его ухода", () => {
    const rng = seededRng(21);
    const tournament = start(8, 2, rng);
    const leaving = tournament.rounds[0].matches[1].teams[0][0];
    const benched = deactivatePlayer(tournament, leaving, rng, 0).tournament;
    expect(benched.rounds[0].matches).toHaveLength(1);

    const back = seatResting(activatePlayer(benched, leaving, rng, 0), 0, rng);

    expect(back.rounds[0].matches).toHaveLength(2);
    expect(restingPlayers(back, 0)).toHaveLength(0);
    expect(back.rounds[0].matches[0]).toEqual(tournament.rounds[0].matches[0]);
  });

  it("не добавляет матч в раунд, где весь счёт уже внесён", () => {
    const rng = seededRng(22);
    const played = setScore(start(7, 2, rng), 0, 0, [11, 5]);

    const grown = seatResting(addPlayers(played, [newcomer("Опоздавший")], rng, 0), 0, rng);

    expect(grown.rounds[0].matches).toHaveLength(1);
    expect(restingPlayers(grown, 0)).toHaveLength(4);
  });

  it("ничего не меняет, пока отдыхающих меньше четырёх", () => {
    const rng = seededRng(23);
    const tournament = start(9, 2, rng);

    expect(seatResting(tournament, 0, rng)).toBe(tournament);
  });
});

describe("ручная замена", () => {
  it("меняет игрока в матче на отдыхающего", () => {
    const rng = seededRng(14);
    const tournament = start(6, 1, rng);
    const playing = lastMatches(tournament)[0].teams[0][0];
    const resting = restingPlayers(tournament, 0)[0].id;

    const after = swapPlayers(tournament, 0, playing, resting);

    expect(lastMatches(after)[0].teams[0][0]).toBe(resting);
    expect(restingPlayers(after, 0).map((p) => p.id)).toContain(playing);
  });

  it("меняет местами игроков двух матчей", () => {
    const rng = seededRng(15);
    const tournament = start(8, 2, rng);
    const [first, second] = lastMatches(tournament);
    const a = first.teams[0][0];
    const b = second.teams[1][1];

    const after = lastMatches(swapPlayers(tournament, 0, a, b));

    expect(after[0].teams[0][0]).toBe(b);
    expect(after[1].teams[1][1]).toBe(a);
  });

  it("не трогает матч, в котором уже есть счёт", () => {
    const rng = seededRng(16);
    const scored = setScore(start(8, 2, rng), 0, 0, [11, 9]);
    const a = lastMatches(scored)[0].teams[0][0];
    const b = lastMatches(scored)[1].teams[0][0];

    expect(swapPlayers(scored, 0, a, b)).toBe(scored);
  });

  it("выбывшего, который остался в матче пропущенного раунда, можно заменить", () => {
    const rng = seededRng(17);
    const tournament = start(9, 2, rng, 3);
    const leaving = tournament.rounds[0].matches[0].teams[0][0];
    const benched = deactivatePlayer(tournament, leaving, rng, 1).tournament;
    expect(playersOf(benched, 0)).toContain(leaving);

    const after = swapPlayers(benched, 0, leaving, restingPlayers(benched, 0)[0].id);

    expect(playersOf(after, 0)).not.toContain(leaving);
    expectValidRound(after, 0);
  });
});

describe("разбор имён", () => {
  it("читает список по строкам и через запятую, убирая нумерацию и маркеры", () => {
    expect(parseNames("1. Аня\n2) Борис\n- Вика, Гена;  Дима \n\n• Егор")).toEqual([
      "Аня",
      "Борис",
      "Вика",
      "Гена",
      "Дима",
      "Егор",
    ]);
  });

  it("из вставленного списка берутся только имена, которых ещё нет", () => {
    expect(splitNewNames("1. Аня\n2. борис\nВика\nаня", ["Борис", "Гена"])).toEqual({
      fresh: ["Аня", "Вика"],
      repeated: ["борис", "аня"],
    });
  });

  it("текст без имён ничего не добавляет", () => {
    expect(splitNewNames(" \n, ;\n", ["Борис"])).toEqual({ fresh: [], repeated: [] });
  });

  it("находит повторы без учёта регистра", () => {
    expect(duplicateNames(["Саша", "Аня", "саша"])).toEqual(["Саша", "саша"]);
    expect(duplicateNames(["Саша", "Аня"])).toEqual([]);
  });
});
