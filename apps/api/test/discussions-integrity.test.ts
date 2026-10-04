import type { Discussion } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import type { SignedUpUser } from './support/auth';
import { discussionsFor } from './support/discussions';

const ctx = useTestApp();
const d = discussionsFor(ctx);
const { as, sql, works } = d;

/** A small, seedable random source, so a failing sequence can be replayed. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ReplyModel {
  id: string;
  author: string;
  parent: string | null;
  deleted: boolean;
  hidden: boolean;
}
interface ThreadModel {
  id: string;
  author: string;
  film: string;
  deleted: boolean;
  hidden: boolean;
  locked: boolean;
  lockedByStaff: boolean;
  pinned: boolean;
  votes: Set<string>;
  replies: ReplyModel[];
}

/** What the counters must say, from the model alone. */
const visibleReplies = (thread: ThreadModel) =>
  thread.replies.filter((reply) => !reply.deleted && !reply.hidden).length;

describe('counters and rules hold through random sequences of actions', () => {
  for (const seed of [11, 23, 37, 51]) {
    it(`seed ${seed}: 40 steps, the stored counters equal the model and a recount after each`, async () => {
      const next = random(seed);
      const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)]!;
      const people = await d.users(5);
      const mod = await d.staff();
      const films = [await works.film(), await works.film()];
      const threads: ThreadModel[] = [];
      const byId = new Map(people.map((person) => [person.id, person]));
      const userOf = (id: string): SignedUpUser => byId.get(id)!;
      const log: string[] = [];

      const live = () => threads.filter((thread) => !thread.deleted);
      const shown = () => live().filter((thread) => !thread.hidden);

      async function step(n: number) {
        const action = pick([
          'start',
          'start',
          'reply',
          'reply',
          'reply',
          'nested',
          'vote',
          'vote',
          'unvote',
          'deleteReply',
          'hideReply',
          'restoreReply',
          'hideThread',
          'restoreThread',
          'deleteThread',
          'lock',
          'unlock',
          'pin',
          'unpin',
        ]);
        const person = pick(people);
        log.push(`${n}: ${action} by ${person.username}`);

        if (action === 'start' || live().length === 0) {
          const film = pick(films);
          const created = await d.start(person, { mediaId: film });
          threads.push({
            id: created.id,
            author: person.id,
            film,
            deleted: false,
            hidden: false,
            locked: false,
            lockedByStaff: false,
            pinned: false,
            votes: new Set(),
            replies: [],
          });
          return;
        }
        const thread = pick(live());

        switch (action) {
          case 'reply': {
            const res = await d.replyRaw(person, thread.id, { body: `Reply ${n}` });
            if (thread.hidden) expect(res.statusCode, log.join('\n')).toBe(404);
            else if (thread.locked) expect(res.statusCode, log.join('\n')).toBe(409);
            else {
              expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(201);
              thread.replies.push({
                id: res.json<{ id: string }>().id,
                author: person.id,
                parent: null,
                deleted: false,
                hidden: false,
              });
            }
            return;
          }
          case 'nested': {
            const parents = thread.replies.filter(
              (reply) => reply.parent === null && !reply.deleted && !reply.hidden,
            );
            if (parents.length === 0) return;
            const parent = pick(parents);
            const res = await d.replyRaw(person, thread.id, {
              body: `Nested ${n}`,
              parentId: parent.id,
            });
            if (thread.hidden) expect(res.statusCode, log.join('\n')).toBe(404);
            else if (thread.locked) expect(res.statusCode, log.join('\n')).toBe(409);
            else {
              expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(201);
              thread.replies.push({
                id: res.json<{ id: string }>().id,
                author: person.id,
                parent: parent.id,
                deleted: false,
                hidden: false,
              });
            }
            return;
          }
          case 'vote': {
            const res = await d.vote(person, thread.id);
            if (thread.hidden) expect(res.statusCode, log.join('\n')).toBe(404);
            else if (thread.author === person.id) expect(res.statusCode, log.join('\n')).toBe(400);
            else {
              expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(200);
              thread.votes.add(person.id);
            }
            return;
          }
          case 'unvote': {
            const res = await d.unvote(person, thread.id);
            expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(200);
            thread.votes.delete(person.id);
            return;
          }
          case 'deleteReply': {
            const mine = thread.replies.filter(
              (reply) => reply.author === person.id && !reply.deleted,
            );
            if (mine.length === 0) return;
            const target = pick(mine);
            const res = await as(person).del(`/v1/comments/${target.id}`);
            expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(204);
            target.deleted = true;
            return;
          }
          case 'hideReply':
          case 'restoreReply': {
            const hiding = action === 'hideReply';
            const targets = thread.replies.filter(
              (reply) => !reply.deleted && reply.hidden !== hiding,
            );
            if (targets.length === 0) return;
            const target = pick(targets);
            await d.act(mod, {
              action: hiding ? 'hide' : 'restore',
              entityType: 'comment',
              entityId: target.id,
            });
            target.hidden = hiding;
            return;
          }
          case 'hideThread':
          case 'restoreThread': {
            const hiding = action === 'hideThread';
            if (thread.hidden === hiding) return;
            await d.act(mod, {
              action: hiding ? 'hide' : 'restore',
              entityType: 'discussion',
              entityId: thread.id,
            });
            thread.hidden = hiding;
            // A pin does not outlive being hidden in the list, but the flag stays for the restore.
            return;
          }
          case 'deleteThread': {
            if (next() < 0.7) return; // keep most of them
            const res = await as(userOf(thread.author)).del(`/v1/discussions/${thread.id}`);
            expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(204);
            thread.deleted = true;
            return;
          }
          case 'lock': {
            const byMod = next() < 0.4;
            const res = await d.lock(byMod ? mod : userOf(thread.author), thread.id);
            if (thread.hidden) {
              expect(res.statusCode, log.join('\n')).toBe(byMod ? 409 : 404);
              return;
            }
            expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(200);
            if (!thread.locked || (byMod && !thread.lockedByStaff)) {
              thread.locked = true;
              thread.lockedByStaff = byMod;
            }
            return;
          }
          case 'unlock': {
            const byMod = next() < 0.5;
            const res = await d.unlock(byMod ? mod : userOf(thread.author), thread.id);
            if (thread.hidden) {
              expect(res.statusCode, log.join('\n')).toBe(byMod ? 409 : 404);
            } else if (thread.locked && thread.lockedByStaff && !byMod) {
              expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(403);
            } else {
              expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(200);
              thread.locked = false;
              thread.lockedByStaff = false;
            }
            return;
          }
          case 'pin': {
            const res = await d.pin(mod, thread.id);
            const pinnedHere = threads.filter(
              (other) =>
                other.film === thread.film && other.pinned && !other.deleted && !other.hidden,
            ).length;
            if (thread.hidden) expect(res.statusCode, log.join('\n')).toBe(409);
            else if (!thread.pinned && pinnedHere >= 3)
              expect(res.statusCode, log.join('\n')).toBe(409);
            else {
              expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(200);
              thread.pinned = true;
            }
            return;
          }
          case 'unpin': {
            const res = await d.unpin(mod, thread.id);
            if (thread.hidden) {
              expect(res.statusCode, log.join('\n')).toBe(409);
              return;
            }
            expect(res.statusCode, `${res.body}\n${log.join('\n')}`).toBe(200);
            thread.pinned = false;
            return;
          }
        }
      }

      /** Every invariant, checked against the model and against a fresh count of the rows. */
      async function verify(n: number) {
        const rows = await sql<{ id: string; vote_count: number; reply_count: number }>(
          `SELECT id, vote_count, reply_count FROM discussions WHERE id = ANY($1::uuid[])`,
          [threads.map((thread) => thread.id)],
        );
        const stored = new Map(rows.map((row) => [row.id, row]));
        for (const thread of live()) {
          const row = stored.get(thread.id)!;
          expect(row.vote_count, `votes of ${thread.id} after step ${n}\n${log.join('\n')}`).toBe(
            thread.votes.size,
          );
          expect(
            row.reply_count,
            `replies of ${thread.id} after step ${n}\n${log.join('\n')}`,
          ).toBe(visibleReplies(thread));
        }
        // The nightly recount finds nothing to repair.
        expect(
          (await ctx().app.services.discussions.maintain()).repaired,
          `repairs after step ${n}\n${log.join('\n')}`,
        ).toBe(0);

        // What the public sees of each work: the visible ones, newest first, and nothing else.
        const viewer = pick(people);
        for (const film of films) {
          const expectedIds = shown()
            .filter((thread) => thread.film === film)
            .map((thread) => thread.id);
          const page = await d.forMedia(viewer, film, '?sort=new&limit=100');
          const ids = page.items.map((item) => item.id);
          expect([...ids].sort(), `list of ${film} after step ${n}\n${log.join('\n')}`).toEqual(
            [...expectedIds].sort(),
          );
          // Pinned first, the rest newest first.
          const pinnedIds = page.items.filter((item) => item.pinned).map((item) => item.id);
          expect(ids.slice(0, pinnedIds.length), `pins of ${film} after step ${n}`).toEqual(
            pinnedIds,
          );
          const rest = page.items.slice(pinnedIds.length);
          expect(rest.map((item) => item.createdAt)).toEqual(
            [...rest.map((item) => item.createdAt)].sort().reverse(),
          );
          for (const item of page.items) {
            const thread = threads.find((t) => t.id === item.id)!;
            expect(item.voteCount).toBe(thread.votes.size);
            expect(item.replyCount).toBe(visibleReplies(thread));
            expect(item.locked).toBe(thread.locked);
          }
        }
        // Readable exactly when it stands.
        for (const thread of threads) {
          const res = await d.readRaw(viewer, thread.id);
          const expected =
            thread.deleted || (thread.hidden && thread.author !== viewer.id) ? 404 : 200;
          expect(res.statusCode, `read ${thread.id} after step ${n}\n${log.join('\n')}`).toBe(
            expected,
          );
        }
        // The 'active' order never puts a discussion below one with older activity.
        const active = await d.forMedia(viewer, films[0]!, '?sort=active&limit=100');
        const unpinned = active.items.filter((item) => !item.pinned);
        expect(unpinned.map((item) => item.lastActivityAt)).toEqual(
          [...unpinned.map((item) => item.lastActivityAt)].sort().reverse(),
        );
      }

      for (let n = 1; n <= 40; n += 1) {
        await step(n);
        await verify(n);
      }

      // And at the end, erasing a person takes their votes and replies out of the others' numbers.
      const leaver = pick(
        people.filter(
          (person) => !threads.some((t) => t.author === person.id && !t.deleted),
        ) as SignedUpUser[],
      );
      if (leaver) {
        await sql(
          `UPDATE users SET status = 'deactivated', deletion_requested_at = now() - interval '40 days' WHERE id = $1`,
          [leaver.id],
        );
        expect(await ctx().app.services.users.purgeDueAccounts()).toBe(1);
        for (const thread of live()) {
          thread.votes.delete(leaver.id);
          for (const reply of thread.replies) if (reply.author === leaver.id) reply.deleted = true;
        }
        await verify(41);
      }
    });
  }
});

void ({} as Discussion);
