import type { TastePeople } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PeopleList } from '@/components/taste/people-list';
import { ButtonLink } from '@/components/ui/button';
import { apiServer } from '@/lib/api/server';
import { requireViewer } from '@/lib/session';
import { tasteHref } from '@/lib/taste';

export const metadata: Metadata = {
  title: 'People with your taste',
  description: 'People whose taste is closest to yours.',
  robots: { index: false },
};

export default async function PeoplePage() {
  const viewer = await requireViewer('/people');
  const people = await apiServer<TastePeople>('/me/taste/people?limit=24');

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <p className="text-sm text-muted">@{viewer.username}</p>
      <h1 className="mt-1 font-display text-4xl leading-tight sm:text-5xl">
        People with your taste
      </h1>
      <p className="mt-2 text-muted">
        The people whose watching and listening is closest to yours: what you both love, how you
        rate what you both saw, what you lean towards.
      </p>

      <div className="mt-10">
        {!people.ready ? (
          <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
            <p className="font-display text-2xl">A few more titles first</p>
            <p className="mx-auto mt-2 max-w-md text-muted">
              Rate, log or mark watched at least {people.need} titles and Rewatch can find people
              like you. You have {people.titles}.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <ButtonLink href="/explore">Find something</ButtonLink>
            </div>
          </div>
        ) : people.items.length === 0 ? (
          <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
            <p className="font-display text-2xl">No one close yet</p>
            <p className="mx-auto mt-2 max-w-md text-muted">
              Nobody who shares their ratings and diary has a taste near yours yet. The more you
              rate, the better the search gets, and new people join every day.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <ButtonLink href="/explore" variant="secondary">
                Explore
              </ButtonLink>
              <ButtonLink href={tasteHref(viewer.username)} variant="secondary">
                Your Taste DNA
              </ButtonLink>
            </div>
          </div>
        ) : (
          <PeopleList items={people.items} />
        )}
      </div>

      <p className="mt-10 text-xs leading-relaxed text-subtle">
        Only people whose diary and ratings are open to you appear, and never anyone you follow,
        have blocked or muted. The same goes for you: if you keep your diary or ratings private,
        nobody is offered your taste and nobody can match with you. Change that in your{' '}
        <Link href="/settings/privacy" className="underline underline-offset-4">
          privacy settings
        </Link>
        . The list is worked out when you open it, at most every few hours.
      </p>
    </div>
  );
}
