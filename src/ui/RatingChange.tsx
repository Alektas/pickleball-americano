import { formatRating } from "./RatingInput";

/** Изменение рейтинга в сотых: с такой точностью рейтинг показан на экране. */
const hundredths = (change: number) => Math.round(change * 100);

/** Изменение рейтинга со знаком: «+0,05», «−0,12», «0,00». */
export function formatRatingChange(change: number): string {
  const value = hundredths(change);
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return sign + formatRating(Math.abs(value) / 100);
}

/** Рост рейтинга показан зелёным, падение красным, нулевое изменение — цветом подписи. */
export function RatingChange({ value, className }: { value: number; className: string }) {
  const sign = Math.sign(hundredths(value));
  const tone = sign > 0 ? "diff--up" : sign < 0 ? "diff--down" : "diff--none";
  return <span className={`${className} ${tone}`}>{formatRatingChange(value)}</span>;
}
