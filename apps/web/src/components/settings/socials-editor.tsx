'use client';

import {
  parseSocial,
  SOCIAL_EXAMPLE,
  SOCIAL_INPUT_MAX,
  SOCIAL_LABEL,
  SOCIAL_PLATFORMS,
  socialDisplay,
  type SocialLink,
  type SocialPlatform,
} from '@rewatch/contracts';
import { useId, useState } from 'react';
import { SocialIcon } from '@/components/profile/social-icon';
import { Button } from '@/components/ui/button';
import { CloseIcon, PlusIcon } from '@/components/ui/icons';
import { Select } from '@/components/ui/select';
import { cn } from '@/lib/cn';

export interface SocialRow {
  /** A key that stays with the row while its place changes. */
  key: number;
  platform: SocialPlatform;
  value: string;
}

/** The rows to start from: each place a person already has, written the way it shows on a profile. */
export function rowsFrom(socials: SocialLink[]): SocialRow[] {
  return socials.map((link, key) => ({
    key,
    platform: link.platform,
    value: socialDisplay(link.platform, link.handle),
  }));
}

/**
 * Where else people can find you: one row per place, a username or a pasted link in each. A
 * row says how it was read as you type, and what is wrong with it once you leave the field.
 */
export function SocialsEditor({
  rows,
  onChange,
  errors,
}: {
  rows: SocialRow[];
  onChange: (rows: SocialRow[]) => void;
  /** Errors from saving, keyed `socials.<row>.value`. */
  errors: Record<string, string>;
}) {
  const heading = useId();
  const [touched, setTouched] = useState<Set<number>>(new Set());
  const [next, setNext] = useState(rows.reduce((max, row) => Math.max(max, row.key + 1), 0));
  const used = new Set(rows.map((row) => row.platform));
  const free = SOCIAL_PLATFORMS.filter((platform) => !used.has(platform));

  const update = (key: number, change: Partial<SocialRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  function add() {
    const platform = free[0];
    if (!platform) return;
    onChange([...rows, { key: next, platform, value: '' }]);
    setNext(next + 1);
  }

  return (
    <div role="group" aria-labelledby={heading} className="flex flex-col gap-3">
      <div>
        <p id={heading} className="text-sm font-medium">
          Social links
        </p>
        <p className="mt-1 text-sm text-subtle">
          Add a username or paste a link. They show on the Socials tab of your profile.
        </p>
      </div>

      {rows.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {rows.map((row, index) => {
            const parsed = row.value.trim() === '' ? null : parseSocial(row.platform, row.value);
            const message =
              errors[`socials.${index}.value`] ??
              (parsed && !parsed.ok && touched.has(row.key) ? parsed.message : null);
            const note =
              parsed?.ok && socialDisplay(row.platform, parsed.handle) !== row.value.trim()
                ? `Saved as ${socialDisplay(row.platform, parsed.handle)}`
                : null;
            const inputId = `${heading}-${row.key}`;
            return (
              <li key={row.key} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <Select
                    aria-label={`Place for link ${index + 1}`}
                    value={row.platform}
                    onChange={(platform) => update(row.key, { platform })}
                    className="w-36 shrink-0 sm:w-44"
                    options={SOCIAL_PLATFORMS.filter(
                      (platform) => platform === row.platform || !used.has(platform),
                    ).map((platform) => ({ value: platform, label: SOCIAL_LABEL[platform] }))}
                  />
                  <div className="relative min-w-0 flex-1">
                    <SocialIcon
                      platform={row.platform}
                      className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-subtle"
                    />
                    <input
                      id={inputId}
                      type="text"
                      value={row.value}
                      maxLength={SOCIAL_INPUT_MAX}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={SOCIAL_EXAMPLE[row.platform]}
                      aria-label={`${SOCIAL_LABEL[row.platform]} username or link`}
                      aria-invalid={message ? true : undefined}
                      aria-describedby={message || note ? `${inputId}-note` : undefined}
                      onChange={(event) => update(row.key, { value: event.target.value })}
                      onBlur={() => setTouched(new Set(touched).add(row.key))}
                      className={cn(
                        'h-10 w-full rounded-lg bg-surface pl-10 pr-3 text-[15px] ring-1 ring-inset ring-line placeholder:text-subtle',
                        'hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        message && 'ring-danger hover:ring-danger',
                      )}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
                    aria-label={`Remove ${SOCIAL_LABEL[row.platform]}`}
                    className="grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                  >
                    <CloseIcon className="size-4" />
                  </button>
                </div>
                {message ? (
                  <p id={`${inputId}-note`} className="text-sm text-danger sm:pl-[12.5rem]">
                    {message}
                  </p>
                ) : note ? (
                  <p id={`${inputId}-note`} className="text-sm text-subtle sm:pl-[12.5rem]">
                    {note}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <div>
        <Button variant="secondary" size="sm" onClick={add} disabled={free.length === 0}>
          <PlusIcon className="size-4" />
          Add a link
        </Button>
      </div>
    </div>
  );
}
