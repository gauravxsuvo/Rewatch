import type { Metadata } from 'next';
import Link from 'next/link';
import { Clause, LegalPage, List } from '@/components/legal/legal-page';
import { CONTACT_EMAIL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Community Guidelines',
  description: 'How we treat each other on Rewatch, and what happens when someone does not.',
};

export default function GuidelinesPage() {
  return (
    <LegalPage
      title="Community Guidelines"
      intro="Rewatch is a place to share what you love and find people who love it too. Disagreeing about a film is the point; being unkind to the person who liked it is not."
    >
      <Clause title="Be decent to people">
        <List>
          <li>Argue with the opinion, not the person. No insults, harassment, or pile-ons.</li>
          <li>
            No threats, hate speech, or attacks on people for who they are (race, ethnicity,
            nationality, religion, caste, gender, sexuality, disability, age).
          </li>
          <li>
            Do not share anyone&apos;s private information (addresses, phone numbers, real
            identities they have not shared), or content about them that they would not want shared.
          </li>
          <li>Do not pretend to be someone else, and do not run accounts to bother someone.</li>
        </List>
      </Clause>

      <Clause title="Keep it honest and on topic">
        <List>
          <li>
            Mark reviews that give away the story with the spoiler switch, and say how far they go.
            The site hides them from people who have not got that far.
          </li>
          <li>
            In a discussion, keep the title free of spoilers (it is shown to everyone) and put them
            in the text under the spoiler switch. Keep to the subject of the film, series, album or
            person it is about.
          </li>
          <li>
            Ratings and reviews should be your own. No fake accounts, no trading ratings, no
            undisclosed paid or coordinated reviews.
          </li>
          <li>No spam, advertising, or repeated copies of the same text.</li>
          <li>
            Respect creators: do not post links to pirated copies, and do not paste someone
            else&apos;s writing as your own.
          </li>
        </List>
      </Clause>

      <Clause title="What does not belong here">
        <List>
          <li>Anything illegal, and anything that sexualises or endangers children.</li>
          <li>
            Graphic sexual content or gratuitous gore in profile pictures, banners, names or text.
          </li>
          <li>
            Malware, phishing, or anything built to harm other people&apos;s devices or accounts.
          </li>
        </List>
      </Clause>

      <Clause title="When something is wrong">
        <p>
          Use the <strong className="text-fg">Report</strong> button on the review, comment, list,
          discussion or profile. Pick a reason; you can add detail. Moderators read each report,
          hide or remove what breaks these rules, and can warn, suspend or ban the person
          responsible. A report does not hide anything by itself, and reporting in bad faith is
          itself against the rules. Blocking or muting someone is always available and immediate.
        </p>
        <p>
          If a decision was made about your content or account, we tell you what and why. If you
          think it was wrong, write to {CONTACT_EMAIL} and someone will look at it again.
        </p>
      </Clause>

      <p className="text-muted">
        These guidelines are part of the{' '}
        <Link href="/terms" className="underline underline-offset-4 hover:text-fg">
          Terms of Service
        </Link>
        .
      </p>
    </LegalPage>
  );
}
