import {
  MOODS,
  MOOD_VOTES_PER_WORK,
  moodBySlug,
  type ExploreKind,
  type Mood,
  type MoodDefinition,
  type MoodKind,
  type MoodList,
  type MoodPage,
  type WorkMoods,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { conflict, forbidden, notFound } from '../../lib/errors';
import type { Viewer } from '../auth/types';
import { ratingAverage } from '../discovery/service';
import type { MediaService } from '../media/service';
import { moodsRepository as repo } from './repository';

export interface MoodsServiceDeps {
  db: Database;
  media: MediaService;
}

/** The kinds of work a screen of films and series may be narrowed to (anime is a format of both). */
const KINDS_OF: Record<ExploreKind, readonly MoodKind[]> = {
  film: ['film'],
  series: ['series'],
  anime: ['film', 'series'],
  album: ['album'],
};

const TAGGABLE: readonly string[] = ['film', 'series', 'album'];

const present = (mood: MoodDefinition): Mood => ({
  slug: mood.slug,
  name: mood.name,
  tagline: mood.tagline,
  appliesTo: [...mood.appliesTo],
});

const unknownMood = () => notFound('No such mood');

export function createMoodsService({ db, media }: MoodsServiceDeps) {
  // The vocabulary is seeded by a migration and never changes while the process runs.
  let ids: Promise<Map<string, number>> | undefined;
  const vocabulary = () => (ids ??= repo.vocabulary(db));

  async function idOf(slug: string): Promise<number> {
    const id = (await vocabulary()).get(slug);
    if (id === undefined || !moodBySlug(slug)) throw unknownMood();
    return id;
  }

  /** The work, if it is a visible film, series or album: only those have moods. */
  async function taggable(mediaId: string): Promise<{ kind: MoodKind } | undefined> {
    const row = (await media.classify([mediaId])).get(mediaId);
    return row && TAGGABLE.includes(row.kind) ? { kind: row.kind as MoodKind } : undefined;
  }

  /** What a work feels like, and what the viewer may do about it. */
  async function forWork(viewer: Viewer | null, mediaId: string): Promise<WorkMoods> {
    const work = await taggable(mediaId);
    if (!work) throw notFound('No such work');
    const [vocab, mine, seen] = await Promise.all([
      vocabulary(),
      viewer ? repo.votesOf(db, viewer.userId, mediaId) : Promise.resolve([] as number[]),
      viewer ? repo.hasSeen(db, viewer.userId, mediaId) : Promise.resolve(false),
    ]);
    const rows = await repo.forWork(db, mediaId, mine);
    const slugOf = new Map([...vocab].map(([slug, id]) => [id, slug] as const));
    const mineSlugs = new Set(mine.flatMap((id) => (slugOf.has(id) ? [slugOf.get(id)!] : [])));
    const shown = rows.flatMap((row) => {
      const mood = moodBySlug(row.slug);
      return mood
        ? [
            {
              slug: row.slug,
              name: mood.name,
              fit: Math.round(row.score * 100),
              votes: row.votes,
              mine: mineSlugs.has(row.slug),
            },
          ]
        : [];
    });
    return {
      items: shown,
      available: MOODS.filter((mood) => mood.appliesTo.includes(work.kind)).map(present),
      canVote: viewer !== null && seen,
      reason: viewer === null ? 'signed_out' : seen ? null : 'not_seen',
      mine: mineSlugs.size,
      limit: MOOD_VOTES_PER_WORK,
    };
  }

  return {
    /** The moods, with how many works are in each (of a kind of work or all). */
    async list(kind?: ExploreKind): Promise<MoodList> {
      const [vocab, counts] = await Promise.all([vocabulary(), repo.counts(db, kind)]);
      const wanted = kind ? KINDS_OF[kind] : undefined;
      return {
        items: MOODS.filter(
          (mood) => !wanted || mood.appliesTo.some((k) => wanted.includes(k)),
        ).map((mood) => ({ ...present(mood), works: counts.get(vocab.get(mood.slug) ?? -1) ?? 0 })),
      };
    },

    /** The works of a mood, the best fit first. */
    async page(
      viewer: Viewer | null,
      slug: string,
      query: { kind?: ExploreKind; seen: 'hide' | 'show'; limit: number; offset: number },
    ): Promise<MoodPage> {
      const definition = moodBySlug(slug);
      if (!definition) throw unknownMood();
      const moodId = await idOf(slug);
      const hidingSeen = viewer !== null && query.seen === 'hide';
      // A mood a kind of work cannot have has no works of that kind (not an error).
      const applies =
        !query.kind || KINDS_OF[query.kind].some((k) => definition.appliesTo.includes(k));
      const rows = applies
        ? await repo.page(db, moodId, {
            kind: query.kind,
            viewerId: viewer?.userId ?? null,
            hideSeen: hidingSeen,
            limit: query.limit,
            offset: query.offset,
          })
        : [];
      const shown = rows.slice(0, query.limit);
      const summaries = await media.present(shown);
      return {
        mood: present(definition),
        kind: query.kind ?? null,
        hidingSeen,
        items: shown.map((row, index) => ({
          media: summaries[index]!,
          fit: Math.round(row.score * 100),
          votes: row.votes,
          ratingAverage: ratingAverage(row.rating_count ?? 0, row.rating_sum ?? 0),
          ratingCount: row.rating_count ?? 0,
        })),
        hasMore: rows.length > query.limit,
      };
    },

    forWork,

    /**
     * Tags a work with a mood. Only people who rated, liked or finished it, only moods the work
     * can have, at most `MOOD_VOTES_PER_WORK` each; tagging twice is the same as once.
     */
    async vote(viewer: Viewer, mediaId: string, slug: string): Promise<WorkMoods> {
      const definition = moodBySlug(slug);
      if (!definition) throw unknownMood();
      const work = await taggable(mediaId);
      if (!work) throw notFound('No such work');
      if (!definition.appliesTo.includes(work.kind)) {
        throw notFound(`${definition.name} is not a mood for this kind of work`);
      }
      const moodId = await idOf(slug);
      await db.transaction(async (tx: DbExecutor) => {
        await repo.lockPair(tx, mediaId, moodId);
        if (!(await repo.hasSeen(tx, viewer.userId, mediaId))) {
          throw forbidden('Rate, like or finish it before saying how it feels');
        }
        if (await repo.addVote(tx, viewer.userId, mediaId, moodId)) {
          if ((await repo.countVotesBy(tx, viewer.userId, mediaId)) > MOOD_VOTES_PER_WORK) {
            throw conflict(
              'too_many_moods',
              `You can tag a work with at most ${MOOD_VOTES_PER_WORK} moods`,
            );
          }
          await repo.recountPair(tx, mediaId, moodId);
        }
      });
      return forWork(viewer, mediaId);
    },

    /** Takes the viewer's tag off; removing one that is not there is the same as having removed it. */
    async unvote(viewer: Viewer, mediaId: string, slug: string): Promise<WorkMoods> {
      if (!moodBySlug(slug)) throw unknownMood();
      const work = await taggable(mediaId);
      if (!work) throw notFound('No such work');
      const moodId = await idOf(slug);
      await db.transaction(async (tx: DbExecutor) => {
        await repo.lockPair(tx, mediaId, moodId);
        if (await repo.removeVote(tx, viewer.userId, mediaId, moodId)) {
          await repo.recountPair(tx, mediaId, moodId);
        }
      });
      return forWork(viewer, mediaId);
    },

    /**
     * Hourly: works' moods from their genres (what changed only) and every vote counted afresh
     * (what drifted, or whose voter was banned, only).
     */
    async refresh(): Promise<{ derived: number; votes: number }> {
      return db.transaction(async (tx) => ({
        derived: await repo.derive(tx),
        votes: await repo.reconcileVotes(tx),
      }));
    },

    /** Before accounts are erased: their tags go and the works' counts follow. */
    releaseUsers: (userIds: string[], tx: DbExecutor) => repo.releaseUsers(tx, userIds),
  };
}

export type MoodsService = ReturnType<typeof createMoodsService>;
