import "server-only";
import { getTechSession } from "@/lib/auth/tech-session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Who is managing push subscriptions: a logged-in approver/admin, or a tech (cookie). */
export type PushOwner =
  | { kind: "user"; userId: string; supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> }
  | { kind: "tech"; techId: string; clientId: string };

export async function getPushOwner(): Promise<PushOwner | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) return { kind: "user", userId: data.user.id, supabase };
  const tech = await getTechSession();
  if (tech) return { kind: "tech", techId: tech.tech.id, clientId: tech.client.id };
  return null;
}
