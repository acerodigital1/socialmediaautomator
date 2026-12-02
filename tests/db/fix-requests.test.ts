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
  fields: { photo?: string; label?: string; short?: string; city?: string; note?: string } = {},
) =>
  as(db, service, async (tx) => {
    const r = await tx.query<Record<string, unknown>>(
      "select * from public.submit_fix($1, $2, $3, $4, $5, $6, $7)",
      [
        postId,
        techId,
        fields.photo ?? null,
        fields.label ?? null,
        fields.short ?? null,
        fields.city ?? null,
        fields.note ?? null,
      ],
    );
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
  city_before?: string;
  city_after?: string;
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

  test("the tech's fix: new photo and city → queued again from version 1, history kept", async () => {
    const { c, approver, postId } = await setup();
    await decide(approver, postId, "FIX", "Wrong city");
    const fixed = await submitFix(postId, c.techId, {
      photo: `uploads/test/fixed-${postId}.jpg`,
      city: "Plano",
      note: "Done",
    });
    expect(fixed).toMatchObject({
      status: "queued",
      attempt: 0,
      city: "Plano",
      fix_note: null,
      headline: null,
      design_url: null,
    });
    const p = (await getPost(db, postId)) as unknown as { history: FixHistory[] };
    expect(p.history.map((h) => h.kind)).toEqual(["fix_requested", "fix_submitted"]);
    expect(p.history[1]).toMatchObject({
      city_before: "Springfield",
      city_after: "Plano",
      new_photo: true,
      note: "Done",
    });

    // It goes through the normal flow again, and can be approved.
    const again = await bringToPending(db, c.id, postId);
    expect(again).toMatchObject({ status: "pending_approval", attempt: 1 });
    expect(await decide(approver, postId, "APPROVE")).toMatchObject({ action: "publish" });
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
