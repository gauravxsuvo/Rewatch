/**
 * Fills in what works imported before the filters existed lack: the age certification of films and
 * series, and the language and lyrics marking of albums (`npm run db:backfill-facts`). Each work is
 * fetched from its provider again and imported over itself, so nothing else about it changes.
 * Idempotent; `--limit N` bounds one run (default 300), and the providers' own rate limits apply,
 * so a large catalog takes a while. `--codes` also takes albums with no barcode, which fills the
 * barcodes and ISRCs that find them at a music service. New imports and the monthly refresh carry
 * all of these facts already.
 */
import { sql } from 'drizzle-orm';
import { loadConfig, loadDotEnv } from '../config/env';
import { InlineJobQueue } from '../jobs/inline';
import { createProviderRegistry } from '../modules/catalog-import/registry';
import { createCatalogImportService } from '../modules/catalog-import/service';
import { createMediaService } from '../modules/media/service';
import { createDatabase } from './client';

loadDotEnv();
const config = loadConfig();
/** `--codes` also takes albums with no barcode yet: what finds them at a music service. */
const codes = process.argv.includes('--codes');
const limit = Number(process.argv.find((arg) => arg.startsWith('--limit='))?.split('=')[1] ?? 300);

const database = createDatabase({
  url: config.database.url,
  poolMax: 2,
  applicationName: 'rewatch-backfill-facts',
  statementTimeoutMs: 120_000,
});

const TARGETS = {
  'tmdb:movie': { provider: 'tmdb', kind: 'film' },
  'tmdb:tv': { provider: 'tmdb', kind: 'series' },
  'musicbrainz:release-group': { provider: 'musicbrainz', kind: 'album' },
} as const;

try {
  const providers = createProviderRegistry(config.catalog, database.db);
  const catalog = createCatalogImportService({
    db: database.db,
    jobs: new InlineJobQueue(),
    providers,
    media: createMediaService({ db: database.db }),
    log: { warn: (obj, msg) => console.warn(msg, obj) },
  });

  const rows = await database.db.execute<{
    namespace: keyof typeof TARGETS;
    external_id: string;
    title: string;
  }>(sql`
    SELECT e.namespace, e.external_id, m.title
    FROM media m JOIN external_ids e ON e.media_id = m.id
    WHERE m.parent_id IS NULL AND m.merged_into_id IS NULL
      AND (
        (e.namespace IN ('tmdb:movie', 'tmdb:tv') AND m.content_rating IS NULL)
        OR (e.namespace = 'musicbrainz:release-group' AND (m.explicit IS NULL OR ${codes ? sql`NOT (m.attributes ? 'barcode')` : sql`false`}))
      )
    ORDER BY m.created_at
    LIMIT ${limit}
  `);
  console.log(`${rows.rows.length} works to look at (limit ${limit}).`);

  let done = 0;
  let skipped = 0;
  for (const row of rows.rows) {
    const target = TARGETS[row.namespace];
    if (!providers.has(target.provider)) {
      skipped += 1;
      continue;
    }
    try {
      const outcome = await catalog.importFromProvider(
        target.provider,
        target.kind,
        row.external_id,
      );
      if (outcome.status === 'imported') done += 1;
      else skipped += 1;
      console.log(`  ✓ ${row.title}`);
    } catch (error) {
      skipped += 1;
      console.warn(`  ✗ ${row.title}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`Updated ${done} works, skipped ${skipped}.`);
} catch (error) {
  console.error('Backfill failed:', error);
  process.exitCode = 1;
} finally {
  await database.close();
}
