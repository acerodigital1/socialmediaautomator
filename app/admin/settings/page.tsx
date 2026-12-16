import type { Metadata } from "next";
import { AdminSettings } from "@/components/admin/admin-settings";
import { DEFAULT_CAPTION_RULES } from "@/lib/n8n/copy-prompt";
import { loadCaptionRules } from "@/lib/n8n/copy-training";

export const metadata: Metadata = { title: "Settings · ACERO Posting Tool admin" };

/** Settings for every client: the AI's master caption-writing rules (D89). */
export default async function SettingsPage() {
  const rules = await loadCaptionRules();
  return <AdminSettings rules={rules ?? DEFAULT_CAPTION_RULES} defaultRules={DEFAULT_CAPTION_RULES} />;
}
