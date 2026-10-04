import 'server-only';
import type { Profile } from '@rewatch/contracts';
import { cache } from 'react';
import { apiServer } from './api/server';
import { orNotFound } from './catalog';

/** The profile as the current viewer may see it (deduplicated per request). */
export const getProfile = cache((username: string) =>
  orNotFound(apiServer<Profile>(`/users/${encodeURIComponent(username.toLowerCase())}`)),
);
