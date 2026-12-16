import "server-only";
import { cache } from "react";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/** A client's display name for metadata (public info; cached per request). */
export const clientName = cache(async (slug: string): Promise<string> => {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) return "ACERO Posting Tool";
  const { data } = await createSupabaseServiceClient()
    .from("clients")
    .select("name")
    .eq("slug", slug)
    .maybeSingle<{ name: string }>();
  return data?.name ?? "ACERO Posting Tool";
});
