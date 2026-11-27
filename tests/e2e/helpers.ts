import { existsSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const U = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const S = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const h = { apikey: S, Authorization: `Bearer ${S}`, "Content-Type": "application/json" };

export const SLUG = "atp";
export const TEST_TECH = "Test Tech";
export const PHOTO_A = "assets/samples/atp-layout-a-photo.jpg";
export const PHOTO_B = "assets/samples/atp-layout-b-photo.jpg";

export async function rest<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${U}/rest/v1/${path}`, {
    ...init,
    headers: { ...h, ...((init.headers as object) ?? {}) },
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${t}`);
  return (t ? JSON.parse(t) : null) as T;
}

export type DbPost = { id: string; status: string; attempt: number; layout: string; created_at: string };

export async function client(): Promise<{ id: string; max_pending: number; cities: string[] }> {
  const [c] = await rest<{ id: string; max_pending: number; cities: string[] }[]>(
    `clients?select=id,max_pending,cities&slug=eq.${SLUG}`,
  );
  return c;
}

/** Removes every post made by the test tech (rows, photos and designs). */
export async function cleanTestPosts(): Promise<void> {
  const [tech] = await rest<{ id: string }[]>(`techs?select=id&name=eq.${encodeURIComponent(TEST_TECH)}`);
  const posts = await rest<{ photo_path: string; design_path: string | null }[]>(
    `posts?select=photo_path,design_path&tech_id=eq.${tech.id}`,
  );
  const del = (bucket: string, prefixes: string[]) =>
    prefixes.length
      ? fetch(`${U}/storage/v1/object/${bucket}`, {
          method: "DELETE",
          headers: h,
          body: JSON.stringify({ prefixes }),
        })
      : null;
  await del(
    "uploads",
    posts.map((p) => p.photo_path.replace(/^uploads\//, "")),
  );
  await del(
    "designs",
    posts.flatMap((p) => (p.design_path ? [p.design_path] : [])),
  );
  await rest(`posts?tech_id=eq.${tech.id}`, { method: "DELETE" });
  await rest(`rate_limits?key=like.*`, { method: "DELETE" });
}

export async function testPosts(): Promise<DbPost[]> {
  return rest<DbPost[]>(
    `posts?select=id,status,attempt,layout,created_at&tech_name=eq.${encodeURIComponent(TEST_TECH)}&order=created_at.asc`,
  );
}

/** Polls the database until `pred` holds (the mock works in the background). */
export async function waitForPosts(
  pred: (posts: DbPost[]) => boolean,
  timeoutMs = 90_000,
): Promise<DbPost[]> {
  const until = Date.now() + timeoutMs;
  let posts: DbPost[] = [];
  while (Date.now() < until) {
    posts = await testPosts();
    if (pred(posts)) return posts;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out. Posts: ${JSON.stringify(posts.map((p) => [p.status, p.attempt]))}`);
}

/** Logs the platform admin into this browser context (one-time link, no email sent). */
export async function loginAsAdmin(page: Page, next = `/c/${SLUG}`): Promise<void> {
  const email = (process.env.ADMIN_EMAILS ?? "").split(",")[0].trim();
  const res = await fetch(`${U}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: h,
    body: JSON.stringify({ type: "magiclink", email }),
  });
  const body = (await res.json()) as { hashed_token?: string; properties?: { hashed_token?: string } };
  const token = body.hashed_token ?? body.properties?.hashed_token;
  await page.goto(`/auth/confirm?token_hash=${token}&type=magiclink&next=${encodeURIComponent(next)}`);
  await expect(page).toHaveURL(new RegExp(next.replace(/[/?]/g, "\\$&")));
}

/** Logs in as the test tech through the real PIN screen. */
export async function loginAsTech(page: Page): Promise<void> {
  await page.goto(`/t/${SLUG}`);
  await page.getByRole("radio", { name: TEST_TECH }).check();
  await page.getByLabel("Team PIN").fill(process.env.TECH_PIN ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "1. Photos" })).toBeVisible();
}

/** Uploads photos as the tech: pick files, service, city, Send. */
export async function techUpload(page: Page, files: string[], service: string, city: string): Promise<void> {
  await page.setInputFiles('input[aria-label="Upload photos"]', files);
  await page.getByRole("radio", { name: service }).click();
  await page.getByRole("combobox", { name: "3. City" }).selectOption(city);
  const send = page.getByRole("button", {
    name: files.length > 1 ? `Create ${files.length} posts` : "Create post",
  });
  await expect(send).toBeVisible();
  await send.click();
  await expect(page.getByText(/on the way/)).toBeVisible();
}
