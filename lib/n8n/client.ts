import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { N8nEvent } from "./events";

/**
 * Sends an event to n8n (§11.2): POST N8N_WEBHOOK_URL with header x-sa-secret, retried 3 times
 * with backoff. If every attempt fails, a post_events row of type dispatch_failed is written.
 * Webhooks only speed things up: n8n's sweeper (every 30 minutes) picks up anything missed (§11.4).
 *
 * With N8N_MOCK=true the event goes to the in-process simulator instead (§14, Phase 6).
 */

export type DispatchResult = { delivered: boolean; attempts: number; error?: string };

const BACKOFF_MS = [0, 500, 1500];
const TIMEOUT_MS = 5000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sendEvent(
  input: N8nEvent,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<DispatchResult> {
  const event = N8nEvent.parse(input);

  if (process.env.N8N_MOCK === "true") {
    const { handleMockEvent } = await import("./mock");
    await handleMockEvent(event);
    return { delivered: true, attempts: 1 };
  }

  const url = process.env.N8N_WEBHOOK_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  if (!url || !secret) {
    await logDispatchFailed(event, 0, "N8N_WEBHOOK_URL or N8N_WEBHOOK_SECRET is not set");
    return { delivered: false, attempts: 0, error: "not_configured" };
  }

  const doFetch = opts.fetchImpl ?? fetch;
  let lastError = "";
  for (let i = 0; i < BACKOFF_MS.length; i++) {
    if (BACKOFF_MS[i]) await sleep(BACKOFF_MS[i]);
    try {
      const res = await doFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-sa-secret": secret },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return { delivered: true, attempts: i + 1 };
      lastError = `HTTP ${res.status}`;
      // 4xx other than 408/429 won't succeed on retry.
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break;
    } catch (err) {
      lastError = (err as Error).name === "TimeoutError" ? "timeout" : (err as Error).message;
    }
  }
  await logDispatchFailed(event, BACKOFF_MS.length, lastError);
  return { delivered: false, attempts: BACKOFF_MS.length, error: lastError };
}

async function logDispatchFailed(event: N8nEvent, attempts: number, error: string): Promise<void> {
  console.error("[n8n] dispatch failed", event.event, error);
  const { error: dbError } = await createSupabaseServiceClient()
    .from("post_events")
    .insert({
      post_id: "post_id" in event ? event.post_id : null,
      client_id: event.client_id,
      type: "dispatch_failed",
      actor: "system",
      data: { event: event.event, attempts, error },
    });
  if (dbError) console.error("[n8n] couldn't log dispatch_failed", dbError.message);
}
