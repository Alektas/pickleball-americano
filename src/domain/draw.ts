import { type History, pairKey } from "./history";
import { DEFAULT_RATING } from "./rating";
import type { Match, Player, PlayerId, Rng } from "./types";

const PARTNER_WEIGHT = 10;
const OPPONENT_WEIGHT = 3;
/** Цена пары, которую просили перемешать: дороже одного повтора напарника, иначе расстановка может не измениться. */
const SAME_PAIR_WEIGHT = 25;
/**
 * Разница сумм рейтингов пар, при которой матч ещё считается ровным: средние рейтинги пар
 * отличаются на 0,25, ожидаемый счёт около 11:7.
 */
const BALANCE_TOLERANCE = 0.5;
/** Цена разницы сверх допуска: заведомо дороже любых повторов, чтобы ради новых напарников не собирался неравный матч. */
const IMBALANCE_WEIGHT = 1_000_000;
/** Цена разницы в пределах допуска: дешевле одного повтора соперника, решает только при равенстве остального. */
const FINE_BALANCE_WEIGHT = 8;
/**
 * Насколько разрыв рейтингов внутри одной пары может быть больше, чем внутри другой. Сверх этого матч дорожает:
 * пара «сильный и слабый» встречается с такой же, а не с двумя средними.
 */
const CONTRAST_TOLERANCE = 0.5;
/** Цена такого матча: дороже повторов, но дешевле неравных пар. */
const CONTRAST_WEIGHT = 1000;
const RESTARTS = 16;

/** Сколько матчей засчитано игроку при выборе отдыхающих. */
export function effectiveGames(history: History, player: Player): number {
  return (history.games.get(player.id) ?? 0) + player.credit;
}

/**
 * Упорядочивает игроков по праву выйти на корт: сначала сыгравшие меньше,
 * при равенстве — те, кто дольше не играл, дальше жребий.
 */
export function byPriority(history: History, players: Player[], rng: Rng): Player[] {
  return players
    .map((player) => ({
      player,
      games: effectiveGames(history, player),
      last: history.lastPlayed.get(player.id) ?? -1,
      tie: rng(),
    }))
    .sort((x, y) => x.games - y.games || x.last - y.last || x.tie - y.tie)
    .map((entry) => entry.player);
}

function shuffled<T>(items: T[], rng: Rng): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Расстановка: номера игроков, по четыре подряд на корт, первые двое против вторых двоих. */
type Order = number[];
type GroupCost = (order: Order, group: number) => number;

/**
 * Цена четвёрки: повтор напарника дороже повтора соперника, и цена растёт с числом повторов.
 * Когда заданы рейтинги, матч с разницей сил пар сверх допуска стоит дороже любых повторов.
 * Цены всех пар посчитаны заранее: перебор спрашивает их сотни тысяч раз.
 */
function makeGroupCost(
  ids: PlayerId[],
  history: History,
  avoidPartners: ReadonlySet<string>,
  ratings?: ReadonlyMap<PlayerId, number>,
): GroupCost {
  const size = ids.length;
  const partner = new Float64Array(size * size);
  const opponent = new Float64Array(size * size);
  ids.forEach((a, i) =>
    ids.forEach((b, j) => {
      const key = pairKey(a, b);
      const together = history.partners.get(key) ?? 0;
      const against = history.opponents.get(key) ?? 0;
      partner[i * size + j] = PARTNER_WEIGHT * together * together + (avoidPartners.has(key) ? SAME_PAIR_WEIGHT : 0);
      opponent[i * size + j] = OPPONENT_WEIGHT * against * against;
    }),
  );
  const rating = ratings && ids.map((id) => ratings.get(id) ?? DEFAULT_RATING);
  const imbalance = (a: number, b: number, c: number, d: number) => {
    if (!rating) return 0;
    const gap = Math.abs(rating[a] + rating[b] - rating[c] - rating[d]);
    const excess = Math.max(0, gap - BALANCE_TOLERANCE);
    const contrast = Math.abs(Math.abs(rating[a] - rating[b]) - Math.abs(rating[c] - rating[d]));
    const contrastExcess = Math.max(0, contrast - CONTRAST_TOLERANCE);
    return (
      FINE_BALANCE_WEIGHT * gap * gap +
      IMBALANCE_WEIGHT * excess * excess +
      CONTRAST_WEIGHT * contrastExcess * contrastExcess
    );
  };
  return (order, group) => {
    const a = order[group * 4];
    const b = order[group * 4 + 1];
    const c = order[group * 4 + 2];
    const d = order[group * 4 + 3];
    const partners = partner[a * size + b] + partner[c * size + d];
    const opponents = opponent[a * size + c] + opponent[a * size + d] + opponent[b * size + c] + opponent[b * size + d];
    return partners + opponents + imbalance(a, b, c, d);
  };
}

/** Меняет игроков местами, пока это удешевляет расстановку; возвращает итоговую цену. */
function improve(order: Order, cost: GroupCost): number {
  const groups = order.length / 4;
  let total = 0;
  for (let g = 0; g < groups; g++) total += cost(order, g);

  let improved = true;
  while (improved && total > 0) {
    improved = false;
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        if (i >> 1 === j >> 1) continue; // перестановка внутри пары ничего не меняет
        const gi = i >> 2;
        const gj = j >> 2;
        const before = cost(order, gi) + (gi === gj ? 0 : cost(order, gj));
        [order[i], order[j]] = [order[j], order[i]];
        const after = cost(order, gi) + (gi === gj ? 0 : cost(order, gj));
        if (after < before) {
          total += after - before;
          improved = true;
        } else {
          [order[i], order[j]] = [order[j], order[i]];
        }
      }
    }
  }
  return total;
}

/** Делит игроков на четвёрки «пара против пары» с наименьшим числом повторов. */
function arrange(size: number, cost: GroupCost, rng: Rng): Order {
  const all = Array.from({ length: size }, (_, index) => index);
  let best: Order = [];
  let bestCost = Infinity;
  for (let attempt = 0; attempt < RESTARTS && bestCost > 0; attempt++) {
    const order = shuffled(all, rng);
    const total = improve(order, cost);
    if (total < bestCost) {
      best = order;
      bestCost = total;
    }
  }
  return best;
}

export interface DrawOptions {
  /** Пары, которые не стоит повторять при прочих равных: нужны, чтобы «Перемешать» меняло расстановку. */
  avoidPartners?: ReadonlySet<string>;
  /** Рейтинги игроков: с ними жеребьёвка ставит друг против друга пары с равной суммой рейтингов. */
  ratings?: ReadonlyMap<PlayerId, number>;
}

/**
 * Собирает матчи на свободные корты. Играют те, у кого меньше матчей;
 * кому не хватило места на кортах — отдыхают.
 */
export function drawMatches(
  history: History,
  candidates: Player[],
  courts: number[],
  rng: Rng,
  options: DrawOptions = {},
): Match[] {
  const matchCount = Math.min(courts.length, Math.floor(candidates.length / 4));
  if (matchCount === 0) return [];

  const chosen = byPriority(history, candidates, rng)
    .slice(0, matchCount * 4)
    .map((player) => player.id);
  const cost = makeGroupCost(chosen, history, options.avoidPartners ?? new Set(), options.ratings);
  const order = arrange(chosen.length, cost, rng).map((index) => chosen[index]);

  return courts.slice(0, matchCount).map((court, index) => {
    const [a, b, c, d] = order.slice(index * 4, index * 4 + 4);
    return { court, teams: [[a, b], [c, d]], score: null };
  });
}

/** Из скольких свободных игроков выбирается матч: больше не нужно, а перебор растёт как четвёртая степень. */
const FRESH_POOL = 12;
/** Цена лишнего матча у игрока: выходят в первую очередь те, кто сыграл меньше. */
const EXTRA_GAME_WEIGHT = 5;
/** Допуск на сложение дробных рейтингов. */
const EPSILON = 1e-9;
/** Три способа разделить четвёрку на две пары. */
const SPLITS = [
  [0, 1, 2, 3],
  [0, 2, 1, 3],
  [0, 3, 1, 2],
];

/**
 * Собирает один матч из свободных игроков, если он выходит хорошим: пары равны и ещё не играли вместе,
 * а из одного прошлого матча взято не больше двух человек. Иначе возвращает null: лучше подождать следующего корта.
 */
export function drawFreshMatch(
  history: History,
  candidates: Player[],
  court: number,
  rng: Rng,
  ratings: ReadonlyMap<PlayerId, number>,
  /** Последний матч каждого игрока. */
  lastMatch: ReadonlyMap<PlayerId, Match>,
): Match | null {
  const pool = byPriority(history, candidates, rng).slice(0, FRESH_POOL);
  if (pool.length < 4) return null;
  const ids = pool.map((player) => player.id);
  const games = pool.map((player) => effectiveGames(history, player));
  const fewest = Math.min(...games);
  const cost = makeGroupCost(ids, history, new Set(), ratings);
  const ratingOf = (index: number) => ratings.get(ids[index]) ?? DEFAULT_RATING;
  const strangers = (x: number, y: number) => !history.partners.has(pairKey(ids[x], ids[y]));

  let best: Order | null = null;
  let bestCost = Infinity;
  const consider = (four: Order) => {
    if (four.some((index) => games[index] > fewest + 1)) return;
    const previous = four.flatMap((index) => lastMatch.get(ids[index]) ?? []);
    if (previous.some((match) => previous.filter((other) => other === match).length > 2)) return;
    const extra = EXTRA_GAME_WEIGHT * four.reduce((sum, index) => sum + games[index] - fewest, 0);
    for (const split of SPLITS) {
      const [a, b, c, d] = split.map((place) => four[place]);
      if (!strangers(a, b) || !strangers(c, d)) continue;
      if (Math.abs(ratingOf(a) + ratingOf(b) - ratingOf(c) - ratingOf(d)) > BALANCE_TOLERANCE + EPSILON) continue;
      const total = extra + cost([a, b, c, d], 0);
      if (total < bestCost) {
        best = [a, b, c, d];
        bestCost = total;
      }
    }
  };
  for (let i = 0; i < pool.length; i++)
    for (let j = i + 1; j < pool.length; j++)
      for (let k = j + 1; k < pool.length; k++) for (let l = k + 1; l < pool.length; l++) consider([i, j, k, l]);

  if (!best) return null;
  const [a, b, c, d] = (best as Order).map((index) => ids[index]);
  return { court, teams: [[a, b], [c, d]], score: null };
}
