import "server-only";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type CurrentUser = { id: string; email: string | null };

export type Membership = {
  role: "admin" | "approver";
  clientId: string | null;
  clientSlug: string | null;
  clientName: string | null;
  displayName: string | null;
};

/** The logged-in Supabase user, verified with the Auth server (not just the cookie). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

type MemberRow = {
  role: "admin" | "approver";
  client_id: string | null;
  display_name: string | null;
  client: { slug: string; name: string } | null;
};

/** The current user's own memberships (RLS: members_select allows own rows). */
export async function getMemberships(userId: string): Promise<Membership[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("members")
    .select("role, client_id, display_name, client:clients(slug, name)")
    .eq("user_id", userId)
    .returns<MemberRow[]>();
  if (error) throw new Error(`Couldn't load memberships: ${error.message}`);
  return (data ?? []).map((m) => ({
    role: m.role,
    clientId: m.client_id,
    clientSlug: m.client?.slug ?? null,
    clientName: m.client?.name ?? null,
    displayName: m.display_name,
  }));
}

export function isPlatformAdmin(memberships: Membership[]): boolean {
  return memberships.some((m) => m.role === "admin" && m.clientId === null);
}

/** Redirects to /login if nobody is logged in. */
export async function requireUser(next: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

/** Only Acero Digital platform admins (members row with client_id null, role admin). */
export async function requireAdmin(
  next = "/admin",
): Promise<{ user: CurrentUser; memberships: Membership[] }> {
  const user = await requireUser(next);
  const memberships = await getMemberships(user.id);
  if (!isPlatformAdmin(memberships)) redirect("/?denied=admin");
  return { user, memberships };
}

/** Approvers/admins of the client with this slug, or platform admins. */
export async function requireClientAccess(
  slug: string,
): Promise<{ user: CurrentUser; memberships: Membership[] }> {
  const user = await requireUser(`/c/${slug}`);
  const memberships = await getMemberships(user.id);
  const allowed = isPlatformAdmin(memberships) || memberships.some((m) => m.clientSlug === slug);
  if (!allowed) redirect("/?denied=client");
  return { user, memberships };
}
