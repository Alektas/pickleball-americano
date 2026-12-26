import { isObject, parseTournament } from "../domain/parse";
import {
  type ClientMessage,
  type Edit,
  type NewRoom,
  type Outcome,
  PING,
  type RoomRole,
  type Score,
  type ScoreEdit,
  type ServerMessage,
  applyEdit,
  parseEdit,
} from "../domain/shared";
import type { Tournament } from "../domain/types";

/** Почему сервер не принял счёт: матч уже с другим счётом или его больше нет в раунде. */
export type Refusal = Exclude<Outcome, { kind: "applied" }>;

export interface QueuedEdit {
  id: string;
  edit: Edit;
  /** Есть у счёта, который сервер не принял: он ждёт решения человека и сам не отправляется. */
  refused?: Refusal;
}

/** Общий турнир на устройстве. Хранится целиком, чтобы неотправленный счёт пережил закрытие вкладки. */
export interface RoomSession {
  id: string;
  key: string;
  role: RoomRole;
  /** Ключи для ссылок игрокам: есть только у организатора. */
  links?: { scorer: string; viewer: string };
  /** Последнее состояние, полученное с сервера. */
  server: Tournament;
  queue: QueuedEdit[];
}

export interface RoomHooks {
  /** Изменился турнир, очередь или связь. */
  onChange(): void;
  /** Турнира на сервере больше нет. */
  onGone(): void;
  /** Раунды, которые остались прежними, потому что в них уже внесли счёт. */
  onKept(rounds: number[]): void;
}

type OpenSocket = (id: string) => WebSocket;

const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 20000;
/** Сколько ждать ответа, прежде чем считать соединение мёртвым: телефон узнаёт об обрыве связи не сразу. */
const ANSWER_MS = 8000;
/** После сна соединение чаще мертво, чем живо, а на экране старый счёт: ждать столько же незачем. */
const WAKE_ANSWER_MS = 3000;
const PING_MS = 20000;

const newId = () => Math.random().toString(36).slice(2, 12);

const sameMatch = (x: ScoreEdit, y: Edit) => y.kind === "score" && y.round === x.round && y.teams.flat().join() === x.teams.flat().join();

function parseServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string" || !data.startsWith("{")) return null;
  try {
    const value: unknown = JSON.parse(data);
    if (!isObject(value)) return null;
    if (value.type === "gone") return { type: "gone" };
    // Сервер мог обновиться раньше страницы: незнакомый или повреждённый турнир лучше не показать, чем показать наполовину.
    const tournament = parseTournament(value.tournament);
    return tournament && ({ ...value, tournament } as ServerMessage);
  } catch {
    return null;
  }
}

/** Держит соединение с сервером, показывает правки сразу и досылает их, когда связь возвращается. */
export class RoomClient {
  private socket: WebSocket | null = null;
  private online_ = false;
  private stopped = false;
  private attempt = 0;
  /** Правка, на которую ждём ответа. Правки уходят по одной: порядок состава и счёта важен. */
  private sent: string | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private answerTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private view_: Tournament;

  constructor(
    private session_: RoomSession,
    private readonly hooks: RoomHooks,
    private readonly openSocket: OpenSocket,
  ) {
    this.view_ = this.fold();
  }

  get session(): RoomSession {
    return this.session_;
  }

  get online(): boolean {
    return this.online_;
  }

  /** Турнир с правками этого телефона, в том числе ещё не отправленными. */
  get view(): Tournament {
    return this.view_;
  }

  /** Счёт, который ещё не дошёл до сервера. */
  get pending(): ScoreEdit[] {
    return this.session_.queue.flatMap(({ edit, refused }) => (edit.kind === "score" && !refused ? [edit] : []));
  }

  /** Непринятый счёт, о котором пора спросить человека. */
  get refused(): (QueuedEdit & { edit: ScoreEdit; refused: Refusal }) | undefined {
    return this.session_.queue.find(
      (item): item is QueuedEdit & { edit: ScoreEdit; refused: Refusal } => item.refused !== undefined && item.edit.kind === "score",
    );
  }

  start(): void {
    this.stopped = false;
    this.connect();
    this.pingTimer = setInterval(() => this.check(), PING_MS);
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.pingTimer);
    this.drop();
  }

  /** Телефон проснулся или вернулась сеть: ждать очередной попытки незачем. */
  wake(): void {
    if (this.stopped) return;
    if (this.online_) this.check(WAKE_ANSWER_MS);
    else {
      this.attempt = 0;
      this.connect();
    }
  }

  /** Сеть пропала: обрыв виден сразу, не дожидаясь, пока ответ не придёт в срок. */
  sleep(): void {
    if (this.stopped) return;
    this.drop();
    this.hooks.onChange();
  }

  edit(edit: Edit): void {
    this.update({ queue: this.enqueue(edit) });
    this.flush();
  }

  /** Решение о непринятом счёте: внести поверх нового или оставить как есть. */
  settle(id: string, replace: boolean): void {
    const item = this.session_.queue.find((candidate) => candidate.id === id);
    if (!item || item.edit.kind !== "score") return;
    const queue = this.session_.queue.filter((candidate) => candidate !== item);
    if (replace && item.refused?.kind === "conflict")
      queue.push({ id: newId(), edit: { ...item.edit, was: item.refused.current } });
    this.update({ queue });
    this.flush();
  }

  /** Стирает турнир на сервере; без связи возвращает false и ничего не делает. */
  end(): boolean {
    if (!this.online_) return false;
    this.say({ type: "end" });
    return true;
  }

  /** Правки того же матча и подряд идущие составы сливаются в одну, пока не ушли на сервер. */
  private enqueue(edit: Edit): QueuedEdit[] {
    const queue = this.session_.queue.filter((item) => !(item.refused && edit.kind === "score" && sameMatch(edit, item.edit)));
    const waiting = (item: QueuedEdit | undefined): item is QueuedEdit =>
      item !== undefined && item.id !== this.sent && !item.refused;
    const last = queue[queue.length - 1];
    if (edit.kind === "lineup" && waiting(last) && last.edit.kind === "lineup")
      // Слитая правка меняет состав, который был до первой из них: матчей, собранных первой, сервер ещё не видел.
      return [...queue.slice(0, -1), { ...last, edit: { ...edit, seen: last.edit.seen } }];
    if (edit.kind === "score") {
      const earlier = queue.find((item) => waiting(item) && sameMatch(edit, item.edit));
      if (earlier?.edit.kind === "score") {
        const merged = { ...earlier, edit: { ...earlier.edit, score: edit.score } };
        return queue.map((item) => (item === earlier ? merged : item));
      }
    }
    return [...queue, { id: newId(), edit }];
  }

  private fold(): Tournament {
    return this.session_.queue
      .filter((item) => !item.refused)
      .reduce((tournament, item) => applyEdit(tournament, item.edit).tournament, this.session_.server);
  }

  private update(changes: Partial<RoomSession>): void {
    this.session_ = { ...this.session_, ...changes };
    this.view_ = this.fold();
    this.hooks.onChange();
  }

  private say(message: ClientMessage): void {
    this.socket?.send(JSON.stringify(message));
  }

  private flush(): void {
    if (!this.online_ || this.sent !== null) return;
    const next = this.session_.queue.find((item) => !item.refused);
    if (!next) return;
    this.sent = next.id;
    this.say({ type: "edit", id: next.id, edit: next.edit });
    this.expectAnswer();
  }

  private expectAnswer(limit = ANSWER_MS): void {
    clearTimeout(this.answerTimer);
    this.answerTimer = setTimeout(() => this.lost(), limit);
  }

  /** Проверяет соединение, которое молчит: мёртвое закроется и откроется заново. */
  private check(limit?: number): void {
    if (!this.online_ || this.sent !== null) return;
    this.socket?.send(PING);
    this.expectAnswer(limit);
  }

  private connect(): void {
    clearTimeout(this.retryTimer);
    this.drop();
    let socket: WebSocket;
    try {
      socket = this.openSocket(this.session_.id);
    } catch {
      this.retry();
      return;
    }
    this.socket = socket;
    // События прежнего соединения, пришедшие с опозданием, новое не трогают.
    const own = (handler: () => void) => () => {
      if (this.socket === socket) handler();
    };
    socket.onopen = own(() => this.say({ type: "hello", key: this.session_.key }));
    socket.onclose = own(() => this.lost());
    socket.onerror = own(() => this.lost());
    socket.onmessage = (event) => {
      if (this.socket === socket) this.receive(event.data);
    };
    this.expectAnswer();
  }

  private receive(data: unknown): void {
    if (this.sent === null) clearTimeout(this.answerTimer);
    const message = parseServerMessage(data);
    if (!message) return;
    switch (message.type) {
      case "gone":
        this.stop();
        this.hooks.onGone();
        return;
      case "welcome":
        this.online_ = true;
        this.attempt = 0;
        this.update({ role: message.role, server: message.tournament });
        break;
      case "state":
        this.update({ server: message.tournament });
        break;
      case "done": {
        if (message.id !== this.sent) return;
        this.sent = null;
        clearTimeout(this.answerTimer);
        this.settleAnswer(message.id, message.outcome, message.tournament);
        break;
      }
    }
    this.flush();
  }

  private settleAnswer(id: string, outcome: Outcome, server: Tournament): void {
    const queue = this.session_.queue.flatMap((item) => {
      if (item.id !== id) return [item];
      // Состав, который сервер отклонил, повторять незачем: на экране встанет состав с сервера.
      return outcome.kind === "applied" || item.edit.kind === "lineup" ? [] : [{ ...item, refused: outcome }];
    });
    this.update({ queue, server });
    if (outcome.kind === "applied" && outcome.kept.length > 0) this.hooks.onKept(outcome.kept);
  }

  private lost(): void {
    this.drop();
    this.retry();
    this.hooks.onChange();
  }

  private retry(): void {
    if (this.stopped) return;
    const limit = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.attempt);
    this.attempt += 1;
    // Разброс, чтобы после общего обрыва телефоны не пришли все сразу.
    this.retryTimer = setTimeout(() => this.connect(), limit * (0.5 + Math.random() / 2));
  }

  private drop(): void {
    clearTimeout(this.retryTimer);
    clearTimeout(this.answerTimer);
    const socket = this.socket;
    this.socket = null;
    this.online_ = false;
    this.sent = null;
    socket?.close();
  }
}

function parseRefusal(value: unknown): Refusal | undefined {
  if (!isObject(value)) return undefined;
  if (value.kind === "no-match") return { kind: "no-match" };
  return value.kind === "conflict" ? { kind: "conflict", current: value.current as Score } : undefined;
}

/** Читает общий турнир из хранилища; повреждённый превращается в null. */
export function parseSession(text: string | null): RoomSession | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!isObject(value) || typeof value.id !== "string" || typeof value.key !== "string") return null;
    if (value.role !== "owner" && value.role !== "scorer" && value.role !== "viewer") return null;
    const server = parseTournament(value.server);
    if (!server || !Array.isArray(value.queue)) return null;
    const queue = value.queue.flatMap((item): QueuedEdit[] => {
      const edit = isObject(item) && typeof item.id === "string" ? parseEdit(item.edit) : null;
      return edit ? [{ id: item.id, edit, refused: parseRefusal(item.refused) }] : [];
    });
    const links =
      isObject(value.links) && typeof value.links.scorer === "string" && typeof value.links.viewer === "string"
        ? { scorer: value.links.scorer, viewer: value.links.viewer }
        : undefined;
    return { id: value.id, key: value.key, role: value.role, links, server, queue };
  } catch {
    return null;
  }
}

/** Заводит общий турнир на сервере; без связи или при отказе сервера бросает ошибку. */
export async function createRoom(url: string, tournament: Tournament): Promise<RoomSession> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 2 * ANSWER_MS);
  const response = await fetch(`${url}/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(tournament),
    signal: deadline.signal,
  }).finally(() => clearTimeout(timer));
  if (!response.ok) throw new Error(`Сервер ответил ${response.status}`);
  const { id, keys } = (await response.json()) as NewRoom;
  return { id, key: keys.owner, role: "owner", links: { scorer: keys.scorer, viewer: keys.viewer }, server: tournament, queue: [] };
}

export const roomSocket =
  (url: string): OpenSocket =>
  (id) =>
    new WebSocket(`${url.replace(/^http/, "ws")}/rooms/${id}`);

/** Открывает турнир по ссылке: узнаёт роль и текущее состояние. */
export function joinRoom(id: string, key: string, openSocket: OpenSocket): Promise<RoomSession | "gone" | "offline"> {
  return new Promise((resolve) => {
    let socket: WebSocket;
    try {
      socket = openSocket(id);
    } catch {
      resolve("offline");
      return;
    }
    const finish = (result: RoomSession | "gone" | "offline") => {
      clearTimeout(timer);
      resolve(result);
      socket.close();
    };
    const timer = setTimeout(() => finish("offline"), ANSWER_MS * 2);
    socket.onopen = () => socket.send(JSON.stringify({ type: "hello", key } satisfies ClientMessage));
    socket.onclose = () => finish("offline");
    socket.onerror = () => finish("offline");
    socket.onmessage = (event) => {
      const message = parseServerMessage(event.data);
      if (message?.type === "gone") finish("gone");
      if (message?.type === "welcome") finish({ id, key, role: message.role, server: message.tournament, queue: [] });
    };
  });
}
