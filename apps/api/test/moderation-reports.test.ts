import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { moderationFor } from './support/moderation';

const ctx = useTestApp();
const m = moderationFor(ctx);
const { as, sql } = m;

const MISSING = '00000000-0000-7000-8000-000000000000';

type Row = {
  reporter_id: string | null;
  entity_type: string;
  entity_id: string;
  entity_owner_id: string | null;
  reason: string;
  details: string | null;
  status: string;
  snapshot: Record<string, unknown>;
};

const reportsOf = (entityId: string) =>
  sql<Row>(`SELECT * FROM reports WHERE entity_id = $1 ORDER BY created_at, id`, [entityId]);

describe('who can file a report', () => {
  it('needs an account', async () => {
    const [ann] = await m.users(1);
    const review = await m.review(ann!);
    const res = await as(null).post('/v1/reports', {
      entityType: 'review',
      entityId: review.id,
      reason: 'spam',
    });
    expect(res.statusCode).toBe(401);
  });

  it('is refused to a suspended account (a report is a write)', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    await sql(
      `UPDATE users SET status = 'suspended', suspended_until = now() + interval '1 day' WHERE id = $1`,
      [bob!.id],
    );
    const res = await m.report(bob!, { entityType: 'review', entityId: review.id, reason: 'spam' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('account_suspended');
  });
});

describe('what a report must say', () => {
  it('rejects an unknown reason or kind, a bad id, extra fields and long or odd details', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    const base = { entityType: 'review', entityId: review.id, reason: 'spam' };
    const bad = [
      { ...base, reason: 'because' },
      { ...base, entityType: 'activity' },
      { ...base, entityId: 'not-a-uuid' },
      { ...base, extra: true },
      { ...base, details: 'x'.repeat(2001) },
      { ...base, details: 'a\u0000b' },
      { entityType: 'review', entityId: review.id },
    ];
    for (const body of bad) {
      const res = await m.report(bob!, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(await reportsOf(review.id)).toEqual([]);
  });

  it('keeps details as written, trimmed, and treats blank details as none', async () => {
    const [ann, bob, cy] = await m.users(3);
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id, 'harassment', '  Targets me.\n\nAgain.  ');
    await m.reportOk(cy!, 'review', review.id, 'spam', '   ');
    const rows = await reportsOf(review.id);
    expect(rows.map((row) => row.details)).toEqual(['Targets me.\n\nAgain.', null]);
  });
});

describe('what can be reported', () => {
  it('a review, a comment, a list and a profile — each remembers who is accountable and what it said', async () => {
    const [ann, bob, cy] = await m.users(3);
    const review = await m.review(ann!, { body: 'Buy my pills at example.test' });
    const list = await m.makeList(ann!, { title: 'Pills', description: 'Cheap pills' });
    const comment = await m.comment(ann!, { review: (await m.review(bob!)).id }, 'Visit my site');

    const targets = [
      ['review', review.id, 'Buy my pills at example.test'],
      ['list', list.id, 'Cheap pills'],
      ['comment', comment.id, 'Visit my site'],
      ['user', ann!.id, null],
    ] as const;
    for (const [type, id] of targets) {
      const res = await m.report(cy!, { entityType: type, entityId: id, reason: 'spam' });
      expect(res.statusCode, `${type}: ${res.body}`).toBe(201);
      expect(res.json()).toEqual({ reported: true });
    }
    for (const [type, id, body] of targets) {
      const [row] = await reportsOf(id);
      expect(row).toMatchObject({
        reporter_id: cy!.id,
        entity_type: type,
        entity_owner_id: ann!.id,
        status: 'open',
      });
      expect(row!.snapshot.body ?? null).toBe(body);
      expect(typeof row!.snapshot.label).toBe('string');
    }
  });

  it('is not your own thing', async () => {
    const [ann] = await m.users(1);
    const review = await m.review(ann!);
    const list = await m.makeList(ann!);
    const comment = await m.comment(ann!, { review: review.id }, 'Hello');
    for (const [type, id] of [
      ['review', review.id],
      ['list', list.id],
      ['comment', comment.id],
      ['user', ann!.id],
    ] as const) {
      const res = await m.report(ann!, { entityType: type, entityId: id, reason: 'spam' });
      expect(res.statusCode, type).toBe(400);
      expect(res.json().error.code).toBe('own_content');
    }
  });

  it('is a 404 for anything the reporter could not open — it cannot be used to probe', async () => {
    const [ann, bob, cy, dee] = await m.users(4);
    const privateReview = await m.review(ann!);
    await as(ann!).patch('/v1/me/settings', { profileVisibility: 'private' });
    const blockedList = await m.makeList(bob!);
    const deletedReview = await m.review(cy!);
    await as(cy!).del(`/v1/reviews/${deletedReview.id}`);
    const privateList = await m.makeList(dee!, { visibility: 'private' });
    await as(bob!).post(`/v1/users/${dee!.username}/block`);

    const attempts = [
      ['review', privateReview.id, cy!], // an account that is closed to strangers
      ['review', deletedReview.id, bob!], // deleted
      ['list', privateList.id, cy!], // a private list
      ['list', blockedList.id, dee!], // blocked by its owner's side
      ['user', bob!.id, dee!], // blocked either way
      ['user', dee!.id, bob!],
      ['review', MISSING, bob!],
      ['comment', MISSING, bob!],
      ['list', MISSING, bob!],
      ['user', MISSING, bob!],
    ] as const;
    const before = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM reports`);
    for (const [type, id, who] of attempts) {
      const res = await m.report(who, { entityType: type, entityId: id, reason: 'spam' });
      expect(res.statusCode, `${type} ${id}`).toBe(404);
    }
    expect(await sql<{ n: number }>(`SELECT count(*)::int AS n FROM reports`)).toEqual(before);
  });

  it('is a 404 for a comment under a review the reporter cannot open', async () => {
    const [ann, bob, cy] = await m.users(3);
    const review = await m.review(ann!);
    const comment = await m.comment(bob!, { review: review.id }, 'Nice');
    await as(ann!).post(`/v1/users/${cy!.username}/block`);
    const res = await m.report(cy!, {
      entityType: 'comment',
      entityId: comment.id,
      reason: 'spam',
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('collapsing duplicates', () => {
  it('the same person reporting the same thing again changes nothing; other people add to one case', async () => {
    const [ann, bob, cy] = await m.users(3);
    const review = await m.review(ann!);
    const mod = await m.staff();

    const first = await m.report(bob!, {
      entityType: 'review',
      entityId: review.id,
      reason: 'spam',
    });
    expect(first.statusCode).toBe(201);
    const again = await m.report(bob!, {
      entityType: 'review',
      entityId: review.id,
      reason: 'hate',
      details: 'different this time',
    });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ reported: true });
    expect(await reportsOf(review.id)).toHaveLength(1);
    expect((await reportsOf(review.id))[0]).toMatchObject({ reason: 'spam', details: null });

    expect(
      (await m.report(cy!, { entityType: 'review', entityId: review.id, reason: 'hate' }))
        .statusCode,
    ).toBe(201);
    const queue = await m.cases(mod);
    const entry = queue.items.find((item) => item.entityId === review.id)!;
    expect(entry.reportCount).toBe(2);
    expect(entry.reasons).toEqual(
      expect.arrayContaining([
        { reason: 'spam', count: 1 },
        { reason: 'hate', count: 1 },
      ]),
    );
  });

  it('is exact when one person reports the same thing many times at once', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        m.report(bob!, { entityType: 'review', entityId: review.id, reason: 'spam' }),
      ),
    );
    expect(results.map((res) => res.statusCode).sort()).toEqual([
      200, 200, 200, 200, 200, 200, 200, 201,
    ]);
    expect(await reportsOf(review.id)).toHaveLength(1);
  });

  it('can be filed again once the earlier report was decided', async () => {
    const [ann, bob] = await m.users(2);
    const review = await m.review(ann!);
    const mod = await m.staff();
    await m.reportOk(bob!, 'review', review.id);
    await m.act(mod, { action: 'dismiss', entityType: 'review', entityId: review.id });
    const res = await m.report(bob!, { entityType: 'review', entityId: review.id, reason: 'spam' });
    expect(res.statusCode).toBe(201);
    expect((await reportsOf(review.id)).map((row) => row.status)).toEqual(['dismissed', 'open']);
  });
});

describe('evidence', () => {
  it('keeps what the reporter saw, even after the author edits or deletes it', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!, { body: 'The original, rule-breaking text' });
    await m.reportOk(bob!, 'review', review.id, 'harassment');

    expect(
      (await as(ann!).patch(`/v1/reviews/${review.id}`, { body: 'Something innocent now' }))
        .statusCode,
    ).toBe(200);
    let detail = await m.caseOf(mod, 'review', review.id);
    expect(detail.content!.body).toBe('Something innocent now');
    expect(detail.reports[0]!.snapshot.body).toBe('The original, rule-breaking text');

    expect((await as(ann!).del(`/v1/reviews/${review.id}`)).statusCode).toBe(204);
    detail = await m.caseOf(mod, 'review', review.id);
    expect(detail.entityState).toBe('deleted');
    expect(detail.content!.body).toBeNull();
    expect(detail.reports[0]!.snapshot.body).toBe('The original, rule-breaking text');
    // The case is still in the queue: the person can still be dealt with.
    expect((await m.cases(mod)).items.map((item) => item.entityId)).toContain(review.id);
  });

  it('never tells the person reported who reported, or what they wrote', async () => {
    const [ann, bob] = await m.users(2);
    const mod = await m.staff();
    const review = await m.review(ann!);
    await m.reportOk(bob!, 'review', review.id, 'harassment', 'secret-details-xyz');
    await m.act(mod, {
      action: 'hide',
      entityType: 'review',
      entityId: review.id,
      message: 'Please keep it civil.',
      note: 'internal-note-xyz',
    });

    const seen = [
      (await as(ann!).get(`/v1/reviews/${review.id}`)).body,
      (await as(ann!).get('/v1/notifications')).body,
      (await as(ann!).get('/v1/me/moderation')).body,
      (await as(ann!).get(`/v1/users/${ann!.username}/reviews`)).body,
    ].join('\n');
    for (const secret of ['secret-details-xyz', 'internal-note-xyz', bob!.username, bob!.id]) {
      expect(seen).not.toContain(secret);
    }
    expect(seen).toContain('Please keep it civil.');
  });
});

describe('the hourly cap', () => {
  it('lets one person send 20 reports an hour, then asks them to wait; others are unaffected', async () => {
    const [ann, bob, cy] = await m.users(3);
    const review = await m.review(ann!);
    const comments = [];
    for (let i = 0; i < 21; i += 1) {
      comments.push(await m.comment(ann!, { review: review.id }, `Comment ${i}`));
    }
    for (const comment of comments.slice(0, 20)) {
      expect(
        (await m.report(bob!, { entityType: 'comment', entityId: comment.id, reason: 'spam' }))
          .statusCode,
      ).toBe(201);
    }
    const over = await m.report(bob!, {
      entityType: 'comment',
      entityId: comments[20]!.id,
      reason: 'spam',
    });
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe('rate_limited');
    expect(await sql(`SELECT 1 FROM reports WHERE entity_id = $1`, [comments[20]!.id])).toEqual([]);

    // A repeat of an open report is not a new one: it neither counts nor is refused for the cap.
    expect(
      (await m.report(cy!, { entityType: 'comment', entityId: comments[20]!.id, reason: 'spam' }))
        .statusCode,
    ).toBe(201);

    // The window slides: reports older than an hour no longer count.
    await sql(`UPDATE reports SET created_at = now() - interval '2 hours' WHERE reporter_id = $1`, [
      bob!.id,
    ]);
    expect(
      (await m.report(bob!, { entityType: 'comment', entityId: comments[20]!.id, reason: 'spam' }))
        .statusCode,
    ).toBe(201);
  });
});
