'use client';

import {
  SPOILER_PREFERENCES,
  VISIBILITIES,
  type Settings,
  type Visibility,
} from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { describeError } from '@/lib/forms';

const VISIBILITY_LABEL: Record<Visibility, string> = {
  public: 'Everyone',
  followers: 'Followers',
  private: 'Only me',
};

const SPOILER_LABEL: Record<Settings['showSpoilers'], string> = {
  progress: 'Hide them until I’ve got that far',
  never: 'Always hide them until I choose to read',
  always: 'Show me everything',
};

/** Activity is stored now and applies when the feed ships; the rest are enforced. */
const ROWS: Array<{ key: keyof Settings; label: string; hint: string }> = [
  {
    key: 'profileVisibility',
    label: 'Profile',
    hint: 'Bio, links, banner, who you follow, and what you write: reviews, discussions and replies.',
  },
  { key: 'favouritesVisibility', label: 'Favourites', hint: 'Your pinned films, series, albums…' },
  {
    key: 'diaryVisibility',
    label: 'Diary & statistics',
    hint: 'What you watched and listened to, and when, and the numbers drawn from it. Your Taste DNA is read from this and your ratings, so it needs both open.',
  },
  {
    key: 'ratingsVisibility',
    label: 'Ratings & likes',
    hint: 'Your ratings page, the stars and hearts on your diary entries, and the rating figures in your statistics. Keep them private and nobody can match their taste with yours or be offered it, and your ratings are never part of why a work is picked for someone else.',
  },
  { key: 'backlogVisibility', label: 'Backlog', hint: 'What you want to watch or listen to.' },
  { key: 'activityVisibility', label: 'Activity', hint: 'Your updates in other people’s feeds.' },
];

/** Each change saves immediately. */
export function PrivacyForm({ initial }: { initial: Settings }) {
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [saving, setSaving] = useState<keyof Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const approvalId = useId();

  async function update(change: Partial<Settings>) {
    const key = Object.keys(change)[0] as keyof Settings;
    setSaving(key);
    setError(null);
    try {
      setSettings(await apiClient<Settings>('/me/settings', { method: 'PATCH', body: change }));
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : 'Could not save. Try again.');
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex items-start justify-between gap-6">
        <div>
          <label htmlFor={approvalId} className="text-sm font-medium">
            Private account
          </label>
          <p className="mt-1 text-sm text-muted">
            Only followers you approve can see your profile; anything set to Everyone is limited to
            them. Turning this off accepts everyone waiting.
          </p>
        </div>
        <button
          id={approvalId}
          type="button"
          role="switch"
          aria-checked={settings.requireFollowApproval}
          disabled={saving !== null}
          onClick={() => update({ requireFollowApproval: !settings.requireFollowApproval })}
          className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
            settings.requireFollowApproval
              ? 'bg-accent'
              : 'bg-surface-2 ring-1 ring-inset ring-line-strong'
          }`}
        >
          <span
            aria-hidden
            className={`inline-block size-5 rounded-full bg-fg shadow transition-transform ${
              settings.requireFollowApproval ? 'translate-x-5.5 bg-accent-fg' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>

      <div className="divide-y divide-line rounded-xl ring-1 ring-line">
        {ROWS.map((row) => (
          <div
            key={row.key}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
          >
            <div className="min-w-0">
              <label htmlFor={`visibility-${row.key}`} className="text-sm font-medium">
                {row.label}
              </label>
              <p className="text-sm text-subtle">{row.hint}</p>
            </div>
            <select
              id={`visibility-${row.key}`}
              value={settings[row.key] as Visibility}
              disabled={saving !== null}
              onChange={(event) => update({ [row.key]: event.target.value } as Partial<Settings>)}
              className="h-9 rounded-lg bg-surface px-3 text-sm ring-1 ring-inset ring-line hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
            >
              {VISIBILITIES.map((value) => (
                <option key={value} value={value}>
                  {VISIBILITY_LABEL[value]}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3.5 ring-1 ring-line">
        <div className="min-w-0">
          <label htmlFor="show-spoilers" className="text-sm font-medium">
            Spoilers in reviews and discussions
          </label>
          <p className="text-sm text-subtle">
            Reviews and discussions marked as spoilers show a shield instead of the text.
          </p>
        </div>
        <select
          id="show-spoilers"
          value={settings.showSpoilers}
          disabled={saving !== null}
          onChange={(event) =>
            update({ showSpoilers: event.target.value as Settings['showSpoilers'] })
          }
          className="h-9 rounded-lg bg-surface px-3 text-sm ring-1 ring-inset ring-line hover:ring-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
        >
          {SPOILER_PREFERENCES.map((value) => (
            <option key={value} value={value}>
              {SPOILER_LABEL[value]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
