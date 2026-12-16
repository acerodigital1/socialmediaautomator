import { z } from "zod";

/** Events the app sends to n8n (§11.2). One webhook URL; the event name is in the body. */
export const PostQueuedEvent = z.object({
  event: z.literal("post_queued"),
  client_id: z.uuid(),
  post_id: z.uuid(),
});
export const DecisionEvent = z.object({
  event: z.literal("decision"),
  client_id: z.uuid(),
  post_id: z.uuid(),
  action: z.enum(["publish", "regenerate", "scrap"]),
  note: z.string().nullable(),
});
export const SyncPlatformsEvent = z.object({ event: z.literal("sync_platforms"), client_id: z.uuid() });
export const RetryEvent = z.object({ event: z.literal("retry"), client_id: z.uuid(), post_id: z.uuid() });

/** Plan (or re-plan) a monthly content calendar (D90). */
export const CalendarEvent = z.object({
  event: z.literal("calendar"),
  client_id: z.uuid(),
  calendar_id: z.uuid(),
});

/** Learn the client's picture style again (D91). */
export const StyleEvent = z.object({ event: z.literal("style"), client_id: z.uuid() });

export const N8nEvent = z.discriminatedUnion("event", [
  CalendarEvent,
  StyleEvent,
  PostQueuedEvent,
  DecisionEvent,
  SyncPlatformsEvent,
  RetryEvent,
]);
export type N8nEvent = z.infer<typeof N8nEvent>;
