import { expect, test, type Page } from "@playwright/test";
import {
  PHOTO_A,
  PHOTO_B,
  SLUG,
  cleanTestPosts,
  client,
  loginAsAdmin,
  loginAsTech,
  rest,
  techUpload,
  waitForPosts,
} from "./helpers";

/**
 * §16 smoke tests in N8N_MOCK mode, at 375×812 (mobile) and 1440×900 (desktop):
 *  1. tech upload → pending → approve → posted
 *  2. reject → v2 → reject → scrapped → next queued post claimed
 * They use the real UI for the tech and the approver; the mock plays n8n in the background.
 */

test.beforeEach(async () => {
  await cleanTestPosts();
});

test.afterAll(async () => {
  await cleanTestPosts();
});

/** Approve or reject the post shown first, in whichever layout this viewport uses. */
async function decide(page: Page, decision: "Approve" | "Reject", note?: string) {
  await page.getByRole("button", { name: decision, exact: true }).first().click();
  if (decision === "Reject") {
    const dialog = page.getByRole("dialog", { name: "What's wrong with this post?" });
    await expect(dialog).toBeVisible();
    if (note) await dialog.getByLabel(/What should change/).fill(note);
    await dialog.getByRole("button", { name: /^Reject( and scrap)?$/ }).click();
  }
  // Optimistic UI with a 5-second undo window, then the API call.
  await expect(page.getByText(/Sending in \d+s/)).toBeVisible();
  await expect(page.getByText(/Sending in \d+s/)).toBeHidden({ timeout: 15_000 });
}

test("tech upload → pending → approve → posted", async ({ browser, page }) => {
  const { cities } = await client();
  await loginAsTech(page);
  await techUpload(page, [PHOTO_A], "Drain Cleaning", cities[0]);

  // The tech's "My uploads" shows it, and the mock designs it.
  await expect(page.getByText("Drain Cleaning").last()).toBeVisible();
  const [post] = await waitForPosts((p) => p.length === 1 && p[0].status === "pending_approval");
  expect(post.attempt).toBe(1);
  expect(post.layout).toBe("A");

  const approver = await (await browser.newContext({ viewport: page.viewportSize()! })).newPage();
  await loginAsAdmin(approver);
  await expect(approver.getByText("Version 1 of 2").filter({ visible: true }).first()).toBeVisible();
  await decide(approver, "Approve");

  await waitForPosts((p) => p[0]?.status === "posted", 60_000);
  await approver.getByRole("tab", { name: "Posted" }).click();
  await expect(approver.getByRole("link", { name: /Facebook/ }).first()).toBeVisible();

  // The tech sees it as Posted (My uploads refreshes every 20 s; reload to be quick).
  await page.reload();
  await expect(page.getByText("Posted", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  const events = await rest<{ type: string }[]>(`post_events?select=type&post_id=eq.${post.id}&order=seq`);
  expect(events.map((e) => e.type)).toEqual([
    "queued",
    "claimed",
    "copy_written",
    "rendered",
    "pending_approval",
    "notified",
    "approved",
    "publishing",
    "posted",
    "notified",
  ]);
});

test("reject → v2 → reject → scrapped → next queued post claimed", async ({ browser, page }) => {
  const c = await client();
  // One slot, so the second photo waits in the queue until the first is scrapped.
  await rest(`clients?id=eq.${c.id}`, { method: "PATCH", body: JSON.stringify({ max_pending: 1 }) });
  try {
    await loginAsTech(page);
    await techUpload(page, [PHOTO_A, PHOTO_B], "Leak Repair", c.cities[1]);
    const [first, second] = await waitForPosts(
      (p) => p.length === 2 && p[0].status === "pending_approval" && p[1].status === "queued",
    );

    const approver = await (await browser.newContext({ viewport: page.viewportSize()! })).newPage();
    await loginAsAdmin(approver);
    await expect(approver.getByText("Version 1 of 2").filter({ visible: true }).first()).toBeVisible();
    await decide(approver, "Reject", "Different headline");

    // Version 2 (layout B) comes back for approval.
    await waitForPosts((p) => p[0].status === "pending_approval" && p[0].attempt === 2);
    await expect(approver.getByText("Version 2 of 2").filter({ visible: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    expect((await rest<{ layout: string }[]>(`posts?select=layout&id=eq.${first.id}`))[0].layout).toBe("B");

    await decide(approver, "Reject", "Wrong photo");

    // Scrapped, and the queued photo is claimed and designed.
    const after = await waitForPosts((p) => p[0].status === "scrapped" && p[1].status === "pending_approval");
    expect(after[1].id).toBe(second.id);
    await approver.getByRole("tab", { name: "Scrapped" }).click();
    await expect(
      approver
        .getByText(/Different headline/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();

    const history = await rest<{ history: { note: string | null; attempt: number }[] }[]>(
      `posts?select=history&id=eq.${first.id}`,
    );
    expect(history[0].history.map((h) => [h.attempt, h.note])).toEqual([
      [1, "Different headline"],
      [2, "Wrong photo"],
    ]);
  } finally {
    await rest(`clients?id=eq.${c.id}`, {
      method: "PATCH",
      body: JSON.stringify({ max_pending: c.max_pending }),
    });
  }
});

test("logged-out visitors can't decide or open the approver view", async ({ request }) => {
  // Cross-client isolation is covered by the database RLS tests (tests/db/rls.test.ts).
  const res = await request.post(`/api/posts/00000000-0000-4000-8000-000000000000/decision`, {
    data: { decision: "APPROVE" },
  });
  expect(res.status()).toBe(401);
  const page = await request.get(`/c/${SLUG}`, { maxRedirects: 0 });
  expect(page.status()).toBe(307);
});
