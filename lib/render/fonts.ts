import opentype from "opentype.js";

/**
 * A parsed font used for BOTH measuring and drawing text, so the wrapping the text-fit engine
 * measured is exactly what gets drawn (§9.2 rule 6). Glyphs are drawn as SVG paths, so the
 * rasteriser never has to load or substitute a font.
 */
export class LoadedFont {
  readonly unitsPerEm: number;
  readonly ascender: number;
  readonly descender: number;

  constructor(private readonly font: opentype.Font) {
    this.unitsPerEm = font.unitsPerEm;
    this.ascender = font.ascender;
    this.descender = font.descender;
  }

  static fromBuffer(buffer: Buffer): LoadedFont {
    const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
    return new LoadedFont(opentype.parse(ab));
  }

  private layout(text: string, size: number, letterSpacing: number): { glyph: opentype.Glyph; x: number }[] {
    const scale = size / this.unitsPerEm;
    const glyphs = this.font.stringToGlyphs(text);
    const out: { glyph: opentype.Glyph; x: number }[] = [];
    let x = 0;
    glyphs.forEach((glyph, i) => {
      out.push({ glyph, x });
      x += (glyph.advanceWidth ?? 0) * scale;
      const next = glyphs[i + 1];
      if (next) x += this.font.getKerningValue(glyph, next) * scale + letterSpacing;
    });
    return out;
  }

  /** Advance width in px (letter spacing between glyphs, not after the last one). */
  measure(text: string, size: number, letterSpacing = 0): number {
    if (!text) return 0;
    const scale = size / this.unitsPerEm;
    const laid = this.layout(text, size, letterSpacing);
    const last = laid[laid.length - 1];
    return round2(last.x + (last.glyph.advanceWidth ?? 0) * scale);
  }

  /** SVG path data for `text` with its baseline starting at (x, y). Fixed 2-decimal precision. */
  pathData(text: string, x: number, y: number, size: number, letterSpacing = 0): string {
    const scale = size / this.unitsPerEm;
    const f = (v: number) => (Math.round(v * 100) / 100).toString();
    let d = "";
    for (const { glyph, x: gx } of this.layout(text, size, letterSpacing)) {
      // Glyph outlines are in font units with y pointing up; SVG y points down.
      const X = (v: number) => f(x + gx + v * scale);
      const Y = (v: number) => f(y - v * scale);
      for (const c of glyph.path.commands) {
        if (c.type === "M" || c.type === "L") d += `${c.type}${X(c.x)} ${Y(c.y)}`;
        else if (c.type === "Q") d += `Q${X(c.x1)} ${Y(c.y1)} ${X(c.x)} ${Y(c.y)}`;
        else if (c.type === "C") d += `C${X(c.x1)} ${Y(c.y1)} ${X(c.x2)} ${Y(c.y2)} ${X(c.x)} ${Y(c.y)}`;
        else if (c.type === "Z") d += "Z";
      }
    }
    return d;
  }

  /** Baseline offset from the top of a line box, centring the font's ascent+descent (CSS half-leading). */
  baselineInLineBox(size: number, lineHeight: number): number {
    const scale = size / this.unitsPerEm;
    const contentHeight = (this.ascender - this.descender) * scale;
    return (size * lineHeight - contentHeight) / 2 + this.ascender * scale;
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
