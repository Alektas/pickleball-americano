import type { Player, PlayerId, Round, Tournament } from "./types";

export type SortBy = "points" | "average";

export interface Standing {
  player: Player;
  place: number;
  games: number;
  wins: number;
  pointsFor: number;
  pointsAgainst: number;
  diff: number;
  /** Очки за матч; 0, пока матчей со счётом нет. */
  average: number;
}

export type Totals = Pick<Standing, "games" | "wins" | "pointsFor" | "pointsAgainst">;

/** Итоги игроков по матчам с внесённым счётом. */
export function collectTotals(players: Player[], rounds: Round[]): Map<PlayerId, Totals> {
  const totals = new Map<PlayerId, Totals>(
    players.map((player) => [player.id, { games: 0, wins: 0, pointsFor: 0, pointsAgainst: 0 }]),
  );
  for (const round of rounds) {
    for (const match of round.matches) {
      if (match.score === null) continue;
      match.teams.forEach((team, side) => {
        const own = match.score![side];
        const other = match.score![1 - side];
        for (const id of team) {
          const row = totals.get(id);
          if (!row) continue;
          row.games += 1;
          row.wins += own > other ? 1 : 0;
          row.pointsFor += own;
          row.pointsAgainst += other;
        }
      });
    }
  }
  return totals;
}

/** Показатели, по которым сравниваются игроки: первый — главный, остальные решают при равенстве. */
function rankKey(row: Omit<Standing, "place">, sortBy: SortBy): number[] {
  const main = sortBy === "points" ? row.pointsFor : row.average;
  return [main, row.wins, row.diff];
}

function compareKeys(x: number[], y: number[]): number {
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== y[i]) return y[i] - x[i];
  }
  return 0;
}

/** Таблица турнира по матчам с внесённым счётом; при полном равенстве игроки делят место. */
export function standings(tournament: Tournament, sortBy: SortBy): Standing[] {
  const totals = collectTotals(tournament.players, tournament.rounds);
  const rows = tournament.players.map((player) => {
    const t = totals.get(player.id)!;
    return { player, ...t, diff: t.pointsFor - t.pointsAgainst, average: t.games > 0 ? t.pointsFor / t.games : 0 };
  });
  rows.sort(
    (x, y) => compareKeys(rankKey(x, sortBy), rankKey(y, sortBy)) || x.player.name.localeCompare(y.player.name, "ru"),
  );

  const result: Standing[] = [];
  rows.forEach((row, index) => {
    const previous = result[index - 1];
    const tied = previous && compareKeys(rankKey(previous, sortBy), rankKey(row, sortBy)) === 0;
    result.push({ ...row, place: tied ? previous.place : index + 1 });
  });
  return result;
}
