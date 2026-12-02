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
 * tech sees "Fix needed", uploads a new photo and changes the city → the (mock) pipeline
 * designs it again → the approver sees it pending, with the fix in its history.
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

  // Tech: "Fix needed" with the note → Fix it → new photo + city → Send the fix.
  await page.reload();
  await expect(page.getByText(`Wrong city, it was ${cityB}`).first()).toBeVisible();
  await page.getByRole("button", { name: "Fix it" }).click();
  const sheet = page.getByRole("dialog", { name: "Fix this post" });
  await sheet.locator('input[aria-label="New photo"]').setInputFiles(PHOTO_B);
  await sheet.getByLabel("City").selectOption(cityB);
  await sheet.getByLabel(/Note to the office/).fill("Retook it");
  await sheet.getByRole("button", { name: "Send the fix" }).click();
  await expect(page.getByText(/Fix sent/)).toBeVisible({ timeout: 30_000 });

  // Designed again by the mock, back to pending as version 1 in the new city.
  const [again] = await waitForPosts(
    (p) => p[0]?.status === "pending_approval" && p[0].id === post.id,
    90_000,
  );
  expect(again.attempt).toBe(1);
  const [row] = await rest<{ city: string; photo_path: string; history: { kind: string }[] }[]>(
    `posts?select=city,photo_path,history&id=eq.${post.id}`,
  );
  expect(row.city).toBe(cityB);
  expect(row.history.map((h) => h.kind)).toEqual(["fix_requested", "fix_submitted"]);

  await approver.reload();
  await expect(
    approver
      .getByText(/Fixed by Test Tech/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(
    approver
      .getByText(/Changed new photo, city/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();

  const events = await rest<{ type: string }[]>(`post_events?select=type&post_id=eq.${post.id}&order=seq`);
  expect(events.map((e) => e.type)).toEqual(
    expect.arrayContaining(["fix_requested", "notified", "fix_submitted", "claimed", "pending_approval"]),
  );
});
