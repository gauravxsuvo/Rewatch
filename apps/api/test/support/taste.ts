import type { TasteMatch, TastePeople, TasteProfile } from '@rewatch/contracts';
import { expect } from 'vitest';
import type { TestContext } from './app';
import type { SignedUpUser } from './auth';
import { clientFor, sqlFor } from './client';
import { worksFor } from './works';

/** Helpers shared by the taste test files: a catalog to watch, tracking calls, and the three reads. */
export function tasteHelpers(ctx: () => TestContext) {
  const as = clientFor(ctx);
  const sql = sqlFor(ctx);
  const works = worksFor(ctx);

  const track = async (user: SignedUpUser, mediaId: string, body: Record<string, unknown>) => {
    const res = await as(user).put(`/v1/me/media/${mediaId}`, body);
    expect(res.statusCode, res.body).toBe(200);
  };
  /** Marks watched and rates (the usual way of telling Rewatch you saw something). */
  const rate = (user: SignedUpUser, mediaId: string, rating: number) =>
    track(user, mediaId, { status: 'completed', rating });
  const watch = (user: SignedUpUser, mediaId: string) =>
    track(user, mediaId, { status: 'completed' });
  const like = (user: SignedUpUser, mediaId: string) => track(user, mediaId, { liked: true });

  const profileRaw = (viewer: SignedUpUser | null, owner: SignedUpUser) =>
    as(viewer).get(`/v1/users/${owner.username}/taste`);
  const profileOf = async (viewer: SignedUpUser | null, owner: SignedUpUser) => {
    const res = await profileRaw(viewer, owner);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<TasteProfile>();
  };
  const matchRaw = (viewer: SignedUpUser | null, other: SignedUpUser) =>
    as(viewer).get(`/v1/taste/match/${other.username}`);
  const matchOf = async (viewer: SignedUpUser, other: SignedUpUser) => {
    const res = await matchRaw(viewer, other);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<TasteMatch>();
  };
  const peopleRaw = (viewer: SignedUpUser | null, query = '') =>
    as(viewer).get(`/v1/me/taste/people${query}`);
  const peopleOf = async (viewer: SignedUpUser, query = '') => {
    const res = await peopleRaw(viewer, query);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<TastePeople>();
  };

  /** A film with genres, a director and (optionally) cast, in a year. */
  async function film(
    options: {
      genres?: string[];
      director?: string;
      cast?: string[];
      year?: number;
      formats?: string[];
    } = {},
  ): Promise<string> {
    const id = await works.film({ releaseYear: options.year ?? 2010 });
    const tags = [...(options.genres ?? ['drama']), ...(options.formats ?? [])];
    if (tags.length > 0) await works.tag(id, ...tags);
    if (options.director) await works.credit(id, options.director, 'director');
    for (const [position, actor] of (options.cast ?? []).entries()) {
      await works.credit(id, actor, 'cast', position);
    }
    return id;
  }

  /** What the 15-minute job does: works out the profile of everyone whose statistics changed. */
  const settle = async () => {
    await ctx().app.services.taste.refreshDue({ limit: 5000 });
  };

  /** Settings that hide a section from everyone but the owner. */
  const hide = async (user: SignedUpUser, settings: Record<string, unknown>) => {
    const res = await as(user).patch('/v1/me/settings', settings);
    expect(res.statusCode, res.body).toBe(200);
  };

  return {
    as,
    sql,
    works,
    track,
    rate,
    watch,
    like,
    profileRaw,
    profileOf,
    matchRaw,
    matchOf,
    peopleRaw,
    peopleOf,
    film,
    hide,
    settle,
  };
}
