# Going live: Anytime Plumbing 365 on Facebook and Instagram

What's already done: the app runs at https://socialmediaautomator.vercel.app. `atp` has its logo, 10 services, 68 cities, copy guidance (voice, keywords, base hashtags), both templates and a team PIN. Login emails work.

What's missing, in order:

| # | Step | Who | Time |
|---|---|---|---|
| 1 | Connect Facebook and Instagram (Meta) | You (+ the client for access) | 30–60 min |
| 2 | An AI key for captions | You | 5 min |
| 3 | n8n workflows (AI captions, publishing, reminders) | Build in your n8n | 2–4 h |
| 4 | Point the app at n8n, mock off | You (Vercel) | 5 min |
| 5 | Add the real team: technicians and approvers | You | 10 min |
| 6 | First real post, end to end | You + one tech + one approver | 15 min |
| 7 | Housekeeping before calling it live | You | 30 min |

Until step 4, the app runs in **mock mode**: posts get fake copy and are "published" with fake ids. Nothing reaches Facebook or Instagram.

---

## 1. Connect Facebook and Instagram

The app posts through Meta's Graph API with a **system-user token**: a token owned by Acero Digital's business, not by a person, which doesn't expire when someone changes a password.

**1a. The accounts (client side)**
- Anytime Plumbing 365 needs a Facebook **Page**.
- Its Instagram account must be **Professional (Business)** and **linked to that Page** (Instagram app → Settings → Account type; then Meta Business Suite → Settings → Instagram accounts → Connect).

**Which business portfolio?** Either works, because the app stores a separate token for each client:

- **The client's own portfolio** (simplest for one client): create the Meta app and the system user inside Anytime Plumbing 365's portfolio, and skip the access requests in 1b. You need admin access to their portfolio. The token stops working if they remove the app or the system user.
- **Acero Digital's portfolio** (better once you have several clients): one app and one system user for everyone, and clients only grant access to their Page.

The steps below are written for Acero Digital's portfolio. For the client's portfolio, do 1c and 1d there instead.

**1b. Acero Digital's business portfolio** (business.facebook.com)
- If you don't have one, create a business portfolio for Acero Digital.
- Get access to the client's Page and Instagram: Settings → Accounts → Pages → **Add → Request access to a Page** (the client approves it), and the same for the Instagram account. If the client has no business portfolio, they can simply add the Page to yours.

**1c. A Meta app** (developers.facebook.com → My Apps → Create app)
- Type **Business**, connected to Acero Digital's portfolio. One app serves every client.
- Add the use cases for managing Pages and for Instagram content publishing.

**1d. The system user and token** (business.facebook.com → Settings → Users → System users)
1. **Add** a system user, e.g. "Acero Posts", role **Admin**.
2. **Assign assets**: the client's Page (full control, or at least "Create content"), the Instagram account, and the app.
3. **Generate new token**: choose the app, expiration **Never**, and these permissions:
   `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management`.
4. Copy the token. It is shown only once.

Because the app, the system user and the assets are all in your own business portfolio, standard access is normally enough and no App Review is needed. If Meta says a permission needs "Advanced Access", that's the point to submit the app for review.

**1e. Save it in Acero Posts**
- Find the Page ID: on the Page, About → Page transparency (or Business Suite → Settings → Page info).
- Admin → Anytime Plumbing 365 → **Platforms & Meta** → paste the Page ID and token → **Verify and save**. It checks with Facebook first and shows the Page name and the linked Instagram username. If Instagram shows as missing, the link in 1a isn't done.
- Each new client repeats 1a, 1b (access), 1d step 2 (assign the new Page and IG to the same system user) and 1e. The same token works for every client whose Page you've assigned.

---

## 2. AI for captions and hashtags

n8n writes the copy, using the job photo plus the client's settings (brand voice, SEO keywords, base hashtags, service, city), and on version 2 the approver's rejection note.

- **Recommended:** an OpenAI API key (platform.openai.com → API keys, with billing on). Use a current vision-capable model. A post costs roughly a cent or less.
- **For testing:** your n8n account has built-in AI credits (OpenAI, Anthropic, Gemini), so the flow can be built and tried before you add your own key. Switch to your own key for production, because the credits are limited.
- **Tuning the writing needs no code:** Admin → client → **Copy guidance** (voice, keywords, base hashtags).

---

## 3. n8n workflows

**Built:** workflow **"Acero Posts automation"** is in your n8n account (switched off until tested). What's left for you is the credentials below. The design for your 2,500-runs plan is in `HANDOFF.md` §0; the older notes in this section describe the underlying contract.

### Original notes

Your n8n account currently has no Acero Posts workflows. The exact contract (every endpoint, RPC, payload and error) is in [`HANDOFF.md`](../HANDOFF.md), and `lib/n8n/mock.ts` is a working reference for every step.

**Credentials to create in n8n:**

| Credential | Value |
|---|---|
| Supabase (or HTTP header auth) | URL `https://znxyoorhnphuadwukgvt.supabase.co`, the **service role** key (`apikey` and `Authorization: Bearer`) |
| Header auth "Acero Posts app" | header `x-sa-secret` = `INTERNAL_API_SECRET` from Vercel |
| Header auth "Acero webhook in" | header `x-sa-secret` = `N8N_WEBHOOK_SECRET` from Vercel (for the webhook node) |
| OpenAI | your API key (or n8n's AI credits while testing) |
| Gmail (optional) | to email approvers who don't have notifications on |

Meta tokens are **not** n8n credentials: each client's token is read from `client_secrets` at publish time, so one workflow serves every client.

**The workflows:**

1. **Events (webhook)**: a POST webhook protected by "Acero webhook in". It **answers 200 immediately**, then switches on `event`:
   - `post_queued` → `claim_next_posts(client_id)` → **Generate** for each claimed post.
   - `decision` + `publish` → **Publish**. `regenerate` → **Generate**. `scrap` → claim next → Generate.
   - `retry` → Generate if the post is `generating`, Publish if `publishing`.
   - `sync_platforms` → **Sync**.
2. **Generate** (sub-workflow, input `post_id`):
   `GET /api/internal/post/:id` → AI with the `photo_url` image and client settings, returning JSON `{headline, badge, caption, hashtags, alt_text}` → RPC `set_copy` → `POST /api/internal/render` → RPC `mark_pending` → `POST /api/internal/notify` (`post_ready`, or `post_v2_ready` when `attempt ≥ 2`). On an error: RPC `mark_failed`.
   - Keep the headline short (it's displayed in the app). The badge is the service's short name (`service_short`).
   - On version 2, give the AI `reject_note` and `history` so it changes what was rejected.
3. **Publish** (input `post_id`):
   1. RPC `mark_publishing`. **Stop if it returns no row** (this prevents double posts).
   2. Read `client_secrets` (page id, IG id, token).
   3. Get the Page token: `GET /{page_id}?fields=access_token` with the stored token.
   4. Facebook: `POST /{page_id}/photos` with `url = design_url` and `caption = caption + hashtags` (Page token).
   5. Instagram: `POST /{ig_user_id}/media` with `image_url = design_url` and the caption, wait until `status_code = FINISHED`, then `POST /{ig_user_id}/media_publish` with `creation_id`, then read its `permalink`.
   6. RPC `mark_posted` (pass the other platform's error in `p_error` if only one failed), or `mark_failed` if both failed.
   7. Upsert `platform_status`. Notify `posted` (or `publish_failed`). Then `claim_next_posts` → Generate.
   - Only post to the platforms the client has turned on (`post_to_fb`, `post_to_ig`).
4. **Sweeper** (schedule, every 5 min, for each active client): auto-scrap stale, claim and generate, pick up missed generates and publishes, send reminders. The exact list is in HANDOFF §3 "Sweeper". The webhooks only speed things up; the sweeper is the safety net.
5. **Daily** (about 7 am client time): sync each platform's last post date into `platform_status`, and send "no post in N days" nudges.

**n8n plan:** the sweeper alone runs about 8,600 times a month. Check that your plan's execution limit allows it, or run it every 10–15 minutes.

---

## 4. Switch the app from mock to n8n

1. In n8n, activate the workflows and copy the **production** webhook URL of the Events workflow (not the test URL).
2. In Vercel → Project → Settings → Environment Variables, set `N8N_WEBHOOK_URL` = that URL and `N8N_MOCK` = `false`.
3. Redeploy (Deployments → ⋯ → Redeploy).
4. Admin → Tools → **Create a test post**. Within a minute, Admin → Posts → the post should show `n8n` events and real copy. If you see `dispatch_failed`, the webhook URL or secret is wrong.

---

## 5. The real team

- **Technicians:** Admin → client → Team → add each technician with their name and their own PIN. Share the link `https://socialmediaautomator.vercel.app/t/atp` and that person's PIN. On the phone, open the link and **Add to Home Screen**.
- **Approvers** (the business owner or manager): Team → **Invite** by email. They get a login link, open `/c/atp`, add it to the home screen and tap **Turn on notifications**. On iPhone, notifications only work from the home-screen app (iOS 16.4+).
- Turn "email me if notifications fail" on for approvers who won't install the app.
- Keep "Test Tech" for test posts, or switch it off in Team.

---

## 6. First real post

1. A technician uploads a real job photo, choosing the service and city.
2. Within a minute the approver gets "New post ready". They check the design and caption, then approve (or reject with a note to get version 2).
3. About 5 seconds after approving, n8n publishes. Check the Facebook Page and Instagram. The approver gets "Posted", and the tiles show 0 days.
4. If something fails: Admin → Posts → the post shows the timeline and the error, with **Retry**.

**Tip:** for the very first one, turn off Instagram (Admin → client → Platforms) so you're checking one platform at a time, then turn it back on.

---

## 7. Housekeeping before calling it live

- **Rotate the Supabase database password** (it was shared in chat): Supabase → Project Settings → Database → Reset password. Update `SUPABASE_DB_URL` in `.env.local` only; Vercel doesn't use it.
- **Plans:**
  - Vercel's free Hobby plan is for non-commercial use, so a client product should be on Pro.
  - Supabase's free plan pauses inactive projects and has no backups; Pro gives daily backups.
  - n8n: see the execution count above.
- **Custom domain (optional),** e.g. `posts.acerodigital.ai`: add it in Vercel, set `NEXT_PUBLIC_APP_URL`, redeploy, add `https://<domain>/**` to Supabase → Authentication → Redirect URLs, and update n8n's base URL. Do this **before** the team installs the app, because installed apps and notifications are tied to the address.
- **Check notifications on real phones** (still untested): Admin → Tools → *Send a test push* after an approver turns them on.
