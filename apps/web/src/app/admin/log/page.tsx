import {
  MODERATION_ACTIONS,
  REPORT_ENTITY_TYPES,
  type ModerationActionRecord,
  type Page,
} from '@rewatch/contracts';
import type { Metadata } from 'next';
import { PagedList } from '@/components/admin/paged-list';
import { single } from '@/components/media/media-route';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { apiServer } from '@/lib/api/server';
import { ACTION_LABEL } from '@/lib/moderation';

export const metadata: Metadata = { title: 'Decisions · Moderation' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNothing = (value: string | undefined) =>
  value && UUID.test(value) ? value : undefined;

export default async function DecisionLogPage({ searchParams }: PageProps<'/admin/log'>) {
  const query = await searchParams;
  const action = MODERATION_ACTIONS.find((value) => value === single(query.action));
  const kind = REPORT_ENTITY_TYPES.find((value) => value === single(query.kind));
  const target = uuidOrNothing(single(query.target));
  const moderator = uuidOrNothing(single(query.moderator));

  const api = hrefWith('/admin/actions', {
    action,
    entityType: kind,
    targetUserId: target,
    moderatorId: moderator,
    limit: 20,
  });
  const initial = await apiServer<Page<ModerationActionRecord>>(api);
  const here = (changes: Record<string, string | undefined>) =>
    hrefWith('/admin/log', { action, kind, target, moderator, ...changes });

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-2xl text-sm text-muted">
        Every decision, newest first. The log is append-only: a decision is never edited or removed.
        {target ? ' Showing what was decided about one person.' : ''}
        {moderator ? ' Showing the decisions of one moderator.' : ''}
      </p>
      <FilterChips
        scrollable
        label="Decision"
        chips={[
          { label: 'Every decision', href: here({ action: undefined }), active: !action },
          ...MODERATION_ACTIONS.map((value) => ({
            label: ACTION_LABEL[value].replace(/ (of|about)$/, ''),
            href: here({ action: value }),
            active: action === value,
          })),
        ]}
      />
      <PagedList
        kind="actions"
        initial={initial}
        path={api}
        empty="Nothing has been decided yet."
      />
    </div>
  );
}
