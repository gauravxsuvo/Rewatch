import type { CatalogProvider, ImportableKind } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { media } from '../../db/schema';
import { catalogImportRepository } from './repository';
import { providerNamespace } from './service';

/**
 * A starter set of well-known works, so a new installation does not open on an empty
 * Explore page. Anything else arrives when someone searches for it (import on miss).
 * Loaded by `npm run db:import-popular`, and by the worker while the catalog is nearly
 * empty when `CATALOG_BOOTSTRAP=true`. Idempotent.
 */
export interface StarterTarget {
  provider: CatalogProvider;
  kind: ImportableKind;
  externalId: string;
  label: string;
}

const tmdb = (kind: 'film' | 'series', pairs: Array<[string, string]>): StarterTarget[] =>
  pairs.map(([externalId, label]) => ({ provider: 'tmdb', kind, externalId, label }));

const anime = (pairs: Array<[string, string]>): StarterTarget[] =>
  pairs.map(([externalId, label]) => ({ provider: 'anilist', kind: 'series', externalId, label }));

export const STARTER_WORKS: StarterTarget[] = [
  ...tmdb('film', [
    ['693134', 'Dune: Part Two'],
    ['157336', 'Interstellar'],
    ['27205', 'Inception'],
    ['496243', 'Parasite'],
    ['155', 'The Dark Knight'],
    ['129', 'Spirited Away'],
    ['680', 'Pulp Fiction'],
    ['550', 'Fight Club'],
    ['545611', 'Everything Everywhere All at Once'],
    ['872585', 'Oppenheimer'],
    ['335984', 'Blade Runner 2049'],
    ['278', 'The Shawshank Redemption'],
    ['238', 'The Godfather'],
    ['569094', 'Spider-Man: Across the Spider-Verse'],
    ['76341', 'Mad Max: Fury Road'],
    // Fixture catalog films: importing by their TMDB ids adds real artwork.
    ['438631', 'Dune'],
    ['329865', 'Arrival'],
    ['843', 'In the Mood for Love'],
    ['153', 'Lost in Translation'],
    ['376867', 'Moonlight'],
    ['128', 'Princess Mononoke'],
    ['372058', 'Your Name.'],
  ]),
  ...tmdb('series', [
    ['1396', 'Breaking Bad'],
    ['95396', 'Severance'],
    ['1399', 'Game of Thrones'],
    ['66732', 'Stranger Things'],
    ['136315', 'The Bear'],
    ['76331', 'Succession'],
    ['1438', 'The Wire'],
    ['87108', 'Chernobyl'],
    ['70523', 'Dark'],
    ['67070', 'Fleabag'],
  ]),
  ...anime([
    ['5114', 'Fullmetal Alchemist: Brotherhood'],
    ['16498', 'Attack on Titan'],
    ['1535', 'Death Note'],
    ['1', 'Cowboy Bebop'],
    ['9253', 'Steins;Gate'],
    ['101922', 'Demon Slayer'],
    ['113415', 'Jujutsu Kaisen'],
    ['21', 'One Piece'],
    ['154587', 'Frieren: Beyond Journey’s End'],
    ['140960', 'Spy x Family'],
  ]),
];

/** Albums are looked up by name on MusicBrainz (we don't hard-code MBIDs). */
export const STARTER_ALBUMS: Array<[string, string]> = [
  ['OK Computer', 'Radiohead'],
  ['Kind of Blue', 'Miles Davis'],
  ['To Pimp a Butterfly', 'Kendrick Lamar'],
  ['Abbey Road', 'The Beatles'],
  ['Random Access Memories', 'Daft Punk'],
  ['The Dark Side of the Moon', 'Pink Floyd'],
  ['Currents', 'Tame Impala'],
  ['Blonde', 'Frank Ocean'],
  ['Rumours', 'Fleetwood Mac'],
  ['Thriller', 'Michael Jackson'],
  ['In Rainbows', 'Radiohead'],
];

/** With this many works or more, the catalog is not empty and the starter set is left alone. */
export const STARTER_THRESHOLD = 40;

/** MusicBrainz asks for at most one request a second. */
const MUSICBRAINZ_GAP_MS = 1_100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function findReleaseGroup(
  title: string,
  artist: string,
  userAgent: string,
): Promise<string | null> {
  const query = encodeURIComponent(
    `releasegroup:"${title}" AND artist:"${artist}" AND primarytype:album`,
  );
  const response = await fetch(
    `https://musicbrainz.org/ws/2/release-group?query=${query}&limit=1&fmt=json`,
    { headers: { 'user-agent': userAgent, accept: 'application/json' } },
  );
  if (!response.ok) return null;
  const body = (await response.json()) as { 'release-groups'?: Array<{ id: string }> };
  return body['release-groups']?.[0]?.id ?? null;
}

export interface StarterDeps {
  db: Database;
  catalog: {
    importFromProvider(
      provider: CatalogProvider,
      kind: ImportableKind,
      externalId: string,
    ): Promise<{ status: 'imported' } | { status: 'skipped'; reason: string }>;
  };
  /** Providers that are switched on. */
  enabled: readonly CatalogProvider[];
  musicBrainzUserAgent?: string;
  /** Told about each work (the command line prints it, the worker logs it). */
  report: (line: string, level: 'info' | 'warn') => void;
}

export interface StarterResult {
  imported: number;
  /** Already in the catalog. */
  present: number;
  failed: number;
  /** The catalog was big enough already, so nothing was attempted. */
  skipped: boolean;
}

export async function importStarterCatalog(
  deps: StarterDeps,
  options: { force?: boolean } = {},
): Promise<StarterResult> {
  const { db, catalog, report } = deps;
  const result: StarterResult = { imported: 0, present: 0, failed: 0, skipped: false };

  if (!options.force) {
    const rows = await db.execute<{ count: string }>(
      sql`SELECT count(*)::text AS count FROM ${media} WHERE parent_id IS NULL`,
    );
    if (Number(rows.rows[0]?.count ?? 0) >= STARTER_THRESHOLD) return { ...result, skipped: true };
  }

  const enabled = new Set(deps.enabled);
  const targets = STARTER_WORKS.filter((target) => enabled.has(target.provider));

  if (enabled.has('musicbrainz') && deps.musicBrainzUserAgent) {
    for (const [title, artist] of STARTER_ALBUMS) {
      try {
        const id = await findReleaseGroup(title, artist, deps.musicBrainzUserAgent);
        if (id) {
          targets.push({
            provider: 'musicbrainz',
            kind: 'album',
            externalId: id,
            label: `${title} — ${artist}`,
          });
        } else {
          report(`no MusicBrainz match for ${title} — ${artist}`, 'warn');
        }
      } catch (error) {
        report(`MusicBrainz lookup failed for ${title}: ${messageOf(error)}`, 'warn');
      }
      await sleep(MUSICBRAINZ_GAP_MS);
    }
  }

  const held = await catalogImportRepository.worksByExternalIds(
    db,
    targets.map((target) => ({
      namespace: providerNamespace(target.provider, target.kind),
      id: target.externalId,
    })),
  );

  for (const target of targets) {
    if (held.has(`${providerNamespace(target.provider, target.kind)}:${target.externalId}`)) {
      result.present += 1;
      continue;
    }
    try {
      const outcome = await catalog.importFromProvider(
        target.provider,
        target.kind,
        target.externalId,
      );
      if (outcome.status === 'imported') {
        result.imported += 1;
        report(target.label, 'info');
      } else {
        result.failed += 1;
        report(`${target.label} (${outcome.reason})`, 'warn');
      }
    } catch (error) {
      result.failed += 1;
      report(`${target.label}: ${messageOf(error)}`, 'warn');
    }
  }
  return result;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
