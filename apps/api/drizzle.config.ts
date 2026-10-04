import { defineConfig } from 'drizzle-kit';

try {
  process.loadEnvFile('../../.env');
} catch {
  // .env is optional; DATABASE_URL may come from the environment.
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://rewatch:rewatch@localhost:5432/rewatch',
  },
  casing: 'snake_case',
  strict: true,
  verbose: true,
});
