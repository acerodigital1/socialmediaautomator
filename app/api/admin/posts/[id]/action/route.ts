import { after, NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { PostAction } from "@/lib/contracts/admin-clients";
import { sendEvent } from "@/lib/n8n/client";
import { storeOwnDesign } from "@/lib/pipeline/own-design";
import { PipelineError, renderPost } from "@/lib/pipeline/render-post";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Admin post actions (§8.3), each through its RPC (actor user:<admin>) plus the n8n event:
 *   retry       → retry_post   → event "retry"   (republish, or redesign with the same attempt)
 *   requeue     → requeue_post → event "post_queued"
 *   force_scrap → force_scrap  → event "decision" scrap (so the next queued photo is claimed)
 *   rerender    → render again with the current template (status unchanged)
 */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/posts/[id]/action">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "Unknown post.");
  const body = await parseBody(request, PostAction);
  if (!body.ok) return body.response;

  const db = createSupabaseServiceClient();
  const { data: post } = await db
    .from("posts")
    .select("id, client_id, source, design_url")
    .eq("id", id.data)
    .maybeSingle<{ id: string; client_id: string; source: "ai" | "own"; design_url: string | null }>();
  if (!post) return jsonError(404, "post_not_found", "Unknown post.");
  const actor = `user:${auth.user.id}`;
  const fail = (message: string) => {
    const code = message.split(":")[0];
    return jsonError(code === "invalid_state" ? 409 : 500, code || "action_failed", message);
  };

  // The technician's own design (D88) has no AI step to redo: only a failed publish can be retried.
  const ownNoAi =
    post.source === "own" &&
    (body.data.action === "requeue" || (body.data.action === "retry" && !post.design_url));
  if (ownNoAi)
    return jsonError(
      409,
      "own_design",
      "This is the technician's own design, so there's no AI step to redo. Ask them to send it again.",
    );

  switch (body.data.action) {
    case "retry": {
      const { data, error } = await db.rpc("retry_post", { p_post: post.id, p_actor: actor });
      if (error) return fail(error.message);
      after(() => sendEvent({ event: "retry", client_id: post.client_id, post_id: post.id }));
      return NextResponse.json({ ok: true, result: data });
    }
    case "requeue": {
      const { error } = await db.rpc("requeue_post", { p_post: post.id, p_actor: actor });
      if (error) return fail(error.message);
      after(() => sendEvent({ event: "post_queued", client_id: post.client_id, post_id: post.id }));
      return NextResponse.json({ ok: true });
    }
    case "force_scrap": {
      const reason = body.data.reason ?? "Scrapped by an admin";
      const { error } = await db.rpc("force_scrap", { p_post: post.id, p_reason: reason, p_actor: actor });
      if (error) return fail(error.message);
      after(() =>
        sendEvent({
          event: "decision",
          client_id: post.client_id,
          post_id: post.id,
          action: "scrap",
          note: reason,
        }),
      );
      return NextResponse.json({ ok: true });
    }
    case "rerender": {
      try {
        const result =
          post.source === "own" ? await storeOwnDesign(post.id, actor) : await renderPost(post.id, { actor });
        return NextResponse.json({ ok: true, result });
      } catch (err) {
        if (err instanceof PipelineError) return jsonError(err.status, err.code, err.message);
        throw err;
      }
    }
  }
}
