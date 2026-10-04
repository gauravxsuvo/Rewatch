import type { Activity, Me, Page } from '@rewatch/contracts';
import { ButtonLink } from '@/components/ui/button';
import { activityQuery, type ActivityFilters } from '@/lib/activity';
import { apiServer } from '@/lib/api/server';
import { ActivityFeed } from './activity-feed';
import { ActivityFilterBar } from './filter-bar';

/** The home page of someone signed in: what the people they follow have been up to. */
export async function HomeFeed({ viewer, filters }: { viewer: Me; filters: ActivityFilters }) {
  const initial = await apiServer<Page<Activity>>(`/feed?${activityQuery(filters)}`);
  const filtered = Boolean(filters.type || filters.kind);
  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <p className="text-sm text-muted">@{viewer.username}</p>
      <h1 className="mt-1 font-display text-4xl leading-tight sm:text-5xl">Your feed</h1>
      <p className="mt-2 text-muted">
        What the people you follow have been watching and listening to.
      </p>

      <div className="mt-8">
        <ActivityFilterBar base="/" filters={filters} />
      </div>

      <div className="mt-10">
        <ActivityFeed
          initial={initial}
          source={{ of: 'feed' }}
          filters={filters}
          viewerId={viewer.id}
          empty={
            <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
              <p className="font-display text-2xl">
                {filtered ? 'Nothing here yet' : 'Your feed is quiet'}
              </p>
              <p className="mx-auto mt-2 max-w-md text-muted">
                {filtered
                  ? 'No one you follow has done this lately. Try another filter.'
                  : 'Follow people and what they log, rate, review and list shows up here. Open anyone’s profile to follow them.'}
              </p>
              {filtered ? null : (
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <ButtonLink href="/for-you">Picked for you</ButtonLink>
                  <ButtonLink href="/people" variant="secondary">
                    People with your taste
                  </ButtonLink>
                  <ButtonLink href="/moods" variant="secondary">
                    Pick a mood
                  </ButtonLink>
                  <ButtonLink href="/browse" variant="secondary">
                    Browse the catalog
                  </ButtonLink>
                  <ButtonLink href={`/@${viewer.username}`} variant="secondary">
                    Your profile
                  </ButtonLink>
                </div>
              )}
            </div>
          }
        />
      </div>
    </div>
  );
}
