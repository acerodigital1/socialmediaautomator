import Image from "next/image";
import Link from "next/link";
import { SignOutButton } from "@/components/sign-out-button";
import { requireAdmin } from "@/lib/auth/session";

const NAV = [
  { href: "/admin", label: "Clients" },
  { href: "/admin/posts", label: "Posts" },
  { href: "/admin/tools", label: "Tools" },
  { href: "/admin/settings", label: "Settings" },
];

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const { user } = await requireAdmin();
  return (
    <div className="flex min-h-dvh flex-col bg-neutral-50">
      <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white">
        <div className="mx-auto flex min-h-14 w-full max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4">
          <div className="flex items-center gap-5">
            <Link href="/admin" className="flex items-center gap-2 font-semibold tracking-tight">
              <Image
                src="/brand/acero-logo.png"
                alt="Acero Digital"
                width={600}
                height={169}
                className="h-7 w-auto"
              />
              ACERO Posting Tool <span className="font-normal text-neutral-500">· Admin</span>
            </Link>
            <nav aria-label="Admin">
              <ul className="flex gap-1 text-sm">
                {NAV.map((n) => (
                  <li key={n.href}>
                    <Link
                      href={n.href}
                      className="inline-flex min-h-10 items-center rounded-md px-3 font-medium hover:bg-neutral-100"
                    >
                      {n.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm text-neutral-600">
            <span className="hidden md:inline">{user.email}</span>
            <SignOutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
