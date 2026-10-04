import type { TasteProfile, TasteTrait } from '@rewatch/contracts';
import Link from 'next/link';
import { ButtonLink } from '@/components/ui/button';
import { formatAverage, plural } from '@/lib/stats';
import {
  cloudSize,
  describeTaste,
  signatureOf,
  strengthWidth,
  TRAIT_LISTS,
  traitHref,
} from '@/lib/taste';
import { StarGlyph } from '@/components/ui/icons';

const SEGMENT: Record<string, string> = {
  film: 'bg-accent',
  series: 'bg-star',
  anime: 'bg-art-5',
  album: 'bg-art-3',
};

function Name({ trait, className }: { trait: TasteTrait; className?: string }) {
  const href = traitHref(trait);
  return href ? (
    <Link href={href} className={className ?? 'hover:underline'}>
      {trait.label}
    </Link>
  ) : (
    <span className={className}>{trait.label}</span>
  );
}

/** A list of traits, each with a bar as long as how strongly it marks the person. */
function TraitList({ title, traits }: { title: string; traits: readonly TasteTrait[] }) {
  return (
    <section aria-label={title} className="min-w-0 rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <h3 className="text-sm font-medium">{title}</h3>
      <ol className="mt-3 space-y-1">
        {traits.map((trait) => (
          <li
            key={`${trait.type}-${trait.key}`}
            className="relative flex items-center gap-3 overflow-hidden rounded-lg px-3 py-2"
          >
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 rounded-lg bg-accent/10"
              style={{ width: `${strengthWidth(trait.strength)}%` }}
            />
            <span className="relative min-w-0 flex-1 truncate text-sm">
              <Name trait={trait} />
            </span>
            {trait.average !== null ? (
              <span
                className="relative shrink-0 text-xs tabular-nums text-muted"
                title="Their average rating for these"
              >
                <StarGlyph className="inline-block size-3.5 align-[-0.1em] text-star" />{' '}
                {formatAverage(trait.average)}
                <span className="sr-only"> stars on average</span>
              </span>
            ) : null}
            <span className="relative w-8 shrink-0 text-right text-sm font-medium tabular-nums">
              {trait.works}
              <span className="sr-only"> {trait.works === 1 ? 'title' : 'titles'}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What they watch and listen to: films, series, anime, albums, as proportions of their titles. */
function Mix({ mix }: { mix: readonly TasteTrait[] }) {
  const total = mix.reduce((sum, trait) => sum + trait.works, 0);
  if (mix.length === 0 || total === 0) return null;
  return (
    <section aria-label="Kinds" className="rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <h3 className="text-sm font-medium">What they take in</h3>
      <div
        role="img"
        aria-label={mix.map((trait) => `${trait.label} ${trait.works}`).join(', ')}
        className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-surface-2"
      >
        {mix.map((trait) => (
          <div
            key={trait.key}
            className={SEGMENT[trait.key] ?? 'bg-subtle'}
            style={{ width: `${(trait.works / total) * 100}%` }}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
        {mix.map((trait) => (
          <li key={trait.key} className="flex items-center gap-2">
            <span
              aria-hidden
              className={`size-2 rounded-full ${SEGMENT[trait.key] ?? 'bg-subtle'}`}
            />
            {trait.label} <span className="tabular-nums text-fg">{trait.works}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The eras their taste comes from, oldest first, each column as tall as it marks them. */
function Eras({ decades }: { decades: readonly TasteTrait[] }) {
  if (decades.length === 0) return null;
  const ordered = [...decades].sort((a, b) => a.key.localeCompare(b.key));
  return (
    <section aria-label="Decades" className="rounded-2xl p-5 ring-1 ring-line sm:p-6">
      <h3 className="text-sm font-medium">Where it comes from</h3>
      <div
        role="img"
        aria-label={`Decades, strongest ${ordered.reduce((best, t) => (t.strength > best.strength ? t : best)).label}: ${ordered
          .map((trait) => `${trait.label} ${trait.strength} of 100`)
          .join(', ')}`}
        className="mt-4 flex h-28 items-end gap-1.5"
      >
        {ordered.map((trait) => (
          <div key={trait.key} className="flex h-full min-w-0 flex-1 flex-col justify-end">
            <div
              title={`${trait.label}: ${trait.works} ${trait.works === 1 ? 'title' : 'titles'}`}
              className="rounded-t-sm bg-accent/80"
              style={{ height: `${strengthWidth(trait.strength)}%` }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="mt-1.5 flex gap-1.5 text-[11px] text-subtle">
        {ordered.map((trait) => (
          <span key={trait.key} className="min-w-0 flex-1 text-center">
            ’{trait.key.slice(2, 4)}
          </span>
        ))}
      </div>
    </section>
  );
}

/** One person's Taste DNA: a sentence, the signature, what they take in, where it comes from, and every trait. */
export function TasteView({ profile, self }: { profile: TasteProfile; self: boolean }) {
  if (!profile.ready) {
    return (
      <p className="rounded-2xl px-6 py-14 text-center text-muted ring-1 ring-inset ring-line">
        {self ? (
          <>
            <span className="block">
              Taste DNA needs a few titles to read from: rate, log or mark watched at least five.
              You have {profile.titles}.
            </span>
            <span className="mt-5 flex justify-center">
              <ButtonLink href="/explore">Find something</ButtonLink>
            </span>
          </>
        ) : (
          `@${profile.username} has not rated or logged enough yet for a taste profile.`
        )}
      </p>
    );
  }
  const sentence = describeTaste(profile);
  const signature = signatureOf(profile);
  const lists = TRAIT_LISTS.filter((list) => profile.traits[list.key].length > 0);

  return (
    <div className="space-y-6">
      <section aria-label="Taste DNA" className="rounded-2xl p-6 ring-1 ring-line sm:p-8">
        <p className="text-xs font-medium uppercase tracking-wider text-subtle">Taste DNA</p>
        {sentence ? (
          <p className="mt-3 max-w-3xl font-display text-3xl leading-snug sm:text-4xl">
            {sentence}
          </p>
        ) : (
          <p className="mt-3 max-w-3xl font-display text-3xl leading-snug sm:text-4xl">
            Taste still taking shape.
          </p>
        )}
        {signature.length > 0 ? (
          <ul
            aria-label="Signature"
            className="mt-6 flex flex-wrap items-baseline gap-x-5 gap-y-2 font-display"
          >
            {signature.map((trait) => (
              <li
                key={`${trait.type}-${trait.key}`}
                style={{ fontSize: cloudSize(trait.strength) }}
                className="leading-tight"
              >
                <Name trait={trait} className="hover:text-accent" />
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-6 text-sm text-muted">
          Read from {plural(profile.titles, 'title')}
          {profile.rated > 0 ? `, ${profile.rated} of them rated` : ''}.
        </p>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <Mix mix={profile.mix} />
        <Eras decades={profile.traits.decades} />
      </div>

      {lists.length > 0 ? (
        <div>
          <h2 className="mb-4 font-display text-2xl">What marks it</h2>
          <div className="grid gap-6 md:grid-cols-2">
            {lists.map((list) => (
              <TraitList key={list.key} title={list.title} traits={profile.traits[list.key]} />
            ))}
          </div>
        </div>
      ) : null}

      <p className="text-xs leading-relaxed text-subtle">
        Each bar is how strongly something marks a taste, not just how often it turns up: what
        almost everybody watches counts for less, what is rare among people here counts for more,
        and what they rate above their own average counts for more still. People appear from two
        titles.
      </p>
    </div>
  );
}
