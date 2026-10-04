import type { Me, MyModeration } from '@rewatch/contracts';
import Link from 'next/link';
import { apiServer } from '@/lib/api/server';
import { formatDate } from '@/lib/format';
import { REASON_LABEL } from '@/lib/moderation';

/**
 * Shown to a suspended account on every page: until when, why in the
 * moderators' words, and what that means. Reading what the API says is a
 * convenience; the API refuses the writes itself.
 */
export async function SuspensionBanner({ viewer }: { viewer: Me }) {
  if (viewer.status !== 'suspended') return null;
  const mine = await apiServer<MyModeration>('/me/moderation').catch(() => null);
  const until = mine?.suspension?.until ?? viewer.suspendedUntil;
  return (
    <div role="status" className="border-t border-danger/30 bg-danger/10">
      <div className="mx-auto flex max-w-6xl flex-col gap-1 px-5 py-2.5 text-sm sm:px-8">
        <p className="text-danger">
          <span className="font-medium">Your account is suspended</span>
          {until ? <> until {formatDate(until)}</> : null}. You can read and browse, but not post,
          like, follow or change your lists and diary until then.
        </p>
        {mine?.suspension?.message ? (
          <p className="text-fg">
            {mine.suspension.category ? (
              <span className="text-muted">{REASON_LABEL[mine.suspension.category]}: </span>
            ) : null}
            {mine.suspension.message}
          </p>
        ) : null}
        <p>
          <Link href="/notifications" className="text-muted underline underline-offset-4">
            See the notice from the moderators
          </Link>
        </p>
      </div>
    </div>
  );
}
