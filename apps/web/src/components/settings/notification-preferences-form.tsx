'use client';

import type { NotificationPreferences, OptionalNotificationType } from '@rewatch/contracts';
import { useState } from 'react';
import { notificationsApi } from '@/components/notifications/api';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Notice } from '@/components/ui/notice';
import { PREFERENCE_GROUPS } from '@/lib/notifications';

/** One switch per kind of notification; each change saves at once. */
export function NotificationPreferencesForm({ initial }: { initial: NotificationPreferences }) {
  const [on, setOn] = useState(
    () => new Map(initial.items.map((item) => [item.type, item.inApp] as const)),
  );
  const [saving, setSaving] = useState<OptionalNotificationType | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(type: OptionalNotificationType) {
    const next = !(on.get(type) ?? true);
    setSaving(type);
    setError(null);
    setOn((current) => new Map(current).set(type, next));
    try {
      const saved = await notificationsApi.savePreferences([{ type, inApp: next }]);
      setOn(new Map(saved.items.map((item) => [item.type, item.inApp] as const)));
    } catch (failure) {
      setOn((current) => new Map(current).set(type, !next));
      setError(errorMessage(failure));
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {PREFERENCE_GROUPS.map((group) => (
        <fieldset key={group.title}>
          <legend className="text-sm font-medium text-muted">{group.title}</legend>
          <div className="mt-3 divide-y divide-line rounded-xl ring-1 ring-line">
            {group.types.map((entry) => {
              const checked = on.get(entry.type) ?? true;
              const id = `notify-${entry.type}`;
              return (
                <div
                  key={entry.type}
                  className="flex items-center justify-between gap-6 px-4 py-3.5"
                >
                  <div className="min-w-0">
                    <label htmlFor={id} className="text-sm font-medium">
                      {entry.label}
                    </label>
                    <p className="text-sm text-subtle">{entry.hint}</p>
                  </div>
                  <button
                    id={id}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    disabled={saving === entry.type}
                    onClick={() => void toggle(entry.type)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
                      checked ? 'bg-accent' : 'bg-surface-2 ring-1 ring-inset ring-line-strong'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`inline-block size-5 rounded-full bg-fg shadow transition-transform ${
                        checked ? 'translate-x-5.5 bg-accent-fg' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="text-sm text-subtle">
        Turning one off stops new notifications of that kind; the ones you already have stay until
        you read them. They appear in your notification centre only, and Rewatch does not email
        them.
      </p>
    </div>
  );
}
