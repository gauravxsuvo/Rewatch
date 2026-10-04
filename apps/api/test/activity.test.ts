import type { Activity } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { activityFor } from './support/activity';
import { signup, type SignedUpUser } from './support/auth';
import { sqlFor } from './support/client';
import { worksFor } from './support/works';

const ctx = useTestApp();
const sql = sqlFor(ctx);
const works = worksFor(ctx);
const act = activityFor(ctx);
const { as } = act;

/** An author with a follower who watches the feed. */
async function pair() {
  const [author, reader] = await Promise.all([signup(ctx().app), signup(ctx().app)]);
  await act.follow(reader, author);
  return { author, reader };
}

const only = <V extends Activity['verb']>(items: Activity[], verb: V) =>
  items.filter((item): item is Extract<Activity, { verb: V }> => item.verb === verb);

const pause = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('logs', () => {
  it('are announced with the work, the date, the rating and the note', async () => {
    const { author, reader } = await pair();
    const film = await works.film();
    const logged = await act.log(author, {
      mediaId: film,
      consumedOn: new Date().toISOString().slice(0, 10),
      rating: 80,
      note: 'Better the second time',
    });
    expect(logged.statusCode).toBe(201);

    const { items } = await act.feed(reader);
    expect(items).toHaveLength(1);
    const [card] = only(items, 'logged');
    expect(card).toMatchObject({
      verb: 'logged',
      actor: { id: author.id, username: author.username },
      likeCount: 0,
      likedByMe: false,
      entry: { media: { id: film }, rating: 80, note: 'Better the second time' },
    });
  });

  it('are not announced twice as a rating when they carry one', async () => {
    const { author, reader } = await pair();
    await act.log(author, { mediaId: await works.film(), rating: 60 });
    expect(act.verbs((await act.feed(reader)).items)).toEqual(['logged']);
  });

  it('are not announced when they fill in a history (watched long ago)', async () => {
    const { author, reader } = await pair();
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const recent = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    await act.log(author, { mediaId: await works.film(), consumedOn: old });
    expect((await act.feed(reader)).items).toHaveLength(0);
    await act.log(author, { mediaId: await works.film(), consumedOn: recent });
    expect((await act.feed(reader)).items).toHaveLength(1);
  });

  it('leave the feed when the entry is deleted', async () => {
    const { author, reader } = await pair();
    const created = await act.log(author, { mediaId: await works.film() });
    const entryId = created.json<{ entry: { id: string } }>().entry.id;
    expect((await act.feed(reader)).items).toHaveLength(1);
    expect((await as(author).del(`/v1/me/diary/${entryId}`)).statusCode).toBe(204);
    expect((await act.feed(reader)).items).toHaveLength(0);
    const rows = await sql(`SELECT 1 FROM activities WHERE actor_id = $1`, [author.id]);
    expect(rows).toHaveLength(0);
  });

  it('hide the rating from people who may not see ratings, but still show the log', async () => {
    const { author, reader } = await pair();
    await as(author).patch('/v1/me/settings', { ratingsVisibility: 'private' });
    await act.log(author, { mediaId: await works.film(), rating: 90 });
    const [card] = only((await act.feed(reader)).items, 'logged');
    expect(card!.entry.rating).toBeNull();
    const own = only((await act.profileItems(author, author))!, 'logged');
    expect(own[0]!.entry.rating).toBe(90);
  });
});

describe('ratings', () => {
  it('are announced once per work and move up when changed', async () => {
    const { author, reader } = await pair();
    const film = await works.film();
    const other = await works.film();
    await act.rate(author, film, 60);
    await pause();
    await act.rate(author, other, 40);
    const first = (await act.feed(reader)).items;
    expect(first.map((item) => item.verb)).toEqual(['rated', 'rated']);
    const original = only(first, 'rated').find((item) => item.media.id === film)!;
    expect(first[0]).toMatchObject({ media: { id: other }, rating: 40 });
    expect(original.rating).toBe(60);

    await pause();
    await act.rate(author, film, 100);
    const second = only((await act.feed(reader)).items, 'rated');
    expect(second).toHaveLength(2);
    expect(second[0]).toMatchObject({ id: original.id, media: { id: film }, rating: 100 });
    expect(Date.parse(second[0]!.at)).toBeGreaterThan(Date.parse(original.at));
  });

  it('are not announced again when only the status changes', async () => {
    const { author, reader } = await pair();
    const film = await works.film();
    await act.rate(author, film, 60);
    const before = (await act.feed(reader)).items[0]!;
    await pause();
    expect((await as(author).put(`/v1/me/media/${film}`, { status: 'completed' })).statusCode).toBe(
      200,
    );
    const after = (await act.feed(reader)).items;
    expect(after).toHaveLength(1);
    expect(after[0]!.at).toBe(before.at);
  });

  it('go when the rating is taken back', async () => {
    const { author, reader } = await pair();
    const film = await works.film();
    await act.rate(author, film, 60);
    expect((await act.feed(reader)).items).toHaveLength(1);
    await act.rate(author, film, null);
    expect((await act.feed(reader)).items).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM activities WHERE actor_id = $1`, [author.id])).toHaveLength(0);

    await act.rate(author, film, 80);
    expect((await as(author).del(`/v1/me/media/${film}`)).statusCode).toBe(200);
    expect((await act.feed(reader)).items).toHaveLength(0);
  });

  it('show the rating the person has now, even if it was given through a log', async () => {
    const { author, reader } = await pair();
    const film = await works.film();
    await act.rate(author, film, 40);
    await act.log(author, { mediaId: film, rating: 100 });
    const rated = only((await act.feed(reader)).items, 'rated');
    expect(rated[0]!.rating).toBe(100);
  });
});

describe('reviews', () => {
  it('are announced with the review, and leave when it is deleted', async () => {
    const { author, reader } = await pair();
    const film = await works.film();
    const review = await act.review(author, { mediaId: film, body: 'Quietly devastating.' });
    const [card] = only((await act.feed(reader)).items, 'reviewed');
    expect(card!.review).toMatchObject({
      id: review.id,
      body: 'Quietly devastating.',
      media: { id: film },
    });
    expect((await as(author).del(`/v1/reviews/${review.id}`)).statusCode).toBe(204);
    expect((await act.feed(reader)).items).toHaveLength(0);
  });

  it('keep their spoiler shield', async () => {
    const { author, reader } = await pair();
    await act.review(author, {
      mediaId: await works.film(),
      body: 'The twist is in the last scene.',
      containsSpoilers: true,
    });
    const [card] = only((await act.feed(reader)).items, 'reviewed');
    expect(card!.review).toMatchObject({ shielded: true, body: null, containsSpoilers: true });
  });
});

describe('lists', () => {
  it('are announced when public, not when private or unlisted', async () => {
    const { author, reader } = await pair();
    await act.makeList(author, { title: 'Shown', visibility: 'public' });
    await act.makeList(author, { title: 'Hidden', visibility: 'private' });
    await act.makeList(author, { title: 'Link only', visibility: 'unlisted' });
    const items = only((await act.feed(reader)).items, 'created_list');
    expect(items.map((item) => item.list.title)).toEqual(['Shown']);
  });

  it('are announced when a private list becomes public, once', async () => {
    const { author, reader } = await pair();
    const list = await act.makeList(author, { title: 'Draft', visibility: 'private' });
    expect((await act.feed(reader)).items).toHaveLength(0);
    await as(author).patch(`/v1/lists/${list.id}`, { visibility: 'public' });
    expect(only((await act.feed(reader)).items, 'created_list')).toHaveLength(1);
    await as(author).patch(`/v1/lists/${list.id}`, { visibility: 'private' });
    expect((await act.feed(reader)).items).toHaveLength(0);
    await as(author).patch(`/v1/lists/${list.id}`, { visibility: 'public' });
    expect(only((await act.feed(reader)).items, 'created_list')).toHaveLength(1);
  });

  it('leave the feed when deleted', async () => {
    const { author, reader } = await pair();
    const list = await act.makeList(author);
    await act.addToList(author, list.id, { mediaId: await works.film() });
    expect((await act.feed(reader)).items).toHaveLength(2);
    expect((await as(author).del(`/v1/lists/${list.id}`)).statusCode).toBe(204);
    expect((await act.feed(reader)).items).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM activities WHERE actor_id = $1`, [author.id])).toHaveLength(0);
  });

  it('fold a burst of additions into one activity that counts them', async () => {
    const { author, reader } = await pair();
    const list = await act.makeList(author, { title: 'Records' });
    const albums = await Promise.all(Array.from({ length: 12 }, () => works.album(1)));
    for (const { album } of albums) {
      expect((await act.addToList(author, list.id, { mediaId: album })).statusCode).toBe(201);
    }
    const items = (await act.feed(reader)).items;
    expect(act.verbs(items).sort()).toEqual(['added_to_list', 'created_list']);
    const [card] = only(items, 'added_to_list');
    expect(card!.count).toBe(12);
    expect(card!.items).toHaveLength(4);
    expect(card!.items.map((item) => item.media?.id)).toEqual(
      albums
        .slice(-4)
        .reverse()
        .map(({ album }) => album),
    );
    expect(card!.list.id).toBe(list.id);
    const rows = await sql(
      `SELECT 1 FROM activities WHERE verb = 'added_to_list' AND actor_id = $1`,
      [author.id],
    );
    expect(rows).toHaveLength(1);
  });

  it('start a new activity after the window has passed', async () => {
    const { author, reader } = await pair();
    const list = await act.makeList(author, { title: 'Slowly' });
    for (let n = 0; n < 3; n += 1) {
      await act.addToList(author, list.id, { mediaId: await works.film() });
    }
    // Make everything so far seven hours old.
    await sql(
      `UPDATE activities SET dedupe_key = dedupe_key || ':old',
         created_at = created_at - interval '7 hours', bumped_at = bumped_at - interval '7 hours'
       WHERE actor_id = $1`,
      [author.id],
    );
    await sql(
      `UPDATE list_items SET created_at = created_at - interval '7 hours' WHERE list_id = $1`,
      [list.id],
    );
    await act.addToList(author, list.id, { mediaId: await works.film() });

    const cards = only((await act.feed(reader)).items, 'added_to_list');
    expect(cards.map((card) => card.count)).toEqual([1, 3]);
  });

  it('do not announce additions to a private list, nor count removed items', async () => {
    const { author, reader } = await pair();
    const hidden = await act.makeList(author, { visibility: 'private' });
    await act.addToList(author, hidden.id, { mediaId: await works.film() });
    expect((await act.feed(reader)).items).toHaveLength(0);

    const list = await act.makeList(author, { title: 'Trimmed' });
    const added = await Promise.all(
      [1, 2, 3].map(async () => {
        const res = await act.addToList(author, list.id, { mediaId: await works.film() });
        return res.json<{ item: { id: string } }>().item.id;
      }),
    );
    await as(author).del(`/v1/lists/${list.id}/items/${added[0]}`);
    const [card] = only((await act.feed(reader)).items, 'added_to_list');
    expect(card!.count).toBe(2);
    await as(author).del(`/v1/lists/${list.id}/items/${added[1]}`);
    await as(author).del(`/v1/lists/${list.id}/items/${added[2]}`);
    expect(only((await act.feed(reader)).items, 'added_to_list')).toHaveLength(0);
  });

  it('list people as well as works in additions', async () => {
    const { author, reader } = await pair();
    const list = await act.makeList(author, { title: 'Faces' });
    const person = await works.person('Greta Gerwig');
    await act.addToList(author, list.id, { personId: person });
    const [card] = only((await act.feed(reader)).items, 'added_to_list');
    expect(card!.items[0]).toMatchObject({ media: null, person: { id: person } });
  });
});

describe('favourites', () => {
  it('announce a shelf when something new goes on it, as the shelf is now', async () => {
    const { author, reader } = await pair();
    const [a, b] = [await works.film(), await works.film()];
    await as(author).put('/v1/me/favourites/film', { items: [{ mediaId: a }] });
    const [card] = only((await act.feed(reader)).items, 'favourited');
    expect(card).toMatchObject({ category: 'film' });
    expect(card!.items.map((item) => item.media?.id)).toEqual([a]);

    await pause();
    await as(author).put('/v1/me/favourites/film', { items: [{ mediaId: a }, { mediaId: b }] });
    const [again] = only((await act.feed(reader)).items, 'favourited');
    expect(only((await act.feed(reader)).items, 'favourited')).toHaveLength(1);
    expect(again!.items.map((item) => item.media?.id)).toEqual([a, b]);
    expect(Date.parse(again!.at)).toBeGreaterThan(Date.parse(card!.at));
  });

  it('do not move up when only reordered or trimmed, and go when the shelf is empty', async () => {
    const { author, reader } = await pair();
    const [a, b] = [await works.film(), await works.film()];
    await as(author).put('/v1/me/favourites/film', { items: [{ mediaId: a }, { mediaId: b }] });
    const before = only((await act.feed(reader)).items, 'favourited')[0]!;
    await pause();
    await as(author).put('/v1/me/favourites/film', { items: [{ mediaId: b }, { mediaId: a }] });
    await as(author).put('/v1/me/favourites/film', { items: [{ mediaId: b }] });
    const after = only((await act.feed(reader)).items, 'favourited')[0]!;
    expect(after.at).toBe(before.at);
    expect(after.items.map((item) => item.media?.id)).toEqual([b]);
    await as(author).put('/v1/me/favourites/film', { items: [] });
    expect((await act.feed(reader)).items).toHaveLength(0);
  });

  it('can show artists', async () => {
    const { author, reader } = await pair();
    const artist = await works.person('Joni Mitchell');
    await as(author).put('/v1/me/favourites/artist', { items: [{ personId: artist }] });
    const [card] = only((await act.feed(reader)).items, 'favourited');
    expect(card).toMatchObject({ category: 'artist' });
    expect(card!.items[0]!.person?.id).toBe(artist);
  });
});

describe('follows', () => {
  it('are announced once accepted, and leave when undone', async () => {
    const [actor, watcher, target] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    await act.follow(watcher!, actor!);
    await act.follow(actor!, target!);
    const [card] = only((await act.feed(watcher!)).items, 'followed');
    expect(card).toMatchObject({
      actor: { id: actor!.id },
      target: { id: target!.id, username: target!.username },
    });
    await as(actor!).del(`/v1/users/${target!.username}/follow`);
    expect((await act.feed(watcher!)).items).toHaveLength(0);
  });

  it('wait for approval when the account asks for it', async () => {
    const [actor, target] = await Promise.all([signup(ctx().app), signup(ctx().app)]);
    await as(target).patch('/v1/me/settings', { requireFollowApproval: true });
    const result = await as(actor).post(`/v1/users/${target.username}/follow`);
    expect(result.json<{ status: string }>().status).toBe('pending');
    const announced = () =>
      sql(`SELECT 1 FROM activities WHERE verb = 'followed' AND actor_id = $1`, [actor.id]);
    expect(await announced()).toHaveLength(0);
    expect((await as(target).post(`/v1/me/follow-requests/${actor.id}`)).statusCode).toBe(204);
    expect(await announced()).toHaveLength(1);
  });

  it('are announced for every request accepted when an account stops asking for approval', async () => {
    const [target, ...askers] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    await as(target!).patch('/v1/me/settings', { requireFollowApproval: true });
    for (const asker of askers) await as(asker).post(`/v1/users/${target!.username}/follow`);
    await as(target!).patch('/v1/me/settings', { requireFollowApproval: false });
    const rows = await sql(
      `SELECT actor_id FROM activities WHERE verb = 'followed' AND entity_id = $1`,
      [target!.id],
    );
    expect(rows.map((row) => row.actor_id).sort()).toEqual(askers.map((asker) => asker.id).sort());
  });

  it('are hidden when the person followed is someone the viewer cannot see', async () => {
    const [actor, watcher, target] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    await act.follow(watcher!, actor!);
    await as(target!).patch('/v1/me/settings', { profileVisibility: 'followers' });
    await act.follow(actor!, target!);
    expect(only((await act.feed(watcher!)).items, 'followed')).toHaveLength(0);
    await act.follow(watcher!, target!);
    expect(only((await act.feed(watcher!)).items, 'followed')).toHaveLength(1);
    await as(target!).post(`/v1/users/${watcher!.username}/block`);
    expect(only((await act.feed(watcher!)).items, 'followed')).toHaveLength(0);
  });
});

describe('filters', () => {
  it('narrow the feed by type and by kind of work', async () => {
    const { author, reader } = await pair();
    const film = await works.film();
    const { album } = await works.album(1);
    await act.log(author, { mediaId: film });
    await act.log(author, { mediaId: album });
    await act.rate(author, film, 80);
    await act.makeList(author);
    const target = await signup(ctx().app);
    await act.follow(author, target);

    const all = (await act.feed(reader)).items;
    expect(act.verbs(all).sort()).toEqual(
      ['created_list', 'followed', 'logged', 'logged', 'rated'].sort(),
    );
    expect(act.verbs((await act.feed(reader, '?type=logs')).items)).toEqual(['logged', 'logged']);
    expect(act.verbs((await act.feed(reader, '?type=ratings')).items)).toEqual(['rated']);
    expect(act.verbs((await act.feed(reader, '?type=lists')).items)).toEqual(['created_list']);
    expect(act.verbs((await act.feed(reader, '?type=follows')).items)).toEqual(['followed']);

    const albums = (await act.feed(reader, '?kind=album')).items;
    expect(only(albums, 'logged').map((item) => item.entry.media.id)).toEqual([album]);
    expect(albums).toHaveLength(1);
    const films = (await act.feed(reader, '?kind=film&type=logs')).items;
    expect(only(films, 'logged').map((item) => item.entry.media.id)).toEqual([film]);
  });

  it('reject values that are not types or kinds', async () => {
    const { reader } = await pair();
    expect((await as(reader).get('/v1/feed?type=everything')).statusCode).toBe(400);
    expect((await as(reader).get('/v1/feed?kind=podcast')).statusCode).toBe(400);
    expect((await as(reader).get('/v1/feed?cursor=nonsense')).statusCode).toBe(400);
    expect((await as(reader).get('/v1/feed?limit=0')).statusCode).toBe(400);
  });
});

describe('what the feed is made of', () => {
  it('is the people you follow, not you and not strangers', async () => {
    const [me, followed, stranger] = await Promise.all(
      Array.from({ length: 3 }, () => signup(ctx().app)),
    );
    await act.follow(me!, followed!);
    await act.rate(me!, await works.film(), 80);
    await act.rate(followed!, await works.film(), 60);
    await act.rate(stranger!, await works.film(), 40);
    const items = (await act.feed(me!)).items;
    expect(items.map((item) => item.actor.id)).toEqual([followed!.id]);
  });

  it('needs an account', async () => {
    expect((await as(null).get('/v1/feed')).statusCode).toBe(401);
  });

  it('is empty for someone who follows nobody', async () => {
    const lonely = await signup(ctx().app);
    expect(await act.feed(lonely)).toEqual({ items: [], nextCursor: null });
  });

  it('does not include a followed person whose follow is still pending', async () => {
    const [me, target] = await Promise.all([signup(ctx().app), signup(ctx().app)]);
    await as(target).patch('/v1/me/settings', { requireFollowApproval: true });
    await as(me).post(`/v1/users/${target.username}/follow`);
    await act.rate(target, await works.film(), 80);
    expect((await act.feed(me)).items).toHaveLength(0);
  });

  it('puts the newest first', async () => {
    const { author, reader } = await pair();
    const films = [await works.film(), await works.film(), await works.film()];
    for (const film of films) {
      await act.rate(author, film, 60);
      await pause();
    }
    const items = only((await act.feed(reader)).items, 'rated');
    expect(items.map((item) => item.media.id)).toEqual([...films].reverse());
  });
});

describe('a person’s own activity page', () => {
  it('lists what they did, newest first, with filters', async () => {
    const { author, reader } = await pair();
    await act.rate(author, await works.film(), 60);
    await pause();
    await act.makeList(author);
    const items = (await act.profileItems(reader, author))!;
    expect(act.verbs(items)).toEqual(['created_list', 'rated']);
    expect(act.verbs((await act.profileItems(reader, author, '?type=ratings'))!)).toEqual([
      'rated',
    ]);
    // Anyone, even without an account, may read a public profile's activity.
    expect((await act.profileItems(null, author))!).toHaveLength(2);
  });

  it('is there for the person themselves, including what no one else may see', async () => {
    const author = await signup(ctx().app);
    await as(author).patch('/v1/me/settings', { activityVisibility: 'private' });
    await act.rate(author, await works.film(), 60);
    expect((await act.profileItems(author, author))!).toHaveLength(1);
  });

  it('is a 404 for people who do not exist', async () => {
    const reader = await signup(ctx().app);
    expect((await as(reader).get('/v1/users/nobody_here/activity')).statusCode).toBe(404);
  });

  it('still shows someone you muted (muting only hides them from your feed)', async () => {
    const { author, reader } = await pair();
    await act.rate(author, await works.film(), 60);
    await as(reader).post(`/v1/users/${author.username}/mute`);
    expect((await act.feed(reader)).items).toHaveLength(0);
    expect((await act.profileItems(reader, author))!).toHaveLength(1);
    await as(reader).del(`/v1/users/${author.username}/mute`);
    expect((await act.feed(reader)).items).toHaveLength(1);
  });

  it('does not exist for someone who blocked you, or whom you blocked', async () => {
    const { author, reader } = await pair();
    await act.rate(author, await works.film(), 60);
    await as(author).post(`/v1/users/${reader.username}/block`);
    expect((await act.profileActivity(reader, author)).statusCode).toBe(404);
    expect((await act.feed(reader)).items).toHaveLength(0);
    await as(author).del(`/v1/users/${reader.username}/block`);
    await act.follow(reader, author);
    await as(reader).post(`/v1/users/${author.username}/block`);
    expect((await act.profileActivity(reader, author)).statusCode).toBe(404);
  });
});

/** Not every client reads everything: a work that was merged away or is adult-flagged drops out. */
describe('works that are no longer shown', () => {
  it('drop out of the feed', async () => {
    const { author, reader } = await pair();
    const hidden = await works.film();
    const shown = await works.film();
    await act.rate(author, hidden, 80);
    await act.rate(author, shown, 60);
    await sql(`UPDATE media SET is_adult = true WHERE id = $1`, [hidden]);
    expect(only((await act.feed(reader)).items, 'rated').map((item) => item.media.id)).toEqual([
      shown,
    ]);
  });
});

export type { SignedUpUser };
