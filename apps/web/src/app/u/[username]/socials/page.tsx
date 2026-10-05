import { SOCIAL_LABEL, socialDisplay } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { profileMetadata } from '@/lib/og-meta';
import { SocialIcon } from '@/components/profile/social-icon';
import { ProfileSubHeader } from '@/components/profile/profile-tabs';
import { ButtonLink } from '@/components/ui/button';
import { ExternalLinkIcon } from '@/components/ui/icons';
import { getProfile } from '@/lib/profiles';

export async function generateMetadata({
  params,
}: PageProps<'/u/[username]/socials'>): Promise<Metadata> {
  const profile = await getProfile((await params).username);
  return profileMetadata(profile, `Socials of @${profile.username}`);
}

export default async function SocialsPage({ params }: PageProps<'/u/[username]/socials'>) {
  const { username } = await params;
  const profile = await getProfile(username);
  const self = profile.relationship?.isSelf ?? false;

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <ProfileSubHeader profile={profile} title="Socials" active="socials" />

      <div className="mt-10">
        {profile.socials.length > 0 ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {profile.socials.map((link) => (
              <li key={link.platform}>
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow ugc"
                  className="group flex items-center gap-4 rounded-2xl p-4 ring-1 ring-line transition-colors hover:bg-surface hover:ring-line-strong"
                >
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface-2 text-lg text-fg ring-1 ring-inset ring-line">
                    <SocialIcon platform={link.platform} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium uppercase tracking-wider text-subtle">
                      {SOCIAL_LABEL[link.platform]}
                    </span>
                    <span className="block truncate font-medium">
                      {socialDisplay(link.platform, link.handle)}
                    </span>
                  </span>
                  <ExternalLinkIcon className="size-4 shrink-0 text-subtle transition-colors group-hover:text-fg" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-2xl px-6 py-14 text-center ring-1 ring-inset ring-line">
            <p className="font-display text-2xl">
              {self ? 'Nothing here yet' : 'No socials to show'}
            </p>
            {self ? (
              <>
                <p className="mx-auto mt-2 max-w-sm text-muted">
                  Add your Instagram, Letterboxd, Bluesky and more, so people can find you
                  elsewhere.
                </p>
                <div className="mt-6 flex justify-center">
                  <ButtonLink href="/settings/profile">Add your links</ButtonLink>
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
