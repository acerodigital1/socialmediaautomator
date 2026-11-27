/**
 * Deterministic text fitting (brief §9.2). Pure: the caller passes a `measure` function that
 * returns the width in px of a string at a font size, using the same font file that draws it.
 *
 *   1. (Transform is applied by the caller.)
 *   2. Start at `size`, word-wrap to `w`. If it fits within `maxLines` and `h`, use it.
 *   3. Otherwise drop 2px and try again, down to `minSize` (minSize is always tried).
 *   4. If it still doesn't fit, truncate the last line on a word boundary and add "…".
 */

export type Measure = (text: string, size: number) => number;

export type FitInput = {
  text: string;
  size: number;
  minSize?: number;
  maxLines?: number;
  lineHeight: number;
  w: number;
  h: number;
  measure: Measure;
};

export type FitResult = {
  size: number;
  lines: string[];
  truncated: boolean;
};

export const ELLIPSIS = "…";
const EPSILON = 0.01;

/** Collapses whitespace and splits into words. */
export function toWords(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** The sizes to try, largest first: size, size-2, ..., always ending at minSize. */
export function candidateSizes(size: number, minSize: number): number[] {
  const out: number[] = [];
  for (let s = size; s > minSize + EPSILON; s -= 2) out.push(s);
  out.push(minSize);
  return out;
}

/**
 * Greedy word wrap. Returns null if a single word is wider than `w` (it can't fit at this size
 * without breaking the word).
 */
export function wrapWords(words: string[], size: number, w: number, measure: Measure): string[] | null {
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (measure(word, size) > w + EPSILON) return null;
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, size) <= w + EPSILON) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function linesAllowed(size: number, lineHeight: number, h: number, maxLines?: number): number {
  const byHeight = Math.max(1, Math.floor((h + EPSILON) / (size * lineHeight)));
  return maxLines === undefined ? byHeight : Math.min(maxLines, byHeight);
}

/** Cuts `text` to the longest word-boundary prefix that fits with "…" appended. */
export function truncateWithEllipsis(text: string, size: number, w: number, measure: Measure): string {
  const words = toWords(text);
  for (let n = words.length; n > 0; n--) {
    const candidate = `${words.slice(0, n).join(" ")}${ELLIPSIS}`;
    if (measure(candidate, size) <= w + EPSILON) return candidate;
  }
  // Not even the first word fits: cut it by characters.
  const chars = Array.from(words[0] ?? "");
  for (let n = chars.length; n > 0; n--) {
    const candidate = `${chars.slice(0, n).join("")}${ELLIPSIS}`;
    if (measure(candidate, size) <= w + EPSILON) return candidate;
  }
  return ELLIPSIS;
}

export function fitText(input: FitInput): FitResult {
  const { size, lineHeight, w, h, measure, maxLines } = input;
  const minSize = Math.min(input.minSize ?? size, size);
  const words = toWords(input.text);
  if (words.length === 0) return { size, lines: [], truncated: false };

  for (const s of candidateSizes(size, minSize)) {
    const lines = wrapWords(words, s, w, measure);
    if (
      lines &&
      lines.length <= linesAllowed(s, lineHeight, h, maxLines) &&
      lines.length * s * lineHeight <= h + EPSILON
    ) {
      return { size: s, lines, truncated: false };
    }
  }

  // Still too long at minSize: keep the lines that fit, truncate the last one.
  const allowed = linesAllowed(minSize, lineHeight, h, maxLines);
  const lines: string[] = [];
  let rest = [...words];
  while (rest.length && lines.length < allowed - 1) {
    // Fill one line greedily (a word wider than w goes alone and is truncated by characters).
    let line = "";
    let used = 0;
    for (const word of rest) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, minSize) <= w + EPSILON) {
        line = candidate;
        used++;
      } else break;
    }
    if (used === 0) {
      lines.push(truncateWithEllipsis(rest[0], minSize, w, measure));
      return { size: minSize, lines, truncated: true };
    }
    lines.push(line);
    rest = rest.slice(used);
  }
  if (rest.length) {
    const remaining = rest.join(" ");
    lines.push(
      measure(remaining, minSize) <= w + EPSILON
        ? remaining
        : truncateWithEllipsis(remaining, minSize, w, measure),
    );
  }
  return { size: minSize, lines, truncated: true };
}

export function applyTransform(text: string, transform: "none" | "uppercase" | "lowercase"): string {
  if (transform === "uppercase") return text.toLocaleUpperCase("en-US");
  if (transform === "lowercase") return text.toLocaleLowerCase("en-US");
  return text;
}

/** Removes emoji and pictographs (fonts usually lack them; Satori-style tofu boxes are worse). */
export function stripEmoji(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
