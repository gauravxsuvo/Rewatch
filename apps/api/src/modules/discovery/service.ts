import type {
  ExploreKind,
  ExploreLists,
  ExploreReviews,
  ExploreSection,
  ExploreSectionResult,
  ExploreWork,
  ExploreWorks,
  WorkSection,
} from '@rewatch/contracts';
import type { DbExecutor } from '../../db/client';
import type { Viewer } from '../auth/types';
import type { ListsService } from '../lists/service';
import type { MediaService } from '../media/service';
import { presentReviewHits } from '../search/service';
import type { SocialService } from '../social/service';
import { discoveryRepository as repo, type ShelfRow } from './repository';

export interface DiscoveryDeps {
  db: DbExecutor;
  media: MediaService;
  lists: ListsService;
  social: SocialService;
}

/** Out of 5 with one decimal (ratings are stored 10–100), or null with no ratings. */
export function ratingAverage(count: number, sum: number): number | null {
  return count > 0 ? Math.round((sum / count / 20) * 10) / 10 : null;
}

export function createDiscoveryService({ db, media, lists, social }: DiscoveryDeps) {
  async function works(rows: ShelfRow[]): Promise<ExploreWork[]> {
    const summaries = await media.present(rows);
    return rows.map((row, index) => ({
      media: summaries[index]!,
      ratingAverage: ratingAverage(row.rating_count, row.rating_sum),
      ratingCount: row.rating_count,
      friends: null,
    }));
  }

  async function friends(viewer: Viewer, kind: ExploreKind | undefined, limit: number) {
    const rows = await repo.friendsLately(db, viewer.userId, kind, limit);
    const ids = rows.map((row) => row.media_id);
    const [summaries, stats, people] = await Promise.all([
      media.summariesByIds(ids),
      repo.ratingsOf(db, ids),
      social.summariesByIds([...new Set(rows.flatMap((row) => row.user_ids))]),
    ]);
    const byId = new Map(summaries.map((summary) => [summary.id, summary]));
    return rows.flatMap<ExploreWork>((row) => {
      const summary = byId.get(row.media_id);
      if (!summary) return [];
      const numbers = stats.get(row.media_id);
      return [
        {
          media: summary,
          ratingAverage: ratingAverage(numbers?.rating_count ?? 0, numbers?.rating_sum ?? 0),
          ratingCount: numbers?.rating_count ?? 0,
          friends: {
            count: row.friends,
            sample: row.user_ids.flatMap((id) => (people.has(id) ? [people.get(id)!] : [])),
          },
        },
      ];
    });
  }

  const shelves: Record<
    Exclude<WorkSection, 'following'>,
    (kind: ExploreKind | undefined, limit: number) => Promise<ShelfRow[]>
  > = {
    trending: (kind, limit) => repo.trending(db, kind, limit),
    new: (kind, limit) => repo.newReleases(db, kind, limit),
    popular: (kind, limit) => repo.popular(db, kind, limit),
    acclaimed: (kind, limit) => repo.acclaimed(db, kind, limit),
    gems: (kind, limit) => repo.gems(db, kind, limit),
  };

  return {
    /** Hourly: recompute every score (the job does the trending ones second, they need the clock). */
    async refreshScores(): Promise<{ scores: number; trending: number }> {
      const scores = await repo.refreshScores(db);
      const trending = await repo.refreshTrending(db);
      return { scores, trending };
    },

    /**
     * One shelf of Explore as the viewer may see it. `following` needs an account (the
     * caller checks); every other shelf is the same for everyone except where a person's
     * privacy decides (lists, reviews).
     */
    async section(
      viewer: Viewer | null,
      section: ExploreSection,
      query: { kind?: ExploreKind; limit: number },
    ): Promise<ExploreSectionResult> {
      if (section === 'lists') {
        const ids = await repo.popularLists(db, viewer?.userId ?? null, query.limit);
        const found = await lists.byIds(viewer, ids);
        const result: ExploreLists = {
          section,
          items: ids.flatMap((id) => (found.has(id) ? [found.get(id)!] : [])),
        };
        return result;
      }
      if (section === 'reviews') {
        const rows = await repo.popularReviews(db, viewer?.userId ?? null, query.kind, query.limit);
        const result: ExploreReviews = {
          section,
          items: await presentReviewHits({ media, social }, rows, []),
        };
        return result;
      }
      const items =
        section === 'following'
          ? viewer
            ? await friends(viewer, query.kind, query.limit)
            : []
          : await works(await shelves[section](query.kind, query.limit));
      const result: ExploreWorks = { section, items };
      return result;
    },
  };
}

export type DiscoveryService = ReturnType<typeof createDiscoveryService>;
