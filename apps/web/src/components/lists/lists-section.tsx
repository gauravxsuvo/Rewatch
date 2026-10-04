import type { List, Page } from '@rewatch/contracts';
import { apiServer } from '@/lib/api/server';
import { ListGrid } from './list-grid';

/** "Lists containing this": the public lists that include a work, most liked first. Absent when there are none. */
export async function ListsSection({ mediaId, title }: { mediaId: string; title: string }) {
  let initial: Page<List>;
  try {
    initial = await apiServer<Page<List>>(`/media/${mediaId}/lists?sort=popular&limit=6`);
  } catch {
    return null; // lists failing must not take the page down with them
  }
  if (initial.items.length === 0) return null;
  return (
    <section
      id="lists"
      aria-labelledby="lists-heading"
      className="scroll-mt-24 border-t border-line py-10 sm:py-12"
    >
      <h2 id="lists-heading" className="font-display text-2xl sm:text-3xl">
        Lists
      </h2>
      <p className="mb-8 mt-1 text-sm text-muted">Lists that include {title}.</p>
      <ListGrid initial={initial} source={{ of: 'media', mediaId, sort: 'popular' }} empty="" />
    </section>
  );
}
