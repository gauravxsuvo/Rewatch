import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { TokenAction } from '@/components/auth/token-action';
import { Notice } from '@/components/ui/notice';

export const metadata: Metadata = {
  title: 'Confirm your new email',
  robots: { index: false },
  referrer: 'no-referrer',
};

export default async function ConfirmEmailPage({ searchParams }: PageProps<'/confirm-email'>) {
  const { token } = await searchParams;
  return (
    <AuthShell title="Confirm your new email.">
      {typeof token === 'string' && token ? (
        <TokenAction
          endpoint="/auth/email/confirm"
          token={token}
          successMessage="Your email address has been changed."
          failureHint="Links expire after 24 hours and work once. You can request the change again from your account settings."
        />
      ) : (
        <Notice tone="danger">This link is incomplete. Open it again from your email.</Notice>
      )}
    </AuthShell>
  );
}
