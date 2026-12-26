import { DurableObject } from "cloudflare:workers";
import { parseTournament } from "../../src/domain/parse";
import {
  type ClientMessage,
  type Edit,
  KEEP_DAYS,
  type Outcome,
  PING,
  PONG,
  type RoomKeys,
  type RoomRole,
  type ServerMessage,
  applyEdit,
  mayEdit,
  parseEdit,
} from "../../src/domain/shared";
import type { Tournament } from "../../src/domain/types";
import { type Env, MAX_MESSAGE } from "./env";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Коды закрытия из диапазона, отведённого приложениям. */
const GONE = 4404;
const BAD_MESSAGE = 4400;

/** Соединение могло закрыться только что: ошибка одного телефона не должна сорвать рассылку остальным. */
function send(socket: WebSocket, message: ServerMessage): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // Телефон подключится заново и получит свежее состояние.
  }
}

function parseMessage(text: string): ClientMessage | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && "type" in value ? (value as ClientMessage) : null;
  } catch {
    return null;
  }
}

/**
 * Один общий турнир. Площадка передаёт сообщения объекту по одному, а чтение и запись здесь синхронные,
 * поэтому две правки не могут прочитать одно и то же состояние и затереть друг друга.
 */
export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // На проверку связи отвечает площадка: спящий объект она не будит.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async create(keys: RoomKeys, tournament: Tournament): Promise<void> {
    if (this.ctx.storage.kv.get("keys")) throw new Error("Турнир с таким идентификатором уже есть");
    this.ctx.storage.kv.put("keys", keys);
    await this.save(tournament);
  }

  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = typeof data === "string" && data.length <= MAX_MESSAGE ? parseMessage(data) : null;
    if (!message) return socket.close(BAD_MESSAGE, "Непонятное сообщение");

    // Турнир могла сохранить прежняя версия сервера: чтение приводит его к нынешнему виду.
    const tournament = parseTournament(this.ctx.storage.kv.get("tournament"));
    if (!tournament) return this.dismiss(socket);

    if (message.type === "hello") {
      const keys = this.ctx.storage.kv.get<RoomKeys>("keys");
      const role = (["owner", "scorer", "viewer"] as const).find((name) => keys?.[name] === message.key);
      if (!role) return this.dismiss(socket);
      // Роль хранится у соединения: после сна объекта память пуста, а соединение живо.
      socket.serializeAttachment(role);
      return send(socket, { type: "welcome", role, tournament });
    }

    const role = socket.deserializeAttachment() as RoomRole | null;
    if (!role) return socket.close(BAD_MESSAGE, "Сначала нужен ключ");
    if (message.type === "edit") return this.edit(socket, role, message.id, parseEdit(message.edit), tournament);
    if (message.type === "end" && role === "owner") return this.erase();
  }

  /** На каждую правку приходит ответ, иначе телефон слал бы её бесконечно. */
  private async edit(author: WebSocket, role: RoomRole, id: string, edit: Edit | null, tournament: Tournament): Promise<void> {
    const foreign = edit?.kind === "lineup" && edit.tournament.id !== tournament.id;
    const result: { tournament: Tournament; outcome: Outcome } =
      edit && !foreign && mayEdit(role, edit) ? applyEdit(tournament, edit) : { tournament, outcome: { kind: "no-match" } };
    if (result.tournament !== tournament) {
      await this.save(result.tournament);
      for (const socket of this.ctx.getWebSockets())
        if (socket !== author && socket.deserializeAttachment()) send(socket, { type: "state", tournament: result.tournament });
    }
    send(author, { type: "done", id, outcome: result.outcome, tournament: result.tournament });
  }

  async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code);
    else socket.close();
  }

  async alarm(): Promise<void> {
    await this.erase();
  }

  private async save(tournament: Tournament): Promise<void> {
    this.ctx.storage.kv.put("tournament", tournament);
    await this.ctx.storage.setAlarm(Date.now() + (Number(this.env.KEEP_MS) || KEEP_DAYS * DAY_MS));
  }

  private async erase(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    for (const socket of this.ctx.getWebSockets()) this.dismiss(socket);
  }

  private dismiss(socket: WebSocket): void {
    send(socket, { type: "gone" });
    socket.close(GONE, "Турнира нет");
  }
}
