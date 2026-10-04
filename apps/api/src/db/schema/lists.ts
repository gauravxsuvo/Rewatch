import {
  LIST_DESCRIPTION_MAX,
  LIST_NOTE_MAX,
  LIST_TITLE_MAX,
  LIST_VISIBILITIES,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { media, people } from './catalog';
import { MODERATION_STATES, oneOf, primaryId, timestamps, timestamptz, tsvector } from './columns';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/**
 * A curated collection of works and people (ADR-031). `visibility`: `public`
 * lists show on the owner's profile and under their works; `unlisted` ones are
 * reachable by link only; `private` ones are the owner's. The `slug` is fixed
 * at creation. `version` is bumped by every change to the list or its items
 * (optimistic concurrency); `edited_at` is when that last happened. Deleting a
 * list removes it for good (items, likes, saves and comments cascade).
 */
export const lists = pgTable(
  'lists',
  {
    id: primaryId(),
    ownerId: userRef(),
    slug: text().notNull(),
    title: text().notNull(),
    description: text(),
    visibility: text().$type<(typeof LIST_VISIBILITIES)[number]>().notNull().default('public'),
    isRanked: boolean().notNull().default(false),
    /** One of the list's works; null means "the first one". */
    coverMediaId: uuid().references(() => media.id, { onDelete: 'set null' }),
    itemCount: integer().notNull().default(0),
    likeCount: integer().notNull().default(0),
    saveCount: integer().notNull().default(0),
    commentCount: integer().notNull().default(0),
    version: integer().notNull().default(1),
    /** Accent- and case-insensitive: the title weighs more than the description. */
    searchVector: tsvector()
      .notNull()
      .generatedAlwaysAs(
        sql.raw(
          `setweight(to_tsvector('simple', immutable_unaccent(coalesce(title, ''))), 'A') || ` +
            `setweight(to_tsvector('simple', immutable_unaccent(coalesce(description, ''))), 'B')`,
        ),
      ),
    moderationState: text()
      .$type<(typeof MODERATION_STATES)[number]>()
      .notNull()
      .default('visible'),
    editedAt: timestamptz(),
    ...timestamps(),
  },
  (t) => {
    const shown = sql`${t.moderationState} = 'visible'`;
    // Only public, unmoderated lists are searched (unlisted ones are for people with the link).
    const searchable = sql`${t.visibility} = 'public' AND ${t.moderationState} = 'visible'`;
    return [
      index('lists_search_vector_idx').using('gin', t.searchVector).where(searchable),
      index('lists_title_trgm_idx')
        .using('gin', sql`immutable_unaccent(lower(${t.title})) gin_trgm_ops`)
        .where(searchable),
      // Popular lists (Explore) without sorting every public list.
      index('lists_popular_idx')
        .on(t.likeCount.desc(), t.createdAt.desc(), t.id.desc())
        .where(searchable),
      uniqueIndex('lists_owner_slug_uniq').on(t.ownerId, t.slug),
      index('lists_moderated_idx')
        .on(t.id)
        .where(sql`${t.moderationState} <> 'visible'`),
      index('lists_owner_recent_idx').on(t.ownerId, t.createdAt.desc(), t.id.desc()).where(shown),
      index('lists_owner_popular_idx')
        .on(t.ownerId, t.likeCount.desc(), t.createdAt.desc(), t.id.desc())
        .where(shown),
      check('lists_visibility_check', oneOf(t.visibility, LIST_VISIBILITIES)),
      check('lists_moderation_check', oneOf(t.moderationState, MODERATION_STATES)),
      check(
        'lists_slug_check',
        sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.slug}) <= 120`,
      ),
      check(
        'lists_title_check',
        sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(LIST_TITLE_MAX))}`,
      ),
      check(
        'lists_description_check',
        sql`char_length(${t.description}) BETWEEN 1 AND ${sql.raw(String(LIST_DESCRIPTION_MAX))}`,
      ),
      check(
        'lists_counts_check',
        sql`${t.itemCount} >= 0 AND ${t.likeCount} >= 0 AND ${t.saveCount} >= 0
          AND ${t.commentCount} >= 0 AND ${t.version} >= 1`,
      ),
    ];
  },
);

/**
 * An entry of a list: a work or a person, never both. `position` is a
 * fractional-index key (ADR-016) compared bytewise: the column is
 * `COLLATE "C"` (set in migration `0006_lists.sql`), so `ORDER BY position` is
 * the order. A work (or person) can be in a list once. `added_by` is the
 * owner today; collaborators will make it matter.
 */
export const listItems = pgTable(
  'list_items',
  {
    id: primaryId(),
    listId: uuid()
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    mediaId: uuid().references(() => media.id, { onDelete: 'restrict' }),
    personId: uuid().references(() => people.id, { onDelete: 'restrict' }),
    position: text().notNull(),
    note: text(),
    addedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('list_items_list_media_uniq')
      .on(t.listId, t.mediaId)
      .where(sql`${t.mediaId} IS NOT NULL`),
    uniqueIndex('list_items_list_person_uniq')
      .on(t.listId, t.personId)
      .where(sql`${t.personId} IS NOT NULL`),
    index('list_items_position_idx').on(t.listId, t.position, t.id),
    // "Lists containing this".
    index('list_items_media_idx')
      .on(t.mediaId, t.listId)
      .where(sql`${t.mediaId} IS NOT NULL`),
    index('list_items_person_idx')
      .on(t.personId, t.listId)
      .where(sql`${t.personId} IS NOT NULL`),
    check('list_items_subject_check', sql`num_nonnulls(${t.mediaId}, ${t.personId}) = 1`),
    check('list_items_position_check', sql`${t.position} ~ '^[0-9A-Za-z]{1,64}$'`),
    check(
      'list_items_note_check',
      sql`char_length(${t.note}) BETWEEN 1 AND ${sql.raw(String(LIST_NOTE_MAX))}`,
    ),
  ],
);

export const listLikes = pgTable(
  'list_likes',
  {
    listId: uuid()
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    userId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.listId, t.userId] }),
    index('list_likes_user_idx').on(t.userId, t.createdAt.desc()),
  ],
);

/** Lists a user bookmarked: private to them, counted on the list. */
export const listSaves = pgTable(
  'list_saves',
  {
    listId: uuid()
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    userId: userRef(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.listId, t.userId] }),
    index('list_saves_user_idx').on(t.userId, t.createdAt.desc(), t.listId.desc()),
  ],
);

export type ListRow = typeof lists.$inferSelect;
export type ListItemRow = typeof listItems.$inferSelect;
