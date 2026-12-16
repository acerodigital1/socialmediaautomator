import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { getPushOwner } from "@/lib/push/owner";
import { sendToSubscriptions, type SubscriptionRow } from "@/lib/push/send";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const Body = z
  .object({
    url: z
      .string()
      .regex(/^\/[^/\\]/)
      .max(200)
      .optional(),
  })
  .strict();

/** Sends a test notification to all of the caller's own devices. */
export async function POST(request: Request) {
  const owner = await getPushOwner();
  if (!owner) return jsonError(401, "unauthorized", "Log in first.");
  const body = Body.safeParse(await request.json().catch(() => ({})));
  if (!body.success) return jsonError(400, "invalid_request", "Invalid request.");
  const who = owner.kind === "user" ? owner.userId : owner.techId;
  if (!(await rateLimit(`pushtest:${who}`, 5, 10 * 60))) {
    return jsonError(429, "rate_limited", "That's enough tests for now. Try again in 10 minutes.");
  }

  const q = createSupabaseServiceClient()
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth, user_id, tech_id");
  const { data } = await (owner.kind === "user"
    ? q.eq("user_id", owner.userId)
    : q.eq("tech_id", owner.techId));
  const subs = (data ?? []) as SubscriptionRow[];
  if (subs.length === 0)
    return jsonError(404, "no_subscriptions", "Notifications aren't turned on for any device yet.");

  const results = await sendToSubscriptions(subs, {
    title: "Notifications are on",
    body: "This is a test from ACERO Posting Tool. You'll get alerts like this one.",
    url: body.data.url ?? "/",
    tag: "test",
  });
  return NextResponse.json({
    ok: true,
    devices: subs.length,
    delivered: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  });
}
