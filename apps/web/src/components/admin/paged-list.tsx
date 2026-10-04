'use client';

import type {
  AdminContent,
  AdminUser,
  AuditEntry,
  ModerationActionRecord,
  Page,
  ReportCase,
} from '@rewatch/contracts';
import { useState } from 'react';
import { moderationApi } from '@/components/moderation/api';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Notice } from '@/components/ui/notice';
import { ActionRow, AuditRow, CaseRow, ContentRow, UserRow } from './rows';
import { NextArrow } from '@/components/ui/icons';

/** Which rows a list shows. */
type Kind = 'cases' | 'content' | 'actions' | 'users' | 'audit';

type ItemOf = {
  cases: ReportCase;
  content: AdminContent;
  actions: ModerationActionRecord;
  users: AdminUser;
  audit: AuditEntry;
};

function Item({ kind, item }: { kind: Kind; item: ItemOf[Kind] }) {
  switch (kind) {
    case 'cases':
      return <CaseRow item={item as ReportCase} />;
    case 'content':
      return <ContentRow item={item as AdminContent} />;
    case 'actions':
      return <ActionRow item={item as ModerationActionRecord} />;
    case 'users':
      return <UserRow item={item as AdminUser} />;
    case 'audit':
      return <AuditRow item={item as AuditEntry} />;
  }
}

/** What makes a row the same row when pages overlap. */
function keyOf(kind: Kind, item: ItemOf[Kind]): string {
  switch (kind) {
    case 'cases': {
      const found = item as ReportCase;
      return `${found.entityType}:${found.entityId}`;
    }
    case 'content': {
      const found = item as AdminContent;
      return `${found.kind}:${found.id}`;
    }
    default:
      return (item as { id: string }).id;
  }
}

/**
 * A list the server rendered the first page of, that loads the rest on request.
 * `path` is the API path with its filters; `empty` is what to say when there is nothing.
 */
export function PagedList<K extends Kind>({
  kind,
  initial,
  path,
  empty,
}: {
  kind: K;
  initial: Page<ItemOf[K]>;
  path: string;
  empty: string;
}) {
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function more() {
    if (!cursor) return;
    setLoading(true);
    setError(null);
    try {
      const page = await moderationApi.more<ItemOf[K]>(path, cursor);
      setItems((have) => {
        const seen = new Set(have.map((item) => keyOf(kind, item)));
        return [...have, ...page.items.filter((item) => !seen.has(keyOf(kind, item)))];
      });
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  if (items.length === 0) {
    return (
      <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
        {empty}
      </p>
    );
  }
  return (
    <div>
      <ul className="flex flex-col gap-2.5">
        {items.map((item) => (
          <li key={keyOf(kind, item)}>
            <Item kind={kind} item={item} />
          </li>
        ))}
      </ul>
      {error ? (
        <Notice tone="danger" className="mt-4">
          {error}
        </Notice>
      ) : null}
      {cursor ? (
        <button
          type="button"
          onClick={() => void more()}
          disabled={loading}
          className="mt-5 text-sm font-medium text-muted hover:text-fg disabled:opacity-60"
        >
          {loading ? (
            'Loading…'
          ) : (
            <>
              Load more <NextArrow />
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}
