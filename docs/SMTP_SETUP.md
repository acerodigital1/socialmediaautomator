# Email (SMTP) setup: Google Workspace

Login and invite emails are sent by Supabase Auth. Supabase's built-in sender is for testing only (about 2 emails an hour, and often never delivered), so Acero Posts sends through a Google Workspace mailbox.

**Sender:** `Acero Posts <team1@acerodigital.ai>`

## 1. Create a Google app password (about 2 minutes)

Sign in to Google **as team1@acerodigital.ai**.

1. Turn on 2-Step Verification if it's off: https://myaccount.google.com/signinoptions/twosv
2. Open https://myaccount.google.com/apppasswords
3. Name it `Supabase Acero Posts`, then click **Create**.
4. Copy the 16-character password. Google shows it only once; spaces don't matter.

> **"App passwords" missing?** The Workspace admin has turned them off. In the Google Admin console, go to Security → Authentication → 2-Step Verification, and allow users to turn it on. App passwords appear once 2-Step Verification is on for the mailbox.

## 2. Enter it in Supabase

Supabase dashboard → project `znxyoorhnphuadwukgvt` → **Authentication → Emails → SMTP Settings** → turn on **Enable custom SMTP**:

| Field | Value |
|---|---|
| Sender email | `team1@acerodigital.ai` |
| Sender name | `Acero Posts` |
| Host | `smtp.gmail.com` |
| Port | `465` |
| Username | `team1@acerodigital.ai` |
| Password | the 16-character app password |
| Minimum interval between emails | `10` seconds (default is fine) |

Click **Save**.

## 3. Raise the email rate limit

**Authentication → Rate Limits → "Rate limit for sending emails"**: set it to `60` per hour, then save. Google's own limit is about 2,000 a day.

## 4. Email templates

**Authentication → Emails → Templates.** For each template below, set the subject, switch the body to **Source**, and paste the file's contents (everything below the comment):

| Template | Subject | File |
|---|---|---|
| Confirm signup | `Your Acero Posts login link` | [`email-templates/confirm-signup.html`](email-templates/confirm-signup.html) |
| Magic Link | `Your Acero Posts login link` | [`email-templates/magic-link.html`](email-templates/magic-link.html) |
| Invite user | `You're invited to approve posts on Acero Posts` | [`email-templates/invite.html`](email-templates/invite.html) |

These templates link to `{{ .RedirectTo }}&token_hash=…`. The app sets RedirectTo to `<the app address>/auth/confirm?next=…`, so the same templates work on localhost, Vercel and production, on any device and in any browser (including the Gmail app).

## 5. URL configuration

**Authentication → URL Configuration:**

- **Site URL:** the main app address (production once it exists). Login links no longer depend on it.
- **Redirect URLs:** add every address the app runs on, each followed by `/**`: `http://localhost:3000/**`, the Vercel address (e.g. `https://acero-posts.vercel.app/**`), and the production domain later. Supabase refuses to send a login link to an address that isn't listed.

## Check it works

On http://localhost:3000/login, request a link for `team1@acerodigital.ai`. Within about a minute an email from **Acero Posts** should arrive, and its button should log you in.

If it doesn't arrive:
- Check the spam folder.
- Check Supabase → **Logs → Auth** for an SMTP error. "535 Username and Password not accepted" means the app password or the username is wrong.
