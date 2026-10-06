'use client';

import { useRouter } from 'next/navigation';
import { useId, useTransition } from 'react';
import { Select } from '@/components/ui/select';
import { COUNTRY_COOKIE, COUNTRY_COOKIE_MAX_AGE } from '@/lib/country';
import { countryName } from '@/lib/media';

/**
 * Which country the offers are for. A choice is remembered in a cookie (it is a preference, not
 * an account setting) and the page is read again for it.
 */
export function CountryPicker({ current, options }: { current: string; options: string[] }) {
  const router = useRouter();
  const id = useId();
  const [pending, startTransition] = useTransition();
  const codes = options.includes(current) ? options : [current, ...options];
  return (
    <div className="flex items-center gap-2 text-sm text-muted">
      <label htmlFor={id}>In</label>
      <Select
        id={id}
        size="sm"
        value={current}
        disabled={pending}
        options={codes.map((code) => ({ value: code, label: countryName(code) }))}
        onChange={(code) => {
          document.cookie = `${COUNTRY_COOKIE}=${code}; path=/; max-age=${COUNTRY_COOKIE_MAX_AGE}; samesite=lax`;
          startTransition(() => router.refresh());
        }}
      />
    </div>
  );
}
