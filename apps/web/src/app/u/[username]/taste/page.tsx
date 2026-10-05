import type { TasteMatch, TasteProfile } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import Link from 'next/link';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { ScoreRing } from '@/components/taste/match-view';
import { TasteView } from '@/components/taste/taste-view';
import { ButtonLink } from '@/components/ui/button';
import { apiServer } from '@/lib/api/server';
import { orNotFound } from '@/lib/catalog';
import { getProfile } from '@/lib/profiles';
import { favouritesLine, matchHref, notReadyMessage, scoreWord } from '@/lib/taste';
import { NextArrow } from '@/components/ui/icons';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/taste'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return profileMetadata(profile, `Taste of @${profile.username}`);
}

/** What a visitor sees above someone's Taste DNA: how their own taste compares. */
async function MatchTeaser({ username }: { username: string }) {
  const match = await apiServer<TasteMatch>(`/taste/match/${username}`).catch(() => null);
  if (!match) return null;
  if (match.status !== 'ready' || match.score === null) {
    return (
      <p className="rounded-2xl px-5 py-4 text-sm text-muted ring-1 ring-inset ring-line">
        {notReadyMessage(match)}
      </p>
    );
  }
  const shared = favouritesLine(match.lovedTogether);
  return (
    <Link
      href={matchHref(username)}
      className="flex items-center gap-5 rounded-2xl p-5 ring-1 ring-line transition-colors hover:ring-line-strong"
    >
      <ScoreRing score={match.score} size="sm" />
      <span className="min-w-0">
        <span className="block font-display text-2xl leading-tight">{scoreWord(match.score)}</span>
        <span className="mt-0.5 block text-sm text-muted">
          You and @{username} are a {match.score}% match{shared ? ` · ${shared}` : ''}. See why{' '}
          <NextArrow />
        </span>
      </span>
    </Link>
  );
}

export default async function TastePage({ params }: PageProps<'/u/[username]/taste'>) {
  const { username } = await params;
  const profile = await getProfile(username);
  const taste = await orNotFound(apiServer<TasteProfile>(`/users/${profile.username}/taste`));
  const self = profile.relationship?.isSelf ?? false;
  const signedIn = profile.relationship !== null;

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Taste" active="taste" />
      <div className="mt-8 space-y-6">
        {self ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4 ring-1 ring-inset ring-line">
            <p className="text-sm text-muted">
              Others see this too when your diary and ratings are public.
            </p>
            <ButtonLink href="/people" variant="secondary" size="sm">
              People with your taste
            </ButtonLink>
          </div>
        ) : signedIn ? (
          <MatchTeaser username={profile.username} />
        ) : (
          <p className="rounded-2xl px-5 py-4 text-sm text-muted ring-1 ring-inset ring-line">
            <Link
              href={`/login?next=${encodeURIComponent(`/@${profile.username}/taste`)}`}
              className="font-medium text-fg underline underline-offset-4"
            >
              Log in
            </Link>{' '}
            to see how your taste compares with @{profile.username}’s.
          </p>
        )}
        <TasteView profile={taste} self={self} />
      </div>
    </div>
  );
}
