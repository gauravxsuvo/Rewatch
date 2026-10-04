import type {
  AdminContent,
  AdminUser,
  CaseDetail,
  ModerationActionResult,
  MyModeration,
  Page,
  ReportCase,
  ReportCreateBody,
} from '@rewatch/contracts';
import { expect } from 'vitest';
import type { TestContext } from './app';
import { signup, type SignedUpUser } from './auth';
import { notificationsFor } from './notifications';

type ActionBody = {
  action: string;
  entityType: string;
  entityId: string;
  category?: string;
  message?: string;
  note?: string;
  until?: string;
};

/** Helpers for moderation tests: staff accounts, reports, decisions and the queue. */
export function moderationFor(ctx: () => TestContext) {
  const n = notificationsFor(ctx);
  const { as, sql } = n;

  /** A signed-up account with the role (set directly: there is no API for it). */
  const staff = async (role: 'moderator' | 'admin' = 'moderator'): Promise<SignedUpUser> => {
    const user = await signup(ctx().app);
    await sql(`UPDATE users SET role = $1 WHERE id = $2`, [role, user.id]);
    return user;
  };

  const report = (user: SignedUpUser, body: ReportCreateBody | Record<string, unknown>) =>
    as(user).post('/v1/reports', body);

  /** Reports and expects it to be accepted (201 first time, 200 for a repeat). */
  const reportOk = async (
    user: SignedUpUser,
    entityType: ReportCreateBody['entityType'],
    entityId: string,
    reason: ReportCreateBody['reason'] = 'spam',
    details?: string,
  ) => {
    const res = await report(user, {
      entityType,
      entityId,
      reason,
      ...(details ? { details } : {}),
    });
    expect([200, 201], res.body).toContain(res.statusCode);
    return res;
  };

  const actRaw = (moderator: SignedUpUser, body: ActionBody) =>
    as(moderator).post('/v1/admin/actions', body);

  /** Decides and expects it to be accepted. */
  const act = async (
    moderator: SignedUpUser,
    body: ActionBody,
  ): Promise<ModerationActionResult> => {
    const res = await actRaw(moderator, body);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<ModerationActionResult>();
  };

  const cases = async (moderator: SignedUpUser, query = '') => {
    const res = await as(moderator).get(`/v1/admin/cases${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Page<ReportCase>>();
  };

  const caseOf = async (moderator: SignedUpUser, type: string, id: string) => {
    const res = await as(moderator).get(`/v1/admin/cases/${type}/${id}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<CaseDetail>();
  };

  const mine = async (user: SignedUpUser) => {
    const res = await as(user).get('/v1/me/moderation');
    expect(res.statusCode, res.body).toBe(200);
    return res.json<MyModeration>();
  };

  /** A work's `reviewCount`, read straight from the aggregate row. */
  const reviewCount = async (mediaId: string): Promise<number> =>
    (
      await sql<{ review_count: number }>(
        `SELECT review_count FROM media_stats WHERE media_id = $1`,
        [mediaId],
      )
    )[0]?.review_count ?? 0;

  const column = async (table: string, id: string, name: string) =>
    (await sql(`SELECT ${name} AS v FROM ${table} WHERE id = $1`, [id]))[0]?.v;

  const days = (count: number) => new Date(Date.now() + count * 86_400_000).toISOString();

  return {
    ...n,
    staff,
    report,
    reportOk,
    act,
    actRaw,
    cases,
    caseOf,
    mine,
    reviewCount,
    column,
    days,
  };
}

export type { AdminContent, AdminUser };
