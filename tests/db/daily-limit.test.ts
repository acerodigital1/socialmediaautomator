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

type Slot = { state: "go" | "wait" | "skip"; scheduled_for?: string };

const slot = (postId: string) =>
  as(db, service, async (tx) => {
    const r = await tx.query<{ publish_slot: Slot }>("select public.publish_slot($1)", [postId]);
    return r.rows[0].publish_slot;
  });

const approve = (userId: string, postId: string) =>
  as(db, user(userId), (tx) => tx.query("select public.decide_post($1, $2, 'APPROVE')", [postId, userId]));

/** A client with a daily limit and an approver, plus `n` approved posts (oldest first). */
async function setup(n: number, limit: number | null, hour = 9) {
  const c = await createClient(db, { max_pending: 10 });
  await db.query(
    "update public.clients set max_posts_per_day = $2, publish_from_hour = $3, timezone = 'America/Chicago' where id = $1",
    [c.id, limit, hour],
  );
  const approver = await createUser(db);
  await addMember(db, approver, c.id, "approver", "Mike");
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push((await createPost(db, c)).id);
  for (const id of ids) {
    await bringToPending(db, c.id, id);
    await approve(approver, id);
  }
  return { c, ids };
}

/** Local (America/Chicago) date + hour of a timestamp. */
async function local(ts: string): Promise<{ day: string; hour: number; daysFromToday: number }> {
  const r = await db.query<{ day: string; hour: number; diff: number }>(
    `select to_char($1::timestamptz at time zone 'America/Chicago', 'YYYY-MM-DD') as day,
            extract(hour from $1::timestamptz at time zone 'America/Chicago')::int as hour,
            (($1::timestamptz at time zone 'America/Chicago')::date
              - (now() at time zone 'America/Chicago')::date) as diff`,
    [ts],
  );
  return { day: r.rows[0].day, hour: r.rows[0].hour, daysFromToday: r.rows[0].diff };
}

describe("daily post limit (publish_slot)", () => {
  test("no limit: every approved post goes", async () => {
    const { ids } = await setup(3, null);
    for (const id of ids) expect((await slot(id)).state).toBe("go");
  });

  test("limit 1: first goes, the rest are scheduled one per day at the client's hour, in order", async () => {
    const { ids } = await setup(3, 1, 9);
    expect((await slot(ids[0])).state).toBe("go");

    const second = await slot(ids[1]);
    const third = await slot(ids[2]);
    expect(second.state).toBe("wait");
    expect(third.state).toBe("wait");
    expect(await local(second.scheduled_for!)).toMatchObject({ hour: 9, daysFromToday: 1 });
    expect(await local(third.scheduled_for!)).toMatchObject({ hour: 9, daysFromToday: 2 });

    const p2 = await getPost(db, ids[1]);
    expect(p2.status).toBe("publishing");
    expect(p2.publish_started_at).toBeNull();
    expect((await events(db, ids[1])).map((e) => e.type)).toContain("scheduled");

    // Asking again changes nothing and logs nothing new.
    const before = (await events(db, ids[1])).length;
    expect((await slot(ids[1])).scheduled_for).toBe(second.scheduled_for);
    expect((await events(db, ids[1])).length).toBe(before);
  });

  test("the next day: the oldest held post goes at its time, the next one keeps waiting", async () => {
    const { ids } = await setup(3, 1, 9);
    await slot(ids[0]);
    await slot(ids[1]);
    await slot(ids[2]);
    // Pretend a day has passed: yesterday's post started yesterday, #2's time has come.
    await db.query("update public.posts set publish_started_at = now() - interval '1 day' where id = $1", [
      ids[0],
    ]);
    await db.query("update public.posts set scheduled_for = now() - interval '1 minute' where id = $1", [
      ids[1],
    ]);

    expect((await slot(ids[1])).state).toBe("go");
    const third = await slot(ids[2]);
    expect(third.state).toBe("wait");
    expect((await local(third.scheduled_for!)).daysFromToday).toBe(1);
  });

  test("a held post isn't released before its time even when today's slot is free", async () => {
    const { ids } = await setup(2, 1, 9);
    await slot(ids[0]);
    await slot(ids[1]);
    await db.query("update public.posts set publish_started_at = now() - interval '1 day' where id = $1", [
      ids[0],
    ]);
    await db.query("update public.posts set scheduled_for = now() + interval '2 hours' where id = $1", [
      ids[1],
    ]);
    expect((await slot(ids[1])).state).toBe("wait");
  });

  test("limit 2: two go today, the third tomorrow", async () => {
    const { ids } = await setup(3, 2);
    expect((await slot(ids[0])).state).toBe("go");
    expect((await slot(ids[1])).state).toBe("go");
    const third = await slot(ids[2]);
    expect(third.state).toBe("wait");
    expect((await local(third.scheduled_for!)).daysFromToday).toBe(1);
  });

  test("a post already started, or not approved, is skipped", async () => {
    const { ids } = await setup(1, 1);
    expect((await slot(ids[0])).state).toBe("go");
    expect((await slot(ids[0])).state).toBe("skip");
  });

  test("held posts don't take review slots", async () => {
    const c = await createClient(db, { max_pending: 1 });
    await db.query("update public.clients set max_posts_per_day = 1 where id = $1", [c.id]);
    const approver = await createUser(db);
    await addMember(db, approver, c.id, "approver", "Mike");
    const a = (await createPost(db, c)).id;
    const b = (await createPost(db, c)).id;
    const d = (await createPost(db, c)).id;
    // max_pending 1: a is reviewed, approved and posted; then b is reviewed, approved and held.
    await bringToPending(db, c.id, a);
    await approve(approver, a);
    expect((await slot(a)).state).toBe("go");
    await as(db, service, (tx) =>
      tx.query("select * from public.mark_posted($1, 'fb1', null, null, null)", [a]),
    );
    await bringToPending(db, c.id, b);
    await approve(approver, b);
    expect((await slot(b)).state).toBe("wait");
    // a went out today, b is held. The free slot goes to d.
    expect((await getPost(db, b)).scheduled_for).not.toBeNull();
    await as(db, service, (tx) => tx.query("select * from public.claim_next_posts($1)", [c.id]));
    expect((await getPost(db, d)).status).toBe("generating");
  });
});
