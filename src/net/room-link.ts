/** Адрес сервера общего ввода счёта. Пустой `VITE_ROOMS_URL` убирает общий ввод из интерфейса. */
export const ROOMS_URL: string =
  import.meta.env.VITE_ROOMS_URL ?? "https://pickleball-americano.pickleball-americano-server.workers.dev";

export interface RoomLink {
  id: string;
  key: string;
}

/** Ключ стоит после решётки: эту часть адреса браузер не отправляет ни одному серверу. */
export function roomLink({ id, key }: RoomLink): string {
  return `${location.origin}${location.pathname}#s=${id}.${key}`;
}

export function parseRoomHash(hash: string): RoomLink | null {
  const match = hash.match(/^#s=([a-z0-9]+)\.([\w-]+)$/);
  return match && { id: match[1], key: match[2] };
}
