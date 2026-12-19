import { useState } from "react";
import { MAX_RATING, MIN_RATING } from "../domain/rating";

const number = new Intl.NumberFormat("ru", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatRating = (rating: number) => number.format(rating);

/** Читает рейтинг, набранный с точкой или запятой; вне шкалы DUPR и не число — null. */
function parseRating(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  if (text.trim() === "" || !Number.isFinite(value) || value < MIN_RATING || value > MAX_RATING) return null;
  return Math.round(value * 1000) / 1000;
}

interface RatingInputProps {
  value: number;
  label: string;
  onChange(rating: number): void;
  /** Клавиша ввода в поле: в списке игроков она переводит к следующей строке. */
  onEnter?(): void;
}

export function RatingInput({ value, label, onChange, onEnter }: RatingInputProps) {
  // Пока поле в фокусе, в нём стоит набранный текст; вне фокуса — принятый рейтинг с двумя знаками.
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && parseRating(draft) === null;

  function change(text: string) {
    const cleaned = text.replace(/[^\d.,]/g, "").slice(0, 5);
    setDraft(cleaned);
    const rating = parseRating(cleaned);
    if (rating !== null && rating !== value) onChange(rating);
  }

  return (
    <input
      className="rating-input"
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      aria-invalid={invalid}
      value={draft ?? formatRating(value)}
      onFocus={(event) => {
        setDraft(formatRating(value));
        event.target.select();
      }}
      onChange={(event) => change(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !onEnter) return;
        event.preventDefault();
        onEnter();
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
