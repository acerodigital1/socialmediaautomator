/**
 * Canva SVG handling. A Canva "Download → SVG" export contains the whole design: text as
 * vector outlines and every picture as an embedded <image> (data URI). We keep the file as-is
 * and mark ONE embedded image as the photo slot; the renderer swaps the job photo in.
 */

export const PHOTO_PLACEHOLDER = "__SA_PHOTO__";

export type SvgImageInfo = {
  index: number;
  width: number;
  height: number;
  mime: string;
  bytes: number;
};

export type PreparedCanvaSvg = {
  svg: string;
  photoIndex: number;
  photo: { width: number; height: number };
  images: SvgImageInfo[];
};

const IMAGE_TAG = /<image\b[^>]*>/g;

function attr(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
}

/** Rejects anything that isn't a plain static SVG (no scripts, no external references). */
export function assertSafeSvg(svg: string): void {
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(svg)) throw new Error("invalid_svg: not an SVG document");
  if (/<script\b|<foreignObject\b|\son[a-z]+\s*=/i.test(svg)) {
    throw new Error("invalid_svg: scripts and event handlers aren't allowed");
  }
  if (/(?:xlink:)?href="(?!data:|#)[^"]+"/i.test(svg.replaceAll(`"${PHOTO_PLACEHOLDER}"`, '"#"'))) {
    throw new Error(
      "invalid_svg: external references aren't allowed; export from Canva with images embedded",
    );
  }
}

export function listSvgImages(svg: string): SvgImageInfo[] {
  const out: SvgImageInfo[] = [];
  let m: RegExpExecArray | null;
  let index = 0;
  IMAGE_TAG.lastIndex = 0;
  while ((m = IMAGE_TAG.exec(svg))) {
    const tag = m[0];
    const href = attr(tag, "xlink:href") ?? attr(tag, "href") ?? "";
    const mime = href.match(/^data:([^;,]+)/)?.[1] ?? (href === PHOTO_PLACEHOLDER ? "photo-slot" : "unknown");
    const b64 = href.split(",")[1] ?? "";
    out.push({
      index: index++,
      width: Number(attr(tag, "width") ?? 0),
      height: Number(attr(tag, "height") ?? 0),
      mime,
      bytes: Math.floor((b64.length * 3) / 4),
    });
  }
  return out;
}

/**
 * Marks the photo slot. With no index given, picks the largest embedded raster: in Canva
 * exports that's the photo (backgrounds and badges are smaller or vector).
 */
export function prepareCanvaSvg(svg: string, photoIndex?: number): PreparedCanvaSvg {
  assertSafeSvg(svg);
  const images = listSvgImages(svg);
  if (images.length === 0) throw new Error("invalid_svg: no embedded images found to use as the photo slot");
  const chosen =
    photoIndex ?? images.reduce((best, img) => (img.bytes > best.bytes ? img : best), images[0]).index;
  const target = images[chosen];
  if (!target) throw new Error(`invalid_svg: there is no image #${photoIndex}`);
  if (!target.width || !target.height) throw new Error("invalid_svg: the photo image has no width/height");

  let index = 0;
  IMAGE_TAG.lastIndex = 0;
  const out = svg.replace(IMAGE_TAG, (tag) => {
    if (index++ !== chosen) return tag;
    return tag.replace(/(\s(?:xlink:)?href=")[^"]*(")/, `$1${PHOTO_PLACEHOLDER}$2`);
  });
  return { svg: out, photoIndex: chosen, photo: { width: target.width, height: target.height }, images };
}

/** The inner markup and viewBox of a root <svg>, for nesting inside the render document. */
export function splitSvgRoot(svg: string): { viewBox: string; preserveAspectRatio: string; inner: string } {
  const open = svg.match(/<svg\b[^>]*>/);
  if (!open) throw new Error("invalid_svg: missing <svg> root");
  const start = (open.index ?? 0) + open[0].length;
  const end = svg.lastIndexOf("</svg>");
  if (end < start) throw new Error("invalid_svg: missing </svg>");
  const width = attr(open[0], "width");
  const height = attr(open[0], "height");
  const viewBox = attr(open[0], "viewBox") ?? (width && height ? `0 0 ${width} ${height}` : undefined);
  if (!viewBox) throw new Error("invalid_svg: root needs a viewBox or width/height");
  return {
    viewBox,
    preserveAspectRatio: attr(open[0], "preserveAspectRatio") ?? "xMidYMid meet",
    inner: svg.slice(start, end),
  };
}
