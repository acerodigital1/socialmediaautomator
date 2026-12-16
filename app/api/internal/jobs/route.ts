import { NextResponse } from "next/server";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError } from "@/lib/api/respond";
import { JobsRequest } from "@/lib/contracts/n8n-jobs";
import { env } from "@/lib/env";
import { daily, jobsForEvent, sweep } from "@/lib/n8n/jobs";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * n8n → app: turns an app event, the sweeper tick or the daily tick into jobs for n8n
 * (generate = AI copy, publish = Facebook/Instagram). All database work happens here.
 */
export async function POST(request: Request) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const body = JobsRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return jsonError(400, "invalid_request", 'Send {"event": {...}}, {"sweep": true} or {"daily": true}.');
  }
  try {
    if ("event" in body.data)
      return NextResponse.json({ ok: true, jobs: await jobsForEvent(body.data.event) });
    if ("sweep" in body.data) return NextResponse.json({ ok: true, ...(await sweep()) });
    const { jobs, ...summary } = await daily();
    return NextResponse.json({ ok: true, jobs, summary });
  } catch (err) {
    console.error("[internal/jobs]", err);
    return jsonError(500, "jobs_failed", (err as Error).message);
  }
}
