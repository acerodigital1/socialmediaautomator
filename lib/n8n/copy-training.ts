import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { APPROVED_EXAMPLES, type CopyContext } from "./copy-prompt";

export const CAPTION_RULES_KEY = "caption_rules";

/** The master writing rules from Admin → Settings, or null for the built-in default (D89). */
export async function loadCaptionRules(): Promise<string | null> {
  const { data } = await createSupabaseServiceClient()
    .from("app_settings")
    .select("value")
    .eq("key", CAPTION_RULES_KEY)
    .maybeSingle<{ value: string }>();
  return data?.value?.trim() || null;
}

export type TrainingClient = {
  id: string;
  caption_instructions: string | null;
  caption_examples: string[] | null;
  learn_from_approved: boolean | null;
};

/**
 * What the AI learns from for one client (D89): the master rules, the client's instructions and
 * liked examples, and (if switched on) the captions of its latest approved AI posts, as the
 * approver left them (their edits included). Own designs (D88) are left out.
 */
export async function loadCopyTraining(
  client: TrainingClient,
  excludePostId?: string,
): Promise<Pick<CopyContext, "rules" | "instructions" | "examples" | "approved">> {
  const db = createSupabaseServiceClient();
  const [rules, approved] = await Promise.all([
    loadCaptionRules(),
    client.learn_from_approved === false
      ? Promise.resolve([] as string[])
      : db
          .from("posts")
          .select("id, caption")
          .eq("client_id", client.id)
          .in("source", ["ai", "calendar"])
          .in("status", ["publishing", "posted"])
          .not("caption", "is", null)
          .order("decided_at", { ascending: false, nullsFirst: false })
          .limit(APPROVED_EXAMPLES + 1)
          .then(({ data }) =>
            (data ?? [])
              .filter((p) => p.id !== excludePostId)
              .map((p) => p.caption as string)
              .slice(0, APPROVED_EXAMPLES),
          ),
  ]);
  return {
    rules,
    instructions: client.caption_instructions,
    examples: client.caption_examples ?? [],
    approved,
  };
}
