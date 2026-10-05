import { ACTIVITY_TYPES, MEDIA_KINDS } from '@rewatch/contracts';
import { hrefWith } from '@/components/tracking/filter-chips';
import { ChoiceFilter, FilterRow } from '@/components/ui/choice-filter';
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
    <FilterRow clearHref={filters.type || filters.kind ? base : undefined}>
      <ChoiceFilter
        label="Activity"
        choices={[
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
      <ChoiceFilter
        label="Works"
        choices={[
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
    </FilterRow>
  );
}
