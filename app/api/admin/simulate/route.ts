import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { env } from "@/lib/env";
import { mockProcessQueue, mockReminders, mockSweep, mockSyncPlatforms } from "@/lib/n8n/mock";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 120;

const SIMULATE_ACTIONS = ["sweep", "process_queue", "sync_platforms", "reminders", "auto_scrap"] as const;
const Body = z.object({ client_id: z.uuid(), action: z.enum(SIMULATE_ACTIONS) }).strict();

/** Admin "Simulate n8n" (§8.3, §14): runs one mock step on demand. Only with N8N_MOCK=true. */
export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  if (!env.n8nMock()) return jsonError(409, "mock_off", "N8N_MOCK is off; the real n8n runs these steps.");
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", `action must be one of ${SIMULATE_ACTIONS.join(", ")}.`);
  const { client_id, action } = body.data;

  const started = Date.now();
  let result: Record<string, number> = {};
  switch (action) {
    case "sweep":
      result = await mockSweep(client_id);
      break;
    case "process_queue":
      result = { claimed: await mockProcessQueue(client_id) };
      break;
    case "sync_platforms":
      await mockSyncPlatforms(client_id);
      break;
    case "reminders":
      result = { reminded: await mockReminders(client_id) };
      break;
    case "auto_scrap": {
      const { data } = await createSupabaseServiceClient().rpc("auto_scrap_stale", {
        p_client: client_id,
        p_actor: "mock",
      });
      result = { auto_scrapped: (data as unknown[] | null)?.length ?? 0 };
      if (result.auto_scrapped) result.claimed = await mockProcessQueue(client_id);
      break;
    }
  }
  return NextResponse.json({ ok: true, action, result, ms: Date.now() - started });
}
