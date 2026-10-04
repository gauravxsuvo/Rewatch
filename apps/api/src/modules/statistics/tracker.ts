import type { DbExecutor } from '../../db/client';
import {
  combine,
  contributionOf,
  emptyContribution,
  isEmptyContribution,
  type Contribution,
} from './contribution';
import { statisticsRepository as repo } from './repository';

/**
 * Brings one person's statistics up to date inside the transaction that changed
 * their tracking (ADR-050: retract and re-apply).
 *
 * Usage, within `TrackingService.run` (which holds the person's tracking lock):
 *  1. `touch(ids)` **before** the first write to any of those works' rows (user_media,
 *     diary entries, backlog item): it remembers what they contribute now;
 *  2. `settle()` after the work: it computes what the same works contribute now, and
 *     applies the difference. A rolled-back transaction therefore changes nothing.
 *
 * A person with no baseline (existing accounts before their first recompute) is
 * rebuilt from scratch at `settle()` instead, which also establishes the baseline.
 */
export class StatsTracker {
  private baseline: boolean | undefined;
  private readonly touched = new Set<string>();
  private before: Contribution = emptyContribution();

  constructor(
    private readonly tx: DbExecutor,
    private readonly userId: string,
    private readonly onFault?: (error: unknown) => void,
  ) {}

  /** The works about to change. Safe to call again for works already touched. */
  async touch(mediaIds: readonly string[]): Promise<void> {
    const fresh = [...new Set(mediaIds)].filter((id) => !this.touched.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) this.touched.add(id);
    this.baseline ??= await repo.hasBaseline(this.tx, this.userId);
    if (!this.baseline) return;
    this.before = combine(this.before, await contributionOf(this.tx, this.userId, fresh), 1);
  }

  /** Applies what changed. Never fails the request: a fault clears the baseline instead. */
  async settle(): Promise<void> {
    if (this.touched.size === 0) return;
    this.baseline ??= await repo.hasBaseline(this.tx, this.userId);
    try {
      // A savepoint: if anything in here fails, only this part is undone.
      await this.tx.transaction(async (savepoint) => {
        if (!this.baseline) {
          await rebuild(savepoint, this.userId);
          return;
        }
        const after = await contributionOf(savepoint, this.userId, [...this.touched]);
        const delta = combine(after, this.before, -1);
        if (!isEmptyContribution(delta)) await repo.apply(savepoint, this.userId, delta);
      });
    } catch (error) {
      await repo.clearBaseline(this.tx, [this.userId]);
      this.onFault?.(error);
    }
  }
}

/**
 * Recomputes everything for the person from their tracking rows, stores the
 * difference to what was there, and marks the result a valid baseline. The caller
 * holds the person's tracking lock. Returns how many stored rows were wrong.
 */
export async function rebuild(tx: DbExecutor, userId: string): Promise<number> {
  const fresh = await contributionOf(tx, userId);
  const stored = await repo.stored(tx, userId);
  const delta = combine(fresh, stored, -1);
  if (!isEmptyContribution(delta)) await repo.apply(tx, userId, delta);
  await repo.setBaseline(tx, userId);
  return delta.features.size + delta.periods.size;
}
