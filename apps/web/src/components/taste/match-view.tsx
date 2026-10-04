import { TASTE_COMPONENTS, type TasteMatch, type TasteSharedTitle } from '@rewatch/contracts';
import Link from 'next/link';
import { MediaCard } from '@/components/media/media-card';
import { Stars } from '@/components/tracking/stars';
import { ButtonLink } from '@/components/ui/button';
import {
  COMPONENT_COPY,
  componentWord,
  confidenceNote,
  favouritesLine,
  notReadyMessage,
  partPoints,
  ringDash,
  scoreWord,
  strengthWidth,
  tasteHref,
  traitHref,
} from '@/lib/taste';
import { plural } from '@/lib/stats';

const RADIUS = 52;

/** The score as a ring: the share of the circle that is filled. */
export function ScoreRing({ score, size = 'lg' }: { score: number; size?: 'sm' | 'lg' }) {
  const { filled, gap } = ringDash(score, RADIUS);
  return (
    <div
      role="img"
      aria-label={`${score} percent match`}
      className={size === 'lg' ? 'relative size-36 shrink-0' : 'relative size-16 shrink-0'}
    >
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
        <circle
          cx="60"
          cy="60"
          r={RADIUS}
          fill="none"
          strokeWidth="9"
          className="stroke-surface-2"
        />
        <circle
          cx="60"
          cy="60"
          r={RADIUS}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          className="stroke-accent"
          strokeDasharray={`${filled} ${gap}`}
        />
      </svg>
      <span
        aria-hidden
        className={
          size === 'lg'
            ? 'absolute inset-0 flex items-center justify-center font-display text-5xl tabular-nums'
            : 'absolute inset-0 flex items-center justify-center font-display text-xl tabular-nums'
        }
      >
        {score}
      </span>
    </div>
  );
}

/** A part of the score: how alike they are in one way, and how well that is backed. */
function Part({ part }: { part: TasteMatch['components'][number] }) {
  const copy = COMPONENT_COPY[part.key];
  const points = partPoints(part);
  const negative = part.value !== null && part.value < 0;
  const width = part.value === null ? 0 : strengthWidth(Math.abs(part.value));
  return (
    <section className="rounded-2xl p-5 ring-1 ring-line">
      <h3 className="text-sm font-medium">{copy.title}</h3>
      <p className="mt-2 font-display text-3xl tabular-nums">
        {part.value === null ? 'n/a' : `${negative ? '−' : ''}${Math.abs(part.value)}%`}
      </p>
      <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div
          className={negative ? 'h-full rounded-full bg-danger' : 'h-full rounded-full bg-accent'}
          style={{
            width: `${part.value === null ? 0 : Math.max(width, part.value === 0 ? 0 : 4)}%`,
          }}
        />
      </div>
      <p className="mt-2 text-sm">{componentWord(part.key, part.value)}</p>
      <p className="mt-1 text-xs tabular-nums text-muted">
        {points.earned < 0 ? '−' : ''}
        {Math.abs(points.earned)} of {points.of} points
        {part.confidence < 0.6 && part.value !== null ? ' · little evidence yet' : ''}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-subtle">{copy.help}</p>
    </section>
  );
}

/** Titles with both people's ratings beneath them. */
function Titles({
  titles,
  name,
  heading,
  note,
}: {
  titles: readonly TasteSharedTitle[];
  name: string;
  heading: string;
  note?: string;
}) {
  if (titles.length === 0) return null;
  return (
    <section aria-label={heading}>
      <h2 className="font-display text-2xl">{heading}</h2>
      {note ? <p className="mt-1 text-sm text-muted">{note}</p> : null}
      <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-6">
        {titles.map((entry) => (
          <li key={entry.media.id} className="min-w-0">
            <MediaCard media={entry.media} uniform />
            <dl className="mt-2 space-y-0.5 text-xs text-muted">
              <div className="flex items-center justify-between gap-2">
                <dt>You</dt>
                <dd>
                  <Stars rating={entry.you} className="text-[11px]" />
                  {entry.you === null ? <span className="text-subtle">liked</span> : null}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="truncate">@{name}</dt>
                <dd>
                  <Stars rating={entry.them} className="text-[11px]" />
                  {entry.them === null ? <span className="text-subtle">liked</span> : null}
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Chips({ traits, heading }: { traits: TasteMatch['sharedTraits']; heading: string }) {
  if (traits.length === 0) return null;
  return (
    <div>
      <h3 className="text-sm font-medium">{heading}</h3>
      <ul className="mt-3 flex flex-wrap gap-2">
        {traits.map((trait) => {
          const href = traitHref(trait);
          const cls =
            'inline-flex rounded-full px-3 py-1 text-sm ring-1 ring-inset ring-line hover:ring-line-strong';
          return (
            <li key={`${trait.type}-${trait.key}`}>
              {href ? (
                <Link href={href} className={cls}>
                  {trait.label}
                </Link>
              ) : (
                <span className={cls}>{trait.label}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** How two people's tastes compare, with the reasons. */
export function MatchView({ match }: { match: TasteMatch }) {
  const { username } = match;
  if (match.status !== 'ready' || match.score === null) {
    return (
      <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
        <span className="block">{notReadyMessage(match)}</span>
        <span className="mt-5 flex justify-center gap-3">
          <ButtonLink href="/explore">Find something</ButtonLink>
          <ButtonLink href={tasteHref(username)} variant="secondary">
            Their Taste DNA
          </ButtonLink>
        </span>
      </p>
    );
  }
  const note = confidenceNote(match.confidence);
  const parts = TASTE_COMPONENTS.flatMap((key) => {
    const part = match.components.find((entry) => entry.key === key);
    return part ? [part] : [];
  });
  const together = [
    favouritesLine(match.lovedTogether),
    match.coRated > 0 ? `${plural(match.coRated, 'title')} rated by both` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="space-y-10">
      <section
        aria-label="Match"
        className="flex flex-col items-start gap-6 rounded-2xl p-6 ring-1 ring-line sm:flex-row sm:items-center sm:p-8"
      >
        <ScoreRing score={match.score} />
        <div className="min-w-0">
          <p className="font-display text-3xl leading-tight sm:text-4xl">
            {scoreWord(match.score)}
          </p>
          <p className="mt-2 text-muted">
            You and @{username} are a {match.score}% match{together ? `. ${together}` : ''}.
          </p>
          {note ? <p className="mt-2 text-sm text-subtle">{note}</p> : null}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        {parts.map((part) => (
          <Part key={part.key} part={part} />
        ))}
      </div>

      <Titles
        titles={match.sharedLoves}
        name={username}
        heading="You both love"
        note="Four stars or more, or liked. The least seen come first: sharing a favourite few others have says more."
      />
      <Titles
        titles={match.disagreements}
        name={username}
        heading="Where you differ"
        note="Titles you rated at least one and a half stars apart, the widest gap first."
      />

      {match.sharedTraits.length + match.theirs.length + match.yours.length > 0 ? (
        <section aria-label="Taste" className="grid gap-8 md:grid-cols-3">
          <Chips traits={match.sharedTraits} heading="You both lean towards" />
          <Chips traits={match.yours} heading="More you than them" />
          <Chips traits={match.theirs} heading={`More @${username} than you`} />
        </section>
      ) : null}

      <details className="rounded-2xl p-5 ring-1 ring-line">
        <summary className="cursor-pointer text-sm font-medium">How is this worked out?</summary>
        <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted">
          <p>
            The score is made of three parts that add up to at most 100:{' '}
            {parts
              .map(
                (part) =>
                  `${COMPONENT_COPY[part.key].title.toLowerCase()} (up to ${Math.round(part.weight * 100)})`,
              )
              .join(', ')}
            .
          </p>
          <p>
            A part only earns its points as far as there is evidence behind it, so two people who
            share three ratings can never read as a perfect match, and one more thing in common
            never lowers a score. Opposite opinions on what you both rated take points away.
          </p>
          <p>
            It only compares what the other person has chosen to show you: their diary and ratings
            must be open to you. People who keep either private cannot be matched, and yours work
            the same way.
          </p>
        </div>
      </details>
    </div>
  );
}
