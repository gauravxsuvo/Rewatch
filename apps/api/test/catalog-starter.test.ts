import type { CatalogProvider, ImportableKind } from '@rewatch/contracts';
import { describe, expect, it } from 'vitest';
import {
  STARTER_THRESHOLD,
  STARTER_WORKS,
  importStarterCatalog,
  type StarterDeps,
} from '../src/modules/catalog-import/starter';
import { useTestApp } from './support/app';
import { worksFor } from './support/works';

const ctx = useTestApp();
const works = worksFor(ctx);

function deps(overrides: Partial<StarterDeps> & { fail?: Set<string> } = {}) {
  const imported: string[] = [];
  const reports: string[] = [];
  const catalog: StarterDeps['catalog'] = {
    async importFromProvider(provider: CatalogProvider, kind: ImportableKind, id: string) {
      if (overrides.fail?.has(id)) throw new Error('provider unavailable');
      if (id === '1') return { status: 'skipped' as const, reason: 'not_found' };
      imported.push(`${provider}:${kind}:${id}`);
      return { status: 'imported' as const };
    },
  };
  return {
    imported,
    reports,
    deps: {
      db: ctx().database.db,
      catalog,
      enabled: ['tmdb', 'anilist'] as CatalogProvider[],
      report: (line: string) => reports.push(line),
      ...overrides,
    } satisfies StarterDeps,
  };
}

describe('the starter catalog', () => {
  it('loads every work of the enabled providers into an empty catalog, and reports each', async () => {
    const { deps: d, imported, reports } = deps();
    const result = await importStarterCatalog(d);
    const wanted = STARTER_WORKS.filter((w) => ['tmdb', 'anilist'].includes(w.provider));
    // One AniList id is answered "not found" by the stand-in, the rest import.
    expect(result).toEqual({
      imported: wanted.length - 1,
      present: 0,
      failed: 1,
      skipped: false,
    });
    expect(imported).toHaveLength(wanted.length - 1);
    expect(reports.length).toBe(wanted.length);
  });

  it('leaves out providers that are switched off', async () => {
    const { deps: d, imported } = deps({ enabled: ['anilist'] });
    await importStarterCatalog(d);
    expect(imported.length).toBeGreaterThan(0);
    expect(imported.every((line) => line.startsWith('anilist:'))).toBe(true);
  });

  it('carries on after a provider error and counts it', async () => {
    const { deps: d } = deps({ fail: new Set(['27205', '550']) });
    const result = await importStarterCatalog(d);
    expect(result.failed).toBe(3); // the two that threw and the one answered "not found"
    expect(result.imported).toBeGreaterThan(30);
  });

  it('does nothing once the catalog is no longer nearly empty', async () => {
    for (let i = 0; i < STARTER_THRESHOLD; i++) await works.film();
    const { deps: d, imported } = deps();
    expect(await importStarterCatalog(d)).toEqual({
      imported: 0,
      present: 0,
      failed: 0,
      skipped: true,
    });
    expect(imported).toEqual([]);
    // Unless asked to (the command line).
    expect((await importStarterCatalog(d, { force: true })).skipped).toBe(false);
  });
});
