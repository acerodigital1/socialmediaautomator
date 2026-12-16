import "server-only";
import sharp from "sharp";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { PipelineError } from "./render-post";

/** Instagram feed images must be between 4:5 (portrait) and 1.91:1 (landscape). */
export const IG_MIN_RATIO = 4 / 5;
export const IG_MAX_RATIO = 1.91;
export const OWN_DESIGN_WIDTH = 1080;

/**
 * Prepares a technician's finished design for Facebook and Instagram (D88): EXIF rotation,
 * transparency flattened to white, white bars added if it's taller than 4:5 or wider than 1.91:1
 * (nothing is cropped, so text at the edges stays), then 1080px wide JPEG.
 */
export async function fitForInstagram(
  input: Buffer,
): Promise<{ jpeg: Buffer; width: number; height: number; padded: boolean }> {
  const rotated = await sharp(input, { failOn: "error" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = rotated.info;
  const ratio = w / h;
  let extend = { top: 0, bottom: 0, left: 0, right: 0 };
  if (ratio < IG_MIN_RATIO) {
    const extra = Math.ceil(h * IG_MIN_RATIO) - w;
    extend = { ...extend, left: Math.floor(extra / 2), right: Math.ceil(extra / 2) };
  } else if (ratio > IG_MAX_RATIO) {
    const extra = Math.ceil(w / IG_MAX_RATIO) - h;
    extend = { ...extend, top: Math.floor(extra / 2), bottom: Math.ceil(extra / 2) };
  }
  const padded = extend.left + extend.right + extend.top + extend.bottom > 0;
  const base = padded
    ? await sharp(rotated.data)
        .extend({ ...extend, background: "#ffffff" })
        .toBuffer()
    : rotated.data;
  const out = await sharp(base)
    .resize({ width: OWN_DESIGN_WIDTH })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { jpeg: out.data, width: out.info.width, height: out.info.height, padded };
}

/**
 * Stores the technician's own design as the post's design (like renderPost does for templates):
 * downloads the upload, fits it for Instagram, uploads designs/<slug>/<post_id>-own[-f<n>].jpg
 * and calls mark_rendered. The status is not changed (the caller calls mark_pending).
 */
export async function storeOwnDesign(postId: string, actor: string): Promise<{ design_url: string }> {
  const db = createSupabaseServiceClient();
  const { data: post } = await db
    .from("posts")
    .select("id, client_id, status, source, photo_path, history")
    .eq("id", postId)
    .maybeSingle<{
      id: string;
      client_id: string;
      status: string;
      source: string;
      photo_path: string;
      history: { kind?: string }[] | null;
    }>();
  if (!post) throw new PipelineError(404, "post_not_found", "No post with that id.");
  if (post.source !== "own") throw new PipelineError(409, "not_own_design", "This post uses a template.");
  const { data: client } = await db
    .from("clients")
    .select("slug")
    .eq("id", post.client_id)
    .single<{ slug: string }>();

  const download = await db.storage.from("uploads").download(post.photo_path.replace(/^uploads\//, ""));
  if (download.error || !download.data)
    throw new PipelineError(422, "photo_missing", "The uploaded design is missing from storage.");

  let fitted;
  try {
    fitted = await fitForInstagram(Buffer.from(await download.data.arrayBuffer()));
  } catch {
    throw new PipelineError(422, "bad_image", "The design file couldn't be read as an image.");
  }

  const fixes = (post.history ?? []).filter((h) => h.kind === "fix_submitted").length;
  const designPath = `${client!.slug}/${post.id}-own${fixes ? `-f${fixes}` : ""}.jpg`;
  const up = await db.storage
    .from("designs")
    .upload(designPath, fitted.jpeg, { contentType: "image/jpeg", upsert: true, cacheControl: "3600" });
  if (up.error)
    throw new PipelineError(503, "storage_unavailable", `Couldn't store the design: ${up.error.message}`);
  const designUrl = db.storage.from("designs").getPublicUrl(designPath).data.publicUrl;

  const { error } = await db.rpc("mark_rendered", {
    p_post: post.id,
    p_design_path: designPath,
    p_design_url: designUrl,
    p_actor: actor,
  });
  if (error) throw new PipelineError(409, error.message.split(":")[0] || "render_failed", error.message);
  return { design_url: designUrl };
}

/** Merges the client's always-used hashtags with the technician's own (deduped, case-insensitive). */
export function mergeHashtags(base: string[], extra: string): string {
  const tag = (s: string) => {
    const t = s
      .trim()
      .replace(/^#+/, "")
      .replace(/[^\p{L}\p{N}_]/gu, "");
    return t ? `#${t}` : "";
  };
  const seen = new Set<string>();
  return [...base.map(tag), ...extra.split(/[\s,]+/).map(tag)]
    .filter((h) => {
      const k = h.toLowerCase();
      if (!h || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 30)
    .join(" ");
}
