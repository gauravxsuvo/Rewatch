import type { AccountStatus, UserRole } from '@rewatch/contracts';

/** The authenticated principal of a request, resolved by the auth plugin. */
export interface Viewer {
  userId: string;
  username: string;
  role: UserRole;
  /** Effective status (an elapsed suspension counts as `active`). */
  status: AccountStatus;
  emailVerified: boolean;
  sessionId: string;
  /** How the session token arrived; CSRF checks apply to cookies only. */
  via: 'cookie' | 'bearer';
}

/** Facts about the incoming request that auth flows record. */
export interface RequestContext {
  ip: string;
  userAgent: string | null;
}

export interface IssuedSession {
  id: string;
  token: string;
  expiresAt: Date;
}
