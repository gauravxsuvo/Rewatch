/**
 * Imports a starter set of well-known works from the enabled real providers
 * (`npm run db:import-popular`). Development convenience until provider
 * search / import-on-miss lands in Phase 11. Idempotent.
 */
import type { CatalogProvider, ImportableKind } from '@rewatch/contracts';
import { loadConfig, loadDotEnv } from '../config/env';
import { InlineJobQueue } from '../jobs/inline';
import { createProviderRegistry } from '../modules/catalog-import/registry';
import { createCatalogImportService } from '../modules/catalog-import/service';
import { createMediaService } from '../modules/media/service';
import { createDatabase } from './client';

interface Target {
  provider: CatalogProvider;
  kind: ImportableKind;
  externalId: string;
  label: string;
}

const tmdb = (kind: 'film' | 'series', pairs: Array<[string, string]>): Target[] =>
  pairs.map(([externalId, label]) => ({ provider: 'tmdb', kind, externalId, label }));

const anime = (pairs: Array<[string, string]>): Target[] =>
  pairs.map(([externalId, label]) => ({ provider: 'anilist', kind: 'series', externalId, label }));

const TARGETS: Target[] = [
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
const ALBUMS: Array<[string, string]> = [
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function findReleaseGroup(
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

loadDotEnv();
const config = loadConfig();
const database = createDatabase({
  url: config.database.url,
  poolMax: 2,
  applicationName: 'rewatch-import-popular',
  statementTimeoutMs: 120_000,
});

try {
  const providers = createProviderRegistry(config.catalog, database.db);
  const catalog = createCatalogImportService({
    db: database.db,
    jobs: new InlineJobQueue(),
    providers,
    media: createMediaService({ db: database.db }),
    log: { warn: (obj, msg) => console.warn(msg, obj) },
  });

  const targets = [...TARGETS];
  if (providers.has('musicbrainz')) {
    for (const [title, artist] of ALBUMS) {
      const id = await findReleaseGroup(title, artist, config.catalog.musicBrainzUserAgent!);
      if (id) {
        targets.push({
          provider: 'musicbrainz',
          kind: 'album',
          externalId: id,
          label: `${title} — ${artist}`,
        });
      } else {
        console.warn(`  ? no MusicBrainz match for ${title} — ${artist}`);
      }
      await sleep(1_100);
    }
  }

  let imported = 0;
  let failed = 0;
  for (const target of targets) {
    if (!providers.has(target.provider)) continue;
    try {
      const outcome = await catalog.importFromProvider(
        target.provider,
        target.kind,
        target.externalId,
      );
      if (outcome.status === 'imported') {
        imported += 1;
        console.log(`  ✓ ${target.label}`);
      } else {
        failed += 1;
        console.warn(`  ✗ ${target.label} (${outcome.reason})`);
      }
    } catch (error) {
      failed += 1;
      console.warn(`  ✗ ${target.label}: ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`Imported ${imported} works, ${failed} failed.`);
  if (imported === 0) process.exitCode = 1;
} catch (error) {
  console.error('Import failed:', error);
  process.exitCode = 1;
} finally {
  await database.close();
}
