import {
  parseSocial,
  profileUpdateBodySchema,
  SOCIAL_PLATFORMS,
  socialDisplay,
  socialsInputSchema,
  socialUrl,
  toSocialLinks,
  type SocialPlatform,
} from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';

const handleOf = (platform: SocialPlatform, input: string) => {
  const result = parseSocial(platform, input);
  return result.ok ? result.handle : null;
};

describe('reading a social link', () => {
  it('takes a username with or without @', () => {
    expect(handleOf('instagram', 'maya')).toBe('maya');
    expect(handleOf('instagram', '@maya.films')).toBe('maya.films');
    expect(handleOf('x', '  @maya_l  ')).toBe('maya_l');
    expect(handleOf('letterboxd', 'maya')).toBe('maya');
  });

  it('takes a link to the profile, with or without https and www', () => {
    expect(handleOf('instagram', 'https://www.instagram.com/maya/')).toBe('maya');
    expect(handleOf('instagram', 'instagram.com/maya?igsh=abc')).toBe('maya');
    expect(handleOf('x', 'https://twitter.com/maya')).toBe('maya');
    expect(handleOf('x', 'https://x.com/maya/status/123')).toBe('maya');
    expect(handleOf('tiktok', 'https://www.tiktok.com/@maya.cuts')).toBe('maya.cuts');
    expect(handleOf('youtube', 'https://youtube.com/@mayachannel')).toBe('mayachannel');
    expect(handleOf('threads', 'https://www.threads.com/@maya')).toBe('maya');
    expect(handleOf('letterboxd', 'https://letterboxd.com/maya/films/')).toBe('maya');
    expect(handleOf('spotify', 'https://open.spotify.com/user/31abc?si=xyz')).toBe('31abc');
    expect(handleOf('lastfm', 'https://www.last.fm/user/maya_l')).toBe('maya_l');
    expect(handleOf('linkedin', 'https://www.linkedin.com/in/maya-okafor/')).toBe('maya-okafor');
    expect(handleOf('github', 'https://github.com/maya')).toBe('maya');
    expect(handleOf('bluesky', 'https://bsky.app/profile/maya.bsky.social')).toBe(
      'maya.bsky.social',
    );
  });

  it('keeps a Bluesky name or a Mastodon address together, with the server in lower case', () => {
    expect(handleOf('bluesky', '@Maya.Bsky.Social')).toBe('maya.bsky.social');
    expect(handleOf('bluesky', 'maya.example.com')).toBe('maya.example.com');
    expect(handleOf('mastodon', '@Maya@Mastodon.Social')).toBe('Maya@mastodon.social');
    expect(handleOf('mastodon', 'maya@fosstodon.org')).toBe('maya@fosstodon.org');
    expect(handleOf('mastodon', 'https://fosstodon.org/@maya')).toBe('maya@fosstodon.org');
  });

  it('refuses text that is not a profile on that service', () => {
    expect(handleOf('instagram', 'https://evil.example/maya')).toBeNull();
    expect(handleOf('instagram', 'https://x.com/maya')).toBeNull();
    expect(handleOf('instagram', 'javascript:alert(1)')).toBeNull();
    expect(handleOf('instagram', 'https://instagram.com/p/ABC123')).toBeNull();
    expect(handleOf('instagram', 'two words')).toBeNull();
    expect(handleOf('x', 'this_name_is_too_long')).toBeNull();
    expect(handleOf('youtube', 'https://youtube.com/channel/UC123')).toBeNull();
    expect(handleOf('tiktok', 'https://tiktok.com/maya')).toBeNull();
    expect(handleOf('bluesky', 'maya')).toBeNull();
    expect(handleOf('mastodon', '@maya')).toBeNull();
    expect(handleOf('github', '-maya')).toBeNull();
    expect(handleOf('github', 'ma--ya')).toBeNull();
    expect(handleOf('facebook', 'https://facebook.com/profile.php?id=1')).toBeNull();
    expect(handleOf('x', '')).toBeNull();
    expect(handleOf('x', '   ')).toBeNull();
  });

  it('says what to do when it is wrong', () => {
    const result = parseSocial('x', 'https://instagram.com/maya');
    expect(result).toEqual({ ok: false, message: 'That is not a X link.' });
    expect(parseSocial('youtube', 'nope!')).toMatchObject({
      ok: false,
      message: expect.stringContaining('@yourchannel'),
    });
  });
});

describe('building the link', () => {
  it('always builds an https link to the service', () => {
    for (const platform of SOCIAL_PLATFORMS) {
      const sample =
        {
          mastodon: 'maya@mastodon.social',
          bluesky: 'maya.bsky.social',
        }[platform as string] ?? 'maya';
      const url = new URL(socialUrl(platform, sample));
      expect(url.protocol).toBe('https:');
    }
  });

  it('builds the right link and writes the name the way people expect', () => {
    expect(socialUrl('instagram', 'maya')).toBe('https://www.instagram.com/maya');
    expect(socialUrl('tiktok', 'maya')).toBe('https://www.tiktok.com/@maya');
    expect(socialUrl('mastodon', 'maya@fosstodon.org')).toBe('https://fosstodon.org/@maya');
    expect(socialUrl('bluesky', 'maya.bsky.social')).toBe(
      'https://bsky.app/profile/maya.bsky.social',
    );
    expect(socialDisplay('instagram', 'maya')).toBe('@maya');
    expect(socialDisplay('mastodon', 'maya@fosstodon.org')).toBe('@maya@fosstodon.org');
    expect(socialDisplay('github', 'maya')).toBe('maya');
  });

  it('lists the stored places in the order places are listed', () => {
    const links = toSocialLinks({ github: 'maya', instagram: 'maya', x: 'm' });
    expect(links.map((link) => link.platform)).toEqual(['instagram', 'x', 'github']);
    expect(links[0]).toEqual({
      platform: 'instagram',
      handle: 'maya',
      url: 'https://www.instagram.com/maya',
    });
  });
});

describe('the profile form schema', () => {
  it('turns what was typed into usernames, and reads its own result back unchanged', () => {
    const typed = [
      { platform: 'instagram' as const, value: ' @maya ' },
      { platform: 'mastodon' as const, value: '@Maya@Mastodon.Social' },
      { platform: 'github' as const, value: 'https://github.com/maya' },
    ];
    const once = socialsInputSchema.parse(typed);
    expect(once).toEqual([
      { platform: 'instagram', value: 'maya' },
      { platform: 'mastodon', value: 'Maya@mastodon.social' },
      { platform: 'github', value: 'maya' },
    ]);
    expect(socialsInputSchema.parse(once)).toEqual(once);
  });

  it('points at the field that is wrong, and refuses one place twice', () => {
    const wrong = socialsInputSchema.safeParse([
      { platform: 'github', value: 'maya' },
      { platform: 'x', value: 'https://evil.example/m' },
    ]);
    expect(wrong.success).toBe(false);
    if (!wrong.success) expect(wrong.error.issues[0]?.path).toEqual([1, 'value']);

    const twice = socialsInputSchema.safeParse([
      { platform: 'github', value: 'maya' },
      { platform: 'github', value: 'maya2' },
    ]);
    expect(twice.success).toBe(false);
  });

  it('reads an emptied field as empty, and its own result (null) as empty too', () => {
    const typed = { displayName: '', bio: '  ', pronouns: '', location: '', websiteUrl: '' };
    const once = profileUpdateBodySchema.parse(typed);
    expect(once).toEqual({
      displayName: null,
      bio: null,
      pronouns: null,
      location: null,
      websiteUrl: null,
    });
    // What the form sends to the API is this result: it must be accepted again.
    expect(profileUpdateBodySchema.parse(once)).toEqual(once);
  });

  it('adds https to an address without it, and keeps it when read back', () => {
    const once = profileUpdateBodySchema.parse({ websiteUrl: 'ada.example.com' });
    expect(once.websiteUrl).toBe('https://ada.example.com');
    expect(profileUpdateBodySchema.parse(once).websiteUrl).toBe('https://ada.example.com');
  });

  it('still says what is wrong with a value that is not empty', () => {
    const tooLong = profileUpdateBodySchema.safeParse({ displayName: 'x'.repeat(51) });
    expect(tooLong.success).toBe(false);
    if (!tooLong.success) expect(tooLong.error.issues[0]?.message).toBe('At most 50 characters');
    const badUrl = profileUpdateBodySchema.safeParse({ websiteUrl: 'javascript:alert(1)' });
    expect(badUrl.success).toBe(false);
    if (!badUrl.success)
      expect(badUrl.error.issues[0]?.message).toBe('Enter a web address (https://…)');
  });
});
