import { randomUUID } from "node:crypto";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError, jsonOk } from "@/lib/api/respond";
import { getTechSession } from "@/lib/auth/tech-session";
import { UploadUrlRequest, UploadUrlResponse } from "@/lib/contracts/tech";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Signed upload URL for one photo (§8.1). The browser uploads straight to the private
 * `uploads` bucket, at uploads/<slug>/<yyyy-mm>/<uuid>.<ext>. The URL works once, for 2 hours.
 */
export async function POST(request: Request) {
  const session = await getTechSession();
  if (!session) return jsonError(401, "unauthorized", "Your login has expired. Log in again.");

  const body = UploadUrlRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return jsonError(
      400,
      "invalid_request",
      "Only JPEG, PNG or WebP photos up to 15 MB can be uploaded (HEIC is converted first).",
    );
  }
  if (!(await rateLimit(`upload:${session.tech.id}`, 120, 60 * 60))) {
    return jsonError(429, "rate_limited", "That's a lot of uploads in one hour. Try again later.");
  }

  const month = new Date().toISOString().slice(0, 7);
  const key = `${session.client.slug}/${month}/${randomUUID()}.${EXT[body.data.content_type]}`;
  const { data, error } = await createSupabaseServiceClient()
    .storage.from("uploads")
    .createSignedUploadUrl(key);
  if (error || !data) {
    console.error("[upload-url]", error?.message);
    return jsonError(503, "storage_unavailable", "Couldn't prepare the upload. It will retry automatically.");
  }
  return jsonOk(UploadUrlResponse, { path: `uploads/${key}`, signedUrl: data.signedUrl, token: data.token });
}
