import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components is off: almost every screen is per-user and per-request (sessions,
  // live post queues), so static shells buy little and add Suspense rules everywhere.
  // See docs/DECISIONS.md.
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
