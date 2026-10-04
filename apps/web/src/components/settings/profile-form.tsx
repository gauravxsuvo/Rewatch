'use client';

import { PROFILE_LIMITS, profileUpdateBodySchema, type Profile } from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiClient } from '@/lib/api/client';
import { cn } from '@/lib/cn';
import { formDataObject, useApiForm } from '@/lib/forms';

/** Display name, pronouns, bio, location and website. */
export function ProfileForm({ profile }: { profile: Profile }) {
  const router = useRouter();
  const { pending, fieldErrors, formError, submit } = useApiForm();
  const [saved, setSaved] = useState(false);
  const [bio, setBio] = useState(profile.bio ?? '');
  const bioId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    await submit(profileUpdateBodySchema, formDataObject(event.currentTarget), async (body) => {
      await apiClient('/me/profile', { method: 'PATCH', body });
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {saved ? <Notice tone="success">Profile saved.</Notice> : null}
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Display name"
        name="displayName"
        defaultValue={profile.displayName ?? ''}
        maxLength={PROFILE_LIMITS.displayName}
        error={fieldErrors.displayName}
        hint={`Shown instead of @${profile.username}.`}
      />
      <Field
        label="Pronouns"
        name="pronouns"
        defaultValue={profile.pronouns ?? ''}
        maxLength={PROFILE_LIMITS.pronouns}
        error={fieldErrors.pronouns}
      />
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between">
          <label htmlFor={bioId} className="text-sm font-medium">
            Bio
          </label>
          <span className="text-xs tabular-nums text-subtle">
            {bio.length}/{PROFILE_LIMITS.bio}
          </span>
        </div>
        <textarea
          id={bioId}
          name="bio"
          rows={4}
          value={bio}
          onChange={(event) => setBio(event.target.value)}
          maxLength={PROFILE_LIMITS.bio}
          aria-invalid={fieldErrors.bio ? true : undefined}
          className={cn(
            'w-full resize-y rounded-lg bg-surface px-3.5 py-2.5 text-[15px] leading-relaxed ring-1 ring-inset ring-line placeholder:text-subtle',
            'hover:ring-line-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
            fieldErrors.bio && 'ring-danger',
          )}
          placeholder="What do you love to watch and listen to?"
        />
        {fieldErrors.bio ? <p className="text-sm text-danger">{fieldErrors.bio}</p> : null}
      </div>
      <Field
        label="Location"
        name="location"
        defaultValue={profile.location ?? ''}
        maxLength={PROFILE_LIMITS.location}
        error={fieldErrors.location}
      />
      <Field
        label="Website"
        name="websiteUrl"
        type="url"
        inputMode="url"
        defaultValue={profile.websiteUrl ?? ''}
        maxLength={PROFILE_LIMITS.websiteUrl}
        placeholder="https://"
        error={fieldErrors.websiteUrl}
      />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </form>
  );
}
