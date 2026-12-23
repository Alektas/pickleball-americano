import { encode } from "uqr";

/** Рисунок QR-кода для SVG: сторона в модулях вместе с полями и контур тёмных модулей. */
export interface QrImage {
  size: number;
  path: string;
}

/** Светлое поле вокруг кода, по которому сканер находит его границы: по стандарту четыре модуля. */
const QUIET_ZONE = 4;

/**
 * Строит QR-код с наименьшим запасом на исправление ошибок: на экране код не затирается, а модули выходят крупнее.
 * Возвращает null, если текст в код не помещается.
 */
export function qrImage(text: string): QrImage | null {
  let rows: boolean[][];
  try {
    rows = encode(text, { ecc: "L", border: QUIET_ZONE }).data;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }

  // Тёмные модули одной строки, стоящие подряд, рисуются одним прямоугольником.
  let path = "";
  rows.forEach((row, y) => {
    let start = -1;
    for (let x = 0; x <= row.length; x++) {
      if (row[x] && start === -1) start = x;
      if (!row[x] && start !== -1) {
        path += `M${start} ${y}h${x - start}v1h${start - x}z`;
        start = -1;
      }
    }
  });
  return { size: rows.length, path };
}
