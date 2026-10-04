import { inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { authThrottle } from '../../db/schema';

/**
 * Progressive throttling of password attempts, stored in Postgres so it holds
 * across API instances.
 *
 * Every failed attempt increments a counter per key. Once a key reaches its
 * threshold it is blocked for `base · 2^(failures − threshold)`, capped at
 * `maxDelay`. Counters reset after `decay` without failures.
 *
 * Login keys are derived from the *typed identifier*, never from whether an
 * account exists, so throttling behaves identically for real and unknown
 * accounts (no enumeration). Two keys are checked:
 *  - `login:<identifier>|<ip>` has a low threshold: one source guessing one account;
 *  - `login:<identifier>` has a high threshold: distributed guessing. A victim's own
 *    network is only affected by this one, which takes many sources to trip.
 */
export const THROTTLE_POLICY = {
  pairThreshold: 5,
  identifierThreshold: 20,
  reauthThreshold: 5,
  baseDelayMs: 30_000,
  maxDelayMs: 15 * 60_000,
  decayMs: 60 * 60_000,
} as const;

export interface ThrottleKey {
  key: string;
  threshold: number;
}

export function loginThrottleKeys(identifier: string, ip: string): ThrottleKey[] {
  const subject = identifier.trim().toLowerCase();
  return [
    { key: `login:${subject}|${ip}`, threshold: THROTTLE_POLICY.pairThreshold },
    { key: `login:${subject}`, threshold: THROTTLE_POLICY.identifierThreshold },
  ];
}

/** Re-authentication (password confirmation for sensitive account changes). */
export function reauthThrottleKeys(userId: string): ThrottleKey[] {
  return [{ key: `reauth:${userId}`, threshold: THROTTLE_POLICY.reauthThreshold }];
}

/** Block length after `failures` failures for a key with `threshold`, or 0. */
export function throttleDelayMs(failures: number, threshold: number): number {
  if (failures < threshold) return 0;
  const exponent = Math.min(failures - threshold, 20);
  return Math.min(THROTTLE_POLICY.baseDelayMs * 2 ** exponent, THROTTLE_POLICY.maxDelayMs);
}

export class AuthThrottle {
  constructor(private readonly db: DbExecutor) {}

  /** Seconds until the caller may try again, or `null` when not blocked. */
  async retryAfterSeconds(keys: ThrottleKey[]): Promise<number | null> {
    const result = await this.db.execute<{ ms: number | null }>(sql`
      SELECT (EXTRACT(EPOCH FROM max(${authThrottle.blockedUntil}) - now()) * 1000)::float8 AS ms
      FROM ${authThrottle}
      WHERE ${inArray(
        authThrottle.key,
        keys.map((k) => k.key),
      )} AND ${authThrottle.blockedUntil} > now()
    `);
    const ms = result.rows[0]?.ms;
    return ms && ms > 0 ? Math.ceil(ms / 1000) : null;
  }

  async recordFailure(keys: ThrottleKey[]): Promise<void> {
    const decaySeconds = THROTTLE_POLICY.decayMs / 1000;
    for (const { key, threshold } of keys) {
      const result = await this.db.execute<{ failures: number }>(sql`
        INSERT INTO ${authThrottle} (key, failures, last_failure_at)
        VALUES (${key}, 1, now())
        ON CONFLICT (key) DO UPDATE SET
          failures = CASE
            WHEN ${authThrottle.lastFailureAt} < now() - make_interval(secs => ${decaySeconds})
              THEN 1
            ELSE ${authThrottle.failures} + 1
          END,
          last_failure_at = now()
        RETURNING failures
      `);
      const failures = result.rows[0]?.failures ?? 1;
      const delayMs = throttleDelayMs(failures, threshold);
      if (delayMs > 0) {
        await this.db.execute(sql`
          UPDATE ${authThrottle}
          SET blocked_until = now() + make_interval(secs => ${delayMs / 1000})
          WHERE ${authThrottle.key} = ${key}
        `);
      }
    }
  }

  /** Forgets failures (after a successful attempt from the same source). */
  async clear(keys: ThrottleKey[]): Promise<void> {
    await this.db.execute(
      sql`DELETE FROM ${authThrottle} WHERE ${inArray(
        authThrottle.key,
        keys.map((k) => k.key),
      )}`,
    );
  }

  /** Drops rows that are neither blocking nor counting any more. */
  async purgeStale(): Promise<number> {
    const result = await this.db.execute(sql`
      DELETE FROM ${authThrottle}
      WHERE ${authThrottle.lastFailureAt} < now() - make_interval(secs => ${THROTTLE_POLICY.decayMs / 1000})
        AND (${authThrottle.blockedUntil} IS NULL OR ${authThrottle.blockedUntil} < now())
    `);
    return result.rowCount ?? 0;
  }
}
