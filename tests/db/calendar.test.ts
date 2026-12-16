import { beforeAll, describe, expect, test } from "vitest";
import {
  addMember,
  as,
  createClient,
  createDb,
  createPost,
  createUser,
  getPost,
  service,
  user,
  type Db,
} from "./harness";

let db: Db;
beforeAll(async () => {
  db = await createDb();
});

type Cal = { id: string; client_id: string; status: string; attempt: number; feedback_note: string | null };
type Item = { id: string; status: string; topic: string; headline: string | null; post_id: string | null };
type Post = {
  id: string;
  status: string;
  source: string;
  scheduled_for: string | null;
  image_attempt: number | null;
  photo_path: string;
  attempt: number;
  publish_started_at: string | null;
};

const svc = <T>(sql: string, params: unknown[]) =>
  as(db, service, async (tx) => (await tx.query<T>(sql, params)).rows);

const future = (days: number) => new Date(Date.now() + days * 86400_000).toISOString();
const ITEMS = [
  {
    scheduled_for: future(5),
    kind: "seasonal",
    topic: "Frozen pipes",
    headline: "Keep pipes warm",
    badge: "Winter Tip",
    city: "Plano",
    image_brief: "Pipe with insulation",
  },
  {
    scheduled_for: future(8),
    kind: "tip",
    topic: "Water heater flush",
    headline: "Flush it yearly",
    badge: "Tip",
    city: "Plano",
    image_brief: "Water heater",
  },
];

async function setup() {
  const c = await createClient(db, { max_pending: 1 });
  const approver = await createUser(db);
  await addMember(db, approver, c.id, "approver", "Mike");
  const [cal] = await svc<Cal>("select * from public.start_calendar($1, $2)", [c.id, "2027-01-01"]);
  return { c, approver, cal };
}

const decide = (userId: string, calId: string, action: string, note: string | null, items: unknown[] = []) =>
  as(db, user(userId), async (tx) => {
    const r = await tx.query<{ decide_calendar: Record<string, unknown> }>(
      "select public.decide_calendar($1, $2, $3, $4, $5)",
      [calId, userId, action, note, JSON.stringify(items)],
    );
    return r.rows[0].decide_calendar;
  });

describe("content calendar (D90)", () => {
  test("one calendar per client per month; save → pending; approvers can read it", async () => {
    const { c, approver, cal } = await setup();
    expect(cal.status).toBe("generating");
    const [again] = await svc<Cal>("select * from public.start_calendar($1, $2)", [c.id, "2027-01-15"]);
    expect(again.id).toBe(cal.id);

    const [saved] = await svc<Cal>("select * from public.save_calendar($1, $2, $3)", [
      cal.id,
      "Research summary",
      JSON.stringify(ITEMS),
    ]);
    expect(saved.status).toBe("pending_approval");
    const seen = await as(
      db,
      user(approver),
      async (tx) =>
        (
          await tx.query<Item>(
            "select * from public.calendar_items where calendar_id = $1 order by position",
            [cal.id],
          )
        ).rows,
    );
    expect(seen.map((i) => i.topic)).toEqual(["Frozen pipes", "Water heater flush"]);
    const stranger = await createUser(db);
    const hidden = await as(
      db,
      user(stranger),
      async (tx) => (await tx.query("select id from public.content_calendars where id = $1", [cal.id])).rows,
    );
    expect(hidden).toEqual([]);
  });

  test("REDO keeps the note and starts again; APPROVE applies edits and removals", async () => {
    const { c, approver, cal } = await setup();
    await svc("select * from public.save_calendar($1, 'x', $2)", [cal.id, JSON.stringify(ITEMS)]);
    expect(await decide(approver, cal.id, "REDO", "More about drains")).toMatchObject({ action: "redo" });
    const [redo] = await svc<Cal>("select * from public.content_calendars where id = $1", [cal.id]);
    expect(redo).toMatchObject({ status: "generating", attempt: 2, feedback_note: "More about drains" });

    await svc("select * from public.save_calendar($1, 'x', $2)", [cal.id, JSON.stringify(ITEMS)]);
    const items = await svc<Item>(
      "select * from public.calendar_items where calendar_id = $1 order by position",
      [cal.id],
    );
    await expect(
      decide(
        approver,
        cal.id,
        "APPROVE",
        null,
        items.map((i) => ({ id: i.id, removed: true })),
      ),
    ).rejects.toThrow(/keep at least one/);
    const res = await decide(approver, cal.id, "APPROVE", null, [
      { id: items[0].id, headline: "Stop frozen pipes" },
      { id: items[1].id, removed: true },
    ]);
    expect(res).toMatchObject({ action: "approved", planned: 1 });
    const after = await svc<Item>(
      "select * from public.calendar_items where calendar_id = $1 order by position",
      [cal.id],
    );
    expect(after.map((i) => [i.status, i.headline])).toEqual([
      ["planned", "Stop frozen pipes"],
      ["removed", "Flush it yearly"],
    ]);
    expect(c.id).toBeTruthy();
  });

  test("a planned item becomes a calendar post that skips the tech queue and the daily limit", async () => {
    const { c, approver, cal } = await setup();
    await db.query("update public.clients set max_posts_per_day = 1 where id = $1", [c.id]);
    await svc("select * from public.save_calendar($1, 'x', $2)", [cal.id, JSON.stringify(ITEMS)]);
    await decide(approver, cal.id, "APPROVE", null);
    const [item] = await svc<Item>(
      "select * from public.calendar_items where calendar_id = $1 order by position",
      [cal.id],
    );

    const [post] = await svc<Post>("select * from public.create_calendar_post($1, $2, 'A frozen pipe')", [
      item.id,
      `uploads/test/calendar/${item.id}-v1.png`,
    ]);
    expect(post).toMatchObject({ status: "generating", source: "calendar", image_attempt: null });
    expect(new Date(post.scheduled_for!).toISOString()).toBe(new Date(ITEMS[0].scheduled_for).toISOString());
    const [again] = await svc<Post>("select * from public.create_calendar_post($1, 'x', 'y')", [item.id]);
    expect(again.id).toBe(post.id);

    // It doesn't take the (single) review slot from a technician's photo.
    const techPost = await createPost(db, c);
    const claimed = await svc<{ id: string }>("select id from public.claim_next_posts($1)", [c.id]);
    expect(claimed.map((r) => r.id)).toEqual([techPost.id]);

    const [img] = await svc<Post>("select * from public.set_post_image($1, $2)", [
      post.id,
      "uploads/test/calendar/new.png",
    ]);
    expect(img).toMatchObject({ image_attempt: 1, photo_path: "uploads/test/calendar/new.png" });

    // Approved: waits for its date even though the daily limit has room…
    await svc("select * from public.set_copy($1, 'H', 'Tip', 'Caption', '#a', 'Alt')", [post.id]);
    await svc("select * from public.mark_rendered($1, 'x.jpg', 'https://e.test/x.jpg')", [post.id]);
    await svc("select * from public.mark_pending($1)", [post.id]);
    await decide(approver, cal.id, "APPROVE", null); // ignored: calendar already approved
    await as(db, user(approver), (tx) =>
      tx.query("select public.decide_post($1, $2, 'APPROVE')", [post.id, approver]),
    );
    const [wait] = await svc<{ publish_slot: { state: string } }>("select public.publish_slot($1)", [
      post.id,
    ]);
    expect(wait.publish_slot.state).toBe("wait");

    // …and on its date goes out without using the daily limit.
    await db.query("update public.posts set scheduled_for = now() - interval '1 minute' where id = $1", [
      post.id,
    ]);
    const [go] = await svc<{ publish_slot: { state: string } }>("select public.publish_slot($1)", [post.id]);
    expect(go.publish_slot.state).toBe("go");
    expect((await getPost(db, post.id)).publish_started_at).not.toBeNull();
  });

  test("a failed calendar can be restarted", async () => {
    const { c, cal } = await setup();
    await svc("select * from public.fail_calendar($1, 'AI error')", [cal.id]);
    const [kept] = await svc<Cal>("select * from public.start_calendar($1, $2)", [c.id, "2027-01-01"]);
    expect(kept.status).toBe("failed");
    const [restarted] = await svc<Cal>("select * from public.start_calendar($1, $2, true)", [
      c.id,
      "2027-01-01",
    ]);
    expect(restarted.status).toBe("generating");
  });
});
