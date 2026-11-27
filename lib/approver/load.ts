import "server-only";
import { notFound } from "next/navigation";
import { requireClientAccess, isPlatformAdmin } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { SwitcherClient } from "@/components/approver/approver-header";
import { CLIENT_COLUMNS, type ApproverClient } from "./types";

/** Shared loader for the approver pages: access check, client row and switcher options. */
export async function loadApproverContext(slug: string) {
  const { user, memberships } = await requireClientAccess(slug);
  const supabase = await createSupabaseServerClient();
  const { data: client } = await supabase
    .from("clients")
    .select(CLIENT_COLUMNS)
    .eq("slug", slug)
    .maybeSingle<ApproverClient>();
  if (!client) notFound();

  let switcher: SwitcherClient[] = memberships
    .filter((m) => m.clientSlug && m.clientName)
    .map((m) => ({ slug: m.clientSlug!, name: m.clientName! }));
  if (isPlatformAdmin(memberships)) {
    const { data } = await supabase.from("clients").select("slug, name").eq("active", true).order("name");
    switcher = (data ?? []) as SwitcherClient[];
  }
  return { user, client, supabase, switcher };
}
