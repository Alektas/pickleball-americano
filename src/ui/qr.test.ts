import { encode } from "uqr";
import { describe, expect, it } from "vitest";
import { qrImage } from "./qr";

/** Восстанавливает матрицу модулей по контуру, чтобы сравнить рисунок с тем, что построила библиотека. */
function cellsOf(path: string, size: number): boolean[][] {
  const cells = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const [, x, y, length] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let offset = 0; offset < Number(length); offset++) cells[Number(y)][Number(x) + offset] = true;
  }
  return cells;
}

describe("QR-код", () => {
  it("рисунок повторяет матрицу кода и окружён светлым полем в четыре модуля", () => {
    const text = "https://example.org/pickleball/#t=1abcDEF-_123";
    const image = qrImage(text)!;
    const bare = encode(text, { ecc: "L", border: 0 });

    expect(image.size).toBe(bare.size + 8);
    const cells = cellsOf(image.path, image.size);
    expect(cells.slice(4, -4).map((row) => row.slice(4, -4))).toEqual(bare.data);
    expect(cells.flat().filter(Boolean).length).toBe(bare.data.flat().filter(Boolean).length);
  });

  it("текст, который не помещается в код, рисунка не даёт", () => {
    expect(qrImage("я".repeat(3000))).toBeNull();
  });
});
