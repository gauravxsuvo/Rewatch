'use client';

import { passwordConfirmationBodySchema } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { formatDate } from '@/lib/format';
import { formDataObject, useApiForm } from '@/lib/forms';

type Action = 'deactivate' | 'delete';

const COPY: Record<
  Action,
  { title: string; body: string; open: string; confirm: string; pending: string }
> = {
  deactivate: {
    title: 'Deactivate account',
    body: 'Your profile and activity are hidden and you’re signed out everywhere. Log in again any time to reactivate.',
    open: 'Deactivate…',
    confirm: 'Deactivate',
    pending: 'Deactivating…',
  },
  delete: {
    title: 'Delete account',
    body: 'Your account is deactivated now and permanently erased after 30 days, with everything you’ve logged. Logging in before then cancels the deletion.',
    open: 'Delete…',
    confirm: 'Delete my account',
    pending: 'Scheduling deletion…',
  },
};

export function DangerZone() {
  const [open, setOpen] = useState<Action | null>(null);
  const [purgeAfter, setPurgeAfter] = useState<string | null>(null);

  if (purgeAfter) return <DeletionScheduled purgeAfter={purgeAfter} />;

  return (
    <div className="flex flex-col gap-4">
      {(Object.keys(COPY) as Action[]).map((action) => (
        <div key={action} className="rounded-xl p-5 ring-1 ring-line">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-md">
              <h3 className="font-medium">{COPY[action].title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">{COPY[action].body}</p>
            </div>
            {open === action ? null : (
              <Button variant="secondary" size="sm" onClick={() => setOpen(action)}>
                {COPY[action].open}
              </Button>
            )}
          </div>
          {open === action ? (
            <ConfirmWithPassword
              action={action}
              onCancel={() => setOpen(null)}
              onDeleted={setPurgeAfter}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function ConfirmWithPassword({
  action,
  onCancel,
  onDeleted,
}: {
  action: Action;
  onCancel: () => void;
  onDeleted: (purgeAfter: string) => void;
}) {
  const router = useRouter();
  const { pending, fieldErrors, formError, submit } = useApiForm();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit(
      passwordConfirmationBodySchema,
      formDataObject(event.currentTarget),
      async (input) => {
        if (action === 'deactivate') {
          await apiClient('/me/deactivate', { method: 'POST', body: input });
          router.replace('/');
          router.refresh();
          return;
        }
        const result = await apiClient<{ purgeAfter: string }>('/me/delete', {
          method: 'POST',
          body: input,
        });
        onDeleted(result.purgeAfter);
      },
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="mt-5 flex flex-col gap-4 border-t border-line pt-5"
    >
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Confirm with your password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        error={fieldErrors.password}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? COPY[action].pending : COPY[action].confirm}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function DeletionScheduled({ purgeAfter }: { purgeAfter: string }) {
  const router = useRouter();
  return (
    <div className="flex flex-col items-start gap-5">
      <Notice>
        Your account is deactivated and will be permanently deleted on{' '}
        <strong className="font-medium">{formatDate(purgeAfter)}</strong>. Log in before then if you
        change your mind.
      </Notice>
      <Button
        variant="secondary"
        onClick={() => {
          router.replace('/');
          router.refresh();
        }}
      >
        Leave Rewatch
      </Button>
    </div>
  );
}
