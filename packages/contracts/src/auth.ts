import { z } from 'zod';

// ── Account enums ────────────────────────────────────────────────────────────

export const USER_ROLES = ['user', 'moderator', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/**
 * `active`; `suspended` (may sign in and read, may not create content, until
 * `suspendedUntil`); `banned` (may not sign in); `deactivated` (hidden from
 * everyone, signing in reactivates, also the state during the deletion grace period).
 */
export const ACCOUNT_STATUSES = ['active', 'suspended', 'banned', 'deactivated'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const AUTH_TOKEN_PURPOSES = ['verify_email', 'reset_password', 'change_email'] as const;
export type AuthTokenPurpose = (typeof AUTH_TOKEN_PURPOSES)[number];

/** Error codes specific to authentication & accounts. */
export const AuthErrorCode = {
  UsernameTaken: 'username_taken',
  EmailTaken: 'email_taken',
  InvalidCredentials: 'invalid_credentials',
  InvalidToken: 'invalid_token',
  AlreadyVerified: 'already_verified',
  AccountBanned: 'account_banned',
  AccountSuspended: 'account_suspended',
  EmailUnverified: 'email_unverified',
} as const;

// ── Field rules ──────────────────────────────────────────────────────────────

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
export const PASSWORD_MIN = 10;
/** Upper bound keeps hashing cost bounded (Argon2 input is otherwise unlimited). */
export const PASSWORD_MAX = 256;
export const EMAIL_MAX = 254;

/** Canonical usernames are lowercase; input is normalised before validation. */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN, `At least ${USERNAME_MIN} characters`)
  .max(USERNAME_MAX, `At most ${USERNAME_MAX} characters`)
  .regex(/^[a-z0-9_]+$/, 'Only letters, numbers and underscores');

export const emailSchema = z
  .string()
  .trim()
  .max(EMAIL_MAX, 'Email address is too long')
  .pipe(z.email('Enter a valid email address'));

/** Length rules only; strength rules (common passwords, similarity) are enforced server-side. */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `At least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `At most ${PASSWORD_MAX} characters`);

/** Opaque token from an emailed link. */
export const authTokenSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid token');

// ── Terms ────────────────────────────────────────────────────────────────────

/**
 * The version of the Terms of Service and Privacy Policy people accept when they sign
 * up (a date). Bump it with a material change to either; `users.terms_version` records
 * which one each person agreed to.
 */
export const TERMS_VERSION = '2026-10-04';

/** Youngest age allowed to hold an account (stated in the Terms, confirmed at signup). */
export const MINIMUM_AGE = 16;

// ── Requests ─────────────────────────────────────────────────────────────────

export const CLIENT_KINDS = ['web', 'native'] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

export const signupBodySchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  password: passwordSchema,
  /** Agreement to the Terms and the Privacy Policy, and that the person is old enough. */
  acceptTerms: z.literal(true, 'You need to accept the Terms and the Privacy Policy'),
  /** `native` returns a bearer token instead of setting a cookie. */
  client: z.enum(CLIENT_KINDS).default('web'),
});

export const loginBodySchema = z.object({
  /** Username or email address. */
  identifier: z.string().trim().min(1, 'Required').max(EMAIL_MAX),
  password: z.string().min(1, 'Required').max(PASSWORD_MAX),
  /** `native` returns a bearer token instead of setting a cookie. */
  client: z.enum(CLIENT_KINDS).default('web'),
});

export const tokenBodySchema = z.object({ token: authTokenSchema });

export const forgotPasswordBodySchema = z.object({ email: emailSchema });

export const resetPasswordBodySchema = z.object({
  token: authTokenSchema,
  password: passwordSchema,
});

export const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, 'Required').max(PASSWORD_MAX),
  newPassword: passwordSchema,
});

export const changeEmailBodySchema = z.object({
  newEmail: emailSchema,
  password: z.string().min(1, 'Required').max(PASSWORD_MAX),
});

export const passwordConfirmationBodySchema = z.object({
  password: z.string().min(1, 'Required').max(PASSWORD_MAX),
});

export const revokeAllSessionsBodySchema = z.object({
  includeCurrent: z.boolean().default(false),
});

// ── Responses ────────────────────────────────────────────────────────────────

/** The signed-in user's own account (never exposed for other users). */
export const meSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  role: z.enum(USER_ROLES),
  status: z.enum(ACCOUNT_STATUSES),
  suspendedUntil: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** From the profile (Phase 4): shown in the header. */
  displayName: z.string().nullable(),
  /** A path on the API origin (`/v1/files/…`) or the full address of the file on the CDN, or null. */
  avatarUrl: z.string().nullable(),
});

export const LOGIN_NOTICES = ['reactivated', 'deletion_cancelled'] as const;

export const authResponseSchema = z.object({
  user: meSchema,
  /** Present only for `client: "native"` logins. */
  token: z.string().optional(),
  expiresAt: z.iso.datetime().optional(),
  /** Set when signing in reversed a deactivation or a scheduled deletion. */
  notice: z.enum(LOGIN_NOTICES).optional(),
});

export const sessionSchema = z.object({
  id: z.uuid(),
  current: z.boolean(),
  client: z.enum(CLIENT_KINDS),
  deviceLabel: z.string(),
  /** Coarsened IP (IPv4 /24, IPv6 /48), never the full address. */
  approximateIp: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

export const sessionListSchema = z.object({ items: z.array(sessionSchema) });

export const accountDeletionSchema = z.object({
  /** When the account and its data will be permanently erased. */
  purgeAfter: z.iso.datetime(),
});

export type SignupBody = z.input<typeof signupBodySchema>;
export type LoginBody = z.input<typeof loginBodySchema>;
export type Me = z.infer<typeof meSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type LoginNotice = (typeof LOGIN_NOTICES)[number];
