import { ACTIVITY_TYPES, MEDIA_KINDS } from '@rewatch/contracts';
import { FilterChips, hrefWith } from '@/components/tracking/filter-chips';
import { KIND_FILTER_LABEL, TYPE_LABEL, type ActivityFilters } from '@/lib/activity';

/** Narrow activity by what was done and by the kind of work; the choice lives in the address. */
export function ActivityFilterBar({
  base,
  filters,
}: {
  /** The page's own path. */
  base: string;
  filters: ActivityFilters;
}) {
  return (
    <div className="flex flex-col gap-3">
      <FilterChips
        label="Kind of activity"
        chips={[
          {
            label: 'Everything',
            href: hrefWith(base, { kind: filters.kind }),
            active: !filters.type,
          },
          ...ACTIVITY_TYPES.map((type) => ({
            label: TYPE_LABEL[type],
            href: hrefWith(base, { type, kind: filters.kind }),
            active: filters.type === type,
          })),
        ]}
      />
      <FilterChips
        label="Kind of work"
        chips={[
          {
            label: 'All works',
            href: hrefWith(base, { type: filters.type }),
            active: !filters.kind,
          },
          ...MEDIA_KINDS.map((kind) => ({
            label: KIND_FILTER_LABEL[kind],
            href: hrefWith(base, { type: filters.type, kind }),
            active: filters.kind === kind,
          })),
        ]}
      />
    </div>
  );
}
