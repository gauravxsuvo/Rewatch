import 'server-only';
import type { Review } from '@rewatch/contracts';
import { cache } from 'react';
import { apiServer } from './api/server';
import { orNotFound } from './catalog';

/** A review as the current viewer may read it (deduplicated per request). A 404 renders not-found. */
export const getReview = cache((id: string) =>
  orNotFound(apiServer<Review>(`/reviews/${encodeURIComponent(id)}`)),
);
