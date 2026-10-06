import {
  CATALOG_PROVIDERS,
  CATALOG_REQUEST_STATUSES,
  CONTENT_RATINGS,
  CREDIT_ROLES,
  GENRE_TYPES,
  IMPORTABLE_KINDS,
  MEDIA_KINDS,
  MEDIA_STATUSES,
  PERSON_KINDS,
  RELATION_TYPES,
  type ContentRating,
  type CreditRole,
  type GenreType,
  type MediaKind,
  type MediaStatus,
  type PersonKind,
  type RelationType,
} from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { oneOf, primaryId, timestamps, timestamptz, tsvector } from './columns';

/**
 * Lookup of structural kinds. Kind-specific behaviour is data here, not code
 * branches: hierarchy (`parent_kind`), addressing, allowed tracking statuses.
 * Rows are seeded by migration `0002_catalog.sql`.
 */
export const mediaKinds = pgTable(
  'media_kinds',
  {
    code: text().$type<MediaKind>().primaryKey(),
    label: text().notNull(),
    labelPlural: text().notNull(),
    /** Required parent kind (season → series); NULL for top-level kinds. */
    parentKind: text()
      .$type<MediaKind>()
      .references((): AnyPgColumn => mediaKinds.code),
    /** `slug`: own page (`/film/arrival`); `position`: addressed under the parent (`/season/1`). */
    addressedBy: text().$type<'slug' | 'position'>().notNull(),
    /** Appears as a standalone item in catalog listings. */
    isTopLevel: boolean().notNull(),
    /** Statuses a user may give this kind when tracking (Phase 5). */
    allowedStatuses: text().array().notNull(),
    /** Progress is derived from children (series, season). */
    tracksProgress: boolean().notNull(),
    consumptionVerb: text().notNull(),
    sortOrder: smallint().notNull(),
  },
  (t) => [
    check('media_kinds_code_check', oneOf(t.code, MEDIA_KINDS)),
    check('media_kinds_addressed_by_check', oneOf(t.addressedBy, ['slug', 'position'])),
    check(
      'media_kinds_consumption_verb_check',
      oneOf(t.consumptionVerb, ['watch', 'listen', 'read', 'play']),
    ),
  ],
);

/** Accent- and case-insensitive weighted title vector (see `immutable_unaccent`). */
const titleVector = (title: string, original: string) =>
  sql.raw(
    `setweight(to_tsvector('simple', immutable_unaccent(coalesce(${title}, ''))), 'A') || ` +
      `setweight(to_tsvector('simple', immutable_unaccent(coalesce(${original}, ''))), 'B')`,
  );

/** Every consumable work, of every kind (ADR-005). Written only by the catalog importer. */
export const media = pgTable(
  'media',
  {
    id: primaryId(),
    kind: text()
      .$type<MediaKind>()
      .notNull()
      .references(() => mediaKinds.code),
    parentId: uuid().references((): AnyPgColumn => media.id, { onDelete: 'restrict' }),
    /** Season / episode / track number within the parent (0 = specials). */
    position: integer(),
    /** Albums only; NULL means disc 1. */
    discNumber: smallint(),
    /** Stable public identifier for slug-addressed kinds; assigned once, never changed. */
    slug: text(),
    title: text().notNull(),
    originalTitle: text(),
    sortTitle: text(),
    overview: text(),
    tagline: text(),
    releaseDate: date(),
    /** Kept even when the exact date is unknown. */
    releaseYear: smallint(),
    endDate: date(),
    runtimeMinutes: integer(),
    durationMs: integer(),
    status: text().$type<MediaStatus>(),
    /** ISO 639-1. */
    originalLanguage: text(),
    /** ISO 3166-1 alpha-2. */
    countries: text().array().notNull().default([]),
    posterUrl: text(),
    backdropUrl: text(),
    /** Rare kind-specific extras (network, album type…): strings, numbers, booleans only. */
    attributes: jsonb().$type<Record<string, string | number | boolean>>().notNull().default({}),
    /** Number of direct children (maintained by the importer). */
    childCount: integer().notNull().default(0),
    searchVector: tsvector().notNull().generatedAlwaysAs(titleVector('title', 'original_title')),
    isAdult: boolean().notNull().default(false),
    /** The age certification (film or television scale), when the provider gave one. */
    contentRating: text().$type<ContentRating>(),
    /** Lyrics of an album or track: true explicit, false known clean, NULL not known (or not music). */
    explicit: boolean(),
    /** Duplicate found after the fact: readers follow this redirect. */
    mergedIntoId: uuid().references((): AnyPgColumn => media.id, { onDelete: 'set null' }),
    metadataRefreshedAt: timestamptz(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('media_kind_slug_key')
      .on(t.kind, t.slug)
      .where(sql`${t.slug} IS NOT NULL`),
    // No duplicate S1E1 / disc 1 track 3. Also serves children listing order.
    uniqueIndex('media_children_key')
      .on(t.parentId, sql`coalesce(${t.discNumber}, 1)`, t.position)
      .where(sql`${t.parentId} IS NOT NULL`),
    // Catalog browse order ("newest first"); same expression as RELEASE_SORT in modules/media.
    index('media_catalog_idx')
      .on(
        t.kind,
        sql`coalesce(${t.releaseDate}, make_date(${t.releaseYear}, 1, 1), '0001-01-01'::date) DESC`,
        sql`${t.id} DESC`,
      )
      .where(sql`${t.parentId} IS NULL AND ${t.mergedIntoId} IS NULL`),
    index('media_search_vector_idx').using('gin', t.searchVector),
    // The language, age and lyrics filters of browsing and searching (partial: most rows have no rating).
    index('media_language_idx')
      .on(t.originalLanguage, t.kind)
      .where(sql`${t.parentId} IS NULL AND ${t.originalLanguage} IS NOT NULL`),
    index('media_content_rating_idx')
      .on(t.contentRating, t.kind)
      .where(sql`${t.contentRating} IS NOT NULL`),
    index('media_explicit_idx')
      .on(t.explicit, t.kind)
      .where(sql`${t.explicit} IS NOT NULL`),
    // A film found again by its title with the case, accents and punctuation set aside (the importer's match).
    index('media_film_title_key_idx')
      .on(sql`regexp_replace(lower(immutable_unaccent(${t.title})), '[^a-z0-9]+', '', 'g')`)
      .where(sql`${t.kind} = 'film' AND ${t.parentId} IS NULL`),
    index('media_film_original_title_key_idx')
      .on(sql`regexp_replace(lower(immutable_unaccent(${t.originalTitle})), '[^a-z0-9]+', '', 'g')`)
      .where(sql`${t.kind} = 'film' AND ${t.parentId} IS NULL AND ${t.originalTitle} IS NOT NULL`),
    index('media_title_trgm_idx').using(
      'gin',
      sql`immutable_unaccent(lower(${t.title})) gin_trgm_ops`,
    ),
    index('media_merged_into_idx')
      .on(t.mergedIntoId)
      .where(sql`${t.mergedIntoId} IS NOT NULL`),
    index('media_refresh_idx')
      .on(t.metadataRefreshedAt)
      .where(sql`${t.parentId} IS NULL`),
    check('media_position_check', sql`(${t.parentId} IS NULL) = (${t.position} IS NULL)`),
    check('media_position_range_check', sql`${t.position} >= 0`),
    check('media_disc_number_check', sql`${t.discNumber} BETWEEN 1 AND 99`),
    check(
      'media_slug_check',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.slug}) <= 120`,
    ),
    check('media_title_check', sql`char_length(${t.title}) BETWEEN 1 AND 500`),
    check('media_original_title_check', sql`char_length(${t.originalTitle}) <= 500`),
    check('media_overview_check', sql`char_length(${t.overview}) <= 10000`),
    check('media_tagline_check', sql`char_length(${t.tagline}) <= 500`),
    check('media_release_year_check', sql`${t.releaseYear} BETWEEN 1800 AND 2200`),
    check('media_runtime_check', sql`${t.runtimeMinutes} > 0 AND ${t.durationMs} > 0`),
    check('media_status_check', oneOf(t.status, MEDIA_STATUSES)),
    check('media_language_check', sql`${t.originalLanguage} ~ '^[a-z]{2,3}$'`),
    check('media_content_rating_check', oneOf(t.contentRating, CONTENT_RATINGS)),
    check('media_attributes_check', sql`jsonb_typeof(${t.attributes}) = 'object'`),
    check('media_merged_into_check', sql`${t.mergedIntoId} <> ${t.id}`),
  ],
);

/** Genres, formats (anime, documentary…), moods and themes. Curated; seeded by migration. */
export const genres = pgTable(
  'genres',
  {
    id: smallint().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull(),
    name: text().notNull(),
    type: text().$type<GenreType>().notNull(),
    /** Kinds this genre is offered for (empty = all). */
    appliesTo: text().array().$type<MediaKind[]>().notNull().default([]),
  },
  (t) => [
    uniqueIndex('genres_slug_key').on(t.slug),
    check('genres_type_check', oneOf(t.type, GENRE_TYPES)),
    check('genres_slug_check', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

export const mediaGenres = pgTable(
  'media_genres',
  {
    mediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    genreId: smallint()
      .notNull()
      .references(() => genres.id, { onDelete: 'cascade' }),
    weight: real().notNull().default(1),
    /** Provider that contributed the row (re-imports replace only their own rows). */
    source: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mediaId, t.genreId] }),
    index('media_genres_genre_media_idx').on(t.genreId, t.mediaId),
  ],
);

/** Creators: individuals and groups/bands. Artists are people with music credits (ADR-006). */
export const people = pgTable(
  'people',
  {
    id: primaryId(),
    kind: text().$type<PersonKind>().notNull(),
    name: text().notNull(),
    sortName: text(),
    slug: text().notNull(),
    bio: text(),
    imageUrl: text(),
    bornOn: date(),
    diedOn: date(),
    formedYear: smallint(),
    disbandedYear: smallint(),
    /** ISO 3166-1 alpha-2. */
    country: text(),
    attributes: jsonb().$type<Record<string, string | number | boolean>>().notNull().default({}),
    searchVector: tsvector().notNull().generatedAlwaysAs(titleVector('name', 'sort_name')),
    mergedIntoId: uuid().references((): AnyPgColumn => people.id, { onDelete: 'set null' }),
    metadataRefreshedAt: timestamptz(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('people_slug_key').on(t.slug),
    index('people_search_vector_idx').using('gin', t.searchVector),
    index('people_name_trgm_idx').using(
      'gin',
      sql`immutable_unaccent(lower(${t.name})) gin_trgm_ops`,
    ),
    check('people_kind_check', oneOf(t.kind, PERSON_KINDS)),
    check(
      'people_slug_check',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.slug}) <= 120`,
    ),
    check('people_name_check', sql`char_length(${t.name}) BETWEEN 1 AND 300`),
    check('people_bio_check', sql`char_length(${t.bio}) <= 10000`),
    check('people_merged_into_check', sql`${t.mergedIntoId} <> ${t.id}`),
  ],
);

export const mediaCredits = pgTable(
  'media_credits',
  {
    id: primaryId(),
    mediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    personId: uuid()
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    role: text().$type<CreditRole>().notNull(),
    characterName: text(),
    /** Billing order within the role. */
    position: integer().notNull().default(0),
    /** Primary artist of a release/track. */
    isPrimary: boolean().notNull().default(false),
    source: text().notNull(),
  },
  (t) => [
    uniqueIndex('media_credits_key').on(
      t.mediaId,
      t.personId,
      t.role,
      sql`coalesce(${t.characterName}, '')`,
      t.source,
    ),
    index('media_credits_person_role_idx').on(t.personId, t.role, t.mediaId),
    index('media_credits_media_role_idx').on(t.mediaId, t.role, t.position),
    check('media_credits_role_check', oneOf(t.role, CREDIT_ROLES)),
    check('media_credits_character_check', sql`char_length(${t.characterName}) <= 300`),
  ],
);

export const mediaRelations = pgTable(
  'media_relations',
  {
    fromMediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    toMediaId: uuid()
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    type: text().$type<RelationType>().notNull(),
    position: integer(),
    source: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fromMediaId, t.type, t.toMediaId] }),
    index('media_relations_to_idx').on(t.toMediaId, t.type),
    check('media_relations_type_check', oneOf(t.type, RELATION_TYPES)),
    check('media_relations_self_check', sql`${t.fromMediaId} <> ${t.toMediaId}`),
  ],
);

/**
 * Identity of catalog rows at providers (`tmdb:movie` 157336, `imdb` tt0816692…).
 * The namespace encodes the entity type where a provider reuses ids across types.
 * Exclusive arc: exactly one of media / person (ADR-017).
 */
export const externalIds = pgTable(
  'external_ids',
  {
    id: primaryId(),
    mediaId: uuid().references(() => media.id, { onDelete: 'cascade' }),
    personId: uuid().references(() => people.id, { onDelete: 'cascade' }),
    namespace: text().notNull(),
    externalId: text().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('external_ids_media_key')
      .on(t.namespace, t.externalId)
      .where(sql`${t.mediaId} IS NOT NULL`),
    uniqueIndex('external_ids_person_key')
      .on(t.namespace, t.externalId)
      .where(sql`${t.personId} IS NOT NULL`),
    index('external_ids_media_idx').on(t.mediaId),
    index('external_ids_person_idx').on(t.personId),
    check('external_ids_arc_check', sql`num_nonnulls(${t.mediaId}, ${t.personId}) = 1`),
    check('external_ids_namespace_check', sql`${t.namespace} ~ '^[a-z0-9]+(:[a-z0-9-]+)?$'`),
    check('external_ids_external_id_check', sql`char_length(${t.externalId}) BETWEEN 1 AND 200`),
  ],
);

/**
 * Where a work can be watched or listened to, as its source last said (ADR-082). A cache, not
 * catalog data: it goes stale in a day or two, is fetched when a page asks for it, and is never
 * edited by hand. One row per work; `payload` is the source's answer in our own shape.
 */
export const mediaAvailability = pgTable(
  'media_availability',
  {
    mediaId: uuid()
      .primaryKey()
      .references(() => media.id, { onDelete: 'cascade' }),
    /** Which source answered: `tmdb` (streaming, rent, buy), `anilist` (streaming links), `music` (the music services). */
    source: text().notNull(),
    payload: jsonb().notNull(),
    fetchedAt: timestamptz().notNull().defaultNow(),
    /** After this the next page asks the source again (a failed ask is cached for a few minutes only). */
    expiresAt: timestamptz().notNull(),
  },
  (t) => [
    index('media_availability_expires_idx').on(t.expiresAt),
    check('media_availability_source_check', oneOf(t.source, ['tmdb', 'anilist', 'music'])),
  ],
);

/** Short-lived raw provider responses for debugging and re-normalisation; pruned by job. */
export const providerFetches = pgTable(
  'provider_fetches',
  {
    id: primaryId(),
    provider: text().notNull(),
    /** Request path + query, never credentials. */
    requestKey: text().notNull(),
    status: smallint().notNull(),
    payload: jsonb(),
    fetchedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index('provider_fetches_fetched_at_idx').on(t.fetchedAt),
    index('provider_fetches_key_idx').on(t.provider, t.requestKey, t.fetchedAt.desc()),
    check('provider_fetches_key_check', sql`char_length(${t.requestKey}) <= 2000`),
  ],
);

/**
 * A signed-in person's request to add a work found at a provider (import on
 * miss, ADR-045). One open request per person and thing, and one import job per
 * thing however many people ask; the person's own rows are their hourly allowance.
 * The `catalog.import` job closes every open request for its thing; a nightly sweep
 * fails the ones nobody finished.
 */
export const catalogRequests = pgTable(
  'catalog_requests',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text().notNull(),
    kind: text().notNull(),
    externalId: text().notNull(),
    status: text().notNull().default('queued'),
    /** The work, once imported. */
    mediaId: uuid().references(() => media.id, { onDelete: 'set null' }),
    /** Why a request was skipped or failed (a provider reason). */
    reason: text(),
    createdAt: timestamptz().notNull().defaultNow(),
    finishedAt: timestamptz(),
  },
  (t) => [
    // One open request per person and thing; the open requests for a thing share one import job.
    uniqueIndex('catalog_requests_open_key')
      .on(t.userId, t.provider, t.kind, t.externalId)
      .where(sql`${t.status} = 'queued'`),
    index('catalog_requests_thing_idx')
      .on(t.provider, t.kind, t.externalId)
      .where(sql`${t.status} = 'queued'`),
    index('catalog_requests_user_idx').on(t.userId, t.createdAt.desc()),
    index('catalog_requests_open_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'queued'`),
    index('catalog_requests_created_idx').on(t.createdAt),
    check('catalog_requests_provider_check', oneOf(t.provider, CATALOG_PROVIDERS)),
    check('catalog_requests_kind_check', oneOf(t.kind, IMPORTABLE_KINDS)),
    check('catalog_requests_status_check', oneOf(t.status, CATALOG_REQUEST_STATUSES)),
    check(
      'catalog_requests_finished_check',
      sql`(${t.status} = 'queued') = (${t.finishedAt} IS NULL)`,
    ),
    check('catalog_requests_media_check', sql`${t.mediaId} IS NULL OR ${t.status} = 'imported'`),
    check(
      'catalog_requests_external_id_check',
      sql`char_length(${t.externalId}) BETWEEN 1 AND 100`,
    ),
  ],
);

/**
 * What a moderator merged into what (ADR-048). The ids are plain (no foreign
 * keys): a log that must outlive its targets (ADR-017). There is no undo; the
 * counts say how much moved.
 */
export const catalogMerges = pgTable(
  'catalog_merges',
  {
    id: primaryId(),
    entity: text().$type<'media' | 'person'>().notNull(),
    fromId: uuid().notNull(),
    intoId: uuid().notNull(),
    fromTitle: text().notNull(),
    intoTitle: text().notNull(),
    actorId: uuid().references(() => users.id, { onDelete: 'set null' }),
    note: text(),
    /** What moved and what collided, per kind of thing. */
    moved: jsonb().$type<Record<string, number>>().notNull().default({}),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index('catalog_merges_created_idx').on(t.createdAt.desc(), t.id.desc()),
    index('catalog_merges_from_idx').on(t.fromId),
    index('catalog_merges_into_idx').on(t.intoId),
    check('catalog_merges_entity_check', oneOf(t.entity, ['media', 'person'])),
    check('catalog_merges_distinct_check', sql`${t.fromId} <> ${t.intoId}`),
  ],
);

export type MediaRow = typeof media.$inferSelect;
export type PersonRow = typeof people.$inferSelect;
export type GenreRow = typeof genres.$inferSelect;
