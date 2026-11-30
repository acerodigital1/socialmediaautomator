import { NextResponse } from "next/server";
import { z } from "zod";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError } from "@/lib/api/respond";
import { env } from "@/lib/env";
import { performPublish } from "@/lib/n8n/jobs";
import { PipelineError } from "@/lib/pipeline/render-post";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * n8n → app: publish an approved post now. Takes the publish lock (a second call is a no-op),
 * posts to Facebook/Instagram, records the result, notifies, and returns the next jobs.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/internal/post/[id]/publish">) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "No post with that id.");
  try {
    return NextResponse.json({ ok: true, ...(await performPublish(id.data)) });
  } catch (err) {
    if (err instanceof PipelineError) return jsonError(err.status, err.code, err.message);
    console.error("[internal/publish]", err);
    return jsonError(500, "publish_failed", (err as Error).message);
  }
}
