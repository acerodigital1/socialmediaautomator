import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components is off: almost every screen is per-user and per-request (sessions,
  // live post queues), so static shells buy little and add Suspense rules everywhere.
  // See docs/DECISIONS.md.

  // Native modules used by the render engine (Node runtime only).
  serverExternalPackages: ["@resvg/resvg-js", "sharp", "web-push"],

  // The template editor's sample photos are read from disk at runtime.
  outputFileTracingIncludes: {
    "/api/admin/render-preview": ["./assets/samples/**"],
    "/api/admin/tools/test-post": ["./assets/samples/**"],
  },

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
