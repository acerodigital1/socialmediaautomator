import { z } from "zod";
import { NOTIFY_TYPES } from "@/lib/push/copy";

/** Browser PushSubscription.toJSON() */
export const PushSubscriptionJson = z.object({
  endpoint: z.url().max(2000),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

/** POST /api/push/subscribe */
export const SubscribeRequest = z
  .object({
    subscription: PushSubscriptionJson,
    /** Approvers: which client's area they subscribed from. Techs: taken from the session. */
    client_slug: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
      .optional(),
    platform: z.enum(["ios", "android", "desktop"]).optional(),
    /** Set by the service worker when the browser rotates the subscription. */
    old_endpoint: z.url().nullable().optional(),
  })
  .strict();

/** DELETE /api/push/subscribe */
export const UnsubscribeRequest = z.object({ endpoint: z.url() }).strict();

/** POST /api/internal/notify (§11.1, n8n → app) */
export const NotifyRequest = z
  .object({
    client_id: z.uuid(),
    audience: z.enum(["approvers", "techs", "both"]),
    type: z.enum(NOTIFY_TYPES),
    post_id: z.uuid().nullable().optional(),
    /** Only this technician's devices (with audience "techs"). */
    tech_id: z.uuid().nullable().optional(),
    vars: z
      .object({
        platform: z.string().max(40).optional(),
        days: z.number().int().min(0).max(3650).optional(),
        hours: z.number().int().min(0).max(8760).optional(),
        note: z.string().max(1000).optional(),
        month: z.string().max(40).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type NotifyRequest = z.infer<typeof NotifyRequest>;

export const NotifyResponse = z.object({
  ok: z.literal(true),
  delivered: z.number().int().min(0),
  failed: z.number().int().min(0),
  email_fallback: z.array(z.object({ email: z.string(), name: z.string() })),
});
export type NotifyResponse = z.infer<typeof NotifyResponse>;
