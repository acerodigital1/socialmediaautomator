# HANDOFF: Social Autopilot (Acero Posts) → n8n

This is the contract the n8n workflows are built against (brief §11, §18). Every example below is a **real request and response**, captured on 2026-11-27 from the app and the Supabase project. Secrets are redacted.

> **Status:** the n8n side is built: workflow **"Acero Posts automation"** in the Acero n8n account. It uses the job endpoints in §0, which wrap everything below. Sections 1–3 remain the underlying contract (and what the job endpoints do internally).

---

## 0. The workflow as built (job endpoints)

n8n does three things: run the schedule, write the copy with AI, and tell the app when to publish. The app does all database work **and the Facebook/Instagram posting** (so the Meta token never leaves the app).

| Trigger | Runs | n8n → app |
|---|---|---|
| Webhook `POST /webhook/acero-posts` (header auth `x-sa-secret = N8N_WEBHOOK_SECRET`) | each app event (§3) | `POST /api/internal/jobs {"event": <the event body>}` |
| Every 30 minutes | 1,440 / month | `POST /api/internal/jobs {"sweep": true}` |
| Daily 7:00 America/Chicago | 30 / month | `POST /api/internal/jobs {"daily": true}` |

`/jobs` answers `{ ok, jobs: Job[], summary? }`. Each job is one of:

```jsonc
{ "type": "generate", "post_id": "…", "client_id": "…", "attempt": 1,
  "photo_url": "<signed, 1 h>", "system": "<writing rules>", "prompt": "<job, client voice, keywords, v2 notes>" }
{ "type": "publish", "post_id": "…", "client_id": "…" }
```

- **generate** → AI (image + `system` + `prompt`, JSON answer) → `POST /api/internal/post/:id/generated {"copy": <the model's answer, any shape>}`, or `{"error": "<message>"}` if the AI step failed. The app checks and normalises the copy (base hashtags first, badge = service short name, limits), then `set_copy` → render → `mark_pending` → notify. A repeat call is ignored.
- **publish** → `POST /api/internal/post/:id/publish` (no body). The app takes the lock (`mark_publishing`; a second call answers `skipped`), posts to Facebook and/or Instagram, records `posted`/`failed`, updates `platform_status`, notifies, then claims the next queued photos and returns them as `jobs` for n8n to write.
- **Daily post limit:** the publish call goes through `publish_slot` (migration 000007). If the client's *Posts per day* is used up, it answers `{"status": "scheduled", "scheduled_for": …}` and the post waits; the sweep sends it again once that time has passed.
- **Fix by the technician:** when an approver sends a post back, the app notifies the technician directly (no n8n run). When the technician sends the fix, the post is queued again and the app sends a normal `post_queued` event, so n8n needs no changes.
- **sweep** (in the app): `auto_scrap_stale`, claim, regenerate missed posts (generating, no copy, started > 5 min ago), return publish jobs for approved posts nobody started, reminders.
- **daily** (in the app): reads each platform's last post from the Graph API into `platform_status` (`source: "api"`), then one "No {platform} post in N days" nudge per client when a platform is at or past `amber_days`.
- **sync_platforms** event: the app does the Graph read itself and returns no jobs.

**Run budget** (n8n Starter, 2,500/month): 1,470 fixed + about 2 per post (`post_queued` + `decision`; a rejection adds 1). About 300 posts a month fit.

The writing rules live in `lib/n8n/copy-prompt.ts` (tested); change them there, not in n8n. Per-client voice, keywords and hashtags are in Admin.

---

## 1. Base URL and the app's internal API

| | |
|---|---|
| Base URL (current) | `https://socialmediaautomator.vercel.app` (custom domain later; see §6) |
| Auth, n8n → app | header `x-sa-secret: <INTERNAL_API_SECRET>`. Wrong or missing → **401** |
| Bodies | JSON. Every input and output is validated with zod |
| Errors | `{ "ok": false, "error": { "code": "<snake_case>", "message": "<text>" } }` |

### `GET /api/internal/health`

```http
GET /api/internal/health
x-sa-secret: ••••
```

```json
200 { "ok": true, "version": "004ef11", "time": "2026-11-27T18:20:45.976Z" }
```

With a wrong secret:

```json
401 { "ok": false, "error": { "code": "unauthorized", "message": "Missing or invalid x-sa-secret header." } }
```

### `GET /api/internal/post/:id`

Returns the full post, its client (no secrets, no templates) and a **signed photo URL valid for 1 hour**, for the OpenAI vision call.

```http
GET /api/internal/post/4176c3cb-e92f-4056-96d5-7d34303afed5
x-sa-secret: ••••
```

```jsonc
200 {
  "ok": true,
  "post": {
    "id": "4176c3cb-e92f-4056-96d5-7d34303afed5",
    "client_id": "a7e0c11e-0000-4000-8000-000000000001",
    "tech_id": "a5f7d689-b8c7-4d33-8a23-2c6feb810669",
    "tech_name": "Test Tech",
    "service_label": "Water Heater Installation",
    "service_short": "Water Heater",
    "city": "Plano",
    "photo_path": "uploads/atp/2026-11/33950efc-9b26-412c-bf61-77215cb6e970.jpg",
    "status": "generating",
    "attempt": 1,
    "layout": "A",
    "headline": null, "badge": null, "caption": null, "hashtags": null, "alt_text": null,
    "design_path": null, "design_url": null, "design_rendered_at": null,
    "reject_note": null,
    "history": [],
    "fb_post_id": null, "ig_media_id": null, "fb_permalink": null, "ig_permalink": null, "published_at": null,
    "error": null,
    "gen_started_at": "2026-11-27T18:54:30.193009+00:00",
    "publish_started_at": null, "pending_since": null, "reminded_at": null,
    "decided_by": null, "decided_at": null,
    "created_at": "…", "updated_at": "…"
  },
  "client": {
    "id": "a7e0c11e-0000-4000-8000-000000000001",
    "slug": "atp",
    "name": "Anytime Plumbing 365",
    "active": true,
    "timezone": "America/Chicago",
    "brand_primary": "#001848", "brand_secondary": "#E00018",
    "phone_display": "(214) 308-2287", "website": "www.anytimeplumbing365.com",
    "logo_path": "brand/atp/logo-b8d8efe7c5.png",
    "brand_voice": "Friendly, local and straightforward. Proud of tidy, reliable work. No hype.",
    "seo_keywords": ["plumber", "emergency plumber", "water heater repair", "drain cleaning"],
    "base_hashtags": ["#plumbing", "#plumber", "#anytimeplumbing365"],
    "services": [{ "label": "Water Heater Installation", "short": "Water Heater" }, "…"],
    "cities": ["Dallas", "Fort Worth", "…"],
    "post_to_fb": true, "post_to_ig": true, "gbp_enabled": false,
    "max_pending": 3, "reminder_hours": 24, "auto_scrap_hours": 72,
    "amber_days": 3, "red_days": 7, "nudge_audience": "both",
    "show_raw_photo": true, "max_attempts": 2
  },
  "photo_url": "https://znxyoorhnphuadwukgvt.supabase.co/storage/v1/object/sign/uploads/atp/2026-11/33950efc-….jpg?token=…",
  "photo_url_expires_at": "2026-11-27T19:54:31.000Z"
}
```

`404 post_not_found` for an unknown id.

### `POST /api/internal/render`

Renders the design from the client's template. `layout` is optional and defaults to `posts.layout`. The post needs `headline` and `badge` (call `set_copy` first), and must be `generating` or `pending_approval`. It calls `mark_rendered` itself and does **not** change the status: call `mark_pending` next. It takes about 2–3 s on Vercel and must finish within 8 s.

```http
POST /api/internal/render
x-sa-secret: ••••
Content-Type: application/json

{ "post_id": "4176c3cb-e92f-4056-96d5-7d34303afed5" }
```

```json
200 {
  "ok": true,
  "design_url": "https://znxyoorhnphuadwukgvt.supabase.co/storage/v1/object/public/designs/atp/4176c3cb-e92f-4056-96d5-7d34303afed5-v1-A.jpg",
  "design_path": "atp/4176c3cb-e92f-4056-96d5-7d34303afed5-v1-A.jpg",
  "width": 1080,
  "height": 1350,
  "bytes": 385492,
  "warnings": []
}
```

Before `set_copy`:

```json
422 { "ok": false, "error": { "code": "copy_missing", "message": "The post has no headline/badge yet; call set_copy first." } }
```

| Status | Code | Meaning |
|---|---|---|
| 400 | `invalid_request` | The body is wrong |
| 404 | `post_not_found` | Unknown post |
| 409 | `invalid_state` | The post isn't generating or pending |
| 422 | `copy_missing`, `photo_missing`, `template_missing`, `asset_not_found` | Something the render needs is missing |
| 503 | `storage_unavailable` | Storage failed; retry |

`design_url` is a **public JPEG URL**. Give it to the Instagram Graph API as `image_url`.

### `POST /api/internal/notify`

Sends a push to the client's approvers and/or techs: **every device of every recipient**. It returns the approvers who opted into email fallback and had **no** successful delivery in this call. Email those people with n8n's Gmail credential.

```http
POST /api/internal/notify
x-sa-secret: ••••
Content-Type: application/json

{ "client_id": "a7e0c11e-0000-4000-8000-000000000001", "audience": "approvers", "type": "post_ready",
  "post_id": "4176c3cb-e92f-4056-96d5-7d34303afed5" }
```

```json
200 { "ok": true, "delivered": 2, "failed": 0, "email_fallback": [ { "email": "owner@client.com", "name": "Mike" } ] }
```

The captured live call returned `{ "ok": true, "delivered": 0, "failed": 0, "email_fallback": [] }`, because no approver had subscribed yet. The example above shows the shape with deliveries; the live test (`npm run test:live`) checks the real values.

- `audience`: `approvers` | `techs` | `both`
- `type` → the notification shown:

| `type` | Title | Body | Opens |
|---|---|---|---|
| `post_ready` | New post ready | {service} in {city}. Tap to review. | `/c/{slug}/post/{id}` |
| `post_v2_ready` | Version 2 ready | Updated design for {service} in {city}. | `/c/{slug}/post/{id}` |
| `posted` | Posted | Live on Facebook and Instagram. (`vars.platform` → "Live on {platform}.") | `/c/{slug}?tab=posted` |
| `reminder` | Waiting for you | A post has waited {vars.hours}h for approval. | `/c/{slug}` |
| `nudge_gap` | No {vars.platform} post in {vars.days} days | Upload a job photo to keep it fresh. | `/c/{slug}` for approvers, `/t/{slug}` for techs |
| `publish_failed` | Couldn't publish | {vars.platform} failed. Our team is on it. | `/c/{slug}/post/{id}` |

- `post_id` is **required** for `post_ready`, `post_v2_ready` and `publish_failed` (422 `post_id_required`), and optional otherwise.
- `vars` (optional): `{ "platform": "Instagram", "days": 7, "hours": 24 }`.
- **Housekeeping the app does:** subscriptions that return 404/410 are deleted, and a `notified` post event is written when there's a `post_id`.

---

## 2. Supabase: project, RPCs and tables

| | |
|---|---|
| Project URL | `https://znxyoorhnphuadwukgvt.supabase.co` |
| Key for n8n | **service role** (secret) key, sent in both `apikey` and `Authorization: Bearer` headers |
| RPC call | `POST {project}/rest/v1/rpc/<function>` with a JSON body of named parameters |

All state changes **must** go through these functions. Each writes a `post_events` row; pass `p_actor` (default `n8n`) to label it.

**Errors:** PostgREST returns HTTP 400 or 500 with
`{ "code": "P0001" | "P0002" | "22023" | "42501", "message": "<code>: details" }`.
**Branch on the word before the colon** in `message`:

| Code | Meaning |
|---|---|
| `post_not_found` | No post with that id |
| `invalid_state` | The post isn't in a state where this call is allowed |
| `copy_missing` | `set_copy` hasn't been called |
| `design_missing` | `/api/internal/render` hasn't been called |
| `forbidden` | The caller can't act on this post |
| `invalid_decision` | The decision isn't APPROVE or REJECT |
| `invalid_input` | A value is missing or too long |
| `client_not_found` | No client with that id |

Example (unknown post):

```json
500 { "code": "P0002", "details": null, "hint": null, "message": "post_not_found: 00000000-0000-4000-8000-000000000000" }
```

**Idempotency:** calling a step when the post is already in the target state returns the row unchanged and writes no event. A wrong state raises `invalid_state`.

### Status machine

```
queued ──claim──► generating ──set_copy + render──► pending_approval
                       ▲                              │  │   │
          reject #1 ───┘ (layout B, attempt 2)        │  │   └─ auto-scrap after N hours ─► scrapped
                                                      │  └─ reject #2 ─► scrapped
                                                      └─ approve ─► publishing ─► posted
                                                                             └─► failed (both platforms failed)
generating ──(stuck > 15 min, detected by claim_next_posts)──► failed
```

### RPC reference

| Function | Parameters | Returns | Notes |
|---|---|---|---|
| `claim_next_posts` | `p_client uuid, p_actor text = 'n8n'` | `setof posts` (the claimed rows) | Per-client lock. Fails posts stuck in `generating` > 15 min. Fills free slots (`max_pending` minus generating/pending/publishing) with the oldest `queued`: sets `generating`, `attempt + 1`, `layout = 'A'`, `gen_started_at`. |
| `set_copy` | `p_post uuid, p_headline text, p_badge text, p_caption text, p_hashtags text, p_alt_text text, p_actor text = 'n8n'` | `posts` | Only while `generating`. Headline and badge are required. |
| `mark_rendered` | `p_post uuid, p_design_path text, p_design_url text, p_actor text = 'system'` | `posts` | Called **by the app's render endpoint**; n8n doesn't call it. |
| `mark_pending` | `p_post uuid, p_actor text = 'n8n'` | `posts` | `generating` → `pending_approval`. Needs copy and design. Sets `pending_since`. |
| `decide_post` | `p_post uuid, p_user uuid, p_decision text, p_note text = null, p_caption text = null` | `jsonb` | **Called by the app** when an approver taps. Returns `{action: publish \| regenerate \| scrap \| ignore}`. |
| `mark_publishing` | `p_post uuid, p_actor text = 'n8n'` | `setof posts`: **1 row = you own the publish**, 0 rows = someone else started it | Sets `publish_started_at`. **Always call before publishing, and only publish if you got a row.** This prevents double posts. |
| `mark_posted` | `p_post uuid, p_fb_post_id text, p_ig_media_id text, p_fb_permalink text, p_ig_permalink text, p_error text = null, p_actor text = 'n8n'` | `posts` | Needs at least one platform id. If one platform failed, pass its message in `p_error`: the post is still `posted` and shows a warning chip. |
| `mark_failed` | `p_post uuid, p_error text, p_actor text = 'n8n'` | `posts` | From `generating` or `publishing`. Use when **both** platforms fail, or the copy can't be produced. |
| `mark_reminded` | `p_post uuid, p_actor text = 'n8n'` | `setof posts`: 1 row = send the reminder, 0 rows = already reminded | Once per pending period. |
| `auto_scrap_stale` | `p_client uuid, p_actor text = 'n8n'` | `setof posts` (scrapped rows) | Pending longer than `auto_scrap_hours`. Run `claim_next_posts` afterwards. |
| `retry_post` | `p_post uuid, p_actor text` | `jsonb {action: publish \| regenerate, status}` | Admin action. A publish failure goes back to `publishing`; otherwise back to `generating` with the same attempt. |
| `requeue_post` | `p_post uuid, p_actor text` | `posts` | Admin action: `failed` or `scrapped` back to `queued`, attempt 0. |
| `force_scrap` | `p_post uuid, p_reason text, p_actor text` | `posts` | Admin action. Refuses `publishing` and `posted`. |

Real examples (request body → response):

```jsonc
// claim_next_posts
{ "p_client": "a7e0c11e-0000-4000-8000-000000000001" }
→ 200 [ { "id": "4176c3cb-…", "status": "generating", "attempt": 1, "layout": "A",
          "gen_started_at": "2026-11-27T18:54:30.193009+00:00", "headline": null, /* …all post columns… */ } ]

// set_copy
{ "p_post": "4176c3cb-…", "p_headline": "New Water Heater in Plano", "p_badge": "Water Heater",
  "p_caption": "Out with the old, in with a new 50-gallon water heater in Plano. Hot showers are back! Call Anytime Plumbing 365 any time, day or night.",
  "p_hashtags": "#plumbing #plumber #anytimeplumbing365 #Plano #WaterHeater",
  "p_alt_text": "New water heater installed in a Plano garage." }
→ 200 { "id": "4176c3cb-…", "status": "generating", "headline": "New Water Heater in Plano", … }

// mark_pending
{ "p_post": "4176c3cb-…" }
→ 200 { "id": "4176c3cb-…", "status": "pending_approval", "pending_since": "…", "design_url": "https://…/designs/atp/4176c3cb-…-v1-A.jpg", … }

// decide_post (app → database; shown for completeness): first tap, then a double tap
→ 200 { "action": "publish" }
→ 200 { "action": "ignore", "reason": "not_pending", "status": "publishing",
        "decided_by": "d488ab32-…", "decided_by_name": "team1", "decided_at": "2026-11-27T18:54:44.326377+00:00" }

// mark_publishing: first caller gets the row, second gets []
{ "p_post": "4176c3cb-…" } → 200 [ { "id": "4176c3cb-…", "publish_started_at": "…", … } ]
{ "p_post": "4176c3cb-…" } → 200 []

// mark_posted
{ "p_post": "4176c3cb-…", "p_fb_post_id": "123456789_987654321", "p_ig_media_id": "17890000000000000",
  "p_fb_permalink": "https://www.facebook.com/123456789/posts/987654321", "p_ig_permalink": "https://www.instagram.com/p/C0abcdEFG/" }
→ 200 { "id": "4176c3cb-…", "status": "posted", "published_at": "…", "fb_post_id": "123456789_987654321", … }
```

### Tables n8n reads or writes directly (service role)

**`posts`** (read; change only through the RPCs above):
- **identity:** `id`, `client_id`, `tech_id`, `tech_name`
- **job:** `service_label`, `service_short`, `city`, `photo_path` (`uploads/<slug>/<yyyy-mm>/<uuid>.jpg`; use `/api/internal/post/:id` for a signed URL)
- **workflow:** `status` (queued | generating | pending_approval | publishing | posted | scrapped | failed), `attempt`, `layout` (A | B)
- **copy:** `headline`, `badge`, `caption`, `hashtags`, `alt_text`
- **design:** `design_path`, `design_url`, `design_rendered_at`
- **decisions:** `reject_note` (latest), `history` (jsonb array: `{kind: "rejected", attempt, layout, headline, badge, caption, hashtags, design_url, rejected_by, rejected_by_name, note, rejected_at}` or `{kind: "caption_edit", attempt, layout, before, after, edited_by, edited_by_name, edited_at}`)
- **publishing:** `fb_post_id`, `ig_media_id`, `fb_permalink`, `ig_permalink`, `published_at`, `error`
- **sweeper flags:** `gen_started_at`, `publish_started_at`, `pending_since`, `reminded_at`
- **decision:** `decided_by`, `decided_at`, plus `created_at`, `updated_at`

**`platform_status`** (n8n writes it; upsert on `client_id,platform`):
- **key:** `client_id`, `platform` (facebook | instagram | gbp)
- **data:** `last_post_at`, `last_post_url`, `checked_at`, `source` (`api` | `app`), `error`, `created_at`, `updated_at`

The app shows calendar days since `last_post_at`, in the client's time zone, and "Data may be out of date" when `checked_at` is older than 36 h.

```http
POST {project}/rest/v1/platform_status?on_conflict=client_id,platform
Prefer: resolution=merge-duplicates
[ { "client_id": "…", "platform": "facebook", "last_post_at": "…", "last_post_url": "…", "checked_at": "…", "source": "api", "error": null } ]
```

**`client_secrets`** (n8n reads it; never sent to browsers):
- **Meta:** `client_id`, `fb_page_id`, `ig_user_id`, `meta_page_token`, `meta_verified_at`, `meta_page_name`, `ig_username`
- **PIN:** `tech_pin_hash` (app only; ignore it)

**`members`** (read, for email fallback names or reports): `user_id`, `client_id`, `role` (admin | approver), `display_name`, `email`, `notify_email_fallback`.

**`clients`:** the settings n8n needs are in the `client` object from `GET /api/internal/post/:id`, or can be read directly. Useful columns: `active`, `timezone`, `brand_voice`, `seo_keywords`, `base_hashtags`, `services`, `cities`, `post_to_fb`, `post_to_ig`, `gbp_enabled`, `max_pending`, `reminder_hours`, `auto_scrap_hours`, `nudge_audience`.

---

## 3. Events the app sends to n8n

**`POST ${N8N_WEBHOOK_URL}`**, with headers `Content-Type: application/json` and `x-sa-secret: <N8N_WEBHOOK_SECRET>`. **Reject a wrong secret with 401.** All events share one URL; the event name is in the body:

```json
{ "event": "post_queued",    "client_id": "uuid", "post_id": "uuid" }
{ "event": "decision",       "client_id": "uuid", "post_id": "uuid", "action": "publish", "note": null }
{ "event": "decision",       "client_id": "uuid", "post_id": "uuid", "action": "regenerate", "note": "Different headline" }
{ "event": "decision",       "client_id": "uuid", "post_id": "uuid", "action": "scrap", "note": "Wrong photo" }
{ "event": "sync_platforms", "client_id": "uuid" }
{ "event": "retry",          "client_id": "uuid", "post_id": "uuid" }
```

| When | Event |
|---|---|
| A tech creates a post | `post_queued` (it may arrive twice for the same post if the phone retried; claiming is idempotent) |
| An approver decides, once the 5-second undo window has passed | `decision` (only when the action isn't `ignore`) |
| An approver taps Refresh on the tiles | `sync_platforms` (at most once every 10 minutes per client) |
| An admin retries a failed post (All posts → Retry) | `retry` |
| An admin re-queues a failed or scrapped post (Re-queue) | `post_queued` |
| An admin force-scraps a post (Force scrap) | `decision` with `action: "scrap"` and the reason as `note` |

**Retries:**
- **Attempts:** 3, sent after the response, with backoff 0 s, 0.5 s and 1.5 s, and a 5 s timeout each.
- **Not retried:** 4xx answers, except 408 and 429.
- **On final failure:** a `post_events` row is written with `type = 'dispatch_failed'` and `data = {event, attempts, error}`.

**Webhooks only speed things up.** The sweeper (below; every 30 minutes as built) must catch anything missed, so **reply quickly with 200** and do the work asynchronously.

### What each event should do (what the mock in `lib/n8n/mock.ts` does)

| Event | Steps |
|---|---|
| `post_queued` | `claim_next_posts(client)`, then for each claimed post: generate |
| generate (post in `generating`) | `GET /api/internal/post/:id` → OpenAI copy (vision on `photo_url`, plus `brand_voice`, `seo_keywords`, `base_hashtags`; on attempt 2 also `reject_note` and `history`) → `set_copy` → `POST /api/internal/render` → `mark_pending` → `POST /api/internal/notify {type: post_ready}`, or `post_v2_ready` if `attempt ≥ 2` |
| `decision` publish | `mark_publishing` (stop if 0 rows) → publish to Facebook (photo + caption + hashtags) and/or Instagram (container from `design_url` → publish) per `post_to_fb`/`post_to_ig` → `mark_posted` (or `mark_failed` if both failed) → upsert `platform_status` → notify `posted` (or `publish_failed`) → `claim_next_posts` |
| `decision` regenerate | generate, using the rejection history |
| `decision` scrap | `claim_next_posts`, then generate the claimed posts |
| `sync_platforms` | read the latest Page post and IG media from the Graph API → upsert `platform_status` (`source: "api"`) |
| `retry` | post `generating` → generate; post `publishing` → publish |

### Sweeper: for each active client (§11.4; every 30 minutes as built, see §0)

1. `auto_scrap_stale(client)`.
2. `claim_next_posts(client)` → generate each claimed post.
3. Posts `generating` with `headline IS NULL` → generate. These were missed or rejected, waiting for v2.
4. Posts `publishing` with `publish_started_at IS NULL` → publish (`mark_publishing` first).
5. Reminders: `pending_approval`, `reminded_at IS NULL`, and `pending_since < now - reminder_hours` → `mark_reminded` (send only if you got a row) → notify `reminder` with `vars.hours`. If the notify response lists anyone in `email_fallback`, email them.
6. Daily at about 7 am in the client's `timezone`: sync platforms, then nudge `nudge_audience` with `nudge_gap` when days ≥ `amber_days`.

---

## 4. Environment variables n8n needs

| Name | Purpose |
|---|---|
| `INTERNAL_API_SECRET` | n8n sends it as `x-sa-secret` to the app |
| `N8N_WEBHOOK_SECRET` | the app sends it as `x-sa-secret` to n8n; check it |
| Supabase URL + service role key | the RPCs and tables above (store as an n8n credential) |

The values are in the Vercel project settings and the app's local `.env.local`; they're never committed. When n8n is ready, set `N8N_WEBHOOK_URL` in Vercel and `N8N_MOCK=false`, then redeploy.

---

## 5. Testing

- **Create a test post:**
  - From the admin: Admin → Tools → *Create a test post*.
  - As a tech: log in at `/t/atp` ("Test Tech", their own PIN) and upload a photo.
  - From a script: `npx tsx scripts/seed-test-posts.ts --client atp --pending 1`, which uses the same RPCs. `--clean` removes all test posts.
- **Mock mode** (`N8N_MOCK=true`): the app plays n8n in-process. Admin → Clients → **Simulate n8n** runs the sweeper and the other steps on demand and shows the event log.
- **Switching mock mode off:**
  1. Set `N8N_MOCK=false` and `N8N_WEBHOOK_URL=<n8n webhook>` in Vercel, then redeploy.
  2. Run a test post through and watch `post_events` (actor `n8n`).
  3. If you see `dispatch_failed` events, the webhook URL or secret is wrong.
- **End-to-end tests:** `npm run test:e2e` (Playwright, mock mode, phone and desktop sizes) and `npm run test:live` (notify against the real database).

## 6. Known limitations and TODOs

- **Stuck publishing:** a post left in `publishing` with `publish_started_at` set (n8n crashed mid-publish) is not retried automatically, because that risks a double post. An admin should check Facebook/Instagram, then `mark_posted`/`mark_failed` and retry if needed. Admin → All posts → the post shows its timeline and the Retry / Re-queue / Force scrap buttons.
- **Platform admins:** they get no push or email notifications unless they're also members of the client.
- **Google Business Profile:** posting is out of scope. The tile reads `platform_status` for `gbp`, and only when `gbp_enabled`.
- **Base URL:** this is the vercel.app address until a custom domain is attached (steps in `docs/DECISIONS.md` D75). If it changes, update n8n's base URL.
- **Pending on real devices:** push delivery on real phones (Android, iPhone installed app) and desktop Chrome. The server side is verified by `npm run test:live`.
