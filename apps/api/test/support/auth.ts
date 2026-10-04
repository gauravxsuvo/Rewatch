import type { AuthResponse } from '@rewatch/contracts';
import { expect } from 'vitest';
import type { App } from '../../src/app';
import type { MemoryEmailSender } from '../../src/lib/email/sender';
import { TEST_ORIGIN, type TestContext } from './app';

let ipCounter = 0;

/**
 * A fresh client IP per call. Auth routes have strict per-IP limits, so tests
 * that create many accounts present themselves as different clients.
 */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

let userCounter = 0;

export function uniqueUser(prefix = 'user') {
  userCounter += 1;
  const username = `${prefix}${userCounter}_${process.pid % 1000}`;
  return {
    username,
    email: `${username}@example.test`,
    password: 'correct horse battery staple',
  };
}

/** Extracts `name=value` of the session cookie from a response, or undefined. */
export function sessionCookie(
  response: { cookies: Array<{ name: string; value: string }> },
  cookieName = 'rewatch_session',
): string | undefined {
  const cookie = response.cookies.find((c) => c.name === cookieName && c.value !== '');
  return cookie ? `${cookie.name}=${cookie.value}` : undefined;
}

/** Headers for a browser request authenticated by cookie (with a valid Origin). */
export const browser = (cookie: string) => ({ cookie, origin: TEST_ORIGIN });

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export interface SignedUpUser {
  id: string;
  username: string;
  email: string;
  password: string;
  cookie: string;
  ip: string;
}

export async function signup(
  app: App,
  overrides: Partial<{ username: string; email: string; password: string }> = {},
): Promise<SignedUpUser> {
  const input = { ...uniqueUser(), ...overrides };
  const ip = nextIp();
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    remoteAddress: ip,
    headers: { origin: TEST_ORIGIN },
    payload: { ...input, acceptTerms: true },
  });
  expect(res.statusCode, res.body).toBe(201);
  const body = res.json<AuthResponse>();
  const cookie = sessionCookie(res);
  expect(cookie).toBeDefined();
  return { id: body.user.id, ...input, username: body.user.username, cookie: cookie!, ip };
}

export async function login(
  app: App,
  identifier: string,
  password: string,
  options: { ip?: string; client?: 'web' | 'native' } = {},
) {
  return app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    remoteAddress: options.ip ?? nextIp(),
    headers: { origin: TEST_ORIGIN },
    payload: { identifier, password, ...(options.client ? { client: options.client } : {}) },
  });
}

/** Runs queued jobs, then returns the token from the newest email to `to` linking to `path`. */
export async function tokenFromMail(
  ctx: Pick<TestContext, 'jobs' | 'mail'>,
  to: string,
  path: string,
): Promise<string> {
  await ctx.jobs.drain();
  const message = latestMail(ctx.mail, to);
  const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(message.text);
  if (!match?.[1]) throw new Error(`No ${path} link in email to ${to}:\n${message.text}`);
  return match[1];
}

export function latestMail(mail: MemoryEmailSender, to: string) {
  const message = mail.sent.findLast((m) => m.to.toLowerCase() === to.toLowerCase());
  if (!message) throw new Error(`No email sent to ${to}`);
  return message;
}
