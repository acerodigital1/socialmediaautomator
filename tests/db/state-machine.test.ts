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
  type PostRow,
} from "./harness";

let db: Db;

beforeAll(async () => {
  db = await createDb();
});

async function claim(clientId: string): Promise<PostRow[]> {
  return as(db, service, async (tx) => {
    const r = await tx.query<PostRow>("select * from public.claim_next_posts($1)", [clientId]);
    return r.rows;
  });
}

async function decide(
  userId: string,
  postId: string,
  decision: string,
  note: string | null = null,
  caption: string | null = null,
): Promise<Record<string, unknown>> {
  return as(db, user(userId), async (tx) => {
    const r = await tx.query<{ decide_post: Record<string, unknown> }>(
      "select public.decide_post($1, $2, $3, $4, $5)",
      [postId, userId, decision, note, caption],
    );
    return r.rows[0].decide_post;
  });
}

async function setupApprover(clientId: string, name = "Mike"): Promise<string> {
  const u = await createUser(db);
  await addMember(db, u, clientId, "approver", name);
  return u;
}

describe("create_post", () => {
  test("is idempotent on photo_path (offline-queue retries don't duplicate posts)", async () => {
    const c = await createClient(db);
    const call = () =>
      as(
        db,
        service,
        async (tx) =>
          (
            await tx.query<PostRow>(
              "select * from public.create_post($1, $2, 'Leak Repair', 'Leak Repair', 'Plano', 'atp/2026-11/retry.jpg')",
              [c.id, c.techId],
            )
          ).rows[0],
      );
    const first = await call();
    const second = await call();
    expect(second.id).toBe(first.id);
    expect(await events(db, first.id)).toHaveLength(1);

    const other = await createClient(db);
    await expect(
      as(db, service, (tx) =>
        tx.query(
          "select * from public.create_post($1, $2, 'Leak Repair', 'Leak Repair', 'Plano', 'atp/2026-11/retry.jpg')",
          [other.id, other.techId],
        ),
      ),
    ).rejects.toThrow(/forbidden/);
  });

  test("creates a queued post and logs a queued event by the tech", async () => {
    const c = await createClient(db);
    const p = await createPost(db, c);
    expect(p.status).toBe("queued");
    expect(p.attempt).toBe(0);
    expect(await events(db, p.id)).toEqual([{ type: "queued", actor: `tech:${c.techId}` }]);
  });

  test("rejects a tech from another client", async () => {
    const a = await createClient(db);
    const b = await createClient(db);
    await expect(createPost(db, { id: a.id, techId: b.techId })).rejects.toThrow(/forbidden/);
  });
});

describe("claim_next_posts", () => {
  test("claims up to max_pending, oldest first, and sets attempt/layout", async () => {
    const c = await createClient(db, { max_pending: 2 });
    const p1 = await createPost(db, c);
    const p2 = await createPost(db, c);
    const p3 = await createPost(db, c);

    const claimed = await claim(c.id);
    expect(claimed.map((p) => p.id).sort()).toEqual([p1.id, p2.id].sort());
    for (const p of claimed) {
      expect(p.status).toBe("generating");
      expect(p.attempt).toBe(1);
      expect(p.layout).toBe("A");
    }
    expect((await getPost(db, p3.id)).status).toBe("queued");

    // Full: a second call claims nothing.
    expect(await claim(c.id)).toEqual([]);
    expect((await events(db, p1.id)).map((e) => e.type)).toEqual(["queued", "claimed"]);
  });

  test("counts pending_approval and publishing posts toward max_pending", async () => {
    const c = await createClient(db, { max_pending: 1 });
    const approver = await setupApprover(c.id);
    const p1 = await createPost(db, c);
    const p2 = await createPost(db, c);
    await bringToPending(db, c.id, p1.id);
    expect(await claim(c.id)).toEqual([]);

    await decide(approver, p1.id, "APPROVE"); // -> publishing, still counts
    expect(await claim(c.id)).toEqual([]);

    await as(db, service, (tx) => tx.query("select * from public.mark_publishing($1)", [p1.id]));
    await as(db, service, (tx) =>
      tx.query("select * from public.mark_posted($1, 'fb_1', 'ig_1', null, null)", [p1.id]),
    );
    const claimed = await claim(c.id);
    expect(claimed.map((p) => p.id)).toEqual([p2.id]);
  });

  test("fails posts stuck in generating for more than 15 minutes", async () => {
    const c = await createClient(db, { max_pending: 1 });
    const p1 = await createPost(db, c);
    const p2 = await createPost(db, c);
    await claim(c.id);
    await db.query("update public.posts set gen_started_at = now() - interval '16 minutes' where id = $1", [
      p1.id,
    ]);

    const claimed = await claim(c.id);
    const stuck = await getPost(db, p1.id);
    expect(stuck.status).toBe("failed");
    expect(stuck.error).toMatch(/timed out/);
    expect(claimed.map((p) => p.id)).toEqual([p2.id]);
    expect((await events(db, p1.id)).map((e) => e.type)).toEqual(["queued", "claimed", "failed"]);
  });

  test("claims nothing for an inactive client", async () => {
    const c = await createClient(db);
    await createPost(db, c);
    await db.query("update public.clients set active = false where id = $1", [c.id]);
    expect(await claim(c.id)).toEqual([]);
  });
});

describe("copy, render and pending", () => {
  test("set_copy outside generating raises invalid_state", async () => {
    const c = await createClient(db);
    const p = await createPost(db, c);
    await expect(
      as(db, service, (tx) =>
        tx.query("select * from public.set_copy($1, 'H', 'B', 'C', '#h', 'alt')", [p.id]),
      ),
    ).rejects.toThrow(/invalid_state/);
  });

  test("mark_pending needs copy and a design, and is idempotent", async () => {
    const c = await createClient(db);
    const p = await createPost(db, c);
    await claim(c.id);
    await expect(
      as(db, service, (tx) => tx.query("select * from public.mark_pending($1)", [p.id])),
    ).rejects.toThrow(/copy_missing/);

    await as(db, service, (tx) =>
      tx.query("select * from public.set_copy($1, 'H', 'B', 'C', '#h', 'alt')", [p.id]),
    );
    await expect(
      as(db, service, (tx) => tx.query("select * from public.mark_pending($1)", [p.id])),
    ).rejects.toThrow(/design_missing/);

    const pending = await bringToPending(db, c.id, p.id);
    expect(pending.status).toBe("pending_approval");
    expect(pending.pending_since).not.toBeNull();

    const before = (await events(db, p.id)).length;
    const again = await as(
      db,
      service,
      async (tx) => (await tx.query<PostRow>("select * from public.mark_pending($1)", [p.id])).rows[0],
    );
    expect(again.status).toBe("pending_approval");
    expect((await events(db, p.id)).length).toBe(before); // no-op writes no event
  });

  test("an unknown post raises post_not_found", async () => {
    await expect(
      as(db, service, (tx) =>
        tx.query("select * from public.mark_pending('00000000-0000-4000-8000-000000000000')"),
      ),
    ).rejects.toThrow(/post_not_found/);
  });
});

describe("decide_post", () => {
  test("APPROVE moves to publishing; a second tap is ignored with who decided", async () => {
    const c = await createClient(db);
    const mike = await setupApprover(c.id, "Mike");
    const ana = await setupApprover(c.id, "Ana");
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);

    expect(await decide(mike, p.id, "APPROVE")).toEqual({ action: "publish" });
    const row = await getPost(db, p.id);
    expect(row.status).toBe("publishing");
    expect(row.decided_by).toBe(mike);
    expect(row.publish_started_at).toBeNull();

    const again = await decide(mike, p.id, "APPROVE");
    expect(again.action).toBe("ignore");
    const other = await decide(ana, p.id, "REJECT");
    expect(other).toMatchObject({
      action: "ignore",
      reason: "not_pending",
      status: "publishing",
      decided_by: mike,
      decided_by_name: "Mike",
    });
    // Exactly one approved event despite three calls.
    expect((await events(db, p.id)).filter((e) => e.type === "approved")).toHaveLength(1);
  });

  test("approve with an edited caption records the edit in history", async () => {
    const c = await createClient(db);
    const mike = await setupApprover(c.id);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);

    await decide(mike, p.id, "approve", null, "  Better caption  ");
    const row = await getPost(db, p.id);
    expect(row.caption).toBe("Better caption");
    expect(row.history).toHaveLength(1);
    expect(row.history[0]).toMatchObject({
      kind: "caption_edit",
      before: "Caption",
      after: "Better caption",
    });
  });

  test("reject #1 regenerates with layout B; reject #2 scraps", async () => {
    const c = await createClient(db);
    const mike = await setupApprover(c.id);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);

    expect(await decide(mike, p.id, "REJECT", "Different headline")).toEqual({ action: "regenerate" });
    let row = await getPost(db, p.id);
    expect(row.status).toBe("generating");
    expect(row.attempt).toBe(2);
    expect(row.layout).toBe("B");
    expect(row.headline).toBeNull(); // cleared so the sweeper sees "no copy yet"
    expect(row.design_url).toBeNull();
    expect(row.history).toHaveLength(1);
    expect(row.history[0]).toMatchObject({
      kind: "rejected",
      attempt: 1,
      layout: "A",
      headline: "Fresh drains",
      note: "Different headline",
      rejected_by: mike,
    });

    // A reject tap while regenerating is ignored.
    expect((await decide(mike, p.id, "REJECT")).action).toBe("ignore");

    await bringToPending(db, c.id, p.id);
    expect(await decide(mike, p.id, "REJECT", null)).toEqual({ action: "scrap" });
    row = await getPost(db, p.id);
    expect(row.status).toBe("scrapped");
    expect(row.history).toHaveLength(2);
    expect(row.history[1]).toMatchObject({ attempt: 2, layout: "B", note: null });

    expect((await events(db, p.id)).map((e) => e.type)).toEqual([
      "queued",
      "claimed",
      "copy_written",
      "rendered",
      "pending_approval",
      "rejected",
      "regenerating",
      "copy_written",
      "rendered",
      "pending_approval",
      "rejected",
      "scrapped",
    ]);
  });

  test("max_attempts = 1 scraps on the first reject", async () => {
    const c = await createClient(db, { max_attempts: 1 });
    const mike = await setupApprover(c.id);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);
    expect(await decide(mike, p.id, "REJECT")).toEqual({ action: "scrap" });
  });

  test("scrapping frees a slot so the next queued post can be claimed", async () => {
    const c = await createClient(db, { max_pending: 1, max_attempts: 1 });
    const mike = await setupApprover(c.id);
    const p1 = await createPost(db, c);
    const p2 = await createPost(db, c);
    await bringToPending(db, c.id, p1.id);
    expect(await claim(c.id)).toEqual([]);
    await decide(mike, p1.id, "REJECT");
    expect((await claim(c.id)).map((p) => p.id)).toEqual([p2.id]);
  });

  test("rejects an invalid decision and over-long notes", async () => {
    const c = await createClient(db);
    const mike = await setupApprover(c.id);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);
    await expect(decide(mike, p.id, "MAYBE")).rejects.toThrow(/invalid_decision/);
    await expect(decide(mike, p.id, "REJECT", "x".repeat(1001))).rejects.toThrow(/invalid_input/);
  });

  test("a logged-in user cannot act as someone else via p_user", async () => {
    const a = await createClient(db);
    const b = await createClient(db);
    const approverA = await setupApprover(a.id);
    const outsider = await setupApprover(b.id);
    const p = await createPost(db, a);
    await bringToPending(db, a.id, p.id);

    // outsider passes approverA's id as p_user; auth.uid() wins, so it's forbidden.
    await expect(
      as(db, user(outsider), (tx) =>
        tx.query("select public.decide_post($1, $2, 'APPROVE', null, null)", [p.id, approverA]),
      ),
    ).rejects.toThrow(/forbidden/);
    expect((await getPost(db, p.id)).status).toBe("pending_approval");
  });

  test("service role can decide on a user's behalf, but still checks membership", async () => {
    const c = await createClient(db);
    const mike = await setupApprover(c.id);
    const stranger = await createUser(db);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);

    await expect(
      as(db, service, (tx) =>
        tx.query("select public.decide_post($1, $2, 'APPROVE', null, null)", [p.id, stranger]),
      ),
    ).rejects.toThrow(/forbidden/);
    const r = await as(db, service, (tx) =>
      tx.query<{ decide_post: unknown }>("select public.decide_post($1, $2, 'APPROVE', null, null)", [
        p.id,
        mike,
      ]),
    );
    expect(r.rows[0].decide_post).toEqual({ action: "publish" });
  });

  test("a platform admin can decide for any client", async () => {
    const c = await createClient(db);
    const admin = await createUser(db);
    await addMember(db, admin, null, "admin", "Acero Admin");
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);
    expect(await decide(admin, p.id, "APPROVE")).toEqual({ action: "publish" });
  });
});

describe("publishing", () => {
  async function toPublishing(): Promise<{ c: Awaited<ReturnType<typeof createClient>>; p: PostRow }> {
    const c = await createClient(db);
    const mike = await setupApprover(c.id);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);
    await decide(mike, p.id, "APPROVE");
    return { c, p };
  }

  test("mark_publishing returns the row only to the first caller", async () => {
    const { p } = await toPublishing();
    const first = await as(
      db,
      service,
      async (tx) => (await tx.query("select * from public.mark_publishing($1)", [p.id])).rows,
    );
    const second = await as(
      db,
      service,
      async (tx) => (await tx.query("select * from public.mark_publishing($1)", [p.id])).rows,
    );
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
  });

  test("mark_posted records partial failures and is idempotent", async () => {
    const { p } = await toPublishing();
    await as(db, service, (tx) => tx.query("select * from public.mark_publishing($1)", [p.id]));
    await as(db, service, (tx) =>
      tx.query(
        "select * from public.mark_posted($1, 'fb_123', null, 'https://facebook.test/1', null, 'Instagram: token expired')",
        [p.id],
      ),
    );
    let row = await getPost(db, p.id);
    expect(row.status).toBe("posted");
    expect(row.fb_post_id).toBe("fb_123");
    expect(row.ig_media_id).toBeNull();
    expect(row.error).toMatch(/Instagram/);

    await as(db, service, (tx) =>
      tx.query("select * from public.mark_posted($1, 'other', 'other', null, null)", [p.id]),
    );
    row = await getPost(db, p.id);
    expect(row.fb_post_id).toBe("fb_123"); // unchanged
  });

  test("mark_posted needs at least one platform id", async () => {
    const { p } = await toPublishing();
    await expect(
      as(db, service, (tx) =>
        tx.query("select * from public.mark_posted($1, null, null, null, null)", [p.id]),
      ),
    ).rejects.toThrow(/invalid_input/);
  });

  test("retry after a publish failure goes back to publishing", async () => {
    const { p } = await toPublishing();
    await as(db, service, (tx) => tx.query("select * from public.mark_publishing($1)", [p.id]));
    await as(db, service, (tx) => tx.query("select * from public.mark_failed($1, 'Meta 500')", [p.id]));
    expect((await getPost(db, p.id)).status).toBe("failed");

    const r = await as(db, service, (tx) =>
      tx.query<{ retry_post: { action: string } }>("select public.retry_post($1, 'system')", [p.id]),
    );
    expect(r.rows[0].retry_post.action).toBe("publish");
    const row = await getPost(db, p.id);
    expect(row.status).toBe("publishing");
    expect(row.publish_started_at).toBeNull();
    expect(row.headline).toBe("Fresh drains"); // approved copy kept
  });
});

describe("admin actions, reminders and auto-scrap", () => {
  test("retry after a generation failure keeps the attempt and clears copy", async () => {
    const c = await createClient(db);
    const p = await createPost(db, c);
    await claim(c.id);
    await as(db, service, (tx) => tx.query("select * from public.mark_failed($1, 'OpenAI down')", [p.id]));
    const r = await as(db, service, (tx) =>
      tx.query<{ retry_post: { action: string } }>("select public.retry_post($1, 'system')", [p.id]),
    );
    expect(r.rows[0].retry_post.action).toBe("regenerate");
    const row = await getPost(db, p.id);
    expect(row.status).toBe("generating");
    expect(row.attempt).toBe(1);
  });

  test("requeue resets to attempt 0; force_scrap refuses publishing posts", async () => {
    const c = await createClient(db, { max_attempts: 1 });
    const mike = await setupApprover(c.id);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);
    await decide(mike, p.id, "REJECT", "Wrong photo");

    await as(db, service, (tx) => tx.query("select * from public.requeue_post($1, 'system')", [p.id]));
    let row = await getPost(db, p.id);
    expect(row.status).toBe("queued");
    expect(row.attempt).toBe(0);
    expect(row.history).toHaveLength(1); // history kept

    await bringToPending(db, c.id, p.id);
    await decide(mike, p.id, "APPROVE");
    await expect(
      as(db, service, (tx) => tx.query("select * from public.force_scrap($1, 'x', 'system')", [p.id])),
    ).rejects.toThrow(/invalid_state/);

    const q = await createPost(db, c);
    await as(db, service, (tx) => tx.query("select * from public.force_scrap($1, 'dupe', 'system')", [q.id]));
    row = await getPost(db, q.id);
    expect(row.status).toBe("scrapped");
  });

  test("mark_reminded fires once per pending period", async () => {
    const c = await createClient(db);
    const p = await createPost(db, c);
    await bringToPending(db, c.id, p.id);
    const first = await as(
      db,
      service,
      async (tx) => (await tx.query("select * from public.mark_reminded($1)", [p.id])).rows,
    );
    const second = await as(
      db,
      service,
      async (tx) => (await tx.query("select * from public.mark_reminded($1)", [p.id])).rows,
    );
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
  });

  test("auto_scrap_stale scraps only posts pending longer than auto_scrap_hours", async () => {
    const c = await createClient(db, { auto_scrap_hours: 72 });
    const old = await createPost(db, c);
    const fresh = await createPost(db, c);
    await bringToPending(db, c.id, old.id);
    await bringToPending(db, c.id, fresh.id);
    await db.query("update public.posts set pending_since = now() - interval '73 hours' where id = $1", [
      old.id,
    ]);

    const scrapped = await as(
      db,
      service,
      async (tx) => (await tx.query<PostRow>("select * from public.auto_scrap_stale($1)", [c.id])).rows,
    );
    expect(scrapped.map((p) => p.id)).toEqual([old.id]);
    expect((await getPost(db, fresh.id)).status).toBe("pending_approval");
    expect((await events(db, old.id)).at(-1)?.type).toBe("auto_scrapped");
  });
});

describe("rate_limit_hit", () => {
  test("allows up to the limit within a window, then blocks", async () => {
    const hit = () =>
      as(
        db,
        service,
        async (tx) =>
          (await tx.query<{ rate_limit_hit: boolean }>("select public.rate_limit_hit('pin:1.2.3.4', 3, 900)"))
            .rows[0].rate_limit_hit,
      );
    expect([await hit(), await hit(), await hit(), await hit()]).toEqual([true, true, true, false]);
    await db.query(
      "update public.rate_limits set window_start = now() - interval '901 seconds' where key = 'pin:1.2.3.4'",
    );
    expect(await hit()).toBe(true);
  });
});

describe("post_events", () => {
  test("is append-only", async () => {
    const c = await createClient(db);
    const p = await createPost(db, c);
    await expect(
      db.query("update public.post_events set type = 'x' where post_id = $1", [p.id]),
    ).rejects.toThrow(/append-only/);
  });
});
