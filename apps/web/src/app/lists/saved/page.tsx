import type { List, Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ListGrid } from '@/components/lists/list-grid';
import { apiServer } from '@/lib/api/server';
import { profileHref } from '@/lib/media';
import { requireViewer } from '@/lib/session';
import { BackArrow } from '@/components/ui/icons';

export const metadata: Metadata = { title: 'Saved lists' };

export default async function SavedListsPage() {
  const viewer = await requireViewer('/lists/saved');
  const initial = await apiServer<Page<List>>('/me/saved-lists?limit=24');
  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <p className="text-sm text-muted">
        <Link href={profileHref(viewer.username, 'lists')} className="hover:text-fg">
          <BackArrow /> Your lists
        </Link>
      </p>
      <h1 className="mt-2 font-display text-4xl leading-tight sm:text-5xl">Saved lists</h1>
      <p className="mt-2 text-muted">Other people’s lists you saved. Only you can see this page.</p>
      <div className="mt-8">
        <ListGrid
          initial={initial}
          source={{ of: 'saved' }}
          empty="You have not saved any lists. Press “Save” on a list to keep it here."
        />
      </div>
    </div>
  );
}
