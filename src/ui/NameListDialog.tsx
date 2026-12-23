import { useState } from "react";
import { splitNewNames } from "../domain/tournament";
import { plural } from "./app-context";
import { Dialog } from "./Dialog";

/** Сколько повторных имён называется поимённо; остальные даются числом, чтобы строка не разрасталась. */
const NAMED_REPEATS = 3;

interface NameListDialogProps {
  /** Текст, с которым окно открывается: содержимое буфера обмена или пустая строка. */
  initial: string;
  /** Имена, которые уже есть в списке: второй раз они не добавляются. */
  existing: string[];
  onAdd(names: string[]): void;
  onClose(): void;
}

function describeRepeats(names: string[]): string {
  const rest = names.length - NAMED_REPEATS;
  const listed = rest > 1 ? `${names.slice(0, NAMED_REPEATS).join(", ")} и ещё ${rest}` : names.join(", ");
  return `Уже есть в списке и второй раз не ${plural(names.length, ["добавится", "добавятся", "добавятся"])}: ${listed}.`;
}

/** Окно для списка имён из чата: до добавления видно, какой текст разбирается и сколько игроков из него выйдет. */
export function NameListDialog({ initial, existing, onAdd, onClose }: NameListDialogProps) {
  const [text, setText] = useState(initial);
  const { fresh, repeated } = splitNewNames(text, existing);
  const count = `${fresh.length} ${plural(fresh.length, ["игрока", "игроков", "игроков"])}`;

  return (
    <Dialog
      title="Список игроков"
      note="По одному имени в строке или через запятую. Нумерация из чата убирается сама."
      onClose={onClose}
    >
      <textarea
        className="input input--area"
        value={text}
        rows={7}
        placeholder="Вставьте или впишите имена"
        aria-label="Имена игроков"
        autoCapitalize="words"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
      />
      {repeated.length > 0 && (
        <p className="sheet__text" role="status">
          {describeRepeats(repeated)}
        </p>
      )}
      <div className="sheet__actions">
        <button type="button" className="btn btn--primary" disabled={fresh.length === 0} onClick={() => onAdd(fresh)}>
          {fresh.length === 0 ? "Добавить игроков" : `Добавить ${count}`}
        </button>
      </div>
    </Dialog>
  );
}
