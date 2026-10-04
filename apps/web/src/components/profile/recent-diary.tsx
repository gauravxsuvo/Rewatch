import type { DiaryEntry, Page } from '@rewatch/contracts';
import Link from 'next/link';
import { MediaCard, MediaGrid } from '@/components/media/media-card';
import { Stars } from '@/components/tracking/stars';
import { apiServer } from '@/lib/api/server';
import { profileHref } from '@/lib/media';
import { formatCalendarDate } from '@/lib/tracking';
import { NextArrow } from '@/components/ui/icons';

/** The latest few diary entries on a profile, with a link to the whole diary. */
export async function RecentDiary({ username }: { username: string }) {
  let entries: DiaryEntry[];
  try {
    entries = (await apiServer<Page<DiaryEntry>>(`/users/${username}/diary?limit=6`)).items;
  } catch {
    return null; // a missing section must not take the profile down with it
  }
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="recent-heading" className="mt-10">
      <div className="mb-8 flex items-baseline justify-between gap-4">
        <h2 id="recent-heading" className="font-display text-3xl">
          Recently logged
        </h2>
        <Link
          href={profileHref(username, 'diary')}
          className="text-sm font-medium text-muted hover:text-fg"
        >
          Diary <NextArrow />
        </Link>
      </div>
      <MediaGrid>
        {entries.map((entry) => (
          <div key={entry.id} className="min-w-0">
            <MediaCard media={entry.media} uniform meta={formatCalendarDate(entry.consumedOn)} />
            {entry.rating !== null ? (
              <p className="mt-1">
                <Stars rating={entry.rating} className="text-sm" />
              </p>
            ) : null}
          </div>
        ))}
      </MediaGrid>
    </section>
  );
}
