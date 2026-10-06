import { buttonClasses } from '@/components/ui/button';
import { DownloadIcon } from '@/components/ui/icons';
import { KIT_ZIP, LOGO_PARTS } from '@/lib/brand/brand';
import { MARK_UNITS } from '@/lib/brand/mark-units';
import { BrandLogo, LogoBuild } from './logo';
import { BrandSection, Card, Sub } from './section';

const SECTIONS = [
  ['idea', 'Idea'],
  ['logo', 'Logo'],
  ['colour', 'Colour'],
  ['type', 'Type'],
  ['voice', 'Voice'],
  ['graphics', 'Graphic language'],
  ['motion', 'Motion'],
  ['world', 'In the world'],
  ['kit', 'Kit'],
] as const;

export function BrandHero() {
  return (
    <section className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-8 sm:pb-20 sm:pt-20">
      <div className="grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
        <div>
          <p className="text-sm font-medium tracking-wide text-muted">Brand identity</p>
          <h1 className="mt-5 max-w-3xl text-balance font-display text-display font-normal">
            This is where you keep your <em className="text-accent">taste.</em>
          </h1>
          <p className="mt-7 max-w-xl text-lg leading-relaxed text-muted">
            The identity for Rewatch: the logo, the colour, the type, the voice, and how all of it
            looks on a phone, a poster and a tote bag.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <a href={KIT_ZIP} download className={buttonClasses({ size: 'lg' })}>
              <DownloadIcon /> Download the kit
            </a>
            <a href="#logo" className={buttonClasses({ size: 'lg', variant: 'secondary' })}>
              See the logo
            </a>
          </div>
        </div>
        <LogoBuild className="mx-auto aspect-square max-w-md lg:max-w-none" wordmark="w-[78%]" />
      </div>
      <nav
        aria-label="On this page"
        className="mt-14 flex flex-wrap gap-x-2 gap-y-1 border-t border-line pt-5"
      >
        {SECTIONS.map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className="rounded-full px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            {label}
          </a>
        ))}
      </nav>
    </section>
  );
}

const PLATFORM = [
  {
    term: 'Purpose',
    text: 'One home for everything you watch and listen to, and a way to find the people who love it as much as you do.',
    display: true,
  },
  { term: 'Promise', text: 'This is where you keep your taste.', display: true, accent: 'taste.' },
  {
    term: 'Audience',
    text: 'People who keep a diary of what they watch and hear, and like talking about it. Films, series, anime and music, in one place.',
  },
  {
    term: 'Personality',
    text: 'Warm and unfussy. Cinematic without showing off. Sure of itself, so it can stay quiet.',
  },
  {
    term: 'Position',
    text: 'A diary first, a social network second. Your taste is the thing being kept, and the people come from it.',
  },
  {
    term: 'Idea for the icon',
    text: 'Second viewing. Two posters, the second one just behind the first, and a small cue dot. It is the icon, not the logo.',
  },
] as const;

/**
 * One small drawing of the logo or the icon with a part picked out and the rest dimmed, in the
 * order of `LOGO_PARTS`: the name, the full stop, the icon, the cue dot.
 */
function PartDrawing({ part }: { part: number }) {
  const dim = 'var(--line-strong)';
  return (
    <div className="grid aspect-[4/3] place-items-center rounded-xl bg-surface">
      {part < 2 ? (
        <BrandLogo
          lockup="wordmark"
          label={null}
          colors={{
            ring: dim,
            front: dim,
            text: part === 0 ? 'var(--fg)' : dim,
            dot: part === 1 ? 'var(--accent)' : dim,
          }}
          className="w-3/4"
        />
      ) : (
        <svg viewBox="20 8 64 80" aria-hidden className="w-[46%]">
          <path d={MARK_UNITS.back} fill={part === 2 ? 'var(--fg)' : 'var(--line)'} />
          <path d={MARK_UNITS.front} fill={part === 2 ? 'var(--accent)' : dim} fillRule="evenodd" />
          {part === 3 ? (
            <>
              <circle cx={52} cy={37} r={4.2} fill="var(--accent)" />
              <circle
                cx={52}
                cy={37}
                r={7.5}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={0.5}
                strokeDasharray="1.2 1"
              />
            </>
          ) : null}
        </svg>
      )}
    </div>
  );
}

export function IdeaSection() {
  return (
    <BrandSection
      id="idea"
      number="01"
      title="A film seen again is a different film"
      lede="People do not only watch things. They go back to them. The second viewing is where a film becomes yours: you catch the cut you missed, you know what is coming, and it still lands. Rewatch keeps all of that, and the people whose taste lines up with yours."
    >
      <dl className="grid gap-x-12 sm:grid-cols-2">
        {PLATFORM.map((row) => (
          <div key={row.term} className="border-t border-line py-5">
            <dt className="text-sm font-medium tracking-wide text-muted">{row.term}</dt>
            <dd
              className={
                'display' in row && row.display
                  ? 'mt-1.5 font-display text-[1.375rem] leading-snug'
                  : 'mt-1.5 text-muted'
              }
            >
              {'accent' in row ? (
                <>
                  This is where you keep your <em className="text-accent">{row.accent}</em>
                </>
              ) : (
                row.text
              )}
            </dd>
          </div>
        ))}
      </dl>

      <Sub
        title="Reading the logo"
        intro="The name, its full stop, and the icon that stands in for it at small sizes. Nothing in the logo is decoration."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {LOGO_PARTS.map((part, index) => (
            <Card key={part.title} className="flex flex-col gap-4 p-5">
              <PartDrawing part={index} />
              <div>
                <h4 className="font-display text-2xl">{part.title}</h4>
                <p className="mt-1.5 text-sm text-muted">{part.body}</p>
              </div>
            </Card>
          ))}
        </div>
      </Sub>
    </BrandSection>
  );
}
