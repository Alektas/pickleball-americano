import { useState } from "react";
import { topRatingGain } from "../domain/rating";
import { type SortBy, standings } from "../domain/standings";
import { useApp } from "./app-context";
import { RatingChange } from "./RatingChange";

const average = new Intl.NumberFormat("ru", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** «Аня», «Аня и Борис», «Аня, Борис и Вика». */
const listNames = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} и ${names[names.length - 1]}`;
const signed = (value: number) => (value > 0 ? `+${value}` : String(value).replace("-", "−"));
const diffClass = (value: number) => (value > 0 ? "diff--up" : value < 0 ? "diff--down" : undefined);

function placeClass(place: number): string {
  if (place === 1) return "place place--medal place--first";
  return place <= 3 ? "place place--medal" : "place";
}

export function TableScreen() {
  const { tournament } = useApp();
  const [sortBy, setSortBy] = useState<SortBy>("points");
  const rows = standings(tournament, sortBy);
  const hasResults = rows.some((row) => row.games > 0);
  // Пока у игроков разное число матчей, сумма очков выше у тех, кто сыграл больше.
  const uneven = new Set(rows.filter((row) => row.player.active).map((row) => row.games)).size > 1;
  const topGain = topRatingGain(tournament);

  return (
    <section className="screen screen--narrow">
      <h2 className="title screen__title">Таблица</h2>
      <div className="segmented" role="group" aria-label="Порядок мест">
        <button type="button" aria-pressed={sortBy === "points"} onClick={() => setSortBy("points")}>
          По сумме очков
        </button>
        <button type="button" aria-pressed={sortBy === "average"} onClick={() => setSortBy("average")}>
          По очкам за матч
        </button>
      </div>

      <div className="card table-card">
        <table className="standings">
          <thead>
            <tr>
              <th scope="col" className="standings__place">
                <span className="visually-hidden">Место</span>
              </th>
              <th scope="col" className="standings__name">
                Игрок
              </th>
              <th scope="col">Матчи</th>
              <th scope="col">Победы</th>
              <th scope="col" aria-label="Разница выигранных и проигранных очков">
                ±
              </th>
              <th scope="col" className="standings__main">
                {sortBy === "points" ? "Очки" : "За матч"}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.player.id} className={row.player.active ? undefined : "standings__row--out"}>
                <td className="standings__place">
                  {hasResults && <span className={placeClass(row.place)}>{row.place}</span>}
                </td>
                <th scope="row" className="standings__name">
                  <span className="standings__player">{row.player.name}</span>
                </th>
                <td>{row.games}</td>
                <td>{row.wins}</td>
                <td className={diffClass(row.diff)}>{signed(row.diff)}</td>
                <td className="standings__main">
                  {sortBy === "points" ? row.pointsFor : row.games > 0 ? average.format(row.average) : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {topGain && (
        <div className="card top-gain">
          <div className="row">
            <span className="row__label">
              {listNames(topGain.players.map((player) => player.name))}
              <span className="row__note">Наибольший прирост рейтинга за турнир</span>
            </span>
            <RatingChange value={topGain.gain} className="row__figure" />
          </div>
        </div>
      )}
      <p className="hint">
        {sortBy === "points"
          ? "Очки — сумма набранного во всех матчах"
          : "За матч — сколько очков игрок набирает в среднем за один матч"}
        , ± — разница выигранных и проигранных очков. При равенстве выше игрок, у которого больше побед, затем тот, у
        кого больше разница.
      </p>
      {uneven && sortBy === "points" && (
        <p className="hint">
          Игроки сыграли разное число матчей: до конца турнира сравнить их честнее по очкам за матч.
        </p>
      )}
    </section>
  );
}
