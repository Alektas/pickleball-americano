import { clampRating, currentRatings, fromLegacyLevel } from "../domain/rating";
import type { Tournament } from "../domain/types";

const STORAGE_KEY = "pickleball-americano:ratings:v2";
/** Под этим ключом уровни хранились по прежней шкале от 1 до 5. */
const LEGACY_KEY = "pickleball-americano:levels:v1";

/** Рейтинги игроков по именам: запоминаются на устройстве и подставляются в следующий турнир. */
export type RatingBook = Readonly<Record<string, number>>;

const keyOf = (name: string) => name.trim().toLowerCase();

function read(key: string, convert: (value: number) => number): RatingBook | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null) return null;
  const known = Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number");
  return Object.fromEntries(known.map(([name, rating]) => [name, convert(rating)]));
}

export function loadRatings(): RatingBook {
  try {
    return read(STORAGE_KEY, clampRating) ?? read(LEGACY_KEY, fromLegacyLevel) ?? {};
  } catch {
    return {};
  }
}

export function knownRating(book: RatingBook, name: string): number | undefined {
  return book[keyOf(name)];
}

/** Записывает рейтинги игроков турнира с учётом сыгранных матчей. */
export function rememberRatings(tournament: Tournament): void {
  const ratings = currentRatings(tournament);
  const book = { ...loadRatings() };
  for (const player of tournament.players) {
    const rating = ratings.get(player.id);
    if (rating !== undefined) book[keyOf(player.name)] = Math.round(rating * 1000) / 1000;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(book));
  } catch {
    // Хранилище недоступно (частный режим): рейтинги не переживут закрытие вкладки.
  }
}
