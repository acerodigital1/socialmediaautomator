// Runs the live tests. Creates a throwaway localhost certificate for the stand-in push service
// and trusts ONLY that certificate (NODE_EXTRA_CA_CERTS); TLS verification stays on.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const dir = "tests/live/.certs";
mkdirSync(dir, { recursive: true });
if (!existsSync(`${dir}/push-cert.pem`)) {
  const r = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      `${dir}/push-key.pem`,
      "-out",
      `${dir}/push-cert.pem`,
      "-days",
      "30",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
    ],
    { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } },
  );
  if (r.status !== 0) {
    console.error("Couldn't create a test certificate (is openssl installed?).");
    process.exit(1);
  }
}
const run = spawnSync("npx", ["vitest", "run", "--config", "vitest.live.config.mts"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, NODE_EXTRA_CA_CERTS: `${dir}/push-cert.pem` },
});
process.exit(run.status ?? 1);
