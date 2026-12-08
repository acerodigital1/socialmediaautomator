import { beforeAll, describe, expect, test } from "vitest";
import {
  addMember,
  as,
  bringToPending,
  createClient,
  createDb,
  createPost,
  createUser,
  events,
  getPost,
  service,
  user,
  type Db,
} from "./harness";

let db: Db;
beforeAll(async () => {
  db = await createDb();
});

const decide = (userId: string, postId: string, decision: string, note: string | null = null) =>
  as(db, user(userId), async (tx) => {
    const r = await tx.query<{ decide_post: Record<string, unknown> }>(
      "select public.decide_post($1, $2, $3, $4)",
      [postId, userId, decision, note],
    );
    return r.rows[0].decide_post;
  });

const submitFix = (
  postId: string,
  techId: string,
  fields: { photo?: string; caption?: string; note?: string } = {},
) =>
  as(db, service, async (tx) => {
    const r = await tx.query<Record<string, unknown>>("select * from public.submit_fix($1, $2, $3, $4, $5)", [
      postId,
      techId,
      fields.photo ?? null,
      fields.caption ?? null,
      fields.note ?? null,
    ]);
    return r.rows[0];
  });

async function setup() {
  const c = await createClient(db, { max_pending: 3 });
  const approver = await createUser(db);
  await addMember(db, approver, c.id, "approver", "Mike");
  const post = await createPost(db, c);
  await bringToPending(db, c.id, post.id);
  return { c, approver, postId: post.id };
}

type FixHistory = {
  kind: string;
  note?: string;
  requested_by_name?: string;
  caption_before?: string;
  caption_after?: string;
  new_photo?: boolean;
};

describe("send back to the technician (FIX)", () => {
  test("pending → needs_fix with the note; history and event; frees the review slot", async () => {
    const { c, approver, postId } = await setup();
    const res = await decide(approver, postId, "FIX", "Photo is blurry, please retake");
    expect(res).toMatchObject({ action: "fix", tech_id: c.techId });

    const p = (await getPost(db, postId)) as unknown as {
      status: string;
      fix_note: string;
      history: FixHistory[];
    };
    expect(p.status).toBe("needs_fix");
    expect(p.fix_note).toBe("Photo is blurry, please retake");
    expect(p.history.at(-1)).toMatchObject({
      kind: "fix_requested",
      note: "Photo is blurry, please retake",
      requested_by_name: "Mike",
    });
    expect((await events(db, postId)).map((e) => e.type)).toContain("fix_requested");

    // A second tap (or another approver) is ignored, like approve/reject.
    expect(await decide(approver, postId, "APPROVE")).toMatchObject({
      action: "ignore",
      status: "needs_fix",
    });
  });

  test("a note is required", async () => {
    const { approver, postId } = await setup();
    await expect(decide(approver, postId, "FIX", "  ")).rejects.toThrow(/invalid_input/);
  });

  test("caption-only fix: straight back to pending, same version and design, copy kept", async () => {
    const { c, approver, postId } = await setup();
    const before = await getPost(db, postId);
    await decide(approver, postId, "FIX", "Say it was a same-day job");
    const fixed = await submitFix(postId, c.techId, {
      caption: "Same-day drain cleaning, done right.",
      note: "Updated",
    });
    expect(fixed).toMatchObject({
      status: "pending_approval",
      attempt: before.attempt,
      layout: before.layout,
      caption: "Same-day drain cleaning, done right.",
      headline: before.headline,
      design_url: before.design_url,
      fix_note: null,
    });
    const p = (await getPost(db, postId)) as unknown as { history: FixHistory[] };
    expect(p.history.map((h) => h.kind)).toEqual(["fix_requested", "fix_submitted"]);
    expect(p.history[1]).toMatchObject({
      caption_before: "Caption",
      caption_after: "Same-day drain cleaning, done right.",
      new_photo: false,
      note: "Updated",
    });
    expect(await decide(approver, postId, "APPROVE")).toMatchObject({ action: "publish" });
  });

  test("new photo: generating with the copy kept, then render → pending (no new AI copy)", async () => {
    const { c, approver, postId } = await setup();
    const before = await getPost(db, postId);
    await decide(approver, postId, "FIX", "Retake the photo");
    const fixed = await submitFix(postId, c.techId, { photo: `uploads/test/fixed-${postId}.jpg` });
    expect(fixed).toMatchObject({
      status: "generating",
      attempt: before.attempt,
      headline: before.headline,
      caption: before.caption,
      photo_path: `uploads/test/fixed-${postId}.jpg`,
    });
    // The app re-renders (mark_rendered) and calls mark_pending.
    await as(db, service, async (tx) => {
      await tx.query("select * from public.mark_rendered($1, $2, $3)", [
        postId,
        `test/${postId}-f1.jpg`,
        `https://example.test/designs/test/${postId}-f1.jpg`,
      ]);
      await tx.query("select * from public.mark_pending($1)", [postId]);
    });
    const p = await getPost(db, postId);
    expect(p.status).toBe("pending_approval");
    expect(p.design_url).toContain("-f1.jpg");
  });

  test("only that post's technician can fix it, and only while it needs a fix", async () => {
    const { c, approver, postId } = await setup();
    const other = await db.query<{ id: string }>(
      "insert into public.techs (client_id, name) values ($1, 'Other') returning id",
      [c.id],
    );
    await expect(submitFix(postId, c.techId, { note: "x" })).rejects.toThrow(/invalid_state/);
    await decide(approver, postId, "FIX", "Retake");
    await expect(submitFix(postId, other.rows[0].id, { note: "x" })).rejects.toThrow(/forbidden/);
    await expect(submitFix(postId, c.techId)).rejects.toThrow(/invalid_input/);
    // The same caption isn't a change.
    const p = await getPost(db, postId);
    await expect(submitFix(postId, c.techId, { caption: p.caption ?? "" })).rejects.toThrow(/invalid_input/);
  });

  test("a post waiting for a fix doesn't take a review slot", async () => {
    const c = await createClient(db, { max_pending: 1 });
    const approver = await createUser(db);
    await addMember(db, approver, c.id, "approver", "Mike");
    const a = await createPost(db, c);
    const b = await createPost(db, c);
    await bringToPending(db, c.id, a.id);
    await decide(approver, a.id, "FIX", "Retake");
    await as(db, service, (tx) => tx.query("select * from public.claim_next_posts($1)", [c.id]));
    expect((await getPost(db, b.id)).status).toBe("generating");
  });
});
