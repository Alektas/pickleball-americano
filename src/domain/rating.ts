import type { PlayerId, Tournament } from "./types";

/** Границы шкалы DUPR. */
export const MIN_RATING = 2;
export const MAX_RATING = 8;
/** Рейтинг игрока, о котором ничего не известно: середина любительского уровня. */
export const DEFAULT_RATING = 3.5;

/**
 * Разница рейтингов пар, при которой сильная забирает вдесятеро больше очков. Подобрана так, чтобы при разнице 0,5
 * ожидаемый счёт матча до 11 был 11:5. Это собственная калибровка: у DUPR взяты шкала и принцип
 * «сравнить счёт с ожидаемым», а формулу DUPR не публикует.
 */
const RATING_PER_DECADE = 0.5 / Math.log10(11 / 5);
/** На сколько сдвинулся бы рейтинг за матч, если бы пара взяла все очки у равных соперников: 0,25. */
const GAIN = 0.5;

export function clampRating(value: number): number {
  return Math.min(MAX_RATING, Math.max(MIN_RATING, value));
}

/** Переводит уровень прежней шкалы от 1 до 5 в рейтинг: средний уровень 3 становится рейтингом 3,5. */
export function fromLegacyLevel(level: number): number {
  return clampRating(level / 2 + 2);
}

/**
 * Рейтинги игроков с учётом сыгранных матчей. Сила пары — средний рейтинг напарников. После матча рейтинг растёт,
 * если пара взяла больше очков, чем ожидалось при разнице рейтингов, и падает в обратном случае — даже после победы.
 */
export function currentRatings(tournament: Tournament): Map<PlayerId, number> {
  const ratings = new Map(tournament.players.map((player) => [player.id, clampRating(player.rating)]));
  const teamRating = (team: PlayerId[]) =>
    team.reduce((sum, id) => sum + (ratings.get(id) ?? DEFAULT_RATING), 0) / team.length;

  for (const round of tournament.rounds) {
    for (const match of round.matches) {
      if (match.score === null || match.score[0] + match.score[1] === 0) continue;
      const [first, second] = match.teams;
      const expected = 1 / (1 + 10 ** ((teamRating(second) - teamRating(first)) / RATING_PER_DECADE));
      const actual = match.score[0] / (match.score[0] + match.score[1]);
      const shift = GAIN * (actual - expected);
      for (const id of first) ratings.set(id, clampRating((ratings.get(id) ?? DEFAULT_RATING) + shift));
      for (const id of second) ratings.set(id, clampRating((ratings.get(id) ?? DEFAULT_RATING) - shift));
    }
  }
  return ratings;
}
