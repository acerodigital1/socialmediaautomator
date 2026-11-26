import { z } from "zod";

/** Every API error body (§11): { ok: false, error: { code, message } }. */
export const ErrorBody = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string().regex(/^[a-z_]+$/),
    message: z.string(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/** GET /api/internal/health */
export const HealthResponse = z.object({
  ok: z.literal(true),
  version: z.string(),
  time: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
