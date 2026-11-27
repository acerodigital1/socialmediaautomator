import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";

/** Team PINs are 4–8 digits. */
export function isValidPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

export async function hashPin(pin: string): Promise<string> {
  return bcrypt.hash(pin, 10);
}

export async function verifyPin(pin: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash || !isValidPin(pin)) return false;
  return bcrypt.compare(pin, hash);
}

/**
 * A short fingerprint of the current PIN hash, stored in tech session cookies. When an admin
 * resets the PIN the fingerprint changes, so every existing tech session stops working.
 */
export function pinVersion(hash: string): string {
  return createHash("sha256").update(hash).digest("base64url").slice(0, 12);
}
