import { z } from "zod";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError, jsonOk } from "@/lib/api/respond";
import { CLIENT_FIELDS_FOR_N8N, InternalPostResponse } from "@/lib/contracts/internal";
import { env } from "@/lib/env";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const PHOTO_URL_SECONDS = 3600;

/**
 * n8n → app: the full post with its client (no secrets) and a signed photo URL valid for
 * 1 hour, for the OpenAI vision call (§11.1).
 */
export async function GET(request: Request, { params }: RouteContext<"/api/internal/post/[id]">) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "No post with that id.");

  const db = createSupabaseServiceClient();
  const { data: post } = await db.from("posts").select("*").eq("id", id.data).maybeSingle();
  if (!post) return jsonError(404, "post_not_found", "No post with that id.");
  const { data: client } = await db
    .from("clients")
    .select(CLIENT_FIELDS_FOR_N8N)
    .eq("id", post.client_id)
    .single();

  const signed = await db.storage
    .from("uploads")
    .createSignedUrl(String(post.photo_path).replace(/^uploads\//, ""), PHOTO_URL_SECONDS);
  return jsonOk(InternalPostResponse, {
    ok: true,
    post,
    client: client as Record<string, unknown> & { id: string; slug: string; name: string },
    photo_url: signed.data?.signedUrl ?? null,
    photo_url_expires_at: signed.data ? new Date(Date.now() + PHOTO_URL_SECONDS * 1000).toISOString() : null,
  });
}
