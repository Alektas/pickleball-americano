export type PlayerId = string;

export interface Player {
  id: PlayerId;
  name: string;
  /** Участвует ли игрок в жеребьёвке следующих раундов. */
  active: boolean;
  /**
   * Матчи, которые засчитываются игроку при выборе отдыхающих, хотя он их не играл.
   * Нужны, чтобы опоздавший или вернувшийся не играл подряд все раунды, догоняя остальных.
   */
  credit: number;
  /** Рейтинг игрока на старте турнира по шкале DUPR: по нему мексикано составляет первые раунды, а микс уравнивает пары. */
  rating: number;
}

export type Team = [PlayerId, PlayerId];

export interface Match {
  /** Индекс корта в `Tournament.courts`. */
  court: number;
  teams: [Team, Team];
  score: [number, number] | null;
}

export interface Round {
  matches: Match[];
}

/**
 * Американо составляет расписание заранее и перебирает напарников;
 * мексикано составляет каждый раунд по результатам предыдущих;
 * микс перебирает напарников, как американо, но ставит друг против друга равные по рейтингу пары.
 */
export type Format = "americano" | "mexicano" | "mix";

export interface Tournament {
  id: string;
  /** Растёт с каждой правкой: по нему ссылка отличает свежую копию от устаревшей. */
  rev: number;
  name: string;
  format: Format;
  /** Шкала поля `Player.rating`: по её отсутствию узнаются турниры с прежними уровнями от 1 до 5. */
  ratingScale: "dupr";
  courts: string[];
  players: Player[];
  rounds: Round[];
}

/** Источник случайных чисел в диапазоне [0, 1). */
export type Rng = () => number;
