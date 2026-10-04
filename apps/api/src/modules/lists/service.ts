import {
  ACTIVITY_PREVIEW_SIZE,
  LIST_MAX_ITEMS,
  LIST_PREVIEW_SIZE,
  LISTS_PER_USER_MAX,
  ListErrorCode,
  ModerationErrorCode,
  ReviewErrorCode,
  type LikeResult,
  type List,
  type ListCreateBody,
  type ListItem,
  type ListItemAddBody,
  type ListItemResult,
  type ListItemUpdateBody,
  type ListSort,
  type ListUpdateBody,
  type ActivityItem,
  type MediaSummary,
  type MyListEntry,
  type Page,
  type PersonSummary,
  type SaveResult,
} from '@rewatch/contracts';
import type { Database, DbExecutor } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { decodeCursor, toPage, type CursorPayload } from '../../lib/cursor';
import { AppError, notFound } from '../../lib/errors';
import { isUuid } from '../../lib/ids';
import { slotKey, type OrderStore, type Placement } from '../../lib/ordering';
import { slugify } from '../../lib/slug';
import { fileUrl } from '../../lib/storage';
import { activityRepository } from '../activity/repository';
import { noticeOf } from '../moderation/notice';
import { moderationRepository } from '../moderation/repository';
import { notificationRepository } from '../notifications/repository';
import type { Viewer } from '../auth/types';
import type { MediaService } from '../media/service';
import type { PeopleService } from '../people/service';
import type { SocialService } from '../social/service';
import type { TrackingService } from '../tracking/service';
import {
  listsRepository as repo,
  type ItemRow,
  type AdditionRequest,
  type ListCursor,
  type ListRow,
  type MyListRow,
} from './repository';

export interface ListsServiceDeps {
  db: Database;
  media: MediaService;
  people: PeopleService;
  social: SocialService;
  tracking: TrackingService;
}

const listNotFound = () => notFound('No such list');
const itemNotFound = () => notFound('That is not in this list');

const invalidPlacement = (message: string) =>
  new AppError(400, ListErrorCode.InvalidPlacement, message, {
    fields: [{ path: 'body', message }],
  });

/** The edit was made on an older version of the list than the one stored. */
function checkVersion(current: number, expected: number | undefined): void {
  if (expected !== undefined && expected !== current) {
    throw new AppError(
      409,
      ListErrorCode.VersionConflict,
      'This list changed since you opened it',
      {
        currentVersion: current,
      },
    );
  }
}

/** The order keys of one list's items, for the shared placement logic. */
const listOrder = (db: DbExecutor, listId: string): OrderStore => ({
  name: 'this list',
  keyOf: async (itemId) => (await repo.findItem(db, listId, itemId))?.position,
  edgeKey: (edge, exclude) => repo.edgeKey(db, listId, edge, exclude),
  neighbourKey: (key, side, exclude) => repo.neighbourKey(db, listId, key, side, exclude),
  renumber: async (keys) => {
    const ids = await repo.idsInOrder(db, listId);
    await repo.setPositions(db, listId, ids, keys(ids.length));
  },
});

/** Titles become `/@owner/lists/<slug>`; a title with nothing usable in it is just "list". */
const slugBase = (title: string) => slugify(title) || 'list';

/** The first of `base`, `base-2`, `base-3` … that the owner has not used. */
function freeSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function decodeListCursor(cursor: string | undefined, sort: ListSort): ListCursor | null {
  if (!cursor) return null;
  const keys = sort === 'popular' ? ['l', 'at', 'id'] : ['at', 'id'];
  return decodeCursor(cursor, keys, (c) => {
    if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
    if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
    if (sort === 'popular') {
      if (typeof c.l !== 'number' || !Number.isInteger(c.l) || c.l < 0) throw new Error('l');
      return { likes: c.l, at: c.at, id: c.id };
    }
    return { at: c.at, id: c.id };
  });
}

function decodeTimeCursor(cursor: string | undefined): { at: string; id: string } | null {
  return cursor
    ? decodeCursor(cursor, ['at', 'id'], (c) => {
        if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) throw new Error('at');
        if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
        return { at: c.at, id: c.id };
      })
    : null;
}

export function createListsService({ db, media, people, social, tracking }: ListsServiceDeps) {
  /** Turns rows into lists, with the works their cards preview. */
  async function present(rows: ListRow[]): Promise<List[]> {
    if (rows.length === 0) return [];
    const previews = await repo.previews(
      db,
      rows.map((row) => row.id),
      LIST_PREVIEW_SIZE,
    );
    const summaries = new Map(
      (await media.summariesByIds([...new Set([...previews.values()].flat())])).map((item) => [
        item.id,
        item,
      ]),
    );
    // Only its owner ever reads a moderated list: with a notice, and no description once removed.
    const notices = await moderationRepository.notices(
      db,
      'list',
      rows.filter((row) => row.moderation_state !== 'visible').map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      owner: {
        id: row.owner_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: fileUrl(row.avatar_key),
      },
      title: row.title,
      description: row.moderation_state === 'removed' ? null : row.description,
      visibility: row.visibility,
      isRanked: row.is_ranked,
      coverMediaId: row.cover_media_id,
      itemCount: row.item_count,
      likeCount: row.like_count,
      saveCount: row.save_count,
      commentCount: row.comment_count,
      likedByMe: row.liked_by_me,
      savedByMe: row.saved_by_me,
      version: row.version,
      preview: (previews.get(row.id) ?? []).flatMap((id) => {
        const summary = summaries.get(id);
        return summary ? [summary] : [];
      }),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      moderation: noticeOf(row.moderation_state, notices.get(row.id)),
    }));
  }

  /** Items with their work or person. Rows whose subject has gone are left out. */
  async function presentItems(rows: ItemRow[]): Promise<ListItem[]> {
    if (rows.length === 0) return [];
    const mediaIds = rows.flatMap((row) => (row.media_id ? [row.media_id] : []));
    const personIds = rows.flatMap((row) => (row.person_id ? [row.person_id] : []));
    const works = new Map<string, MediaSummary>(
      (await media.summariesByIds(mediaIds)).map((item) => [item.id, item]),
    );
    const persons: Map<string, PersonSummary> =
      personIds.length > 0 ? await people.summariesByIds(personIds) : new Map();
    return rows.flatMap((row) => {
      const work = row.media_id ? (works.get(row.media_id) ?? null) : null;
      const person = row.person_id ? (persons.get(row.person_id) ?? null) : null;
      if (!work && !person) return [];
      return [
        {
          id: row.id,
          rank: row.rank,
          media: work,
          person,
          note: row.note,
          addedAt: new Date(row.added_at).toISOString(),
        },
      ];
    });
  }

  async function get(viewer: Viewer | null, id: string): Promise<List> {
    const row = await repo.find(db, viewer?.userId ?? null, id);
    const [list] = row ? await present([row]) : [];
    if (!list) throw listNotFound();
    return list;
  }

  async function itemResult(
    listId: string,
    itemId: string,
    state: { version: number; item_count: number },
  ): Promise<ListItemResult> {
    const row = await repo.itemRow(db, listId, itemId);
    const [item] = row ? await presentItems([row]) : [];
    if (!item) throw itemNotFound();
    return { item, version: state.version, itemCount: state.item_count };
  }

  /**
   * The owner's list, locked for a change; a stale `version` is a conflict. A
   * list moderators acted on cannot be edited (only deleted), so it cannot be
   * reworked back into view.
   */
  async function lockForEdit(
    tx: DbExecutor,
    viewer: Viewer,
    id: string,
    version?: number,
    options: { allowModerated?: boolean } = {},
  ) {
    const own = await repo.lockOwn(tx, viewer.userId, id);
    if (!own) throw listNotFound();
    if (own.moderation_state !== 'visible' && !options.allowModerated) {
      throw new AppError(
        409,
        ModerationErrorCode.ContentModerated,
        'Moderators acted on this list, so it cannot be edited. You can delete it.',
      );
    }
    checkVersion(own.version, version);
    return own;
  }

  async function listPage(
    rows: ListRow[],
    query: { sort: ListSort; limit: number },
  ): Promise<Page<List>> {
    const page = toPage(
      rows,
      query.limit,
      (row) => row,
      (row): CursorPayload =>
        query.sort === 'popular'
          ? { l: row.like_count, at: row.created_at, id: row.id }
          : { at: row.created_at, id: row.id },
    );
    return { items: await present(page.items), nextCursor: page.nextCursor };
  }

  return {
    get,

    async getBySlug(viewer: Viewer | null, username: string, slug: string): Promise<List> {
      const row = await repo.findBySlug(db, viewer?.userId ?? null, username, slug);
      const [list] = row ? await present([row]) : [];
      if (!list) throw listNotFound();
      return list;
    },

    /** These lists as the viewer may see them (missing from the map: gone or hidden from them). */
    async byIds(viewer: Viewer | null, ids: string[]): Promise<Map<string, List>> {
      const rows = await repo.findMany(db, viewer?.userId ?? null, ids);
      return new Map((await present(rows)).map((list) => [list.id, list]));
    },

    /** For "added to a list" activities: how many were added, and the latest few. */
    async additions(
      requests: AdditionRequest[],
    ): Promise<Map<string, { count: number; items: ActivityItem[] }>> {
      const { counts, items } = await repo.additions(db, requests, ACTIVITY_PREVIEW_SIZE);
      const rows = [...items.values()].flat();
      const works = new Map(
        (
          await media.summariesByIds(rows.flatMap((row) => (row.media_id ? [row.media_id] : [])))
        ).map((item) => [item.id, item]),
      );
      const persons = await people.summariesByIds(
        rows.flatMap((row) => (row.person_id ? [row.person_id] : [])),
      );
      return new Map(
        requests.flatMap((request) => {
          const count = counts.get(request.activityId);
          if (!count) return [];
          const shown = (items.get(request.activityId) ?? []).flatMap((row) => {
            const work = row.media_id ? (works.get(row.media_id) ?? null) : null;
            const person = row.person_id ? (persons.get(row.person_id) ?? null) : null;
            return work || person ? [{ media: work, person }] : [];
          });
          return [[request.activityId, { count, items: shown }] as const];
        }),
      );
    },

    /** The list, if the viewer may open it (used before liking, saving and commenting). */
    visibleStub: (viewerId: string | null, id: string) => repo.visibleStub(db, viewerId, id),

    async create(viewer: Viewer, body: ListCreateBody): Promise<List> {
      const visibility =
        body.visibility ?? (await social.getSettings(viewer.userId)).defaultListVisibility;
      const base = slugBase(body.title);
      for (let attempt = 0; ; attempt += 1) {
        try {
          const id = await db.transaction(async (tx) => {
            await repo.lockOwner(tx, viewer.userId);
            if ((await repo.countOwned(tx, viewer.userId)) >= LISTS_PER_USER_MAX) {
              throw new AppError(
                409,
                ListErrorCode.TooManyLists,
                `You can have up to ${LISTS_PER_USER_MAX} lists. Delete one to make another.`,
              );
            }
            const taken = await repo.slugsStartingWith(tx, viewer.userId, base);
            const created = await repo.insert(tx, {
              ownerId: viewer.userId,
              slug: freeSlug(base, taken),
              title: body.title,
              description: body.description ?? null,
              visibility,
              isRanked: body.isRanked ?? false,
            });
            if (visibility === 'public') {
              await activityRepository.listCreated(tx, viewer.userId, created);
            }
            return created;
          });
          return await get(viewer, id);
        } catch (error) {
          // Two lists created at once with the same title: the loser picks the next free slug.
          if (attempt < 5 && isUniqueViolation(error, 'lists_owner_slug_uniq')) continue;
          throw error;
        }
      }
    },

    /**
     * Edits a list you own. Send the `version` you loaded to refuse the edit
     * if the list has changed since (409 `version_conflict`).
     */
    async update(viewer: Viewer, id: string, body: ListUpdateBody): Promise<List> {
      await db.transaction(async (tx) => {
        const own = await lockForEdit(tx, viewer, id, body.version);
        if (body.coverMediaId && !(await repo.hasMedia(tx, id, body.coverMediaId))) {
          throw new AppError(
            400,
            ListErrorCode.InvalidCover,
            'The cover must be a work in the list',
            {
              fields: [{ path: 'body.coverMediaId', message: 'Choose one of the list’s works' }],
            },
          );
        }
        await repo.update(tx, id, {
          title: body.title,
          description: body.description,
          visibility: body.visibility,
          isRanked: body.isRanked,
          coverMediaId: body.coverMediaId,
        });
        // A list becoming public is the moment others can find it (once per list).
        if (body.visibility === 'public' && own.visibility !== 'public') {
          await activityRepository.listCreated(tx, viewer.userId, id);
        }
      });
      return get(viewer, id);
    },

    /** Deletes the list for good: its items, likes, saves and comments go with it. */
    async remove(viewer: Viewer, id: string): Promise<void> {
      await db.transaction(async (tx) => {
        await lockForEdit(tx, viewer, id, undefined, { allowModerated: true });
        await repo.delete(tx, id);
        await activityRepository.removeBySubject(tx, id);
        await notificationRepository.removeBySubject(tx, id);
      });
    },

    // ── Items ────────────────────────────────────────────────────────────────

    /** Items in the owner's order. */
    async items(
      viewer: Viewer | null,
      id: string,
      query: { limit: number; cursor?: string },
    ): Promise<Page<ListItem>> {
      if (!(await repo.visibleStub(db, viewer?.userId ?? null, id))) throw listNotFound();
      const after = query.cursor
        ? decodeCursor(query.cursor, ['p', 'id'], (c) => {
            if (typeof c.p !== 'string' || !/^[0-9A-Za-z]{1,64}$/.test(c.p)) throw new Error('p');
            if (typeof c.id !== 'string' || !isUuid(c.id)) throw new Error('id');
            return { position: c.p, id: c.id };
          })
        : null;
      const rows = await repo.pageItems(db, id, { after, limit: query.limit });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row) => ({ p: row.position, id: row.id }),
      );
      return { items: await presentItems(page.items), nextCursor: page.nextCursor };
    },

    /**
     * Adds a work or a person. Each can be in a list once (409 `already_in_list`);
     * it goes to the end unless a place is asked for.
     */
    async addItem(viewer: Viewer, id: string, body: ListItemAddBody): Promise<ListItemResult> {
      const subject = body.mediaId ? { mediaId: body.mediaId } : { personId: body.personId! };
      if (subject.mediaId) await tracking.infoOf(db, subject.mediaId);
      else if (!(await people.summariesByIds([subject.personId!])).has(subject.personId!)) {
        throw notFound('No such person');
      }
      const placement: Placement = { after: body.after, before: body.before, to: body.to };
      const { itemId, state } = await db.transaction(async (tx) => {
        const own = await lockForEdit(tx, viewer, id, body.version);
        const existing = await repo.findItemOf(tx, id, subject);
        if (existing) {
          throw new AppError(
            409,
            ListErrorCode.AlreadyInList,
            body.mediaId ? 'That is already in this list' : 'That person is already in this list',
            { itemId: existing },
          );
        }
        if (own.item_count >= LIST_MAX_ITEMS) {
          throw new AppError(
            409,
            ListErrorCode.ListFull,
            `A list holds up to ${LIST_MAX_ITEMS} items.`,
          );
        }
        const position = await slotKey(listOrder(tx, id), placement, undefined, invalidPlacement);
        const created = await repo.insertItem(tx, {
          listId: id,
          mediaId: subject.mediaId ?? null,
          personId: subject.personId ?? null,
          position,
          note: body.note ?? null,
          addedBy: viewer.userId,
        });
        // Only a public list's additions are news; a private draft is not narrated.
        if (own.visibility === 'public')
          await activityRepository.listAddition(tx, viewer.userId, id);
        return { itemId: created, state: await repo.touch(tx, id, 1) };
      });
      return itemResult(id, itemId, state);
    },

    /** Moves an item (next to a neighbour, or to an end) and/or edits its note. */
    async updateItem(
      viewer: Viewer,
      id: string,
      itemId: string,
      body: ListItemUpdateBody,
    ): Promise<ListItemResult> {
      const state = await db.transaction(async (tx) => {
        await lockForEdit(tx, viewer, id, body.version);
        if (!(await repo.findItem(tx, id, itemId))) throw itemNotFound();
        const moving =
          body.to !== undefined || body.after !== undefined || body.before !== undefined;
        const position = moving
          ? await slotKey(
              listOrder(tx, id),
              { after: body.after, before: body.before, to: body.to },
              itemId,
              invalidPlacement,
            )
          : undefined;
        await repo.updateItem(tx, itemId, { position, note: body.note });
        return repo.touch(tx, id, 0);
      });
      return itemResult(id, itemId, state);
    },

    /** Idempotent: removing what is not there changes nothing. Returns the list's current counters. */
    async removeItem(viewer: Viewer, id: string, itemId: string): Promise<void> {
      await db.transaction(async (tx) => {
        await lockForEdit(tx, viewer, id);
        const removed = await repo.deleteItem(tx, id, itemId);
        if (!removed) return;
        if (removed.media_id) await repo.clearCover(tx, id, removed.media_id);
        await repo.touch(tx, id, -1);
      });
    },

    // ── Likes and saves ──────────────────────────────────────────────────────

    /** Idempotent. You cannot like your own list. */
    async like(viewer: Viewer, id: string): Promise<LikeResult> {
      const stub = await repo.visibleStub(db, viewer.userId, id);
      if (!stub) throw listNotFound();
      if (stub.owner_id === viewer.userId) {
        throw new AppError(400, ReviewErrorCode.OwnContent, 'You cannot like your own list');
      }
      const { likeCount } = await db.transaction(async (tx) => {
        const result = await repo.addLike(tx, id, viewer.userId);
        if (result.added) {
          await notificationRepository.listLiked(tx, viewer.userId, id, stub.owner_id);
        }
        return result;
      });
      return { liked: true, likeCount };
    },

    /** Idempotent. Works even if the owner has since blocked you or made the list private. */
    async unlike(viewer: Viewer, id: string): Promise<LikeResult> {
      const result = await db.transaction(async (tx) => {
        const removed = await repo.removeLike(tx, id, viewer.userId);
        if (removed) await notificationRepository.listUnliked(tx, viewer.userId, id);
        return removed;
      });
      if (!result) throw listNotFound();
      return { liked: false, likeCount: result.likeCount };
    },

    /** Idempotent. Saving bookmarks someone else's list for you. */
    async save(viewer: Viewer, id: string): Promise<SaveResult> {
      const stub = await repo.visibleStub(db, viewer.userId, id);
      if (!stub) throw listNotFound();
      if (stub.owner_id === viewer.userId) {
        throw new AppError(400, ReviewErrorCode.OwnContent, 'You cannot save your own list');
      }
      const { saveCount } = await db.transaction(async (tx) => {
        const result = await repo.addSave(tx, id, viewer.userId);
        if (result.added) {
          await notificationRepository.listSaved(tx, viewer.userId, id, stub.owner_id);
        }
        return result;
      });
      return { saved: true, saveCount };
    },

    async unsave(viewer: Viewer, id: string): Promise<SaveResult> {
      const result = await db.transaction(async (tx) => {
        const removed = await repo.removeSave(tx, id, viewer.userId);
        if (removed) await notificationRepository.listUnsaved(tx, viewer.userId, id);
        return removed;
      });
      if (!result) throw listNotFound();
      return { saved: false, saveCount: result.saveCount };
    },

    // ── Lists of lists ───────────────────────────────────────────────────────

    /** A user's lists: all of them for the owner, the public ones for anyone their profile lets in. */
    async forUser(
      viewer: Viewer | null,
      username: string,
      query: { sort: ListSort; limit: number; cursor?: string },
    ): Promise<Page<List>> {
      const { owner } = await social.sectionOwner(viewer?.userId ?? null, username, 'lists');
      const rows = await repo.pageForOwner(db, viewer?.userId ?? null, owner.id, {
        sort: query.sort,
        after: decodeListCursor(query.cursor, query.sort),
        limit: query.limit,
      });
      return listPage(rows, query);
    },

    /** Public lists that contain a work. */
    async forMedia(
      viewer: Viewer | null,
      mediaId: string,
      query: { sort: ListSort; limit: number; cursor?: string },
    ): Promise<Page<List>> {
      await tracking.infoOf(db, mediaId);
      const rows = await repo.pageForMedia(db, viewer?.userId ?? null, mediaId, {
        sort: query.sort,
        after: decodeListCursor(query.cursor, query.sort),
        limit: query.limit,
      });
      return listPage(rows, query);
    },

    /** Lists you saved, newest save first (those you can no longer open drop out). */
    async saved(viewer: Viewer, query: { limit: number; cursor?: string }): Promise<Page<List>> {
      const rows = await repo.pageSaved(db, viewer.userId, {
        after: decodeTimeCursor(query.cursor),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row) => row,
        (row): CursorPayload => ({
          at: row.saved_at,
          id: row.id,
        }),
      );
      return { items: await present(page.items), nextCursor: page.nextCursor };
    },

    /** Your lists, most recently changed first; with `mediaId`, each says which item holds that work. */
    async mine(
      viewer: Viewer,
      query: { mediaId?: string; limit: number; cursor?: string },
    ): Promise<Page<MyListEntry>> {
      if (query.mediaId) await tracking.infoOf(db, query.mediaId);
      const rows = await repo.pageMine(db, viewer.userId, {
        mediaId: query.mediaId ?? null,
        after: decodeTimeCursor(query.cursor),
        limit: query.limit,
      });
      const page = toPage(
        rows,
        query.limit,
        (row: MyListRow) => row,
        (row): CursorPayload => ({
          at: row.sort_at,
          id: row.id,
        }),
      );
      const lists = await present(page.items);
      const byId = new Map(page.items.map((row) => [row.id, row.item_id]));
      return {
        items: lists.map((list) => ({ list, itemId: byId.get(list.id) ?? null })),
        nextCursor: page.nextCursor,
      };
    },

    /** Nightly: repairs counters that drifted; returns how many were wrong. */
    maintain: () => repo.reconcile(db),

    /** Before accounts are erased: their likes, saves and comments leave other lists' counters. */
    releaseUsers: (userIds: string[], tx: DbExecutor) => repo.releaseUsers(tx, userIds),
  };
}

export type ListsService = ReturnType<typeof createListsService>;
