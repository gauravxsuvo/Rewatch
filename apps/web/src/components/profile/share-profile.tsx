'use client';

import { ShareCardButton } from '@/components/share/share-card-button';

/** Share a profile as a 9:16 picture for Stories and Status. */
export function ShareProfileButton({
  username,
  self,
  iconOnly = false,
}: {
  username: string;
  self: boolean;
  /** A round button with no label, for crowded rows. */
  iconOnly?: boolean;
}) {
  return (
    <ShareCardButton
      cardPath={`/share/profile/${encodeURIComponent(username)}`}
      linkPath={`/@${username}`}
      fileName={`rewatch-${username}`}
      title={self ? 'Share your profile' : `Share @${username}`}
      alt={`Share card for @${username}`}
      trigger={iconOnly ? 'icon' : 'button'}
      label={iconOnly ? 'Share profile' : 'Share'}
    />
  );
}
