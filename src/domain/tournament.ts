import { byPriority, drawMatches, effectiveGames } from "./draw";
import { type History, buildHistory, matchPlayers, pairKey } from "./history";
import { drawMexicanoMatches } from "./mexicano";
import { canGather, fillCourts, gatherNow, liveMatches, reshuffleNewest, trimRounds } from "./mix";
import { collectTotals } from "./standings";
import type { Format, Match, Player, PlayerId, Rng, Round, Tournament } from "./types";

export interface NewPlayer {
  name: string;
  rating: number;
}

export interface NewTournament {
  name: string;
  format: Format;
  courts: string[];
  players: NewPlayer[];
  /** Сколько раундов американо составить сразу; мексикано начинается с одного, а в миксе раундов нет. */
  rounds: number;
}

export const MIN_PLAYERS = 4;

/** Расписание известно наперёд. В остальных форматах следующие матчи зависят от результатов предыдущих. */
export const drawsAhead = (format: Format) => format === "americano";

/** Матчи идут без раундов: следующие собираются, как только освобождаются корты. */
export const playsNonstop = (format: Format) => format === "mix";

/** Рейтинг игрока влияет на состав матчей. */
export const usesRatings = (format: Format) => format !== "americano";

function touch(tournament: Tournament, changes: Partial<Tournament>): Tournament {
  return { ...tournament, ...changes, rev: tournament.rev + 1 };
}

/** Записывает в исходный турнир состав и раунды из `next` одной правкой. */
function commit(tournament: Tournament, next: Tournament): Tournament {
  return touch(tournament, { players: next.players, rounds: next.rounds });
}

function nextPlayerId(players: Player[]): PlayerId {
  const max = players.reduce((acc, player) => Math.max(acc, Number(player.id.slice(1)) || 0), 0);
  return `p${max + 1}`;
}

function withRound(tournament: Tournament, index: number, matches: Match[]): Tournament {
  const sorted = [...matches].sort((x, y) => x.court - y.court);
  return { ...tournament, rounds: tournament.rounds.map((round, i) => (i === index ? { matches: sorted } : round)) };
}

const hasScore = (round: Round) => round.matches.some((match) => match.score !== null);

const partnerKeys = (matches: Match[]) => matches.flatMap((match) => match.teams.map(([a, b]) => pairKey(a, b)));

/** В раунде есть матчи, и во всех внесён счёт. */
export function isRoundDone(round: Round): boolean {
  return round.matches.length > 0 && round.matches.every((match) => match.score !== null);
}

/** Раунд, с которого стоит открыть турнир: в американо первый несыгранный, в остальных форматах последний. */
export function defaultRound(tournament: Tournament): number {
  const last = tournament.rounds.length - 1;
  if (!drawsAhead(tournament.format)) return last;
  const pending = tournament.rounds.findIndex((round) => !isRoundDone(round));
  return pending === -1 ? last : pending;
}

/** Матчи, среди которых сейчас меняют состав: в миксе — все идущие, в остальных форматах — матчи раунда. */
export function matchesInPlay(tournament: Tournament, round: number): Match[] {
  return playsNonstop(tournament.format) ? liveMatches(tournament) : tournament.rounds[round].matches;
}

/** Ставит на место матча другой или убирает его, если замены нет. */
function replaceMatch(tournament: Tournament, match: Match, next: Match | null): Tournament {
  const rounds = tournament.rounds.map((round) =>
    round.matches.includes(match)
      ? { matches: round.matches.flatMap((other) => (other !== match ? [other] : next ? [next] : [])) }
      : round,
  );
  return { ...tournament, rounds: playsNonstop(tournament.format) ? trimRounds(rounds) : rounds };
}

/** Активные игроки, которым не досталось матча в раунде; в миксе — все, кто сейчас не на корте. */
export function restingPlayers(tournament: Tournament, round: number): Player[] {
  const busy = new Set(matchesInPlay(tournament, round).flatMap(matchPlayers));
  return tournament.players.filter((player) => player.active && !busy.has(player.id));
}

function freeCourts(tournament: Tournament, taken: Match[]): number[] {
  const used = new Set(taken.map((match) => match.court));
  return tournament.courts.map((_, index) => index).filter((index) => !used.has(index));
}

/** Кто, сколько и с кем играет во всех раундах, кроме `round`, где учтены только матчи `keep`. */
function historyAround(rounds: Round[], round: number, keep: Match[]): History {
  const others = rounds.map((item, index) => (index === round ? { matches: keep } : item));
  // Кто дольше не играл, решают раунды до этого: расписание после него на очерёдность не влияет.
  return { ...buildHistory(others), lastPlayed: buildHistory(rounds.slice(0, round)).lastPlayed };
}

/**
 * Достраивает раунд: матчи из `keep` остаются как есть,
 * на свободные корты жеребьёвка ставит игроков, не занятых в `keep`.
 */
function drawRound(tournament: Tournament, round: number, keep: Match[], rng: Rng, avoid?: ReadonlySet<string>): Tournament {
  const busy = new Set(keep.flatMap(matchPlayers));
  const candidates = tournament.players.filter((player) => player.active && !busy.has(player.id));
  const history = historyAround(tournament.rounds, round, keep);
  const courts = freeCourts(tournament, keep);
  const previous = new Set(round > 0 ? partnerKeys(tournament.rounds[round - 1].matches) : []);
  const drawn =
    tournament.format === "mexicano"
      ? drawMexicanoMatches(
          history,
          collectTotals(tournament.players, tournament.rounds.slice(0, round)),
          candidates,
          courts,
          rng,
          { current: avoid, previous },
        )
      : drawMatches(history, candidates, courts, rng, { avoidPartners: avoid });
  return withRound(tournament, round, [...keep, ...drawn]);
}

/**
 * Раунды после `current`, в которых ещё нет счёта. Их можно составить заново без потерь:
 * раунд `current` идёт прямо сейчас, а раунды до него могли сыграть, не успев внести счёт.
 * В миксе таких нет: всё, что собрано, уже играется.
 */
export function openRounds(tournament: Tournament, current: number): number[] {
  if (playsNonstop(tournament.format)) return [];
  return tournament.rounds.map((_, index) => index).filter((index) => index > current && !hasScore(tournament.rounds[index]));
}

function clearRounds(tournament: Tournament, rounds: number[]): Tournament {
  return { ...tournament, rounds: tournament.rounds.map((round, i) => (rounds.includes(i) ? { matches: [] } : round)) };
}

/** Составляет заново перечисленные раунды по порядку: каждый учитывает уже составленные. */
function redrawRounds(tournament: Tournament, rounds: number[], rng: Rng): Tournament {
  return rounds.reduce((result, round) => drawRound(result, round, [], rng), clearRounds(tournament, rounds));
}

export function createTournament(input: NewTournament, rng: Rng): Tournament {
  const players = input.players.map((player, index) => ({
    id: `p${index + 1}`,
    name: player.name,
    active: true,
    credit: 0,
    rating: player.rating,
  }));
  const roundCount = drawsAhead(input.format) ? Math.max(1, input.rounds) : 1;
  const empty: Tournament = {
    id: Math.floor(rng() * 36 ** 8).toString(36),
    rev: 0,
    name: input.name,
    format: input.format,
    ratingScale: "dupr",
    courts: input.courts,
    players,
    rounds: Array.from({ length: roundCount }, () => ({ matches: [] })),
    stopped: false,
  };
  if (playsNonstop(input.format)) return commit(empty, fillCourts(empty));
  return commit(empty, redrawRounds(empty, empty.rounds.map((_, index) => index), rng));
}

/** Добавляет раунд в конец: американо продолжает перебор пар, мексикано составляет пары по таблице. */
export function addRound(tournament: Tournament, rng: Rng): Tournament {
  const extended = { ...tournament, rounds: [...tournament.rounds, { matches: [] }] };
  return commit(tournament, drawRound(extended, extended.rounds.length - 1, [], rng));
}

/** Заново разводит матчи раунда, в которых ещё нет счёта; в миксе — матчи, собранные последними. */
export function reshuffleRound(tournament: Tournament, round: number, rng: Rng): Tournament {
  if (playsNonstop(tournament.format)) return commit(tournament, reshuffleNewest(tournament, rng));
  const matches = tournament.rounds[round].matches;
  const scored = matches.filter((match) => match.score !== null);
  const avoid = new Set(partnerKeys(matches.filter((match) => match.score === null)));
  return commit(tournament, drawRound(tournament, round, scored, rng, avoid));
}

export function canAddMatchFromResting(tournament: Tournament, round: number): boolean {
  if (playsNonstop(tournament.format)) return canGather(tournament);
  const hasFreeCourt = freeCourts(tournament, tournament.rounds[round].matches).length > 0;
  return hasFreeCourt && restingPlayers(tournament, round).length >= 4;
}

/** Собирает ещё матчи из отдыхающих на свободные корты, не трогая остальные матчи раунда. */
export function addMatchFromResting(tournament: Tournament, round: number, rng: Rng): Tournament {
  if (playsNonstop(tournament.format)) return commit(tournament, gatherNow(tournament, rng));
  return commit(tournament, drawRound(tournament, round, tournament.rounds[round].matches, rng));
}

/**
 * Сажает отдыхающих на свободные корты раунда, как только их набралось на матч: так вернувшийся
 * или опоздавший игрок выходит на корт без отдельной команды. Раунд, где весь счёт внесён, не меняется.
 */
export function seatResting(tournament: Tournament, round: number, rng: Rng): Tournament {
  if (playsNonstop(tournament.format)) return fillCourts(tournament);
  if (isRoundDone(tournament.rounds[round]) || !canAddMatchFromResting(tournament, round)) return tournament;
  return addMatchFromResting(tournament, round, rng);
}

/** Наименьшее число засчитанных матчей среди активных игроков, кроме `exceptId`. */
function lowestActiveGames(tournament: Tournament, exceptId?: PlayerId): number {
  const history = buildHistory(tournament.rounds);
  const games = tournament.players
    .filter((player) => player.active && player.id !== exceptId)
    .map((player) => effectiveGames(history, player));
  return games.length > 0 ? Math.min(...games) : 0;
}

/**
 * Добавляет игроков и составляет заново раунды после `current`, в которых нет счёта.
 * Новый игрок получает зачёт по самому малоигравшему: он не «догоняет» пропущенные раунды.
 */
export function addPlayers(tournament: Tournament, added: NewPlayer[], rng: Rng, current: number): Tournament {
  const open = openRounds(tournament, current);
  const credit = lowestActiveGames(clearRounds(tournament, open));
  const players = [...tournament.players];
  for (const { name, rating } of added) players.push({ id: nextPlayerId(players), name, active: true, credit, rating });
  return commit(tournament, redrawRounds({ ...tournament, players }, open, rng));
}

/** Меняет имя и стартовый рейтинг игрока. Составленные матчи не меняются: новый рейтинг учтут следующие. */
export function updatePlayer(tournament: Tournament, id: PlayerId, changes: Partial<NewPlayer>): Tournament {
  const players = tournament.players.map((player) => (player.id === id ? { ...player, ...changes } : player));
  return touch(tournament, { players });
}

/** Есть ли у игрока сыгранные матчи: такого игрока можно убрать из игры, но не удалить. */
export function hasResults(tournament: Tournament, id: PlayerId): boolean {
  // В миксе матч без счёта, который уже не идёт, тоже сыгран: счёт в нём стёрли или не внесли.
  const live = playsNonstop(tournament.format) ? liveMatches(tournament) : null;
  const isPlayed = (match: Match) => match.score !== null || (live !== null && !live.includes(match));
  return tournament.rounds.some((round) => round.matches.some((match) => isPlayed(match) && matchPlayers(match).includes(id)));
}

/** Возвращает игрока в жеребьёвку и составляет заново раунды после `current`, в которых нет счёта. */
export function activatePlayer(tournament: Tournament, id: PlayerId, rng: Rng, current: number): Tournament {
  const open = openRounds(tournament, current);
  const fixed = clearRounds(tournament, open);
  const played = buildHistory(fixed.rounds).games.get(id) ?? 0;
  const floor = lowestActiveGames(fixed, id);
  const players = tournament.players.map((player) =>
    player.id === id ? { ...player, active: true, credit: Math.max(player.credit, floor - played) } : player,
  );
  return commit(tournament, redrawRounds({ ...tournament, players }, open, rng));
}

export type DeactivationOutcome =
  | { kind: "not-in-match" }
  | { kind: "substituted"; by: PlayerId; court: number }
  | { kind: "match-cancelled"; court: number };

function replaceInMatch(match: Match, from: PlayerId, to: PlayerId): Match {
  const teams = match.teams.map((team) => team.map((id) => (id === from ? to : id))) as Match["teams"];
  return { ...match, teams };
}

/**
 * Освобождает место игрока в матче без счёта: его занимает отдыхающий
 * с наименьшим числом матчей, а если отдыхающих нет, матч снимается.
 */
function vacate(tournament: Tournament, round: number, id: PlayerId, rng: Rng) {
  const match = matchesInPlay(tournament, round).find((candidate) => candidate.score === null && matchPlayers(candidate).includes(id));
  if (!match) return { tournament, outcome: { kind: "not-in-match" } as DeactivationOutcome };

  const resting = restingPlayers(tournament, round).filter((player) => player.id !== id);
  if (resting.length === 0) {
    const outcome: DeactivationOutcome = { kind: "match-cancelled", court: match.court };
    return { tournament: replaceMatch(tournament, match, null), outcome };
  }
  const [substitute] = byPriority(historyAround(tournament.rounds, round, []), resting, rng);
  const outcome: DeactivationOutcome = { kind: "substituted", by: substitute.id, court: match.court };
  return { tournament: replaceMatch(tournament, match, replaceInMatch(match, id, substitute.id)), outcome };
}

/**
 * Выводит игрока из жеребьёвки. В раундах начиная с `from` его место в матчах без счёта
 * освобождается, раунды после `current` без счёта составляются заново уже без него.
 * В миксе место освобождается в идущем матче, а на снятый матч собираются свободные, если их хватает.
 */
function bench(tournament: Tournament, id: PlayerId, rng: Rng, from: number, current: number) {
  const open = openRounds(tournament, current);
  let result: Tournament = {
    ...tournament,
    players: tournament.players.map((player) => (player.id === id ? { ...player, active: false } : player)),
  };
  if (playsNonstop(tournament.format)) {
    const step = vacate(result, current, id, rng);
    return { tournament: fillCourts(step.tournament), outcome: step.outcome };
  }
  let outcome: DeactivationOutcome = { kind: "not-in-match" };
  for (let round = from; round < result.rounds.length; round++) {
    if (open.includes(round)) continue;
    const step = vacate(result, round, id, rng);
    result = step.tournament;
    if (round === current) outcome = step.outcome;
  }
  return { tournament: redrawRounds(result, open, rng), outcome };
}

/**
 * Убирает игрока из жеребьёвки посреди раунда `current`. Раунды до него не меняются:
 * их могли сыграть, не успев внести счёт, и запись о том, кто играл, должна сохраниться.
 */
export function deactivatePlayer(
  tournament: Tournament,
  id: PlayerId,
  rng: Rng,
  current: number,
): { tournament: Tournament; outcome: DeactivationOutcome } {
  const result = bench(tournament, id, rng, current, current);
  return { tournament: commit(tournament, result.tournament), outcome: result.outcome };
}

/** Удаляет игрока без результатов из списка и из всех матчей; игрока с результатами можно только убрать из игры. */
export function removePlayer(tournament: Tournament, id: PlayerId, rng: Rng, current: number): Tournament {
  if (hasResults(tournament, id)) return tournament;
  const benched = bench(tournament, id, rng, 0, current).tournament;
  return commit(tournament, { ...benched, players: benched.players.filter((player) => player.id !== id) });
}

/** Игроки раунда, которых ещё можно переставлять: счёт их матча не внесён. */
export function movablePlayers(tournament: Tournament, round: number): Set<PlayerId> {
  const matches = matchesInPlay(tournament, round);
  const scored = new Set(matches.filter((match) => match.score !== null).flatMap(matchPlayers));
  // Выбывший остаётся в матче раунда, который пропустили: оттуда его тоже нужно уметь заменить.
  const waiting = new Set(matches.filter((match) => match.score === null).flatMap(matchPlayers));
  return new Set(
    tournament.players
      .filter((player) => !scored.has(player.id) && (player.active || waiting.has(player.id)))
      .map((player) => player.id),
  );
}

/** Меняет местами двух игроков в матчах раунда без счёта; отдыхающий при обмене выходит на корт. */
export function swapPlayers(tournament: Tournament, round: number, a: PlayerId, b: PlayerId): Tournament {
  const movable = movablePlayers(tournament, round);
  if (a === b || !movable.has(a) || !movable.has(b)) return tournament;
  const swap = (id: PlayerId) => (id === a ? b : id === b ? a : id);
  const swapped = matchesInPlay(tournament, round)
    .filter((match) => match.score === null && matchPlayers(match).some((id) => id === a || id === b))
    .reduce(
      (result, match) => replaceMatch(result, match, { ...match, teams: match.teams.map((team) => team.map(swap)) as Match["teams"] }),
      tournament,
    );
  return commit(tournament, swapped);
}

export function setScore(
  tournament: Tournament,
  roundIndex: number,
  matchIndex: number,
  score: [number, number] | null,
): Tournament {
  const rounds = tournament.rounds.map((round, r) =>
    r === roundIndex
      ? { matches: round.matches.map((match, m) => (m === matchIndex ? { ...match, score } : match)) }
      : round,
  );
  return touch(tournament, { rounds });
}

export function updateSettings(tournament: Tournament, settings: Partial<Pick<Tournament, "name" | "courts">>): Tournament {
  return touch(tournament, settings);
}

/** Меняет число кортов и составляет под него заново раунды после `current`, в которых нет счёта. */
export function resizeCourts(tournament: Tournament, courts: string[], rng: Rng, current: number): Tournament {
  const resized = { ...tournament, courts };
  return touch(resized, { rounds: redrawRounds(resized, openRounds(resized, current), rng).rounds });
}

export function courtName(tournament: Tournament, court: number): string {
  return tournament.courts[court]?.trim() || `Корт ${court + 1}`;
}

/** Разбирает список имён из вставленного текста: по строкам или через запятую, без нумерации и маркеров. */
export function parseNames(text: string): string[] {
  return text
    .split(/[\n,;]/)
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-–—•*])\s*/, "").trim())
    .filter((name) => name.length > 0);
}

/**
 * Делит имена из вставленного списка на новые и повторные. Повторное имя — то, что уже есть среди `existing`
 * или встретилось в самом списке раньше; регистр букв не учитывается.
 */
export function splitNewNames(text: string, existing: string[]): { fresh: string[]; repeated: string[] } {
  const seen = new Set(existing.map((name) => name.toLowerCase()));
  const fresh: string[] = [];
  const repeated: string[] = [];
  for (const name of parseNames(text)) {
    (seen.has(name.toLowerCase()) ? repeated : fresh).push(name);
    seen.add(name.toLowerCase());
  }
  return { fresh, repeated };
}

/** Имена, которые встречаются больше одного раза без учёта регистра. */
export function duplicateNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  for (const name of names) seen.set(name.toLowerCase(), (seen.get(name.toLowerCase()) ?? 0) + 1);
  return [...new Set(names.filter((name) => (seen.get(name.toLowerCase()) ?? 0) > 1))];
}
