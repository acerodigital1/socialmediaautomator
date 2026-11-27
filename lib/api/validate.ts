import type { NextResponse } from "next/server";
import type { z } from "zod";
import type { ErrorBody } from "@/lib/contracts/common";
import { jsonError } from "./respond";

/** Parses a JSON body with a zod schema; on failure returns a 400 with the first problem. */
export async function parseBody<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: NextResponse<ErrorBody> }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (parsed.success) return { ok: true, data: parsed.data };
  const issue = parsed.error.issues[0];
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  return {
    ok: false,
    response: jsonError(400, "invalid_request", `${where}${issue?.message ?? "Invalid request."}`),
  };
}

/** Maps Postgres/PostgREST errors from admin writes to friendly API errors. */
export function dbError(error: { code?: string; message: string }): NextResponse<ErrorBody> {
  if (error.code === "23505") return jsonError(409, "already_exists", "That already exists.");
  if (/invalid_timezone/.test(error.message))
    return jsonError(422, "invalid_timezone", "Pick a valid time zone.");
  if (error.code === "23514") return jsonError(422, "invalid_value", "One of the values isn't allowed.");
  console.error("[admin]", error.message);
  return jsonError(500, "db_error", "Couldn't save. Try again.");
}
