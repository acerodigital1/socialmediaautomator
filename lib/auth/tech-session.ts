import "server-only";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { env } from "@/lib/env";
import { pinVersion } from "@/lib/auth/pin";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * Technician sessions (§7). Techs don't use Supabase Auth: after name + team PIN they get a
 * signed httpOnly cookie (jose HS256, 90 days) holding tech_id, client_id and a PIN fingerprint.
 * Every request re-checks that the tech and client are still active and the PIN unchanged.
 */

export const TECH_COOKIE = "sa_tech";
export const TECH_SESSION_DAYS = 90;
const ISSUER = "acero-posts";
const AUDIENCE = "tech";

export type TechClaims = { tid: string; cid: string; slug: string; pv: string };

export type TechSession = {
  tech: { id: string; name: string };
  client: {
    id: string;
    slug: string;
    name: string;
    services: { label: string; short: string }[];
    cities: string[];
  };
};

function key(secret = env.techSessionSecret()): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signTechToken(claims: TechClaims, secret?: string): Promise<string> {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(claims.tid)
    .setIssuedAt()
    .setExpirationTime(`${TECH_SESSION_DAYS}d`)
    .sign(key(secret));
}

export async function verifyTechToken(
  token: string | undefined,
  secret?: string,
): Promise<TechClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["HS256"],
    });
    const { tid, cid, slug, pv } = payload as Record<string, unknown>;
    if (
      typeof tid !== "string" ||
      typeof cid !== "string" ||
      typeof slug !== "string" ||
      typeof pv !== "string"
    ) {
      return null;
    }
    return { tid, cid, slug, pv };
  } catch {
    return null;
  }
}

export const techCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: TECH_SESSION_DAYS * 24 * 60 * 60,
};

/** Resolves the current tech session, re-validated against the database. */
export async function getTechSession(expectedSlug?: string): Promise<TechSession | null> {
  const store = await cookies();
  const claims = await verifyTechToken(store.get(TECH_COOKIE)?.value);
  if (!claims) return null;
  if (expectedSlug && claims.slug !== expectedSlug) return null;

  const db = createSupabaseServiceClient();
  const [tech, client, secrets] = await Promise.all([
    db.from("techs").select("id, name, active, client_id").eq("id", claims.tid).maybeSingle(),
    db.from("clients").select("id, slug, name, active, services, cities").eq("id", claims.cid).maybeSingle(),
    db.from("client_secrets").select("tech_pin_hash").eq("client_id", claims.cid).maybeSingle(),
  ]);
  if (!tech.data?.active || tech.data.client_id !== claims.cid) return null;
  if (!client.data?.active || client.data.slug !== claims.slug) return null;
  const hash = secrets.data?.tech_pin_hash as string | null | undefined;
  if (!hash || pinVersion(hash) !== claims.pv) return null;

  return {
    tech: { id: tech.data.id as string, name: tech.data.name as string },
    client: {
      id: client.data.id as string,
      slug: client.data.slug as string,
      name: client.data.name as string,
      services: (client.data.services ?? []) as { label: string; short: string }[],
      cities: (client.data.cities ?? []) as string[],
    },
  };
}
