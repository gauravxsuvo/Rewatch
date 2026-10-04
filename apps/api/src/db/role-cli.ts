/**
 * Sets an account's role (`npm run admin:role -w @rewatch/api -- <username> <user|moderator|admin>`).
 * The only way to make a moderator or an admin.
 */
import { loadConfig, loadDotEnv } from '../config/env';
import { setRole } from '../modules/moderation/staff';
import { createDatabase } from './client';

loadDotEnv();
const config = loadConfig();
const [username, role] = process.argv.slice(2);

if (!username || !role) {
  console.error('Usage: npm run admin:role -w @rewatch/api -- <username> <user|moderator|admin>');
  process.exit(1);
}

const database = createDatabase({
  url: config.database.url,
  poolMax: 1,
  applicationName: 'rewatch-admin',
});

try {
  const result = await setRole(database.db, username, role);
  console.log(
    result.from === result.to
      ? `@${result.username} is already ${result.to}.`
      : `@${result.username}: ${result.from} → ${result.to}.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
