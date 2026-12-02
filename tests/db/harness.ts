import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const migrationsDir = join(root, "supabase", "migrations");

export type Db = PGlite;
export type Tx = Transaction;

/** A fresh in-memory Postgres with the Supabase stub, every migration and the seed applied. */
export async function createDb(): Promise<Db> {
  const db = new PGlite();
  await db.exec(readFileSync(join(import.meta.dirname, "supabase-stub.sql"), "utf8"));
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    try {
      await db.exec(readFileSync(join(migrationsDir, file), "utf8"));
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
  }
  await db.exec(readFileSync(join(root, "supabase", "seed.sql"), "utf8"));
  return db;
}

export type Actor = { role: "service_role" } | { role: "anon" } | { role: "authenticated"; userId: string };

/** Run `fn` inside a transaction as an API role, the way PostgREST would. */
export async function as<T>(db: Db, actor: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const claims =
      actor.role === "authenticated" ? { sub: actor.userId, role: "authenticated" } : { role: actor.role };
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await tx.exec(`set local role ${actor.role}`);
    return fn(tx);
  });
}

export const service: Actor = { role: "service_role" };
export const anon: Actor = { role: "anon" };
export const user = (userId: string): Actor => ({ role: "authenticated", userId });

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export async function createUser(db: Db, email?: string): Promise<string> {
  const res = await db.query<{ id: string }>("insert into auth.users (email) values ($1) returning id", [
    email ?? `user-${unique()}@test.local`,
  ]);
  return res.rows[0].id;
}

export async function createClient(
  db: Db,
  overrides: Partial<{ max_pending: number; max_attempts: number; auto_scrap_hours: number }> = {},
): Promise<{ id: string; slug: string; techId: string }> {
  const slug = `c-${unique()}`;
  const res = await db.query<{ id: string }>(
    `insert into public.clients (slug, name, max_pending, max_attempts, auto_scrap_hours)
     values ($1, $2, $3, $4, $5) returning id`,
    [
      slug,
      `Client ${slug}`,
      overrides.max_pending ?? 3,
      overrides.max_attempts ?? 2,
      overrides.auto_scrap_hours ?? 72,
    ],
  );
  const id = res.rows[0].id;
  const tech = await db.query<{ id: string }>(
    "insert into public.techs (client_id, name) values ($1, 'Sam') returning id",
    [id],
  );
  return { id, slug, techId: tech.rows[0].id };
}

export async function addMember(
  db: Db,
  userId: string,
  clientId: string | null,
  role: "admin" | "approver",
  displayName?: string,
): Promise<void> {
  await db.query(
    "insert into public.members (user_id, client_id, role, display_name) values ($1, $2, $3, $4)",
    [userId, clientId, role, displayName ?? null],
  );
}

export type PostRow = {
  id: string;
  client_id: string;
  status: string;
  attempt: number;
  layout: "A" | "B";
  headline: string | null;
  badge: string | null;
  caption: string | null;
  design_url: string | null;
  history: Array<Record<string, unknown>>;
  error: string | null;
  decided_by: string | null;
  publish_started_at: string | null;
  scheduled_for: string | null;
  pending_since: string | null;
  reminded_at: string | null;
  fb_post_id: string | null;
  ig_media_id: string | null;
};

export async function createPost(
  db: Db,
  client: { id: string; techId: string },
  city = "Springfield",
): Promise<PostRow> {
  return as(db, service, async (tx) => {
    const res = await tx.query<PostRow>(
      "select * from public.create_post($1, $2, 'Drain Cleaning', 'Drain Cleaning', $3, $4)",
      [client.id, client.techId, city, `uploads/test/${unique()}.jpg`],
    );
    return res.rows[0];
  });
}

export async function getPost(db: Db, id: string): Promise<PostRow> {
  const res = await db.query<PostRow>("select * from public.posts where id = $1", [id]);
  return res.rows[0];
}

export async function events(db: Db, postId: string): Promise<Array<{ type: string; actor: string }>> {
  const res = await db.query<{ type: string; actor: string }>(
    "select type, actor from public.post_events where post_id = $1 order by seq",
    [postId],
  );
  return res.rows;
}

/** Service-role helper: claim -> set_copy -> mark_rendered -> mark_pending. */
export async function bringToPending(db: Db, clientId: string, postId: string): Promise<PostRow> {
  return as(db, service, async (tx) => {
    const p = await tx.query<PostRow>("select * from public.posts where id = $1", [postId]);
    if (p.rows[0].status === "queued") {
      await tx.query("select * from public.claim_next_posts($1)", [clientId]);
    }
    await tx.query(
      "select * from public.set_copy($1, 'Fresh drains', 'Drain Cleaning', 'Caption', '#a #b', 'Alt')",
      [postId],
    );
    await tx.query("select * from public.mark_rendered($1, $2, $3)", [
      postId,
      `test/${postId}.jpg`,
      `https://example.test/designs/test/${postId}.jpg`,
    ]);
    const res = await tx.query<PostRow>("select * from public.mark_pending($1)", [postId]);
    return res.rows[0];
  });
}
