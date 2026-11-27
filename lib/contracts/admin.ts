import { z } from "zod";

/** POST /api/admin/render-preview (admin only; returns image/jpeg). */
export const RenderPreviewRequest = z
  .object({
    /** Validated with the Template schema inside the route (errors come back as 422). */
    template: z.unknown(),
    clientId: z.uuid().optional(),
    sample: z.enum(["short", "long", "extreme"]).default("short"),
    photo: z.enum(["landscape", "portrait"]).default("landscape"),
    /** Optional uploaded photo as a data: URL (max ~10 MB), instead of a sample photo. */
    photoDataUrl: z
      .string()
      .regex(/^data:image\/(jpeg|png|webp|heic|heif);base64,/)
      .max(14_000_000)
      .optional(),
  })
  .strict();
export type RenderPreviewRequest = z.infer<typeof RenderPreviewRequest>;

export const TemplateErrorBody = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.literal("invalid_template"), message: z.string(), issues: z.array(z.string()) }),
});

/** POST /api/admin/clients/:id/template */
export const SaveTemplateRequest = z.object({ layout: z.enum(["A", "B"]), template: z.unknown() }).strict();

export const TemplateHistoryEntry = z.object({
  id: z.uuid(),
  layout: z.enum(["A", "B"]),
  created_at: z.string(),
  saved_by: z.uuid().nullable(),
  template: z.unknown(),
});
export type TemplateHistoryEntry = z.infer<typeof TemplateHistoryEntry>;

/** POST /api/admin/clients/:id/canva-import response */
export const CanvaImportResponse = z.object({
  ok: z.literal(true),
  path: z.string(),
  photoIndex: z.number().int(),
  photo: z.object({ width: z.number(), height: z.number() }),
  images: z.array(
    z.object({
      index: z.number(),
      width: z.number(),
      height: z.number(),
      mime: z.string(),
      bytes: z.number(),
    }),
  ),
});

/** POST /api/admin/clients/:id/brand-upload response */
export const BrandUploadResponse = z.object({ ok: z.literal(true), path: z.string() });
