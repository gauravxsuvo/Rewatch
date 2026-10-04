import type { MergeCandidate, MergeCounts, MergeEntity } from '@rewatch/contracts';
import { KIND_LABEL, mediaHref, personHref } from './media';

export const ENTITY_LABEL: Record<MergeEntity, { one: string; many: string }> = {
  media: { one: 'work', many: 'Films, series & albums' },
  person: { one: 'person', many: 'People, bands & studios' },
};

/** Name, one line of context and link of a work or person in the merge tool. */
export function candidateLine(candidate: MergeCandidate): {
  id: string;
  title: string;
  detail: string;
  href: string;
} {
  if (candidate.entity === 'media') {
    const { media } = candidate;
    return {
      id: media.id,
      title: media.title,
      detail: [KIND_LABEL[media.kind], media.releaseYear, media.byline].filter(Boolean).join(' · '),
      href: mediaHref(media.address),
    };
  }
  const { person } = candidate;
  return {
    id: person.id,
    title: person.name,
    detail: person.domain === 'music' ? 'Artist or band' : 'Person or studio',
    href: personHref(person),
  };
}

const ROWS: Array<{ key: keyof MergeCounts; label: string }> = [
  { key: 'trackers', label: 'People who rated, logged or liked it' },
  { key: 'diaryEntries', label: 'Diary entries' },
  { key: 'backlogItems', label: 'Backlog entries' },
  { key: 'favourites', label: 'Favourites' },
  { key: 'reviews', label: 'Reviews' },
  { key: 'discussions', label: 'Discussions' },
  { key: 'listItems', label: 'List entries' },
  { key: 'activities', label: 'Activity' },
  { key: 'credits', label: 'Credits' },
  { key: 'matchedChildren', label: 'Seasons, episodes and tracks merged one by one' },
  { key: 'movedChildren', label: 'Seasons, episodes and tracks that move across' },
];

/** What moves, without the rows that are zero. */
export function movedRows(counts: MergeCounts): Array<{ label: string; value: number }> {
  return ROWS.filter((row) => counts[row.key] > 0).map((row) => ({
    label: row.label,
    value: counts[row.key],
  }));
}

/** The places where two things for one person collide, and what the merge does about it. */
export function collisionNotes(counts: MergeCounts): string[] {
  const notes: string[] = [];
  const people = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'person' : 'people'}`;
  if (counts.trackerCollisions > 0) {
    notes.push(
      `${people(counts.trackerCollisions)} tracked both: the newer rating and the further status are kept.`,
    );
  }
  if (counts.reviewCollisions > 0) {
    notes.push(
      `${people(counts.reviewCollisions)} reviewed both: the older review is deleted, its text with it.`,
    );
  }
  if (counts.listCollisions > 0) {
    notes.push(
      `${counts.listCollisions.toLocaleString('en')} ${counts.listCollisions === 1 ? 'list holds' : 'lists hold'} both: the duplicate’s entry is dropped.`,
    );
  }
  return notes;
}

/** One line for the log: what was merged and how much came with it. */
export function mergeSummary(counts: Record<string, number>): string {
  const parts = [
    counts.trackers ? `${counts.trackers.toLocaleString('en')} tracked` : null,
    counts.reviews ? `${counts.reviews.toLocaleString('en')} reviews` : null,
    counts.listItems ? `${counts.listItems.toLocaleString('en')} list entries` : null,
    counts.credits ? `${counts.credits.toLocaleString('en')} credits` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'nothing to move';
}
