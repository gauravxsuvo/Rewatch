import type { Metadata } from 'next';
import { Clause, LegalPage, List } from '@/components/legal/legal-page';
import { CONTACT_EMAIL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Contact',
  description: 'How to reach the people who run Rewatch.',
};

export default function ContactPage() {
  const mail = (
    <a href={`mailto:${CONTACT_EMAIL}`} className="text-fg underline underline-offset-4">
      {CONTACT_EMAIL}
    </a>
  );
  return (
    <LegalPage
      title="Contact"
      intro={<>Rewatch is run by a small team. Write to {mail} and a person will answer.</>}
    >
      <Clause title="What to write about">
        <List>
          <li>
            <strong className="text-fg">Help with your account:</strong> include your username (not
            your password, ever).
          </li>
          <li>
            <strong className="text-fg">Your data:</strong> a copy of it, a correction, or deletion
            if you cannot do it in Settings. We answer within 30 days.
          </li>
          <li>
            <strong className="text-fg">A moderation decision you disagree with:</strong> say which
            one and why; we will look again.
          </li>
          <li>
            <strong className="text-fg">Copyright or another right:</strong> tell us what the
            material is, where it is (the address), why it is yours, and how to reach you.
          </li>
          <li>
            <strong className="text-fg">A security problem:</strong> tell us what you found and how
            to reproduce it, and give us a fair chance to fix it before you share it. Please do not
            access other people&apos;s data to prove a point.
          </li>
        </List>
      </Clause>

      <Clause title="Reporting something on the site">
        <p>
          For a review, comment, list or profile, the <strong className="text-fg">Report</strong>{' '}
          button next to it is the fastest way: it reaches the moderators with a record of what you
          saw.
        </p>
      </Clause>
    </LegalPage>
  );
}
