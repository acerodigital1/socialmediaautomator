import { describe, expect, test } from "vitest";
import {
  PHOTO_PLACEHOLDER,
  assertSafeSvg,
  listSvgImages,
  prepareCanvaSvg,
  splitSvgRoot,
} from "@/lib/render/canva";

const png = (n: number) => `data:image/png;base64,${"A".repeat(n)}`;
const doc = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="1350" viewBox="0 0 810 1012.5">${body}</svg>`;

const sample = doc(
  `<image x="0" y="0" width="100" xlink:href="${png(40)}" height="50"/>` +
    `<g><image x="0" y="0" width="1122" xlink:href="${png(4000)}" height="807"/></g>` +
    `<image width="10" height="10" xlink:href="${png(400)}"/>`,
);

describe("Canva SVG preparation", () => {
  test("lists embedded images with their sizes", () => {
    expect(listSvgImages(sample).map((i) => [i.index, i.width, i.height, i.mime])).toEqual([
      [0, 100, 50, "image/png"],
      [1, 1122, 807, "image/png"],
      [2, 10, 10, "image/png"],
    ]);
  });

  test("picks the largest embedded image as the photo slot by default", () => {
    const p = prepareCanvaSvg(sample);
    expect(p.photoIndex).toBe(1);
    expect(p.photo).toEqual({ width: 1122, height: 807 });
    expect(p.svg).toContain(`xlink:href="${PHOTO_PLACEHOLDER}"`);
    expect(p.svg.split(PHOTO_PLACEHOLDER)).toHaveLength(2);
    expect(p.svg).toContain(png(40)); // other images untouched
  });

  test("an explicit index wins", () => {
    expect(prepareCanvaSvg(sample, 0).photo).toEqual({ width: 100, height: 50 });
    expect(() => prepareCanvaSvg(sample, 9)).toThrow(/no image #9/);
  });

  test("rejects scripts, event handlers, external references and image-less SVGs", () => {
    expect(() => assertSafeSvg(doc("<script>alert(1)</script>"))).toThrow(/scripts/);
    expect(() => assertSafeSvg(doc('<rect onload="x()"/>'))).toThrow(/scripts/);
    expect(() => assertSafeSvg(doc('<image xlink:href="https://evil.test/a.png"/>'))).toThrow(/external/);
    expect(() => assertSafeSvg("<html></html>")).toThrow(/not an SVG/);
    expect(() => prepareCanvaSvg(doc("<rect/>"))).toThrow(/no embedded images/);
    expect(() => assertSafeSvg(doc('<use xlink:href="#a"/>'))).not.toThrow();
  });

  test("splits the root for nesting", () => {
    const r = splitSvgRoot(sample);
    expect(r.viewBox).toBe("0 0 810 1012.5");
    expect(r.preserveAspectRatio).toBe("xMidYMid meet");
    expect(r.inner.startsWith("<image")).toBe(true);
  });
});
