import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export type WebManifest = {
  id: string;
  name: string;
  short_name: string;
  description: string;
  start_url: string;
  scope: string;
  display: "standalone";
  orientation: "portrait";
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
};

export const APP_NAME = "ACERO Posting Tool";
export const THEME_COLOR = "#011189";

export const GENERIC_ICONS: WebManifest["icons"] = [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
  { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
];

/**
 * Per-client manifest (§10): opens at the client's approver or tech view. Every install is branded
 * "ACERO Posting Tool" with the Acero icon (DECISIONS D86); the client's name shows inside the app.
 */
export async function clientManifest(slug: string, kind: "approver" | "tech"): Promise<WebManifest | null> {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) return null;
  const { data } = await createSupabaseServiceClient()
    .from("clients")
    .select("name, active")
    .eq("slug", slug)
    .maybeSingle<{ name: string; active: boolean }>();
  if (!data?.active) return null;

  const start = kind === "approver" ? `/c/${slug}` : `/t/${slug}`;
  return {
    id: start,
    name: APP_NAME,
    short_name: APP_NAME,
    description:
      kind === "approver"
        ? `Review and approve ${data.name}'s social posts.`
        : `Send job photos for ${data.name}'s social posts.`,
    start_url: start,
    // Whole-site scope: login, deep links (/c/atp/post/123) and logout all stay inside the app.
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    theme_color: THEME_COLOR,
    background_color: "#ffffff",
    icons: GENERIC_ICONS,
  };
}

export function manifestResponse(m: WebManifest | null): Response {
  if (!m) return new Response("Not found", { status: 404 });
  return new Response(JSON.stringify(m), {
    headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" },
  });
}
