# Decisions

Non-obvious choices, newest phase last. The brief (`SOCIAL_AUTOPILOT_BRIEF.md`) is the source of truth; anything here that departs from it says so.

## Phase 0: kickoff answers

Deepak asked me to decide the open questions (§19) and risks myself, except Supabase credentials, which Deepak will supply. These are the defaults I chose; any of them can be changed.

| # | Question | Decision |
|---|---|---|
| D1 | Agency name | The product belongs to **Acero Digital**, not Nomatic AI. The brief has been updated. |
| D2 | Production domain (§19.1) | Not chosen yet. Everything reads `NEXT_PUBLIC_APP_URL`, so the domain is one env change. |
| D3 | Home-screen app name (§19.2) | A **dynamic manifest per slug** (Phase 5): the client's name under `/c/[slug]` and `/t/[slug]`, and **"Acero Posts"** everywhere else. "Acero Posts" is a placeholder name. |
| D4 | Tech PIN (§19.3) | **One PIN per client team** (the brief's default). Techs pick their name, then enter the team PIN. |
| D5 | Caption editing (§19.4) | **Yes.** Approvers can edit the caption text only, when approving. `decide_post` takes an optional `p_caption`, and the edit is appended to `history` as `{kind:"caption_edit", before, after, edited_by, ...}`. |
| D6 | Login email branding (§19.5) | **Google Workspace SMTP**, sender `Acero Posts <team1@acerodigital.ai>`, with branded templates that use the `/auth/confirm` token-hash link. Setup guide: `docs/SMTP_SETUP.md`. (Chosen by Deepak.) |

## Phase 1: foundation

**D7: Next.js 16.4 with Cache Components switched off.** `create-next-app@latest` enables `cacheComponents` and `partialPrefetching`. Nearly every screen here is per-user and per-request (sessions, live queues), so static shells gain little, and Cache Components would force Suspense boundaries around every session read. I removed both flags. Next 16 renames `middleware.ts` to `proxy.ts`; ours only refreshes the Supabase session cookie.

**D8: DB tests run on PGlite, not Docker.** Docker isn't installed, and the brief allows "a local Supabase or pg test container". `tests/db/harness.ts` boots an in-memory Postgres 17 (PGlite) and loads `tests/db/supabase-stub.sql`, which provides what Supabase normally does: `anon`, `authenticated` and `service_role` roles (with BYPASSRLS), `auth.uid()`/`auth.jwt()`, `auth.users`, `storage.buckets`, and Supabase's default grants. Then it runs the real migrations and seed. Tests switch role with `SET LOCAL ROLE` and JWT claims, the way PostgREST does, so RLS and grants are exercised for real.
- *Limitation:* PGlite has one connection, so true concurrency (two n8n runs at the same moment) isn't tested. The functions rely on row locks (`FOR UPDATE`), an advisory lock in `claim_next_posts`, and `SKIP LOCKED`, which are standard Postgres behaviour.

**D9: `tech_pin_hash` lives in `client_secrets`, not `clients`.** This departs from §5.1. Approvers can read their `clients` row, and a bcrypt hash of a 4–6 digit PIN can be brute-forced offline in seconds. `client_secrets` is service-role only. The hash is bcrypt via `bcryptjs` (pure JS, so there's no native argon2 build to fail on Vercel).

**D10: Meta page token stored as plain text in `client_secrets`.** §5.1 allows this when Vault isn't used. n8n reads `client_secrets` directly with the service role (§11.1), and pgsodium/Vault would force n8n to call a decrypt function. The protection: RLS on with no policies, all grants revoked from `anon`/`authenticated`, and the token never leaves the server. Supabase also encrypts the disk at rest. This can be revisited later.

**D11: Browser roles never write tables.** `authenticated` has only SELECT (plus DELETE on its own push subscriptions); `anon` has nothing. Writes go through server routes using the service role after an auth check, or through the RPCs. That includes platform-admin writes, so the RLS policies only need to describe reads.

**D12: RPC conventions (the contract n8n relies on; documented again in HANDOFF.md).**
- **Errors:** every raised error starts with a stable code: `post_not_found`, `invalid_state`, `copy_missing`, `design_missing`, `forbidden`, `invalid_decision`, `invalid_input`, `not_authenticated`, `client_not_found`.
- **Same target state:** calling a transition when the post is already there returns the row unchanged, with no event. Calling it from an incompatible state raises `invalid_state`.
- **`mark_publishing`** returns `setof posts`: 1 row means this caller owns the publish step, 0 rows means another run already started it. This prevents double-posting to Facebook when the webhook and the sweeper race.
- **Actor:** every service RPC takes an optional last argument `p_actor` (default `'n8n'`, or `'system'` for `mark_rendered`), which lands in `post_events.actor`. Allowed values are `tech:<uuid>`, `user:<uuid>`, `n8n`, `system` and `mock`.
- **`mark_posted`** gains an optional `p_error` for partial failures (§6: "posted" with a warning chip). The brief's 5-argument call still works.

**D13: `decide_post` uses `auth.uid()` for logged-in callers and ignores `p_user`.** That way nobody can approve as someone else. Only the service role (which has no JWT subject) may pass `p_user`, and membership is still checked. Execution is granted to `authenticated` and `service_role` only.

**D14: Rejection clears the copy and design.** On reject #1, the current version is copied into `history`, then `headline`/`badge`/`caption`/`hashtags`/`alt_text`/`design_*` are set to null. §11.4's sweeper picks up "generating posts that have no copy yet", so a regenerating post must have no copy. `decided_by` and `decided_at` record the most recent decision, which powers "Already rejected by Mike".

**D15: Extra RPCs not in §5.3.**
- `create_post`: the tech upload path, so the `queued` event is written in the same transaction.
- `mark_reminded`: returns 0 or 1 rows, like `mark_publishing`, so a reminder is sent once.
- `rate_limit_hit`: see D16.
- Admin actions `retry_post`, `requeue_post` and `force_scrap`:
  - **`retry_post`** reads the latest `failed` event's `from_status`. A publish failure goes back to `publishing` with the approved copy kept. A generation failure goes back to `generating` with the same attempt and the copy cleared. It returns `{action: "publish" | "regenerate"}`, and the app then sends n8n the `retry` event.
  - **`requeue_post`** starts over at attempt 0 and keeps `history`.
  - **`force_scrap`** refuses `publishing` and `posted` posts.

**D16: Rate limits are stored in Postgres** (`rate_limits` table plus `rate_limit_hit(key, max, window_seconds)`). In-memory counters don't work across Vercel instances, and Upstash/Redis would add to the stack (§3).

**D17: `post_events` changes from §5.1.**
- `post_id` is nullable, so client-level events (e.g. `dispatch_failed` for `sync_platforms`) can be logged.
- A `seq` identity column provides a guaranteed order, because several events written in one transaction share a timestamp. `created_at` uses `clock_timestamp()`.
- UPDATE is blocked by a trigger; rows are removed only by cascade.

**D18: The `members` unique key uses `NULLS NOT DISTINCT`**, so a person can't be added as a platform admin (client_id null) twice. A CHECK constraint makes "client_id null" mean "admin role".

**D19: Magic links work across devices.** Supabase's default email template uses the PKCE flow, which fails when someone asks for a link on a laptop and opens it on a phone, or inside the Gmail app's browser. Both are common for approvers.
- `/auth/callback` handles the default PKCE link.
- `/auth/confirm` handles token-hash links: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/`.
- The README explains how to switch the email templates to the token-hash link (recommended).

**D20: Only bootstrap admins can sign themselves up.** `signInWithOtp` is called with `shouldCreateUser` set to true only for `ADMIN_EMAILS`. Approvers get accounts through admin invites (Phase 7). The login form gives every email the same "check your email" answer, so it can't be used to find out who has access.

**D21: Supabase keys.** Both the legacy `anon`/`service_role` JWT keys and the new `sb_publishable_…`/`sb_secret_…` keys work in the variables the brief names (`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

**D22: Migrations are applied with `supabase db push --remote=<url>`.** It uses only `SUPABASE_DB_URL` from `.env.local`; there's no `supabase login` and nothing from the machine's global Supabase config, as Deepak asked. `supabase/config.jsonc` (from `supabase init`) only matters if someone later runs the local Docker stack.

**D23: Seed placeholders.** `atp` is seeded with the brand colours from §9.1's sample template, ten plumbing services, a placeholder phone and website, and **placeholder cities**. All of these must be replaced with real data (admin UI in Phase 7, or SQL). The team PIN isn't seeded; it gets set in Phase 3.

**D24: npm** is the package manager (pnpm is installed too, but npm is the default on Vercel and needs no extra setup).

**D25: Supabase's built-in email isn't usable for real logins. RESOLVED 2026-11-27: Google Workspace SMTP is live and a branded login email was received and used.** On the live project it accepted the first email, which never arrived, then returned `429 over_email_send_rate_limit`. Custom SMTP is now needed **before** approvers are invited (moved forward from Phase 7). Until then, `npm run login-link` (dev only, localhost only) prints a one-time `/auth/confirm` link using the admin API, without sending email.

**D26: `SUPABASE_DB_URL` uses the IPv4 session pooler** (`aws-1-us-east-1.pooler.supabase.com:5432`, user `postgres.<ref>`). The project's direct host (`db.<ref>.supabase.co`) has only an IPv6 address, and this machine has no IPv6 route.

## Phase 2: render engine and template editor

**D27: For ATP, the designs win over §9 (decided by Deepak).** The Canva designs fix every piece of text (headline "The People Who Show Up™", tagline, 24/7 badge, footer, phone, website); only the photo changes.
- **On the image:** n8n's headline and badge are not drawn for ATP. `set_copy` still requires them (the contract stays unchanged), and they appear in the approver card and history.
- **Post text:** the caption and hashtags still come from n8n.
- **Other clients:** the engine still supports §9.1 text layers (headline, badge, city…) with the §9.2 fit rules, fully tested.

**D28: Template schema extension: an `svg` layer with a photo slot.** A Canva "Download → SVG" export contains the whole design: text as vector outlines, and every picture as an embedded image. `lib/render/canva.ts` marks one embedded image (by default the largest, which is the photo) with a `__SA_PHOTO__` placeholder. The renderer swaps in the job photo, cover-cropped to that image's exact aspect, so Canva's own clipping, masks, shadows and layer order apply unchanged. This is what makes the output match Canva to 0–1 px. At most one `svg` layer per template. Other §9.1 layers can be drawn on top.

**D29: No Satori (this departs from §3).** §3 names Satori for layout. Instead, the renderer builds one SVG document itself and rasterises it with `@resvg/resvg-js` (which §3 also lists), then sharp writes the JPEG. Reasons:
- **Exact text:** text is drawn as glyph outlines from opentype.js, the same font file and the same glyph advances/kerning used by the text-fit measurement, so what's measured is exactly what's drawn (§9.2 rule 6, stronger than passing lines to Satori).
- **The Canva layer:** it's an SVG that resvg must render anyway.
- **Coordinates:** every layer is absolutely positioned, so Satori's flexbox adds nothing.
- **Determinism:** no font loading or substitution happens in the rasteriser (`loadSystemFonts: false`), and the output is byte-identical for equal inputs (tested).
- **Bug found:** opentype.js 2.0 draws glyph outlines upside down through `glyph.getPath`, so outlines are transformed by our own code (a regression test covers it).

**D30: The Decalotype font isn't needed.** Canva exports the text as outlines, and Decalotype is licensed only inside Canva. If a future layout needs live Decalotype text, Acero Digital would need a desktop licence for it.

**D31: Brand assets use content-hashed file names** (`brand/atp/layout-a-94c09b363d.svg`), so the in-memory caches (assets, fonts) can never serve stale content. `assets/brand/<slug>/` mirrors the bucket for tests and scripts. `scripts/import-canva-template.ts` prepares, uploads and saves a layout; `scripts/compare-render.ts` produces the §9.6 overlay comparison.

**D32: `render-preview` is `POST /api/admin/render-preview`**, not GET, because a template JSON can be several KB. It returns `image/jpeg`, with the timing, size and warnings in `X-Render-*` headers.

**D33: Overlay acceptance (§9.6) results.** The full sheets are in `docs/render-comparison/`.

| Layout | Best alignment shift | Mean abs diff (0–255) | Render | JPEG |
|---|---|---|---|---|
| A | 0 px, 0 px | 8.3 | 1.9 s | 371 KB |
| B | 0 px, −1 px | 8.2 | 1.4 s | 338 KB |

The remaining difference is anti-aliasing along edges, because Canva's PNG was exported at 1620 px and downscaled, while ours is drawn natively at 1080. The 50% blend shows no ghosting.

**D34: Render timing.**
- **Locally:** 1.4–1.9 s for a warm render. The first render on a server instance takes about 5 s, because it downloads the ~3.5 MB SVG from the brand bucket, and the result is then cached.
- **On Vercel:** to be confirmed in Phase 7 against §9.4's 8 s limit. If the cold start is too slow, the fix is to pre-rasterise the fixed artwork at import time.
- **Measured on Vercel (2026-11-27, iad1, socialmediaautomator.vercel.app):** server render 1.8–2.6 s (layouts A and B), and at most 5.5 s for the whole request on a cold start. That is within the 8 s limit, so no pre-rasterising is needed. Output sizes are byte-identical to local renders (371 KB / 338 KB).

**D35: Template editor.** The JSON is edited with CodeMirror 6 (bundled, unlike Monaco, which loads from a CDN), with zod errors listed by path.
- **Preview:** a live preview 700 ms after typing stops, with short, long and extreme sample text and portrait, landscape or uploaded sample photos.
- **Reference overlay:** an opacity slider plus a "Difference" blend mode (matching pixels turn black).
- **Uploads:** Canva SVG import and reference upload.
- **History:** every save keeps the previous version in `template_history`.
- **Not built:** dragging layers, the brief's "optional" item.

## Phase 3: tech view

**D36: Tech sessions.**
- **Cookie:** `sa_tech` is an httpOnly cookie (path `/`, SameSite Lax, Secure in production, 90 days) holding a jose HS256 token with `tid`, `cid`, `slug` and `pv`.
- **PIN fingerprint:** `pv` is a fingerprint of the current PIN hash. Resetting the PIN (`scripts/set-tech-pin.ts`) therefore logs out every tech of that client.
- **Re-checked on every request:** the tech and client are still active and the PIN is unchanged. So deactivating a tech takes effect immediately, without waiting 90 days.
- **Login guards:**
  - PIN attempts are limited to 5 per 15 minutes per IP and client, and this limit fails closed: if the limiter's database call fails, the attempt is refused.
  - bcrypt always runs, so timing doesn't reveal which tech names are valid.
  - Tech names for a client are visible on `/t/<slug>` without logging in; §7 requires techs to pick their name.

**D37: Uploads are idempotent** (migration `20261127000005`). `posts.photo_path` is unique, and `create_post` returns the existing post when called again with the same path, writing no second event. The phone's offline queue can therefore safely retry "create post" after a lost response.

**D38: HEIC is converted in the browser; the original is never uploaded (this departs from §8.1).** Sharp's prebuilt binaries (as deployed on Vercel) include libheif without the HEVC decoder, so the server can't read iPhone HEIC files.
- **Conversion:** Safari decodes HEIC natively. Elsewhere, `heic2any` (libheif compiled to WASM, MIT) is loaded on demand.
- **Failure:** if both fail, that file shows a per-file error ("Export it as JPEG and try again").
- **Contract:** `POST /api/tech/upload-url` accepts `image/jpeg`, `image/png` and `image/webp` only.

**D39: Upload queue design.**
- **Storage:** IndexedDB (`acero-posts` / `upload-queue`) keeps the compressed photo, the service and the city, so a closed tab or dead signal loses nothing. The steps are upload-url, then a PUT with XHR progress, then create post. Once the photo is in storage its path is saved, so a retry only repeats "create post".
- **Retries:** backoff of 2 s, 4 s, 8 s and so on, up to 5 minutes. The queue also wakes on `online`, on tab focus and every 30 s.
  - A 401 pauses the queue until the tech logs in again.
  - A 422 `photo_missing` re-uploads the photo.
  - Other 4xx responses mark the item failed, with "Try again" and "Remove" buttons.
- **Concurrency:** up to 3 items at once, and a Web Lock means only one tab processes the queue.
- **Verified in the browser:** 5 photos with 3 forced network failures all arrived with no duplicates, and an offline send survived a page reload.

**D40: Phone photos are prepared to the brief's numbers.** The longest side is 2048 px, the output is JPEG at quality 0.85, and the EXIF orientation is applied by `createImageBitmap(..., { imageOrientation: "from-image" })`. PNG and WebP are converted to JPEG too, so the server always receives an upright JPEG with no metadata (location data is stripped as a side effect, which is better for privacy).

**D41: The "Take photo" button depends on capability (§8.1).** It shows only when `(pointer: coarse)` matches and `enumerateDevices()` reports a `videoinput`. Desktops get the drag-and-drop zone instead, which also accepts paste. Phones get "Take photo" (`capture="environment"`) and "Upload".

**D42: "My uploads" shows the rendered design thumbnail (public URL) once it exists, otherwise a placeholder.** Raw photos aren't shown back, which avoids signed-URL downloads of full photos on mobile data. The list refreshes every 20 s while the tab is visible, and right after a send.

**D43: The ATP brand is set from the design files.**
- **Colours:** navy `#001848` and red `#E00018`, sampled from the Canva reference.
- **Contact details and logo:** phone `(214) 308-2287`, website `www.anytimeplumbing365.com`, and the horizontal logo served by `GET /api/public/logo/<slug>` (public, cached for 1 hour).
- **Cities:** the 68 DFW cities listed on anytimeplumbing365.com/area (taken 2026-11-27, as Deepak asked).

**D44: The n8n event client was built in Phase 3** (`lib/n8n/client.ts`), because a tech's upload must send `post_queued`.
- **Delivery:** the event is dispatched with `after()`, once the response has been sent.
- **Retries:** at 0, 0.5 and 1.5 s, with a 5 s timeout. No retry on 4xx, except 408 and 429.
- **On final failure:** a `dispatch_failed` post event is written.
- **Mock:** with `N8N_MOCK=true` it only logs until the Phase 6 mock exists.

**D45: Admin scripts until Phase 7.** `scripts/set-tech-pin.ts` sets the PIN and adds techs, and `scripts/set-client-brand.ts` sets the logo, colours, phone and website. The local test PIN is kept only in `.env.local` as `TECH_PIN`.

## Phase 4: approver view

**D46: Two layouts in one page, chosen by CSS.** The phone feed (`lg:hidden`) and the desktop two-pane review (`hidden lg:grid`) are both rendered and switched with CSS at 1024 px. This avoids a flash of the wrong layout on first paint, and with at most `max_pending` posts the duplicate markup costs nothing. Keyboard shortcuts only act at desktop widths.

**D47: Live updates.**
- **Realtime:** Supabase Realtime `postgres_changes` on `posts` and `platform_status`, filtered by `client_id`. Realtime applies RLS, so an approver only receives their own client's rows.
- **Per change:** each change triggers a debounced re-fetch (250 ms) rather than patching state, which keeps the lists simple and correct.
- **Fallback:** 20-second polling (and a refresh when the tab becomes visible) covers networks that block websockets. The header shows "Live" or "Auto-refresh".
- **Migration `20261127000006`:** adds `platform_status` to the Realtime publication.
- **Measured:** an approval made elsewhere disappeared from an open desktop list 1.1 s later.

**D48: Undo window.** The decision is sent only after the 5-second Undo window (`lib/approver/use-decisions.ts`). If the page is closed or navigated away during the window, pending decisions are sent immediately (`fetch(..., { keepalive: true })` on `pagehide` and unmount), so closing the app never drops an approval. Undo cancels before anything is sent: "Undone. Nothing was sent."

**D49: "Already approved by Mike".** It shows in two situations:
- `decide_post` returns `ignore` with `decided_by_name`, when someone else decided first.
- A post leaves the pending list via Realtime without this user deciding it.

Names come from the reply, then this client's `members`, then the names stored in `history`. The last covers platform admins, who aren't client members.

**D50: The raw photo is a signed URL from `GET /api/posts/:id/photo`** (1 hour, private cache 5 minutes), only when `show_raw_photo` is on. The post is first read through RLS as the user, so the 404/403 behaviour matches access rights.

**D51: `POST /api/platforms/refresh`** requires `can_access_client`, is limited to 1 per 10 minutes per client (`rate_limits`), and sends `sync_platforms` to n8n after responding. Decisions are limited to 60 per minute per user.

**D52: `scripts/seed-test-posts.ts`** creates realistic test posts (pending, posted with a partial failure, scrapped after two rejections), with real rendered designs, through the same RPCs n8n uses. `--clean` deletes every post made by "Test Tech". `lib/n8n/fake-copy.ts` is the deterministic copy the Phase 6 mock will reuse.

**D53: Tab title.** It shows "(2) Pending · Client" through a small `useDocumentTitle` hook. Next's metadata `<title>` comes first in `<head>` and wins over a rendered `<title>`, so the hook sets `document.title` and re-applies it if Next rewrites the head.

**Known gap:** cross-client access is covered by the database RLS tests and the decide_post membership check, but not yet by an end-to-end browser test with a real second approver account. That needs a test approver login, created by an admin invite in Phase 7 or on request.

## Phase 5: PWA and push

**D54: A manifest per client and per role (resolves D3).**
- **Files:** `/c/<slug>/manifest.webmanifest` serves the approver app (name = client name, starts at `/c/<slug>`) and `/t/<slug>/manifest.webmanifest` the tech app ("<client> Upload", starts at `/t/<slug>`). `id` differs, so both can be installed.
- **Scope:** `/`, so login, logout and deep links stay inside the installed app.
- **Generic:** "Acero Posts" (`app/manifest.ts`) for login and admin.
- **Icons:** `/api/public/icon/<slug>?size=…` places the client's logo (margins trimmed) on white, with a maskable variant whose logo sits inside the safe zone. Static generic icons are in `public/icons` (`scripts/make-icons.ts`). The Android notification badge is a white tick.
- **Possible improvement:** a dedicated square icon, e.g. ATP's mascot alone, would read better than the wide logo.

**D55: Service worker (`public/sw.js`).**
- **Caching:** network-first for pages, with the precached `/offline` page as fallback (posts are live data, so pages are never served stale). Cache-first for `/_next/static` and `/icons`. `/api` and `/auth` are never cached.
- **Push:** a notification with its icon, badge, tag (v2 replaces v1) and `data.url`. `setAppBadge` runs when the payload includes a count.
- **Click:** focuses an open window with the exact URL, otherwise navigates an open window, otherwise opens a new one.
- **`pushsubscriptionchange`:** re-registers through `/api/push/subscribe` with `old_endpoint`. Moving a subscription requires the same logged-in owner, so a leaked endpoint can't redirect someone's notifications.

**D56: Who receives a notification.**
- **"approvers":** the client's members with role approver or admin, and *every* subscription of those users, whichever client page they subscribed from. That means phone and laptop both get it. Platform admins aren't included unless they're also members.
- **"techs":** subscriptions with a `tech_id` for that client.
- **Email fallback:** approvers with `notify_email_fallback` and an email who had no successful delivery in this call. That includes approvers with no subscriptions at all.
- **Pruning:** 404/410 deletes the subscription. Other failures add 1 to `failed_count`, and success resets it and sets `last_success_at`.
- **Urgency:** high for post_ready, post_v2_ready and publish_failed. TTL is 24 h.
- **Audit:** a `notified` post event records the counts.

**D57: VAPID subject is `https://acerodigital.ai`.** Push services see this contact. It's the agency's website rather than a personal email, and it can be changed in env.

**D58: Subscribing.**
- **User gesture:** subscribing only happens from a tap, which iOS requires.
- **iPhone:** a 3-step "Add to Home Screen" guide while not installed (`navigator.standalone` / display-mode), because iOS 16.4+ only allows push for installed apps.
- **Android:** the Chrome install prompt (`beforeinstallprompt`) is offered as "Install app". Push also works in the browser there.
- **Desktop:** "Get notified on this computer", with no install guide.
- **Blocked or unsupported:** the card explains the email fallback.
- **Dismissing:** "Not now" hides the card for 7 days and leaves a small link.
- **When on:** the card collapses to a status line with "Send a test" (`POST /api/push/test`, 5 per 10 minutes) and "Turn off".
- **Platform checks:** detection is by capability. The user agent is used only to choose iOS or Android install wording.

**D59: Live test (`npm run test:live`).**
- **What it does:** exercises `/api/internal/notify` against the real Supabase project, with a local HTTPS stand-in for the push service. It decrypts the actual encrypted payloads (aes128gcm) to assert the title, body and deep link, plus the 410 pruning, failure counts and email fallback, then cleans up.
- **Trust:** the stand-in's throwaway certificate is trusted via `NODE_EXTRA_CA_CERTS`. TLS verification is never disabled.
- **Scope:** kept out of `npm test`, because it needs the live database.

## Deploy (brought forward from Phase 7 for device push tests)

**D60: Login links follow the address that asked for them.** `signInWithOtp` sets `emailRedirectTo` to `<NEXT_PUBLIC_APP_URL>/auth/confirm?next=…`, and the email templates link to `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email` (or `type=invite`). The same Supabase project then serves localhost, Vercel and production; each address must be in Authentication → Redirect URLs. `/auth/confirm` also accepts the PKCE `code` from Supabase's default templates, so logins keep working until the templates are updated.

**D61: Deploys go GitHub → Vercel (chosen by Deepak).**
- **Production:** pushing the production branch (usually `main`) deploys to the project's `*.vercel.app` address. Other branches become preview deployments, which Vercel locks behind a Vercel login by default, so phones can't open them for push tests.
- **Env vars:** set in Vercel (Project → Settings → Environment Variables), listed in README → Deploying. `SUPABASE_DB_URL` and `TECH_PIN` are local-only and never go to Vercel.
- **Rebuilds:** `NEXT_PUBLIC_*` values are inlined at build time, so changing them needs a redeploy.
- **Upload size:** `.vercelignore` keeps the Canva sources, docs and tests out of the build upload.
- **Before n8n:** `N8N_MOCK=true` stays on until n8n is connected.

## Phase 6: internal API, n8n events and mock

**D62: One render pipeline** (`lib/pipeline/render-post.ts`), shared by `POST /api/internal/render` and the mock.
- **Template data:** headline, badge, city, service, phone, website and client name go to the template (ATP's fixed design ignores them).
- **Design file:** uploaded to `designs/<slug>/<post_id>-v<attempt>-<layout>.jpg` with `upsert` and `Cache-Control: 3600`, so a re-render of the same version doesn't stay stale for long.
- **Record:** `mark_rendered` runs with the caller's actor. The status is never changed (n8n calls `mark_pending`).

**D63: `GET /api/internal/post/:id`** returns every post column, the client without templates or secrets (`CLIENT_FIELDS_FOR_N8N`), and a 1-hour signed photo URL with its expiry time.

**D64: Notify is a library** (`lib/push/notify.ts`), so the route and the mock behave identically, including the `notified` event (actor `n8n` or `mock`).

**D65: The mock (§14) follows the real flow.** It uses the same RPCs, records actor `mock`, runs inside `after()` (`sendEvent` awaits it), and the 2-second publish delay is kept.
- **Fake data:** fake platform ids and permalinks per `post_to_fb`/`post_to_ig`, and `platform_status` written with `source: "app"`.
- **Failures:** a design failure becomes `mark_failed`, and an `invalid_state` from a concurrent run is ignored.
- **OpenAI:** the brief makes this optional, and it is **not** called; the copy comes from `lib/n8n/fake-copy.ts`.
- **Sweeper:** `mockSweep` implements §11.4 and is the reference for the n8n sweeper. The admin panel at `/admin/clients/[id]/simulate` runs it and the other steps on demand (409 `mock_off` when `N8N_MOCK` is false).

**D66: Bug fixed: a version 2 stayed hidden after rejecting version 1.**
- **Cause:** the approver's optimistic "decided" list hid a post by id. After a reject, version 2 of the same post was hidden until a reload.
- **Fix:** the list now records *which attempt* was decided and hides only that one.
- **How it was found:** the Playwright reject → v2 test.

**D67: Playwright** (`npm run test:e2e`).
- **Viewports:** two projects, 375×812 (touch) and 1440×900.
- **Ordering:** run serially against the shared `atp` client, with test posts by "Test Tech" cleaned before and after.
- **Logins:**
  - The approver logs in through a one-time admin-generated link (no email sent).
  - The tech logs in through the real PIN screen, with `TECH_PIN` from `.env.local`.
- **Queue test:** the reject flow temporarily sets `max_pending = 1` (restored in `finally`), to prove the next queued photo is claimed after a scrap.
- **Not in e2e:** cross-client isolation is proven in the database RLS tests, not here.

## Phase 7: admin console (onboarding, posts, tools)

**D68: Every admin write goes through `/api/admin/*`.** Each route calls `requireAdminApi()` (platform admins only) and checks its body with a strict zod schema (`lib/contracts/admin-clients.ts`, `parseBody`), so unknown fields are refused. Writes use the service role; status changes still go only through the RPCs, with actor `user:<admin id>`.

**D69: Onboarding needs no code or deploy.**
- **Steps:** `+ New client` (name, web address, time zone), then the client page: brand, services and cities, copy guidance, workflow, platforms and Meta, team, templates.
- **Checklist:** 9 items on the client page (logo, a service, a city, layouts A and B, PIN, a technician, an approver, Meta). Meta is listed but only needed to publish.
- **Slug:** 2–40 lowercase letters, numbers and dashes; a duplicate gets 409 `slug_taken`. It can't be changed later, because it's in every link and storage path.
- **Proof:** `tests/e2e/onboarding.spec.ts` creates a client through the UI, sets it up, imports the Canva SVGs, and has its technician upload a photo that becomes pending. It deletes everything afterwards.

**D70: Meta is verified before it's saved.** `verifyMetaPage` reads the Page name and linked Instagram account from the Graph API with the token in the `Authorization` header (never in the URL). Only a passing check saves the Page id, Instagram id and token to `client_secrets`. The admin screen shows the token as `••••` plus its last 4 characters and never sends it back.

**D71: Approvers are invited by email.** `inviteUserByEmail` with a link to `/auth/confirm?next=/c/<slug>`. If the person already has an account, nothing is sent and they're added as a member; they log in as usual. Email rate limits come back as 429 with a plain message.

**D72: Admin post actions** (All posts → a post):
- **Retry** (failed): `retry_post`, then event `retry`.
- **Re-queue** (failed or scrapped): `requeue_post`, then event `post_queued`.
- **Force scrap** (anything not posted, publishing or scrapped): `force_scrap`, then event `decision` with `action: "scrap"`, so n8n claims the next queued photo.
- **Re-render** (generating or pending): renders again with the current template; the status doesn't change.

**D73: Test tools** (`/admin/tools`): send a test push to a person's devices, and create a test post from a sample photo as the client's "Test Tech" (created if missing) through the normal `create_post` path.

**D74: The service worker doesn't cache build files on localhost.** In development the build serves changing files under the same URLs, so cache-first served stale CSS (a missing Tailwind class). Cache-first for `/_next/static` and `/icons` now applies only off localhost, and `VERSION` went to `v2` to clear old caches.

**D75: Custom domain.** The app runs on the vercel.app address. To move to a custom domain: add it in Vercel, set `NEXT_PUBLIC_APP_URL` and redeploy, add `https://<domain>/**` to Supabase Redirect URLs, and update n8n's base URL. Installed phone apps and push subscriptions are tied to the old address, so users reinstall and turn notifications on again.

## Going live: the n8n build

**D76: n8n runs on a 2,500-runs-a-month budget (Deepak's Starter plan).** One workflow, three triggers: app events, a sweep every 30 minutes (1,440 runs) and a daily run at 7:00 Central (30 runs). About 2 runs per post on top, so roughly 300 posts a month fit. Generate and publish happen inside the run that started them (no sub-workflows), and publishing returns the next claimed photos so they're written in the same run.

**D77: The app does the bookkeeping and the posting; n8n does the schedule and the AI.** The brief put publishing in n8n, but n8n's Code node can't make web requests, and building Facebook + Instagram (container, wait, publish) out of HTTP nodes would be fragile and hard to test. So:
- `POST /api/internal/jobs` plans the work; `/post/:id/generated` takes the AI answer; `/post/:id/publish` posts (all with `x-sa-secret`).
- The Meta token never leaves the app and the database; n8n needs only the app secret and an AI key.
- Publishing has unit tests with a fake Graph API (`tests/unit/meta-publish.test.ts`).
- The RPC contract (HANDOFF §2) is unchanged; the job endpoints call it with actor `n8n`.

**D78: The writing rules live in the app** (`lib/n8n/copy-prompt.ts`). The prompt includes the client's voice, SEO keywords and phone, and on version 2 the rejected copy and the approver's note. The answer is checked and normalised: base hashtags always first, case-insensitive de-duplication, city and service tags added, badge = the service's short name, no hashtags in the caption, headline ≤ 60, caption ≤ 700. It accepts the model's answer in any shape n8n hands over (object, JSON text in a code fence, or the OpenAI Responses structure). A refusal or unusable answer marks the post failed with the reason; an admin can retry.

**D79: AI model.** The n8n node uses OpenAI `gpt-4.1-mini` with image detail "low" (cheap, fast, good enough to describe a job photo), on n8n's free AI credits to start. Switch the node's credential to your own OpenAI key for production; the model can be changed in the node without touching the app.

**D80: Platform sync is done by the app** (daily and on the Refresh tap): the latest Page post and Instagram media from the Graph API. The Page token is fetched from the system-user token each time.

**D81: Privacy policy** at `/privacy` (public), with data-deletion instructions at `/privacy#data-deletion`, for publishing the Meta app.

## Daily post limit

**D82: Admin "Posts per day" setting (requested by Deepak).** Client → Workflow → *Posts per day* (empty = no limit, the old behaviour) and *Held posts go out at* (default 9:00 AM, client time zone).
- **How it works:** publishing now goes through `publish_slot` (migration 000007), which is `mark_publishing` plus the limit. Counted per client per local day, by `publish_started_at`.
- **Order:** first approved, first posted. An approved post beyond the limit stays `publishing` with `scheduled_for` set (one day further per `max_posts_per_day` held posts ahead of it) and a `scheduled` event. The sweep releases it at or after that time.
- **No double slot:** a per-client lock inside `publish_slot` means two approvals at the same moment can't both take the last slot.
- **Reviewing continues:** held posts don't count toward `max_pending`, so approvers can keep reviewing while approved posts wait.
- **What people see:** approvers get "Scheduled · Tomorrow, 9:00 AM" on the Posted tab and "Approved. Scheduled to go out …" on the post; technicians see "Scheduled".
- **Admin actions:** Force scrap still works on a held post; Retry of a failed publish goes through the same limit.

## Corrections by the technician

**D83: Approvers can send a post back to the technician (requested by Deepak).** Reject now asks *what's wrong*:
- **The writing or the design:** AI redesign, as before (uses a version; the last version scraps).
- **The photo or the job details:** `decide_post(..., 'FIX', note)` (note required) → status `needs_fix` (migrations 000008–000009), a `fix_requested` history entry and event, and a push to **that technician's** devices only ("Fix needed: …" with the note; `notifyClient` takes `tech_id`). n8n isn't involved. It has the same 5-second undo and double-tap protection as the other decisions.
- **The technician:** "My uploads" shows *Fix needed* with the note → **Fix it**: new photo (same preparation and signed upload as normal uploads), service, city, optional note → `POST /api/tech/posts/:id/fix` → `submit_fix`: back to `queued` with the changes, keeping its place in the queue (`created_at`), versions starting again at 1, and a `fix_submitted` history entry (what changed). Then the usual `post_queued` → n8n → design → "New post ready".
- **Approvers see** a *With the technician (n)* box on the Pending tab, and the history shows "Sent back to the technician" and "Fixed by … · changed new photo, city".
- **Slots and versions:** a post waiting for a fix doesn't take a review slot, and doesn't use up a version. Designs after a fix get a `-f<n>` file suffix, so the earlier design in the history isn't overwritten.
- **Not automatic:** a post left in `needs_fix` stays there (no reminder or auto-scrap yet); an admin can Force scrap it.

**D84: The browser tests share the live database.** Since go-live, the e2e tests that approve posts must not run against the production project: the live n8n workflow and the daily limit could publish a test post for real. `tests/e2e/fix.spec.ts` never approves. All e2e tests need `TECH_PIN` in `.env.local` to match the current team PIN.

**D85: The technician sees every post, and fixes by editing it (requested by Deepak; replaces the fix step of D83).**
- **Read-only view:** tapping any upload in the tech app opens it as the approver sees it: the design, caption and hashtags, plus its status. "Only the office can change it."
- **Editable when sent back:** while a post `needs_fix`, the same view becomes the edit panel, with the approver's note on top. The technician can replace the photo and/or edit the caption, and add a note. The layout, headline and hashtags stay fixed; service and city are no longer changed in a fix (a wrong city is corrected in the caption).
- **No new AI round:** `submit_fix` (migration 000010) keeps the copy.
  - **Caption or note only:** back to `pending_approval` at once, with the same version and design.
  - **New photo:** `generating` with the copy kept; `POST /api/tech/posts/:id/fix` re-renders the design in the same layout (file suffix `-f<n>`), then `mark_pending`. If the render fails the post is marked failed with the reason, and the technician is told their fix was saved.
- **Approvers** get "Fixed post ready". The history shows "Fixed by … · Changed the photo, the caption".

## Branding

**D86: The app is "ACERO Posting Tool" with the Acero Digital icon everywhere (requested by Deepak).**
- **Name:** every install (admin, approver `/c/<slug>`, technician `/t/<slug>`) is named "ACERO Posting Tool" on the home screen. The client's name still shows inside the app and in page titles. This replaces the per-client "<Client> Posts" / "<Client> Upload" names and client-logo icons of D3; `/api/public/icon/[slug]` is removed.
- **Icons:** generated by `scripts/make-icons.ts` from the square Acero logo (blue with the yellow "A"): `icon-192/512`, `apple-touch-icon`, `maskable-512` (mark inside the safe zone), `favicon.ico`, and a white "A" notification badge. Theme colour `#011189`.
- **Logo in the app:** the wide logo (`public/brand/acero-logo.png`) on the login page and in the admin header.
- **Phones that already installed the app** pick up the new icon when the browser refreshes the manifest (the service worker cache is now `v3`); on iPhone the icon only changes after removing and re-adding the app to the Home Screen.

## Technician access

**D87: Each technician has their own PIN (requested by Deepak; replaces the team PIN of §7/D36).**
- **Why:** one person handles one client's posts. With a shared team PIN anyone who knew it could log in as any name on that team. Now a technician can only log in as themselves; their session is tied to their one client (`/t/<slug>`, cookie `cid`), and they only see their own posts.
- **Storage:** `tech_secrets (tech_id, pin_hash, from_team_pin)` (migration 000011), service role only like `client_secrets`. `client_secrets.tech_pin_hash` is no longer used; it is kept until this code is deployed and can be dropped in a later migration.
- **No lock-out on deploy:** the migration copies the old team PIN hash to every existing technician (`from_team_pin = true`). Same hash, so open sessions stay valid and everyone logs in with the PIN they know until the office sets their own. Admin shows "Old team PIN: set their own" until then.
- **Admin → Team:** add a technician with name + PIN; per technician "Set PIN" / "Change PIN" (`POST /api/admin/techs/:id/pin`). Changing a PIN logs out only that technician (the session's PIN fingerprint is now per technician). The checklist item is "Every technician has their own PIN".
- **Login:** "Pick your name, then enter your PIN." A technician with no PIN is told to ask the office. bcrypt always runs (against a dummy hash for unknown techs), so timing doesn't reveal names.

## Two ways to make a post

**D88: The technician chooses "Photo: AI makes the post" or "My own design" (requested by Deepak).**
- **AI (as before):** job photos + service + city → n8n writes the copy, the template makes the design.
- **Own design:** one finished post image + service + city + the technician's caption (and optional extra hashtags; the client's base hashtags are always added, deduped, max 30). `POST /api/tech/posts` with `mode: "own"` → `create_own_post` (migration 000013, `posts.source = 'own'`) creates it in `generating` with the copy, the app stores the design and calls `mark_pending`; approvers get "New post ready". No n8n run and no AI. Service and city are still asked so lists, badges and history work the same.
- **Design preparation:** EXIF rotation, transparency → white, white bars if taller than 4:5 or wider than 1.91:1 (Instagram's limits; nothing is cropped so text at the edges stays), 1080px-wide JPEG at `designs/<slug>/<post_id>-own[-f<n>].jpg`. The phone uploads designs at JPEG quality 0.95 (photos stay at 0.85).
- **Approval:** the same screens, marked "Technician's own design" (no "Version x of y"). Rejecting can only **send it back to the technician** (FIX, note required); `decide_post` refuses REJECT for own designs. In the fix panel the technician can replace the design (used as it is, no template) and/or edit the caption.
- **Guards:** the n8n generate/record steps ignore own designs; admin Retry/Requeue are refused for an own design that failed before publishing (ask the technician to send it again); Re-render re-processes the uploaded design.
- **Limits:** own designs that are pending count toward `max_pending` like any other post; the daily post limit applies as usual. The technician's choice of mode is remembered on the phone.

## Training the AI on captions

**D89: Admins can teach the AI how to write captions (requested by Deepak).** Three layers, all in the prompt the app builds for n8n (so no n8n change):
- **Master writing rules (Admin → Settings):** editable text for every client, stored in `app_settings` (`caption_rules`, migration 000014, service role only). Empty or unchanged = the built-in default (`DEFAULT_CAPTION_RULES`). The output format after them (lengths, call to action with the phone, hashtags, JSON shape) stays fixed in code, because the app parses the answer.
- **Per client (client → Caption writing (AI)):** brand voice, SEO keywords and base hashtags as before, plus **instructions** (up to 2,000 characters; they win over the master rules) and up to **5 example captions** the client likes (style examples, "never copy them").
- **Learning from approved posts:** on by default per client (`learn_from_approved`). The AI also sees the captions of the client's 5 most recently approved AI posts (status publishing/posted, newest decision first), including approvers' caption edits. Own designs (D88) are left out.
- **Preview:** "Preview what the AI is told" on the client page shows the exact system and user prompt for the next photo (`GET /api/admin/clients/:id/prompt-preview`); nothing is sent to the AI.
- Changes apply to the next post that goes to the AI; posts already written aren't rewritten.

## Monthly AI content calendar

**D90: Every month the AI plans and makes ~2 posts a week on top of the technicians' posts (requested by Deepak).** Recommended options accepted: AI picture with no text + the client's template on top; topics are tips, seasonal advice, service explainers, FAQs, "why us" and local (never fake "finished job" images); calendar posts don't count toward the daily limit and publish on their own dates.
- **Settings (client → Content calendar (AI), migration 000015):** on/off (`calendar_enabled`, off by default), posting days (`calendar_days`, ISO weekdays, default Tue + Fri), time (`calendar_hour`, default 10 am client time), reminder interval (`calendar_reminder_hours`, default 6) and competitors (`competitors`, up to 10 URLs). Buttons "Plan this month now" / "Plan next month now" (`POST /api/admin/clients/:id/calendar`) start or restart a failed plan.
- **Planning:** the daily 7 am run creates this month's calendar for every enabled client that has none (so on the 1st, or the day it's switched on). The calendar's slots are the posting days in that month at least 2 days after planning starts. n8n runs the planning job with OpenAI Responses (gpt-4.1 + web search: the client's website, competitors, seasonal/local issues), the app checks the JSON (`lib/calendar/plan.ts`: one post per known slot, cities from the client's list, kinds from a fixed list) and saves it (`save_calendar`) → approvers get "content calendar is ready". It fails after 45 minutes without an answer, and says so in Admin.
- **Approval (`/c/<slug>/calendar`):** approvers see every planned post (date, kind, topic, headline, picture description, "why these topics"), can edit a topic/headline/picture, remove posts, then **Approve calendar**, or **Ask for a new plan** with a note (the AI re-plans with it). `decide_calendar` checks membership. Until approved, approvers get a push every `calendar_reminder_hours` (the 30-minute sweep). The approver home shows a banner while one is waiting.
- **Making the posts:** 3 days before each date the sweep turns the item into a post (`create_calendar_post`, `posts.source = 'calendar'`, `scheduled_for` = the date, no technician). n8n makes the picture (gpt-image-2 through the OpenAI images API in an HTTP Request node, so OpenAI's real error text reaches the app; gpt-image-1 and dall-e-3 are retired for this key; 1024×1536, medium quality, prompt in `buildImagePrompt`: realistic, no text/logos/faces) and PUTs it to a signed upload URL in `uploads/<slug>/calendar/`; the app records it (`set_post_image`) and returns the caption job (the normal copy step, with a calendar version of the prompt: advice on the topic, never "a job we did"). Then the template, pending approval and notifications work as for any post, marked "AI calendar post · goes out <date>".
- **Rejecting:** goes back to the AI (new picture and caption with the note, up to `max_attempts`); there's no technician to send it to. Items whose date passed more than a day before they could be made are skipped.
- **Publishing:** approved calendar posts wait until their date and then go out (`publish_slot`); they aren't counted against the daily limit, don't hold back technicians' posts, and don't take technicians' review slots (`claim_next_posts`). Approved calendar captions also feed "learn from approved posts" (D89).
- **Cost (OpenAI):** one planning run with web search per client per month plus ~9 pictures at roughly 4–7¢ each: about $1–2 per client per month. Tested end to end on 16 Dec 2026 (throwaway client): plan in ~20 s, picture + caption + template in ~2 min.
- **n8n:** two new "Job type" outputs: `image` (Make picture → Picture to file → Upload picture → Picture saved in app → Next jobs) and `calendar` (Plan the month → Save calendar in app), with error branches reporting back to the app. About 2 extra runs per calendar post and 1 per plan.

**D91: AI pictures follow the client's brand and learn from its posts and approvals (requested by Deepak).**
- **Logo and colours:** the real logo, headline and phone number stay on the client's template (exact, never drawn by the AI; the picture prompt forbids text and logos). The picture prompt names the client's saved brand colours (`brand_primary`, `brand_secondary`, as hex and a plain colour name) and asks for them as natural accents in the scene.
- **Picture instructions (Admin → client → Content calendar → AI pictures):** `clients.image_instructions` (≤1,500 characters, migration 000016); they win over the learned style.
- **Learned style:** `clients.visual_style` (editable in Admin), refreshed by the daily run when it is older than 28 days (calendar clients), or with "Learn the style again now". The app sends n8n a `style` job: up to 5 recent Instagram pictures (Facebook as a fallback), most-liked first, with dates, likes and caption starts, plus the job photos of the latest approved posts; gpt-4.1 vision writes a style guide (≤900 characters: subjects, framing, light, colours, mood, people, what to avoid), ignoring the template design around the photos. Saved with its sources (`visual_style_sources`) at `POST /api/internal/client/:id/style`.
- **Approvals:** every new picture prompt includes up to 6 notes approvers left when rejecting AI calendar posts in the last 120 days ("avoid them"); the post's own reject note still goes in for its next version. Approved posts feed the style guide.

**D92: Business type for non-home-services clients (requested by Deepak).**

The AI prompts assumed every client is "a local home-services business" whose technician just finished a job. Self Storage 214 (a self storage and RV/boat/vehicle parking facility) isn't, so clients now have an optional `business_type` (Admin → Caption writing → "Type of business", 3–120 characters; migration 000017).

- Empty keeps the original wording, so existing clients (Anytime Plumbing, Drystate) are unchanged.
- When set, captions, the calendar planner, AI pictures and style learning describe the client as "a local <type>". Photo posts say "a photo their team just took at the business" instead of a technician's finished job. Calendar advice is aimed at "local customers" instead of homeowners, and AI pictures aren't set in "an ordinary home".
- Self Storage 214's Canva SVG had two bush fragments baked into its top haze overlay. The haze image was made plain white and its mask smoothed before import.
