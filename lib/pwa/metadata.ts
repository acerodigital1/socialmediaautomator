import type { Metadata } from "next";

/** Installable-app metadata for a client's approver (/c) or tech (/t) area (§10). */
export function clientAppMetadata(slug: string, name: string, kind: "approver" | "tech"): Metadata {
  const base = kind === "approver" ? `/c/${slug}` : `/t/${slug}`;
  return {
    manifest: `${base}/manifest.webmanifest`,
    appleWebApp: {
      capable: true,
      title: kind === "approver" ? `${name} Posts` : `${name} Upload`,
      statusBarStyle: "default",
    },
    icons: { apple: `/api/public/icon/${slug}?size=180` },
    robots: { index: false },
  };
}
