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
    pin: z.string().regex(/^\d{4,8}$/, { message: "Enter your team PIN (4 to 8 digits)." }),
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

/** POST /api/tech/posts */
export const CreatePostRequest = z
  .object({
    photo_path: PhotoPath,
    service_label: z.string().trim().min(1).max(120),
    city: z.string().trim().min(1).max(120),
  })
  .strict();

export const TECH_POST_STATUSES = [
  "queued",
  "generating",
  "pending_approval",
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
});
export type TechPost = z.infer<typeof TechPost>;

export const CreatePostResponse = z.object({ ok: z.literal(true), post: TechPost });

/** GET /api/tech/posts */
export const TechPostsResponse = z.object({ ok: z.literal(true), posts: z.array(TechPost) });
