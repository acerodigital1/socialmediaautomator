import "server-only";
import { getPageToken, graphVersion } from "./graph";

/**
 * Posting a finished design to Facebook and Instagram (§11.3 publish), done by the app so the
 * Meta token never leaves it. n8n only says "publish this post now".
 *
 *  Facebook:  POST /{page}/photos (url, caption) with the Page token  → permalink_url
 *  Instagram: POST /{ig}/media (image_url, caption) → wait for FINISHED → POST /{ig}/media_publish → permalink
 */

export type PlatformOutcome = { id: string; permalink: string | null } | { error: string };

type Opts = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  maxPolls?: number;
};

class GraphError extends Error {}

async function call<T>(
  method: "GET" | "POST",
  path: string,
  token: string,
  params: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${graphVersion()}/${path}`);
  const init: RequestInit = {
    method,
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  };
  if (method === "GET") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  else init.body = new URLSearchParams(params);
  let res: Response;
  try {
    res = await fetchImpl(url, init);
  } catch {
    throw new GraphError("Couldn't reach Facebook.");
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body) throw new GraphError(body?.error?.message ?? `Facebook answered ${res.status}.`);
  return body;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function postToFacebook(
  pageId: string,
  systemToken: string,
  imageUrl: string,
  caption: string,
  opts: Opts = {},
): Promise<PlatformOutcome> {
  const f = opts.fetchImpl ?? fetch;
  const pt = await getPageToken(pageId, systemToken, f);
  if (!pt.ok) return { error: pt.message };
  try {
    const r = await call<{ id: string; post_id?: string }>(
      "POST",
      `${pageId}/photos`,
      pt.data,
      { url: imageUrl, caption },
      f,
    );
    const id = r.post_id ?? r.id;
    let permalink: string | null = null;
    try {
      permalink =
        (await call<{ permalink_url?: string }>("GET", id, pt.data, { fields: "permalink_url" }, f))
          .permalink_url ?? null;
    } catch {
      /* posted; the link is a nice-to-have */
    }
    return { id, permalink };
  } catch (e) {
    return { error: message(e) };
  }
}

export async function postToInstagram(
  igUserId: string,
  token: string,
  imageUrl: string,
  caption: string,
  opts: Opts = {},
): Promise<PlatformOutcome> {
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = opts.pollMs ?? 2000;
  const maxPolls = opts.maxPolls ?? 15;
  try {
    const container = await call<{ id: string }>(
      "POST",
      `${igUserId}/media`,
      token,
      { image_url: imageUrl, caption },
      f,
    );
    let status = "IN_PROGRESS";
    for (let i = 0; i < maxPolls && status !== "FINISHED"; i++) {
      await sleep(pollMs);
      status =
        (await call<{ status_code?: string }>("GET", container.id, token, { fields: "status_code" }, f))
          .status_code ?? "IN_PROGRESS";
      if (status === "ERROR" || status === "EXPIRED")
        throw new GraphError(`Instagram couldn't process the image (${status}).`);
    }
    if (status !== "FINISHED") throw new GraphError("Instagram took too long to process the image.");
    const published = await call<{ id: string }>(
      "POST",
      `${igUserId}/media_publish`,
      token,
      { creation_id: container.id },
      f,
    );
    let permalink: string | null = null;
    try {
      permalink =
        (await call<{ permalink?: string }>("GET", published.id, token, { fields: "permalink" }, f))
          .permalink ?? null;
    } catch {
      /* posted; the link is a nice-to-have */
    }
    return { id: published.id, permalink };
  } catch (e) {
    return { error: message(e) };
  }
}
