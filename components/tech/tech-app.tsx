"use client";

import { useRouter } from "next/navigation";
import { TechHeader } from "./tech-header";
import { TechHome } from "./tech-home";
import { TechLogin } from "./tech-login";

export type TechClient = {
  slug: string;
  name: string;
  brandPrimary: string;
  brandSecondary: string;
  logoUrl: string | null;
  services: { label: string; short: string }[];
  cities: string[];
  /** Added automatically to every post (shown on the "own design" form). */
  baseHashtags?: string[];
};

export function TechApp(props: {
  client: TechClient;
  techs: { id: string; name: string }[];
  sessionTech: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const { client, sessionTech } = props;

  async function logout() {
    await fetch("/api/tech/logout", { method: "POST" }).catch(() => null);
    router.refresh();
  }

  return (
    <div
      className="flex min-h-dvh flex-col bg-neutral-50"
      style={{ ["--brand" as string]: client.brandPrimary }}
    >
      <TechHeader
        client={client}
        techName={sessionTech?.name ?? null}
        onLogout={sessionTech ? logout : undefined}
      />
      {sessionTech ? (
        <TechHome client={client} techName={sessionTech.name} onAuthExpired={() => router.refresh()} />
      ) : (
        <TechLogin client={client} techs={props.techs} onLoggedIn={() => router.refresh()} />
      )}
    </div>
  );
}
