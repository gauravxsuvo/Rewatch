import type { Profile } from '@rewatch/contracts';
import type { Metadata } from 'next';

/** The size every link preview picture is drawn at (the shape X, Facebook and WhatsApp show). */
export const OG_IMAGE = { width: 1200, height: 630 } as const;

/** The picture for any page that has none of its own. */
export const SITE_PREVIEW = '/og/site';

/**
 * The tags other sites read when a link is shared: the title, the description and a large picture
 * (`path` is one of the `/og/...` routes). The picture is drawn on demand and shows only what
 * anyone may see.
 */
export function preview({
  title,
  description,
  path = SITE_PREVIEW,
  alt,
  canonical,
  type = 'website',
}: {
  title: string;
  description: string;
  /** The picture's address on this site. */
  path?: string;
  /** What the picture shows, for people who cannot see it. */
  alt: string;
  /** The page's own address, as a path. */
  canonical?: string;
  type?: 'website' | 'article' | 'profile';
}): Pick<Metadata, 'openGraph' | 'twitter'> {
  const images = [{ url: path, ...OG_IMAGE, alt }];
  return {
    openGraph: {
      type,
      siteName: 'Rewatch',
      title,
      description,
      ...(canonical ? { url: canonical } : {}),
      images,
    },
    twitter: { card: 'summary_large_image', title, description, images: [{ url: path, alt }] },
  };
}

/** The tags for a page about a profile or one of its sections: the person's own preview picture. */
export function profileMetadata(
  profile: Pick<Profile, 'username' | 'displayName' | 'bio'>,
  title: string,
): Metadata {
  const name = profile.displayName
    ? `${profile.displayName} (@${profile.username})`
    : `@${profile.username}`;
  const description = profile.bio ?? `${name} on Rewatch.`;
  return {
    title,
    description,
    ...preview({
      title,
      description,
      path: `/og/profile/${encodeURIComponent(profile.username)}`,
      alt: `${name} on Rewatch`,
      type: 'profile',
    }),
  };
}
