import type { Match, PlayerId, Round } from "./types";

/** Кто, сколько и с кем уже играл: по этим данным жеребьёвка выбирает отдыхающих и пары. */
export interface History {
  games: Map<PlayerId, number>;
  lastPlayed: Map<PlayerId, number>;
  partners: Map<string, number>;
  opponents: Map<string, number>;
}

export function pairKey(a: PlayerId, b: PlayerId): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function matchPlayers(match: Match): PlayerId[] {
  return [...match.teams[0], ...match.teams[1]];
}

function bump<K>(map: Map<K, number>, key: K): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

export function buildHistory(rounds: Round[]): History {
  const history: History = {
    games: new Map(),
    lastPlayed: new Map(),
    partners: new Map(),
    opponents: new Map(),
  };
  rounds.forEach((round, roundIndex) => {
    for (const match of round.matches) {
      const [[a, b], [c, d]] = match.teams;
      for (const id of [a, b, c, d]) {
        bump(history.games, id);
        history.lastPlayed.set(id, roundIndex);
      }
      bump(history.partners, pairKey(a, b));
      bump(history.partners, pairKey(c, d));
      for (const x of [a, b]) {
        for (const y of [c, d]) bump(history.opponents, pairKey(x, y));
      }
    }
  });
  return history;
}
