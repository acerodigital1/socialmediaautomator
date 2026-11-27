import { z } from "zod";

/** POST /api/internal/render (§11.1) */
export const InternalRenderRequest = z
  .object({ post_id: z.uuid(), layout: z.enum(["A", "B"]).optional() })
  .strict();
export const InternalRenderResponse = z.object({
  ok: z.literal(true),
  design_url: z.url(),
  design_path: z.string(),
  width: z
    .number()
    .int()
    .refine((v) => v === 1080, "must be 1080"),
  height: z
    .number()
    .int()
    .refine((v) => v === 1350, "must be 1350"),
  bytes: z.number().int().positive(),
  warnings: z.array(z.string()),
});
export type InternalRenderResponse = z.infer<typeof InternalRenderResponse>;

/** GET /api/internal/post/:id (§11.1): post + client (no secrets, no templates) + signed photo URL. */
export const InternalPostResponse = z.object({
  ok: z.literal(true),
  post: z
    .record(z.string(), z.unknown())
    .and(z.object({ id: z.uuid(), client_id: z.uuid(), status: z.string(), photo_path: z.string() })),
  client: z
    .record(z.string(), z.unknown())
    .and(z.object({ id: z.uuid(), slug: z.string(), name: z.string() })),
  photo_url: z.url().nullable(),
  photo_url_expires_at: z.string().nullable(),
});
export type InternalPostResponse = z.infer<typeof InternalPostResponse>;

/** Client fields shared with n8n. Never includes client_secrets, and templates are omitted (not needed). */
export const CLIENT_FIELDS_FOR_N8N =
  "id, slug, name, active, timezone, brand_primary, brand_secondary, phone_display, website, logo_path, brand_voice, seo_keywords, base_hashtags, services, cities, post_to_fb, post_to_ig, gbp_enabled, max_pending, reminder_hours, auto_scrap_hours, amber_days, red_days, nudge_audience, show_raw_photo, max_attempts";
