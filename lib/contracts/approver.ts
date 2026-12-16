import { z } from "zod";

/** POST /api/posts/:id/decision (§11.3) */
export const DecisionRequest = z
  .object({
    /** FIX = send back to the technician who took the photo (note required). */
    decision: z.enum(["APPROVE", "REJECT", "FIX"]),
    note: z.string().trim().max(1000).optional().nullable(),
    /** Approve only: edited caption (DECISIONS D5). */
    caption: z.string().trim().min(1).max(2200).optional().nullable(),
  })
  .strict();
export type DecisionRequest = z.infer<typeof DecisionRequest>;

export const DecisionResponse = z.object({
  action: z.enum(["publish", "regenerate", "scrap", "fix", "ignore"]),
  tech_id: z.string().nullable().optional(),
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
  z.object({
    kind: z.literal("fix_requested"),
    attempt: z.number(),
    layout: z.enum(["A", "B"]),
    headline: z.string().nullable(),
    caption: z.string().nullable(),
    design_url: z.string().nullable(),
    service_label: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    requested_by: z.string().nullable(),
    requested_by_name: z.string().nullable(),
    note: z.string().nullable(),
    requested_at: z.string(),
  }),
  z.object({
    kind: z.literal("fix_submitted"),
    tech_id: z.string().nullable(),
    tech_name: z.string().nullable(),
    note: z.string().nullable(),
    request_note: z.string().nullable().optional(),
    new_photo: z.boolean(),
    service_before: z.string().nullable().optional(),
    service_after: z.string().nullable().optional(),
    city_before: z.string().nullable().optional(),
    city_after: z.string().nullable().optional(),
    caption_before: z.string().nullable().optional(),
    caption_after: z.string().nullable().optional(),
    design_before: z.string().nullable().optional(),
    submitted_at: z.string(),
  }),
]);
export type HistoryEntry = z.infer<typeof HistoryEntry>;

/** POST /api/calendars/:id/decision: approve the month's plan (with edits) or ask for a new one. */
export const CalendarDecisionRequest = z
  .object({
    action: z.enum(["APPROVE", "REDO"]),
    note: z.string().trim().max(1000).optional().nullable(),
    items: z
      .array(
        z
          .object({
            id: z.uuid(),
            topic: z.string().trim().min(2).max(160).optional(),
            headline: z.string().trim().max(60).optional(),
            image_brief: z.string().trim().max(800).optional(),
            removed: z.boolean().optional(),
          })
          .strict(),
      )
      .max(40)
      .optional(),
  })
  .strict()
  .refine((v) => v.action !== "REDO" || !!v.note, {
    message: "Tell the AI what to change.",
    path: ["note"],
  });
export type CalendarDecisionRequest = z.infer<typeof CalendarDecisionRequest>;
