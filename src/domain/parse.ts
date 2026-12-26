import { dropSchedule } from "./mix";
import { DEFAULT_RATING, MAX_RATING, MIN_RATING, fromLegacyLevel } from "./rating";
import type { Match, Player, Round, Tournament } from "./types";

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * Читает рейтинг игрока. В турнирах без отметки шкалы стоит уровень прежней шкалы от 1 до 5 или нет ничего:
 * уровень переводится в рейтинг, а игрок без уровня считается средним.
 */
function parseRating(value: unknown, legacy: boolean): number {
  if (typeof value !== "number") return DEFAULT_RATING;
  if (legacy) return value >= 1 && value <= 5 ? fromLegacyLevel(value) : DEFAULT_RATING;
  return value >= MIN_RATING && value <= MAX_RATING ? value : DEFAULT_RATING;
}

function parsePlayer(value: unknown, legacy: boolean): Player | null {
  if (!isObject(value)) return null;
  const { id, name, active, credit } = value;
  if (typeof id !== "string" || typeof name !== "string" || typeof active !== "boolean" || !isCount(credit)) return null;
  return { id, name, active, credit, rating: parseRating(value.rating, legacy) };
}

function parseMatch(value: unknown, known: Set<string>): Match | null {
  if (!isObject(value) || !isCount(value.court) || !Array.isArray(value.teams) || value.teams.length !== 2) return null;
  const ids = value.teams.flat();
  const validTeams = value.teams.every((team) => Array.isArray(team) && team.length === 2);
  if (!validTeams || new Set(ids).size !== 4 || !ids.every((id) => typeof id === "string" && known.has(id))) return null;

  const score = value.score;
  const validScore = score === null || (Array.isArray(score) && score.length === 2 && score.every(isCount));
  if (!validScore) return null;
  return { court: value.court, teams: value.teams as Match["teams"], score: score as Match["score"] };
}

function parseRound(value: unknown, known: Set<string>): Round | null {
  if (!isObject(value) || !Array.isArray(value.matches)) return null;
  const matches = value.matches.map((match) => parseMatch(match, known));
  return matches.every((match): match is Match => match !== null) ? { matches } : null;
}

/** Превращает прочитанные данные в турнир или возвращает null, если они повреждены. */
export function parseTournament(value: unknown): Tournament | null {
  if (!isObject(value)) return null;
  const { id, rev, name, courts, players, rounds } = value;
  if (typeof id !== "string" || !isCount(rev) || typeof name !== "string") return null;
  if (!Array.isArray(courts) || courts.length === 0 || !courts.every((court) => typeof court === "string")) return null;
  if (!Array.isArray(players) || !Array.isArray(rounds) || rounds.length === 0) return null;

  const parsedPlayers = players.map((player) => parsePlayer(player, value.ratingScale !== "dupr"));
  if (!parsedPlayers.every((player): player is Player => player !== null)) return null;

  const known = new Set(parsedPlayers.map((player) => player.id));
  const parsedRounds = rounds.map((round) => parseRound(round, known));
  if (known.size !== parsedPlayers.length || !parsedRounds.every((round): round is Round => round !== null)) return null;

  // Турниры, сохранённые до появления мексикано, и турниры с незнакомым форматом — это американо.
  const format = value.format === "mexicano" || value.format === "mix" ? value.format : "americano";
  const outdated = format === "mix" && typeof value.stopped !== "boolean";
  const played = outdated ? dropSchedule(parsedRounds) : { rounds: parsedRounds, stopped: value.stopped === true };
  return { id, rev, name, format, ratingScale: "dupr", courts, players: parsedPlayers, ...played };
}
