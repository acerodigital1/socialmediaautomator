import { clientManifest, manifestResponse } from "@/lib/pwa/manifest";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: RouteContext<"/t/[slug]/manifest.webmanifest">) {
  return manifestResponse(await clientManifest((await params).slug, "tech"));
}
