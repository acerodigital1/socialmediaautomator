"use client";

import { createBrowserClient } from "@supabase/ssr";

/** Supabase client for Client Components. Uses the anon key; RLS decides what it can read. */
export function createSupabaseBrowserClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
