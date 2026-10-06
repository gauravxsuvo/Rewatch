import { SLUGGED_KINDS, type CatalogProvider, type MediaKind } from '@rewatch/contracts';
import type { Database, Transaction } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { slugify } from './normalize';
import { catalogImportRepository as repo, type CreditWrite, type MediaWrite } from './repository';
import type { ExternalRef, NormalizedMedia, NormalizedPerson } from './types';

export interface ImportResult {
  mediaId: string;
  created: boolean;
  /** Relations whose target is not in the catalog yet (re-import later to link them). */
  unresolvedRelations: number;
}

const MAX_ATTEMPTS = 3;
const SLUGGED = new Set<MediaKind>(SLUGGED_KINDS);

interface ImportContext {
  tx: Transaction;
  source: CatalogProvider;
  unresolvedRelations: number;
  /** First external ref → person id, so a person credited many times is resolved once. */
  people: Map<string, string>;
}

/** Context passed down to children for slug candidates. */
interface ParentInfo {
  id: string;
  title: string;
  /** Primary artist / creator name, if known. */
  byline: string | null;
}

const refKey = (ref: ExternalRef) => `${ref.namespace}:${ref.id}`;

/** Only values the provider actually supplied: absence never erases what we have. */
function defined<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined && value !== null),
  ) as Partial<T>;
}

function mediaValues(item: NormalizedMedia): MediaWrite {
  return defined({
    title: item.placeholderTitle ? undefined : item.title,
    originalTitle: item.originalTitle,
    sortTitle: item.sortTitle,
    overview: item.overview,
    tagline: item.tagline,
    releaseDate: item.releaseDate,
    releaseYear: item.releaseYear,
    endDate: item.endDate,
    runtimeMinutes: item.runtimeMinutes,
    durationMs: item.durationMs,
    status: item.status,
    originalLanguage: item.originalLanguage,
    countries: item.countries && item.countries.length > 0 ? item.countries : undefined,
    posterUrl: item.posterUrl,
    backdropUrl: item.backdropUrl,
    isAdult: item.isAdult,
    contentRating: item.contentRating,
    explicit: item.explicit,
  });
}

/** Every lock an import needs: the work's own ids and every credited person's ids. */
function lockKeys(item: NormalizedMedia): string[] {
  const keys = item.externalIds.map((ref) => `media:${refKey(ref)}`);
  const visit = (node: NormalizedMedia) => {
    for (const credit of node.credits) {
      keys.push(...credit.person.externalIds.map((ref) => `person:${refKey(ref)}`));
    }
    node.children.forEach(visit);
  };
  visit(item);
  return keys;
}

function primaryName(item: NormalizedMedia): string | null {
  const credit =
    item.credits.find((c) => c.role === 'artist' && c.isPrimary) ??
    item.credits.find((c) => c.role === 'director' || c.role === 'creator');
  return credit?.person.name ?? null;
}

/**
 * Candidate slugs, most readable first. The last candidate gets a numeric
 * suffix when all are taken (`solo`, `solo-frank-ocean`, `solo-frank-ocean-2`).
 */
function slugCandidates(item: NormalizedMedia, parent: ParentInfo | null): string[] {
  const title = slugify(item.title);
  const byline = slugify(primaryName(item) ?? parent?.byline ?? '');
  const year = item.releaseYear ? String(item.releaseYear) : '';
  const join = (...parts: string[]) => parts.filter(Boolean).join('-');
  // Nothing sluggable in the title (e.g. only CJK characters): `film-2001`.
  if (!title) return [join(item.kind, year)];
  const candidates =
    item.kind === 'film' || item.kind === 'series'
      ? [title, join(title, year)]
      : item.kind === 'album'
        ? [title, join(title, byline), join(title, byline, year)]
        : [title, join(title, byline), join(title, slugify(parent?.title ?? ''))];
  return [...new Set(candidates.filter((slug) => slug.length > 0))];
}

async function allocateSlug(
  tx: Transaction,
  table: 'media' | 'people',
  kind: MediaKind | null,
  candidates: string[],
): Promise<string> {
  const base = candidates.at(-1)!;
  const taken = await repo.takenSlugs(tx, table, kind, candidates, base);
  const free = candidates.find((slug) => !taken.has(slug));
  if (free) return free;
  for (let n = 2; ; n++) {
    const slug = `${base}-${n}`;
    if (!taken.has(slug)) return slug;
  }
}

/**
 * Finds or creates a person: by external ids, else by name among people already
 * credited on the same work (another provider's record of the same credit).
 */
async function resolvePerson(
  ctx: ImportContext,
  person: NormalizedPerson,
  mediaId: string,
): Promise<string> {
  const key = refKey(person.externalIds[0]!);
  const cached = ctx.people.get(key);
  if (cached) return cached;

  const values = defined({
    name: person.name,
    sortName: person.sortName,
    bio: person.bio,
    imageUrl: person.imageUrl,
    bornOn: person.bornOn,
    diedOn: person.diedOn,
    formedYear: person.formedYear,
    disbandedYear: person.disbandedYear,
    country: person.country,
  });
  let id =
    (await repo.findPersonByExternalIds(ctx.tx, person.externalIds)) ??
    (await repo.findCoCreditedPerson(ctx.tx, mediaId, person.name));
  if (id) {
    await repo.updatePerson(ctx.tx, id, values);
  } else {
    const name = slugify(person.name) || person.kind;
    const born = person.bornOn?.slice(0, 4) ?? (person.formedYear ? String(person.formedYear) : '');
    const slug = await allocateSlug(ctx.tx, 'people', null, [
      ...new Set([name, born ? `${name}-${born}` : name]),
    ]);
    id = await repo.insertPerson(ctx.tx, {
      ...values,
      kind: person.kind,
      name: person.name,
      slug,
    });
  }
  await repo.addExternalIds(ctx.tx, { personId: id }, person.externalIds);
  ctx.people.set(key, id);
  return id;
}

async function resolveMedia(
  ctx: ImportContext,
  item: NormalizedMedia,
  parent: ParentInfo | null,
): Promise<string | undefined> {
  const matches = (await repo.findMediaByExternalIds(ctx.tx, item.externalIds)).filter(
    (match) => match.kind === item.kind && (parent === null || match.parentId === parent.id),
  );
  if (matches[0]) return matches[0].id;

  if (parent) {
    return repo.findChild(ctx.tx, parent.id, item.discNumber ?? null, item.position ?? 0);
  }
  if (!item.releaseYear) return undefined;
  const titles = await repo.normalizeTitles(
    ctx.tx,
    [item.title, item.originalTitle].filter((title): title is string => !!title),
  );
  const candidates = await repo.findMediaByTitle(ctx.tx, {
    kind: item.kind,
    titles,
    year: item.releaseYear,
    providerPrefix: item.externalIds[0]!.namespace.split(':')[0]!,
  });
  // Ambiguous matches are not merged: a duplicate is cheaper to fix than a wrong merge.
  return candidates.length === 1 ? candidates[0] : undefined;
}

async function upsertMedia(
  ctx: ImportContext,
  item: NormalizedMedia,
  parent: ParentInfo | null,
): Promise<{ id: string; created: boolean }> {
  const existingId = await resolveMedia(ctx, item, parent);
  const values = mediaValues(item);
  const attributes = item.attributes ?? {};
  let id: string;
  if (existingId) {
    id = existingId;
    await repo.updateMedia(ctx.tx, id, values, attributes);
  } else {
    id = await repo.insertMedia(ctx.tx, {
      ...values,
      kind: item.kind,
      title: item.title,
      parentId: parent?.id ?? null,
      position: parent ? (item.position ?? 0) : null,
      discNumber: item.kind === 'track' ? (item.discNumber ?? null) : null,
      slug: SLUGGED.has(item.kind)
        ? await allocateSlug(ctx.tx, 'media', item.kind, slugCandidates(item, parent))
        : null,
      attributes,
    });
  }
  await repo.addExternalIds(ctx.tx, { mediaId: id }, item.externalIds);

  if (!parent) await repo.replaceGenres(ctx.tx, id, ctx.source, item.genres);

  if (item.credits.length > 0 || existingId) {
    const credits: CreditWrite[] = [];
    for (const credit of item.credits) {
      credits.push({
        personId: await resolvePerson(ctx, credit.person, id),
        role: credit.role,
        characterName: credit.characterName ?? null,
        position: credit.position ?? 0,
        isPrimary: credit.isPrimary ?? false,
      });
    }
    await repo.replaceCredits(ctx.tx, id, ctx.source, credits);
  }

  if (item.children.length > 0) {
    const self: ParentInfo = {
      id,
      title: item.title,
      byline: primaryName(item) ?? parent?.byline ?? null,
    };
    for (const child of item.children) await upsertMedia(ctx, child, self);
    await repo.updateChildCount(ctx.tx, id);
  }

  if (item.relations.length > 0 || existingId) {
    const relations = [];
    for (const [position, relation] of item.relations.entries()) {
      const [target] = await repo.findMediaByExternalIds(ctx.tx, [relation.target]);
      if (target) relations.push({ toMediaId: target.id, type: relation.type, position });
      else ctx.unresolvedRelations += 1;
    }
    await repo.replaceRelations(ctx.tx, id, ctx.source, relations);
  }

  return { id, created: !existingId };
}

/**
 * Turns normalised provider data into catalog rows, the only writer of the
 * catalog. Idempotent: re-importing updates the same rows (matched by external
 * ids, then by position under the parent, then conservatively by title + year),
 * replaces only rows contributed by the same source, and never erases a value
 * because a provider omitted it. Slugs are assigned once and never change.
 */
export function createCatalogImporter({ db }: { db: Database }) {
  return {
    async importMedia(item: NormalizedMedia, source: CatalogProvider): Promise<ImportResult> {
      for (let attempt = 1; ; attempt++) {
        try {
          return await db.transaction(async (tx) => {
            await repo.lock(tx, lockKeys(item));
            const ctx: ImportContext = { tx, source, unresolvedRelations: 0, people: new Map() };
            const { id, created } = await upsertMedia(ctx, item, null);
            await repo.markRefreshed(tx, id);
            return { mediaId: id, created, unresolvedRelations: ctx.unresolvedRelations };
          });
        } catch (error) {
          // A concurrent import claimed a slug or id first: the retry will see it.
          if (attempt < MAX_ATTEMPTS && isUniqueViolation(error)) continue;
          throw error;
        }
      }
    },
  };
}

export type CatalogImporter = ReturnType<typeof createCatalogImporter>;
