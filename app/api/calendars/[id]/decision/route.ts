import { after, NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { requireUserApi } from "@/lib/auth/user-api";
import { CalendarDecisionRequest } from "@/lib/contracts/approver";
import { sendEvent } from "@/lib/n8n/client";

export const runtime = "nodejs";

/**
 * Approve the month's content calendar (with the approver's edits and removals), or ask the AI
 * for a new plan with a note (D90). Runs decide_calendar as the logged-in user, so the database
 * checks membership.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/calendars/[id]/decision">) {
  const auth = await requireUserApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "calendar_not_found", "That calendar doesn't exist.");
  const body = CalendarDecisionRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return jsonError(
      400,
      "invalid_request",
      body.error.issues[0]?.message ?? "Check the calendar and try again.",
    );
  }
  if (!(await rateLimit(`calendar:${auth.user.id}`, 20, 60))) {
    return jsonError(429, "rate_limited", "Too many changes in a minute. Wait a moment.");
  }

  const { action, note, items } = body.data;
  const { data, error } = await auth.supabase.rpc("decide_calendar", {
    p_calendar: id.data,
    p_user: null,
    p_action: action,
    p_note: note ?? null,
    p_items: items ?? [],
  });
  if (error) {
    const code = error.message.split(":")[0];
    if (code === "forbidden")
      return jsonError(403, "forbidden", "You can't approve this business's calendar.");
    if (code === "calendar_not_found")
      return jsonError(404, "calendar_not_found", "That calendar doesn't exist.");
    if (code === "invalid_decision" || code === "invalid_input") {
      return jsonError(422, code, error.message.slice(code.length + 1).trim());
    }
    console.error("[calendar decision]", error.message);
    return jsonError(500, "decision_failed", "Couldn't save your decision. Try again.");
  }

  const result = data as { action: "approved" | "redo" | "ignore"; client_id?: string; status?: string };
  if (result.action === "redo" && result.client_id) {
    const clientId = result.client_id;
    after(() => sendEvent({ event: "calendar", client_id: clientId, calendar_id: id.data }));
  }
  return NextResponse.json({ ok: true, ...result });
}
