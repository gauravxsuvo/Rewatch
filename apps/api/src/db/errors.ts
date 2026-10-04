interface PgError {
  code?: string;
  constraint?: string;
}

/** Drizzle wraps driver errors (`DrizzleQueryError.cause`); look through the chain. */
function pgError(error: unknown): PgError | undefined {
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    if (typeof current === 'object' && 'code' in current && typeof current.code === 'string') {
      return current as PgError;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** `23505 unique_violation`, optionally for a specific constraint/unique index. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const pg = pgError(error);
  return pg?.code === '23505' && (constraint === undefined || pg.constraint === constraint);
}
