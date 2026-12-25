import { parseTournament } from "../../src/domain/parse";
import type { NewRoom, RoomKeys } from "../../src/domain/shared";
import { type Env, MAX_MESSAGE } from "./env";

export { Room } from "./room";

/** Строчные буквы и цифры без похожих знаков. */
const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function randomId(length: number): string {
  // Остаток от деления чуть чаще даёт первые буквы алфавита; секретом служит ключ, а не идентификатор.
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => ID_ALPHABET[byte % ID_ALPHABET.length]).join("");
}

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function createRoom(request: Request, env: Env): Promise<Response> {
  const { success } = await env.CREATE_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" });
  if (!success) return new Response("Слишком много новых турниров, повторите через минуту", { status: 429 });

  const text = await request.text();
  if (text.length > MAX_MESSAGE) return new Response("Турнир слишком большой", { status: 413 });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return new Response("Турнир повреждён", { status: 400 });
  }
  const tournament = parseTournament(value);
  if (!tournament) return new Response("Турнир повреждён", { status: 400 });

  const id = randomId(10);
  const keys: RoomKeys = { owner: randomKey(), scorer: randomKey(), viewer: randomKey() };
  await env.ROOMS.getByName(id).create(keys, tournament);
  return Response.json({ id, keys } satisfies NewRoom, { status: 201 });
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const origin = request.headers.get("Origin") ?? "";
    if (!env.ALLOWED_ORIGINS.split(" ").includes(origin)) return new Response("Нет доступа", { status: 403 });

    const room = pathname.match(/^\/rooms\/([a-z0-9]{10})$/)?.[1];
    if (room) {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("Нужен WebSocket", { status: 426 });
      return env.ROOMS.getByName(room).fetch(request);
    }

    if (pathname !== "/rooms") return new Response("Не найдено", { status: 404 });
    const cors = { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
    if (request.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" },
      });
    if (request.method !== "POST") return new Response("Не поддерживается", { status: 405, headers: cors });
    const response = await createRoom(request, env);
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },
} satisfies ExportedHandler<Env>;
