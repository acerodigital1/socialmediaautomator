import { NextResponse } from "next/server";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { SettingsUpdate } from "@/lib/contracts/admin-clients";
import { DEFAULT_CAPTION_RULES } from "@/lib/n8n/copy-prompt";
import { CAPTION_RULES_KEY, loadCaptionRules } from "@/lib/n8n/copy-training";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** The master caption-writing rules (D89). */
export async function GET() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const rules = await loadCaptionRules();
  return NextResponse.json({
    ok: true,
    caption_rules: rules ?? DEFAULT_CAPTION_RULES,
    is_default: !rules,
    default_rules: DEFAULT_CAPTION_RULES,
  });
}

/** Saves the master rules. Empty, or the same as the default, goes back to the built-in default. */
export async function PUT(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const body = await parseBody(request, SettingsUpdate);
  if (!body.ok) return body.response;
  const db = createSupabaseServiceClient();
  const value = body.data.caption_rules.trim();
  const reset = !value || value === DEFAULT_CAPTION_RULES;
  const { error } = reset
    ? await db.from("app_settings").delete().eq("key", CAPTION_RULES_KEY)
    : await db
        .from("app_settings")
        .upsert({ key: CAPTION_RULES_KEY, value, updated_by: auth.user.id }, { onConflict: "key" });
  if (error) return dbError(error);
  return NextResponse.json({ ok: true, is_default: reset });
}
