import { loadConfig, loadDotEnv } from '../config/env';
import { runMigrations } from './migrate';

loadDotEnv();
const config = loadConfig();

try {
  await runMigrations(config.database.url, process.env.MIGRATIONS_FOLDER || undefined);
  console.log('Migrations applied.');
} catch (error) {
  console.error('Migration failed:', error);
  process.exitCode = 1;
}
