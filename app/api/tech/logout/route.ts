import { NextResponse } from "next/server";
import { TECH_COOKIE, techCookieOptions } from "@/lib/auth/tech-session";

/** Clears the tech cookie (desktops are often shared office machines, §8.1). */
export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(TECH_COOKIE, "", { ...techCookieOptions, maxAge: 0 });
  return res;
}
