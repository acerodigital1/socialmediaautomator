import type { NextRequest } from "next/server";
import { refreshSupabaseSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return refreshSupabaseSession(request);
}

export const config = {
  matcher: [
    // Only pages that use Supabase Auth sessions. API routes authenticate themselves, the tech
    // view (/t) uses its own cookie, and static files need nothing.
    "/((?!api/|t/|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|.*\.(?:png|jpg|jpeg|svg|webp|ico|txt)$).*)",
  ],
};
