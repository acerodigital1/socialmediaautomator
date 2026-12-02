import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { PHOTO_A, loginAsAdmin, rest } from "./helpers";

/**
 * Phase 7 acceptance: a new client is onboarded entirely through the admin UI (no code, no
 * deploy), then a technician of that client uploads a photo and the post becomes pending.
 * Desktop only (admin screens). Everything it creates is deleted afterwards.
 */

const STAMP = Date.now().toString(36);
const NAME = `E2E Plumbing ${STAMP}`;
const SLUG = `e2e-${STAMP}`;
const PIN = "4321";
const TECH = "E2E Tech";
const SVG_A = "assets/template/atp/ATP Template Layout A.svg";
const SVG_B = "assets/template/atp/ATP Template Layout B.svg";
const LOGO = "assets/template/atp/ATP Logo-02.png";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const U = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const S = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const h = { apikey: S, Authorization: `Bearer ${S}`, "Content-Type": "application/json" };

async function listAll(bucket: string, prefix: string): Promise<string[]> {
  const res = await fetch(`${U}/storage/v1/object/list/${bucket}`, {
    method: "POST",
    headers: h,
    body: JSON.stringify({ prefix, limit: 1000 }),
  });
  const items = (await res.json()) as { name: string; id: string | null }[];
  const out: string[] = [];
  for (const it of Array.isArray(items) ? items : []) {
    const path = `${prefix}${it.name}`;
    if (it.id === null) out.push(...(await listAll(bucket, `${path}/`)));
    else out.push(path);
  }
  return out;
}

async function deleteClient() {
  const clients = await rest<{ id: string }[]>(`clients?select=id&slug=eq.${SLUG}`);
  for (const bucket of ["brand", "uploads", "designs"]) {
    const files = await listAll(bucket, `${SLUG}/`);
    if (files.length) {
      await fetch(`${U}/storage/v1/object/${bucket}`, {
        method: "DELETE",
        headers: h,
        body: JSON.stringify({ prefixes: files }),
      });
    }
  }
  if (clients[0]) await rest(`clients?id=eq.${clients[0].id}`, { method: "DELETE" });
  await rest(`rate_limits?key=like.*`, { method: "DELETE" });
}

test.afterAll(deleteClient);

test("onboard a new client through the admin UI, then a tech posts", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Admin screens: desktop run only");
  test.setTimeout(300_000);

  // 1. Create the client.
  await loginAsAdmin(page, "/admin");
  await page.getByRole("link", { name: "+ New client" }).click();
  await page.getByLabel("Business name", { exact: true }).fill(NAME);
  await page.getByLabel("Web address", { exact: true }).fill(SLUG);
  await page.getByLabel("Time zone", { exact: true }).selectOption("America/Chicago");
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page).toHaveURL(/\/admin\/clients\/[0-9a-f-]{36}\?setup=1/);
  const clientId = page.url().match(/clients\/([0-9a-f-]{36})/)![1];
  await expect(page.getByRole("heading", { name: /Setup checklist \(0 of 9\)/ })).toBeVisible();

  // 2. Brand: logo.
  await page.setInputFiles('input[aria-label="Logo file"]', LOGO);
  await expect(page.getByText("Logo saved.")).toBeVisible({ timeout: 30_000 });

  // 3. Services and cities.
  await page.getByLabel("Service 1", { exact: true }).fill("Drain Cleaning");
  await page.getByLabel("Badge 1", { exact: true }).fill("Drain Cleaning");
  await page.getByLabel("Cities", { exact: true }).fill("Plano\nFrisco");
  await page.locator("#services").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Services and cities saved.")).toBeVisible();

  // 4. Team: PIN and a technician.
  await page.getByLabel("Set team PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Set PIN" }).click();
  await expect(page.getByText("PIN set.")).toBeVisible();
  await page.getByLabel("New technician name", { exact: true }).fill(TECH);
  await page.locator("#team").getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Technician added.")).toBeVisible();

  // 5. Meta verify rejects a bad token (real Graph API call) and saves nothing.
  await page.getByLabel("Facebook Page ID", { exact: true }).fill("123456789012345");
  await page.getByLabel("System-user access token", { exact: true }).fill("EAAB-not-a-real-token-1234567890");
  await page.getByRole("button", { name: "Verify and save" }).click();
  await expect(page.locator("#platforms").getByRole("alert")).toBeVisible({ timeout: 20_000 });
  const secrets = await rest<{ meta_page_token: string | null }[]>(
    `client_secrets?select=meta_page_token&client_id=eq.${clientId}`,
  );
  expect(secrets[0].meta_page_token).toBeNull();

  // 6. Templates: import the Canva SVGs for layouts A and B, save each.
  await page.goto(`/admin/clients/${clientId}/template?layout=A`);
  for (const [layout, svg] of [
    ["A", SVG_A],
    ["B", SVG_B],
  ] as const) {
    await page.getByRole("tab", { name: new RegExp(`Layout ${layout}`) }).click();
    await page.setInputFiles('input[type="file"][accept=".svg,image/svg+xml"]', svg);
    await expect(page.getByText(/Imported\. Photo slot/)).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: `Save layout ${layout}` }).click();
    await expect(page.getByText(`Layout ${layout} saved.`, { exact: false })).toBeVisible({
      timeout: 30_000,
    });
  }

  await page.goto(`/admin/clients/${clientId}`);
  await expect(page.getByRole("heading", { name: /Setup checklist \(7 of 9\)/ })).toBeVisible();

  // 7. The new client's technician uploads a photo…
  const techPage = await (await browser.newContext()).newPage();
  await techPage.goto(`/t/${SLUG}`);
  await techPage.getByRole("radio", { name: TECH }).check();
  await techPage.getByLabel("Team PIN").fill(PIN);
  await techPage.getByRole("button", { name: "Log in" }).click();
  await techPage.setInputFiles('input[aria-label="Upload photos"]', PHOTO_A);
  await techPage.getByRole("radio", { name: "Drain Cleaning" }).click();
  await techPage.getByRole("combobox", { name: "3. City" }).selectOption("Frisco");
  await techPage.getByRole("button", { name: "Create post" }).click();
  await expect(techPage.getByText(/on the way/)).toBeVisible();

  // …and the (mock) pipeline designs it with the new client's template.
  await expect
    .poll(
      async () =>
        (await rest<{ status: string }[]>(`posts?select=status&client_id=eq.${clientId}`))[0]?.status ??
        "none",
      { timeout: 90_000, intervals: [1000] },
    )
    .toBe("pending_approval");
  await page.goto(`/c/${SLUG}`);
  await expect(page.getByText("Version 1 of 2").filter({ visible: true }).first()).toBeVisible();
  await expect(
    page
      .getByRole("img", { name: /drain cleaning.*Frisco/i })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});
