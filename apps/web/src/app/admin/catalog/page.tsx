import type { MergeLogEntry, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { MergeTool } from '@/components/admin/merge-tool';
import { single } from '@/components/media/media-route';
import { apiServer } from '@/lib/api/server';
import { mergeSummary } from '@/lib/catalog-admin';
import { formatDate } from '@/lib/format';
import { profileHref } from '@/lib/media';
import { NextArrow } from '@/components/ui/icons';

export const metadata: Metadata = { title: 'Catalog · Moderation' };

export default async function CatalogPage({ searchParams }: PageProps<'/admin/catalog'>) {
  const cursor = single((await searchParams).cursor);
  const query = new URLSearchParams({ limit: '15' });
  if (cursor) query.set('cursor', cursor);
  const log = await apiServer<Page<MergeLogEntry>>(`/admin/catalog/merges?${query}`);

  return (
    <div className="flex flex-col gap-10">
      <section>
        <h2 className="font-display text-2xl">Merge duplicates</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          The same film, series, album or person can arrive twice when two sources know it under
          different ids. Merging keeps one and turns the other into a redirect: everything people
          did with the duplicate (ratings, diary, reviews, lists and favourites) moves to the one
          that stays. It cannot be undone.
        </p>
        <div className="mt-6">
          <MergeTool />
        </div>
      </section>

      <section aria-labelledby="merge-log">
        <h2 id="merge-log" className="font-display text-2xl">
          Merges so far
        </h2>
        {log.items.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Nothing has been merged yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line rounded-xl ring-1 ring-line">
            {log.items.map((entry) => (
              <li key={entry.id} className="px-4 py-3 text-sm">
                <p>
                  <span className="font-medium">{entry.fromTitle}</span>{' '}
                  <NextArrow className="text-subtle" />{' '}
                  <span className="font-medium">{entry.intoTitle}</span>{' '}
                  <span className="rounded-full px-2 py-0.5 text-xs text-subtle ring-1 ring-inset ring-line">
                    {entry.entity === 'media' ? 'work' : 'person'}
                  </span>
                </p>
                <p className="mt-1 text-subtle">
                  {formatDate(entry.createdAt)}
                  {entry.actor ? (
                    <>
                      {' · '}
                      <Link
                        href={profileHref(entry.actor.username)}
                        className="hover:text-fg hover:underline"
                      >
                        @{entry.actor.username}
                      </Link>
                    </>
                  ) : null}
                  {' · '}
                  {mergeSummary(entry.counts)}
                </p>
                {entry.note ? <p className="mt-1 text-muted">{entry.note}</p> : null}
              </li>
            ))}
          </ul>
        )}
        {log.nextCursor ? (
          <div className="mt-6">
            <Link
              href={`/admin/catalog?cursor=${encodeURIComponent(log.nextCursor)}`}
              className="text-sm font-medium text-muted hover:text-fg"
            >
              Older <NextArrow />
            </Link>
          </div>
        ) : null}
      </section>
    </div>
  );
}
