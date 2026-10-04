import type { Page, Review } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { clientFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const as = clientFor(ctx);
const works = worksFor(ctx);

const MISSING = '00000000-0000-7000-8000-000000000000';

let marker = 0;
/** Review text with a word nobody else uses, to prove it is (not) in a response. */
const secretText = () => `The twist is rosebud${++marker}x`;

const errorOf = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string; details?: { fields?: Array<{ path: string }> } } }).error;

async function review(author: SignedUpUser, mediaId: string, extra: Record<string, unknown> = {}) {
  const body = secretText();
  const res = await as(author).post('/v1/reviews', {
    mediaId,
    body,
    containsSpoilers: true,
    ...extra,
  });
  expect(res.statusCode, res.body).toBe(201);
  return { review: res.json<Review>(), body };
}

const watch = (user: SignedUpUser, mediaId: string) =>
  as(user).put(`/v1/me/media/${mediaId}`, { status: 'completed' });

/** What the viewer is shown: whether the shield is up, and whether the text is anywhere in the response. */
async function view(viewer: SignedUpUser | null, reviewId: string, secret: string, query = '') {
  const res = await as(viewer).get(`/v1/reviews/${reviewId}${query}`);
  expect(res.statusCode, res.body).toBe(200);
  const json = res.json<Review>();
  return {
    shielded: json.shielded,
    readable: json.body === secret,
    leaked: res.body.includes(secret),
  };
}

const SHIELDED = { shielded: true, readable: false, leaked: false };
const OPEN = { shielded: false, readable: true, leaked: true };

describe('the spoiler shield on a film', () => {
  it('withholds the text from anyone who has not seen it, and never sends it', async () => {
    const [author, watcher, stranger] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    const film = await works.film();
    const { review: written, body } = await review(author!, film);
    await watch(watcher!, film);
    expect(written.body).toBe(body); // the author reads their own review
    expect(await view(null, written.id, body)).toEqual(SHIELDED);
    expect(await view(stranger!, written.id, body)).toEqual(SHIELDED);
    expect(await view(watcher!, written.id, body)).toEqual(OPEN);
    expect(await view(author!, written.id, body)).toEqual(OPEN);
  });

  it('shields in every list as well, and shows the review marker', async () => {
    const [author, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    const film = await works.film();
    const { review: written, body } = await review(author!, film);
    const media = await as(stranger).get(`/v1/media/${film}/reviews`);
    expect(media.body).not.toContain(body);
    expect(media.json<Page<Review>>().items[0]).toMatchObject({
      id: written.id,
      shielded: true,
      body: null,
      containsSpoilers: true,
    });
    const profile = await as(stranger).get(`/v1/users/${author!.username}/reviews`);
    expect(profile.body).not.toContain(body);
    expect(profile.json<Page<Review>>().items[0]).toMatchObject({ shielded: true, body: null });
  });

  it('shows the text when the viewer asks for it', async () => {
    const [author, stranger] = [await signup(ctx().app), await signup(ctx().app)];
    const { review: written, body } = await review(author, await works.film());
    expect(await view(stranger, written.id, body, '?reveal=true')).toEqual(OPEN);
    expect(await view(null, written.id, body, '?reveal=true')).toEqual(OPEN);
    expect(await view(null, written.id, body, '?reveal=false')).toEqual(SHIELDED);
    expect((await as(null).get(`/v1/reviews/${written.id}?reveal=maybe`)).statusCode).toBe(400);
  });

  it('never shields a review that says it has no spoilers', async () => {
    const author = await signup(ctx().app);
    const body = secretText();
    const res = await as(author).post('/v1/reviews', { mediaId: await works.film(), body });
    const written = res.json<Review>();
    expect(await view(null, written.id, body)).toEqual(OPEN);
  });

  it('follows the viewer setting: always, never, or by progress', async () => {
    const [author, reader, watcher] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    const film = await works.film();
    const { review: written, body } = await review(author!, film);
    await watch(watcher!, film);

    await as(reader!).patch('/v1/me/settings', { showSpoilers: 'always' });
    expect(await view(reader!, written.id, body)).toEqual(OPEN);
    expect((await as(reader!).get(`/v1/media/${film}/reviews`)).body).toContain(body);

    await as(watcher!).patch('/v1/me/settings', { showSpoilers: 'never' });
    expect(await view(watcher!, written.id, body)).toEqual(SHIELDED);
    expect(await view(watcher!, written.id, body, '?reveal=true')).toEqual(OPEN);

    await as(watcher!).patch('/v1/me/settings', { showSpoilers: 'progress' });
    expect(await view(watcher!, written.id, body)).toEqual(OPEN);
  });
});

describe('spoilers through part of a series', () => {
  it('opens a review "through S1E3" to anyone at or past that episode', async () => {
    const fixture = await works.series([3, 3]);
    const [s1e1, s1e2, s1e3] = fixture.episodes[0]!;
    const [s2e1, s2e2] = fixture.episodes[1]!;
    const [author, atStart, exactly, past, nextSeason] = await Promise.all(
      Array.from({ length: 5 }, () => signup(ctx().app)),
    );
    const { review: written, body } = await review(author!, fixture.series, {
      spoilerThroughMediaId: s1e3,
    });
    expect(written.spoilerThrough).toMatchObject({ id: s1e3, kind: 'episode', position: 3 });
    expect(written.spoilerThrough?.address.path).toEqual([1, 3]);

    await watch(atStart!, s1e1!);
    await watch(exactly!, s1e3!);
    await watch(past!, s1e1!);
    await watch(past!, s1e2!); // a gap before: watching further on is what counts
    await watch(past!, s2e1!);
    await watch(nextSeason!, s2e2!);
    expect(await view(atStart!, written.id, body)).toEqual(SHIELDED);
    expect(await view(exactly!, written.id, body)).toEqual(OPEN);
    expect(await view(past!, written.id, body)).toEqual(OPEN);
    expect(await view(nextSeason!, written.id, body)).toEqual(OPEN);
    expect(await view(null, written.id, body)).toEqual(SHIELDED);
  });

  it('covers a season by finishing it or reaching a later one', async () => {
    const fixture = await works.series([2, 2, 2]);
    const [author, partway, finished, later, earlier] = await Promise.all(
      Array.from({ length: 5 }, () => signup(ctx().app)),
    );
    const { review: written, body } = await review(author!, fixture.series, {
      spoilerThroughMediaId: fixture.seasons[1],
    });
    expect(written.spoilerThrough).toMatchObject({ id: fixture.seasons[1], kind: 'season' });
    await watch(partway!, fixture.episodes[1]![0]!);
    await watch(finished!, fixture.seasons[1]!); // finishing the season marks its episodes
    await watch(later!, fixture.episodes[2]![0]!);
    await watch(earlier!, fixture.episodes[0]![1]!);
    expect(await view(partway!, written.id, body)).toEqual(SHIELDED);
    expect(await view(finished!, written.id, body)).toEqual(OPEN);
    expect(await view(later!, written.id, body)).toEqual(OPEN);
    expect(await view(earlier!, written.id, body)).toEqual(SHIELDED);
  });

  it('covers a whole-series spoiler only once the series is finished', async () => {
    const fixture = await works.series([2, 2]);
    const [author, nearly, done] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    const { review: written, body } = await review(author!, fixture.series);
    expect(written.spoilerThrough).toBeNull();
    for (const episode of fixture.episodes.flat().slice(0, 3)) await watch(nearly!, episode);
    await watch(done!, fixture.series);
    expect(await view(nearly!, written.id, body)).toEqual(SHIELDED);
    expect(await view(done!, written.id, body)).toEqual(OPEN);
  });

  it('does not count unaired episodes against a viewer who has seen everything that aired', async () => {
    const fixture = await works.series([3], { unaired: 1 });
    const [author, viewer] = [await signup(ctx().app), await signup(ctx().app)];
    const { review: written, body } = await review(author, fixture.series);
    for (const episode of fixture.episodes[0]!.slice(0, 2)) await watch(viewer, episode);
    expect(await view(viewer, written.id, body)).toEqual(OPEN);
  });

  it('keeps specials separate: finishing the series does not cover them', async () => {
    const fixture = await works.series([2], { specials: 2 });
    const [author, finisher, special, laterSpecial, wholeSeason] = await Promise.all(
      Array.from({ length: 5 }, () => signup(ctx().app)),
    );
    const [firstSpecial, secondSpecial] = fixture.specials;
    const { review: written, body } = await review(author!, fixture.series, {
      spoilerThroughMediaId: firstSpecial,
    });
    await watch(finisher!, fixture.series);
    await watch(special!, firstSpecial!);
    await watch(laterSpecial!, secondSpecial!);
    await watch(wholeSeason!, fixture.specialsSeason!);
    expect(await view(finisher!, written.id, body)).toEqual(SHIELDED);
    expect(await view(special!, written.id, body)).toEqual(OPEN);
    expect(await view(laterSpecial!, written.id, body)).toEqual(SHIELDED);
    expect(await view(wholeSeason!, written.id, body)).toEqual(OPEN);
  });

  it('works for a review of a season or an episode itself', async () => {
    const fixture = await works.series([3]);
    const [author, other, viewer] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    const [e1, e2] = fixture.episodes[0]!;
    const seasonReview = await review(author!, fixture.seasons[0]!, { spoilerThroughMediaId: e2 });
    const episodeReview = await review(other!, e2!);
    await watch(viewer!, e2!);
    expect(await view(viewer!, seasonReview.review.id, seasonReview.body)).toEqual(OPEN);
    expect(await view(viewer!, episodeReview.review.id, episodeReview.body)).toEqual(OPEN);
    const early = await signup(ctx().app);
    await watch(early, e1!);
    expect(await view(early, seasonReview.review.id, seasonReview.body)).toEqual(SHIELDED);
    expect(await view(early, episodeReview.review.id, episodeReview.body)).toEqual(SHIELDED);
  });
});

describe('the spoiler scope', () => {
  const post = (user: SignedUpUser, body: Record<string, unknown>) =>
    as(user).post('/v1/reviews', { body: 'Scoped.', ...body });

  it('only accepts a season or episode of the reviewed series', async () => {
    const [user, other] = [await signup(ctx().app), await signup(ctx().app)];
    const fixture = await works.series([2, 2]);
    const elsewhere = await works.series([2]);
    const bad = async (body: Record<string, unknown>) => {
      const res = await post(user, body);
      expect(res.statusCode, res.body).toBe(400);
      expect(errorOf(res).code).toBe('invalid_spoiler_scope');
      expect(errorOf(res).details?.fields?.[0]?.path).toBe('body.spoilerThroughMediaId');
    };
    await bad({
      mediaId: fixture.series,
      containsSpoilers: true,
      spoilerThroughMediaId: elsewhere.episodes[0]![0],
    });
    await bad({
      mediaId: fixture.series,
      containsSpoilers: true,
      spoilerThroughMediaId: elsewhere.seasons[0],
    });
    await bad({ mediaId: fixture.series, containsSpoilers: true, spoilerThroughMediaId: MISSING });
    // A film has no parts; an episode of another season does not belong to a season review.
    await bad({
      mediaId: await works.film(),
      containsSpoilers: true,
      spoilerThroughMediaId: fixture.episodes[0]![0],
    });
    await bad({
      mediaId: fixture.seasons[0],
      containsSpoilers: true,
      spoilerThroughMediaId: fixture.episodes[1]![0],
    });
    // Scope without spoilers makes no sense.
    await bad({
      mediaId: fixture.series,
      containsSpoilers: false,
      spoilerThroughMediaId: fixture.seasons[0],
    });
    expect(
      (await post(user, { mediaId: fixture.series, spoilerThroughMediaId: fixture.seasons[0] }))
        .statusCode,
    ).toBe(400);

    const ok = await post(other, {
      mediaId: fixture.series,
      containsSpoilers: true,
      spoilerThroughMediaId: fixture.episodes[1]![1],
    });
    expect(ok.statusCode, ok.body).toBe(201);
  });

  it('treats the work itself as "all of it"', async () => {
    const user = await signup(ctx().app);
    const fixture = await works.series([2]);
    const res = await post(user, {
      mediaId: fixture.series,
      containsSpoilers: true,
      spoilerThroughMediaId: fixture.series,
    });
    expect(res.json<Review>()).toMatchObject({ containsSpoilers: true, spoilerThrough: null });
  });

  it('can be changed when editing, and clearing the flag clears the scope', async () => {
    const user = await signup(ctx().app);
    const fixture = await works.series([3]);
    const written = (
      await post(user, {
        mediaId: fixture.series,
        containsSpoilers: true,
        spoilerThroughMediaId: fixture.episodes[0]![0],
      })
    ).json<Review>();
    const url = `/v1/reviews/${written.id}`;
    const wider = await as(user).patch(url, { spoilerThroughMediaId: fixture.episodes[0]![2] });
    expect(wider.json<Review>().spoilerThrough?.id).toBe(fixture.episodes[0]![2]);
    expect(wider.json<Review>().editedAt).not.toBeNull();
    const whole = await as(user).patch(url, { spoilerThroughMediaId: null });
    expect(whole.json<Review>()).toMatchObject({ containsSpoilers: true, spoilerThrough: null });
    await as(user).patch(url, { spoilerThroughMediaId: fixture.seasons[0] });
    const cleared = await as(user).patch(url, { containsSpoilers: false });
    expect(cleared.json<Review>()).toMatchObject({ containsSpoilers: false, spoilerThrough: null });
    // A scope cannot be set while the review has no spoilers.
    const refused = await as(user).patch(url, { spoilerThroughMediaId: fixture.seasons[0] });
    expect(refused.statusCode).toBe(400);
    expect(errorOf(refused).code).toBe('invalid_spoiler_scope');
  });
});
