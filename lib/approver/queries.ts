import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformRow } from "./days";
import { POST_COLUMNS, type ApproverPost, type PostLists } from "./types";

/**
 * Approver reads. Work with either the server or the browser Supabase client: both act as the
 * logged-in user, so RLS limits everything to clients they can access.
 */
export async function fetchPostLists(db: SupabaseClient, clientId: string): Promise<PostLists> {
  const base = () => db.from("posts").select(POST_COLUMNS).eq("client_id", clientId);
  const [pending, posted, scrapped, fixing] = await Promise.all([
    base()
      .eq("status", "pending_approval")
      .order("pending_since", { ascending: true })
      .returns<ApproverPost[]>(),
    base()
      .in("status", ["posted", "publishing"])
      .order("created_at", { ascending: false })
      .limit(48)
      .returns<ApproverPost[]>(),
    base()
      .eq("status", "scrapped")
      .order("decided_at", { ascending: false })
      .limit(48)
      .returns<ApproverPost[]>(),
    base()
      .eq("status", "needs_fix")
      .order("fix_requested_at", { ascending: true })
      .limit(48)
      .returns<ApproverPost[]>(),
  ]);
  const err = pending.error ?? posted.error ?? scrapped.error ?? fixing.error;
  if (err) throw new Error(err.message);
  return {
    pending: pending.data ?? [],
    posted: posted.data ?? [],
    scrapped: scrapped.data ?? [],
    fixing: fixing.data ?? [],
  };
}

export async function fetchPlatformRows(db: SupabaseClient, clientId: string): Promise<PlatformRow[]> {
  const { data, error } = await db
    .from("platform_status")
    .select("platform, last_post_at, last_post_url, checked_at, error")
    .eq("client_id", clientId)
    .returns<PlatformRow[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** user_id → display name for this client's members (for "Approved by Mike"). */
export async function fetchMemberNames(
  db: SupabaseClient,
  clientId: string,
): Promise<Record<string, string>> {
  const { data } = await db
    .from("members")
    .select("user_id, display_name, email")
    .eq("client_id", clientId)
    .returns<{ user_id: string; display_name: string | null; email: string | null }[]>();
  return Object.fromEntries(
    (data ?? []).map((m) => [m.user_id, m.display_name || m.email || "another approver"]),
  );
}
