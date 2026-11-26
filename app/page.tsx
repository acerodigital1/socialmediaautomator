import Link from "next/link";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/sign-out-button";
import { getCurrentUser, getMemberships, isPlatformAdmin } from "@/lib/auth/session";

/** Sends each person to the right place for their role. */
export default async function Home({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const { denied } = await searchParams;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const memberships = await getMemberships(user.id);
  const clients = memberships.filter((m) => m.clientSlug);

  if (!denied) {
    if (isPlatformAdmin(memberships)) redirect("/admin");
    if (clients.length === 1) redirect(`/c/${clients[0].clientSlug}`);
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-10">
      {denied && (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Your account doesn&apos;t have access to that page.
        </p>
      )}
      {clients.length > 0 ? (
        <section className="space-y-3">
          <h1 className="text-2xl font-bold">Choose a business</h1>
          <ul className="space-y-2">
            {clients.map((m) => (
              <li key={m.clientSlug}>
                <Link
                  href={`/c/${m.clientSlug}`}
                  className="flex min-h-12 items-center rounded-lg border border-neutral-300 px-4 font-medium hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-neutral-900"
                >
                  {m.clientName}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : isPlatformAdmin(memberships) ? (
        <Link href="/admin" className="font-semibold underline">
          Go to admin
        </Link>
      ) : (
        <section className="space-y-2">
          <h1 className="text-2xl font-bold">No access yet</h1>
          <p className="text-neutral-700">
            You&apos;re logged in as <strong>{user.email}</strong>, but this account isn&apos;t linked to a
            business. Ask your Acero Digital contact to invite this email address.
          </p>
        </section>
      )}
      <SignOutButton />
    </main>
  );
}
