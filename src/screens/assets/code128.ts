/** Code 128, both ways: the bars of a sticker number (shown on the asset card exactly as the printed label has
 * them) and reading a row of camera pixels back into the number, for browsers without a built-in barcode reader
 * (Safari, Firefox). The pattern table is the standard one (the same reportlab prints the labels with). */

/** Bar / space widths in modules of the 107 symbols; 106 is the stop (7 elements). */
const PATTERNS = ("212222,222122,222221,121223,121322,131222,122213,122312,132212,221213,221312,231212,112232,122132,122231," +
  "113222,123122,123221,223211,221132,221231,213212,223112,312131,311222,321122,321221,312212,322112,322211,212123,212321," +
  "232121,111323,131123,131321,112313,132113,132311,211313,231113,231311,112133,112331,132131,113123,113321,133121,313121," +
  "211331,231131,213113,213311,213131,311123,311321,331121,312113,312311,332111,314111,221411,431111,111224,111422,121124," +
  "121421,141122,141221,112214,112412,122114,122411,142112,142211,241211,221114,413111,241112,134111,111242,121142,121241," +
  "114212,124112,124211,411212,421112,421211,212141,214121,412121,111143,111341,131141,114113,114311,411113,411311,113141," +
  "114131,311141,411131,211412,211214,211232,2331112").split(",").map((p) => [...p].map(Number));

const START_A = 103, START_B = 104, START_C = 105, STOP = 106, CODE_B = 100, CODE_C = 99;

// ── encoding ─────────────────────────────────────────────────────────────────

/** Symbol values for `text`: set C for runs of digits (two per symbol), set B for the rest. */
function encodeValues(text: string): number[] {
  const out: number[] = [];
  let i = 0;
  let set: "B" | "C" | null = null;
  const digitsAt = (k: number) => { let n = 0; while (k + n < text.length && /\d/.test(text[k + n])) n++; return n; };
  while (i < text.length) {
    const run = digitsAt(i);
    const useC = run >= 4 || (run >= 2 && run === text.length - i && (set === "C" || i === 0));
    if (useC && run >= 2) {
      if (set !== "C") { out.push(set === null ? START_C : CODE_C); set = "C"; }
      const pairs = Math.floor(run / 2);
      for (let p = 0; p < pairs; p++, i += 2) out.push(Number(text.slice(i, i + 2)));
      continue;
    }
    if (set !== "B") { out.push(set === null ? START_B : CODE_B); set = "B"; }
    const code = text.charCodeAt(i);
    out.push(code >= 32 && code < 128 ? code - 32 : 0);
    i++;
  }
  if (!out.length) out.push(START_B);
  const check = out.reduce((sum, v, k) => sum + v * (k === 0 ? 1 : k), 0) % 103;
  return [...out, check, STOP];
}

/** The bars as [x, width] in modules, quiet zones of 10 modules included, and the total width. */
export function bars(text: string): { bars: [number, number][]; width: number } {
  const widths = encodeValues(text).flatMap((v) => PATTERNS[v]);
  const out: [number, number][] = [];
  let x = 10;
  widths.forEach((w, k) => { if (k % 2 === 0) out.push([x, w]); x += w; });
  return { bars: out, width: x + 10 };
}

// ── decoding ─────────────────────────────────────────────────────────────────

/** The symbol whose widths are closest to six measured runs (normalised to 11 modules), or -1 when none is close. */
function matchSymbol(runs: number[]): number {
  const total = runs.reduce((a, b) => a + b, 0);
  if (total <= 0) return -1;
  const unit = total / 11;
  let best = -1, bestErr = Infinity;
  for (let v = 0; v < 106; v++) {
    const p = PATTERNS[v];
    let err = 0;
    for (let k = 0; k < 6 && err < bestErr; k++) err += Math.abs(runs[k] / unit - p[k]);
    if (err < bestErr) { bestErr = err; best = v; }
  }
  return bestErr <= 2.2 ? best : -1;
}

function valuesToText(values: number[]): string | null {
  let set = values[0] === START_A ? "A" : values[0] === START_B ? "B" : values[0] === START_C ? "C" : null;
  if (!set) return null;
  let out = "";
  for (const v of values.slice(1)) {
    if (set === "C") {
      if (v < 100) out += String(v).padStart(2, "0");
      else if (v === CODE_B) set = "B";
      else if (v === 101) set = "A";
      else return null;
    } else {
      if (v === CODE_C) set = "C";
      else if (v === CODE_B) set = "B";
      else if (v === 101) set = "A";
      else if (v < 96) out += set === "A" && v >= 64 ? String.fromCharCode(v - 64) : String.fromCharCode(v + 32);
      else if (v >= 96 && v <= 98) continue;   // FNC / shift: not used on our labels
      else return null;
    }
  }
  return out;
}

/** Read run lengths (alternating dark / light, starting with dark) as Code 128; null unless the check digit agrees. */
function decodeRuns(runs: number[]): string | null {
  for (let s = 0; s + 6 <= runs.length; s += 2) {
    const start = matchSymbol(runs.slice(s, s + 6));
    if (start < START_A || start > START_C) continue;
    // the quiet zone before the start: a light run several modules wide
    const unit = runs.slice(s, s + 6).reduce((a, b) => a + b, 0) / 11;
    if (s > 0 && runs[s - 1] < unit * 5) continue;
    const values = [start];
    let k = s + 6;
    let ok = false;
    while (k + 6 <= runs.length) {
      const seven = runs.slice(k, k + 7);
      if (seven.length === 7) {
        const total = seven.reduce((a, b) => a + b, 0);
        const u = total / 13;
        const stopErr = seven.reduce((e, r, j) => e + Math.abs(r / u - PATTERNS[STOP][j]), 0);
        // a stop is followed by the quiet zone (or the edge of the picture); a symbol and the next bar can look like one
        const quiet = k + 7 >= runs.length || runs[k + 7] >= u * 5;
        if (stopErr <= 2.4 && quiet && values.length >= 3) { ok = true; break; }
      }
      const v = matchSymbol(runs.slice(k, k + 6));
      if (v < 0) break;
      values.push(v);
      k += 6;
    }
    if (!ok) continue;
    const check = values.pop()!;
    const sum = values.reduce((acc, v, j) => acc + v * (j === 0 ? 1 : j), 0) % 103;
    if (sum !== check) continue;
    const text = valuesToText(values);
    if (text) return text;
  }
  return null;
}

/** One row of grey values (0–255) → the barcode it crosses, read either way, or null. The threshold follows the
 * light around it (a moving average), so a shadow across the label does not break the bars. */
export function decodeRow(gray: ArrayLike<number>): string | null {
  const n = gray.length;
  if (n < 60) return null;
  let min = 255, max = 0;
  for (let i = 0; i < n; i++) { const g = gray[i]; if (g < min) min = g; if (g > max) max = g; }
  if (max - min < 40) return null;
  const win = Math.max(16, Math.round(n / 12));
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + gray[i];
  const mid = (min + max) / 2;
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - win), b = Math.min(n, i + win);
    const local = (prefix[b] - prefix[a]) / (b - a);
    dark[i] = gray[i] < (local * 0.6 + mid * 0.4) ? 1 : 0;
  }
  const runs: number[] = [];
  let i = 0;
  while (i < n && !dark[i]) i++;
  while (i < n) {
    const v = dark[i];
    let len = 0;
    while (i < n && dark[i] === v) { i++; len++; }
    runs.push(len);
  }
  if (runs.length < 30) return null;
  // runs[0] is dark (the light margin before it is the start's quiet zone)
  const forward = decodeRuns(runs);
  if (forward) return forward;
  const rev = [...runs].reverse();
  // reversed, the list must start with a dark run again
  return decodeRuns(rev.length % 2 === 0 ? rev.slice(1) : rev);
}

/** Several rows across the middle of a frame (grey values per pixel, row-major) → the first barcode found. */
export function decodeImage(gray: Uint8ClampedArray | Uint8Array, width: number, height: number): string | null {
  const rows = 15;
  for (let r = 0; r < rows; r++) {
    // from the centre outwards
    const off = Math.ceil(r / 2) * (r % 2 ? 1 : -1);
    const y = Math.round(height / 2 + (off * height * 0.5) / rows);
    if (y < 0 || y >= height) continue;
    const text = decodeRow(gray.subarray(y * width, (y + 1) * width));
    if (text) return text;
  }
  return null;
}
