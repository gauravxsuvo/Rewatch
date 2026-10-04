import { describe, expect, it } from 'vitest';
import { isReservedUsername, passwordWeakness } from './policy';
import { approximateIp, describeUserAgent, effectiveStatus } from './presenters';
import { THROTTLE_POLICY, throttleDelayMs } from './throttle';

describe('isReservedUsername', () => {
  it.each(['admin', 'settings', 'rewatch', 'support', 'null', '___', '2024'])(
    'reserves %s',
    (name) => {
      expect(isReservedUsername(name)).toBe(true);
    },
  );
  it.each(['alex', 'film_nerd', 'admin_fan', 'user2024'])('allows %s', (name) => {
    expect(isReservedUsername(name)).toBe(false);
  });
});

describe('passwordWeakness', () => {
  const identity = { username: 'cinephile', email: 'jo.march@example.com' };

  it('accepts a decent passphrase', () => {
    expect(passwordWeakness('correct horse battery staple', identity)).toBeNull();
  });
  it.each([
    'password123',
    'Password123',
    'QWERTYUIOP',
    'P@ssw0rd123',
    'aaaaaaaaaaaa',
    'abababababab',
    'cinephile2024',
    'my-CINEPHILE-pw',
    'jomarch12345',
  ])('rejects %s', (password) => {
    expect(passwordWeakness(password, identity)).toEqual(expect.any(String));
  });
});

describe('throttleDelayMs', () => {
  it('is zero below the threshold and doubles from the base up to the cap', () => {
    const t = THROTTLE_POLICY.pairThreshold;
    expect(throttleDelayMs(t - 1, t)).toBe(0);
    expect(throttleDelayMs(t, t)).toBe(30_000);
    expect(throttleDelayMs(t + 1, t)).toBe(60_000);
    expect(throttleDelayMs(t + 4, t)).toBe(480_000);
    expect(throttleDelayMs(t + 5, t)).toBe(THROTTLE_POLICY.maxDelayMs);
    expect(throttleDelayMs(t + 500, t)).toBe(THROTTLE_POLICY.maxDelayMs);
  });
});

describe('describeUserAgent', () => {
  it.each([
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      'Safari on macOS',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0 Mobile/15E148 Safari/604.1',
      'Chrome on iOS',
    ],
    [
      'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36',
      'Chrome on Android',
    ],
    ['curl/8.9.1', 'Unknown device'],
  ])('labels %s', (ua, label) => {
    expect(describeUserAgent(ua, 'web')).toBe(label);
  });

  it('labels native clients', () => {
    expect(describeUserAgent(null, 'native')).toBe('Rewatch app');
    expect(describeUserAgent('Rewatch/1.0 (iPhone; iOS 26.0)', 'native')).toBe(
      'Rewatch app on iOS',
    );
  });
});

describe('approximateIp', () => {
  it.each([
    ['203.0.113.77', '203.0.113.x'],
    ['::ffff:198.51.100.9', '198.51.100.x'],
    ['2001:db8:85a3::8a2e:370:7334', '2001:db8:85a3::/48'],
    ['2001:0db8:0000:0042::1', '2001:db8:0::/48'],
    [null, null],
    ['not-an-ip', null],
  ])('%s → %s', (ip, expected) => {
    expect(approximateIp(ip)).toBe(expected);
  });
});

describe('effectiveStatus', () => {
  const now = new Date('2026-10-01T00:00:00Z');
  it('treats an elapsed suspension as active', () => {
    expect(
      effectiveStatus(
        { status: 'suspended', suspendedUntil: new Date('2026-09-30T00:00:00Z') },
        now,
      ),
    ).toBe('active');
    expect(
      effectiveStatus(
        { status: 'suspended', suspendedUntil: new Date('2026-10-02T00:00:00Z') },
        now,
      ),
    ).toBe('suspended');
    expect(effectiveStatus({ status: 'banned', suspendedUntil: null }, now)).toBe('banned');
  });
});
