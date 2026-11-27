import "server-only";
import type { N8nEvent } from "./events";

/**
 * In-process n8n simulator (§14). Phase 6 implements the full flow (claim → copy → render →
 * pending → notify, decisions, platform sync). Until then events are only logged, and posts
 * stay queued, which is what would happen with n8n switched off.
 */
export async function handleMockEvent(event: N8nEvent): Promise<void> {
  console.info("[n8n mock] received", event.event, "post_id" in event ? event.post_id : "");
}
