import type { CatalogProvider, ImportableKind } from '@rewatch/contracts';
import { fold } from '../search/query';
import type { ProviderRegistry } from './registry';
import type { ProviderHit } from './types';

/** Which provider is asked first, and whose result wins when two have the same work. */
const PRIORITY: readonly CatalogProvider[] = ['tmdb', 'anilist', 'musicbrainz', 'fixture'];

const CACHE_TTL_MS = 15 * 60_000;
const CACHE_MAX_ENTRIES = 500;
const PER_PROVIDER = 8;
const TOTAL = 15;
/** A lookup is interactive: a provider that has not answered by now is reported as unavailable. */
const TIMEOUT_MS = 6_000;

export type LookupHit = ProviderHit & { provider: CatalogProvider };

export interface LookupResult {
  hits: LookupHit[];
  /** Providers that did not answer in time or at all; the rest did. */
  unavailable: CatalogProvider[];
}

export interface LookupOptions {
  now?: () => number;
  timeoutMs?: number;
  log?: { warn(obj: object, msg: string): void };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Asks every enabled provider that has the kind what it knows under a name
 * (import on miss, ADR-045). Answers are kept for a quarter of an hour, so the
 * same typing by many people costs the providers one request; a failed provider
 * is never cached, and the others still answer.
 */
export function createProviderLookup(providers: ProviderRegistry, options: LookupOptions = {}) {
  const now = options.now ?? Date.now;
  const cache = new Map<string, { at: number; result: LookupResult }>();

  return async function lookup(kind: ImportableKind, query: string): Promise<LookupResult> {
    const key = `${kind}|${fold(query).trim().replace(/\s+/g, ' ')}`;
    const cached = cache.get(key);
    if (cached && now() - cached.at < CACHE_TTL_MS) return cached.result;

    const sources = PRIORITY.filter((id) => providers.get(id)?.kinds.includes(kind));
    const answers = await Promise.all(
      sources.map(async (id) => {
        try {
          const hits = await withTimeout(
            providers.get(id)!.search(kind, query, PER_PROVIDER),
            options.timeoutMs ?? TIMEOUT_MS,
          );
          return { id, hits: hits.map<LookupHit>((hit) => ({ ...hit, provider: id })) };
        } catch (error) {
          options.log?.warn({ provider: id, kind, error: String(error) }, 'provider search failed');
          return { id, hits: null };
        }
      }),
    );

    // The same title and year from two providers is one work: the first provider's wins.
    const seen = new Set<string>();
    const hits: LookupHit[] = [];
    for (const answer of answers) {
      for (const hit of answer.hits ?? []) {
        const identity = `${fold(hit.title)}|${hit.year ?? ''}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        hits.push(hit);
      }
    }
    const result: LookupResult = {
      hits: hits.slice(0, TOTAL),
      unavailable: answers.filter((answer) => answer.hits === null).map((answer) => answer.id),
    };
    if (result.unavailable.length === 0) {
      if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      cache.set(key, { at: now(), result });
    }
    return result;
  };
}

export type ProviderLookup = ReturnType<typeof createProviderLookup>;
