import { NextResponse } from "next/server";
import { z } from "zod";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError } from "@/lib/api/respond";
import { recordCalendar } from "@/lib/calendar/jobs";
import { CalendarResultRequest } from "@/lib/contracts/n8n-jobs";
import { env } from "@/lib/env";
import { PipelineError } from "@/lib/pipeline/render-post";

export const runtime = "nodejs";
export const maxDuration = 60;

/** n8n → app: the AI's monthly content plan (D90). Checks it, saves it, tells the approvers. */
export async function POST(request: Request, { params }: RouteContext<"/api/internal/calendar/[id]">) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "calendar_not_found", "No calendar with that id.");
  const body = CalendarResultRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", 'Send {"result": ...} or {"error": "..."}.');
  try {
    return NextResponse.json({ ok: true, ...(await recordCalendar(id.data, body.data)) });
  } catch (err) {
    if (err instanceof PipelineError) return jsonError(err.status, err.code, err.message);
    console.error("[internal/calendar]", err);
    return jsonError(500, "calendar_failed", (err as Error).message);
  }
}
