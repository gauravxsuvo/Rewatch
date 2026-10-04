import { hash } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import {
  burnPasswordCheck,
  generateToken,
  hashPassword,
  hashToken,
  passwordNeedsRehash,
  verifyPassword,
} from './crypto';

describe('tokens', () => {
  it('are 256-bit base64url and unique', () => {
    const tokens = new Set(Array.from({ length: 100 }, generateToken));
    expect(tokens.size).toBe(100);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hash deterministically to 32 bytes', () => {
    const token = generateToken();
    expect(hashToken(token)).toEqual(hashToken(token));
    expect(hashToken(token)).toHaveLength(32);
    expect(hashToken(token).equals(hashToken(generateToken()))).toBe(false);
  });
});

describe('passwords', () => {
  it('hash with Argon2id and verify', async () => {
    const stored = await hashPassword('correct horse battery staple');
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(stored, 'Correct horse battery staple')).toBe(false);
    expect(passwordNeedsRehash(stored)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same input here')).not.toBe(await hashPassword('same input here'));
  });

  it('treats malformed stored hashes as a failed check', async () => {
    expect(await verifyPassword('not-a-hash', 'anything')).toBe(false);
  });

  it('flags hashes made with other parameters for upgrade', async () => {
    const old = await hash('pw-for-rehash', { memoryCost: 8192, timeCost: 1, parallelism: 1 });
    expect(passwordNeedsRehash(old)).toBe(true);
  });

  it('burns comparable work for unknown accounts', async () => {
    expect(await burnPasswordCheck('anything at all')).toBe(false);
  });
});
