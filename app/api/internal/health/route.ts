import { jsonError, jsonOk } from "@/lib/api/respond";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { HealthResponse } from "@/lib/contracts/common";
import { env } from "@/lib/env";
import pkg from "@/package.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  return jsonOk(HealthResponse, {
    ok: true,
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? pkg.version,
    time: new Date().toISOString(),
  });
}
