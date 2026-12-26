import { drawFreshMatch, drawMatches } from "./draw";
import { buildHistory, matchPlayers, pairKey } from "./history";
import { currentRatings } from "./rating";
import { textRng } from "./rng";
import type { Match, Player, PlayerId, Rng, Round, Tournament } from "./types";

/**
 * Микс играется без раундов: пока на одних кортах доигрывают, на освободившихся собираются следующие матчи.
 * Матчи, собранные одновременно, лежат в одном `Round`, и новые всегда добавляются в конец.
 */

/** Столько игроков помещается на трёх кортах с двумя запасными: с ними матч собирается и на один корт. */
const THREE_COURTS_WITH_SPARE = 14;

/**
 * Матчи, которые идут сейчас, по порядку кортов. Матч без счёта, после которого корт или его игроки уже заняты
 * другим, не идёт: его сыграли раньше, а счёт стёрли или не внесли.
 */
export function liveMatches(tournament: Tournament): Match[] {
  const courts = new Set<number>();
  const busy = new Set<PlayerId>();
  const live: Match[] = [];
  for (const { matches } of [...tournament.rounds].reverse()) {
    for (const match of matches) {
      if (courts.has(match.court)) continue;
      courts.add(match.court);
      if (match.score !== null || matchPlayers(match).some((id) => busy.has(id))) continue;
      for (const id of matchPlayers(match)) busy.add(id);
      live.push(match);
    }
  }
  return live.sort((x, y) => x.court - y.court);
}

/** Игроки в игре, которые сейчас не на корте. */
export function freePlayers(tournament: Tournament): Player[] {
  const busy = new Set(liveMatches(tournament).flatMap(matchPlayers));
  return tournament.players.filter((player) => player.active && !busy.has(player.id));
}

/** Сколько кортов заняли бы все игроки, которые сейчас в игре. */
const usableCourts = (tournament: Tournament) =>
  Math.min(tournament.courts.length, Math.floor(tournament.players.filter((player) => player.active).length / 4));

/** Свободные корты, на которые хватает игроков. */
export function openCourts(tournament: Tournament): number[] {
  const live = liveMatches(tournament);
  const taken = new Set(live.map((match) => match.court));
  const free = tournament.courts.map((_, index) => index).filter((index) => !taken.has(index));
  return free.slice(0, Math.max(0, usableCourts(tournament) - live.length));
}

/**
 * На трёх кортах без запасных ждать двух невыгодно: третий доигрывал бы отдельно от них и каждый раз простаивал.
 * Там следующие матчи собираются, когда доиграли все.
 */
const waitsForAll = (tournament: Tournament) =>
  usableCourts(tournament) === 3 && tournament.players.filter((player) => player.active).length < THREE_COURTS_WITH_SPARE;

/** Чего ждут свободные корты: ещё одного доигранного матча или всех; null, если ждать нечего. */
export function waitsFor(tournament: Tournament): "next" | "all" | null {
  const live = liveMatches(tournament).length;
  if (tournament.stopped || live === 0 || openCourts(tournament).length === 0) return null;
  return waitsForAll(tournament) && live > 1 ? "all" : "next";
}

const isEmpty = (round: Round) => round.matches.length === 0;

/** Убирает пустой хвост: первый раунд остаётся всегда, даже если на матч не хватает игроков. */
export function trimRounds(rounds: Round[]): Round[] {
  let length = rounds.length;
  while (length > 1 && isEmpty(rounds[length - 1])) length--;
  return rounds.slice(0, length);
}

function append(tournament: Tournament, matches: Match[]): Tournament {
  if (matches.length === 0) return tournament;
  // Пустым остаётся только первый раунд турнира, в котором не хватало игроков: новые матчи встают на его место.
  const earlier = tournament.rounds.every(isEmpty) ? [] : tournament.rounds;
  return { ...tournament, rounds: [...earlier, { matches: [...matches].sort((x, y) => x.court - y.court) }] };
}

/** Идущие матчи, которые собрали между `before` и `after`: замены в матчах, начатых раньше, сюда не входят. */
export function gatheredSince(before: Tournament, after: Tournament): Match[] {
  const known = before.rounds.every(isEmpty) ? 0 : before.rounds.length;
  const added = new Set(after.rounds.slice(known).flatMap(({ matches }) => matches));
  return liveMatches(after).filter((match) => added.has(match));
}

/** Жребий зависит только от турнира: телефон и сервер собирают одинаковые матчи. */
const ownRng = (tournament: Tournament) => textRng(`${tournament.id}:${tournament.rounds.length}`);

/**
 * Занимает свободные корты. Два корта и больше занимаются сразу, а на один матч собирается, только если выходит
 * хорошим: из пяти человек, четверо из которых только что играли друг с другом, новых пар не составить.
 */
export function fillCourts(tournament: Tournament): Tournament {
  const courts = openCourts(tournament);
  if (tournament.stopped || courts.length === 0) return tournament;
  const free = freePlayers(tournament);
  const history = buildHistory(tournament.rounds);
  const ratings = currentRatings(tournament);
  const rng = ownRng(tournament);

  if (liveMatches(tournament).length === 0) return append(tournament, drawMatches(history, free, courts, rng, { ratings }));
  if (waitsForAll(tournament)) return tournament;
  if (courts.length > 1) return append(tournament, drawMatches(history, free, courts, rng, { ratings }));

  const lastMatch = new Map(tournament.rounds.flatMap(({ matches }) => matches.flatMap((match) => matchPlayers(match).map((id) => [id, match] as const))));
  const fresh = drawFreshMatch(history, free, courts[0], rng, ratings, lastMatch);
  return fresh ? append(tournament, [fresh]) : tournament;
}

/** Можно ли занять свободные корты прямо сейчас, не дожидаясь лучшего состава. */
export const canGather = (tournament: Tournament) =>
  !tournament.stopped && openCourts(tournament).length > 0 && freePlayers(tournament).length >= 4;

/** Собирает матчи на свободные корты из тех, кто есть. */
export function gatherNow(tournament: Tournament, rng: Rng): Tournament {
  if (!canGather(tournament)) return tournament;
  const history = buildHistory(tournament.rounds);
  return append(
    tournament,
    drawMatches(history, freePlayers(tournament), openCourts(tournament), rng, { ratings: currentRatings(tournament) }),
  );
}

/** Матчи, собранные последними, если ни один из них ещё не доигран: иначе и остальные играют давно, и менять их поздно. */
export function newestMatches(tournament: Tournament): Match[] {
  const live = new Set(liveMatches(tournament));
  const { matches } = tournament.rounds[tournament.rounds.length - 1];
  return matches.every((match) => live.has(match)) ? matches : [];
}

/** Заново разводит последние собранные матчи; в них могут войти и свободные игроки. */
export function reshuffleNewest(tournament: Tournament, rng: Rng): Tournament {
  const newest = newestMatches(tournament);
  const rounds = tournament.rounds.map(({ matches }) => ({ matches: matches.filter((match) => !newest.includes(match)) }));
  const without = { ...tournament, rounds };
  const drawn = drawMatches(
    buildHistory(rounds),
    freePlayers(without),
    newest.map((match) => match.court),
    rng,
    {
      ratings: currentRatings(tournament),
      avoidPartners: new Set(newest.flatMap((match) => match.teams.map(([a, b]) => pairKey(a, b)))),
    },
  );
  const index = tournament.rounds.findIndex(({ matches }) => matches.some((match) => newest.includes(match)));
  if (index === -1) return tournament;
  return {
    ...tournament,
    rounds: rounds.map((round, i) =>
      i === index ? { matches: [...round.matches, ...drawn].sort((x, y) => x.court - y.court) } : round,
    ),
  };
}

/**
 * Счёт матча `erased` стёрли. Если корт и его игроки с тех пор ничего не доиграли, счёт внесли по ошибке:
 * матч ещё идёт, а собранные после него снимаются. Иначе матч давно сыгран, и идущие не меняются.
 */
export function reopenMatch(tournament: Tournament, erased: Match): Tournament {
  const index = tournament.rounds.findIndex(({ matches }) => matches.includes(erased));
  const ids = new Set(matchPlayers(erased));
  const follows = (match: Match) => match.court === erased.court || matchPlayers(match).some((id) => ids.has(id));
  const later = tournament.rounds.slice(index + 1).flatMap(({ matches }) => matches.filter(follows));
  if (later.some((match) => match.score !== null)) return tournament;
  const rounds = tournament.rounds.map(({ matches }) => ({ matches: matches.filter((match) => !later.includes(match)) }));
  return { ...tournament, rounds: trimRounds(rounds) };
}

/** Просит больше не собирать матчи: начатые доигрываются. */
export const stopDrawing = (tournament: Tournament): Tournament => ({ ...tournament, stopped: true, rev: tournament.rev + 1 });

/** Продолжает турнир и сразу занимает свободные корты. */
export const resumeDrawing = (tournament: Tournament): Tournament =>
  fillCourts({ ...tournament, stopped: false, rev: tournament.rev + 1 });

/**
 * Приводит прежний микс, где раунды составлялись наперёд, к нынешнему: идущий раунд остаётся, а в следующих —
 * только сыгранные матчи. Доигранный турнир остаётся законченным.
 */
export function dropSchedule(rounds: Round[]): Pick<Tournament, "rounds" | "stopped"> {
  const current = rounds.findIndex(({ matches }) => matches.some((match) => match.score === null));
  if (current === -1) return { rounds, stopped: rounds.some((round) => !isEmpty(round)) };
  const kept = rounds.map((round, index) =>
    index <= current ? round : { matches: round.matches.filter((match) => match.score !== null) },
  );
  return { rounds: trimRounds(kept), stopped: false };
}
