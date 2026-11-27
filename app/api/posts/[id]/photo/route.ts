import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { requireUserApi } from "@/lib/auth/user-api";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** Signed URL (1 hour) for a post's original photo, if the client allows it (§8.2 show_raw_photo). */
export async function GET(_request: Request, { params }: RouteContext<"/api/posts/[id]/photo">) {
  const auth = await requireUserApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "That post doesn't exist.");

  // RLS: only returns the post if the user can see this client.
  const { data: post } = await auth.supabase
    .from("posts")
    .select("photo_path, client:clients(show_raw_photo)")
    .eq("id", id.data)
    .maybeSingle<{ photo_path: string; client: { show_raw_photo: boolean } | null }>();
  if (!post) return jsonError(404, "post_not_found", "That post doesn't exist.");
  if (!post.client?.show_raw_photo) return jsonError(403, "forbidden", "Original photos are turned off.");

  const { data, error } = await createSupabaseServiceClient()
    .storage.from("uploads")
    .createSignedUrl(post.photo_path.replace(/^uploads\//, ""), 3600);
  if (error || !data) return jsonError(404, "photo_missing", "The original photo is no longer available.");
  return NextResponse.json(
    { ok: true, url: data.signedUrl },
    { headers: { "Cache-Control": "private, max-age=300" } },
  );
}
