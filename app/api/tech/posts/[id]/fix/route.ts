import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { getTechSession } from "@/lib/auth/tech-session";
import { FixRequest } from "@/lib/contracts/tech";
import { storeOwnDesign } from "@/lib/pipeline/own-design";
import { PipelineError, renderPost } from "@/lib/pipeline/render-post";
import { notifyClient } from "@/lib/push/notify";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The technician edits a post the approver sent back: a new photo (same layout) and/or the
 * caption, plus an optional note (submit_fix). The copy is kept, so there's no new AI round:
 *  - caption/note only → back to the approver right away
 *  - new photo → the design is re-rendered here (same layout), then back to the approver
 * Approvers get "Fixed post ready".
 */
export async function POST(request: Request, { params }: RouteContext<"/api/tech/posts/[id]/fix">) {
  const session = await getTechSession();
  if (!session) return jsonError(401, "unauthorized", "Your login has expired. Log in again.");
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "That post doesn't exist.");

  const body = FixRequest.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", body.error.issues[0]?.message ?? "Invalid request.");
  if (!(await rateLimit(`fix:${session.tech.id}`, 60, 60 * 60))) {
    return jsonError(429, "rate_limited", "Too many fixes in an hour. Try again later.");
  }
  const { photo_path, caption, note } = body.data;

  const db = createSupabaseServiceClient();
  if (photo_path) {
    if (!photo_path.startsWith(`uploads/${session.client.slug}/`))
      return jsonError(403, "forbidden", "That photo isn't yours.");
    const key = photo_path.slice("uploads/".length);
    const dir = key.slice(0, key.lastIndexOf("/"));
    const file = key.slice(key.lastIndexOf("/") + 1);
    const listing = await db.storage.from("uploads").list(dir, { search: file, limit: 1 });
    if (listing.error) return jsonError(503, "storage_unavailable", "Couldn't check the photo. Try again.");
    if (!listing.data?.some((o) => o.name === file))
      return jsonError(422, "photo_missing", "The new photo didn't finish uploading. Try again.");
  }

  const actor = `tech:${session.tech.id}`;
  const { data, error } = await db
    .rpc("submit_fix", {
      p_post: id.data,
      p_tech: session.tech.id,
      p_photo_path: photo_path ?? null,
      p_caption: caption ?? null,
      p_note: note ?? null,
    })
    .single<{ id: string; client_id: string; status: string; source: "ai" | "own" }>();
  if (error || !data) {
    const code = error?.message.split(":")[0];
    if (code === "forbidden") return jsonError(403, "forbidden", "That post isn't yours.");
    if (code === "post_not_found") return jsonError(404, "post_not_found", "That post doesn't exist.");
    if (code === "invalid_state")
      return jsonError(409, "invalid_state", "This post doesn't need a fix any more. Refresh the list.");
    if (code === "invalid_input") return jsonError(422, "invalid_input", error!.message.slice(14).trim());
    console.error("[tech/fix]", error?.message);
    return jsonError(500, "fix_failed", "Couldn't send the fix. Try again.");
  }

  if (data.status === "generating") {
    // New photo: same layout, same copy, new design. An own design (D88) is used as it is.
    try {
      if (data.source === "own") await storeOwnDesign(data.id, actor);
      else await renderPost(data.id, { actor });
      const pending = await db.rpc("mark_pending", { p_post: data.id, p_actor: actor });
      if (pending.error) throw new Error(pending.error.message);
    } catch (err) {
      const message = err instanceof PipelineError ? `${err.code}: ${err.message}` : (err as Error).message;
      console.error("[tech/fix] render", data.id, message);
      await db.rpc("mark_failed", {
        p_post: data.id,
        p_error: `The design couldn't be made with the new photo: ${message}`.slice(0, 500),
        p_actor: actor,
      });
      return jsonError(
        502,
        "render_failed",
        "Your fix was saved, but the design couldn't be made with the new photo. The office has been told.",
      );
    }
  }

  await notifyClient(
    { client_id: data.client_id, audience: "approvers", type: "post_fixed", post_id: data.id },
    actor,
  ).catch((e) => console.error("[tech/fix] notify", (e as Error).message));
  return NextResponse.json({ ok: true, status: "pending_approval" });
}
