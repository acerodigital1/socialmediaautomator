import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError, jsonOk } from "@/lib/api/respond";
import { NotifyRequest, NotifyResponse } from "@/lib/contracts/push";
import { env } from "@/lib/env";
import { POST_TYPES, buildNotification } from "@/lib/push/copy";
import { sendToSubscriptions, type SubscriptionRow } from "@/lib/push/send";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 30;

const SUB_COLUMNS = "id, endpoint, p256dh, auth, user_id, tech_id";

/**
 * n8n → app: send a push to a client's approvers and/or techs (§10, §11.1).
 * Every device of every recipient gets it. Returns the approvers who opted into email fallback
 * and had no successful delivery in this call, so n8n can email them instead.
 */
export async function POST(request: Request) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const parsed = NotifyRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError(
      400,
      "invalid_request",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
  }
  const req = parsed.data;
  if (POST_TYPES.has(req.type) && !req.post_id) {
    return jsonError(422, "post_id_required", `"${req.type}" needs a post_id.`);
  }

  const db = createSupabaseServiceClient();
  const { data: client } = await db
    .from("clients")
    .select("id, slug")
    .eq("id", req.client_id)
    .maybeSingle<{ id: string; slug: string }>();
  if (!client) return jsonError(404, "client_not_found", "Unknown client_id.");

  let post: { service_label: string; city: string } | null = null;
  if (req.post_id) {
    const { data } = await db
      .from("posts")
      .select("service_label, city")
      .eq("id", req.post_id)
      .eq("client_id", client.id)
      .maybeSingle<{ service_label: string; city: string }>();
    if (!data) return jsonError(404, "post_not_found", "Unknown post_id for this client.");
    post = data;
  }

  const wantApprovers = req.audience !== "techs";
  const wantTechs = req.audience !== "approvers";

  // Approvers = this client's approver/admin members (platform admins are not included).
  const { data: members } = wantApprovers
    ? await db
        .from("members")
        .select("user_id, display_name, email, notify_email_fallback")
        .eq("client_id", client.id)
        .in("role", ["approver", "admin"])
    : { data: [] };
  const approverIds = (members ?? []).map((m) => m.user_id as string);

  const [approverSubs, techSubs] = await Promise.all([
    approverIds.length
      ? db.from("push_subscriptions").select(SUB_COLUMNS).in("user_id", approverIds)
      : Promise.resolve({ data: [] }),
    wantTechs
      ? db
          .from("push_subscriptions")
          .select(SUB_COLUMNS)
          .eq("client_id", client.id)
          .not("tech_id", "is", null)
      : Promise.resolve({ data: [] }),
  ]);

  const common = {
    type: req.type,
    slug: client.slug,
    postId: req.post_id,
    service: post?.service_label,
    city: post?.city,
    vars: req.vars,
  };
  const urgency =
    req.type === "post_ready" || req.type === "post_v2_ready" || req.type === "publish_failed"
      ? "high"
      : "normal";
  const [approverResults, techResults] = await Promise.all([
    sendToSubscriptions(
      (approverSubs.data ?? []) as SubscriptionRow[],
      { ...buildNotification({ ...common, recipient: "approver" }) },
      { urgency },
    ),
    sendToSubscriptions(
      (techSubs.data ?? []) as SubscriptionRow[],
      { ...buildNotification({ ...common, recipient: "tech" }) },
      { urgency },
    ),
  ]);
  const all = [...approverResults, ...techResults];

  const reached = new Set(approverResults.filter((r) => r.ok && r.userId).map((r) => r.userId));
  const emailFallback = (members ?? [])
    .filter((m) => m.notify_email_fallback && m.email && !reached.has(m.user_id as string))
    .map((m) => ({
      email: m.email as string,
      name: (m.display_name as string | null) || (m.email as string).split("@")[0],
    }));

  if (req.post_id) {
    await db.from("post_events").insert({
      post_id: req.post_id,
      client_id: client.id,
      type: "notified",
      actor: "n8n",
      data: {
        notify_type: req.type,
        audience: req.audience,
        delivered: all.filter((r) => r.ok).length,
        failed: all.filter((r) => !r.ok).length,
        email_fallback: emailFallback.length,
      },
    });
  }

  return jsonOk(NotifyResponse, {
    ok: true,
    delivered: all.filter((r) => r.ok).length,
    failed: all.filter((r) => !r.ok).length,
    email_fallback: emailFallback,
  });
}
