import type { MetadataRoute } from "next";

/** Generic manifest ("ACERO Posting Tool") for pages outside a client's area, e.g. login and admin. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ACERO Posting Tool",
    short_name: "ACERO Posting Tool",
    description: "Turn finished-job photos into approved, branded social posts.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    theme_color: "#011189",
    background_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
