import type { Room } from "./room";

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  CREATE_LIMIT: RateLimit;
  /** Адреса сайтов через пробел, которым разрешено обращаться к серверу. */
  ALLOWED_ORIGINS: string;
  /** Срок хранения в миллисекундах вместо обычного: задаётся только в тестах. */
  KEEP_MS?: string;
}

/** Самый большой ожидаемый турнир — 20 кортов, сотня игроков, 50 раундов — занимает около 72 КБ. */
export const MAX_MESSAGE = 128 * 1024;
