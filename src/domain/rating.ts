import type { Match, Player, PlayerId, Tournament } from "./types";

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

/** Как сыгранные матчи изменили рейтинги игроков. */
export interface RatingLog {
  /** Рейтинги после всех сыгранных матчей. */
  ratings: Map<PlayerId, number>;
  /** Изменение рейтинга с начала турнира. Игроков без сыгранных матчей здесь нет. */
  changes: Map<PlayerId, number>;
  /** Изменение рейтинга каждого игрока за матч. Матчей без счёта и со счётом 0:0 здесь нет. */
  byMatch: Map<Match, Map<PlayerId, number>>;
}

/**
 * Пересчитывает рейтинги по сыгранным матчам. Сила пары — средний рейтинг напарников. После матча рейтинг растёт,
 * если пара взяла больше очков, чем ожидалось при разнице рейтингов, и падает в обратном случае — даже после победы.
 */
export function ratingLog(tournament: Tournament): RatingLog {
  const ratings = new Map(tournament.players.map((player) => [player.id, clampRating(player.rating)]));
  const changes = new Map<PlayerId, number>();
  const byMatch = new Map<Match, Map<PlayerId, number>>();
  const ratingOf = (id: PlayerId) => ratings.get(id) ?? DEFAULT_RATING;
  const teamRating = (team: PlayerId[]) => team.reduce((sum, id) => sum + ratingOf(id), 0) / team.length;

  for (const round of tournament.rounds) {
    for (const match of round.matches) {
      if (match.score === null || match.score[0] + match.score[1] === 0) continue;
      const [first, second] = match.teams;
      const expected = 1 / (1 + 10 ** ((teamRating(second) - teamRating(first)) / RATING_PER_DECADE));
      const actual = match.score[0] / (match.score[0] + match.score[1]);
      const shift = GAIN * (actual - expected);
      const moved = new Map<PlayerId, number>();
      for (const [team, sign] of [[first, 1], [second, -1]] as const) {
        for (const id of team) {
          const before = ratingOf(id);
          const after = clampRating(before + sign * shift);
          ratings.set(id, after);
          moved.set(id, after - before);
          changes.set(id, (changes.get(id) ?? 0) + after - before);
        }
      }
      byMatch.set(match, moved);
    }
  }
  return { ratings, changes, byMatch };
}

/** Рейтинги игроков с учётом сыгранных матчей. */
export function currentRatings(tournament: Tournament): Map<PlayerId, number> {
  return ratingLog(tournament).ratings;
}

/** Изменение рейтинга в сотых: с такой точностью рейтинг показан на экране. */
const hundredths = (change: number) => Math.round(change * 100);

/**
 * Игроки, прибавившие в рейтинге больше всех с начала турнира, и их прирост. Прирост сравнивается так, как он
 * показан, — до сотых, поэтому напарники после первого матча делят место. Если никто не прибавил — null.
 */
export function topRatingGain(tournament: Tournament): { players: Player[]; gain: number } | null {
  const { changes } = ratingLog(tournament);
  const best = Math.max(0, ...[...changes.values()].map(hundredths));
  if (best === 0) return null;
  const players = tournament.players.filter((player) => hundredths(changes.get(player.id) ?? 0) === best);
  return { players, gain: best / 100 };
}
