import { expect, test } from "@playwright/test";
import {
  PHOTO_A,
  PHOTO_B,
  cleanTestPosts,
  client,
  loginAsAdmin,
  loginAsTech,
  rest,
  techUpload,
  waitForPosts,
} from "./helpers";

/**
 * Send back to the technician: approver → "The photo or the job details" with a note → the
 * tech sees "Fix needed", replaces the photo and edits the caption → the app re-renders it in
 * the same layout → the approver sees it pending, with the fix in its history. The tech can open
 * any upload read-only.
 * Nothing is approved, so nothing is published.
 */

// "Test Tech" may be switched off in Admin → Team; switch it on for this run only.
let testTechWasActive = true;
const setTestTechActive = async (active: boolean) => {
  const { id } = await client();
  await rest(`techs?client_id=eq.${id}&name=eq.Test%20Tech`, {
    method: "PATCH",
    body: JSON.stringify({ active }),
  });
};

test.beforeAll(async () => {
  const { id } = await client();
  const [tech] = await rest<{ active: boolean }[]>(
    `techs?select=active&client_id=eq.${id}&name=eq.Test%20Tech`,
  );
  testTechWasActive = tech?.active ?? true;
  if (!testTechWasActive) await setTestTechActive(true);
});
test.beforeEach(async () => {
  await cleanTestPosts();
});
test.afterAll(async () => {
  await cleanTestPosts();
  if (!testTechWasActive) await setTestTechActive(false);
});

test("approver sends a post back, the tech fixes it, it comes back for approval", async ({
  browser,
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "One run is enough; both layouts share the components");
  test.setTimeout(180_000);
  const { cities } = await client();
  const [cityA, cityB] = [cities[0], cities[1]];

  await loginAsTech(page);
  await techUpload(page, [PHOTO_A], "Drain Cleaning", cityA);
  const [post] = await waitForPosts((p) => p.length === 1 && p[0].status === "pending_approval");

  // Approver: Reject → "The photo or the job details" → note → Send.
  const approver = await (await browser.newContext({ viewport: page.viewportSize()! })).newPage();
  await loginAsAdmin(approver);
  await approver.getByRole("button", { name: "Reject", exact: true }).first().click();
  const dialog = approver.getByRole("dialog", { name: "What's wrong with this post?" });
  await dialog.getByRole("radio", { name: /The photo or the job details/ }).check();
  await dialog.getByRole("button", { name: /^Send to / }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/what to fix/); // a note is required
  await dialog.getByLabel(/should .* fix/).fill(`Wrong city, it was ${cityB}. Retake the photo too.`);
  await dialog.getByRole("button", { name: /^Send to / }).click();
  await expect(approver.getByText(/Sent to .* to fix/)).toBeVisible();
  await expect(approver.getByText(/Sending in \d+s/)).toBeHidden({ timeout: 15_000 });

  await waitForPosts((p) => p[0]?.status === "needs_fix");
  await approver.reload();
  await expect(approver.getByRole("heading", { name: /With the technician \(1\)/ })).toBeVisible();

  // Tech: any upload opens read-only; this one is editable. New photo + caption → Send back.
  await page.reload();
  await expect(page.getByText(`Wrong city, it was ${cityB}`).first()).toBeVisible();
  await page.getByRole("button", { name: "Fix it" }).click();
  const sheet = page.getByRole("dialog", { name: "Fix this post" });
  await expect(sheet.getByText("The office asked")).toBeVisible();
  await sheet.locator('input[aria-label="New photo"]').setInputFiles(PHOTO_B);
  const caption = `Fresh drain cleaning in ${cityB}. Call us any time.`;
  await sheet.getByLabel("Caption").fill(caption);
  await sheet.getByLabel(/Note to the office/).fill("Retook it");
  await sheet.getByRole("button", { name: "Send back to the office" }).click();
  await expect(page.getByText(/Fix sent/)).toBeVisible({ timeout: 60_000 });

  // Re-rendered by the app in the same layout and version, with the tech's caption kept.
  const [again] = await waitForPosts((p) => p[0]?.status === "pending_approval" && p[0].id === post.id);
  expect(again.attempt).toBe(post.attempt);
  expect(again.layout).toBe(post.layout);
  const [row] = await rest<{ caption: string; design_url: string; history: { kind: string }[] }[]>(
    `posts?select=caption,design_url,history&id=eq.${post.id}`,
  );
  expect(row.caption).toBe(caption);
  expect(row.design_url).toMatch(/-f1.jpg$/);
  expect(row.history.map((h) => h.kind)).toEqual(["fix_requested", "fix_submitted"]);

  // The tech can open any upload read-only.
  await page
    .getByRole("button", { name: /^Open Drain Cleaning/ })
    .first()
    .click();
  const view = page.getByRole("dialog", { name: "Your post" });
  await expect(view.getByText(caption)).toBeVisible();
  await expect(view.getByText(/Only the office can change it/)).toBeVisible();
  await expect(view.getByLabel("Caption")).toHaveCount(0);

  await approver.reload();
  await expect(
    approver
      .getByText(/Fixed by Test Tech/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(
    approver
      .getByText(/Changed the photo, the caption/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();

  const events = await rest<{ type: string }[]>(`post_events?select=type&post_id=eq.${post.id}&order=seq`);
  expect(events.map((e) => e.type)).toEqual(
    expect.arrayContaining(["fix_requested", "notified", "fix_submitted", "rendered", "pending_approval"]),
  );
});
