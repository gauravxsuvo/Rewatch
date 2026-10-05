import type { Profile } from '@rewatch/contracts';
import Link from 'next/link';
import { Portrait } from '@/components/media/artwork';
import { ButtonLink } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { fileSrc, profileHref } from '@/lib/media';
import { FollowButton } from './follow-button';
import { ProfileMenu } from './profile-menu';
import { ShareProfileButton } from './share-profile';

function Count({ href, value, label }: { href: string | null; value: number; label: string }) {
  const content = (
    <>
      <span className="font-medium tabular-nums text-fg">{value.toLocaleString('en')}</span>{' '}
      <span className="text-muted">{label}</span>
    </>
  );
  return href ? (
    <Link
      href={href}
      className="hover:underline hover:decoration-line-strong hover:underline-offset-4"
    >
      {content}
    </Link>
  ) : (
    <span>{content}</span>
  );
}

export function ProfileHeader({ profile, signedIn }: { profile: Profile; signedIn: boolean }) {
  const self = profile.relationship?.isSelf ?? false;
  const banner = fileSrc(profile.bannerUrl);
  const website = profile.websiteUrl ? new URL(profile.websiteUrl) : null;
  return (
    <header>
      {banner ? (
        // eslint-disable-next-line @next/next/no-img-element -- already-resized upload from our API
        <img
          src={banner}
          alt=""
          className="aspect-[3/1] w-full rounded-2xl object-cover ring-1 ring-inset ring-line"
        />
      ) : null}
      <div
        className={`flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between ${banner ? '-mt-12 px-2 sm:-mt-16 sm:px-6' : ''}`}
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
          <Portrait
            seed={profile.id}
            name={profile.displayName ?? profile.username}
            src={fileSrc(profile.avatarUrl)}
            size="lg"
            className={banner ? 'ring-4 ring-bg' : undefined}
          />
          <div className="min-w-0 pb-1">
            <h1 className="font-display text-4xl leading-[1.05] sm:text-5xl">
              {profile.displayName ?? profile.username}
            </h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-muted">
              <span>@{profile.username}</span>
              {profile.pronouns ? (
                <>
                  <span aria-hidden>·</span>
                  <span>{profile.pronouns}</span>
                </>
              ) : null}
              {profile.isPrivate ? (
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium ring-1 ring-line">
                  Private
                </span>
              ) : null}
              {profile.relationship?.followedBy ? (
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium ring-1 ring-line">
                  Follows you
                </span>
              ) : null}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 pb-1">
          {self ? (
            <>
              <ButtonLink href="/settings/profile" variant="secondary">
                Edit profile
              </ButtonLink>
              <ShareProfileButton username={profile.username} self />
            </>
          ) : (
            <>
              {profile.relationship?.blocking ? null : (
                <>
                  <FollowButton
                    username={profile.username}
                    initial={profile.relationship?.following ?? 'none'}
                    signedIn={signedIn}
                  />
                  <ShareProfileButton username={profile.username} self={false} iconOnly />
                </>
              )}
              {profile.relationship ? (
                <ProfileMenu
                  userId={profile.id}
                  username={profile.username}
                  muting={profile.relationship.muting}
                  blocking={profile.relationship.blocking}
                />
              ) : null}
            </>
          )}
        </div>
      </div>

      {profile.bio ? (
        <p className="mt-6 max-w-2xl whitespace-pre-line text-[15px] leading-relaxed">
          {profile.bio}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <Count
          href={profile.access.connections ? profileHref(profile.username, 'followers') : null}
          value={profile.counts.followers}
          label={profile.counts.followers === 1 ? 'follower' : 'followers'}
        />
        <Count
          href={profile.access.connections ? profileHref(profile.username, 'following') : null}
          value={profile.counts.following}
          label="following"
        />
        {profile.location ? <span className="text-muted">{profile.location}</span> : null}
        {website ? (
          <a
            href={website.toString()}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            className="text-muted underline decoration-line-strong underline-offset-4 hover:text-fg"
          >
            {website.host}
            {website.pathname === '/' ? '' : website.pathname}
          </a>
        ) : null}
        <span className="text-subtle">Joined {formatDate(profile.joinedAt)}</span>
      </div>
    </header>
  );
}
