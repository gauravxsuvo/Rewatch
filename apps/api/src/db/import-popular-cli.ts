/**
 * Imports the starter set of well-known works from the enabled real providers
 * (`npm run db:import-popular`). Idempotent; works already in the catalog are skipped.
 * A production install can do the same by itself with `CATALOG_BOOTSTRAP=true`.
 */
import { loadConfig, loadDotEnv } from '../config/env';
import { InlineJobQueue } from '../jobs/inline';
import { createProviderRegistry } from '../modules/catalog-import/registry';
import { createCatalogImportService } from '../modules/catalog-import/service';
import { importStarterCatalog } from '../modules/catalog-import/starter';
import { createMediaService } from '../modules/media/service';
import { createDatabase } from './client';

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

  const result = await importStarterCatalog(
    {
      db: database.db,
      catalog,
      enabled: [...providers.keys()],
      musicBrainzUserAgent: config.catalog.musicBrainzUserAgent,
      report: (line, level) =>
        console[level === 'warn' ? 'warn' : 'log'](`  ${level === 'warn' ? '✗' : '✓'} ${line}`),
    },
    { force: true },
  );
  console.log(
    `Imported ${result.imported} works, ${result.present} were already there, ${result.failed} failed.`,
  );
  if (result.imported === 0 && result.present === 0) process.exitCode = 1;
} catch (error) {
  console.error('Import failed:', error);
  process.exitCode = 1;
} finally {
  await database.close();
}
