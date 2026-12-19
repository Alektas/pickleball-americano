import { byPriority } from "./draw";
import { type History, pairKey } from "./history";
import type { Totals } from "./standings";
import type { Match, Player, PlayerId, Rng, Team } from "./types";

/** Через сколько своих матчей стартовый рейтинг игрока перестаёт влиять на жеребьёвку. */
const SEED_GAMES = 4;

/** Доля остальных, кого каждый обходит по `compare`; равные делят места поровну. */
function rankShares<T>(items: T[], compare: (x: T, y: T) => number): Map<T, number> {
  const shares = new Map<T, number>();
  for (const item of items) {
    let ahead = 0;
    for (const other of items) {
      if (other === item) continue;
      const order = compare(item, other);
      ahead += order > 0 ? 1 : order === 0 ? 0.5 : 0;
    }
    shares.set(item, items.length > 1 ? ahead / (items.length - 1) : 0.5);
  }
  return shares;
}

/**
 * Упорядочивает игроков от сильного к слабому. До первого матча сила — это стартовый рейтинг,
 * с каждым сыгранным матчем его вес падает, и после `SEED_GAMES` матчей остаются только очки за матч.
 */
export function byStrength(players: Player[], totals: ReadonlyMap<PlayerId, Totals>, rng: Rng): Player[] {
  const games = (player: Player) => totals.get(player.id)?.games ?? 0;
  const perGame = (player: Player, pick: (row: Totals) => number) => pick(totals.get(player.id)!) / games(player);
  const points = (player: Player) => perGame(player, (row) => row.pointsFor);
  const margin = (player: Player) => perGame(player, (row) => row.pointsFor - row.pointsAgainst);

  const byRating = rankShares(players, (x, y) => x.rating - y.rating);
  const byResult = rankShares(
    players.filter((player) => games(player) > 0),
    (x, y) => points(x) - points(y) || margin(x) - margin(y),
  );

  return players
    .map((player) => {
      const seedWeight = Math.max(0, 1 - games(player) / SEED_GAMES);
      const strength = seedWeight * byRating.get(player)! + (1 - seedWeight) * (byResult.get(player) ?? 0.5);
      return { player, strength, tie: rng() };
    })
    .sort((x, y) => y.strength - x.strength || x.tie - y.tie)
    .map((entry) => entry.player);
}

/** Пары, которые делению четвёрки нежелательно повторять. */
export interface PairLimits {
  /** Пары матчей, которые организатор попросил перемешать: оставить их прежними хуже всего. */
  current?: ReadonlySet<string>;
  /** Пары прошлого раунда: без запрета четвёрка соседей по очкам играла бы тот же матч два раунда подряд. */
  previous?: ReadonlySet<string>;
}

const NO_PAIRS: ReadonlySet<string> = new Set();
const SAME_PAIR = 100;
/** Дороже одной прежней пары и дешевле двух: неравный матч лучше матча, который не изменился вовсе. */
const UNEVEN_SPLIT = 150;

/**
 * Делит четвёрку, упорядоченную по силе, на пары. Равных по силе делений два: первый с четвёртым
 * и первый с третьим. Из них берётся то, что меняет перемешиваемый матч, а при равенстве то,
 * что не повторяет прошлый раунд. Двое сильнейших играют вместе, только когда иначе матч не изменился бы.
 */
function pairUp([a, b, c, d]: PlayerId[], { current = NO_PAIRS, previous = NO_PAIRS }: PairLimits): [Team, Team] {
  const options: Array<{ teams: [Team, Team]; uneven: boolean }> = [
    { teams: [[a, d], [b, c]], uneven: false },
    { teams: [[a, c], [b, d]], uneven: false },
    { teams: [[a, b], [c, d]], uneven: true },
  ];
  const repeats = (teams: [Team, Team], pairs: ReadonlySet<string>) =>
    teams.filter(([x, y]) => pairs.has(pairKey(x, y))).length;
  const cost = (option: (typeof options)[number]) =>
    SAME_PAIR * repeats(option.teams, current) + (option.uneven ? UNEVEN_SPLIT : 0) + repeats(option.teams, previous);
  return options.reduce((best, option) => (cost(option) < cost(best) ? option : best)).teams;
}

/**
 * Собирает матчи мексикано: играют те, у кого меньше матчей, на каждый корт идёт четвёрка
 * соседей по силе. Пары из `limits` по возможности не повторяются.
 */
export function drawMexicanoMatches(
  history: History,
  totals: ReadonlyMap<PlayerId, Totals>,
  candidates: Player[],
  courts: number[],
  rng: Rng,
  limits: PairLimits = {},
): Match[] {
  const matchCount = Math.min(courts.length, Math.floor(candidates.length / 4));
  const chosen = byPriority(history, candidates, rng).slice(0, matchCount * 4);
  const order = byStrength(chosen, totals, rng).map((player) => player.id);

  return courts.slice(0, matchCount).map((court, index) => {
    return { court, teams: pairUp(order.slice(index * 4, index * 4 + 4), limits), score: null };
  });
}
