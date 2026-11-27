import { NextResponse, type NextRequest } from "next/server";
import sharp from "sharp";
import { brandAssets } from "@/lib/render/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const SIZES = new Set([180, 192, 512]);
const cache = new Map<string, Buffer>();

/**
 * Home-screen icon for a client's installed app (§10): the client's logo on white, square.
 * ?size=180|192|512, &maskable=1 keeps the logo inside the central safe zone.
 * Falls back to the generic Acero Posts icon if the client has no logo.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/public/icon/[slug]">) {
  const { slug } = await params;
  const size = Number(request.nextUrl.searchParams.get("size") ?? 192);
  const maskable = request.nextUrl.searchParams.get("maskable") === "1";
  const fallback = NextResponse.redirect(
    new URL(size >= 512 ? "/icons/icon-512.png" : "/icons/icon-192.png", request.url),
  );
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug) || !SIZES.has(size)) return fallback;

  const { data } = await createSupabaseServiceClient()
    .from("clients")
    .select("logo_path, active")
    .eq("slug", slug)
    .maybeSingle<{ logo_path: string | null; active: boolean }>();
  if (!data?.active || !data.logo_path) return fallback;

  const key = `${data.logo_path}:${size}:${maskable}`;
  let png = cache.get(key);
  if (!png) {
    try {
      const logo = await brandAssets().read(data.logo_path);
      // Wide logos: trim empty margins, then fill the width (maskable keeps inside the 80% safe zone).
      const inner = Math.round(size * (maskable ? 0.76 : 0.94));
      const trimmed = await sharp(logo).trim({ threshold: 10 }).toBuffer();
      const fitted = await sharp(trimmed)
        .resize(inner, inner, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
        .png()
        .toBuffer();
      png = await sharp({ create: { width: size, height: size, channels: 4, background: "#ffffff" } })
        .composite([{ input: fitted, gravity: "center" }])
        .png()
        .toBuffer();
      cache.set(key, png);
    } catch {
      return fallback;
    }
  }
  return new NextResponse(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
    },
  });
}
