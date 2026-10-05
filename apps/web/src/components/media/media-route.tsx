import type { MediaDetail, SluggedKind } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getCredits, getMedia } from '@/lib/catalog';
import { mediaHref } from '@/lib/media';
import { preview } from '@/lib/og-meta';
import { getViewer } from '@/lib/session';
import { MediaPage } from './media-page';

export interface MediaRouteParams {
  kind: SluggedKind;
  slug: string;
  season?: string;
  episode?: string;
}

function describe(media: MediaDetail): string {
  const series = media.ancestors[0];
  if (media.kind === 'episode' && series) {
    return `${media.title}, from ${series.title}, season ${media.ancestors[1]?.position}, episode ${media.position}`;
  }
  if (media.kind === 'season' && series) return `${series.title}: ${media.title}`;
  if (media.kind === 'track' && series) return `${media.title}, from ${series.title}`;
  return media.releaseYear ? `${media.title} (${media.releaseYear})` : media.title;
}

export async function mediaMetadata(params: MediaRouteParams): Promise<Metadata> {
  const media = await getMedia(params.kind, params.slug, params.season, params.episode);
  const title = describe(media);
  const description = media.overview
    ? media.overview.length > 180
      ? `${media.overview.slice(0, 177)}…`
      : media.overview
    : `${title} on Rewatch.`;
  return {
    title,
    description,
    alternates: { canonical: mediaHref(media.address) },
    ...preview({
      title,
      description,
      path: `/og/media/${media.id}`,
      alt: `${title} on Rewatch`,
      canonical: mediaHref(media.address),
    }),
  };
}

/**
 * Loads and renders any media page. Requests for a non-canonical address
 * (a merged duplicate, `season/01`) redirect to the canonical URL.
 */
export async function MediaRoute({
  params,
  cursor,
}: {
  params: MediaRouteParams;
  cursor?: string;
}) {
  const media = await getMedia(params.kind, params.slug, params.season, params.episode);
  const canonical = mediaHref(media.address);
  const requested = mediaHref({
    kind: params.kind,
    slug: params.slug,
    path: [params.season, params.episode].filter((p) => p !== undefined).map(Number),
  });
  const requestedRaw = `/${params.kind}/${params.slug}${params.season !== undefined ? `/season/${params.season}` : ''}${params.episode !== undefined ? `/episode/${params.episode}` : ''}`;
  if (canonical !== requested || requested !== requestedRaw) redirect(canonical);

  const [credits, viewer] = await Promise.all([
    getCredits(media.id),
    getViewer().catch(() => null),
  ]);
  return <MediaPage media={media} credits={credits} cursor={cursor} viewer={viewer} />;
}

/** First value of a search param. */
export function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
