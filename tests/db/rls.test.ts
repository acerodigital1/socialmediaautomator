import { beforeAll, describe, expect, test } from "vitest";
import {
  addMember,
  anon,
  as,
  bringToPending,
  createClient,
  createDb,
  createPost,
  createUser,
  service,
  user,
  type Db,
} from "./harness";

let db: Db;
let clientA: Awaited<ReturnType<typeof createClient>>;
let clientB: Awaited<ReturnType<typeof createClient>>;
let approverA: string;
let approverB: string;
let platformAdmin: string;
let postA: string;
let postB: string;

const PUBLIC_TABLES = [
  "clients",
  "client_secrets",
  "tech_secrets",
  "app_settings",
  "content_calendars",
  "calendar_items",
  "members",
  "techs",
  "posts",
  "post_events",
  "push_subscriptions",
  "platform_status",
  "template_history",
  "rate_limits",
];

beforeAll(async () => {
  db = await createDb();
  clientA = await createClient(db);
  clientB = await createClient(db);
  approverA = await createUser(db);
  approverB = await createUser(db);
  platformAdmin = await createUser(db);
  await addMember(db, approverA, clientA.id, "approver", "Approver A");
  await addMember(db, approverB, clientB.id, "approver", "Approver B");
  await addMember(db, platformAdmin, null, "admin", "Acero Admin");
  postA = (await createPost(db, clientA)).id;
  postB = (await createPost(db, clientB)).id;
  await db.query(
    "insert into public.client_secrets (client_id, meta_page_token) values ($1, 'SECRET')",
    [clientA.id],
  );
  await db.query(
    "insert into public.platform_status (client_id, platform) values ($1, 'facebook'), ($2, 'facebook')",
    [clientA.id, clientB.id],
  );
  await db.query(
    `insert into public.push_subscriptions (client_id, user_id, endpoint, p256dh, auth)
     values ($1, $2, 'https://push.test/a', 'k', 'a'), ($3, $4, 'https://push.test/b', 'k', 'a')`,
    [clientA.id, approverA, clientB.id, approverB],
  );
});

async function ids(actor: Parameters<typeof as>[1], sql: string): Promise<string[]> {
  return as(db, actor, async (tx) => (await tx.query<{ id: string }>(sql)).rows.map((r) => r.id));
}

describe("schema hygiene", () => {
  test("RLS is enabled on every public table", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`,
    );
    expect(r.rows.map((x) => x.relname).sort()).toEqual([...PUBLIC_TABLES].sort());
    for (const row of r.rows) expect(row.relrowsecurity, row.relname).toBe(true);
  });

  test("secrets, app_settings and rate_limits have no policies", async () => {
    const r = await db.query<{ tablename: string }>(
      "select tablename from pg_policies where schemaname = 'public' and tablename in ('client_secrets', 'tech_secrets', 'app_settings', 'rate_limits')",
    );
    expect(r.rows).toEqual([]);
  });

  test("seed created the atp client with platform rows", async () => {
    const r = await db.query<{ n: number }>(
      "select count(*)::int as n from public.platform_status ps join public.clients c on c.id = ps.client_id where c.slug = 'atp'",
    );
    expect(r.rows[0].n).toBe(3);
  });

  test("storage buckets exist with the right visibility", async () => {
    const r = await db.query<{ id: string; public: boolean }>(
      "select id, public from storage.buckets order by id",
    );
    expect(r.rows).toEqual([
      { id: "brand", public: false },
      { id: "designs", public: true },
      { id: "uploads", public: false },
    ]);
  });
});

describe("cross-client isolation", () => {
  test("an approver of client A sees only client A", async () => {
    expect(await ids(user(approverA), "select id from public.clients")).toEqual([clientA.id]);
    expect(await ids(user(approverA), "select id from public.posts")).toEqual([postA]);
    expect(await ids(user(approverA), "select post_id as id from public.post_events")).toEqual([postA]);
    expect(await ids(user(approverA), "select client_id as id from public.platform_status")).toEqual([
      clientA.id,
    ]);
    expect(await ids(user(approverA), "select client_id as id from public.techs")).toEqual([clientA.id]);
  });

  test("an approver of client B cannot see client A's post by id", async () => {
    expect(await ids(user(approverB), `select id from public.posts where id = '${postA}'`)).toEqual([]);
    expect(await ids(user(approverB), "select id from public.posts")).toEqual([postB]);
  });

  test("an approver cannot decide on another client's post", async () => {
    await bringToPending(db, clientA.id, postA);
    await expect(
      as(db, user(approverB), (tx) =>
        tx.query("select public.decide_post($1, null, 'APPROVE', null, null)", [postA]),
      ),
    ).rejects.toThrow(/forbidden/);
  });

  test("push subscriptions are visible only to their owner", async () => {
    expect(await ids(user(approverA), "select client_id as id from public.push_subscriptions")).toEqual([
      clientA.id,
    ]);
  });

  test("members: approvers see their own client's members, not other clients'", async () => {
    const r = await as(db, user(approverA), async (tx) =>
      (await tx.query<{ user_id: string }>("select user_id from public.members")).rows.map((x) => x.user_id),
    );
    expect(r).toContain(approverA);
    expect(r).not.toContain(approverB);
  });

  test("a platform admin sees every client", async () => {
    const seen = await ids(user(platformAdmin), "select id from public.clients");
    expect(seen).toEqual(expect.arrayContaining([clientA.id, clientB.id]));
  });

  test("a logged-in user with no membership sees nothing", async () => {
    const nobody = await createUser(db);
    expect(await ids(user(nobody), "select id from public.clients")).toEqual([]);
    expect(await ids(user(nobody), "select id from public.posts")).toEqual([]);
  });
});

describe("secrets and write protection", () => {
  test("authenticated users and admins cannot read client_secrets", async () => {
    await expect(ids(user(approverA), "select client_id as id from public.client_secrets")).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      ids(user(platformAdmin), "select client_id as id from public.client_secrets"),
    ).rejects.toThrow(/permission denied/);
  });

  test("authenticated users and admins cannot read tech_secrets or app_settings", async () => {
    for (const who of [approverA, platformAdmin]) {
      await expect(ids(user(who), "select tech_id as id from public.tech_secrets")).rejects.toThrow(
        /permission denied/,
      );
      await expect(ids(user(who), "select key as id from public.app_settings")).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  test("service role can read client_secrets", async () => {
    expect(await ids(service, "select client_id as id from public.client_secrets")).toContain(clientA.id);
  });

  test("anon can read nothing", async () => {
    for (const t of PUBLIC_TABLES) {
      await expect(ids(anon, `select 1 as id from public.${t}`), t).rejects.toThrow(/permission denied/);
    }
  });

  test("authenticated users cannot write posts directly", async () => {
    await expect(
      as(db, user(approverA), (tx) =>
        tx.query("update public.posts set status = 'posted' where id = $1", [postA]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(db, user(platformAdmin), (tx) => tx.query("delete from public.posts where id = $1", [postA])),
    ).rejects.toThrow(/permission denied/);
  });

  test("authenticated and anon cannot call service-only RPCs", async () => {
    const calls = [
      `select * from public.claim_next_posts('${clientA.id}')`,
      `select * from public.mark_posted('${postA}', 'x', 'y', null, null)`,
      `select * from public.mark_failed('${postA}', 'x')`,
      `select * from public.retry_post('${postA}', 'system')`,
      `select public.rate_limit_hit('k', 1, 1)`,
      `select * from public.create_post('${clientA.id}', null, 'a', 'b', 'c', 'd')`,
    ];
    for (const sql of calls) {
      await expect(
        as(db, user(approverA), (tx) => tx.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
      await expect(
        as(db, anon, (tx) => tx.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
    }
  });

  test("anon cannot call decide_post", async () => {
    await expect(
      as(db, anon, (tx) =>
        tx.query("select public.decide_post($1, $2, 'APPROVE', null, null)", [postA, approverA]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
