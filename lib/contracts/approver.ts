import { z } from "zod";

/** POST /api/posts/:id/decision (§11.3) */
export const DecisionRequest = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    note: z.string().trim().max(1000).optional().nullable(),
    /** Approve only: edited caption (DECISIONS D5). */
    caption: z.string().trim().min(1).max(2200).optional().nullable(),
  })
  .strict();
export type DecisionRequest = z.infer<typeof DecisionRequest>;

export const DecisionResponse = z.object({
  action: z.enum(["publish", "regenerate", "scrap", "ignore"]),
  reason: z.string().optional(),
  status: z.string().optional(),
  decided_by: z.string().nullable().optional(),
  decided_by_name: z.string().nullable().optional(),
  decided_at: z.string().nullable().optional(),
});
export type DecisionResponse = z.infer<typeof DecisionResponse>;

/** POST /api/platforms/refresh */
export const RefreshRequest = z.object({ client_id: z.uuid() }).strict();
export const RefreshResponse = z.object({ ok: z.literal(true), next_allowed_at: z.string() });

/** History entries written by decide_post (jsonb array on posts.history). */
export const HistoryEntry = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("rejected"),
    attempt: z.number(),
    layout: z.enum(["A", "B"]),
    headline: z.string().nullable(),
    badge: z.string().nullable().optional(),
    caption: z.string().nullable(),
    hashtags: z.string().nullable(),
    design_url: z.string().nullable(),
    rejected_by: z.string().nullable(),
    rejected_by_name: z.string().nullable(),
    note: z.string().nullable(),
    rejected_at: z.string(),
  }),
  z.object({
    kind: z.literal("caption_edit"),
    attempt: z.number(),
    layout: z.enum(["A", "B"]),
    before: z.string().nullable(),
    after: z.string(),
    edited_by: z.string().nullable(),
    edited_by_name: z.string().nullable(),
    edited_at: z.string(),
  }),
]);
export type HistoryEntry = z.infer<typeof HistoryEntry>;
