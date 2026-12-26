import { matchPlayers } from "./history";
import { fillCourts, liveMatches, reopenMatch, trimRounds } from "./mix";
import { isObject, parseTournament } from "./parse";
import { playsNonstop } from "./tournament";
import type { Match, Round, Team, Tournament } from "./types";

/**
 * Правила общего ввода счёта. Их применяют и сервер, и телефон: телефон показывает правку сразу,
 * не дожидаясь ответа, и видит ровно то, что получится на сервере.
 */

/** Организатор меняет состав и раунды, по ссылке для счёта вносят счёт, по ссылке для просмотра только смотрят. */
export type RoomRole = "owner" | "scorer" | "viewer";

export type Score = Match["score"];

/** Счёт одного матча. Матч задан составом, а не номером: пока правка идёт, раунд могли пересоставить. */
export interface ScoreEdit {
  kind: "score";
  round: number;
  teams: [Team, Team];
  /** Счёт, который видел вносивший: если на сервере уже другой, правка не применяется молча. */
  was: Score;
  score: Score;
}

/** Состав, корты и раунды организатора. Счёт из них не берётся: он приходит отдельными правками. */
export interface LineupEdit {
  kind: "lineup";
  tournament: Tournament;
  /**
   * Матчи микса, которые шли на экране организатора до правки. По ним видно, какой матч он снял сам,
   * а какой собрали на сервере, пока правка была в пути.
   */
  seen?: Array<[Team, Team]>;
}

export type Edit = ScoreEdit | LineupEdit;

export type Outcome =
  /** `kept` — раунды, оставшиеся прежними: в них есть счёт матча, которого нет в новом составе. В миксе — раунды сыгранных матчей, замена в которых опоздала. */
  | { kind: "applied"; kept: number[] }
  /** Счёт матча успели внести или исправить: правка ждёт решения вносившего. */
  | { kind: "conflict"; current: Score }
  /** Такого матча в раунде больше нет. */
  | { kind: "no-match" };

const sameTeams = (x: [Team, Team], y: [Team, Team]) => x.flat().join() === y.flat().join();

export const sameScore = (x: Score, y: Score) => x === y || (x !== null && y !== null && x[0] === y[0] && x[1] === y[1]);

export function findMatch(tournament: Tournament, round: number, teams: [Team, Team]): Match | undefined {
  return tournament.rounds[round]?.matches.find((match) => sameTeams(match.teams, teams));
}

function applyScore(tournament: Tournament, edit: ScoreEdit): { tournament: Tournament; outcome: Outcome } {
  const target = findMatch(tournament, edit.round, edit.teams);
  if (!target) return { tournament, outcome: { kind: "no-match" } };
  // Правку повторяют после обрыва связи, не зная, дошла ли она: второй раз она ничего не меняет.
  if (sameScore(target.score, edit.score)) return { tournament, outcome: { kind: "applied", kept: [] } };
  if (!sameScore(target.score, edit.was)) return { tournament, outcome: { kind: "conflict", current: target.score } };
  const updated = { ...target, score: edit.score };
  const rounds = tournament.rounds.map((round, index) =>
    index === edit.round ? { matches: round.matches.map((match) => (match === target ? updated : match)) } : round,
  );
  const scored = { ...tournament, rounds, rev: tournament.rev + 1 };
  return { tournament: playsNonstop(tournament.format) ? moveOn(scored, target, updated) : scored, outcome: { kind: "applied", kept: [] } };
}

/** Микс после счёта: доигранный матч освобождает корт, стёртый по ошибке возвращается, исправленный ничего не меняет. */
function moveOn(tournament: Tournament, before: Match, after: Match): Tournament {
  if (after.score === null) return fillCourts(reopenMatch(tournament, after));
  return before.score === null ? fillCourts(tournament) : tournament;
}

/** Правка состава, которая превращает турнир `before` в `next`. */
export function lineupEdit(before: Tournament, next: Tournament): LineupEdit {
  const edit: LineupEdit = { kind: "lineup", tournament: next };
  return playsNonstop(next.format) ? { ...edit, seen: liveMatches(before).map((match) => match.teams) } : edit;
}

/** Правки, которые превращают `before` в `after`: сначала счёт, потом состав. Счёт из правки состава сервер не берёт. */
export function editsBetween(before: Tournament, after: Tournament): Edit[] {
  const edits: Edit[] = [];
  let state = before;
  after.rounds.forEach(({ matches }, round) => {
    for (const { teams, score } of matches) {
      // Счёт микса собирает новые матчи, поэтому матч ищется в турнире, где уже учтены предыдущие правки.
      const target = findMatch(state, round, teams);
      if (!target || sameScore(target.score, score)) continue;
      const edit: ScoreEdit = { kind: "score", round, teams, was: target.score, score };
      edits.push(edit);
      state = applyEdit(state, edit).tournament;
    }
  });
  return [...edits, lineupEdit(state, after)];
}

/** Собирает итог правки состава: сыгравший, но удалённый из списка возвращается выбывшим, иначе матч остался бы без имени. */
function withLineup(current: Tournament, incoming: Tournament, rounds: Round[]): Tournament {
  const known = new Set(incoming.players.map((player) => player.id));
  const needed = new Set(rounds.flatMap((round) => round.matches.flatMap(matchPlayers)));
  const returned = current.players
    .filter((player) => needed.has(player.id) && !known.has(player.id))
    .map((player) => ({ ...player, active: false }));
  return { ...incoming, players: [...incoming.players, ...returned], rounds, rev: Math.max(current.rev, incoming.rev) + 1 };
}

/**
 * Правка состава в миксе. Сыгранное остаётся как есть, а идущие матчи берутся от организатора; матчи, которых он
 * не видел, остаются на кортах, если не спорят с его правкой за корт или игрока.
 */
function applyMixLineup(current: Tournament, { tournament: incoming, seen = [] }: LineupEdit): { tournament: Tournament; outcome: Outcome } {
  const wasSeen = (match: Match) => seen.some((teams) => sameTeams(teams, match.teams));
  const live = liveMatches(current);
  const incomingLive = liveMatches(incoming);
  const rounds = current.rounds.map((round): Round => ({ matches: round.matches.filter((match) => !live.includes(match)) }));
  const active = new Set(incoming.players.filter((player) => player.active).map((player) => player.id));
  const taken: Match[] = [];
  const kept = new Set<number>();

  const accept = (index: number, match: Match) => {
    while (rounds.length <= index) rounds.push({ matches: [] });
    rounds[index].matches.push({ ...match, score: null });
    taken.push(match);
  };
  const isFree = (match: Match) =>
    match.court < incoming.courts.length &&
    matchPlayers(match).every((id) => active.has(id)) &&
    !taken.some((other) => other.court === match.court || matchPlayers(other).some((id) => matchPlayers(match).includes(id)));

  incoming.rounds.forEach(({ matches }, index) => {
    for (const match of matches.filter((candidate) => incomingLive.includes(candidate))) {
      const mine = findMatch(current, index, match.teams);
      if (mine) {
        if (live.includes(mine)) accept(index, match);
        continue;
      }
      // Матч был на экране, но на сервере его уже сняли: там стёрли счёт, после которого он собран.
      if (wasSeen(match)) continue;
      const sameCourt = current.rounds[index]?.matches.find((other) => other.court === match.court);
      if (sameCourt && live.includes(sameCourt)) accept(index, match);
      else if (sameCourt && wasSeen(sameCourt)) kept.add(index);
      else accept(Math.max(index, current.rounds.length), match);
    }
  });
  current.rounds.forEach(({ matches }, index) => {
    for (const match of matches) if (live.includes(match) && !wasSeen(match) && isFree(match)) accept(index, match);
  });

  const sorted = rounds.map(({ matches }) => ({ matches: [...matches].sort((x, y) => x.court - y.court) }));
  return {
    tournament: fillCourts(withLineup(current, incoming, trimRounds(sorted))),
    outcome: { kind: "applied", kept: [...kept] },
  };
}

const sameLineup = (x: Round, y: Round | undefined) =>
  y !== undefined && x.matches.length === y.matches.length && x.matches.every((match, i) => sameTeams(match.teams, y.matches[i].teams));

/**
 * Берёт состав и раунды из `incoming`, а счёт из `current`. Раунд, где сыгран матч, которого в новом составе нет,
 * остаётся прежним: люди уже сыграли по старому расписанию, и их счёт важнее пересоставленных пар.
 */
function applyLineup(current: Tournament, incoming: Tournament): { tournament: Tournament; outcome: Outcome } {
  const kept: number[] = [];
  const isPlayedAside = (round: Round, next: Round | undefined) =>
    round.matches.some((match) => match.score !== null && !next?.matches.some((other) => sameTeams(other.teams, match.teams)));

  const lastKept = current.rounds.reduce((last, round, index) => (isPlayedAside(round, incoming.rounds[index]) ? index : last), -1);
  const length = Math.max(incoming.rounds.length, lastKept + 1);
  const rounds = Array.from({ length }, (_, index): Round => {
    const mine = current.rounds[index];
    const next = incoming.rounds[index];
    if (mine && (!next || isPlayedAside(mine, next))) {
      if (!sameLineup(mine, next)) kept.push(index);
      return mine;
    }
    return { matches: next.matches.map((match) => ({ ...match, score: findMatch(current, index, match.teams)?.score ?? null })) };
  });

  return { tournament: withLineup(current, incoming, rounds), outcome: { kind: "applied", kept } };
}

export function applyEdit(tournament: Tournament, edit: Edit): { tournament: Tournament; outcome: Outcome } {
  if (edit.kind === "score") return applyScore(tournament, edit);
  return playsNonstop(tournament.format) ? applyMixLineup(tournament, edit) : applyLineup(tournament, edit.tournament);
}

/** Может ли роль внести такую правку. */
export function mayEdit(role: RoomRole, edit: Edit): boolean {
  return role === "owner" || (role === "scorer" && edit.kind === "score");
}

const MAX_POINTS = 99;

function isScore(value: unknown): value is Score {
  if (value === null) return true;
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((points) => Number.isInteger(points) && points >= 0 && points <= MAX_POINTS)
  );
}

const isTeam = (value: unknown): value is Team =>
  Array.isArray(value) && value.length === 2 && value.every((id) => typeof id === "string");

const isTeams = (value: unknown): value is [Team, Team] => Array.isArray(value) && value.length === 2 && value.every(isTeam);

/** Читает правку, пришедшую по сети или из хранилища; повреждённая превращается в null. */
export function parseEdit(value: unknown): Edit | null {
  if (!isObject(value)) return null;
  if (value.kind === "lineup") {
    const tournament = parseTournament(value.tournament);
    if (!tournament) return null;
    if (value.seen === undefined) return { kind: "lineup", tournament };
    return Array.isArray(value.seen) && value.seen.every(isTeams) ? { kind: "lineup", tournament, seen: value.seen } : null;
  }
  if (value.kind !== "score") return null;
  const { round, teams, was, score } = value;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 0) return null;
  if (!isTeams(teams) || !isScore(was) || !isScore(score)) return null;
  return { kind: "score", round, teams, was, score };
}

/** Телефон → сервер. Кроме них телефон шлёт строку `PING`, на которую отвечает сама площадка. */
export type ClientMessage = { type: "hello"; key: string } | { type: "edit"; id: string; edit: Edit } | { type: "end" };

/** Сервер → телефон. */
export type ServerMessage =
  | { type: "welcome"; role: RoomRole; tournament: Tournament }
  | { type: "state"; tournament: Tournament }
  | { type: "done"; id: string; outcome: Outcome; tournament: Tournament }
  /** Турнира на сервере нет: его закрыл организатор, истёк срок хранения или ссылка неверна. */
  | { type: "gone" };

export const PING = "ping";
export const PONG = "pong";

/** Ключи доступа к турниру: у каждой ссылки свой. */
export type RoomKeys = Record<RoomRole, string>;

export interface NewRoom {
  id: string;
  keys: RoomKeys;
}

/** Сколько дней сервер хранит турнир после последней правки. */
export const KEEP_DAYS = 30;
