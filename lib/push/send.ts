import "server-only";
import { sendNotification, setVapidDetails } from "web-push";
import { env } from "@/lib/env";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export type SubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_id: string | null;
  tech_id: string | null;
};

export type SendResult = { id: string; userId: string | null; ok: boolean; gone: boolean; status?: number };

let configured = false;
function configure() {
  if (configured) return;
  setVapidDetails(env.vapidSubject(), env.vapidPublicKey(), env.vapidPrivateKey());
  configured = true;
}

/**
 * Sends one payload to many subscriptions (§10). Afterwards:
 *   404/410 → the subscription is deleted (the browser dropped it),
 *   other failures → failed_count + 1, success → last_success_at = now, failed_count = 0.
 */
export async function sendToSubscriptions(
  subs: SubscriptionRow[],
  payload: Record<string, unknown>,
  opts: { urgency?: "high" | "normal"; ttlSeconds?: number } = {},
): Promise<SendResult[]> {
  if (subs.length === 0) return [];
  configure();
  const body = JSON.stringify(payload);
  const results: SendResult[] = [];

  // Small fan-out; a handful of devices per client.
  const queue = [...subs];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        const res = await sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          body,
          { TTL: opts.ttlSeconds ?? 24 * 3600, urgency: opts.urgency ?? "normal", timeout: 10_000 },
        );
        results.push({ id: s.id, userId: s.user_id, ok: true, gone: false, status: res.statusCode });
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        results.push({
          id: s.id,
          userId: s.user_id,
          ok: false,
          gone: status === 404 || status === 410,
          status,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, subs.length) }, worker));

  const db = createSupabaseServiceClient();
  const okIds = results.filter((r) => r.ok).map((r) => r.id);
  const goneIds = results.filter((r) => r.gone).map((r) => r.id);
  const failedIds = results.filter((r) => !r.ok && !r.gone).map((r) => r.id);
  await Promise.all([
    okIds.length
      ? db
          .from("push_subscriptions")
          .update({ last_success_at: new Date().toISOString(), failed_count: 0 })
          .in("id", okIds)
      : null,
    goneIds.length ? db.from("push_subscriptions").delete().in("id", goneIds) : null,
    ...failedIds.map(async (id) => {
      const { data } = await db.from("push_subscriptions").select("failed_count").eq("id", id).maybeSingle();
      await db
        .from("push_subscriptions")
        .update({ failed_count: ((data?.failed_count as number | undefined) ?? 0) + 1 })
        .eq("id", id);
    }),
  ]);
  return results;
}
