import { createContext, useContext } from "react";
import type { RoomRole, Score } from "../domain/shared";
import { openRounds } from "../domain/tournament";
import type { Match, Tournament } from "../domain/types";

/** Сколько секунд видно сообщение с отменой: за это время успевают прочесть три коротких предложения. */
export const NOTICE_MS = 10000;

/** Общий турнир, к которому подключено устройство. */
export interface RoomInfo {
  role: RoomRole;
  /** Связи нет дольше пары секунд: короткие обрывы на экране не показываются. */
  offline: boolean;
  /** Сколько счетов ещё не дошло до сервера. */
  pending: number;
  /** Ссылки, которые можно переслать: у организатора обе, у остальных своя. */
  links: Partial<Record<Exclude<RoomRole, "owner">, string>>;
}

export interface AppApi {
  tournament: Tournament;
  /** Чужой турнир: состав, корты и раунды показываются, но не правятся. */
  readOnly: boolean;
  /** Счёт можно вносить: в своём турнире или по ссылке для счёта. */
  canScore: boolean;
  room: RoomInfo | null;
  /** Раунд, выбранный на экране раунда: замены и новые игроки отсчитываются от него. */
  roundIndex: number;
  showRound(index: number): void;
  /** Сохраняет новое состояние турнира; с `notice` показывает сообщение с отменой. */
  apply(next: Tournament, notice?: string): void;
  /** Вносит счёт матча; `was` — счёт, который был на экране, когда его начали вносить. */
  saveScore(round: number, teams: Match["teams"], was: Score, score: Score): void;
  /** Пары, которые микс заменил после раунда `played`. Есть, пока по новым ничего не сыграли и состав не меняли. */
  replacedPairs: { played: number; restore(): void } | null;
  /** Счёт матча внесён на этом телефоне и ждёт связи. */
  isWaiting(round: number, match: Match): boolean;
  say(text: string): void;
}

export const AppContext = createContext<AppApi | null>(null);

export function useApp(): AppApi {
  const api = useContext(AppContext);
  if (!api) throw new Error("useApp вызван вне турнира");
  return api;
}

export function plural(count: number, forms: [one: string, few: string, many: string]): string {
  const tens = count % 100;
  const ones = count % 10;
  if (tens >= 11 && tens <= 14) return forms[2];
  if (ones === 1) return forms[0];
  return ones >= 2 && ones <= 4 ? forms[1] : forms[2];
}

export const matchesWord = (count: number) => `${count} ${plural(count, ["матч", "матча", "матчей"])}`;

/** Фраза о том, что смена состава или кортов пересоставила расписание; пустая, если пересоставлять было нечего. */
export function redrawNote(before: Tournament, round: number): string {
  return openRounds(before, round).length > 0
    ? " Следующие раунды без счёта составлены заново."
    : "";
}

/** Сколько матчей собрано: «собран 1 матч», «собрано 3 матча». */
export const gatheredWord = (count: number) => `${plural(count, ["собран", "собрано", "собрано"])} ${matchesWord(count)}`;

/**
 * Фраза о том, что изменилось в расписании, когда в игре прибавилось людей или кортов:
 * новый матч в открытом раунде важнее пересоставленных следующих раундов.
 */
export function arrivalNote(before: Tournament, after: Tournament, round: number): string {
  const added = after.rounds[round].matches.length - before.rounds[round].matches.length;
  if (added > 0) return ` В раунде ${round + 1} ${gatheredWord(added)} из отдыхающих.`;
  return redrawNote(before, round);
}
