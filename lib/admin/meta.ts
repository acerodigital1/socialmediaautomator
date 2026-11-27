import "server-only";

export type MetaVerification =
  | { ok: true; page_name: string; ig_user_id: string | null; ig_username: string | null }
  | { ok: false; message: string };

/**
 * Checks a Page ID + system-user token against the Graph API (§8.3 "Verify"):
 * reads the Page name and its linked Instagram business account.
 */
export async function verifyMetaPage(
  pageId: string,
  token: string,
  opts: { version?: string; fetchImpl?: typeof fetch } = {},
): Promise<MetaVerification> {
  const version = opts.version ?? process.env.META_GRAPH_VERSION ?? "v26.0";
  const url = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}`);
  url.searchParams.set("fields", "name,instagram_business_account{id,username}");
  let res: Response;
  try {
    // Token in the Authorization header, not the URL, so it never lands in proxy/CDN logs.
    res = await (opts.fetchImpl ?? fetch)(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, message: "Couldn't reach Facebook. Try again in a moment." };
  }
  const body = (await res.json().catch(() => null)) as {
    name?: string;
    instagram_business_account?: { id: string; username?: string };
    error?: { message?: string; code?: number };
  } | null;
  if (!res.ok || !body?.name) {
    const msg = body?.error?.message ?? `Facebook answered ${res.status}.`;
    const hint =
      body?.error?.code === 190
        ? " The token is invalid or expired."
        : body?.error?.code === 100
          ? " Check the Page ID, and that the token's system user has access to this Page."
          : "";
    return { ok: false, message: `${msg}${hint}` };
  }
  return {
    ok: true,
    page_name: body.name,
    ig_user_id: body.instagram_business_account?.id ?? null,
    ig_username: body.instagram_business_account?.username ?? null,
  };
}
