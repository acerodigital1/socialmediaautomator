import { after, NextResponse } from "next/server";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { canAccessClient, requireUserApi } from "@/lib/auth/user-api";
import { RefreshRequest } from "@/lib/contracts/approver";
import { sendEvent } from "@/lib/n8n/client";

export const runtime = "nodejs";

const WINDOW_SECONDS = 10 * 60;

/** Asks n8n to re-check the platforms' last-post dates (§8.2). Once per 10 minutes per client. */
export async function POST(request: Request) {
  const auth = await requireUserApi();
  if (!auth.ok) return auth.response;
  const body = RefreshRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", "Send { client_id }.");
  if (!(await canAccessClient(auth.supabase, body.data.client_id))) {
    return jsonError(403, "forbidden", "You can't refresh this business.");
  }
  if (!(await rateLimit(`refresh:${body.data.client_id}`, 1, WINDOW_SECONDS))) {
    return jsonError(
      429,
      "rate_limited",
      "Already refreshed in the last 10 minutes. The tiles will update shortly.",
    );
  }
  after(() => sendEvent({ event: "sync_platforms", client_id: body.data.client_id }));
  return NextResponse.json({
    ok: true,
    next_allowed_at: new Date(Date.now() + WINDOW_SECONDS * 1000).toISOString(),
  });
}
