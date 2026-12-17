/** Asset stickers: the Code 128 the page draws is what the camera decoder reads back, at any size, mirrored, with
 * noise and blur, and a damaged code reads as nothing rather than as a wrong number. */
import { describe, expect, it } from "vitest";

import { bars, decodeImage, decodeRow } from "@/screens/assets/code128";

/** A scanline of the code: `px` pixels per module, light 230, dark 25, a little noise, a light blur. */
function scanline(text: string, px = 3, noise = 0, seed = 7): number[] {
  const b = bars(text);
  const row = new Array<number>(b.width * px + 40).fill(230);
  for (const [x, w] of b.bars) for (let i = (x * px) + 20; i < (x + w) * px + 20; i++) row[i] = 25;
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  const blurred = row.map((_, i) => (row[Math.max(0, i - 1)] + 2 * row[i] + row[Math.min(row.length - 1, i + 1)]) / 4);
  return blurred.map((v) => Math.max(0, Math.min(255, v + rnd() * noise)));
}

describe("Code 128", () => {
  it.each(["290000000425", "280000000013", "OS-26-00001", "A1"])("reads back %s", (code) => {
    expect(decodeRow(scanline(code))).toBe(code);
  });

  it("reads at 2 and 5 pixels a module, with noise", () => {
    expect(decodeRow(scanline("290000001234", 2, 30))).toBe("290000001234");
    expect(decodeRow(scanline("290000001234", 5, 60))).toBe("290000001234");
  });

  it("reads a code upside down", () => {
    expect(decodeRow(scanline("290000000425").reverse())).toBe("290000000425");
  });

  it("reads nothing from a damaged code", () => {
    const row = scanline("290000000425");
    for (let i = 60; i < 90; i++) row[i] = 230;
    expect(decodeRow(row)).toBeNull();
    expect(decodeRow(new Array(400).fill(230))).toBeNull();
  });

  it("finds the code in an image", () => {
    const line = scanline("290000000425", 3, 20);
    const width = line.length + 60, height = 90;
    const img = new Uint8Array(width * height).fill(240);
    for (let y = 30; y < 60; y++) for (let x = 0; x < line.length; x++) img[y * width + x + 30] = line[x];
    expect(decodeImage(img, width, height)).toBe("290000000425");
  });

  it("draws set C for the digits: 12 digits are 6 symbols wide", () => {
    // quiet zone 10 + start 11 + 6 × 11 + check 11 + stop 13 + quiet zone 10
    expect(bars("290000000425").width).toBe(10 + 11 + 66 + 11 + 13 + 10);
  });
});
