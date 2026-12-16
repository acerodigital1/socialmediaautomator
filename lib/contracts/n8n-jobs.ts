import { z } from "zod";
import { N8nEvent } from "@/lib/n8n/events";

/** POST /api/internal/jobs: one app event, the sweeper, or the daily run. */
export const JobsRequest = z.union([
  z.object({ event: N8nEvent }).strict(),
  z.object({ sweep: z.literal(true) }).strict(),
  z.object({ daily: z.literal(true) }).strict(),
]);

/** POST /api/internal/post/:id/generated: the model's answer (object or JSON text), or an error. */
export const GeneratedRequest = z
  .object({ copy: z.unknown().optional(), error: z.string().max(2000).nullable().optional() })
  .strict()
  .refine((v) => v.copy !== undefined || !!v.error, { message: "Send copy or error." });

/** POST /api/internal/calendar/:id: the planner's answer (object or text), or an error. */
export const CalendarResultRequest = z
  .object({ result: z.unknown().optional(), error: z.string().max(2000).nullable().optional() })
  .strict()
  .refine((v) => v.result !== undefined || !!v.error, { message: "Send result or error." });

/** POST /api/internal/post/:id/image: the picture for this version was uploaded (or failed). */
export const ImageDoneRequest = z
  .object({
    attempt: z.coerce.number().int().min(1),
    error: z.string().max(2000).nullable().optional(),
  })
  .strict();

/** POST /api/internal/client/:id/style: the learned picture style guide (D91), or an error. */
export const StyleResultRequest = z
  .object({
    result: z.unknown().optional(),
    error: z.string().max(2000).nullable().optional(),
    sources: z.record(z.string(), z.number()).optional(),
  })
  .strict()
  .refine((v) => v.result !== undefined || !!v.error, { message: "Send result or error." });
