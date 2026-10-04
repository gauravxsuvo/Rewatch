import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import {
  addDelta,
  isZeroDelta,
  statsDelta,
  zeroDelta,
  type StatsDelta,
  type TrackedRow,
} from './row';

/**
 * Collects the effect of one transaction on works' aggregates and applies it at
 * the end, as atomic deltas. The rows are locked in media-id order first, so
 * concurrent transactions touching several works always take their locks in the
 * same order and cannot deadlock; and nothing is ever lost to a read-modify-write.
 */
export class StatsLedger {
  private readonly deltas = new Map<string, StatsDelta>();

  private entry(mediaId: string): StatsDelta {
    let delta = this.deltas.get(mediaId);
    if (!delta) {
      delta = zeroDelta();
      this.deltas.set(mediaId, delta);
    }
    return delta;
  }

  /** A user's row for `mediaId` went from `before` to `after` (null = no row). */
  recordRow(mediaId: string, before: TrackedRow | null, after: TrackedRow | null): void {
    addDelta(this.entry(mediaId), statsDelta(before, after));
  }

  /** One more (or fewer) user has the work in their backlog. */
  recordBacklog(mediaId: string, change: 1 | -1): void {
    this.entry(mediaId).backlog += change;
  }

  /** The user completed (or un-completed) each of these works: bulk episode changes. */
  recordCompleted(mediaIds: string[], change: 1 | -1): void {
    for (const mediaId of mediaIds) this.entry(mediaId).completed += change;
  }

  async flush(db: DbExecutor): Promise<void> {
    const changed = [...this.deltas].filter(([, delta]) => !isZeroDelta(delta));
    this.deltas.clear();
    if (changed.length === 0) return;
    changed.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const ids = sql.param(changed.map(([mediaId]) => mediaId));
    const column = (pick: (delta: StatsDelta) => number) =>
      sql.param(changed.map(([, delta]) => pick(delta)));

    // CHECK constraints run on an INSERT's proposed row before ON CONFLICT is
    // resolved, so a negative delta cannot be "inserted": make sure the rows
    // exist, then lock them in order, then apply plain deltas.
    await db.execute(sql`
      INSERT INTO media_stats (media_id)
      SELECT m FROM unnest(${ids}::uuid[]) AS m ORDER BY m
      ON CONFLICT (media_id) DO NOTHING
    `);
    await db.execute(sql`
      SELECT media_id FROM media_stats
      WHERE media_id = ANY(${ids}::uuid[]) ORDER BY media_id FOR UPDATE
    `);
    // Counters never go below zero: if one ever drifted, a user's request must not
    // fail on it — `tracking.reconcile` repairs it overnight.
    await db.execute(sql`
      UPDATE media_stats s SET
        rating_count = greatest(s.rating_count + d.rating_count, 0),
        rating_sum = greatest(s.rating_sum + d.rating_sum, 0),
        rating_histogram = ARRAY(
          SELECT greatest(t.have + t.change, 0)
          FROM unnest(s.rating_histogram, string_to_array(d.histogram, ',')::int[])
            WITH ORDINALITY AS t(have, change, place)
          ORDER BY t.place),
        completed_count = greatest(s.completed_count + d.completed_count, 0),
        in_progress_count = greatest(s.in_progress_count + d.in_progress_count, 0),
        backlog_count = greatest(s.backlog_count + d.backlog_count, 0),
        like_count = greatest(s.like_count + d.like_count, 0),
        updated_at = now()
      FROM unnest(
        ${ids}::uuid[],
        ${column((d) => d.ratingCount)}::int[],
        ${column((d) => d.ratingSum)}::bigint[],
        ${sql.param(changed.map(([, delta]) => delta.histogram.join(',')))}::text[],
        ${column((d) => d.completed)}::int[],
        ${column((d) => d.inProgress)}::int[],
        ${column((d) => d.backlog)}::int[],
        ${column((d) => d.likes)}::int[]
      ) AS d(media_id, rating_count, rating_sum, histogram,
             completed_count, in_progress_count, backlog_count, like_count)
      WHERE s.media_id = d.media_id
    `);
  }
}
