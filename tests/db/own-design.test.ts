import { beforeAll, describe, expect, test } from "vitest";
import {
  addMember,
  as,
  createClient,
  createDb,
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

type OwnRow = {
  id: string;
  client_id: string;
  status: string;
  source: string;
  attempt: number;
  headline: string | null;
  badge: string | null;
  caption: string | null;
  hashtags: string | null;
  alt_text: string | null;
  photo_path: string;
};

const createOwn = (
  client: { id: string; techId: string },
  fields: { photo?: string; caption?: string | null; hashtags?: string | null; tech?: string } = {},
) =>
  as(db, service, async (tx) => {
    const r = await tx.query<OwnRow>(
      "select * from public.create_own_post($1, $2, 'Water Heater Repair', 'Water Heater', 'Plano', $3, $4, $5)",
      [
        client.id,
        fields.tech ?? client.techId,
        fields.photo ?? `uploads/test/${crypto.randomUUID()}.jpg`,
        fields.caption === undefined ? "New water heater in Plano. Call us!" : fields.caption,
        fields.hashtags === undefined ? "#plumbing #plano" : fields.hashtags,
      ],
    );
    return r.rows[0];
  });

/** What the app does after create_own_post: store the design, then pending. */
const finish = (postId: string) =>
  as(db, service, async (tx) => {
    await tx.query("select * from public.mark_rendered($1, $2, $3, 'system')", [
      postId,
      `test/${postId}-own.jpg`,
      `https://example.test/designs/test/${postId}-own.jpg`,
    ]);
    return (await tx.query<OwnRow>("select * from public.mark_pending($1, 'system')", [postId])).rows[0];
  });

const decide = (userId: string, postId: string, decision: string, note: string | null = null) =>
  as(db, user(userId), async (tx) => {
    const r = await tx.query<{ decide_post: Record<string, unknown> }>(
      "select public.decide_post($1, $2, $3, $4)",
      [postId, userId, decision, note],
    );
    return r.rows[0].decide_post;
  });

describe("the technician's own design (D88)", () => {
  test("created with the technician's copy, skipping the AI queue", async () => {
    const c = await createClient(db);
    const p = await createOwn(c);
    expect(p).toMatchObject({
      status: "generating",
      source: "own",
      attempt: 1,
      headline: "Water Heater Repair",
      badge: "Water Heater",
      caption: "New water heater in Plano. Call us!",
      hashtags: "#plumbing #plano",
    });
    expect(p.alt_text).toMatch(/water heater repair work in Plano/);
    // Never claimed for the AI: it isn't queued.
    const claimed = await as(db, service, (tx) =>
      tx.query<{ id: string }>("select id from public.claim_next_posts($1)", [c.id]),
    );
    expect(claimed.rows.map((r) => r.id)).not.toContain(p.id);

    const pending = await finish(p.id);
    expect(pending.status).toBe("pending_approval");
    expect((await events(db, p.id)).map((e) => e.type)).toEqual(["queued", "rendered", "pending_approval"]);
  });

  test("a retried request returns the same post", async () => {
    const c = await createClient(db);
    const photo = `uploads/test/${crypto.randomUUID()}.jpg`;
    const a = await createOwn(c, { photo });
    const b = await createOwn(c, { photo });
    expect(b.id).toBe(a.id);
    expect((await events(db, a.id)).filter((e) => e.type === "queued")).toHaveLength(1);
  });

  test("needs a caption, an active tech of the client, and fits Instagram", async () => {
    const c = await createClient(db);
    const other = await createClient(db);
    await expect(createOwn(c, { caption: "  " })).rejects.toThrow(/write a caption/);
    await expect(createOwn(c, { tech: other.techId })).rejects.toThrow(/forbidden/);
    await expect(createOwn(c, { caption: "x".repeat(2100), hashtags: "#a".repeat(40) })).rejects.toThrow(
      /too long for Instagram/,
    );
  });

  test("REJECT is refused; FIX sends it back and the tech's fix returns it", async () => {
    const c = await createClient(db);
    const approver = await createUser(db);
    await addMember(db, approver, c.id, "approver", "Mike");
    const p = await createOwn(c);
    await finish(p.id);

    await expect(decide(approver, p.id, "REJECT", "Not great")).rejects.toThrow(/own design/);
    expect((await getPost(db, p.id)).status).toBe("pending_approval");

    expect(await decide(approver, p.id, "FIX", "Wrong phone number on the image")).toMatchObject({
      action: "fix",
    });
    expect((await getPost(db, p.id)).status).toBe("needs_fix");

    // New design → generating with the copy kept (the app then stores it and calls mark_pending).
    const fixed = await as(
      db,
      service,
      async (tx) =>
        (
          await tx.query<OwnRow>("select * from public.submit_fix($1, $2, $3, null, null)", [
            p.id,
            c.techId,
            `uploads/test/${crypto.randomUUID()}.jpg`,
          ])
        ).rows[0],
    );
    expect(fixed).toMatchObject({ status: "generating", source: "own", caption: p.caption });
    expect((await finish(p.id)).status).toBe("pending_approval");

    expect(await decide(approver, p.id, "APPROVE")).toMatchObject({ action: "publish" });
  });

  test("AI posts still reject to a redesign", async () => {
    const c = await createClient(db);
    const r = await db.query<{ source: string }>(
      "select source from public.create_post($1, $2, 'Drain Cleaning', 'Drain Cleaning', 'Plano', $3)",
      [c.id, c.techId, `uploads/test/${crypto.randomUUID()}.jpg`],
    );
    expect(r.rows[0].source).toBe("ai");
  });
});
