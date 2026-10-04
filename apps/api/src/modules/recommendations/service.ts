import {
  RECOMMENDATION_MIN_TITLES,
  RECOMMENDATION_REASONS,
  STATS_CATEGORIES,
  type HiddenPicks,
  type MediaSummary,
  type Recommendation,
  type RecommendationFeedback,
  type RecommendationReason,
  type Recommendations,
  type StatsCategory,
  type TasteTrait,
  type UserSummary,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import type { StoredReason } from '../../db/schema/recommendations';
import { notFound } from '../../lib/errors';
import type { Viewer } from '../auth/types';
import { ratingAverage } from '../discovery/service';
import type { MediaService } from '../media/service';
import type { SocialService } from '../social/service';
import type { TasteService } from '../taste/service';
import {
  MIN_SCORE,
  contentFit,
  diversify,
  followingFit,
  leadingTraits,
  neighbourFit,
  opinion,
  quality,
  relatedFit,
  scorePick,
  workEvidence,
  type NeighbourOpinion,
  type WorkFeature,
} from './algorithm';
import {
  SEARCH,
  recommendationsRepository as repo,
  type PickRow,
  type RelatedRow,
  type StoredPick,
} from './repository';

export interface RecommendationsServiceDeps {
  db: Database;
  media: MediaService;
  social: SocialService;
  taste: TasteService;
}

/** How many picks of each category are kept (the page asks for fewer). */
export const PICKS_PER_CATEGORY = 40;

const PERSON_TYPES = new Set(['director', 'creator', 'artist', 'actor']);
const TOP_KINDS = new Set(['film', 'series', 'album']);

const keyOf = (type: string, id: string) => `${type}|${id}`;

export function createRecommendationsService({
  db,
  media,
  social,
  taste,
}: RecommendationsServiceDeps) {
  // ── Working the picks out ───────────────────────────────────────────────────

  /**
   * Scores the candidates of four signals against what the person's taste and their neighbours
   * say, and keeps the best of each category: the content of the work against their traits, what
   * people with a similar taste made of it, how many of the people they follow loved it, and
   * whether it is related to something they loved. All the queries are index-served per trait,
   * neighbour or followed person (ADR-063).
   */
  async function computePicks(tx: DbExecutor, userId: string): Promise<StoredPick[]> {
    const traits = await taste.traitsOf(userId);
    const weights = new Map(traits.map((t) => [keyOf(t.type, t.id), t.weight] as const));
    const personTypes = new Set(traits.map((t) => t.type));

    const neighbours = await repo.neighbours(tx, userId, SEARCH.neighbours);
    const contentIds = await repo.contentCandidates(tx, userId);
    const related = await repo.relatedCandidates(tx, userId);
    const neighbourIds = await repo.neighbourCandidates(tx, userId, neighbours);
    const following = await repo.followingCandidates(tx, userId);

    const pool = [
      ...new Set([
        ...contentIds,
        ...related.map((row) => row.pickId),
        ...neighbourIds,
        ...following.map((row) => row.mediaId),
      ]),
    ];
    const infos = new Map((await repo.info(tx, pool)).map((info) => [info.mediaId, info]));
    const listed = pool.filter((id) => infos.has(id));
    const featureRows = await repo.features(tx, listed);
    const opinionRows = await repo.opinions(
      tx,
      neighbours.map((n) => n.userId),
      listed,
    );

    const features = new Map<string, WorkFeature[]>();
    for (const row of featureRows) {
      const list = features.get(row.mediaId) ?? [];
      list.push({ type: row.type, id: row.id });
      features.set(row.mediaId, list);
    }
    const alike = new Map(neighbours.map((n) => [n.userId, n] as const));
    const opinions = new Map<string, NeighbourOpinion[]>();
    for (const row of opinionRows) {
      const neighbour = alike.get(row.userId);
      if (!neighbour) continue;
      const list = opinions.get(row.mediaId) ?? [];
      list.push({
        similarity: neighbour.similarity,
        value: opinion(row.rating, neighbour.mean, row.liked),
      });
      opinions.set(row.mediaId, list);
    }
    const followedBy = new Map(following.map((row) => [row.mediaId, row.count] as const));
    const relatedTo = new Map<string, { row: RelatedRow; fit: number }>();
    for (const row of related) {
      const fit = relatedFit(row.relation, row.rating, row.liked);
      const best = relatedTo.get(row.pickId);
      if (fit > 0 && (!best || fit > best.fit)) relatedTo.set(row.pickId, { row, fit });
    }

    type Candidate = StoredPick & { group: string | null };
    const byCategory = new Map<StatsCategory, Candidate[]>();
    for (const id of listed) {
      const info = infos.get(id)!;
      const evidence = workEvidence(features.get(id) ?? [], weights);
      const link = relatedTo.get(id);
      const { score, sources } = scorePick(
        {
          content: contentFit(evidence.byType, personTypes),
          neighbours: neighbourFit(opinions.get(id) ?? []),
          following: followingFit(followedBy.get(id) ?? 0),
          related: link?.fit ?? 0,
        },
        quality(info.acclaim),
      );
      if (score < MIN_SCORE || sources.length === 0) continue;

      // Taste is a source only when something about the work can be named (a genre, a person, an
      // era): being a film, to a person who watches films, explains nothing.
      const leading = leadingTraits(evidence.matches);
      const named = sources.filter((source) => source !== 'content' || leading.length > 0);
      if (named.length === 0) continue;
      const reasons: StoredReason[] = [];
      if (named.includes('content')) {
        for (const match of leading) {
          reasons.push({ type: 'trait', trait: { type: match.type, id: match.id } });
        }
      }
      if (link && named.includes('related')) {
        reasons.push({
          type: 'related',
          relation: link.row.relation,
          role: link.row.role,
          mediaId: link.row.lovedId,
          rating: link.row.rating,
        });
      }
      const strongestPerson = evidence.matches
        .filter((m) => PERSON_TYPES.has(m.type))
        .sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1))[0];
      const list = byCategory.get(info.category) ?? [];
      list.push({
        mediaId: id,
        category: info.category,
        score,
        sources: named,
        reasons,
        group: strongestPerson ? keyOf(strongestPerson.type, strongestPerson.id) : null,
      });
      byCategory.set(info.category, list);
    }

    const chosen: StoredPick[] = [];
    for (const category of STATS_CATEGORIES) {
      const list = (byCategory.get(category) ?? []).sort(
        (a, b) => b.score - a.score || (a.mediaId < b.mediaId ? 1 : -1),
      );
      for (const { group: _group, ...pick } of diversify(
        list,
        PICKS_PER_CATEGORY,
        (c) => c.group,
      )) {
        chosen.push(pick);
      }
    }
    return chosen;
  }

  /** Works the person's picks out again if they are out of date; one request at a time does it. */
  async function refreshPicks(userId: string): Promise<void> {
    if (!(await repo.picksAreStale(db, userId))) return;
    await taste.ensureMatches(userId);
    await db.transaction(async (tx) => {
      if (!(await repo.tryLockPicks(tx, userId))) return;
      if (!(await repo.picksAreStale(tx, userId))) return;
      await repo.savePicks(tx, userId, await computePicks(tx, userId));
    });
  }

  // ── Presenting ──────────────────────────────────────────────────────────────

  /**
   * Cards for picks. A reason is about the work and the person's own history (stored) or about
   * other people, which is looked up now and only as the viewer may see them: a person who has
   * since closed their ratings or blocked the viewer is not named, not even counted.
   */
  async function present(
    viewer: Viewer,
    rows: PickRow[],
  ): Promise<Array<{ item: Recommendation; solid: boolean }>> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const personal = rows.filter((row) => !row.sources.includes('popular'));
    const stored = personal.flatMap((row) => row.reasons);

    const [summaries, ownTraits, neighbours, followers] = await Promise.all([
      media.present(rows),
      stored.some((r) => r.type === 'trait') ? taste.traitsOf(viewer.userId) : Promise.resolve([]),
      personal.length > 0
        ? repo.neighbours(db, viewer.userId, SEARCH.neighbours)
        : Promise.resolve([]),
      personal.length > 0 ? repo.followingLovers(db, viewer.userId, ids) : new Map(),
    ]);

    const traitByKey = new Map(ownTraits.map((t) => [keyOf(t.type, t.id), t] as const));
    const wanted = stored.flatMap((r) =>
      r.type === 'trait' && traitByKey.has(keyOf(r.trait.type, r.trait.id))
        ? [traitByKey.get(keyOf(r.trait.type, r.trait.id))!]
        : [],
    );
    const lovedIds = [...new Set(stored.flatMap((r) => (r.type === 'related' ? [r.mediaId] : [])))];
    const sampleIds = [...new Set([...followers.values()].flatMap((f) => f.sample))];
    const [described, lovedWorks, people, neighbourCounts] = await Promise.all([
      wanted.length > 0 ? taste.describe(wanted) : Promise.resolve(new Map<string, TasteTrait>()),
      lovedIds.length > 0 ? media.summariesByIds(lovedIds) : Promise.resolve([] as MediaSummary[]),
      sampleIds.length > 0
        ? social.summariesByIds(sampleIds)
        : Promise.resolve(new Map<string, UserSummary>()),
      repo.lovedCounts(
        db,
        neighbours.map((n) => n.userId),
        personal.map((row) => row.id),
      ),
    ]);
    const lovedById = new Map(lovedWorks.map((work) => [work.id, work] as const));

    return rows.map((row, index) => {
      const reasons: RecommendationReason[] = [];
      const push = (reason: RecommendationReason | null) => {
        if (reason && !reasons.some((r) => r.type === reason.type && r.type !== 'trait')) {
          reasons.push(reason);
        }
      };
      const fromStore = (type: StoredReason['type']) => row.reasons.filter((r) => r.type === type);

      for (const source of row.sources) {
        if (source === 'content') {
          for (const r of fromStore('trait')) {
            if (r.type !== 'trait') continue;
            const trait = described.get(keyOf(r.trait.type, r.trait.id));
            if (trait) reasons.push({ type: 'trait', trait });
          }
        } else if (source === 'related') {
          for (const r of fromStore('related')) {
            if (r.type !== 'related') continue;
            const loved = lovedById.get(r.mediaId);
            if (loved) {
              push({
                type: 'related',
                relation: r.relation,
                role: r.role,
                media: loved,
                rating: r.rating,
              });
            }
          }
        } else if (source === 'neighbours') {
          const count = neighbourCounts.get(row.id) ?? 0;
          if (count > 0) push({ type: 'neighbours', count });
        } else if (source === 'following') {
          push(followingReason(followers.get(row.id), people));
        }
      }
      // What other people thought is worth saying whenever it is true, whatever drove the pick.
      push(followingReason(followers.get(row.id), people));
      const nearby = neighbourCounts.get(row.id) ?? 0;
      if (nearby > 0) push({ type: 'neighbours', count: nearby });
      // A pick that rested on other people and has none left to name (they closed their ratings,
      // blocked the viewer, stopped being followed) is not a pick any more: it would show that
      // someone loved a work whom the viewer may no longer ask about.
      const solid = row.sources.includes('content') || reasons.length > 0;
      if (reasons.length === 0) {
        reasons.push({
          type: 'popular',
          average: ratingAverage(row.rating_count ?? 0, row.rating_sum ?? 0),
          ratings: row.rating_count ?? 0,
        });
      }
      const item: Recommendation = {
        media: summaries[index]!,
        category: row.category,
        ratingAverage: ratingAverage(row.rating_count ?? 0, row.rating_sum ?? 0),
        ratingCount: row.rating_count ?? 0,
        sources: row.sources,
        reasons: reasons.slice(0, RECOMMENDATION_REASONS),
      };
      return { item, solid: solid || row.sources.includes('popular') };
    });
  }

  function followingReason(
    found: { count: number; sample: string[] } | undefined,
    people: Map<string, UserSummary>,
  ): RecommendationReason | null {
    if (!found || found.count === 0) return null;
    return {
      type: 'following',
      count: found.count,
      sample: found.sample.flatMap((id) => (people.has(id) ? [people.get(id)!] : [])),
    };
  }

  return {
    /**
     * The viewer's picks: worked out when they open the page (and kept for a few hours, or
     * until their profile changes), each with the reasons behind it. Below five titles, or when
     * the personal picks run out, the page is filled with what is well rated (`personal` says
     * how many were picked for them).
     */
    async list(
      viewer: Viewer,
      query: { kind?: StatsCategory; limit: number },
    ): Promise<Recommendations> {
      await taste.ensureFresh(viewer.userId);
      const summary = await taste.summaryOf(viewer.userId);
      const titles = summary?.titles ?? 0;
      const ready = titles >= RECOMMENDATION_MIN_TITLES;
      let personal: Recommendation[] = [];
      const taken: string[] = [];
      if (ready) {
        await refreshPicks(viewer.userId);
        const rows = await repo.picks(db, viewer.userId, query.kind, query.limit);
        taken.push(...rows.map((row) => row.id));
        personal = (await present(viewer, rows)).flatMap(({ item, solid }) =>
          solid ? [item] : [],
        );
      }
      const fillers = await repo.fill(
        db,
        viewer.userId,
        query.kind,
        taken,
        query.limit - personal.length,
      );
      return {
        ready,
        need: RECOMMENDATION_MIN_TITLES,
        titles,
        kind: query.kind ?? null,
        personal: personal.length,
        items: [...personal, ...(await present(viewer, fillers)).map(({ item }) => item)],
      };
    },

    /** "Not now", "not for me" or "seen it": the work is never a pick for the viewer again. */
    async setFeedback(
      viewer: Viewer,
      mediaId: string,
      feedback: RecommendationFeedback,
    ): Promise<{ mediaId: string; feedback: RecommendationFeedback }> {
      const work = (await media.classify([mediaId])).get(mediaId);
      if (!work || !TOP_KINDS.has(work.kind)) throw notFound('No such work');
      await repo.setFeedback(db, viewer.userId, mediaId, feedback);
      return { mediaId, feedback };
    },

    /** Brings a hidden work back into play. */
    async clearFeedback(viewer: Viewer, mediaId: string): Promise<void> {
      await repo.clearFeedback(db, viewer.userId, mediaId);
    },

    /** What the viewer hid from their picks, the latest first. */
    async hidden(viewer: Viewer, limit: number): Promise<HiddenPicks> {
      const { total, rows } = await repo.hidden(db, viewer.userId, limit);
      const summaries = await media.present(rows);
      return {
        total,
        items: rows.map((row, index) => ({
          media: summaries[index]!,
          feedback: row.feedback,
          at: row.at,
        })),
      };
    },

    /** Nightly: drops picks nobody has refreshed for two weeks. */
    async maintain(): Promise<{ deleted: number }> {
      return { deleted: await repo.deleteOldPicks(db) };
    },

    /** Works the person's picks out now if they are stale (for tests and for operators). */
    refreshPicks,
  };
}

export type RecommendationsService = ReturnType<typeof createRecommendationsService>;
