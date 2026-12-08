import { describe, expect, test } from "vitest";
import { NotifyRequest, NotifyResponse, SubscribeRequest } from "@/lib/contracts/push";
import { POST_TYPES, buildNotification } from "@/lib/push/copy";
import { urlBase64ToUint8Array } from "@/lib/pwa/device";

const POST = "0f0c7b3e-5a51-4c1b-9b6d-2a7f9a1d2c3e";
const base = {
  slug: "atp",
  postId: POST,
  service: "Drain Cleaning",
  city: "Plano",
  recipient: "approver" as const,
};

describe("notification copy (§10 table)", () => {
  test("post_ready", () => {
    expect(buildNotification({ ...base, type: "post_ready" })).toEqual({
      title: "New post ready",
      body: "Drain Cleaning in Plano. Tap to review.",
      url: `/c/atp/post/${POST}`,
      tag: `post-${POST}`,
    });
  });

  test("post_v2_ready replaces the v1 notification (same tag)", () => {
    const n = buildNotification({ ...base, type: "post_v2_ready" });
    expect(n.title).toBe("Version 2 ready");
    expect(n.body).toBe("Updated design for Drain Cleaning in Plano.");
    expect(n.tag).toBe(buildNotification({ ...base, type: "post_ready" }).tag);
  });

  test("posted, reminder, publish_failed", () => {
    expect(buildNotification({ ...base, type: "posted" })).toMatchObject({
      title: "Posted",
      body: "Live on Facebook and Instagram.",
      url: "/c/atp?tab=posted",
    });
    expect(buildNotification({ ...base, type: "posted", vars: { platform: "Facebook" } }).body).toBe(
      "Live on Facebook.",
    );
    expect(buildNotification({ ...base, type: "reminder", vars: { hours: 36 } })).toMatchObject({
      title: "Waiting for you",
      body: "A post has waited 36h for approval.",
      url: "/c/atp",
    });
    expect(
      buildNotification({ ...base, type: "publish_failed", vars: { platform: "Instagram" } }),
    ).toMatchObject({
      title: "Couldn't publish",
      body: "Instagram failed. Our team is on it.",
      url: `/c/atp/post/${POST}`,
    });
  });

  test("nudge_gap opens the approver view for approvers and the upload screen for techs", () => {
    const vars = { platform: "Instagram", days: 7 };
    expect(buildNotification({ ...base, type: "nudge_gap", vars })).toMatchObject({
      title: "No Instagram post in 7 days",
      body: "Upload a job photo to keep it fresh.",
      url: "/c/atp",
    });
    expect(buildNotification({ ...base, recipient: "tech", type: "nudge_gap", vars }).url).toBe("/t/atp");
  });

  test("post-specific types are flagged as needing a post_id", () => {
    expect([...POST_TYPES].sort()).toEqual([
      "fix_requested",
      "post_fixed",
      "post_ready",
      "post_v2_ready",
      "publish_failed",
    ]);
  });

  test("fix_requested: to the tech app, with the approver's note", () => {
    expect(
      buildNotification({
        ...base,
        recipient: "tech",
        type: "fix_requested",
        vars: { note: "Retake the photo" },
      }),
    ).toEqual({
      title: "Fix needed: Drain Cleaning in Plano",
      body: "Retake the photo",
      url: "/t/atp",
      tag: `fix-${POST}`,
    });
    const long = buildNotification({ ...base, type: "fix_requested", vars: { note: "x".repeat(200) } });
    expect(long.body.length).toBe(140);
  });
});

describe("push contracts", () => {
  test("notify request matches §11.1 and is strict", () => {
    const ok = {
      client_id: POST,
      audience: "approvers",
      type: "nudge_gap",
      post_id: null,
      vars: { platform: "Instagram", days: 7, hours: 24 },
    };
    expect(NotifyRequest.safeParse(ok).success).toBe(true);
    expect(NotifyRequest.safeParse({ ...ok, audience: "everyone" }).success).toBe(false);
    expect(NotifyRequest.safeParse({ ...ok, type: "hello" }).success).toBe(false);
    expect(NotifyRequest.safeParse({ ...ok, vars: { colour: "red" } }).success).toBe(false);
    expect(NotifyRequest.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });

  test("notify response shape", () => {
    expect(
      NotifyResponse.safeParse({
        ok: true,
        delivered: 2,
        failed: 0,
        email_fallback: [{ email: "owner@client.com", name: "Mike" }],
      }).success,
    ).toBe(true);
  });

  test("subscribe accepts a browser PushSubscription JSON", () => {
    const sub = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
      expirationTime: null,
      keys: {
        p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
        auth: "tBHItJI5svbpez7KI4CCXg",
      },
    };
    expect(
      SubscribeRequest.safeParse({ subscription: sub, client_slug: "atp", platform: "ios" }).success,
    ).toBe(true);
    expect(SubscribeRequest.safeParse({ subscription: { ...sub, endpoint: "not a url" } }).success).toBe(
      false,
    );
    expect(SubscribeRequest.safeParse({ subscription: sub, platform: "windows" }).success).toBe(false);
  });
});

describe("VAPID key conversion", () => {
  test("base64url → bytes", () => {
    expect([...urlBase64ToUint8Array("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });
});
