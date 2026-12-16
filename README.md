# Acero Posts (Social Autopilot)

Multi-tenant app by Acero Digital. Technicians upload job photos, n8n writes the copy, this app renders a branded 1080×1350 post, an approver approves or rejects it, and n8n publishes it to Facebook and Instagram.

- Spec: [`SOCIAL_AUTOPILOT_BRIEF.md`](SOCIAL_AUTOPILOT_BRIEF.md)
- Decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)
- n8n handoff: [`HANDOFF.md`](HANDOFF.md)

Stack: Next.js 16 (App Router, TypeScript strict), Tailwind 4, Supabase (Postgres, Auth, Storage, Realtime), zod, Vitest, PGlite.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:3000 |
| `npm run check` | Lint, typecheck and every test |
| `npm test` | Vitest: unit tests plus DB tests (migrations, RPCs and RLS in in-memory Postgres; no Docker) |
| `npm run build` | Production build |
| `npm run db:push` | Apply `supabase/migrations` and `supabase/seed.sql` to the Supabase project in `SUPABASE_DB_URL` |
| `npm run login-link -- you@x.com /admin` | Dev only: prints a one-time login link without sending email (for when Supabase's built-in email is rate-limited) |
| `npm run test:live` | Live tests against your Supabase (push notify end-to-end with a local stand-in push service) |
| `npm run test:e2e` | Playwright smoke tests (mock mode) at 375×812 and 1440×900; starts the dev server if needed |
| `npx tsx scripts/import-canva-template.ts --client atp --layout A --svg <file> --reference <png> [--upload]` | Turn a Canva SVG export into a template (marks the photo slot); `--upload` stores it in Supabase |
| `npx tsx scripts/compare-render.ts --client atp --layout A` | §9.6 overlay comparison against the Canva PNG (writes `docs/render-comparison/`) |
| `npx tsx scripts/set-tech-pin.ts --client atp --tech "Name"` | Set or reset one technician's own PIN (from `TECH_PIN` in `.env.local`), adding them if new |
| `npx tsx scripts/set-client-brand.ts --client atp --logo <png> --primary "#hex" ...` | Set a client's logo, brand colours, phone and website |
| `npx tsx scripts/seed-test-posts.ts --client atp --pending 3 --posted 2 --scrapped 1 --platforms` | Test posts with real designs for trying the approver screens (`--clean` removes them) |

## First-time setup

### 1. Supabase project

Create a project at https://supabase.com/dashboard. Then collect these values:

| Env var | Where to find it |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Project Settings → API → Project URL (`https://<ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Project Settings → API Keys → the publishable key (`sb_publishable_…`) or the legacy `anon` key |
| `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API Keys → the secret key (`sb_secret_…`) or the legacy `service_role` key. **Server only.** |
| `SUPABASE_DB_URL` | Connect (top bar) → Session pooler → URI, with your database password filled in. Only used by `npm run db:push`. |

### 2. Other secrets

Generate each of these locally. Every one is a long random string; this command prints one:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

- `INTERNAL_API_SECRET`: n8n sends it to the app. Put the same value into n8n.
- `N8N_WEBHOOK_SECRET`: the app sends it to n8n. Put the same value into n8n.
- `TECH_SESSION_SECRET`: signs technician login cookies.
- `ADMIN_EMAILS`: your email address(es), comma-separated.

The VAPID keys, n8n URL and Meta values are needed from Phase 5/6 onwards; see `.env.example`.

### 3. Configure and migrate

```powershell
Copy-Item .env.example .env.local
```

Fill in `.env.local`, then apply the migrations and seed:

```powershell
npm run db:push
```

### 4. Supabase Auth settings

In the dashboard, under Authentication:

1. **URL Configuration:**
   - Set **Site URL** to `NEXT_PUBLIC_APP_URL`.
   - Add `http://localhost:3000/**` and your production URL followed by `/**` to **Redirect URLs**.
2. **Email Templates → Magic Link** (recommended, so a link requested on a laptop also works on a phone):

   ```html
   <h2>Log in to Acero Posts</h2>
   <p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/">Log in</a></p>
   <p>This link works once and expires in one hour.</p>
   ```

   Change the **Invite user** template the same way, using `type=invite`.
3. **Custom SMTP:** required before real use. Follow [`docs/SMTP_SETUP.md`](docs/SMTP_SETUP.md) (Google Workspace app password, rate limit, branded templates).

### 5. Log in as admin

1. Run `npm run dev` and open http://localhost:3000/login.
2. Enter an email from `ADMIN_EMAILS` and click the link in the email.
3. You land on `/admin`. A platform-admin `members` row is created automatically on that first login.

## Project layout

```
app/
  (auth)/login       magic-link login
  auth/{callback,confirm,signout}
  admin/             Acero Digital admin: clients (onboarding, editor, templates, simulate), posts, tools
  c/[slug]/          approver view
  t/[slug]/          technician upload
  api/internal/      n8n-only endpoints (x-sa-secret)
  api/admin/         admin-only endpoints
lib/
  auth/  supabase/  api/  contracts/  env.ts
supabase/
  migrations/        schema, RLS, RPCs, storage
  seed.sql           pilot client "atp" (placeholder brand data)
tests/
  db/                PGlite harness + RPC/RLS tests
  unit/
docs/DECISIONS.md
```

## Onboarding a new client

All in the admin, no code or deploy:

1. Admin → **+ New client**: business name, web address (the `slug` in its links; can't be changed later) and time zone.
2. On the client page, work through the **Setup checklist**: logo, services and cities, technicians (each with their own PIN), approvers (invited by email), and Facebook/Instagram (Page ID plus a system-user token, checked with Facebook before it's saved).
3. **Templates**: import the client's Canva SVG export for layouts A and B, check the preview, and save.
4. Admin → **Tools** → *Create a test post* to check the whole flow. Then share `/t/<slug>` with the technicians.

## Deploying (GitHub → Vercel)

Pushing the production branch (usually `main`) to GitHub deploys to Vercel. Other branches become preview deployments, which are locked behind a Vercel login by default.

**1. Environment variables:** Vercel → Project → Settings → Environment Variables (Production). Copy the values from `.env.local`:

| Name | Value |
|---|---|
| `NEXT_PUBLIC_APP_URL` | the deployed address, e.g. `https://acero-posts.vercel.app` (not localhost) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | from `.env.local` |
| `INTERNAL_API_SECRET`, `N8N_WEBHOOK_SECRET`, `TECH_SESSION_SECRET` | from `.env.local` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | from `.env.local` |
| `ADMIN_EMAILS`, `META_GRAPH_VERSION` | from `.env.local` |
| `N8N_MOCK` | `true` until n8n is connected |
| `N8N_WEBHOOK_URL` | n8n's webhook URL, once it exists |

Leave out `SUPABASE_DB_URL` and `TECH_PIN`; they're only for scripts on your computer. Redeploy after adding or changing variables, because `NEXT_PUBLIC_*` values are built into the browser code.

**2. Supabase:**
- Under Authentication → URL Configuration → Redirect URLs, add `https://<deployed-address>/**`, and keep `http://localhost:3000/**`.
- Make sure the email templates are the current ones from `docs/email-templates/` (see `docs/SMTP_SETUP.md`).

**3. Check:**
- `https://<deployed-address>/login` loads.
- `/c/atp/manifest.webmanifest` returns JSON.
- Logging in by email works.
