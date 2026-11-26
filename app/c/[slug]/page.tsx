import { notFound } from "next/navigation";
import { SignOutButton } from "@/components/sign-out-button";
import { requireClientAccess } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Approver home. Phase 1 only checks access; tiles, tabs and review arrive in Phase 4. */
export default async function ApproverHome({ params }: PageProps<"/c/[slug]">) {
  const { slug } = await params;
  await requireClientAccess(slug);

  const supabase = await createSupabaseServerClient();
  const { data: client } = await supabase
    .from("clients")
    .select("name, brand_primary")
    .eq("slug", slug)
    .maybeSingle<{ name: string; brand_primary: string }>();
  if (!client) notFound();

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="text-white" style={{ backgroundColor: client.brand_primary }}>
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4">
          <span className="font-semibold">{client.name}</span>
          <SignOutButton className="text-white" />
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <h1 className="text-2xl font-bold">You&apos;re in</h1>
        <p className="mt-2 text-neutral-700">The approval screens for {client.name} are being built next.</p>
      </main>
    </div>
  );
}
