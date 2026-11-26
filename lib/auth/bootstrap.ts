import "server-only";
import { env } from "@/lib/env";
import { isAdminEmail } from "@/lib/auth/admin-emails";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * Gives a user platform-admin access if their email is in ADMIN_EMAILS. Called after every
 * successful login, so adding an email to ADMIN_EMAILS takes effect at that person's next login.
 * Removing an email does NOT revoke access; delete the members row for that.
 */
export async function ensureBootstrapAdmin(user: { id: string; email: string | null }): Promise<boolean> {
  if (!isAdminEmail(user.email, env.adminEmails())) return false;
  const db = createSupabaseServiceClient();

  const existing = await db
    .from("members")
    .select("id")
    .eq("user_id", user.id)
    .is("client_id", null)
    .maybeSingle();
  if (existing.error) throw new Error(`Admin bootstrap lookup failed: ${existing.error.message}`);
  if (existing.data) return true;

  const inserted = await db.from("members").insert({
    user_id: user.id,
    client_id: null,
    role: "admin",
    email: user.email,
    display_name: user.email?.split("@")[0] ?? null,
  });
  // 23505 = another request created it first. That's fine.
  if (inserted.error && inserted.error.code !== "23505") {
    throw new Error(`Admin bootstrap insert failed: ${inserted.error.message}`);
  }
  return true;
}
