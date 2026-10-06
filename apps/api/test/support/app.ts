import { afterAll, beforeAll } from 'vitest';
import { buildApp, type App, type AppDependencies } from '../../src/app';
import { loadConfig, type AppConfig } from '../../src/config/env';
import { createDatabase, type DatabaseHandle } from '../../src/db/client';
import { InlineJobQueue } from '../../src/jobs/inline';
import { MemoryEmailSender } from '../../src/lib/email/sender';
import { MemoryStorage } from '../../src/lib/storage';
import type { AvailabilitySources } from '../../src/modules/availability/service';
import type { ProviderRegistry } from '../../src/modules/catalog-import/registry';
import { createJobHandlers } from '../../src/services';
import { createDatabaseFromTemplate, databaseUrl, dropTestDatabase } from './database';

export interface TestContext {
  app: App;
  database: DatabaseHandle;
  config: AppConfig;
  /** Jobs enqueued by the app; `drain()` runs them. */
  jobs: InlineJobQueue;
  /** Emails sent by drained jobs. */
  mail: MemoryEmailSender;
  /** Uploaded files. */
  storage: MemoryStorage;
}

export interface TestAppOptions {
  config?: Partial<AppConfig>;
  configure?: AppDependencies['configure'];
  /** Called for every route as it is registered. */
  onRoute?: AppDependencies['onRoute'];
  /** Metadata providers (default: none, so tests never touch the network). */
  providers?: ProviderRegistry;
  /** Where films are streamed and albums heard (default: nowhere, so tests never touch the network). */
  availabilitySources?: AvailabilitySources;
  /**
   * How long one database statement may run (default 15 s, the API's). For a test of work that
   * runs in the background worker in production, which allows 120 s (`worker-runtime.ts`).
   */
  statementTimeoutMs?: number;
}

export const TEST_ORIGIN = 'http://localhost:3000';

export function testConfig(
  databaseUrlValue: string,
  overrides: Partial<AppConfig> = {},
): AppConfig {
  return {
    ...loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrlValue,
      WEB_ORIGINS: TEST_ORIGIN,
      LOG_LEVEL: 'silent',
    }),
    ...overrides,
  };
}

/**
 * Registers hooks that give the current test file its own migrated database and
 * app instance. Access the context inside tests via the returned getter.
 */
export function useTestApp(options: TestAppOptions = {}): () => TestContext {
  let context: TestContext | undefined;
  let databaseName: string | undefined;

  beforeAll(async () => {
    databaseName = await createDatabaseFromTemplate();
    const config = testConfig(databaseUrl(databaseName), options.config);
    const database = createDatabase({
      url: config.database.url,
      poolMax: 5,
      statementTimeoutMs: options.statementTimeoutMs,
    });
    const jobs = new InlineJobQueue();
    const mail = new MemoryEmailSender();
    const storage = new MemoryStorage();
    const app = await buildApp({
      config,
      database,
      jobs,
      email: mail,
      providers: options.providers ?? new Map(),
      availabilitySources: options.availabilitySources ?? {
        watchProviders: null,
        streamingLinks: null,
        musicLinks: null,
      },
      storage,
      logger: false,
      configure: options.configure,
      onRoute: options.onRoute,
    });
    jobs.bind(createJobHandlers(app.services));
    await app.ready();
    context = { app, database, config, jobs, mail, storage };
  });

  afterAll(async () => {
    await context?.app.close();
    await context?.database.close();
    if (databaseName) await dropTestDatabase(databaseName);
  });

  return () => {
    if (!context) throw new Error('Test context not initialised (use inside tests/hooks)');
    return context;
  };
}
