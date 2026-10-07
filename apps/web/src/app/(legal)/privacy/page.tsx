import { MINIMUM_AGE } from '@rewatch/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Clause, LegalPage, List } from '@/components/legal/legal-page';
import { CONTACT_EMAIL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'What Rewatch collects, why, who sees it, how long we keep it and your choices.',
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro="Rewatch is built around your taste, which is personal. This page says what we keep about you, why, who can see it, and how to take it back."
    >
      <Clause title="1. Who is responsible">
        <p>
          Rewatch (rewatch.cc) decides how your personal data is used and is the &ldquo;data
          controller&rdquo; for it. You can reach us at {CONTACT_EMAIL} about anything on this page.
        </p>
      </Clause>

      <Clause title="2. What we collect">
        <p>
          <strong className="text-fg">Your account.</strong> Your username, email address and a
          password, which we keep only as a salted Argon2id hash (we cannot read it). We also record
          that you accepted the Terms, when, and which version.
        </p>
        <p>
          <strong className="text-fg">What you add.</strong> Your profile (display name, bio,
          pronouns, location, website, social usernames, avatar, banner, favourites), and everything
          you do on the site: ratings, likes, what you have watched or listened to and how far, your
          diary and backlog, reviews, comments, discussions and replies, lists, who you follow,
          block or mute, reports you file, and your notification settings.
        </p>
        <p>
          <strong className="text-fg">Technical data.</strong> For each device you sign in on we
          keep a session record with its IP address and browser (so you can see and end your
          sessions, and so we can spot misuse). A security log records sign-ups, sign-ins, password
          and email changes and similar events with the IP address. Counters of failed sign-ins by
          address and username slow down password guessing. Our servers keep ordinary short-lived
          request logs.
        </p>
        <p>
          We do not ask for your real name, date of birth, phone number or contacts. We do not use
          advertising or analytics trackers.
        </p>
      </Clause>

      <Clause title="3. Why we use it">
        <List>
          <li>
            To provide Rewatch to you: your account, your tracking, your profile and the social
            features you use (this is the contract between us).
          </li>
          <li>
            To keep the site and its people safe: preventing abuse, handling reports and enforcing
            the rules (our legitimate interest, and sometimes a legal duty).
          </li>
          <li>
            To email you about things you asked for or need to know: verifying your address,
            resetting a password, security notices, and decisions about your account or content. We
            do not send marketing email.
          </li>
          <li>To meet legal obligations and answer lawful requests.</li>
        </List>
      </Clause>

      <Clause title="4. Who can see what">
        <p>
          You choose who sees your profile, diary, ratings, backlog and other sections: everyone,
          your followers, or only you; a private account hides everything from people who do not
          follow you. Your email address, password, IP address and sessions are never shown to other
          members. Moderators can see reported content and account records when they decide a
          report.
        </p>
        <p>
          Rewatch also works things out from what you add: statistics, a taste profile (the genres,
          formats, decades and people that mark your watching and listening) and how your taste
          compares with other members’. These follow your settings: your taste profile and your
          matches are shown only to people who may see both your diary and your ratings, and you are
          suggested to others as having a similar taste only if both are open to them. Making your
          diary or ratings private stops this at once.
        </p>
        <p>
          The picks on your For you page are worked out from your own history, from what people with
          a similar taste and the people you follow have rated, and from what is related to what you
          loved. Other members count only if they share their diary and ratings with you, are never
          named unless you follow them, and stop counting the moment they close them. The moods
          people give to a work (“cozy”, “tense”) are counted, not attributed: nobody can see who
          tagged what, and you can take your own tags back at any time. What you hide from your
          picks is private to you.
        </p>
        <p>
          Discussions you start and replies you write are shown to the people who can see your
          profile, like your reviews: a private profile keeps them from everyone but its followers,
          and a block hides them both ways. A vote for a discussion is counted but not attributed to
          you. Moderators can close or pin a discussion, and what they do is recorded.
        </p>
        <p>
          What you make public is public: it can be seen by people who are not signed in and may be
          found by search engines.
        </p>
        <p>
          When someone shares a link to a public profile, review, list or work, the site they share
          it on may show a picture made from what is already public there: a name, picture and
          banner, a few totals, favourites, and the start of a review (never one marked as having
          spoilers). Nothing private is used for these pictures. The Share button also makes a
          picture of a profile or review for you to post yourself.
        </p>
      </Clause>

      <Clause title="5. Who we share it with">
        <p>
          We do not sell your data. We use a few providers to run the service, and they handle data
          only on our instructions:
        </p>
        <List>
          <li>
            <strong className="text-fg">Hosting.</strong> Our servers, database and file storage run
            on a hosting platform (Portways) that also makes daily backups.
          </li>
          <li>
            <strong className="text-fg">Cloudflare</strong> provides our network protection and
            delivery, so it sees the traffic to the site.
          </li>
          <li>
            <strong className="text-fg">Zoho Mail</strong> delivers the emails we send.
          </li>
          <li>
            <strong className="text-fg">Public film, series and music databases</strong> (TMDB,
            AniList, MusicBrainz, the Cover Art Archive, Apple Music, Deezer, and JustWatch through
            TMDB) supply information about works. When you search for a title that we do not have,
            or import a file of your own, we ask them for it; we send the title, year or id, not who
            you are. Our servers fetch covers and logos and show them from our own address, so these
            services do not see your IP address or browser. A link to watch or listen opens the
            service&apos;s own site, which then sees you as any site does.
          </li>
        </List>
        <p>
          We may disclose data if the law requires it, or to protect people from harm. If Rewatch is
          ever sold or merged we will tell you first and these promises will go with the data.
        </p>
      </Clause>

      <Clause title="6. Cookies">
        <p>
          We use one cookie that keeps you signed in, and your browser remembers your light or dark
          preference. Nothing else. See the{' '}
          <Link href="/cookies" className="underline underline-offset-4 hover:text-fg">
            Cookies
          </Link>{' '}
          page.
        </p>
      </Clause>

      <Clause title="7. How long we keep it">
        <List>
          <li>
            Your account and what you added stay until you delete your account. Deleting is
            immediate for you (the account is hidden) and permanent after 30 days, when your
            profile, tracking, reviews, lists, discussions, comments, sessions and security history
            are erased.
          </li>
          <li>
            Deleting a review, comment or discussion erases its text at once. Sessions end after 30
            days without use, or 180 days in all.
          </li>
          <li>
            Records of moderation decisions and the reports behind them are kept after an account is
            deleted, so that we can show that the rules are applied fairly.
          </li>
          <li>
            Backups are overwritten on a rolling basis (currently within about two weeks), so erased
            data can survive in a backup until then, and is not restored.
          </li>
        </List>
      </Clause>

      <Clause title="8. Your rights">
        <p>
          Wherever you live, you can ask us what we hold about you, have it corrected or deleted,
          ask us to limit or stop using it, take it with you, and withdraw consent you gave. You can
          edit your profile and settings and delete your account yourself in Settings. For a copy of
          your data, or anything else, write to {CONTACT_EMAIL}; we will answer within 30 days. If
          you think we have handled your data wrongly you can complain to the data protection
          authority where you live.
        </p>
      </Clause>

      <Clause title="9. Where your data goes">
        <p>
          Our providers may store and process data in other countries than yours. Where the law
          requires safeguards for that, we rely on them.
        </p>
      </Clause>

      <Clause title="10. Children">
        <p>
          Rewatch is for people aged {MINIMUM_AGE} and over. We do not knowingly collect data from
          anyone younger, and will close an account and delete its data if we learn that it belongs
          to someone who is.
        </p>
      </Clause>

      <Clause title="11. Security">
        <p>
          The site is served over HTTPS only, passwords are stored as Argon2id hashes, sessions are
          opaque tokens stored hashed, and access to the data is limited to what running the service
          needs. No system is perfectly secure; if a breach affects you we will tell you and the
          authorities as the law requires.
        </p>
      </Clause>

      <Clause title="12. Changes">
        <p>
          If we change this policy in a way that matters, we will tell you by email or on the site
          before it applies. The date at the top says when it last changed.
        </p>
      </Clause>
    </LegalPage>
  );
}
