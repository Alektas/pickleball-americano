import { matchPlayers } from "./history";
import { isObject, parseTournament } from "./parse";
import { adaptRounds, isRoundDone } from "./tournament";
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
}

export type Edit = ScoreEdit | LineupEdit;

export type Outcome =
  /** `kept` — раунды, оставшиеся прежними: в них есть счёт матча, которого нет в новом составе. */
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
  const rounds = tournament.rounds.map((round, index) =>
    index === edit.round
      ? { matches: round.matches.map((match) => (match === target ? { ...match, score: edit.score } : match)) }
      : round,
  );
  const scored = { ...tournament, rounds, rev: tournament.rev + 1 };
  // Исправление счёта расписание не меняет: по нему, возможно, уже играют.
  const next = target.score === null ? adaptRounds(scored, edit.round) : scored;
  return { tournament: next, outcome: { kind: "applied", kept: [] } };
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

  const known = new Set(incoming.players.map((player) => player.id));
  const needed = new Set(rounds.flatMap((round) => round.matches.flatMap(matchPlayers)));
  // Удалённый из списка, но успевший сыграть возвращается выбывшим: без него матч остался бы без имени.
  const returned = current.players
    .filter((player) => needed.has(player.id) && !known.has(player.id))
    .map((player) => ({ ...player, active: false }));

  const rev = Math.max(current.rev, incoming.rev) + 1;
  return {
    tournament: { ...incoming, players: [...incoming.players, ...returned], rounds, rev },
    outcome: { kind: "applied", kept },
  };
}

/** Раунд, после которого микс составил следующие раунды заново; null, если расписание изменилось не из-за счёта. */
export function adaptedRound(before: Tournament, after: Tournament): number | null {
  if (after.format !== "mix" || before.rounds.length !== after.rounds.length) return null;
  const finished = after.rounds.flatMap((round, index) => (isRoundDone(round) && !isRoundDone(before.rounds[index]) ? [index] : []));
  if (finished.length !== 1) return null;
  const changed = after.rounds.some((round, index) => index > finished[0] && !sameLineup(round, before.rounds[index]));
  return changed ? finished[0] : null;
}

export function applyEdit(tournament: Tournament, edit: Edit): { tournament: Tournament; outcome: Outcome } {
  return edit.kind === "score" ? applyScore(tournament, edit) : applyLineup(tournament, edit.tournament);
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

/** Читает правку, пришедшую по сети или из хранилища; повреждённая превращается в null. */
export function parseEdit(value: unknown): Edit | null {
  if (!isObject(value)) return null;
  if (value.kind === "lineup") {
    const tournament = parseTournament(value.tournament);
    return tournament && { kind: "lineup", tournament };
  }
  if (value.kind !== "score") return null;
  const { round, teams, was, score } = value;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 0) return null;
  if (!Array.isArray(teams) || teams.length !== 2 || !teams.every(isTeam) || !isScore(was) || !isScore(score)) return null;
  return { kind: "score", round, teams: teams as [Team, Team], was, score };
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
