import 'server-only';
import type { List } from '@rewatch/contracts';
import { cache } from 'react';
import { apiServer } from './api/server';
import { orNotFound } from './catalog';

/**
 * A list as the current viewer may open it (deduplicated per request). A list
 * they may not open is a 404, whatever the reason: private, blocked, gone.
 */
export const getList = cache((username: string, slug: string) =>
  orNotFound(
    apiServer<List>(
      `/users/${encodeURIComponent(username.toLowerCase())}/lists/${encodeURIComponent(slug)}`,
    ),
  ),
);
