import { isObject, parseTournament } from "./parse";
import type { Tournament } from "./types";

export type Role = "owner" | "viewer";

/** Турнир на устройстве: свой (`owner`) или копия по ссылке, которую нельзя править (`viewer`). */
export interface Saved {
  role: Role;
  tournament: Tournament;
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
