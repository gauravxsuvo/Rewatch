import type { Recommendations } from '@rewatch/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { signup, type SignedUpUser } from './support/auth';
import { tasteHelpers } from './support/taste';

const ctx = useTestApp();
const t = tasteHelpers(ctx);
const { as, sql, works } = t;

beforeEach(async () => {
  await sql(`UPDATE media SET is_adult = true`);
});

/** A small deterministic generator, so a failing sequence can be replayed from its seed. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!,
  };
}

const GENRES = ['science-fiction', 'drama', 'comedy', 'thriller', 'romance', 'western'];

/** Everything a pick must never be, asked of the database. */
async function ownedOrHidden(viewer: SignedUpUser, ids: string[]): Promise<string[]> {
  const rows = await sql<{ id: string }>(
    `SELECT m.id FROM media m WHERE m.id = ANY($2::uuid[]) AND (
       EXISTS (SELECT 1 FROM user_media um WHERE um.user_id = $1 AND um.media_id = m.id
         AND (um.status IS NOT NULL OR um.rating IS NOT NULL OR um.liked))
       OR EXISTS (SELECT 1 FROM diary_entries d WHERE d.user_id = $1 AND d.media_id = m.id)
       OR EXISTS (SELECT 1 FROM backlog_items b WHERE b.user_id = $1 AND b.media_id = m.id)
       OR EXISTS (SELECT 1 FROM recommendation_feedback f WHERE f.user_id = $1 AND f.media_id = m.id)
       OR m.is_adult OR m.merged_into_id IS NOT NULL OR m.parent_id IS NOT NULL
       OR m.kind NOT IN ('film', 'series', 'album'))`,
    [viewer.id, ids],
  );
  return rows.map((row) => row.id);
}

/** Is this person someone whose ratings the viewer follows and may see, and has not muted? */
async function mayBeNamed(viewer: SignedUpUser, username: string): Promise<boolean> {
  const rows = await sql<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM users u
       JOIN follows f ON f.followee_id = u.id AND f.follower_id = $1 AND f.status = 'accepted'
       LEFT JOIN user_settings s ON s.user_id = u.id
       WHERE u.username = $2 AND coalesce(s.ratings_visibility, 'public') <> 'private'
         AND NOT EXISTS (SELECT 1 FROM mutes m WHERE m.muter_id = $1 AND m.muted_id = u.id)) AS ok`,
    [viewer.id, username],
  );
  return rows[0]!.ok;
}

describe('picks stay right through any sequence of actions', () => {
  for (const seed of [11, 23, 37, 59]) {
    it(`seed ${seed}: never a work that is theirs or hidden, never a person who may not be named, the same twice`, async () => {
      const rng = random(seed);
      const viewer = await signup(ctx().app);
      const friends = await Promise.all([1, 2, 3].map(() => signup(ctx().app)));
      const neighbours = await Promise.all([1, 2, 3].map(() => signup(ctx().app)));
      const directors = await Promise.all(
        [1, 2, 3].map((n) => works.person(`Director ${seed}-${n}`)),
      );

      const films: string[] = [];
      for (let n = 0; n < 22; n += 1) {
        films.push(
          await t.film({
            genres: [rng.pick(GENRES), rng.pick(GENRES)].filter(
              (g, i, all) => all.indexOf(g) === i,
            ),
            director: rng.pick(directors),
            year: 1990 + rng.int(30),
          }),
        );
      }
      const show = await works.series([2], { releaseYear: 2012 });
      await works.tag(show.series, 'drama', 'thriller');
      const { album } = await works.album(2);
      await works.tag(album, 'jazz');
      const catalog = [...films, show.series, album];

      for (const friend of friends) {
        expect(
          (await as(viewer).post(`/v1/users/${friend.username}/follow`)).statusCode,
        ).toBeLessThan(300);
      }
      // Enough of a start that the viewer has a profile and the neighbours something in common.
      for (const id of films.slice(0, 6)) {
        await t.rate(viewer, id, 70 + rng.int(4) * 10);
        for (const neighbour of neighbours) await t.rate(neighbour, id, 70 + rng.int(4) * 10);
      }
      await t.settle();

      const closed = new Set<string>();
      let reads = 0;
      const check = async (label: string) => {
        const kind = rng.pick([undefined, 'film', 'series', 'anime', 'album'] as const);
        const query = `?limit=48${kind ? `&kind=${kind}` : ''}`;
        const res = await as(viewer).get(`/v1/me/recommendations${query}`);
        expect(res.statusCode, `${label}: ${res.body}`).toBe(200);
        const result = res.json<Recommendations>();
        reads += 1;

        const all = result.items.map((item) => item.media.id);
        expect(new Set(all).size, `${label}: a work twice`).toBe(all.length);
        expect(
          await ownedOrHidden(viewer, all),
          `${label}: a work that is theirs or hidden`,
        ).toEqual([]);
        if (kind)
          expect(
            result.items.every((item) => item.category === kind),
            `${label}: kind`,
          ).toBe(true);

        // Personal picks come first, the filler after.
        const popular = result.items.map((item) => item.sources.includes('popular'));
        const firstFiller = popular.indexOf(true);
        if (firstFiller >= 0)
          expect(popular.slice(firstFiller).every(Boolean), `${label}: order`).toBe(true);
        expect(result.personal, label).toBe(popular.filter((p) => !p).length);

        for (const item of result.items) {
          expect(
            item.reasons.length,
            `${label}: reasons of ${item.media.title}`,
          ).toBeGreaterThanOrEqual(1);
          expect(item.reasons.length).toBeLessThanOrEqual(3);
          expect(item.sources.length).toBeGreaterThanOrEqual(1);
          for (const reason of item.reasons) {
            if (reason.type === 'following') {
              expect(reason.count, label).toBeGreaterThan(0);
              for (const person of reason.sample) {
                expect(
                  await mayBeNamed(viewer, person.username),
                  `${label}: named ${person.username}`,
                ).toBe(true);
                expect(
                  closed.has(person.username),
                  `${label}: ${person.username} closed their ratings`,
                ).toBe(false);
              }
            }
            if (reason.type === 'neighbours') expect(reason.count, label).toBeGreaterThan(0);
            if (reason.type === 'popular') expect(item.sources, label).toContain('popular');
          }
        }

        // Reading again, with nothing changed, gives the same answer.
        const again = (
          await as(viewer).get(`/v1/me/recommendations${query}`)
        ).json<Recommendations>();
        expect(
          again.items.map((item) => item.media.id),
          `${label}: not repeatable`,
        ).toEqual(all);
      };

      await check('start');
      for (let step = 1; step <= 24; step += 1) {
        const actor = rng.pick([viewer, viewer, viewer, ...friends, ...neighbours]);
        const id = rng.pick(catalog);
        let what: string;
        switch (rng.int(11)) {
          case 0:
          case 1:
            what = `${actor.username} rates`;
            await t.rate(actor, id, 10 * (1 + rng.int(10)));
            break;
          case 2:
            what = `${actor.username} watches`;
            await t.watch(actor, id);
            break;
          case 3:
            what = `${actor.username} likes`;
            await t.like(actor, id);
            break;
          case 4:
            what = `${actor.username} clears`;
            await t.track(actor, id, { status: null, rating: null, liked: false });
            break;
          case 5:
            what = 'viewer queues';
            await as(viewer).post('/v1/me/backlog', { mediaId: id });
            break;
          case 6:
            what = 'viewer hides';
            expect(
              (
                await as(viewer).put(`/v1/me/recommendations/${id}/feedback`, {
                  feedback: rng.pick(['dismissed', 'not_interested', 'already_seen']),
                })
              ).statusCode,
            ).toBe(200);
            break;
          case 7:
            what = 'viewer brings back';
            await as(viewer).del(`/v1/me/recommendations/${id}/feedback`);
            await as(viewer).del(`/v1/me/backlog/${id}`);
            break;
          case 8: {
            const friend = rng.pick(friends);
            what = `${friend.username} toggles ratings`;
            const hide = !closed.has(friend.username);
            await t.hide(friend, { ratingsVisibility: hide ? 'private' : 'public' });
            if (hide) closed.add(friend.username);
            else closed.delete(friend.username);
            break;
          }
          case 9:
            what = 'picks forgotten';
            await sql(`UPDATE user_taste SET recs_computed_at = NULL WHERE user_id = $1`, [
              viewer.id,
            ]);
            break;
          default: {
            const friend = rng.pick(friends);
            what = `viewer toggles follow of ${friend.username}`;
            const res = await as(viewer).del(`/v1/users/${friend.username}/follow`);
            if (res.statusCode >= 300) await as(viewer).post(`/v1/users/${friend.username}/follow`);
          }
        }
        if (step % 3 === 0) await t.settle();
        await check(`seed ${seed} step ${step} (${what})`);
      }
      expect(reads).toBe(25);
    });
  }
});
