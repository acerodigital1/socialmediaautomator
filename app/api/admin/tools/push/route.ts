import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { sendToSubscriptions, type SubscriptionRow } from "@/lib/push/send";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const Body = z.object({ user_id: z.uuid(), client_slug: z.string().optional() }).strict();

/** Admin test tool (§8.3): send a test push to every device of one person. */
export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const body = await parseBody(request, Body);
  if (!body.ok) return body.response;
  const { data } = await createSupabaseServiceClient()
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth, user_id, tech_id, platform, last_success_at")
    .eq("user_id", body.data.user_id);
  const subs = (data ?? []) as (SubscriptionRow & { platform: string | null })[];
  if (subs.length === 0) {
    return jsonError(
      404,
      "no_subscriptions",
      "This person hasn't turned on notifications on any device yet.",
    );
  }
  const results = await sendToSubscriptions(subs, {
    title: "Test from Acero Digital",
    body: "If you can see this, notifications work on this device.",
    url: body.data.client_slug ? `/c/${body.data.client_slug}` : "/",
    tag: "admin-test",
  });
  return NextResponse.json({
    ok: true,
    devices: subs.map((s) => ({ platform: s.platform, ok: results.find((r) => r.id === s.id)?.ok ?? false })),
    delivered: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  });
}
