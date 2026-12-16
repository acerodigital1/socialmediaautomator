import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { TechApp, type TechClient } from "@/components/tech/tech-app";
import { getTechSession } from "@/lib/auth/tech-session";
import { clientAppMetadata } from "@/lib/pwa/metadata";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type ClientRow = {
  id: string;
  slug: string;
  name: string;
  active: boolean;
  brand_primary: string;
  brand_secondary: string;
  logo_path: string | null;
  services: { label: string; short: string }[];
  cities: string[];
  base_hashtags: string[] | null;
};

async function loadClient(slug: string): Promise<ClientRow | null> {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) return null;
  const { data } = await createSupabaseServiceClient()
    .from("clients")
    .select(
      "id, slug, name, active, brand_primary, brand_secondary, logo_path, services, cities, base_hashtags",
    )
    .eq("slug", slug)
    .maybeSingle<ClientRow>();
  return data?.active ? data : null;
}

export async function generateMetadata({ params }: PageProps<"/t/[slug]">): Promise<Metadata> {
  const client = await loadClient((await params).slug);
  if (!client) return { title: "Upload", robots: { index: false } };
  return { title: `Upload · ${client.name}`, ...clientAppMetadata(client.slug, "tech") };
}

export async function generateViewport({ params }: PageProps<"/t/[slug]">): Promise<Viewport> {
  const client = await loadClient((await params).slug);
  return { themeColor: client?.brand_primary ?? "#111111", width: "device-width", initialScale: 1 };
}

/** Technician view (§8.1): login with name + their own PIN, then upload job photos. */
export default async function TechPage({ params }: PageProps<"/t/[slug]">) {
  const { slug } = await params;
  const client = await loadClient(slug);
  if (!client) notFound();

  const [session, techs] = await Promise.all([
    getTechSession(slug),
    createSupabaseServiceClient()
      .from("techs")
      .select("id, name")
      .eq("client_id", client.id)
      .eq("active", true)
      .order("name")
      .returns<{ id: string; name: string }[]>(),
  ]);

  const props: TechClient = {
    slug: client.slug,
    name: client.name,
    brandPrimary: client.brand_primary,
    brandSecondary: client.brand_secondary,
    logoUrl: client.logo_path ? `/api/public/logo/${client.slug}` : null,
    services: client.services ?? [],
    cities: client.cities ?? [],
    baseHashtags: client.base_hashtags ?? [],
  };

  return <TechApp client={props} techs={techs.data ?? []} sessionTech={session?.tech ?? null} />;
}
