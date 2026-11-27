/** Splits a template colour into an SVG colour and opacity (resvg-safe; no rgba() in attributes). */
export function parseColor(input: string): { color: string; opacity: number } {
  const v = input.trim();
  if (v.startsWith("#")) {
    let hex = v.slice(1);
    if (hex.length === 3)
      hex = hex
        .split("")
        .map((c) => c + c)
        .join("");
    const opacity = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return { color: `#${hex.slice(0, 6).toUpperCase()}`, opacity: round(opacity) };
  }
  const m = v.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (!m) throw new Error(`Unsupported colour: ${input}`);
  const [r, g, b] = [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)));
  const hex = [r, g, b]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return { color: `#${hex}`, opacity: round(m[4] === undefined ? 1 : Math.min(1, Number(m[4]))) };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
