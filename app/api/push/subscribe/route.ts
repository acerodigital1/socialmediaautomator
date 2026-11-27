import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/respond";
import { canAccessClient } from "@/lib/auth/user-api";
import { SubscribeRequest, UnsubscribeRequest } from "@/lib/contracts/push";
import { getPushOwner } from "@/lib/push/owner";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/**
 * Saves this device's push subscription (§10). One person can have several (phone + laptop);
 * the endpoint is unique, so re-subscribing the same device just updates its row.
 */
export async function POST(request: Request) {
  const body = SubscribeRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", "Send { subscription, client_slug? }.");
  const { subscription, client_slug, platform, old_endpoint } = body.data;
  const db = createSupabaseServiceClient();
  const userAgent = request.headers.get("user-agent")?.slice(0, 300) ?? null;
  const keys = {
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  };

  const owner = await getPushOwner();
  if (!owner) return jsonError(401, "unauthorized", "Log in first.");

  // The browser rotated the subscription: move the caller's own old row to the new endpoint.
  if (old_endpoint) {
    const q = db
      .from("push_subscriptions")
      .update({ ...keys, failed_count: 0, user_agent: userAgent })
      .eq("endpoint", old_endpoint);
    const { data, error } = await (
      owner.kind === "user" ? q.eq("user_id", owner.userId) : q.eq("tech_id", owner.techId)
    ).select("id");
    if (!error && data && data.length > 0) return NextResponse.json({ ok: true });
  }

  let row: Record<string, unknown>;
  if (owner.kind === "user") {
    if (!client_slug) return jsonError(400, "invalid_request", "client_slug is required.");
    const { data: client } = await db
      .from("clients")
      .select("id")
      .eq("slug", client_slug)
      .maybeSingle<{ id: string }>();
    if (!client || !(await canAccessClient(owner.supabase, client.id))) {
      return jsonError(403, "forbidden", "You can't get notifications for this business.");
    }
    row = { client_id: client.id, user_id: owner.userId, tech_id: null };
  } else {
    row = { client_id: owner.clientId, user_id: null, tech_id: owner.techId };
  }

  const { error } = await db
    .from("push_subscriptions")
    .upsert(
      { ...row, ...keys, platform: platform ?? null, user_agent: userAgent, failed_count: 0 },
      { onConflict: "endpoint" },
    );
  if (error) {
    console.error("[push/subscribe]", error.message);
    return jsonError(500, "save_failed", "Couldn't turn on notifications. Try again.");
  }
  return NextResponse.json({ ok: true });
}

/** Removes this device's subscription (only the caller's own). */
export async function DELETE(request: Request) {
  const body = UnsubscribeRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", "Send { endpoint }.");
  const owner = await getPushOwner();
  if (!owner) return jsonError(401, "unauthorized", "Log in first.");
  const q = createSupabaseServiceClient()
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", body.data.endpoint);
  const { error } = await (owner.kind === "user"
    ? q.eq("user_id", owner.userId)
    : q.eq("tech_id", owner.techId));
  if (error) return jsonError(500, "delete_failed", "Couldn't turn off notifications. Try again.");
  return NextResponse.json({ ok: true });
}
