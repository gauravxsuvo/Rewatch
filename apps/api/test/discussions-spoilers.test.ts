import type { Discussion, Notification } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import type { SignedUpUser } from './support/auth';
import { discussionsFor } from './support/discussions';

const ctx = useTestApp();
const d = discussionsFor(ctx);
const { as, works } = d;

const errorOf = (res: { json: () => unknown }) =>
  (res.json() as { error: { code: string; details?: { fields?: Array<{ path: string }> } } }).error;

let marker = 0;
/** Text with a word nobody else uses, to prove it is (not) anywhere in a response. */
const secretText = () => `The twist is rosebud${++marker}x`;

const watch = (user: SignedUpUser, mediaId: string) =>
  as(user).put(`/v1/me/media/${mediaId}`, { status: 'completed' });

/** A spoiler discussion with a reply (and a reply to it), each holding a secret. */
async function spoilerThread(about: { mediaId: string }, extra: Record<string, unknown> = {}) {
  const [author, talker] = await d.users(2);
  const body = secretText();
  const thread = await d.start(author!, about, { containsSpoilers: true, body, ...extra });
  const replyText = secretText();
  const first = await d.reply(talker!, thread.id, replyText);
  const nestedText = secretText();
  await d.reply(author!, thread.id, nestedText, first.id);
  return { author: author!, talker: talker!, thread, body, replyText, nestedText, first };
}

/** What a viewer is shown of the discussion and of its replies, and whether any secret leaked. */
async function view(
  viewer: SignedUpUser | null,
  fixture: Awaited<ReturnType<typeof spoilerThread>>,
  query = '',
) {
  const page = await as(viewer).get(`/v1/discussions/${fixture.thread.id}${query}`);
  expect(page.statusCode, page.body).toBe(200);
  const replies = await as(viewer).get(`/v1/discussions/${fixture.thread.id}/comments${query}`);
  expect(replies.statusCode, replies.body).toBe(200);
  const nested = await as(viewer).get(`/v1/comments/${fixture.first.id}/replies${query}`);
  expect(nested.statusCode, nested.body).toBe(200);
  const json = page.json<Discussion>();
  const all = [page.body, replies.body, nested.body].join('\n');
  return {
    shielded: json.shielded,
    textShown: json.body === fixture.body,
    replies: replies.json<{ items: unknown[] }>().items.length,
    nested: nested.json<{ items: unknown[] }>().items.length,
    leaked: [fixture.body, fixture.replyText, fixture.nestedText].filter((text) =>
      all.includes(text),
    ),
  };
}

const SHIELDED = { shielded: true, textShown: false, replies: 0, nested: 0, leaked: [] };
const OPEN = (leaked: string[]) => ({
  shielded: false,
  textShown: true,
  replies: 1,
  nested: 1,
  leaked,
});

describe('the spoiler shield on a film discussion', () => {
  it('withholds the text and the replies from anyone who has not seen the film, and never sends them', async () => {
    const film = await works.film();
    const fixture = await spoilerThread({ mediaId: film });
    const [watcher, stranger] = await d.users(2);
    await watch(watcher!, film);
    const everything = [fixture.body, fixture.replyText, fixture.nestedText];

    expect(await view(null, fixture)).toEqual(SHIELDED);
    expect(await view(stranger!, fixture)).toEqual(SHIELDED);
    expect(await view(watcher!, fixture)).toEqual(OPEN(everything));
    // Its author and the people who replied write in it, so they read it.
    expect(await view(fixture.author, fixture)).toEqual(OPEN(everything));
    expect(fixture.thread.shielded).toBe(false); // the response to the author who started it
  });

  it('shows the title and the marker in every list, and none of the text', async () => {
    const film = await works.film();
    const fixture = await spoilerThread({ mediaId: film }, { title: 'That ending, though' });
    const [stranger] = await d.users(1);
    const list = await as(stranger!).get(`/v1/media/${film}/discussions`);
    expect(list.statusCode).toBe(200);
    expect(
      list.json<{ items: Array<{ title: string; containsSpoilers: boolean }> }>().items[0],
    ).toMatchObject({
      title: 'That ending, though',
      containsSpoilers: true,
    });
    for (const text of [fixture.body, fixture.replyText, fixture.nestedText]) {
      expect(list.body).not.toContain(text);
      expect((await as(stranger!).get('/v1/discussions')).body).not.toContain(text);
    }
  });

  it('lifts the shield for a viewer who asks, and only for that request', async () => {
    const film = await works.film();
    const fixture = await spoilerThread({ mediaId: film });
    const [stranger] = await d.users(1);
    expect(await view(stranger!, fixture, '?reveal=true')).toEqual(
      OPEN([fixture.body, fixture.replyText, fixture.nestedText]),
    );
    expect(await view(stranger!, fixture)).toEqual(SHIELDED);
  });

  it('follows the viewer’s own setting: always, never, or by progress', async () => {
    const film = await works.film();
    const fixture = await spoilerThread({ mediaId: film });
    const [always, never] = await d.users(2);
    await as(always!).patch('/v1/me/settings', { showSpoilers: 'always' });
    await as(never!).patch('/v1/me/settings', { showSpoilers: 'never' });
    await watch(never!, film);
    const everything = [fixture.body, fixture.replyText, fixture.nestedText];
    expect(await view(always!, fixture)).toEqual(OPEN(everything));
    // "Never" shields even a viewer who has seen it, until they ask.
    expect(await view(never!, fixture)).toEqual(SHIELDED);
    expect(await view(never!, fixture, '?reveal=true')).toEqual(OPEN(everything));
  });

  it('does not shield a discussion without spoilers', async () => {
    const film = await works.film();
    const [author, stranger] = await d.users(2);
    const body = secretText();
    const thread = await d.start(author!, { mediaId: film }, { body });
    await d.reply(author!, thread.id, 'Reply');
    const seen = await d.read(stranger!, thread.id);
    expect(seen).toMatchObject({ shielded: false, body });
    expect((await d.repliesOf(stranger!, thread.id)).items).toHaveLength(1);
  });

  it('can be changed: the flag on, off, and the shield follows', async () => {
    const film = await works.film();
    const [author, stranger] = await d.users(2);
    const body = secretText();
    const thread = await d.start(author!, { mediaId: film }, { body });
    expect((await d.read(stranger!, thread.id)).body).toBe(body);
    const on = await as(author!).patch(`/v1/discussions/${thread.id}`, { containsSpoilers: true });
    expect(on.json<Discussion>()).toMatchObject({
      containsSpoilers: true,
      body,
      editedAt: expect.any(String),
    });
    const hidden = await d.read(stranger!, thread.id);
    expect(hidden).toMatchObject({ shielded: true, body: null });
    await as(author!).patch(`/v1/discussions/${thread.id}`, { containsSpoilers: false });
    expect((await d.read(stranger!, thread.id)).body).toBe(body);
  });
});

describe('the spoiler shield on a series discussion', () => {
  it('shields by the episode or season the spoilers go through', async () => {
    const { series, seasons, episodes } = await works.series([3, 3]);
    const fixture = await spoilerThread(
      { mediaId: series },
      { spoilerThroughMediaId: episodes[0]![1]! },
    );
    const [early, later, none, finished] = await d.users(4);
    await watch(early!, episodes[0]![0]!); // before the spoiler
    await watch(later!, episodes[1]![0]!); // a later season: the spoiler is behind them
    await watch(finished!, series);
    const everything = [fixture.body, fixture.replyText, fixture.nestedText];

    expect((await view(none!, fixture)).shielded).toBe(true);
    expect((await view(early!, fixture)).shielded).toBe(true);
    expect(await view(later!, fixture)).toEqual(OPEN(everything));
    expect(await view(finished!, fixture)).toEqual(OPEN(everything));
    const seen = await d.read(none!, fixture.thread.id);
    expect(seen.spoilerThrough).toMatchObject({ id: episodes[0]![1]! });
    expect(seasons).toHaveLength(2);
  });

  it('covers the whole series when no scope is given', async () => {
    const { series, episodes } = await works.series([2, 2]);
    const fixture = await spoilerThread({ mediaId: series });
    const [partial, whole] = await d.users(2);
    await watch(partial!, episodes[0]![0]!);
    await watch(whole!, series);
    expect((await view(partial!, fixture)).shielded).toBe(true);
    expect((await view(whole!, fixture)).shielded).toBe(false);
  });

  it('shields an episode’s own discussion by that episode', async () => {
    const { episodes } = await works.series([3]);
    const fixture = await spoilerThread({ mediaId: episodes[0]![1]! });
    const [seen, notSeen] = await d.users(2);
    await watch(seen!, episodes[0]![1]!);
    expect((await view(seen!, fixture)).shielded).toBe(false);
    expect((await view(notSeen!, fixture)).shielded).toBe(true);
  });
});

describe('the spoiler scope', () => {
  const scopeError = async (
    res: { statusCode: number; json: () => unknown },
    path = 'body.spoilerThroughMediaId',
  ) => {
    expect(res.statusCode).toBe(400);
    const error = errorOf(res);
    expect(error.code).toBe('invalid_spoiler_scope');
    expect(error.details?.fields?.map((field) => field.path)).toContain(path);
  };

  it('needs the spoiler flag, a series or season, and a part of that series', async () => {
    const [author] = await d.users(1);
    const { series, seasons, episodes } = await works.series([2]);
    const other = await works.series([2]);
    const film = await works.film();

    const ok = await d.startRaw(author!, {
      mediaId: series,
      title: 'Fine',
      containsSpoilers: true,
      spoilerThroughMediaId: episodes[0]![0]!,
    });
    expect(ok.statusCode, ok.body).toBe(201);
    // A season is allowed too, and so is the series itself (meaning all of it).
    expect(
      (
        await d.startRaw(author!, {
          mediaId: series,
          title: 'Season',
          containsSpoilers: true,
          spoilerThroughMediaId: seasons[0]!,
        })
      ).statusCode,
    ).toBe(201);
    const whole = await d.startRaw(author!, {
      mediaId: series,
      title: 'All',
      containsSpoilers: true,
      spoilerThroughMediaId: series,
    });
    expect(whole.json<Discussion>().spoilerThrough).toBeNull();

    await scopeError(
      await d.startRaw(author!, {
        mediaId: series,
        title: 'No flag',
        spoilerThroughMediaId: seasons[0]!,
      }),
    );
    await scopeError(
      await d.startRaw(author!, {
        mediaId: film,
        title: 'A film',
        containsSpoilers: true,
        spoilerThroughMediaId: episodes[0]![0]!,
      }),
    );
    await scopeError(
      await d.startRaw(author!, {
        mediaId: series,
        title: 'Someone else’s',
        containsSpoilers: true,
        spoilerThroughMediaId: other.episodes[0]![0]!,
      }),
    );
  });

  it('is dropped with the flag when editing, and checked when it changes', async () => {
    const [author] = await d.users(1);
    const { series, episodes } = await works.series([2]);
    const thread = await d.start(
      author!,
      { mediaId: series },
      { containsSpoilers: true, spoilerThroughMediaId: episodes[0]![0]! },
    );
    expect(thread.spoilerThrough?.id).toBe(episodes[0]![0]!);
    const moved = await as(author!).patch(`/v1/discussions/${thread.id}`, {
      spoilerThroughMediaId: episodes[0]![1]!,
    });
    expect(moved.json<Discussion>().spoilerThrough?.id).toBe(episodes[0]![1]!);
    const off = await as(author!).patch(`/v1/discussions/${thread.id}`, {
      containsSpoilers: false,
    });
    expect(off.json<Discussion>()).toMatchObject({ containsSpoilers: false, spoilerThrough: null });
    await scopeError(
      await as(author!).patch(`/v1/discussions/${thread.id}`, {
        spoilerThroughMediaId: episodes[0]![0]!,
      }),
    );
  });

  it('does not exist for a discussion about a person', async () => {
    const [author] = await d.users(1);
    const person = await works.person();
    const flagged = await d.startRaw(author!, {
      personId: person,
      title: 'Careful',
      containsSpoilers: true,
    });
    expect(flagged.statusCode).toBe(400);
    expect(errorOf(flagged).code).toBe('spoilers_need_a_work');
    const scoped = await d.startRaw(author!, {
      personId: person,
      title: 'Careful',
      spoilerThroughMediaId: await works.film(),
    });
    expect(scoped.statusCode).toBe(400);
    const thread = await d.start(author!, { personId: person });
    const edit = await as(author!).patch(`/v1/discussions/${thread.id}`, {
      containsSpoilers: true,
    });
    expect(edit.statusCode).toBe(400);
    expect(errorOf(edit).code).toBe('spoilers_need_a_work');
  });
});

describe('notifications under a spoiler discussion', () => {
  it('say who replied but never what they said', async () => {
    const film = await works.film();
    const fixture = await spoilerThread({ mediaId: film });
    const told = (await d.items(fixture.author)) as Notification[];
    const card = told.find((item) => item.type === 'comment') as Extract<
      Notification,
      { type: 'comment' }
    >;
    expect(card.comment.on.kind).toBe('discussion');
    expect(card.comment.excerpt).toBeNull();
    expect(JSON.stringify(told)).not.toContain(fixture.replyText);
  });
});
