import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { cachedAssetSource, supabaseAssetSource, type AssetSource } from "./assets";

let assets: AssetSource | undefined;

/** Brand-bucket assets, cached in memory for the life of the server instance. */
export function brandAssets(): AssetSource {
  assets ??= cachedAssetSource(supabaseAssetSource(createSupabaseServiceClient()));
  return assets;
}

export const SAMPLE_PHOTOS = {
  landscape: "assets/samples/atp-layout-a-photo.jpg",
  portrait: "assets/samples/atp-layout-b-photo.jpg",
} as const;
export type SamplePhoto = keyof typeof SAMPLE_PHOTOS;

const photoCache = new Map<SamplePhoto, Buffer>();

/** Sample photos for the template editor (bundled with the deployment; see next.config.ts). */
export async function samplePhoto(name: SamplePhoto): Promise<Buffer> {
  let buf = photoCache.get(name);
  if (!buf) {
    buf = await readFile(join(/*turbopackIgnore: true*/ process.cwd(), SAMPLE_PHOTOS[name]));
    photoCache.set(name, buf);
  }
  return buf;
}
