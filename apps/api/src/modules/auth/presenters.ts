import type { AccountStatus, Me, Session } from '@rewatch/contracts';
import { isIP } from 'node:net';
import type { SessionRow, UserRow } from '../../db/schema';

/** A suspension whose end has passed no longer applies (moderation may clean up lazily). */
export function effectiveStatus(
  user: Pick<UserRow, 'status' | 'suspendedUntil'>,
  now = new Date(),
): AccountStatus {
  if (user.status === 'suspended' && user.suspendedUntil && user.suspendedUntil <= now) {
    return 'active';
  }
  return user.status;
}

/** Profile fields shown alongside the account (display name, avatar). */
export interface ProfileIdentity {
  displayName: string | null;
  avatarUrl: string | null;
}

export const NO_IDENTITY: ProfileIdentity = { displayName: null, avatarUrl: null };

export function toMe(user: UserRow, identity: ProfileIdentity = NO_IDENTITY): Me {
  const status = effectiveStatus(user);
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    role: user.role,
    status,
    suspendedUntil: status === 'suspended' ? (user.suspendedUntil?.toISOString() ?? null) : null,
    createdAt: user.createdAt.toISOString(),
    displayName: identity.displayName,
    avatarUrl: identity.avatarUrl,
  };
}

export function toSession(row: SessionRow, currentSessionId: string | null): Session {
  return {
    id: row.id,
    current: row.id === currentSessionId,
    client: row.client,
    deviceLabel: describeUserAgent(row.userAgent, row.client),
    approximateIp: approximateIp(row.ip),
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

/** Human label for a session list ("Firefox on Windows"). Heuristic by design. */
export function describeUserAgent(userAgent: string | null, client: Session['client']): string {
  if (!userAgent) return client === 'native' ? 'Rewatch app' : 'Unknown device';
  const ua = userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : null;
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  if (client === 'native') return os ? `Rewatch app on ${os}` : 'Rewatch app';
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? 'Unknown device';
}

/** IPv4 → /24 (`203.0.113.x`), IPv6 → /48. Never exposes a full address. */
export function approximateIp(ip: string | null): string | null {
  if (!ip) return null;
  const mapped = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  const version = isIP(mapped);
  if (version === 4) return `${mapped.split('.').slice(0, 3).join('.')}.x`;
  if (version === 6) {
    const groups = expandIpv6(mapped);
    return `${groups.slice(0, 3).join(':')}::/48`;
  }
  return null;
}

function expandIpv6(ip: string): string[] {
  const [head = '', tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = ip.includes('::') && tail ? tail.split(':') : [];
  const missing = 8 - left.length - right.length;
  const groups = ip.includes('::')
    ? [...left, ...Array<string>(Math.max(missing, 0)).fill('0'), ...right]
    : left;
  return groups.map((g) => g.replace(/^0+(?=.)/, '').toLowerCase());
}
