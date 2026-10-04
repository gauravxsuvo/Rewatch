import 'server-only';
import type { Discussion } from '@rewatch/contracts';
import { cache } from 'react';
import { apiServer } from './api/server';
import { orNotFound } from './catalog';

/** A discussion as the current viewer may read it (deduplicated per request). A 404 renders not-found. */
export const getDiscussion = cache((id: string) =>
  orNotFound(apiServer<Discussion>(`/discussions/${encodeURIComponent(id)}`)),
);
