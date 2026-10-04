import type { Comment, Discussion, DiscussionSummary, Page } from '@rewatch/contracts';
import { expect } from 'vitest';
import type { TestContext } from './app';
import type { SignedUpUser } from './auth';
import { moderationFor } from './moderation';

export type About = { mediaId: string } | { personId: string };

/** Helpers for discussion tests: starting, replying, voting and reading lists. */
export function discussionsFor(ctx: () => TestContext) {
  const m = moderationFor(ctx);
  const { as, sql } = m;

  let counter = 0;

  /** Starts a discussion and expects it to be accepted. */
  const start = async (
    user: SignedUpUser,
    about: About,
    extra: Record<string, unknown> = {},
  ): Promise<Discussion> => {
    const res = await as(user).post('/v1/discussions', {
      title: `A thread ${++counter}`,
      body: 'What did you all make of it?',
      ...about,
      ...extra,
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<Discussion>();
  };

  const startRaw = (user: SignedUpUser | null, body: Record<string, unknown>) =>
    as(user).post('/v1/discussions', body);

  const read = async (viewer: SignedUpUser | null, id: string, query = ''): Promise<Discussion> => {
    const res = await as(viewer).get(`/v1/discussions/${id}${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Discussion>();
  };

  const readRaw = (viewer: SignedUpUser | null, id: string, query = '') =>
    as(viewer).get(`/v1/discussions/${id}${query}`);

  /** Replies (a comment under the discussion), expected to be accepted. */
  const reply = async (
    user: SignedUpUser,
    discussionId: string,
    body: string,
    parentId?: string,
  ): Promise<Comment> => {
    const res = await as(user).post(`/v1/discussions/${discussionId}/comments`, {
      body,
      ...(parentId ? { parentId } : {}),
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<Comment>();
  };

  const replyRaw = (
    user: SignedUpUser | null,
    discussionId: string,
    body: Record<string, unknown>,
  ) => as(user).post(`/v1/discussions/${discussionId}/comments`, body);

  const repliesOf = async (
    viewer: SignedUpUser | null,
    discussionId: string,
    query = '',
  ): Promise<Page<Comment>> => {
    const res = await as(viewer).get(`/v1/discussions/${discussionId}/comments${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Page<Comment>>();
  };

  const vote = (user: SignedUpUser | null, id: string) =>
    as(user).put(`/v1/discussions/${id}/vote`, {});
  const unvote = (user: SignedUpUser | null, id: string) =>
    as(user).del(`/v1/discussions/${id}/vote`);
  const lock = (user: SignedUpUser | null, id: string) =>
    as(user).put(`/v1/discussions/${id}/lock`, {});
  const unlock = (user: SignedUpUser | null, id: string) =>
    as(user).del(`/v1/discussions/${id}/lock`);
  const pin = (user: SignedUpUser | null, id: string) =>
    as(user).put(`/v1/discussions/${id}/pin`, {});
  const unpin = (user: SignedUpUser | null, id: string) =>
    as(user).del(`/v1/discussions/${id}/pin`);

  const listRaw = (viewer: SignedUpUser | null, path: string) => as(viewer).get(path);

  /** A page of a work's discussions. */
  const forMedia = async (
    viewer: SignedUpUser | null,
    mediaId: string,
    query = '',
  ): Promise<Page<DiscussionSummary>> => {
    const res = await as(viewer).get(`/v1/media/${mediaId}/discussions${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Page<DiscussionSummary>>();
  };

  const forPerson = async (
    viewer: SignedUpUser | null,
    slug: string,
    query = '',
  ): Promise<Page<DiscussionSummary>> => {
    const res = await as(viewer).get(`/v1/people/${slug}/discussions${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Page<DiscussionSummary>>();
  };

  const hub = async (viewer: SignedUpUser | null, query = ''): Promise<Page<DiscussionSummary>> => {
    const res = await as(viewer).get(`/v1/discussions${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Page<DiscussionSummary>>();
  };

  /** Every page of a list in one go (the pages must chain without gaps or repeats). */
  const allPages = async (
    viewer: SignedUpUser | null,
    path: string,
    limit: number,
  ): Promise<string[]> => {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 200; guard += 1) {
      const sep: string = path.includes('?') ? '&' : '?';
      const res: Awaited<ReturnType<typeof listRaw>> = await listRaw(
        viewer,
        `${path}${sep}limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.statusCode, res.body).toBe(200);
      const page: Page<DiscussionSummary> = res.json<Page<DiscussionSummary>>();
      ids.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    return ids;
  };

  const column = async (id: string, name: string) =>
    (await sql(`SELECT ${name} AS v FROM discussions WHERE id = $1`, [id]))[0]?.v;

  /** Pretends the person has not started anything for a while (the hourly cap counts from the clock). */
  const age = (userId: string) =>
    sql(
      `UPDATE discussions SET created_at = created_at - interval '3 hours' WHERE author_id = $1`,
      [userId],
    );

  return {
    ...m,
    start,
    startRaw,
    read,
    readRaw,
    reply,
    replyRaw,
    repliesOf,
    vote,
    unvote,
    lock,
    unlock,
    pin,
    unpin,
    forMedia,
    forPerson,
    hub,
    allPages,
    column,
    age,
  };
}
