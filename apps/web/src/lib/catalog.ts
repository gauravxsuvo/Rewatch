import 'server-only';
import type {
  CreditGroups,
  MediaDetail,
  MediaSummary,
  Page,
  RelatedMedia,
  SluggedKind,
} from '@rewatch/contracts';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { apiServer } from './api/server';
import { ApiError } from './api/errors';

/** Runs an API read; a 404 (or a malformed address, 400) renders the not-found page. */
export async function orNotFound<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  }
}

/** Deduplicated per request, so metadata and the page share one API call. */
export const getMedia = cache(function getMedia(
  kind: SluggedKind,
  slug: string,
  season?: string,
  episode?: string,
): Promise<MediaDetail> {
  const path = { season, episode };
  const query = new URLSearchParams();
  if (path.season !== undefined) query.set('season', path.season);
  if (path.episode !== undefined) query.set('episode', path.episode);
  const suffix = query.size > 0 ? `?${query}` : '';
  return orNotFound(
    apiServer<MediaDetail>(`/media/by-slug/${kind}/${encodeURIComponent(slug)}${suffix}`),
  );
});

export function getCredits(mediaId: string): Promise<CreditGroups> {
  return apiServer<CreditGroups>(`/media/${mediaId}/credits`);
}

export function getRelated(mediaId: string): Promise<RelatedMedia> {
  return apiServer<RelatedMedia>(`/media/${mediaId}/related`);
}

/** Up to 100 seasons / episodes / tracks; a tampered cursor renders not-found. */
export function getChildren(mediaId: string, cursor?: string): Promise<Page<MediaSummary>> {
  const query = new URLSearchParams({ limit: '100' });
  if (cursor) query.set('cursor', cursor);
  return orNotFound(apiServer<Page<MediaSummary>>(`/media/${mediaId}/children?${query}`));
}
