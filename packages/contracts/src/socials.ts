import { z } from 'zod';

/**
 * Where people can be found elsewhere. A person adds a username (or pastes a link) per place;
 * only the username is stored, and the link is built here, so a profile can never point at an
 * address the person typed in. The same rules run in the browser (to say what is wrong as they
 * type) and in the API (which decides).
 */
export const SOCIAL_PLATFORMS = [
  'instagram',
  'x',
  'threads',
  'tiktok',
  'youtube',
  'twitch',
  'bluesky',
  'mastodon',
  'letterboxd',
  'spotify',
  'lastfm',
  'facebook',
  'linkedin',
  'github',
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const SOCIAL_LABEL: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  x: 'X',
  threads: 'Threads',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  twitch: 'Twitch',
  bluesky: 'Bluesky',
  mastodon: 'Mastodon',
  letterboxd: 'Letterboxd',
  spotify: 'Spotify',
  lastfm: 'Last.fm',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  github: 'GitHub',
};

/** What to show in an empty field for each place. */
export const SOCIAL_EXAMPLE: Record<SocialPlatform, string> = {
  instagram: '@yourname',
  x: '@yourname',
  threads: '@yourname',
  tiktok: '@yourname',
  youtube: '@yourchannel',
  twitch: 'yourchannel',
  bluesky: 'you.bsky.social',
  mastodon: '@you@mastodon.social',
  letterboxd: 'yourname',
  spotify: 'your user id',
  lastfm: 'yourname',
  facebook: 'your.name',
  linkedin: 'your-name',
  github: 'yourname',
};

export const SOCIAL_INPUT_MAX = 200;

interface Rule {
  /** Hosts a pasted link may be from (`www.` and `m.` are ignored). Empty: any (Mastodon). */
  hosts: string[];
  /** The username inside a link's path segments, or null when the link is not a profile link. */
  fromPath: (segments: string[]) => string | null;
  pattern: RegExp;
  /** The link to the profile. */
  url: (handle: string) => string;
  /** How it is written on a profile. */
  display: (handle: string) => string;
  /** What to say when the text is not right. */
  hint: string;
}

const first = (segments: string[]) => segments[0] ?? null;
const atFirst = (segments: string[]) => {
  const segment = segments[0];
  return segment?.startsWith('@') ? segment.slice(1) : null;
};
const after = (word: string) => (segments: string[]) =>
  segments[0]?.toLowerCase() === word ? (segments[1] ?? null) : null;
const at = (handle: string) => `@${handle}`;
const plain = (handle: string) => handle;

const DOMAIN = '(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,}';

const RULES: Record<SocialPlatform, Rule> = {
  instagram: {
    hosts: ['instagram.com', 'instagr.am'],
    fromPath: (segments) =>
      ['p', 'reel', 'reels', 'stories', 'explore'].includes(segments[0] ?? '')
        ? null
        : first(segments),
    pattern: /^[A-Za-z0-9._]{1,30}$/,
    url: (handle) => `https://www.instagram.com/${handle}`,
    display: at,
    hint: 'Use your Instagram username, like @yourname.',
  },
  x: {
    hosts: ['x.com', 'twitter.com'],
    fromPath: first,
    pattern: /^[A-Za-z0-9_]{1,15}$/,
    url: (handle) => `https://x.com/${handle}`,
    display: at,
    hint: 'Use your X username, like @yourname (letters, numbers and underscores, up to 15).',
  },
  threads: {
    hosts: ['threads.com', 'threads.net'],
    fromPath: atFirst,
    pattern: /^[A-Za-z0-9._]{1,30}$/,
    url: (handle) => `https://www.threads.com/@${handle}`,
    display: at,
    hint: 'Use your Threads username, like @yourname.',
  },
  tiktok: {
    hosts: ['tiktok.com'],
    fromPath: atFirst,
    pattern: /^[A-Za-z0-9._]{2,24}$/,
    url: (handle) => `https://www.tiktok.com/@${handle}`,
    display: at,
    hint: 'Use your TikTok username, like @yourname.',
  },
  youtube: {
    hosts: ['youtube.com'],
    fromPath: atFirst,
    pattern: /^[A-Za-z0-9._-]{3,30}$/,
    url: (handle) => `https://www.youtube.com/@${handle}`,
    display: at,
    hint: 'Use your channel handle, like @yourchannel (youtube.com/@yourchannel).',
  },
  twitch: {
    hosts: ['twitch.tv'],
    fromPath: first,
    pattern: /^[A-Za-z0-9_]{4,25}$/,
    url: (handle) => `https://www.twitch.tv/${handle}`,
    display: plain,
    hint: 'Use your Twitch channel name.',
  },
  bluesky: {
    hosts: ['bsky.app'],
    fromPath: after('profile'),
    pattern: new RegExp(`^(?=.{3,253}$)${DOMAIN}$`),
    url: (handle) => `https://bsky.app/profile/${handle}`,
    display: at,
    hint: 'Use your full Bluesky handle, like you.bsky.social.',
  },
  mastodon: {
    hosts: [],
    fromPath: atFirst,
    pattern: new RegExp(`^[A-Za-z0-9_]{1,30}@${DOMAIN}$`),
    url: (handle) => {
      const [name, instance] = handle.split('@');
      return `https://${instance}/@${name}`;
    },
    display: at,
    hint: 'Use your full Mastodon address, like @you@mastodon.social.',
  },
  letterboxd: {
    hosts: ['letterboxd.com'],
    fromPath: first,
    pattern: /^[A-Za-z0-9_]{2,15}$/,
    url: (handle) => `https://letterboxd.com/${handle}`,
    display: plain,
    hint: 'Use your Letterboxd username.',
  },
  spotify: {
    hosts: ['open.spotify.com', 'spotify.com'],
    fromPath: after('user'),
    pattern: /^[A-Za-z0-9._-]{1,64}$/,
    url: (handle) => `https://open.spotify.com/user/${handle}`,
    display: plain,
    hint: 'Use your Spotify user id, or paste the link to your profile.',
  },
  lastfm: {
    hosts: ['last.fm'],
    fromPath: after('user'),
    pattern: /^[A-Za-z][A-Za-z0-9_-]{1,14}$/,
    url: (handle) => `https://www.last.fm/user/${handle}`,
    display: plain,
    hint: 'Use your Last.fm username.',
  },
  facebook: {
    hosts: ['facebook.com', 'fb.com'],
    fromPath: (segments) => (segments[0] === 'profile.php' ? null : first(segments)),
    pattern: /^[A-Za-z0-9.]{5,50}$/,
    url: (handle) => `https://www.facebook.com/${handle}`,
    display: plain,
    hint: 'Use your Facebook username (the part after facebook.com/).',
  },
  linkedin: {
    hosts: ['linkedin.com'],
    fromPath: after('in'),
    pattern: /^[A-Za-z0-9-]{3,100}$/,
    url: (handle) => `https://www.linkedin.com/in/${handle}`,
    display: plain,
    hint: 'Use the part of your LinkedIn link after linkedin.com/in/.',
  },
  github: {
    hosts: ['github.com'],
    fromPath: first,
    pattern: /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/,
    url: (handle) => `https://github.com/${handle}`,
    display: plain,
    hint: 'Use your GitHub username.',
  },
};

export type ParsedSocial = { ok: true; handle: string } | { ok: false; message: string };

const bare = (host: string) => host.toLowerCase().replace(/^(?:www|m|mobile)\./, '');

/**
 * Reads what a person typed for one place: a username (with or without `@`) or a link to their
 * profile there. Returns the username as it will be stored, which reads back as itself.
 */
export function parseSocial(platform: SocialPlatform, input: string): ParsedSocial {
  const rule = RULES[platform];
  const wrong = { ok: false, message: rule.hint } as const;
  const text = input.trim();
  if (text === '') return { ok: false, message: 'Enter a username.' };

  let candidate: string | null;
  if (/^https?:\/\//i.test(text) || text.includes('/')) {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    } catch {
      return wrong;
    }
    if (rule.hosts.length > 0 && !rule.hosts.includes(bare(url.hostname))) {
      return { ok: false, message: `That is not a ${SOCIAL_LABEL[platform]} link.` };
    }
    const segments = url.pathname.split('/').filter(Boolean);
    const name = rule.fromPath(segments);
    // Mastodon lives on many servers: the server is the link's own host.
    candidate = name && platform === 'mastodon' ? `${name}@${bare(url.hostname)}` : name;
  } else {
    candidate = text.replace(/^@/, '');
  }
  if (!candidate) return wrong;

  if (platform === 'bluesky') candidate = candidate.toLowerCase();
  if (platform === 'mastodon') {
    const [name = '', instance = ''] = candidate.split('@');
    candidate = `${name}@${instance.toLowerCase()}`;
  }
  return rule.pattern.test(candidate) ? { ok: true, handle: candidate } : wrong;
}

/** The link to a stored username. */
export const socialUrl = (platform: SocialPlatform, handle: string) => RULES[platform].url(handle);

/** A stored username as it is written on a profile (`@maya`, `maya`, `@maya@mastodon.social`). */
export const socialDisplay = (platform: SocialPlatform, handle: string) =>
  RULES[platform].display(handle);

// ── Shapes ───────────────────────────────────────────────────────────────────

/** One place on a profile, as the API returns it. */
export const socialLinkSchema = z.object({
  platform: z.enum(SOCIAL_PLATFORMS),
  /** The stored username. */
  handle: z.string(),
  /** Built from the username: always an https link to that service. */
  url: z.string(),
});
export type SocialLink = z.infer<typeof socialLinkSchema>;

/**
 * What a person sends: one entry per place, the text they typed in `value`. The result keeps
 * the `value` key and holds the cleaned username, so sending a result back in is accepted and
 * changes nothing.
 */
export const socialsInputSchema = z
  .array(
    z
      .object({
        platform: z.enum(SOCIAL_PLATFORMS),
        value: z.string().max(SOCIAL_INPUT_MAX, `At most ${SOCIAL_INPUT_MAX} characters`),
      })
      .transform((entry, ctx) => {
        const parsed = parseSocial(entry.platform, entry.value);
        if (parsed.ok) return { platform: entry.platform, value: parsed.handle };
        ctx.addIssue({
          code: 'custom',
          path: ['value'],
          message: parsed.message,
        });
        return z.NEVER;
      }),
  )
  .max(SOCIAL_PLATFORMS.length)
  .refine(
    (entries) => new Set(entries.map((entry) => entry.platform)).size === entries.length,
    'Each place can be added once',
  );
export type SocialsInput = z.input<typeof socialsInputSchema>;

/** Stored usernames by place, in the order places are listed, as links. */
export function toSocialLinks(stored: Partial<Record<SocialPlatform, string>>): SocialLink[] {
  return SOCIAL_PLATFORMS.flatMap((platform) => {
    const handle = stored[platform];
    return handle ? [{ platform, handle, url: socialUrl(platform, handle) }] : [];
  });
}
