import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { TokenAction } from '@/components/auth/token-action';
import { Notice } from '@/components/ui/notice';

export const metadata: Metadata = {
  title: 'Confirm your email',
  robots: { index: false },
  referrer: 'no-referrer',
};

export default async function VerifyEmailPage({ searchParams }: PageProps<'/verify-email'>) {
  const { token } = await searchParams;
  return (
    <AuthShell title="Confirm your email.">
      {typeof token === 'string' && token ? (
        <TokenAction
          endpoint="/auth/verify-email"
          token={token}
          successMessage="Your email address is confirmed. Thanks!"
          failureHint="Links expire after 48 hours and work once. You can send a new one from your account settings."
        />
      ) : (
        <Notice tone="danger">This link is incomplete. Open it again from your email.</Notice>
      )}
    </AuthShell>
  );
}
