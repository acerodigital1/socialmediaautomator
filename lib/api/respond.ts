import { NextResponse } from "next/server";
import type { z } from "zod";
import type { ErrorBody } from "@/lib/contracts/common";

export function jsonError(status: number, code: string, message: string): NextResponse<ErrorBody> {
  return NextResponse.json({ ok: false as const, error: { code, message } }, { status });
}

/** Validates the outgoing body against its contract, so a drift fails loudly in dev and tests. */
export function jsonOk<S extends z.ZodType>(schema: S, body: z.input<S>, status = 200): NextResponse {
  return NextResponse.json(schema.parse(body), { status });
}
