import { loadConfig, loadDotEnv } from '../config/env';
import { runMigrations } from './migrate';

loadDotEnv();
const config = loadConfig();

/** A database that is still starting is worth waiting for (a deploy starts both at once). */
const RETRYABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', '57P03']);
const ATTEMPTS = Number(process.env.MIGRATE_ATTEMPTS ?? 30);
const WAIT_MS = 2_000;

/** The innermost message of a wrapped error: what the database actually said. */
function rootMessage(error: unknown): string {
  let current: unknown = error;
  while (current instanceof Error && current.cause) current = current.cause;
  return current instanceof Error ? current.message : String(current);
}

function isRetryable(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const nested = (error as { errors?: unknown[] } | null)?.errors;
  return (
    (typeof code === 'string' && RETRYABLE_CODES.has(code)) ||
    (Array.isArray(nested) && nested.length > 0 && nested.every(isRetryable))
  );
}

for (let attempt = 1; ; attempt += 1) {
  try {
    await runMigrations(config.database.url, process.env.MIGRATIONS_FOLDER || undefined);
    console.log('Migrations applied.');
    break;
  } catch (error) {
    if (attempt < ATTEMPTS && isRetryable(error)) {
      console.warn(
        `Database not ready (attempt ${attempt}/${ATTEMPTS}); retrying in ${WAIT_MS / 1000} s…`,
      );
      await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
      continue;
    }
    // The reason first, in one line (the driver wraps it in a long query dump), then everything.
    console.error(`Migration failed: ${rootMessage(error)}`);
    console.error(error);
    process.exitCode = 1;
    break;
  }
}
