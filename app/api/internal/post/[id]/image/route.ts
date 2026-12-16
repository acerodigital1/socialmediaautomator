import { NextResponse } from "next/server";
import { z } from "zod";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError } from "@/lib/api/respond";
import { recordImage } from "@/lib/calendar/jobs";
import { ImageDoneRequest } from "@/lib/contracts/n8n-jobs";
import { env } from "@/lib/env";
import { PipelineError } from "@/lib/pipeline/render-post";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * n8n → app: the AI picture for a calendar post (D90) is uploaded, or failed. Returns the next
 * jobs (the caption job), which n8n runs like the others.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/internal/post/[id]/image">) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "No post with that id.");
  const body = ImageDoneRequest.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", 'Send {"attempt": n} or {"attempt": n, "error": "..."}.');
  try {
    return NextResponse.json({ ok: true, ...(await recordImage(id.data, body.data)) });
  } catch (err) {
    if (err instanceof PipelineError) return jsonError(err.status, err.code, err.message);
    console.error("[internal/image]", err);
    return jsonError(500, "image_failed", (err as Error).message);
  }
}
