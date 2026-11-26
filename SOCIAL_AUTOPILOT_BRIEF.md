# Social Autopilot — Build Brief for Claude Code

> **Owner:** Deepak (Acero Digital) · **Pilot client:** Anytime Plumbing 365 (slug `atp`)
> **Your job (Claude Code):** build the web app, render engine, database and internal APIs described here.
> **Not your job:** the n8n workflows. They are built separately (by Claude, via the n8n connector) against the API contract in §11. You must implement that contract exactly and provide a mock mode (§14) so the app can be tested end-to-end without n8n.

---

## 0. How to work on this brief

1. Read the whole brief before writing code. Then reply with a short plan, the repo structure, and any questions. **Do not invent answers to the open questions in §19; ask.**
2. Build in the phases in §17. **Stop at the end of each phase** with a summary, what to test, and screenshots where possible. Wait for approval before starting the next phase.
3. Keep `docs/DECISIONS.md` up to date with every non-obvious choice you make.
4. At the end, write `HANDOFF.md` as specified in §18. The n8n build depends on it.
5. Never commit secrets. Use `.env.local` plus `.env.example`.
6. Ask for the Canva template files at the start of Phase 2 (§9.6). Don't guess the design.

---

## 1. Product summary

A field technician photographs a finished job, picks the **service** and **city**, and taps send. The system then:

1. Queues the photo.
2. Writes a headline, badge, caption and hashtags with AI (done in n8n).
3. Renders a **pixel-exact branded post** from the client's fixed template. This is your render engine; **AI never draws or edits the image**.
4. Sends a **push notification** to the client's approver(s) on their phone. The approval app is an installable PWA.
5. The approver **approves** or **rejects** (with an optional note):
   - **Approve:** n8n publishes to Facebook + Instagram, and the post becomes `posted`.
   - **Reject #1:** n8n writes new copy using the rejection history and the note, the post is re-rendered with **layout B**, and it goes back for approval.
   - **Reject #2:** the post becomes `scrapped`, and the next queued photo starts.
6. The app shows **days without a post** for each platform (Facebook, Instagram, Google Business). n8n syncs the dates daily from the platforms themselves.

**Every view works equally well on desktop and on mobile.** Techs can upload from a phone (camera or gallery) or from a desktop browser (file picker, drag and drop). Approvers can approve from the installed phone app or from any desktop browser. It's one responsive web app, the same URLs and the same login on every device.

It's **multi-tenant from day one**: Acero Digital resells it to many clients. Each client has its own brand, template, services, cities, techs and approvers. Adding a client must need **no code deploy** (admin UI + data only).

---

## 2. Scope split

| Area | Built by | Notes |
|---|---|---|
| Next.js web app (tech view, approver view, admin) | **Claude Code** | One PWA, role-based |
| Render engine (`/api/internal/render`) + template editor | **Claude Code** | JSON templates, Satori, sharp |
| Supabase schema, RLS, storage, RPC functions, seed | **Claude Code** | As SQL migrations |
| Web Push (VAPID, service worker, subscriptions, `/api/internal/notify`) | **Claude Code** | |
| Internal API for n8n + outbound webhooks to n8n | **Claude Code** | Contract in §11 |
| n8n mock (local simulator of the n8n side) | **Claude Code** | §14 |
| Caption generation (OpenAI), publishing (Meta Graph API), daily platform sync, reminders, auto-scrap, nudges, email fallback, file cleanup, sweeper | **n8n (not you)** | Uses Supabase service role + your internal API |

---

## 3. Tech stack

- **Next.js** (latest stable, App Router) + **TypeScript** (strict) + **Tailwind CSS**
- **Supabase:**
  - Postgres
  - Auth (email magic link)
  - Storage
  - `@supabase/supabase-js` + `@supabase/ssr`
  - Migrations in `supabase/migrations` (Supabase CLI)
- **zod** for every API input and output
- **Render:**
  - `satori` (or `next/og`'s ImageResponse) for layout
  - `@resvg/resvg-js` if needed for SVG → PNG
  - `sharp` for the final JPEG, EXIF rotation and resizing
  - `fontkit` or `opentype.js` for text measurement
  - The render route runs on the **Node runtime**, not Edge, because it uses sharp.
- **Push:** `web-push` (VAPID); a hand-written service worker in `public/sw.js` (no heavy PWA framework needed)
- **Hosting:** Vercel (one project). Domain is a placeholder for now: `app.<acero-domain>`.
- **Tests:**
  - Vitest for logic: the text-fit engine, the state machine RPCs, and the zod contracts
  - Playwright smoke tests for the main flows

Suggested repo structure (adjust if you have a better reason, and record it in DECISIONS.md):

```
/app
  /(auth)/login              magic-link login (approvers, admins)
  /t/[slug]                  tech login (name + PIN) and tech home
  /c/[slug]                  approver home (tiles, pending, history)
  /c/[slug]/post/[id]        single post review (push deep-link target)
  /admin/...                 Acero Digital admin
  /api/tech/...              tech endpoints
  /api/posts/...             approver endpoints
  /api/push/...              subscribe / unsubscribe
  /api/internal/...          n8n-only endpoints (secret header)
/lib
  /render                    template schema, renderer, text-fit
  /supabase                  clients (browser, server, service)
  /push
  /n8n                       outbound webhook client + mock
/supabase/migrations
/public/sw.js, /public/manifest.webmanifest, /public/icons/*
/assets/templates/atp/       Canva exports, fonts, logo (Phase 2)
/docs/DECISIONS.md, HANDOFF.md
```

---

## 4. Environment variables (`.env.example`)

```
NEXT_PUBLIC_APP_URL=https://app.example.com
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
INTERNAL_API_SECRET=            # n8n → app (header x-sa-secret)
N8N_WEBHOOK_URL=                # app → n8n, single endpoint, event in body
N8N_WEBHOOK_SECRET=             # app → n8n (header x-sa-secret)
N8N_MOCK=false                  # true = use local mock instead of n8n (§14)
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:approvals@example.com
TECH_SESSION_SECRET=            # signs tech session cookies (jose)
ADMIN_EMAILS=                   # comma list, bootstrap admin access
META_GRAPH_VERSION=v26.0        # used only by admin "verify connection"
OPENAI_API_KEY=                 # ONLY used by N8N_MOCK caption simulation (optional)
```

---

## 5. Data model (Supabase migrations)

Use UUID primary keys, `created_at` / `updated_at` with a trigger, and `timestamptz` everywhere. Enable RLS on every table.

### 5.1 Tables

**`clients`**: one row per business.
- `id`, `slug` (unique, lowercase), `name`, `active` bool
- `timezone` (IANA, e.g. `America/Chicago`)
- **Brand:** `brand_primary`, `brand_secondary`, `phone_display`, `website`, `logo_path`
- **Copy guidance (used by n8n):** `brand_voice` text, `seo_keywords` text[], `base_hashtags` text[]
- **Tech app options:** `services` jsonb (array of `{ label, short }`, where `short` ≤ 3 words is used for the badge), `cities` text[]
- **Platform switches:** `post_to_fb` bool, `post_to_ig` bool, `gbp_enabled` bool (default false)
- **Workflow settings (defaults in §13):** `max_pending` int, `reminder_hours` int, `auto_scrap_hours` int, `amber_days` int, `red_days` int, `nudge_audience` enum(`approvers`, `techs`, `both`), `show_raw_photo` bool, `max_attempts` int (default 2)
- **Template:** `template_a` jsonb, `template_b` jsonb (§9)

**`client_secrets`**: service role only, no RLS policies at all.
- `client_id` PK/FK, `fb_page_id`, `ig_user_id`, `meta_page_token` (encrypted with pgsodium/Vault if available, otherwise plain text with a strict no-access policy), `meta_verified_at`, `meta_page_name`, `ig_username`

**`members`**: links Supabase Auth users to clients.
- `user_id` → auth.users, `client_id` (nullable for Acero Digital admins), `role` enum(`admin`, `approver`), `display_name`, `email`, `notify_email_fallback` bool default true
- unique(`user_id`, `client_id`)

**`techs`**: techs don't use Supabase Auth (§7).
- `id`, `client_id`, `name`, `active`
- One PIN per client team is acceptable: store `pin_hash` on **`clients.tech_pin_hash`** (argon2 or bcrypt) and have techs pick or enter their name. Record the choice in DECISIONS.md.

**`posts`**
- `id`, `client_id`, `tech_id` (nullable), `tech_name`
- `service_label`, `service_short`, `city`
- `photo_path` (in the private `uploads` bucket)
- `status` enum (§6), `attempt` int default 0, `layout` enum(`A`, `B`)
- **Copy (written by n8n):** `headline`, `badge`, `caption`, `hashtags` text, `alt_text`
- **Design:** `design_path` (public `designs` bucket), `design_url`, `design_rendered_at`
- **Decision:** `reject_note` (latest note), `history` jsonb default `[]` (each entry: attempt, layout, headline, caption, hashtags, design_url, rejected_by, note, rejected_at)
- **Publishing results:** `fb_post_id`, `ig_media_id`, `fb_permalink`, `ig_permalink`, `published_at`
- **Errors:** `error` text
- **Sweeper flags (§11.4):** `gen_started_at`, `publish_started_at`, `pending_since`, `reminded_at`
- `decided_by` (user_id), `decided_at`

**`post_events`**: an audit log, append-only.
- `id`, `post_id`, `client_id`, `type` (e.g. `queued`, `claimed`, `copy_written`, `rendered`, `notified`, `approved`, `rejected`, `regenerating`, `scrapped`, `publishing`, `posted`, `failed`, `reminded`, `auto_scrapped`), `actor` (`tech:<id>`, `user:<id>`, `n8n`, `system`), `data` jsonb, `created_at`

**`push_subscriptions`**
- `id`, `client_id`, `user_id` (nullable), `tech_id` (nullable), `endpoint` unique, `p256dh`, `auth`, `user_agent`, `platform` (`ios`, `android`, `desktop`), `created_at`, `last_success_at`, `failed_count`

**`platform_status`**: written by n8n, read by the app.
- PK (`client_id`, `platform` enum(`facebook`, `instagram`, `gbp`))
- `last_post_at`, `last_post_url`, `checked_at`, `source` (`api`, `app`), `error`

### 5.2 Storage buckets
- **`uploads`** (private): raw tech photos at `uploads/{client_slug}/{yyyy-mm}/{uuid}.jpg`. Read through signed URLs only.
- **`designs`** (public): rendered posts at `designs/{client_slug}/{post_id}-v{attempt}-{layout}.jpg`. It must be public because the Instagram API only accepts a public image URL. Paths contain UUIDs, so they can't be guessed. Never list this bucket publicly.
- **`brand`** (private): logos, fonts and Canva reference PNGs at `brand/{client_slug}/...`. The render route reads it with the service role.

### 5.3 RPC functions (Postgres, `security definer` where needed, service-role or authenticated as noted)

All state changes go through these functions so that the app and n8n can never disagree. Each one also writes a `post_events` row.

- **`claim_next_posts(p_client uuid) returns setof posts`** (service role)
  - Take a per-client advisory lock.
  - Mark any post stuck in `generating` with `gen_started_at` older than 15 minutes as `failed` (and log it).
  - Count posts in `generating`, `pending_approval` and `publishing`. While that count is below `max_pending`, move the oldest `queued` posts to `generating` (set `gen_started_at = now()`, `attempt = attempt + 1`, `layout = 'A'`).
  - Return the claimed rows.
- **`set_copy(p_post, headline, badge, caption, hashtags, alt_text)`** (service role)
- **`mark_rendered(p_post, design_path, design_url)`** (service role)
- **`mark_pending(p_post)`** (service role): `generating` → `pending_approval`, sets `pending_since`.
- **`decide_post(p_post uuid, p_user uuid, p_decision text, p_note text) returns jsonb`** (authenticated; check that the caller is an `approver` or `admin` member of the post's client)
  - Lock the row. Only allowed while `pending_approval`; otherwise return `{action:'ignore', reason}`. That makes double taps idempotent.
  - **APPROVE:** status `publishing`, `publish_started_at = null` (n8n sets it when it starts), `decided_by`, `decided_at`. Returns `{action:'publish'}`.
  - **REJECT** with `attempt < max_attempts`: push the current version to `history`, set `reject_note`, status `generating`, `attempt + 1`, `layout = 'B'`, `gen_started_at = now()`. Returns `{action:'regenerate'}`.
  - **REJECT** with `attempt >= max_attempts`: push to `history`, status `scrapped`. Returns `{action:'scrap'}`.
- **`mark_publishing(p_post)`**, **`mark_posted(p_post, fb_post_id, ig_media_id, fb_permalink, ig_permalink)`**, **`mark_failed(p_post, error)`** (service role)
- **`auto_scrap_stale(p_client)`** (service role): marks `pending_approval` posts older than `auto_scrap_hours` as `scrapped` with event `auto_scrapped`, and returns them.

### 5.4 RLS summary
- **Approvers and admins** read their client's `clients` (except secrets), `posts`, `post_events` and `platform_status`, and only their own `push_subscriptions`.
- **Admins with null `client_id`** see everything.
- **Tech requests** go through server routes that use the service role after verifying the tech session cookie. Techs never query Supabase directly.
- **`client_secrets`** has no policies (service role only).

---

## 6. Post status machine

```
queued ──claim──► generating ──copy+render──► pending_approval
                       ▲                         │  │   │
          reject #1 ───┘ (layout B, attempt 2)   │  │   └─ auto-scrap after N hours ─► scrapped
                                                 │  └─ reject #2 ─► scrapped
                                                 └─ approve ─► publishing ─► posted
                                                                        └─► failed (both platforms failed)
generating ──(stuck > 15 min)──► failed
```

- If at least one platform succeeds, the post is `posted`. The failed platform's error goes in `error` and shows as a warning chip in the UI.
- After a post becomes `posted`, `scrapped` or `failed`, the next queued photo gets claimed (by n8n, via the sweeper or a webhook).
- An admin can **retry** a `failed` post (back to `generating` with the same attempt) or **re-queue** it.

---

## 7. Roles and authentication

| Role | How they log in | What they see |
|---|---|---|
| **Admin** (Acero Digital staff) | Supabase magic link; bootstrapped from `ADMIN_EMAILS` | `/admin`: all clients, setup, templates, all posts, retries |
| **Approver** (client staff) | Supabase magic link (invited by an admin) | `/c/[slug]`: tiles, pending, history |
| **Tech** | `/t/[slug]`: pick their name from the list and enter the team PIN. Signed httpOnly cookie (jose, 90-day expiry) holding `tech_id` and `client_id`. Rate-limit PIN attempts (e.g. 5 per 15 minutes per IP). | Upload screen and their recent uploads |

- One person can be an approver for several clients. In that case, show a client switcher.
- **Magic-link email:** Supabase's default SMTP is heavily rate-limited, so the setup docs must explain how to configure custom SMTP (Gmail/Workspace or another provider).

---

## 8. Screens and UX

**General:**
- **Responsive, with two first-class layouts.** Phone (360–767px): one-hand use, 44px tap targets, sticky bottom actions, readable in sunlight (high contrast). Desktop (1024px and up): uses the width with multi-column layouts, hover states and keyboard support. Tablet (768–1023px) can use either layout, whichever reads better. The same URLs, login and features work on every device. Nothing is phone-only except the camera capture shortcut, and nothing is desktop-only.
- **Installing is optional:** the phone app is the same site added to the home screen. Desktop users use it in the browser. Chrome and Edge may offer to install it as a desktop app, which is fine.
- Each client's brand colour and logo go in the header of the tech and approver views. Admin uses a neutral Acero Digital style.
- Every screen has loading, empty, error and offline states. Write proper microcopy, no lorem ipsum.

### 8.1 Tech view (`/t/[slug]`)
- **Login:** pick your name and enter the PIN, remembered on the device.
- **Home:**
  1. **Photos:** "Take photo" (`capture="environment"`) and "Upload" (multiple, max 10), with thumbnails and a remove button.
  2. **Service:** large chips from `clients.services`.
  3. **City:** dropdown (remember the last one used).
  4. A sticky **Send** button ("Create 3 posts" when there are several photos).
  - Guidance text: "Bright, clear shots of finished work. No faces, house numbers or licence plates."
- **Upload pipeline:**
  - Compress on the device: longest side 2048px, JPEG at quality 0.85, EXIF orientation applied.
  - Ask for a **signed upload URL** (`POST /api/tech/upload-url`), upload straight to Supabase Storage, then `POST /api/tech/posts`.
  - **Offline/poor-signal queue:** keep pending uploads in IndexedDB and retry with backoff. Show "3 waiting to send".
- **My uploads:** the last 20 uploads with status chips (Queued, Being designed, Waiting for approval, Posted, Scrapped) and the design thumbnail once it exists.
- **On phone:** a single column. "Take photo" opens the rear camera, "Upload" opens the gallery, and Send is a sticky bottom bar.
- **On desktop:**
  - **Layout:** two columns. The left has a large **drag-and-drop zone** with a click-to-browse file picker, which also accepts **pasted images** (Ctrl/Cmd+V). The thumbnail grid sits below it. The right has the service, city and Send controls, plus "My uploads".
  - **Camera:** hide "Take photo" on devices without a camera, or fall back to the file picker. Detect this by capability, not by user agent.
  - **Limits:** accept up to 10 files at once. Show a per-file progress bar and per-file errors (not an image, too large). Accept JPEG, PNG, HEIC/HEIF and WebP. If the browser can't decode HEIC for compression, upload the original and let sharp convert it on the server.
  - **Login:** the same name + PIN, remembered per browser. Add a "Log out" action, because desktops are often shared office machines.

### 8.2 Approver view (`/c/[slug]`)
- **Tiles:** days without a post for Facebook, Instagram and Google.
  - Each tile shows the number of days, the last post date in the client's timezone, and a colour: green below `amber_days`, amber from `amber_days`, red from `red_days`.
  - Tapping a tile opens the last post's URL.
  - If GBP isn't enabled, the Google tile says "Not connected".
  - Show "Updated 2h ago" using `checked_at`.
  - A **Refresh** button sends the `sync_platforms` event to n8n (§11.2).
- **Tabs:** Pending (with a badge count), Posted, Scrapped.
- **Pending card:**
  - The design (full width, 4:5), the caption and the hashtags.
  - The service, city, tech name and how long ago it was created.
  - If `show_raw_photo` is on, a "View original photo" toggle.
  - Version indicator ("Version 2 of 2").
  - **Approve** (primary) and **Reject**. Reject opens a sheet with an optional note ("What should change?") and quick chips ("Different headline", "Wrong photo", "Too salesy", "Typo").
  - Optimistic UI with a 5-second **Undo** toast. Only call the API after the undo window closes.
- **Post detail (`/c/[slug]/post/[id]`):** the deep-link target from push notifications. Shows the same card plus the history of earlier versions.
- **Posted tab:** design thumbnail, date, and platform chips linking to the permalinks. Show warning chips for partial failures.
- **Scrapped tab:** every version with its rejection notes.
- **On phone:** a single column of cards in a vertical feed. Approve and Reject sit in a sticky bar on the card, and Reject opens a bottom sheet.
- **On desktop:**
  - **Layout:**
    - **Tiles:** across the top.
    - **Pending:** a **two-pane review layout**. The left is a list or queue of pending posts (thumbnail, service, city, age, version). The right shows the selected post large: the design at up to about 600px wide, the caption, hashtags, the original-photo toggle, version history and the Approve/Reject buttons. Reject opens a side panel or modal instead of a bottom sheet.
    - **Posted and Scrapped:** a responsive grid of thumbnails that opens the same detail pane.
  - **Keyboard shortcuts** (shown in a small "?" help popover):
    - `J`/`K` or the arrow keys: next / previous post
    - `A`: approve
    - `R`: reject (focuses the note box)
    - `Enter`: confirm
    - `Esc`: close
    - `U`: undo during the undo window
  - **Live updates:** keep the pending list current without a reload, using Supabase Realtime on `posts` for this client (or 20-second polling if Realtime isn't suitable). Approving on the phone removes the post from the desktop list within seconds, and vice versa.
  - **No double decisions:** if two approvers open the same post, the second one to act gets "Already approved by Mike 2 min ago". `decide_post` already returns `ignore` in that case; show it nicely.
- **Onboarding (first login):** on desktop, skip the install guide and offer browser notifications instead (see §10).
  1. A short **install guide**, detected per platform. On iOS: "Tap Share → Add to Home Screen, then open the app from your home screen". Use illustrated steps.
  2. Then **Turn on notifications**. This must be a button the user taps, because iOS requires a user gesture.
  - If push is denied or unsupported, explain the email fallback.

### 8.3 Admin (`/admin`)
- **Clients list:** status, counts of pending, failed and queued posts, and each client's days-without-post at a glance.
- **Client setup wizard / edit:**
  - Basics and timezone
  - Brand: colours, logo upload, fonts upload (.ttf/.otf only; Satori can't read woff2)
  - Services (label + short) and cities
  - Copy guidance: voice, keywords, base hashtags
  - Workflow settings (§13)
  - Tech PIN (set or reset) and tech names
  - **Approvers:** invite by email, which sends a magic link
  - **Meta connection:** paste the Page ID and the system-user token, then press **Verify**. Verify calls the Graph API for the Page name and the linked Instagram business account id and username, then saves them to `client_secrets`. Never show the token again after saving (masked).
  - Toggles for Facebook, Instagram and GBP.
- **Template editor (§9.5).**
- **All posts:** filter by client and status, view the timeline (`post_events`), actions: Retry, Re-queue, Force scrap, Re-render.
- **Test tools:**
  - "Send test push" to a member.
  - "Create test post" (uploads a sample photo as a fake tech).
  - "Simulate n8n" buttons when `N8N_MOCK` is on.

---

## 9. Render engine (the most important part)

**Goal:** the same template produces **identical output every time**. Only the slot contents change. Output is a 1080×1350 **JPEG** (Instagram only accepts JPEG), sRGB, quality around 88, under 1.5 MB.

### 9.1 Template JSON schema (`template_a` / `template_b`)
Validate with zod. Store it in the DB so new clients need no deploy.

```jsonc
{
  "version": 1,
  "width": 1080, "height": 1350,
  "background": "#FFFFFF",
  "fonts": [
    { "family": "Brand", "path": "brand/atp/fonts/Brand-ExtraBold.ttf", "weight": 800, "style": "normal" },
    { "family": "Brand", "path": "brand/atp/fonts/Brand-Medium.ttf", "weight": 500, "style": "normal" }
  ],
  "layers": [
    { "type": "image", "source": "photo", "x": 0, "y": 0, "w": 1080, "h": 1000,
      "fit": "cover", "focus": "center", "radius": 0 },
    { "type": "rect", "x": 0, "y": 1000, "w": 1080, "h": 350, "fill": "#0B4F9C" },
    { "type": "gradient", "x": 0, "y": 700, "w": 1080, "h": 300, "from": "rgba(0,0,0,0)", "to": "rgba(0,0,0,0.55)", "angle": 180 },
    { "type": "image", "source": "asset", "path": "brand/atp/logo.png", "x": 48, "y": 48, "w": 240, "h": 96, "fit": "contain" },
    { "type": "text", "source": "headline", "x": 60, "y": 1030, "w": 960, "h": 170,
      "font": "Brand", "weight": 800, "size": 76, "minSize": 46, "maxLines": 2,
      "lineHeight": 1.05, "letterSpacing": -0.5, "color": "#FFFFFF", "align": "left", "valign": "top",
      "transform": "none" },
    { "type": "text", "source": "badge", "x": 760, "y": 60, "w": 280, "h": 64,
      "font": "Brand", "weight": 800, "size": 30, "minSize": 22, "maxLines": 1,
      "color": "#121212", "bg": "#F2A900", "padding": [12, 20], "radius": 10,
      "autoWidth": true, "anchor": "right", "transform": "uppercase" },
    { "type": "text", "source": "phone", "x": 60, "y": 1240, "w": 640, "h": 70,
      "font": "Brand", "weight": 800, "size": 48, "minSize": 36, "maxLines": 1, "color": "#F2A900" },
    { "type": "text", "source": "website", "x": 700, "y": 1255, "w": 320, "h": 50,
      "font": "Brand", "weight": 500, "size": 26, "minSize": 20, "maxLines": 1, "color": "#FFFFFF", "align": "right" },
    { "type": "text", "source": "static", "text": "Licensed & Insured", "x": 60, "y": 1210, "w": 400, "h": 30,
      "font": "Brand", "weight": 500, "size": 22, "color": "#FFFFFF" }
  ]
}
```

- **Text sources:** `headline`, `badge`, `city`, `service`, `phone`, `website`, `client_name`, `static`.
- **Image sources:** `photo`, `asset`.
- **Layer types:** `image`, `rect` (fill, radius, optional stroke), `gradient`, `text`. Add `ellipse` and `line` only if the Canva design needs them.

### 9.2 Text-fit rules (deterministic, unit-tested)
Satori can't measure text in a way we can rely on, so measure it yourself with **fontkit/opentype.js using the same font file**:

1. Apply `transform` (uppercase, for example).
2. Starting at `size`, word-wrap the text to `w`. If it fits within `maxLines` and `h`, use it.
3. Otherwise drop the size by 2px and try again, down to `minSize`.
4. If it still doesn't fit at `minSize`, truncate the last line on a word boundary and add "…". Log a `render_warning` in the result.
5. `autoWidth` badges size their background to the measured text plus padding, anchored left or right.
6. Pass the computed lines to Satori **as explicit line elements**, so the wrapping is exactly what was measured.

### 9.3 Photo handling
- Download the photo from storage with the service role and apply EXIF rotation (sharp).
- `cover` fit with the focus point (`center` by default; `top`, `bottom` and `custom` x/y percentages also allowed).
- Never apply filters or AI to the photo. Optionally allow a mild auto-level, but only as a template option that is **off** by default.

### 9.4 Endpoint
`POST /api/internal/render` (contract in §11.1):
1. Read the post and its client, choose the template by `layout`, and load the fonts (cache them in memory per instance).
2. Render with Satori, then convert to a JPEG with sharp.
3. Upload to `designs`, then call `mark_rendered`.
4. Return the URL and metadata. Must finish in under 8 seconds on Vercel.

There's also `GET /api/admin/render-preview` (admin only). It takes a template JSON, sample texts and a sample photo, and returns the image without saving anything. The editor uses it.

### 9.5 Template editor (admin)
- Edit layout A or B as JSON in Monaco or a code editor, with zod validation errors shown inline.
- **Live preview** next to the editor, re-rendering on change (debounced).
- **Reference overlay:** show the Canva export at an adjustable opacity on top of the preview, to match it pixel for pixel.
- **Sample sets:** short, long and extreme text; portrait and landscape photos; long service names. This lets you test the fit rules.
- Save with a version history (keep the previous JSON in a `template_history` table or a jsonb array).
- Optional, nice to have: drag layers to change x/y.

### 9.6 Pilot template (Anytime Plumbing)
At the start of Phase 2, **ask Deepak for:**
- Canva exports of **Layout A and Layout B**:
  - a PNG at 1080×1350 with sample content
  - an **SVG or PDF export**, so you can read the exact coordinates, sizes and colours
  - an annotated PNG marking each slot
- The **font files** (.ttf/.otf) and the **logo** (transparent PNG)

Turn them into `template_a` / `template_b` JSON and fonts/logos in the `brand` bucket.

**Acceptance check:** render the Canva sample text through the engine and lay the result over the Canva PNG. Within a few pixels, the edges and text baselines must line up. Save that comparison image in `docs/`.

---

## 10. Push notifications (PWA)

- **`manifest.webmanifest`:**
  - `display: standalone` and a `theme_color`
  - icons at 192, 512 and maskable
  - an `apple-touch-icon`
  - the start URL decided by role
  - The app name can be the client's name when opened from `/c/[slug]`. If a dynamic manifest per slug is easy, do it; otherwise use a generic "Acero Posts".
- **Service worker (`public/sw.js`):**
  - Handles `push`: shows the notification with title, body, icon, badge and data.url.
  - Handles `notificationclick`: focuses an open tab or opens `data.url`.
  - Caches the app shell for fast loads. Don't cache the API.
- **Subscribing:**
  - Only after the user taps a button.
  - On iOS, only when running standalone (installed to the home screen). Detect this and show the install guide otherwise.
  - Save with `POST /api/push/subscribe` (approver or tech). `DELETE /api/push/subscribe` removes it.
- **Desktop push:** Web Push also works in desktop Chrome, Edge, Firefox and Safari on macOS. Offer "Get notified on this computer" on desktop too. One person can have several subscriptions (phone + laptop), and every one of them receives the push. Clicking a desktop notification opens or focuses the app at the post. On desktop, also show an in-app badge count and update the browser tab title (e.g. "(2) Pending · Acero Posts") through Realtime.
- **Sending:** `POST /api/internal/notify` (n8n-only, §11.1) uses `web-push`.
  - On HTTP 404/410, delete the subscription. Count other failures in `failed_count`.
  - Return the members who have **no working subscription**, so n8n can email them instead.
- **Notification types and copy:**

| type | Title | Body | URL |
|---|---|---|---|
| `post_ready` | New post ready | {service} in {city}. Tap to review. | /c/{slug}/post/{id} |
| `post_v2_ready` | Version 2 ready | Updated design for {service} in {city}. | /c/{slug}/post/{id} |
| `posted` | Posted | Live on Facebook and Instagram. | /c/{slug}?tab=posted |
| `reminder` | Waiting for you | A post has waited {hours}h for approval. | /c/{slug} |
| `nudge_gap` | No {platform} post in {days} days | Upload a job photo to keep it fresh. | /c/{slug} (approvers) or /t/{slug} (techs) |
| `publish_failed` | Couldn't publish | {platform} failed. Our team is on it. | /c/{slug}/post/{id} |

---

## 11. API contract with n8n (implement exactly)

**Auth:**
- n8n → app: header `x-sa-secret: ${INTERNAL_API_SECRET}`.
- app → n8n: header `x-sa-secret: ${N8N_WEBHOOK_SECRET}`.
- Reject a bad or missing secret with 401.

All bodies are JSON and validated with zod. Errors use the shape `{ ok:false, error:{ code, message } }`.

### 11.1 App endpoints that n8n calls

**`POST /api/internal/render`**
```json
// request
{ "post_id": "uuid", "layout": "A" }          // layout optional: defaults to posts.layout
// response 200
{ "ok": true, "design_url": "https://.../designs/atp/<id>-v1-A.jpg", "design_path": "atp/<id>-v1-A.jpg",
  "width": 1080, "height": 1350, "bytes": 412345, "warnings": [] }
```
- Requires `posts.headline` and `posts.badge` to be set, otherwise 422 `copy_missing`.
- Calls `mark_rendered`. It does **not** change the status; n8n calls `mark_pending` through Supabase.

**`POST /api/internal/notify`**
```json
// request
{ "client_id": "uuid", "audience": "approvers" | "techs" | "both",
  "type": "post_ready" | "post_v2_ready" | "posted" | "reminder" | "nudge_gap" | "publish_failed",
  "post_id": "uuid|null", "vars": { "platform": "Instagram", "days": 7, "hours": 24 } }
// response 200
{ "ok": true, "delivered": 2, "failed": 0,
  "email_fallback": [ { "email": "owner@client.com", "name": "Mike" } ] }
```
- `email_fallback` lists approvers who have `notify_email_fallback = true` and **no** successful delivery in this call. n8n emails them using its Gmail credential.

**`GET /api/internal/post/:id`**
- Returns the full post with its client (minus secrets), plus a **signed photo URL** (valid 1 hour) for the OpenAI vision call.

**`GET /api/internal/health`**
- Returns `{ ok, version, time }`.

n8n also talks to Supabase **directly with the service role** for:
- the RPCs `claim_next_posts`, `set_copy`, `mark_pending`, `mark_publishing`, `mark_posted`, `mark_failed`, `auto_scrap_stale`
- writing `platform_status`
- reading `client_secrets`

Keep the RPC signatures stable and document them in HANDOFF.md.

### 11.2 Events the app sends to n8n (`POST ${N8N_WEBHOOK_URL}`)
Send one endpoint with the event name in the body. Retry 3 times with backoff, then log `post_events.type = 'dispatch_failed'`; the sweeper in §11.4 makes sure nothing is lost.
```json
{ "event": "post_queued",   "client_id": "uuid", "post_id": "uuid" }
{ "event": "decision",      "client_id": "uuid", "post_id": "uuid", "action": "publish" | "regenerate" | "scrap", "note": "string|null" }
{ "event": "sync_platforms","client_id": "uuid" }
{ "event": "retry",         "client_id": "uuid", "post_id": "uuid" }
```

### 11.3 Endpoints the app uses itself
- `POST /api/tech/login`, `POST /api/tech/logout`
- `POST /api/tech/upload-url` → `{ path, signedUrl, token }`
- `POST /api/tech/posts` with `{ photo_path, service_label, city }` → creates the post (`queued`), then sends `post_queued`
- `GET /api/tech/posts` → the tech's recent posts
- `POST /api/posts/:id/decision` with `{ decision: "APPROVE" | "REJECT", note? }` → calls `decide_post`; if the action isn't `ignore`, sends a `decision` event. Returns `{ action }`.
- `POST /api/push/subscribe`, `DELETE /api/push/subscribe`
- `POST /api/platforms/refresh` → sends `sync_platforms` (rate-limited to once per 10 minutes per client)
- Admin CRUD endpoints as needed

### 11.4 Reliability: webhooks only speed things up
Every 5 minutes n8n runs a **sweeper**, which is the source of truth:
- Claim queued posts for each client.
- Process `generating` posts that have no copy yet.
- Process `publishing` posts with `publish_started_at` null.
- Send reminders and auto-scraps.

So even if a webhook is lost, the post still moves forward within 5 minutes. Your job: keep the timestamp fields accurate and the RPCs idempotent.

---

## 12. Days without a post

- n8n writes `platform_status` daily (around 7am in each client's timezone), after every publish, and on the `sync_platforms` event. It uses the Graph API latest post for the Page and for Instagram media, and GBP once that's enabled.
- The app works out the days in the client's timezone (calendar days since `last_post_at`).
- A `null` `last_post_at` shows "No posts yet". A stale `checked_at` (more than 36 hours) shows a muted "Data may be out of date".
- Nudges are sent by n8n. The app only renders the tiles.

---

## 13. Default client settings (editable per client in admin)

| Setting | Default |
|---|---|
| `max_pending` (posts awaiting approval at once) | 3 |
| `max_attempts` | 2 (v1 + one redesign) |
| `reminder_hours` | 24 |
| `auto_scrap_hours` | 72 |
| `amber_days` / `red_days` | 3 / 7 |
| `nudge_audience` | both |
| `show_raw_photo` | true |
| `post_to_fb` / `post_to_ig` / `gbp_enabled` | true / true / false |
| Publish timing | Immediately on approval |

---

## 14. n8n mock mode (`N8N_MOCK=true`)

Build `lib/n8n/mock.ts` so the whole flow can be tested with no n8n. When an event would be sent to n8n, the mock runs it in-process (or as a background route):

- **`post_queued`:**
  - `claim_next_posts`.
  - Fake copy: a deterministic headline made from the service, badge = service short, a caption template and hashtags. If `OPENAI_API_KEY` is set, it can optionally call OpenAI.
  - `set_copy`, then `render`, then `mark_pending`, then `notify(post_ready)`.
- **`decision`:**
  - publish → wait 2 seconds, `mark_posted` with fake IDs, write `platform_status` to now, notify `posted`.
  - regenerate → new fake copy, layout B, render, pending, notify `post_v2_ready`.
  - scrap → `claim_next_posts`.
- **`sync_platforms`:** sets fake dates.

The admin "Simulate n8n" panel exposes the same mock steps manually (useful for demos).

---

## 15. Security and privacy

- Secrets live only in server env and `client_secrets`. Never send Meta tokens to the browser.
- Every route checks role and client membership. Add tests for cross-client access (an approver of client A must not see client B).
- Signed URLs for raw photos (1 hour); public designs at UUID paths.
- Rate limits: tech PIN, upload-url, platform refresh, and decision (per user).
- Validate uploads: images only, at most 15 MB before compression, and re-encode on the server via sharp during render.
- Store only what's needed. No face detection or other processing.

---

## 16. Quality bar

- Lighthouse PWA installable. Performance above 85 on mobile for the tech and approver views.
- Accessible: labels, focus states, contrast AA, works from 360px up to 1920px wide.
- **Cross-device test matrix:** iPhone Safari (browser and installed), Android Chrome (browser and installed), desktop Chrome, Edge, Firefox and macOS Safari. Every flow must work at 375px, 768px, 1280px and 1920px.
- Playwright runs the smoke tests at **both** a mobile viewport (375×812) and a desktop viewport (1440×900).
- Every async action shows progress and every failure shows a clear message with a retry option.
- TypeScript strict, no `any` in contracts. ESLint + Prettier.
- Unit tests:
  - text-fit engine
  - template zod schema
  - state machine RPCs (via a local Supabase or pg test container)
  - contract zod schemas
- Playwright smoke tests in mock mode:
  - tech upload → pending → approve → posted
  - reject → v2 → reject → scrapped → next queued post claimed

---

## 17. Phases and acceptance criteria (stop after each)

**Phase 1: Foundation**
- Repo, Next.js, Tailwind, Supabase project wiring, all migrations, RLS, buckets, RPCs, and a seed with client `atp` (placeholder brand).
- Admin bootstrap login.
- ✅ The migrations run cleanly. RPC unit tests pass. An admin can log in.

**Phase 2: Render engine + template editor**
- Ask for the Canva files first.
- Renderer, text-fit engine, render-preview endpoint, template editor with the reference overlay, and the ATP layouts A and B.
- ✅ Overlay comparison images in `docs/`. The long-text samples fit or truncate as the rules say. Output is a 1080×1350 JPEG under 1.5 MB in under 8 seconds.

**Phase 3: Tech view**
- Login, upload pipeline with compression, offline queue, my uploads.
- Desktop layout with drag and drop, paste and multi-file progress.
- ✅ Tested on iOS Safari and Android Chrome (or emulation). 5 photos queue and upload on a throttled connection. On desktop Chrome, 10 photos can be dragged in, including a HEIC file, and all are queued.

**Phase 4: Approver view + decisions**
- Tiles, tabs, cards, reject sheet, undo, history, post detail, client switcher.
- Desktop two-pane review, keyboard shortcuts, and live sync across devices through Realtime.
- ✅ `decide_post` is idempotent (double tap gives one action). Cross-client access is blocked. Approving on a phone removes the post from an open desktop session within 5 seconds, and the desktop user sees who approved it.

**Phase 5: PWA + push**
- Manifest, service worker, install guide, subscribe flow, `/api/internal/notify`, email-fallback list.
- ✅ A push is received on Android Chrome, on an iPhone with the app installed to the home screen, **and in desktop Chrome/Edge**. Tapping or clicking it deep-links to the post. A user with a phone and a laptop subscribed gets the push on both.

**Phase 6: Internal API + n8n events + mock**
- Every §11 endpoint, the outbound webhook client with retries, the mock mode, the admin simulate panel.
- ✅ Playwright end-to-end tests pass in mock mode. Contract examples are in HANDOFF.md.

**Phase 7: Admin completeness + deploy**
- Client wizard, Meta verify, approver invites, tech management, all-posts view with actions, test tools.
- Vercel deploy and the custom SMTP guide.
- ✅ Deployed URL working. A new test client can be onboarded **without code changes**.

---

## 18. HANDOFF.md (required at the end, for the n8n build)

Include:
1. Deployed base URL and every internal endpoint, with real example requests and responses.
2. Supabase project URL, **RPC names, signatures and return shapes**, and the table/column list for `posts`, `platform_status` and `client_secrets`.
3. The exact webhook payloads the app sends, and the retry behaviour.
4. Env var names (no values) that n8n needs: `INTERNAL_API_SECRET`, `N8N_WEBHOOK_SECRET`.
5. How to create a test post, and how to switch mock mode off.
6. Known limitations and TODOs.

---

## 19. Open questions (ask Deepak; don't assume)

1. Production domain or subdomain for the app.
2. App name shown on the phone's home screen: per client, or a single "Acero Posts" brand?
3. Tech PIN: one per client team (default), or one per tech?
4. Should approvers be able to **edit the caption** before approving (a small, high-value feature)? If yes: edit the caption text only, and record it in `history`.
5. Branding of the login emails (sender name and address).

---

## 20. Out of scope for now
- WhatsApp notifications (a possible extra notification channel later).
- Google Business Profile **posting** (the tile exists and stays "Not connected").
- Scheduling posts for "best time" (we publish immediately).
- Video posts, carousels, Stories/Reels.
- Billing and subscriptions for SaaS clients.
