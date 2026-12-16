import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy · ACERO Posting Tool" };
export const dynamic = "force-static";

const CONTACT = "team1@acerodigital.ai";
const UPDATED = "November 30, 2026";

/**
 * Public privacy policy and data-deletion instructions (needed to publish the Meta app:
 * App settings → Basic → Privacy policy URL and User data deletion).
 */
export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-neutral-800">
      <h1 className="text-3xl font-bold text-neutral-900">Privacy policy</h1>
      <p className="mt-1 text-sm text-neutral-500">
        ACERO Posting Tool, by Acero Digital · Last updated {UPDATED}
      </p>

      <div className="mt-6 space-y-6 leading-relaxed [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-neutral-900 [&_li]:ml-5 [&_li]:list-disc">
        <section className="space-y-2">
          <p>
            ACERO Posting Tool is a tool Acero Digital runs for its business clients. A client&apos;s
            technicians upload photos of finished jobs; the app writes and designs a social media post;
            someone at the business approves it; and the app publishes it to the business&apos;s own Facebook
            Page and Instagram account. This page explains what information the app handles and how.
          </p>
        </section>

        <section className="space-y-2">
          <h2>What we collect</h2>
          <ul className="space-y-1">
            <li>
              <strong>Approvers and admins:</strong> name and email address, used to log in by email link and
              to send notifications.
            </li>
            <li>
              <strong>Technicians:</strong> a first name or display name chosen by the business. Technicians
              log in with a shared team PIN; we don&apos;t collect their email or phone.
            </li>
            <li>
              <strong>Job photos</strong> and the service and city chosen for each, plus the posts made from
              them.
            </li>
            <li>
              <strong>Notification subscriptions:</strong> if you turn on notifications, your browser gives us
              a push address for your device.
            </li>
            <li>
              <strong>Facebook and Instagram:</strong> the business&apos;s Page ID, linked Instagram account,
              an access token the business grants us, and the IDs and links of posts we publish. We read the
              date and link of the Page&apos;s and account&apos;s latest post to show how long it has been
              since the last post.
            </li>
            <li>
              <strong>Activity records:</strong> who uploaded, approved or rejected each post and when.
            </li>
          </ul>
          <p>We don&apos;t collect information about people who view or follow the business&apos;s pages.</p>
        </section>

        <section className="space-y-2">
          <h2>How we use it</h2>
          <p>
            Only to run the service for the business: to create, review and publish its posts, notify its
            team, and show its posting history. Job photos are sent to an AI service (OpenAI) to write the
            post&apos;s caption and hashtags. We don&apos;t sell information, use it for advertising, or share
            it with anyone except the providers below.
          </p>
        </section>

        <section className="space-y-2">
          <h2>Where it is stored</h2>
          <p>
            Data is stored with Supabase (database and files) and the app runs on Vercel. Workflow automation
            runs on n8n, and captions are written by OpenAI. Emails are sent through Google Workspace. Access
            tokens are kept server-side and are never shown in the app or sent to browsers.
          </p>
        </section>

        <section className="space-y-2">
          <h2>How long we keep it</h2>
          <p>
            For as long as the business uses ACERO Posting Tool. When a business stops using the service, or
            asks us to, we delete its photos, posts, team members and tokens. Posts already published to
            Facebook or Instagram stay on those platforms until the business deletes them there.
          </p>
        </section>

        <section id="data-deletion" className="space-y-2">
          <h2>Deleting your data</h2>
          <p>To have your information deleted:</p>
          <ul className="space-y-1">
            <li>
              Email{" "}
              <a className="font-semibold underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>{" "}
              with the subject &quot;Delete my data&quot; and the business name. We confirm and complete it
              within 30 days.
            </li>
            <li>
              A business can also disconnect Facebook and Instagram at any time: in Meta Business Settings,
              remove the ACERO Posting Tool app or its system user from the Page. That stops all access
              immediately.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2>Contact</h2>
          <p>
            Acero Digital ·{" "}
            <a className="font-semibold underline" href={`mailto:${CONTACT}`}>
              {CONTACT}
            </a>
          </p>
        </section>
      </div>
    </main>
  );
}
