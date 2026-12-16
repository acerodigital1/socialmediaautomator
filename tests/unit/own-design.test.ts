import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { CreatePostRequest } from "@/lib/contracts/tech";
import { fitForInstagram, mergeHashtags } from "@/lib/pipeline/own-design";

const image = (width: number, height: number, alpha = false) =>
  sharp({
    create: {
      width,
      height,
      channels: alpha ? 4 : 3,
      background: alpha ? { r: 255, g: 0, b: 0, alpha: 0 } : "#123456",
    },
  })
    .png()
    .toBuffer();

describe("fitForInstagram", () => {
  test("square and 4:5 stay as they are, 1080 wide", async () => {
    const sq = await fitForInstagram(await image(800, 800));
    expect(sq).toMatchObject({ width: 1080, height: 1080, padded: false });
    const portrait = await fitForInstagram(await image(1080, 1350));
    expect(portrait).toMatchObject({ width: 1080, height: 1350, padded: false });
  });

  test("taller than 4:5 (a phone story) gets white side bars, nothing cropped", async () => {
    const out = await fitForInstagram(await image(1080, 1920));
    expect(out.padded).toBe(true);
    expect(out.width).toBe(1080);
    expect(out.width / out.height).toBeCloseTo(0.8, 2);
    const { data, info } = await sharp(out.jpeg).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => [
      ...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3),
    ];
    expect(px(2, 600).every((v) => v > 240)).toBe(true); // white bar
    expect(px(540, 600)[2]).toBeGreaterThan(60); // the design (#123456)
  });

  test("wider than 1.91:1 gets top and bottom bars", async () => {
    const out = await fitForInstagram(await image(3000, 1000));
    expect(out.padded).toBe(true);
    expect(out.width / out.height).toBeLessThanOrEqual(1.911);
  });

  test("transparency becomes white; not an image is an error", async () => {
    const out = await fitForInstagram(await image(500, 500, true));
    const { data } = await sharp(out.jpeg).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(240);
    await expect(fitForInstagram(Buffer.from("not an image"))).rejects.toThrow();
  });
});

describe("own-design request", () => {
  test("hashtags: base tags first, the tech's extras added, deduped and cleaned", () => {
    expect(mergeHashtags(["#AnytimePlumbing", "#Plumber"], "plumber, #Plano  #water-heater")).toBe(
      "#AnytimePlumbing #Plumber #Plano #waterheater",
    );
    expect(mergeHashtags([], "")).toBe("");
  });

  test("mode own needs a caption; mode ai is the default", () => {
    const base = {
      photo_path: `uploads/atp/2026-12/${crypto.randomUUID()}.jpg`,
      service_label: "Drain Cleaning",
      city: "Plano",
    };
    expect(CreatePostRequest.parse(base).mode).toBe("ai");
    expect(CreatePostRequest.safeParse({ ...base, mode: "own" }).success).toBe(false);
    expect(CreatePostRequest.safeParse({ ...base, mode: "own", caption: "Done!" }).success).toBe(true);
  });
});
