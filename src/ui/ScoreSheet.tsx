import { type KeyboardEvent, useRef, useState } from "react";
import type { Match } from "../domain/types";
import { Dialog } from "./Dialog";

type Side = 0 | 1;
type Values = [number | null, number | null];

/** Сколько чисел помещается на одной странице клавиш: вторая страница нужна партиям до 21 очка. */
const PAGE = 16;
const MAX_SCORE = 99;

interface ScoreSheetProps {
  court: string;
  note?: string;
  teams: [string[], string[]];
  score: Match["score"];
  onSave(score: Match["score"]): void;
  onClose(): void;
}

/** Счёт матча вносится двумя нажатиями на крупные клавиши; с клавиатуры цифры набираются как обычно. */
export function ScoreSheet({ court, note, teams, score, onSave, onClose }: ScoreSheetProps) {
  const [values, setValues] = useState<Values>(score ?? [null, null]);
  const [side, setSide] = useState<Side>(0);
  const [page, setPage] = useState(score && score[0] >= PAGE ? 1 : 0);
  // Набор с клавиатуры: вторая цифра дописывается к первой, пока сторона не сменилась.
  const typing = useRef(false);
  const complete = values[0] !== null && values[1] !== null;

  /** Страница клавиш остаётся прежней: при счёте 21:19 обе пары набирают очки со второй страницы. */
  function choose(next: Side) {
    typing.current = false;
    setSide(next);
  }

  function put(value: number | null, advance: boolean) {
    const next: Values = [...values];
    next[side] = value;
    setValues(next);
    // После первой пары рамка всегда переходит ко второй: так счёт исправляют теми же двумя нажатиями, что и вносят.
    if (advance && (side === 0 || next[0] === null)) choose((1 - side) as Side);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      const digit = Number(event.key);
      const current = values[side];
      const appended = typing.current && current !== null ? current * 10 + digit : digit;
      typing.current = true;
      put(appended <= MAX_SCORE ? appended : digit, false);
    } else if (event.key === "Backspace") {
      event.preventDefault();
      const current = values[side];
      put(current !== null && current >= 10 ? Math.floor(current / 10) : null, false);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      choose(event.key === "ArrowLeft" ? 0 : 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (complete) onSave(values as [number, number]);
      else choose((1 - side) as Side);
    }
  }

  return (
    <Dialog title={court} note={note} onClose={onClose} onKeyDown={onKeyDown}>
      <div className="scorepad">
        <div className="scorepad__teams">
          {teams.map((names, index) => (
            <button
              type="button"
              key={index}
              className="scorepad__team"
              aria-pressed={side === index}
              aria-label={`Очки пары ${names.join(" и ")}: ${values[index] ?? "не внесены"}`}
              onClick={() => choose(index as Side)}
            >
              {names.map((name, order) => (
                <span className="scorepad__name" key={order}>
                  {name}
                </span>
              ))}
              <span className={values[index] === null ? "scorepad__value scorepad__value--blank" : "scorepad__value"}>
                {values[index] ?? "–"}
              </span>
            </button>
          ))}
        </div>
        <div className="scorepad__grid" role="group" aria-label={`Очки пары ${teams[side].join(" и ")}`}>
          {Array.from({ length: PAGE }, (_, index) => {
            const value = page * PAGE + index;
            return (
              <button
                type="button"
                key={value}
                className="scorepad__key"
                aria-pressed={values[side] === value}
                onClick={() => {
                  typing.current = false;
                  put(value, true);
                }}
              >
                {value}
              </button>
            );
          })}
        </div>
        <button type="button" className="scorepad__more" onClick={() => setPage(1 - page)}>
          {page === 0 ? `Показать очки от ${PAGE} до ${2 * PAGE - 1}` : `Показать очки от 0 до ${PAGE - 1}`}
        </button>
        <div className="sheet__actions">
          {score !== null && (
            <button type="button" className="btn btn--danger" onClick={() => onSave(null)}>
              Стереть счёт
            </button>
          )}
          <button
            type="button"
            className="btn btn--primary"
            disabled={!complete}
            onClick={() => onSave(values as [number, number])}
          >
            {/* Равный счёт называется прямо: так заметна опечатка, а ничья в игре на время сохраняется осознанно. */}
            {complete && values[0] === values[1] ? "Сохранить ничью" : "Сохранить"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
