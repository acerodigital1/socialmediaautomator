import { after, NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { startCalendar, targetMonth } from "@/lib/calendar/jobs";
import { monthLabel } from "@/lib/calendar/plan";
import { CalendarGenerateRequest } from "@/lib/contracts/admin-clients";
import { sendEvent } from "@/lib/n8n/client";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/**
 * "Plan the calendar now" (D90): starts this month's or next month's content calendar for a
 * client (or restarts a failed one) and asks n8n to plan it. A calendar that is already waiting
 * for approval or approved is left alone.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/clients/[id]/calendar">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const body = CalendarGenerateRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", 'Send { month: "this" | "next" }.');

  const { data: client } = await createSupabaseServiceClient()
    .from("clients")
    .select("id, timezone")
    .eq("id", id.data)
    .maybeSingle<{ id: string; timezone: string }>();
  if (!client) return jsonError(404, "not_found", "Unknown client.");

  const month = targetMonth(client.timezone, body.data.month);
  const { calendar, job } = await startCalendar(client.id, month, { force: true });
  const label = monthLabel(month);
  if (calendar.status === "pending_approval") {
    return jsonError(409, "calendar_exists", `${label}'s calendar is already waiting for approval.`);
  }
  if (calendar.status === "approved") {
    return jsonError(409, "calendar_exists", `${label}'s calendar is already approved.`);
  }
  if (!job) {
    return jsonError(422, "no_slots", `No posting days are left in ${label}. Plan next month instead.`);
  }
  after(() => sendEvent({ event: "calendar", client_id: client.id, calendar_id: calendar.id }));
  return NextResponse.json({ ok: true, calendar_id: calendar.id, month: label });
}
