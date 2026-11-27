import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/** Live tests against the real Supabase project in .env.local. Run with `npm run test:live`. */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: { environment: "node", include: ["tests/live/**/*.live.test.ts"], testTimeout: 60_000 },
});
