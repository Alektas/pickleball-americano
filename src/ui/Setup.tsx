import { useState } from "react";
import { MIN_PLAYERS, type NewTournament, drawsAhead, duplicateNames, playsNonstop } from "../domain/tournament";
import type { Format } from "../domain/types";
import { plural } from "./app-context";
import { BallMark, Icon } from "./Icon";
import { PlayerRows, newRow, rowRating } from "./PlayerRows";
import { loadRatings } from "./rating-book";

const MAX_COURTS = 20;
const MAX_ROUNDS = 40;
const DEFAULT_ROUNDS = 8;

interface FormatInfo {
  label: string;
  hint: string;
  /** Как рейтинг влияет на жеребьёвку; null — рейтинг при создании турнира не спрашивается. */
  ratingUse: string | null;
}

export const formats: Record<Format, FormatInfo> = {
  americano: {
    label: "Американо",
    hint: "Напарники меняются каждый раунд, чтобы все сыграли со всеми. Расписание составляется сразу на все раунды.",
    ratingUse: null,
  },
  mexicano: {
    label: "Мексикано",
    hint: "Каждый раунд составляется по таблице: соседи по очкам играют на одном корте. Первые раунды учитывают рейтинг игроков.",
    ratingUse: "По нему составляются первые раунды.",
  },
  mix: {
    label: "Микс",
    hint: "Напарники меняются каждый матч, а пары равны по сумме рейтингов: двое сильных не попадают против двоих слабых. Играют без раундов: новые матчи собираются из свободных игроков, пока на других кортах доигрывают.",
    ratingUse: "По нему подбираются равные пары.",
  },
};

interface SetupProps {
  /** Игроки, формат и корты прошлого турнира: новый начинается с них. */
  initial: { names: string[]; format: Format; courts: string[] };
  onStart(input: NewTournament): void;
}

/** Говорит, сколько человек играет одновременно, а сколько отдыхает, или чего не хватает для старта. */
function describeLineup(format: Format, players: number, courts: number, duplicates: string[]): { text: string; ready: boolean } {
  if (duplicates.length > 0) {
    return { text: `Имена повторяются: ${duplicates.join(", ")}. Добавьте к имени букву фамилии.`, ready: false };
  }
  if (players < MIN_PLAYERS) {
    const missing = MIN_PLAYERS - players;
    const need = `${missing} ${plural(missing, ["игрока", "игроков", "игроков"])}`;
    return { text: `Для первого матча нужны четыре игрока: впишите ещё ${need}.`, ready: false };
  }
  const used = Math.min(courts, Math.floor(players / 4));
  const resting = players - used * 4;
  const courtsNote = used < courts ? ` Будет занято кортов: ${used} из ${courts}.` : "";
  const nonstop = playsNonstop(format);
  const rest = nonstop ? (["ждёт", "ждут", "ждут"] as const) : (["отдыхает", "отдыхают", "отдыхают"] as const);
  const restNote = resting === 0 ? `никто не ${rest[0]}` : `${plural(resting, [...rest])} ${resting}`;
  return { text: `${nonstop ? "Одновременно" : "В каждом раунде"} играют ${used * 4} из ${players}, ${restNote}.${courtsNote}`, ready: true };
}

interface StepperProps {
  label: string;
  /** Пояснение под названием параметра. */
  note?: string;
  value: number;
  min: number;
  max: number;
  decrease: string;
  increase: string;
  onChange(value: number): void;
}

function Stepper({ label, note, value, min, max, decrease, increase, onChange }: StepperProps) {
  return (
    <div className="row" role="group" aria-label={label}>
      <span className="row__label">
        {label}
        {note && <span className="row__note">{note}</span>}
      </span>
      <div className="stepper">
        <button
          type="button"
          className="icon-button icon-button--tile"
          aria-label={decrease}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Icon name="minus" />
        </button>
        <output className="stepper__value">{value}</output>
        <button
          type="button"
          className="icon-button icon-button--tile"
          aria-label={increase}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Icon name="plus" />
        </button>
      </div>
    </div>
  );
}

export function Setup({ initial, onStart }: SetupProps) {
  const [format, setFormat] = useState<Format>(initial.format);
  const [name, setName] = useState("");
  const [rows, setRows] = useState(() =>
    initial.names.length > 0
      ? initial.names.map((player) => newRow(player))
      : Array.from({ length: MIN_PLAYERS }, () => newRow()),
  );
  const [courts, setCourts] = useState(initial.courts.length || 2);
  const [rounds, setRounds] = useState(DEFAULT_ROUNDS);
  const [book] = useState(loadRatings);

  const players = rows
    .map((row) => ({ name: row.name.trim(), rating: rowRating(row, book) }))
    .filter((player) => player.name !== "");
  const duplicates = duplicateNames(players.map((player) => player.name));
  const lineup = describeLineup(format, players.length, courts, duplicates);
  // Каждая пара игроков должна хотя бы раз оказаться напарниками, а раунд даёт по две пары на корт.
  const usedCourts = Math.min(courts, Math.floor(players.length / 4));
  const fullCircle = usedCourts > 0 ? Math.ceil((players.length * (players.length - 1)) / (4 * usedCourts)) : 0;

  function start() {
    if (!lineup.ready) return;
    onStart({
      name: name.trim() || formats[format].label,
      format,
      courts: Array.from({ length: courts }, (_, index) => initial.courts[index]?.trim() || `Корт ${index + 1}`),
      rounds,
      players,
    });
  }

  return (
    <div className="setup">
      <header className="topbar">
        <div className="brand">
          <BallMark />
          <span className="brand__name">Пиклбол</span>
        </div>
      </header>
      {/* Клавиша ввода в поле имени переводит к следующему игроку, поэтому форма по ней не отправляется. */}
      <form className="setup__body" onSubmit={(event) => event.preventDefault()}>
        <h1 className="title screen__title">Новый турнир</h1>
        <div className="segmented segmented--fit" role="group" aria-label="Формат турнира">
          {(Object.keys(formats) as Format[]).map((id) => (
            <button type="button" key={id} aria-pressed={format === id} onClick={() => setFormat(id)}>
              {formats[id].label}
            </button>
          ))}
        </div>
        <p className="hint">{formats[format].hint}</p>

        <PlayerRows
          rows={rows}
          ratingUse={formats[format].ratingUse}
          book={book}
          duplicates={duplicates}
          onChange={setRows}
        />

        <h2 className="section-title">Параметры</h2>
        <div className="card">
          <Stepper
            label="Корты"
            value={courts}
            min={1}
            max={MAX_COURTS}
            decrease="Убрать корт"
            increase="Добавить корт"
            onChange={setCourts}
          />
          {drawsAhead(format) && (
            <Stepper
              label="Раунды"
              note={
                lineup.ready
                  ? `Каждый с каждым в паре — за ${fullCircle} ${plural(fullCircle, ["раунд", "раунда", "раундов"])}`
                  : undefined
              }
              value={rounds}
              min={1}
              max={MAX_ROUNDS}
              decrease="Убрать раунд"
              increase="Добавить раунд"
              onChange={setRounds}
            />
          )}
          <label className="row">
            <span className="row__label">Название</span>
            <input
              className="bare-input bare-input--end"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={formats[format].label}
              maxLength={40}
              autoComplete="off"
              enterKeyHint="done"
            />
            <Icon name="pencil" className="row__edit" />
          </label>
        </div>
      </form>
      <footer className="setup__footer">
        <p className={lineup.ready ? "setup__status" : "setup__status setup__status--blocked"} role="status">
          {lineup.text}
        </p>
        <button type="button" className="btn btn--primary btn--wide" disabled={!lineup.ready} onClick={start}>
          Начать турнир
        </button>
      </footer>
    </div>
  );
}
