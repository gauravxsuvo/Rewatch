import { defineConfig } from 'tsup';

export default defineConfig({
  entry: [
    'src/main.ts',
    'src/worker.ts',
    'src/db/migrate-cli.ts',
    'src/db/seed-cli.ts',
    'src/db/role-cli.ts',
    'src/db/import-popular-cli.ts',
  ],
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // Workspace packages ship TypeScript source; bundle them into the output.
  noExternal: [/^@rewatch\//],
});
