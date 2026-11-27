import { NextResponse, type NextRequest } from "next/server";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { AssetNotFoundError } from "@/lib/render/assets";
import { BrandPath } from "@/lib/render/schema";
import { brandAssets } from "@/lib/render/server";

export const runtime = "nodejs";

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
};

/** Admin-only read of a private brand asset (e.g. the Canva reference PNG for the overlay). */
export async function GET(request: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const path = BrandPath.safeParse(request.nextUrl.searchParams.get("path"));
  if (!path.success) return jsonError(400, "invalid_path", 'Pass ?path=brand/<client>/<file>.');
  const ext = path.data.split(".").pop()?.toLowerCase() ?? "";
  try {
    const buf = await brandAssets().read(path.data);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": TYPES[ext] ?? "application/octet-stream",
        // Brand paths are content-hashed, so the browser may cache them privately.
        "Cache-Control": "private, max-age=3600",
        // Never let a brand SVG run as a document in the browser.
        "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AssetNotFoundError) return jsonError(404, "asset_not_found", "No such brand asset.");
    throw err;
  }
}
