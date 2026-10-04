import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

// ── Opaque tokens (sessions, emailed links) ──────────────────────────────────

const TOKEN_BYTES = 32;

/** A 256-bit random token, base64url (43 chars). Only its hash is ever stored. */
export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** SHA-256 of a token. Tokens are high-entropy, so a fast unsalted hash is appropriate. */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

// ── Passwords ────────────────────────────────────────────────────────────────

/** OWASP Password Storage Cheat Sheet baseline for Argon2id (19 MiB, t=2, p=1). */
const ARGON2_OPTIONS = {
  // `Algorithm.Argon2id`: the package exports an ambient const enum, which
  // isolated-module builds cannot inline, so the value is written out.
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

const CURRENT_PARAMS = `$argon2id$v=19$m=${ARGON2_OPTIONS.memoryCost},t=${ARGON2_OPTIONS.timeCost},p=${ARGON2_OPTIONS.parallelism}$`;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/** Never throws on malformed hashes: a corrupt stored hash simply fails verification. */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** True when a stored hash was made with weaker/different parameters and should be upgraded. */
export function passwordNeedsRehash(passwordHash: string): boolean {
  return !passwordHash.startsWith(CURRENT_PARAMS);
}

let dummyHash: Promise<string> | undefined;

/**
 * Verifies against a throwaway hash so that "no such account" costs the same as
 * "wrong password", so response timing must not reveal whether an account exists.
 */
export async function burnPasswordCheck(password: string): Promise<false> {
  dummyHash ??= hashPassword(generateToken());
  await verifyPassword(await dummyHash, password);
  return false;
}
