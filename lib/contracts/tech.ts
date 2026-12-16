import { z } from "zod";

/** Accepted upload types (§8.1). HEIC/HEIF is converted to JPEG in the browser first (D38). */
export const UPLOAD_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/** "uploads/<slug>/<yyyy-mm>/<uuid>.<ext>" */
export const PhotoPath = z
  .string()
  .regex(/^uploads\/[a-z0-9][a-z0-9-]*\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/, {
    message: "Unknown photo path.",
  });

/** POST /api/tech/login */
export const TechLoginRequest = z
  .object({
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    tech_id: z.uuid(),
    pin: z.string().regex(/^\d{4,8}$/, { message: "Enter your PIN (4 to 8 digits)." }),
  })
  .strict();
export const TechLoginResponse = z.object({
  ok: z.literal(true),
  tech: z.object({ id: z.uuid(), name: z.string() }),
});

/** POST /api/tech/upload-url → { path, signedUrl, token } (§11.3) */
export const UploadUrlRequest = z
  .object({
    content_type: z.enum(UPLOAD_CONTENT_TYPES),
    bytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
  })
  .strict();
export const UploadUrlResponse = z.object({
  path: PhotoPath,
  signedUrl: z.url(),
  token: z.string().min(1),
});

/** The technician's own caption + extra hashtags must fit Instagram's 2,200 characters with the base tags. */
export const OWN_CAPTION_MAX = 1900;
export const OWN_HASHTAGS_MAX = 250;

/**
 * POST /api/tech/posts. mode "ai" (default): the photo goes to the AI and the template.
 * mode "own": photo_path is the technician's finished design, with their caption (D88).
 */
export const CreatePostRequest = z
  .object({
    photo_path: PhotoPath,
    service_label: z.string().trim().min(1).max(120),
    city: z.string().trim().min(1).max(120),
    mode: z.enum(["ai", "own"]).default("ai"),
    caption: z.string().trim().max(OWN_CAPTION_MAX, "The caption is too long.").optional(),
    hashtags: z.string().trim().max(OWN_HASHTAGS_MAX, "Too many hashtags.").optional(),
  })
  .strict()
  .refine((v) => v.mode === "ai" || !!v.caption, { message: "Write a caption for your design." });

/**
 * POST /api/tech/posts/:id/fix: the technician's edit of a post sent back to them. A new photo
 * (same layout) and/or the caption text, plus an optional note. At least one of them.
 */
export const FixRequest = z
  .object({
    photo_path: PhotoPath.optional(),
    caption: z.string().trim().min(1).max(2200).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((v) => v.photo_path || v.caption || v.note, {
    message: "Change the photo or the caption, or write a note.",
  });

export const TECH_POST_STATUSES = [
  "queued",
  "generating",
  "pending_approval",
  "needs_fix",
  "publishing",
  "posted",
  "scrapped",
  "failed",
] as const;

export const TechPost = z.object({
  id: z.uuid(),
  status: z.enum(TECH_POST_STATUSES),
  service_label: z.string(),
  city: z.string(),
  created_at: z.string(),
  design_url: z.string().nullable(),
  attempt: z.number().int(),
  /** Set while the post waits for the client's daily post limit. */
  scheduled_for: z.string().nullable().optional(),
  /** What the approver asked to fix (status needs_fix). */
  fix_note: z.string().nullable().optional(),
  /** The post as the approver sees it (read-only for the technician unless it needs a fix). */
  headline: z.string().nullable().optional(),
  caption: z.string().nullable().optional(),
  hashtags: z.string().nullable().optional(),
  /** "own" = the technician's own design and caption (D88). */
  source: z.enum(["ai", "own"]).optional(),
});
export type TechPost = z.infer<typeof TechPost>;

export const CreatePostResponse = z.object({ ok: z.literal(true), post: TechPost });

/** GET /api/tech/posts */
export const TechPostsResponse = z.object({ ok: z.literal(true), posts: z.array(TechPost) });
