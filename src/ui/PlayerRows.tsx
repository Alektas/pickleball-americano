import { type ClipboardEvent, type KeyboardEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DEFAULT_RATING } from "../domain/rating";
import { parseNames } from "../domain/tournament";
import { Icon } from "./Icon";
import { NameListDialog } from "./NameListDialog";
import { type RatingBook, knownRating } from "./rating-book";
import { RatingInput } from "./RatingInput";

export interface PlayerRow {
  key: number;
  name: string;
  /** null — рейтинг не вписан руками: берётся запомненный по имени, а если его нет, средний. */
  rating: number | null;
}

let lastKey = 0;

export function newRow(name = ""): PlayerRow {
  lastKey += 1;
  return { key: lastKey, name, rating: null };
}

export function rowRating(row: PlayerRow, book: RatingBook): number {
  return row.rating ?? knownRating(book, row.name) ?? DEFAULT_RATING;
}

interface PlayerRowsProps {
  rows: PlayerRow[];
  /** Как рейтинг влияет на жеребьёвку в выбранном формате; null — поля рейтинга не показываются. */
  ratingUse: string | null;
  book: RatingBook;
  /** Повторяющиеся имена: их строки подсвечиваются. */
  duplicates: string[];
  onChange(rows: PlayerRow[]): void;
}

/** Текст из буфера обмена. Пустая строка, если браузер не дал его прочитать: тогда список вставляют в окно руками. */
async function clipboardText(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

/** Список игроков по одному полю на имя: клавиша ввода переводит к следующему полю и создаёт его, если оно последнее. */
export function PlayerRows({ rows, ratingUse, book, duplicates, onChange }: PlayerRowsProps) {
  const showRatings = ratingUse !== null;
  const inputs = useRef(new Map<number, HTMLInputElement>());
  const removers = useRef(new Map<number, HTMLButtonElement>());
  // Текст окна «Список игроков»; null — окно закрыто.
  const [pasting, setPasting] = useState<string | null>(null);
  const headingId = useId();
  const named = rows.filter((row) => row.name.trim() !== "");
  const filled = named.length;
  const taken = new Set(duplicates.map((name) => name.toLowerCase()));

  /** Сразу перерисовывает список, чтобы фокус перешёл в новое поле, пока клавиатура телефона открыта. */
  function change(next: PlayerRow[], focus?: () => HTMLElement | undefined) {
    flushSync(() => onChange(next));
    focus?.()?.focus();
  }

  const update = (index: number, changes: Partial<PlayerRow>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...changes } : row)));

  function advance(index: number) {
    const next = rows[index + 1];
    if (next) {
      inputs.current.get(next.key)?.focus();
      return;
    }
    const added = newRow();
    change([...rows, added], () => inputs.current.get(added.key));
  }

  function remove(index: number, focusOf: (key: number) => HTMLElement | undefined) {
    if (rows.length === 1) {
      onChange([newRow()]);
      return;
    }
    const neighbour = rows[index - 1] ?? rows[index + 1];
    change(
      rows.filter((_, i) => i !== index),
      () => focusOf(neighbour.key),
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      advance(index);
    } else if (event.key === "Backspace" && rows[index].name === "" && rows.length > 1) {
      event.preventDefault();
      remove(index, (key) => inputs.current.get(key));
    }
  }

  /** Список, вставленный из чата целиком, раскладывается по строкам. */
  function onPaste(event: ClipboardEvent<HTMLInputElement>, index: number) {
    const names = parseNames(event.clipboardData.getData("text"));
    if (names.length < 2) return;
    event.preventDefault();
    const pasted = names.map((name) => newRow(name));
    const current = rows[index].name.trim() === "" ? [] : [rows[index]];
    change([...rows.slice(0, index), ...current, ...pasted, ...rows.slice(index + 1)], () =>
      inputs.current.get(pasted[pasted.length - 1].key),
    );
  }

  /** Имена из окна встают после вписанных, а пустые поля уходят: их заменяет кнопка «Добавить игрока». */
  function addNames(names: string[]) {
    onChange([...named, ...names.map((name) => newRow(name))]);
    setPasting(null);
  }

  return (
    <div className="player-rows" role="group" aria-labelledby={headingId}>
      <div className="section-head">
        <h2 className="section-title" id={headingId}>
          Игроки{filled > 0 && <span className="section-title__count">{filled}</span>}
        </h2>
        <button type="button" className="btn btn--compact" onClick={async () => setPasting(await clipboardText())}>
          <Icon name="list" />
          Вставить список
        </button>
      </div>
      {showRatings && (
        <p className="hint hint--lead">
          Рейтинг — уровень игрока по шкале DUPR: у новичка около 2,50, у среднего игрока 3,50, у сильного 4,50 и
          выше. {ratingUse}
        </p>
      )}
      <div className="card">
        {showRatings && (
          <div className="player-rows__head" aria-hidden="true">
            <span>Имя</span>
            <span>Рейтинг</span>
          </div>
        )}
        <ul className="rows">
          {rows.map((row, index) => {
            const title = row.name.trim() || String(index + 1);
            const repeated = taken.has(row.name.trim().toLowerCase());
            return (
              <li className={repeated ? "player-row player-row--taken" : "player-row"} key={row.key}>
                <span className="player-row__index" aria-hidden="true">
                  {index + 1}
                </span>
                <input
                  ref={(node) => {
                    if (node) inputs.current.set(row.key, node);
                    else inputs.current.delete(row.key);
                  }}
                  className="bare-input"
                  value={row.name}
                  maxLength={30}
                  placeholder="Имя игрока"
                  aria-label={`Имя игрока ${index + 1}`}
                  aria-invalid={repeated}
                  enterKeyHint="enter"
                  autoCapitalize="words"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(event) => update(index, { name: event.target.value })}
                  onKeyDown={(event) => onKeyDown(event, index)}
                  onPaste={(event) => onPaste(event, index)}
                />
                {showRatings && (
                  <RatingInput
                    value={rowRating(row, book)}
                    label={`Рейтинг игрока ${title}`}
                    onChange={(rating) => update(index, { rating })}
                    onEnter={() => advance(index)}
                  />
                )}
                <button
                  ref={(node) => {
                    if (node) removers.current.set(row.key, node);
                    else removers.current.delete(row.key);
                  }}
                  type="button"
                  className="icon-button"
                  aria-label={`Убрать игрока ${title}`}
                  onClick={() => remove(index, (key) => removers.current.get(key))}
                >
                  <Icon name="close" />
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className="add-row" onClick={() => advance(rows.length - 1)}>
          <Icon name="plus" />
          Добавить игрока
        </button>
      </div>
      {showRatings && (
        <p className="hint">Рейтинг уточняется после каждого матча и запоминается на этом устройстве.</p>
      )}
      {pasting !== null && (
        <NameListDialog
          initial={pasting}
          existing={named.map((row) => row.name.trim())}
          onAdd={addNames}
          onClose={() => setPasting(null)}
        />
      )}
    </div>
  );
}
