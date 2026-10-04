'use client';

import type { MediaProgressDetail, MediaSummary } from '@rewatch/contracts';
import { MediaCard, MediaGrid } from '@/components/media/media-card';
import { percent } from '@/lib/tracking';
import { trackingApi, useTracked } from './use-tracking';

/** A series' seasons as cards; signed-in viewers see how far they are through each. */
export function SeasonGrid({
  seriesId,
  seriesTitle,
  seasons,
  signedIn,
}: {
  seriesId: string;
  seriesTitle: string;
  seasons: MediaSummary[];
  signedIn: boolean;
}) {
  const tracked = useTracked<MediaProgressDetail>(
    signedIn ? () => trackingApi.progress(seriesId) : null,
  );
  const progress = new Map(tracked.data?.children.map((child) => [child.id, child]) ?? []);

  return (
    <MediaGrid>
      {seasons.map((season) => {
        const seen = progress.get(season.id);
        return (
          <div key={season.id} className="min-w-0">
            <MediaCard
              media={{ ...season, byline: seriesTitle }}
              caption={season.position === 0 ? 'Specials' : `Season ${season.position}`}
              meta={season.releaseYear ? String(season.releaseYear) : null}
            />
            {seen ? (
              <div className="mt-2">
                <div
                  role="progressbar"
                  aria-label={`Season ${season.position} watched`}
                  aria-valuemin={0}
                  aria-valuemax={seen.total}
                  aria-valuenow={seen.completed}
                  className="h-1.5 overflow-hidden rounded-full bg-surface-2"
                >
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${percent(seen.completed, seen.total)}%` }}
                  />
                </div>
                <p className="mt-1 text-xs tabular-nums text-subtle">
                  {seen.completed}/{seen.total} watched
                </p>
              </div>
            ) : null}
          </div>
        );
      })}
    </MediaGrid>
  );
}
