import { DEFAULT_RATING, MAX_RATING, MIN_RATING, fromLegacyLevel } from "./rating";
import type { Match, Player, Round, Tournament } from "./types";

export type Role = "owner" | "viewer";

/** Турнир на устройстве: свой (`owner`) или копия по ссылке, которую нельзя править (`viewer`). */
export interface Saved {
  role: Role;
  tournament: Tournament;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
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
  return { id, rev, name, format, ratingScale: "dupr", courts, players: parsedPlayers, rounds: parsedRounds };
}

export function parseSaved(text: string | null): Saved | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!isObject(value) || (value.role !== "owner" && value.role !== "viewer")) return null;
    const tournament = parseTournament(value.tournament);
    return tournament ? { role: value.role, tournament } : null;
  } catch {
    return null;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function pipeThrough(bytes: Uint8Array, transform: GenericTransformStream): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const PLAIN = "0";
const DEFLATED = "1";

/** Упаковывает турнир в строку для ссылки; сжимает, если браузер это умеет. */
export async function encodeShare(tournament: Tournament): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(tournament));
  if (typeof CompressionStream === "undefined") return PLAIN + toBase64Url(bytes);
  return DEFLATED + toBase64Url(await pipeThrough(bytes, new CompressionStream("deflate-raw")));
}

export async function decodeShare(text: string): Promise<Tournament | null> {
  try {
    const packed = fromBase64Url(text.slice(1));
    const bytes = text[0] === DEFLATED ? await pipeThrough(packed, new DecompressionStream("deflate-raw")) : packed;
    return parseTournament(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

export type LinkDecision = "open-as-viewer" | "ignore-older" | "ask-replace";

/**
 * Решает, что делать с турниром из ссылки. Свой турнир ссылка молча не заменяет:
 * организатор, открывший собственную старую ссылку, не должен потерять свежие результаты.
 */
export function decideLink(local: Saved | null, linked: Tournament): LinkDecision {
  if (!local || local.role === "viewer") return "open-as-viewer";
  if (local.tournament.id === linked.id && linked.rev <= local.tournament.rev) return "ignore-older";
  return "ask-replace";
}
