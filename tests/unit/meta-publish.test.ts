import { describe, expect, test } from "vitest";
import { postToFacebook, postToInstagram } from "@/lib/meta/publish";

type Call = { method: string; url: string; auth: string | null; body: string | null };

/** A fake Graph API: routes by "METHOD path" (path without the version prefix). */
function fakeGraph(routes: Record<string, (c: Call) => [number, unknown]>) {
  const calls: Call[] = [];
  const f = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(url),
      auth: new Headers(init?.headers).get("authorization"),
      body: init?.body ? String(init.body) : null,
    };
    calls.push(call);
    const path = url.pathname.replace(/^\/v[\d.]+\//, "");
    const handler = routes[`${call.method} ${path}`];
    const [status, body] = handler ? handler(call) : [404, { error: { message: `no route ${path}` } }];
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const noWait = { sleep: async () => {}, pollMs: 0 };

describe("postToFacebook", () => {
  test("uses the Page token, posts the photo, returns the post id and permalink", async () => {
    const { f, calls } = fakeGraph({
      "GET 123": () => [200, { access_token: "PAGE_TOKEN", id: "123" }],
      "POST 123/photos": () => [200, { id: "photo1", post_id: "123_999" }],
      "GET 123_999": () => [200, { permalink_url: "https://www.facebook.com/123/posts/999" }],
    });
    const r = await postToFacebook("123", "SYSTEM", "https://cdn/x.jpg", "Caption\n\n#tag", { fetchImpl: f });
    expect(r).toEqual({ id: "123_999", permalink: "https://www.facebook.com/123/posts/999" });
    expect(calls[0].auth).toBe("Bearer SYSTEM");
    expect(calls[1].auth).toBe("Bearer PAGE_TOKEN");
    expect(new URLSearchParams(calls[1].body!).get("url")).toBe("https://cdn/x.jpg");
    expect(new URLSearchParams(calls[1].body!).get("caption")).toBe("Caption\n\n#tag");
    expect(calls.some((c) => c.url.includes("SYSTEM") || c.url.includes("PAGE_TOKEN"))).toBe(false);
  });

  test("a Graph error comes back as the error message", async () => {
    const { f } = fakeGraph({
      "GET 123": () => [200, { access_token: "PAGE_TOKEN" }],
      "POST 123/photos": () => [400, { error: { message: "(#200) Permissions error" } }],
    });
    expect(await postToFacebook("123", "S", "u", "c", { fetchImpl: f })).toEqual({
      error: "(#200) Permissions error",
    });
  });
});

describe("postToInstagram", () => {
  test("container → waits for FINISHED → publish → permalink", async () => {
    let polls = 0;
    const { f, calls } = fakeGraph({
      "POST 1784/media": () => [200, { id: "c1" }],
      "GET c1": () => [200, { status_code: ++polls < 2 ? "IN_PROGRESS" : "FINISHED" }],
      "POST 1784/media_publish": (c) => [
        200,
        { id: new URLSearchParams(c.body!).get("creation_id") === "c1" ? "m1" : "x" },
      ],
      "GET m1": () => [200, { permalink: "https://www.instagram.com/p/abc/" }],
    });
    const r = await postToInstagram("1784", "TOKEN", "https://cdn/x.jpg", "Caption", {
      fetchImpl: f,
      ...noWait,
    });
    expect(r).toEqual({ id: "m1", permalink: "https://www.instagram.com/p/abc/" });
    expect(polls).toBe(2);
    expect(calls.every((c) => c.auth === "Bearer TOKEN")).toBe(true);
  });

  test("a container that errors is reported, nothing is published", async () => {
    const { f, calls } = fakeGraph({
      "POST 1784/media": () => [200, { id: "c1" }],
      "GET c1": () => [200, { status_code: "ERROR" }],
    });
    const r = await postToInstagram("1784", "T", "u", "c", { fetchImpl: f, ...noWait });
    expect(r).toEqual({ error: "Instagram couldn't process the image (ERROR)." });
    expect(calls.some((c) => c.url.includes("media_publish"))).toBe(false);
  });

  test("gives up after the poll limit", async () => {
    const { f } = fakeGraph({
      "POST 1784/media": () => [200, { id: "c1" }],
      "GET c1": () => [200, { status_code: "IN_PROGRESS" }],
    });
    const r = await postToInstagram("1784", "T", "u", "c", { fetchImpl: f, ...noWait, maxPolls: 3 });
    expect(r).toEqual({ error: "Instagram took too long to process the image." });
  });
});
