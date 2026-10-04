import { ACCOUNT_STATUSES, USER_ROLES, type AdminUser, type Page } from '@rewatch/contracts';
import type { Metadata } from 'next';
import { PagedList } from '@/components/admin/paged-list';
import { single } from '@/components/media/media-route';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';

export const metadata: Metadata = { title: 'People · Moderation' };

export default async function PeoplePage({ searchParams }: PageProps<'/admin/users'>) {
  const query = await searchParams;
  const q = single(query.q)?.trim().slice(0, 30);
  const status = ACCOUNT_STATUSES.find((value) => value === single(query.status));
  const role = USER_ROLES.find((value) => value === single(query.role));

  const api = hrefWith('/admin/users', { q, status, role, limit: 20 });
  const initial = await apiServer<Page<AdminUser>>(api);
  const here = (changes: Record<string, string | undefined>) =>
    hrefWith('/admin/users', { q, status, role, ...changes });

  return (
    <div className="flex flex-col gap-6">
      <form action="/admin/users" method="get" role="search" className="flex gap-2">
        <label htmlFor="people-q" className="sr-only">
          Username or name
        </label>
        <input
          id="people-q"
          name="q"
          type="search"
          defaultValue={q ?? ''}
          maxLength={30}
          placeholder="Start of a username or name"
          className="h-11 min-w-0 flex-1 rounded-lg bg-surface px-3.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        {status ? <input type="hidden" name="status" value={status} /> : null}
        {role ? <input type="hidden" name="role" value={role} /> : null}
        <button
          type="submit"
          className="h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-fg hover:bg-accent-hover"
        >
          Search
        </button>
      </form>
      <div className="flex flex-col gap-3">
        <FilterChips
          scrollable
          label="Status"
          chips={[
            { label: 'Any status', href: here({ status: undefined }), active: !status },
            ...ACCOUNT_STATUSES.map((value) => ({
              label: `${value[0]!.toUpperCase()}${value.slice(1)}`,
              href: here({ status: value }),
              active: status === value,
            })),
          ]}
        />
        <FilterChips
          label="Role"
          chips={[
            { label: 'Anyone', href: here({ role: undefined }), active: !role },
            ...USER_ROLES.filter((value) => value !== 'user').map((value) => ({
              label: `${value[0]!.toUpperCase()}${value.slice(1)}s`,
              href: here({ role: value }),
              active: role === value,
            })),
          ]}
        />
      </div>
      <PagedList kind="users" initial={initial} path={api} empty="No one matches." />
    </div>
  );
}
