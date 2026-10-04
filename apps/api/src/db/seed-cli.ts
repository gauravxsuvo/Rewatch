/**
 * Loads the curated fixture catalog through the importer (`npm run db:seed`).
 * Idempotent: running it again updates the same rows.
 */
import { loadConfig, loadDotEnv } from '../config/env';
import { InlineJobQueue } from '../jobs/inline';
import { createCatalogImportService } from '../modules/catalog-import/service';
import { createMediaService } from '../modules/media/service';
import { createDatabase } from './client';

loadDotEnv();
const config = loadConfig();
const database = createDatabase({
  url: config.database.url,
  poolMax: 2,
  applicationName: 'rewatch-seed',
  statementTimeoutMs: 120_000,
});

try {
  const catalog = createCatalogImportService({
    db: database.db,
    // Seeding enqueues nothing; the queue only satisfies the service's dependency.
    jobs: new InlineJobQueue(),
    providers: new Map(),
    media: createMediaService({ db: database.db }),
  });
  const started = Date.now();
  const { works, created } = await catalog.seedFixtures();
  console.log(
    `Seeded the fixture catalog: ${works} works (${created} new) in ${Date.now() - started} ms.`,
  );
} catch (error) {
  console.error('Seeding failed (did you run `npm run db:migrate`?):', error);
  process.exitCode = 1;
} finally {
  await database.close();
}
