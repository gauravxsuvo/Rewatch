import { z } from 'zod';
import { multiLine, requiredSingleLine } from './fields';
import { mediaSummarySchema, personSummarySchema, slugSchema } from './media';
import { moderationNoticeSchema } from './moderation';
import { pageQuerySchema, pageSchema } from './pagination';
import { LIST_VISIBILITIES, userSummarySchema, usernameParamsSchema } from './social';

// ── Enums & limits ───────────────────────────────────────────────────────────

export const LIST_TITLE_MAX = 120;
export const LIST_DESCRIPTION_MAX = 5_000;
export const LIST_NOTE_MAX = 1_000;
/** Bounds the work of reordering and rendering a list; far above what anyone curates. */
export const LIST_MAX_ITEMS = 1_000;
export const LISTS_PER_USER_MAX = 200;
/** How many works a list card previews (the cover first). */
export const LIST_PREVIEW_SIZE = 4;

/** `recent`: newest first. `popular`: most liked first, then newest. */
export const LIST_SORTS = ['recent', 'popular'] as const;
export type ListSort = (typeof LIST_SORTS)[number];

export const ListErrorCode = {
  /** The work or person is already in the list. */
  AlreadyInList: 'already_in_list',
  ListFull: 'list_full',
  TooManyLists: 'too_many_lists',
  /** The list changed since the client loaded it (`details.currentVersion`). */
  VersionConflict: 'version_conflict',
  /** A reorder referred to an item that is not in the list. */
  InvalidPlacement: 'invalid_placement',
  /** The cover must be one of the list's works. */
  InvalidCover: 'invalid_cover',
} as const;

// ── Shapes ───────────────────────────────────────────────────────────────────

export const listSchema = z.object({
  id: z.uuid(),
  /** Stable for the life of the list (renaming does not change it): `/@owner/lists/<slug>`. */
  slug: z.string(),
  owner: userSummarySchema,
  title: z.string(),
  description: z.string().nullable(),
  visibility: z.enum(LIST_VISIBILITIES),
  isRanked: z.boolean(),
  /** The work chosen as the cover; null means "the first one". */
  coverMediaId: z.uuid().nullable(),
  itemCount: z.number().int(),
  likeCount: z.number().int(),
  saveCount: z.number().int(),
  commentCount: z.number().int(),
  likedByMe: z.boolean(),
  savedByMe: z.boolean(),
  /** Bumped by every change to the list or its items; send it back to detect lost updates. */
  version: z.number().int(),
  /** Up to four works from the list, the cover first. */
  preview: z.array(mediaSummarySchema),
  createdAt: z.iso.datetime(),
  /** When the list or its items last changed. */
  updatedAt: z.iso.datetime(),
  /** Moderators acted on it: only its owner ever receives it (others get a 404). */
  moderation: moderationNoticeSchema.nullable(),
});

/** One entry of a list: exactly one of `media` and `person` is set. */
export const listItemSchema = z.object({
  id: z.uuid(),
  /** 1-based place in the list. */
  rank: z.number().int(),
  media: mediaSummarySchema.nullable(),
  person: personSummarySchema.nullable(),
  note: z.string().nullable(),
  addedAt: z.iso.datetime(),
});

export const saveResultSchema = z.object({ saved: z.boolean(), saveCount: z.number().int() });

export const listPageSchema = pageSchema(listSchema);
export const listItemPageSchema = pageSchema(listItemSchema);

/** What an item change returns: the item and the list's counters, so a client stays in step. */
export const listItemResultSchema = z.object({
  item: listItemSchema,
  version: z.number().int(),
  itemCount: z.number().int(),
});

/** One of the viewer's lists, with the item that holds the asked-about work (if any). */
export const myListEntrySchema = z.object({
  list: listSchema,
  itemId: z.uuid().nullable(),
});

export const myListPageSchema = pageSchema(myListEntrySchema);

// ── Requests ─────────────────────────────────────────────────────────────────

export const listParamsSchema = z.object({ id: z.uuid() });
export const listItemParamsSchema = z.object({ id: z.uuid(), itemId: z.uuid() });
export const listMediaParamsSchema = z.object({ mediaId: z.uuid() });
export const userListParamsSchema = usernameParamsSchema.extend({ slug: slugSchema });

const listTitle = requiredSingleLine(LIST_TITLE_MAX, 'Give the list a title');
const listDescription = multiLine(LIST_DESCRIPTION_MAX);
const listNote = multiLine(LIST_NOTE_MAX);
const version = z.number().int().min(1);

const NOTHING = { message: 'Nothing to change' };

/** Is anything besides the concurrency `version` being changed? */
const hasChange = (body: Record<string, unknown>) =>
  Object.entries(body).some(([key, value]) => key !== 'version' && value !== undefined);

export const listCreateBodySchema = z
  .object({
    title: listTitle,
    description: listDescription.optional(),
    /** Defaults to your "default list visibility" setting. */
    visibility: z.enum(LIST_VISIBILITIES).optional(),
    isRanked: z.boolean().default(false),
  })
  .strict();

export const listUpdateBodySchema = z
  .object({
    title: listTitle,
    description: listDescription,
    visibility: z.enum(LIST_VISIBILITIES),
    isRanked: z.boolean(),
    /** One of the list's works; `null` goes back to "the first one". */
    coverMediaId: z.uuid().nullable(),
  })
  .partial()
  .extend({
    /** The version you loaded: if the list has changed since, the edit is refused (409). */
    version: version.optional(),
  })
  .strict()
  .refine(hasChange, NOTHING);

const placementFields = {
  /** Place it right after / before these items of the list, or at an end. */
  after: z.uuid().optional(),
  before: z.uuid().optional(),
  to: z.enum(['first', 'last']).optional(),
};

const placementIsExclusive = (body: { to?: string; after?: string; before?: string }) =>
  body.to === undefined || (body.after === undefined && body.before === undefined);
const EXCLUSIVE = { path: ['to'], message: 'Use either to, or after / before' };

export const listItemAddBodySchema = z
  .object({
    mediaId: z.uuid().optional(),
    personId: z.uuid().optional(),
    note: listNote.optional(),
    ...placementFields,
    version: version.optional(),
  })
  .strict()
  .refine((body) => (body.mediaId === undefined) !== (body.personId === undefined), {
    path: ['mediaId'],
    message: 'Add either a work (mediaId) or a person (personId)',
  })
  .refine(placementIsExclusive, EXCLUSIVE);

export const listItemUpdateBodySchema = z
  .object({
    note: listNote,
    after: z.uuid(),
    before: z.uuid(),
    to: z.enum(['first', 'last']),
  })
  .partial()
  .extend({ version: version.optional() })
  .strict()
  .refine(hasChange, NOTHING)
  .refine(placementIsExclusive, EXCLUSIVE);

export const userListsQuerySchema = pageQuerySchema.extend({
  sort: z.enum(LIST_SORTS).default('recent'),
});

export const mediaListsQuerySchema = pageQuerySchema.extend({
  sort: z.enum(LIST_SORTS).default('popular'),
});

export const myListsQuerySchema = pageQuerySchema.extend({
  /** Marks, in each list, the item that holds this work. */
  mediaId: z.uuid().optional(),
});

// ── Types ────────────────────────────────────────────────────────────────────

export type List = z.infer<typeof listSchema>;
export type ListPage = z.infer<typeof listPageSchema>;
export type ListItem = z.infer<typeof listItemSchema>;
export type ListItemPage = z.infer<typeof listItemPageSchema>;
export type ListItemResult = z.infer<typeof listItemResultSchema>;
export type SaveResult = z.infer<typeof saveResultSchema>;
export type MyListEntry = z.infer<typeof myListEntrySchema>;
export type ListCreateBody = z.infer<typeof listCreateBodySchema>;
export type ListUpdateBody = z.infer<typeof listUpdateBodySchema>;
export type ListItemAddBody = z.infer<typeof listItemAddBodySchema>;
export type ListItemUpdateBody = z.infer<typeof listItemUpdateBodySchema>;
