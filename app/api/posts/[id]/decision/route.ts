import { after, NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { requireUserApi } from "@/lib/auth/user-api";
import { DecisionRequest, DecisionResponse } from "@/lib/contracts/approver";
import { sendEvent } from "@/lib/n8n/client";
import { notifyClient } from "@/lib/push/notify";

export const runtime = "nodejs";

/**
 * Approve or reject a pending post (§11.3). Calls decide_post as the logged-in user, so the
 * database checks membership and idempotency. If the action isn't "ignore", n8n gets a
 * decision event. Returns { action } (plus who/when for "ignore").
 */
export async function POST(request: Request, { params }: RouteContext<"/api/posts/[id]/decision">) {
  const auth = await requireUserApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "That post doesn't exist.");

  const body = DecisionRequest.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", "Send { decision: 'APPROVE' | 'REJECT' | 'FIX', note? }.");
  if (!(await rateLimit(`decision:${auth.user.id}`, 60, 60))) {
    return jsonError(429, "rate_limited", "Too many decisions in a minute. Wait a moment.");
  }

  const { decision, note, caption } = body.data;
  const { data, error } = await auth.supabase.rpc("decide_post", {
    p_post: id.data,
    p_user: null,
    p_decision: decision,
    p_note: note ?? null,
    p_caption: decision === "APPROVE" ? (caption ?? null) : null,
  });
  if (error) {
    const code = error.message.split(":")[0];
    if (code === "forbidden")
      return jsonError(403, "forbidden", "You can't approve posts for this business.");
    if (code === "post_not_found") return jsonError(404, "post_not_found", "That post doesn't exist.");
    if (code === "invalid_decision" || code === "invalid_input") {
      return jsonError(422, code, error.message.slice(code.length + 1).trim());
    }
    console.error("[decision]", error.message);
    return jsonError(500, "decision_failed", "Couldn't save your decision. Try again.");
  }

  const result = DecisionResponse.parse(data);
  if (result.action === "fix") {
    // Straight to the technician's phone; n8n isn't involved until the fix comes back.
    const { data: post } = await auth.supabase
      .from("posts")
      .select("client_id")
      .eq("id", id.data)
      .maybeSingle<{ client_id: string }>();
    if (post) {
      after(() =>
        notifyClient(
          {
            client_id: post.client_id,
            audience: "techs",
            type: "fix_requested",
            post_id: id.data,
            tech_id: result.tech_id ?? undefined,
            vars: { note: note ?? undefined },
          },
          `user:${auth.user.id}`,
        ).catch((e) => console.error("[decision] fix notify", (e as Error).message)),
      );
    }
    return NextResponse.json(result);
  }
  if (result.action !== "ignore") {
    const { data: post } = await auth.supabase
      .from("posts")
      .select("client_id")
      .eq("id", id.data)
      .maybeSingle<{ client_id: string }>();
    if (post) {
      const action = result.action;
      after(() =>
        sendEvent({
          event: "decision",
          client_id: post.client_id,
          post_id: id.data,
          action,
          note: note ?? null,
        }),
      );
    }
  }
  return NextResponse.json(result);
}
