import type { Metadata } from "next";

/** Installable-app metadata for a client's approver (/c) or tech (/t) area (§10). */
export function clientAppMetadata(slug: string, kind: "approver" | "tech"): Metadata {
  const base = kind === "approver" ? `/c/${slug}` : `/t/${slug}`;
  return {
    manifest: `${base}/manifest.webmanifest`,
    appleWebApp: {
      capable: true,
      title: "ACERO Posting Tool",
      statusBarStyle: "default",
    },
    icons: { apple: "/icons/apple-touch-icon.png" },
    robots: { index: false },
  };
}
