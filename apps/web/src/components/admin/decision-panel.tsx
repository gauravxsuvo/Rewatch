'use client';

import {
  MODERATION_MESSAGE_MAX,
  MODERATION_NOTE_MAX,
  REPORT_REASONS,
  type AccountStatus,
  type EntityState,
  type ReportEntityType,
  type ReportReason,
  type UserRole,
} from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { moderationApi } from '@/components/moderation/api';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import {
  availableDecisions,
  REASON_LABEL,
  suspensionEnd,
  suspensionLabel,
  SUSPENSION_CHOICES,
  type DecisionChoice,
} from '@/lib/moderation';

const FIELD =
  'w-full rounded-lg bg-surface px-3.5 py-2.5 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * Decide about a thing or a person: pick what to do, say why (to them, and in a
 * private note), apply. Offers only what the rules allow from where the thing
 * stands and who is deciding; the API makes the same rules binding. Every
 * decision closes the open reports on the thing, tells the person, and is logged.
 */
export function DecisionPanel({
  entityType,
  entityId,
  entityState,
  openReports,
  role,
  person,
}: {
  entityType: ReportEntityType;
  entityId: string;
  entityState: EntityState;
  openReports: boolean;
  role: UserRole;
  person?: { status: AccountStatus; role: UserRole; suspended: boolean };
}) {
  const router = useRouter();
  const id = useId();
  const choices = availableDecisions({
    entityType,
    state: entityState,
    openReports,
    role,
    person,
  });
  const [selected, setSelected] = useState<DecisionChoice | null>(null);
  const [category, setCategory] = useState<ReportReason | ''>('');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const [days, setDays] = useState<(typeof SUSPENSION_CHOICES)[number]>(7);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (choices.length === 0) {
    return (
      <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm text-muted ring-1 ring-inset ring-line">
        {entityState === 'deleted'
          ? 'Its author deleted it, so there is nothing to decide about it. The person can still be dealt with from their page.'
          : entityState === 'gone'
            ? 'It no longer exists.'
            : 'There is nothing you can decide about this.'}
      </p>
    );
  }

  function reset() {
    setSelected(null);
    setCategory('');
    setMessage('');
    setNote('');
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || pending) return;
    if (selected.needsMessage && message.trim() === '') {
      setError('Tell the person why: they are shown what you write here.');
      return;
    }
    if (selected.severe && !window.confirm(`${selected.label}? ${selected.hint}`)) return;
    setPending(true);
    setError(null);
    setDone(null);
    try {
      const result = await moderationApi.decide({
        action: selected.action,
        entityType,
        entityId,
        ...(category ? { category } : {}),
        ...(selected.action !== 'dismiss' && message.trim() ? { message } : {}),
        ...(note.trim() ? { note } : {}),
        ...(selected.needsEnd ? { until: suspensionEnd(days) } : {}),
      });
      setDone(
        result.resolvedReports > 0
          ? `Done. ${result.resolvedReports} open ${result.resolvedReports === 1 ? 'report was' : 'reports were'} closed.`
          : 'Done.',
      );
      reset();
      router.refresh();
    } catch (failure) {
      setError(errorMessage(failure));
      // Someone may just have decided: show what stands now.
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Decisions" className="flex flex-wrap gap-2">
        {choices.map((option) => (
          <button
            key={option.action}
            type="button"
            aria-pressed={selected?.action === option.action}
            onClick={() => {
              setSelected(selected?.action === option.action ? null : option);
              setError(null);
              setDone(null);
            }}
            className={cn(
              'inline-flex h-9 items-center rounded-full px-4 text-sm font-medium ring-1 ring-inset transition-colors',
              selected?.action === option.action
                ? option.severe
                  ? 'bg-danger text-danger-fg ring-danger'
                  : 'bg-fg text-bg ring-fg'
                : option.severe
                  ? 'text-danger ring-danger/40 hover:bg-danger/10'
                  : 'text-fg ring-line hover:ring-line-strong',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      {done ? <Notice tone="success">{done}</Notice> : null}

      {selected ? (
        <form
          onSubmit={submit}
          className="flex flex-col gap-4 rounded-xl p-4 ring-1 ring-inset ring-line"
        >
          <p className="text-sm text-muted">{selected.hint}</p>

          {selected.needsEnd ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-days`} className="text-sm font-medium">
                For how long
              </label>
              <select
                id={`${id}-days`}
                value={days}
                onChange={(event) =>
                  setDays(Number(event.target.value) as (typeof SUSPENSION_CHOICES)[number])
                }
                className={cn(FIELD, 'h-11 py-0')}
              >
                {SUSPENSION_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {suspensionLabel(choice)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-category`} className="text-sm font-medium">
              Which rule <span className="text-subtle">(optional)</span>
            </label>
            <select
              id={`${id}-category`}
              value={category}
              onChange={(event) => setCategory(event.target.value as ReportReason | '')}
              className={cn(FIELD, 'h-11 py-0')}
            >
              <option value="">No category</option>
              {REPORT_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {REASON_LABEL[reason]}
                </option>
              ))}
            </select>
          </div>

          {selected.action === 'dismiss' ? null : (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-message`} className="text-sm font-medium">
                What the person is told{' '}
                <span className="text-subtle">
                  {selected.needsMessage ? '(required)' : '(optional)'}
                </span>
              </label>
              <textarea
                id={`${id}-message`}
                rows={3}
                maxLength={MODERATION_MESSAGE_MAX}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                className={FIELD}
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-note`} className="text-sm font-medium">
              Private note <span className="text-subtle">(moderators only, optional)</span>
            </label>
            <textarea
              id={`${id}-note`}
              rows={2}
              maxLength={MODERATION_NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className={FIELD}
            />
          </div>

          {error ? <Notice tone="danger">{error}</Notice> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={reset}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={selected.severe ? 'danger' : 'primary'}
              disabled={pending}
            >
              {pending ? 'Saving…' : selected.label}
            </Button>
          </div>
        </form>
      ) : error ? (
        <Notice tone="danger">{error}</Notice>
      ) : null}
    </div>
  );
}
