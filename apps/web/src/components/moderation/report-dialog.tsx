'use client';

import type { ReportEntityType, ReportReason } from '@rewatch/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { FlagIcon } from '@/components/ui/icons';
import { Modal } from '@/components/ui/modal';
import { Notice } from '@/components/ui/notice';
import { ApiError } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import {
  NOUN,
  REASON_HINT,
  REASON_LABEL,
  REPORT_DETAILS_LIMIT,
  reasonsFor,
} from '@/lib/moderation';
import { moderationApi } from './api';

/** What went wrong in words that help, for the few things that can. */
function reportError(failure: unknown): string {
  if (failure instanceof ApiError) {
    if (failure.status === 404) {
      return 'This is no longer available, so there is nothing to report.';
    }
    if (failure.code === 'account_suspended') {
      return 'Your account is suspended, so you cannot send reports right now.';
    }
    if (failure.code === 'own_content') return 'You cannot report your own content.';
  }
  return errorMessage(failure);
}

function ReportForm({
  entityType,
  entityId,
  onClose,
}: {
  entityType: ReportEntityType;
  entityId: string;
  onClose: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason || pending) return;
    setPending(true);
    setError(null);
    try {
      await moderationApi.report({
        entityType,
        entityId,
        reason,
        ...(details.trim() ? { details } : {}),
      });
      setSent(true);
    } catch (failure) {
      setError(reportError(failure));
    } finally {
      setPending(false);
    }
  }

  if (sent) {
    return (
      <div className="flex flex-col gap-4">
        <Notice tone="success">
          Thank you. A moderator will take a look. The person will not be told it was you.
        </Notice>
        <div className="flex justify-end">
          <Button onClick={onClose} data-autofocus>
            Done
          </Button>
        </div>
      </div>
    );
  }

  const left = REPORT_DETAILS_LIMIT - details.length;
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-sm font-medium">What is wrong with it?</legend>
        {reasonsFor(entityType).map((option, index) => (
          <label
            key={option}
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-lg p-3 ring-1 ring-inset transition-colors hover:bg-surface-2',
              reason === option ? 'bg-accent/5 ring-accent/50' : 'ring-line',
            )}
          >
            <input
              type="radio"
              name={`${id}-reason`}
              value={option}
              checked={reason === option}
              onChange={() => setReason(option)}
              data-autofocus={index === 0 ? true : undefined}
              className="mt-1 accent-accent"
            />
            <span>
              <span className="block text-sm font-medium">{REASON_LABEL[option]}</span>
              <span className="block text-sm text-muted">{REASON_HINT[option]}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-details`} className="text-sm font-medium">
          Anything the moderators should know? <span className="text-subtle">(optional)</span>
        </label>
        <textarea
          id={`${id}-details`}
          rows={3}
          value={details}
          onChange={(event) => setDetails(event.target.value)}
          className="w-full resize-y rounded-lg bg-surface px-3.5 py-2.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <span
          className={cn('text-xs tabular-nums', left < 0 ? 'text-danger' : 'text-subtle')}
          aria-live="polite"
        >
          {left.toLocaleString('en')}
        </span>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      <p className="text-sm text-subtle">
        Moderators judge reports against the{' '}
        <Link
          href="/guidelines"
          target="_blank"
          className="text-muted underline underline-offset-4 hover:text-fg"
        >
          Community Guidelines
        </Link>
        .
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!reason || left < 0 || pending}>
          {pending ? 'Sending…' : 'Send report'}
        </Button>
      </div>
    </form>
  );
}

/**
 * A "Report" button for a review, comment, list or profile. Signed-out visitors
 * are sent to log in. The report goes to the moderators; the person reported is
 * never told who sent it.
 */
export function ReportButton({
  entityType,
  entityId,
  signedIn,
  label = 'Report',
  className,
}: {
  entityType: ReportEntityType;
  entityId: string;
  signedIn: boolean;
  label?: string;
  className?: string;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const noun = NOUN[entityType];
  const style = cn(
    'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted hover:bg-surface-2 hover:text-fg',
    className,
  );

  if (!signedIn) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        className={style}
        aria-label={`Log in to report this ${noun}`}
      >
        <FlagIcon className="size-4" />
        {label}
      </Link>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={style}
        aria-label={`Report this ${noun}`}
      >
        <FlagIcon className="size-4" />
        {label}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Report this ${noun}`}
        subtitle="Reports are private."
        size="sm"
      >
        <ReportForm entityType={entityType} entityId={entityId} onClose={() => setOpen(false)} />
      </Modal>
    </>
  );
}
