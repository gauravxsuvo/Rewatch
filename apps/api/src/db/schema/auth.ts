import {
  ACCOUNT_STATUSES,
  AUTH_TOKEN_PURPOSES,
  CLIENT_KINDS,
  USER_ROLES,
  type AccountStatus,
  type AuthTokenPurpose,
  type UserRole,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, citext, oneOf, primaryId, timestamps, timestamptz } from './columns';

export const users = pgTable(
  'users',
  {
    id: primaryId(),
    /** Lowercase canonical form; case-insensitive uniqueness by construction. */
    username: text().notNull(),
    email: citext().notNull(),
    emailVerifiedAt: timestamptz(),
    role: text().$type<UserRole>().notNull().default('user'),
    status: text().$type<AccountStatus>().notNull().default('active'),
    suspendedUntil: timestamptz(),
    /** Set while a deletion is pending; the purge job erases the account after the grace period. */
    deletionRequestedAt: timestamptz(),
    lastActiveAt: timestamptz(),
    /** When the person accepted the Terms and Privacy Policy, and which version (a date). */
    termsAcceptedAt: timestamptz(),
    termsVersion: text(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('users_username_key').on(t.username),
    uniqueIndex('users_email_key').on(t.email),
    index('users_deletion_requested_at_idx')
      .on(t.deletionRequestedAt)
      .where(sql`${t.deletionRequestedAt} IS NOT NULL`),
    // Suspended and banned accounts (moderators' overview and filters) are few.
    index('users_restricted_idx')
      .on(t.status, t.id)
      .where(sql`${t.status} IN ('suspended', 'banned')`),
    // Searching members: `LIKE 'ab%'` for short queries, trigram similarity for typos.
    index('users_username_prefix_idx').using('btree', t.username.op('text_pattern_ops')),
    index('users_username_trgm_idx').using('gin', sql`${t.username} gin_trgm_ops`),
    check('users_username_check', sql`${t.username} ~ '^[a-z0-9_]{3,30}$'`),
    check(
      'users_email_check',
      sql`char_length(${t.email}) <= 254 AND position('@' in ${t.email}) > 1`,
    ),
    check('users_role_check', oneOf(t.role, USER_ROLES)),
    check('users_status_check', oneOf(t.status, ACCOUNT_STATUSES)),
    // A suspension needs an end. It survives deactivation (so deactivating and
    // signing back in cannot be used to escape it) but never sits on active/banned.
    check(
      'users_suspended_until_check',
      sql`(${t.status} <> 'suspended' OR ${t.suspendedUntil} IS NOT NULL) AND (${t.status} NOT IN ('active', 'banned') OR ${t.suspendedUntil} IS NULL)`,
    ),
    check(
      'users_deletion_requested_check',
      sql`${t.deletionRequestedAt} IS NULL OR ${t.status} = 'deactivated'`,
    ),
  ],
);

/** Kept apart from `users` so OAuth identities can be added without touching core identity. */
export const passwordCredentials = pgTable('password_credentials', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Argon2id PHC string. */
  passwordHash: text().notNull(),
  ...timestamps(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 of the opaque token; the token itself is never stored. */
    tokenHash: bytea().notNull(),
    client: text().$type<(typeof CLIENT_KINDS)[number]>().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
    /** Sliding idle expiry is measured from here (touched at most every few minutes). */
    lastUsedAt: timestamptz().notNull().defaultNow(),
    /** Absolute expiry. */
    expiresAt: timestamptz().notNull(),
    revokedAt: timestamptz(),
    ip: inet(),
    userAgent: text(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_key').on(t.tokenHash),
    index('sessions_user_id_active_idx')
      .on(t.userId)
      .where(sql`${t.revokedAt} IS NULL`),
    index('sessions_expires_at_idx').on(t.expiresAt),
    check('sessions_client_check', oneOf(t.client, CLIENT_KINDS)),
    check('sessions_user_agent_check', sql`char_length(${t.userAgent}) <= 512`),
    check('sessions_token_hash_check', sql`octet_length(${t.tokenHash}) = 32`),
  ],
);

/** Single-use emailed tokens, bound to the address they were sent to. */
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text().$type<AuthTokenPurpose>().notNull(),
    tokenHash: bytea().notNull(),
    /** Recipient address: the current email (verify/reset) or the requested new one (change). */
    email: citext().notNull(),
    expiresAt: timestamptz().notNull(),
    consumedAt: timestamptz(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('auth_tokens_token_hash_key').on(t.tokenHash),
    index('auth_tokens_user_purpose_open_idx')
      .on(t.userId, t.purpose)
      .where(sql`${t.consumedAt} IS NULL`),
    index('auth_tokens_expires_at_idx').on(t.expiresAt),
    check('auth_tokens_purpose_check', oneOf(t.purpose, AUTH_TOKEN_PURPOSES)),
    check('auth_tokens_token_hash_check', sql`octet_length(${t.tokenHash}) = 32`),
  ],
);

/** Progressive throttling of password attempts (see modules/auth/throttle.ts). */
export const authThrottle = pgTable(
  'auth_throttle',
  {
    key: text().primaryKey(),
    failures: integer().notNull(),
    lastFailureAt: timestamptz().notNull(),
    blockedUntil: timestamptz(),
  },
  (t) => [
    index('auth_throttle_last_failure_at_idx').on(t.lastFailureAt),
    check('auth_throttle_failures_check', sql`${t.failures} > 0`),
    check('auth_throttle_key_check', sql`char_length(${t.key}) <= 400`),
  ],
);

/** Append-only record of security-relevant events. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: primaryId(),
    actorId: uuid().references(() => users.id, { onDelete: 'set null' }),
    action: text().notNull(),
    entityType: text(),
    entityId: uuid(),
    ip: inet(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_actor_created_idx').on(t.actorId, t.createdAt.desc()),
    index('audit_log_entity_created_idx').on(t.entityType, t.entityId, t.createdAt.desc()),
    check('audit_log_action_check', sql`${t.action} ~ '^[a-z_]+\\.[a-z_.]+$'`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type AuthTokenRow = typeof authTokens.$inferSelect;
