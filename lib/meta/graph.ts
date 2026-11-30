import "server-only";

/** Small Graph API helpers. Tokens always go in the Authorization header, never the URL. */

export type GraphResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

export function graphVersion(): string {
  return process.env.META_GRAPH_VERSION ?? "v26.0";
}

export async function graphGet<T>(
  path: string,
  token: string,
  params: Record<string, string> = {},
  fetchImpl: typeof fetch = fetch,
): Promise<GraphResult<T>> {
  const url = new URL(`https://graph.facebook.com/${graphVersion()}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, status: 0, message: "Couldn't reach Facebook." };
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body) {
    return {
      ok: false,
      status: res.status,
      message: body?.error?.message ?? `Facebook answered ${res.status}.`,
    };
  }
  return { ok: true, data: body };
}

/** The Page access token (needed to post as the Page), from the system-user token. */
export async function getPageToken(
  pageId: string,
  systemToken: string,
  fetchImpl?: typeof fetch,
): Promise<GraphResult<string>> {
  const r = await graphGet<{ access_token?: string }>(
    pageId,
    systemToken,
    { fields: "access_token" },
    fetchImpl,
  );
  if (!r.ok) return r;
  if (!r.data.access_token) {
    return {
      ok: false,
      status: 403,
      message: "The token can't act as this Page. Check the Page is assigned to the system user.",
    };
  }
  return { ok: true, data: r.data.access_token };
}

export type LastPost = { at: string | null; url: string | null };

/** The Page's latest post (published by anyone, not just this app). */
export async function lastFacebookPost(
  pageId: string,
  pageToken: string,
  fetchImpl?: typeof fetch,
): Promise<GraphResult<LastPost>> {
  const r = await graphGet<{ data?: { created_time?: string; permalink_url?: string }[] }>(
    `${pageId}/posts`,
    pageToken,
    { fields: "created_time,permalink_url", limit: "1" },
    fetchImpl,
  );
  if (!r.ok) return r;
  const p = r.data.data?.[0];
  return { ok: true, data: { at: p?.created_time ?? null, url: p?.permalink_url ?? null } };
}

/** The Instagram account's latest media. */
export async function lastInstagramPost(
  igUserId: string,
  token: string,
  fetchImpl?: typeof fetch,
): Promise<GraphResult<LastPost>> {
  const r = await graphGet<{ data?: { timestamp?: string; permalink?: string }[] }>(
    `${igUserId}/media`,
    token,
    { fields: "timestamp,permalink", limit: "1" },
    fetchImpl,
  );
  if (!r.ok) return r;
  const p = r.data.data?.[0];
  return { ok: true, data: { at: p?.timestamp ?? null, url: p?.permalink ?? null } };
}
