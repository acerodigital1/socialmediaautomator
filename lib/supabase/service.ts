import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

let cached: SupabaseClient | undefined;

/**
 * Service-role client. Bypasses RLS: only use it in server code AFTER checking who the caller
 * is (admin guard, tech session, or the internal API secret). Never import it into a Client
 * Component (the "server-only" import makes that a build error).
 */
export function createSupabaseServiceClient(): SupabaseClient {
  cached ??= createClient(env.supabaseUrl(), env.supabaseServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return cached;
}
