import { type FormEvent, useState } from "react";
import { matchPlayers } from "../domain/history";
import { DEFAULT_RATING, currentRatings, ratingLog } from "../domain/rating";
import {
  activatePlayer,
  addPlayers,
  courtName,
  deactivatePlayer,
  defaultRound,
  hasResults,
  matchesInPlay,
  parseNames,
  playsNonstop,
  removePlayer,
  seatResting,
  updatePlayer,
  usesRatings,
} from "../domain/tournament";
import type { Format, Player, PlayerId, Tournament } from "../domain/types";
import { arrivalNote, useApp } from "./app-context";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { knownRating, loadRatings } from "./rating-book";
import { RatingChange, formatRatingChange } from "./RatingChange";
import { RatingInput, formatRating } from "./RatingInput";
import { describeDeactivation } from "./PlayerDialog";

const sameName = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();

/** Что стартовый рейтинг значит для жеребьёвки в каждом формате. */
const ratingEffect: Record<Format, string> = {
  americano: "В американо на состав пар не влияет, но запоминается для следующих турниров.",
  mexicano: "Влияет на пары в первых четырёх матчах игрока, дальше их определяют очки.",
  mix: "По нему подбираются равные пары. Новый рейтинг учтут следующие матчи.",
};

/**
 * Что изменилось для пришедшего: новый матч или номер раунда, где игрок впервые выйдет на корт.
 * Мексикано и микс составляют следующие матчи позже, поэтому там номера ещё нет.
 */
function arrivalText(before: Tournament, after: Tournament, id: PlayerId, round: number): string {
  const seated = arrivalNote(before, after, round);
  if (playsNonstop(after.format)) {
    return seated || (after.stopped ? " Новые матчи сейчас не собираются." : " Место на корте найдётся в одном из следующих матчей.");
  }
  if (after.rounds[round].matches.length > before.rounds[round].matches.length) return seated;
  const first = after.rounds.findIndex(
    (item, index) =>
      index >= round && item.matches.some((match) => match.score === null && matchPlayers(match).includes(id)),
  );
  return first === -1 ? " Ближайший матч — в следующем раунде." : ` Ближайший матч — в раунде ${first + 1}.`;
}

type Status = "playing" | "resting" | "out";

function statusOf(tournament: Tournament, round: number, player: Player): { kind: Status; text: string } {
  if (!player.active) return { kind: "out", text: "Не в игре" };
  const match = matchesInPlay(tournament, round).find((candidate) => matchPlayers(candidate).includes(player.id));
  if (playsNonstop(tournament.format)) {
    if (match) return { kind: "playing", text: courtName(tournament, match.court) };
    return { kind: "resting", text: tournament.stopped ? "Не на корте" : "Ждёт матча" };
  }
  return match
    ? { kind: "playing", text: `Раунд ${round + 1} · ${courtName(tournament, match.court)}` }
    : { kind: "resting", text: `Раунд ${round + 1} · отдыхает` };
}

function AddPlayerForm() {
  const { tournament, apply, roundIndex } = useApp();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  // null — рейтинг не вписан руками: берётся запомненный по имени, а если его нет, средний.
  const [rating, setRating] = useState<number | null>(null);
  const [book] = useState(loadRatings);
  const withRatings = usesRatings(tournament.format);
  const names = parseNames(text);
  const ratingOf = (name: string) => rating ?? knownRating(book, name) ?? DEFAULT_RATING;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (names.length === 0) return;
    const taken = names.find(
      (name, index) =>
        tournament.players.some((player) => sameName(player.name, name)) ||
        names.findIndex((other) => sameName(other, name)) !== index,
    );
    if (taken) {
      setError(`Игрок с именем «${taken}» уже есть. Добавьте к имени букву фамилии.`);
      return;
    }
    const added = names.map((name) => ({ name, rating: ratingOf(name) }));
    const who = names.length === 1 ? `${names[0]} в списке` : `Добавлено игроков: ${names.length}`;
    const next = seatResting(addPlayers(tournament, added, Math.random, roundIndex), roundIndex, Math.random);
    const newcomer = next.players[next.players.length - 1].id;
    const what =
      names.length === 1
        ? arrivalText(tournament, next, newcomer, roundIndex)
        : arrivalNote(tournament, next, roundIndex);
    apply(next, `${who}.${what}`);
    setText("");
    setError("");
    setRating(null);
  }

  return (
    <form onSubmit={submit}>
      <div className="card add-player">
        <input
          className="bare-input"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError("");
          }}
          placeholder="Новый игрок"
          aria-label="Новый игрок"
          autoCapitalize="words"
          autoComplete="off"
          enterKeyHint="done"
          // Поле однострочное и склеило бы вставленный список в одно имя, поэтому имена встают через запятую.
          onPaste={(event) => {
            const pasted = parseNames(event.clipboardData.getData("text"));
            if (pasted.length < 2) return;
            event.preventDefault();
            setText([...names, ...pasted].join(", "));
            setError("");
          }}
          aria-invalid={error !== ""}
          aria-describedby={error ? "add-player-error" : undefined}
        />
        {withRatings && (
          <RatingInput value={ratingOf(names[0] ?? "")} label="Рейтинг нового игрока" onChange={setRating} />
        )}
        <button type="submit" className="btn btn--primary" disabled={names.length === 0}>
          Добавить
        </button>
      </div>
      {error && (
        <p className="error" id="add-player-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function EditPlayerDialog({ player, onClose }: { player: Player; onClose(): void }) {
  const { tournament, apply, roundIndex } = useApp();
  const [name, setName] = useState(player.name);
  const [rating, setRating] = useState(player.rating);
  const current = currentRatings(tournament).get(player.id) ?? player.rating;
  const trimmed = name.trim();
  const taken = tournament.players.some((other) => other.id !== player.id && sameName(other.name, trimmed));
  const played = hasResults(tournament, player.id);

  function save(event: FormEvent) {
    event.preventDefault();
    if (trimmed === "" || taken) return;
    if (trimmed !== player.name || rating !== player.rating) apply(updatePlayer(tournament, player.id, { name: trimmed, rating }));
    onClose();
  }

  return (
    <Dialog title="Игрок" onClose={onClose}>
      <form className="sheet__form" onSubmit={save}>
        <label className="field">
          <span className="field__label">Имя</span>
          <input
            className="input"
            value={name}
            maxLength={30}
            autoCapitalize="words"
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            aria-invalid={taken}
          />
          {taken && (
            <span className="error" role="alert">
              Игрок с таким именем уже есть.
            </span>
          )}
        </label>
        <div className="field">
          <span className="field__label">Рейтинг на старте турнира</span>
          <div className="field__row">
            <RatingInput value={rating} label="Рейтинг на старте турнира" onChange={setRating} />
            {played && <span className="sheet__text">сейчас {formatRating(current)} с учётом сыгранных матчей</span>}
          </div>
          <p className="sheet__text">По шкале DUPR, от 2,00 до 8,00. {ratingEffect[tournament.format]}</p>
        </div>
        <div className="sheet__actions">
          {!played && (
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                apply(
                  removePlayer(tournament, player.id, Math.random, roundIndex),
                  `${player.name}: игрок удалён из списка и из матчей без счёта.`,
                );
                onClose();
              }}
            >
              Удалить игрока
            </button>
          )}
          <button type="submit" className="btn btn--primary" disabled={trimmed === "" || taken}>
            Сохранить
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function PlayersScreen() {
  const { tournament, readOnly, apply, roundIndex, showRound } = useApp();
  const [editing, setEditing] = useState<Player | null>(null);
  // Изменения состава отсчитываются от раунда, открытого на вкладке «Раунд»: если это не идущий раунд, об этом говорит плашка.
  const running = defaultRound(tournament);
  const activeCount = tournament.players.filter((player) => player.active).length;
  const { ratings, changes } = ratingLog(tournament);

  function toggle(player: Player) {
    if (!player.active) {
      const next = seatResting(activatePlayer(tournament, player.id, Math.random, roundIndex), roundIndex, Math.random);
      apply(next, `${player.name} снова в игре.${arrivalText(tournament, next, player.id, roundIndex)}`);
      return;
    }
    const result = deactivatePlayer(tournament, player.id, Math.random, roundIndex);
    apply(result.tournament, describeDeactivation(tournament, roundIndex, player.name, result.outcome));
  }

  return (
    <section className="screen screen--narrow">
      <h2 className="title screen__title">
        Игроки
        <span className="title__sub">
          {" "}
          в игре {activeCount} из {tournament.players.length}
        </span>
      </h2>
      {!readOnly && roundIndex !== running && (
        <div className="notice">
          <p>
            Открыт раунд {roundIndex + 1}: изменения состава применяются к нему и к следующим раундам без счёта.
          </p>
          <button type="button" className="notice__action" onClick={() => showRound(running)}>
            Перейти к раунду {running + 1}
          </button>
        </div>
      )}
      {!readOnly && <AddPlayerForm />}
      <div className={readOnly ? "list-head" : "list-head list-head--editable"}>
        <span className="list-head__name">Игрок</span>
        <span className="list-head__rating">Рейтинг</span>
        {!readOnly && <span className="list-head__switch">В игре</span>}
      </div>
      {/* Пока матчей нет, рейтинг стоит посередине строки; после первого счёта под ним появляется изменение. */}
      <ul className={changes.size > 0 ? "card rows players players--rated" : "card rows players"}>
        {tournament.players.map((player) => {
          const status = statusOf(tournament, roundIndex, player);
          // Рейтинг с учётом сыгранных матчей: он же запоминается для следующих турниров.
          const rating = formatRating(ratings.get(player.id) ?? player.rating);
          const change = changes.get(player.id);
          const main = (
            <>
              <span className="player__name">{player.name}</span>
              <span className="player__meta">{status.text}</span>
              <span className="player__rating">{rating}</span>
              {change !== undefined && <RatingChange value={change} className="player__change" />}
            </>
          );
          const changeNote = change === undefined ? "" : `, с начала турнира ${formatRatingChange(change)}`;
          return (
            <li className={player.active ? "player" : "player player--out"} data-status={status.kind} key={player.id}>
              {readOnly ? (
                <span className="player__main">{main}</span>
              ) : (
                <>
                  <button
                    type="button"
                    className="player__main"
                    aria-label={`Изменить игрока: ${player.name}, рейтинг ${rating}${changeNote}`}
                    onClick={() => setEditing(player)}
                  >
                    {main}
                    <Icon name="pencil" className="player__edit" />
                  </button>
                  <label className="switch-wrap">
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={player.active}
                      aria-label={`${player.name} участвует в жеребьёвке`}
                      onChange={() => toggle(player)}
                    />
                  </label>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {editing && <EditPlayerDialog player={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
