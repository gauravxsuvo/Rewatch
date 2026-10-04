import type { Metadata } from 'next';
import { ResendVerification } from '@/components/auth/resend-verification';
import { ChangeEmailForm } from '@/components/settings/change-email-form';
import { DangerZone } from '@/components/settings/danger-zone';
import { SettingsSection } from '@/components/settings/section';
import { Notice } from '@/components/ui/notice';
import { formatDate } from '@/lib/format';
import { requireViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Account settings' };

const NOTICES: Record<string, string> = {
  reactivated: 'Welcome back — your account has been reactivated.',
  deletion_cancelled: 'Welcome back — your account deletion has been cancelled.',
};

export default async function AccountSettingsPage({
  searchParams,
}: PageProps<'/settings/account'>) {
  const viewer = await requireViewer('/settings/account');
  const { notice } = await searchParams;
  const message = typeof notice === 'string' ? NOTICES[notice] : undefined;

  return (
    <>
      {message ? (
        <Notice tone="success" className="mb-10">
          {message}
        </Notice>
      ) : null}

      <SettingsSection title="Account" description="How you sign in to Rewatch.">
        <dl className="grid gap-5 text-sm">
          <div>
            <dt className="text-subtle">Username</dt>
            <dd className="mt-1 text-base font-medium">@{viewer.username}</dd>
          </div>
          <div>
            <dt className="text-subtle">Email</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-base font-medium">{viewer.email}</span>
              {viewer.emailVerified ? (
                <span className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-success">
                  Verified
                </span>
              ) : (
                <>
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted ring-1 ring-line">
                    Not verified
                  </span>
                  <ResendVerification />
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-subtle">Member since</dt>
            <dd className="mt-1 text-base">{formatDate(viewer.createdAt)}</dd>
          </div>
        </dl>
      </SettingsSection>

      <SettingsSection
        title="Change email"
        description="We’ll send a confirmation link to the new address. Your current email keeps working until you confirm."
      >
        <ChangeEmailForm />
      </SettingsSection>

      <SettingsSection
        id="danger"
        title="Leave Rewatch"
        tone="danger"
        description="Take a break, or remove your account for good."
      >
        <DangerZone />
      </SettingsSection>
    </>
  );
}
