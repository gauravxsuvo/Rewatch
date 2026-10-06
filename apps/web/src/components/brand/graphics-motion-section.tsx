import { Stars } from '@/components/tracking/stars';
import {
  BellIcon,
  BookmarkIcon,
  ChatIcon,
  CheckIcon,
  CloseIcon,
  CommentIcon,
  CompassIcon,
  HeartIcon,
  HomeIcon,
  ListIcon,
  MusicIcon,
  NotebookIcon,
  RepeatIcon,
  SearchIcon,
  ShareIcon,
  SocialFilmIcon,
  SocialListenIcon,
  SocialRecordIcon,
  SocialStreamIcon,
  SocialVideoIcon,
  SparklesIcon,
  UsersIcon,
  type IconProps,
} from '@/components/ui/icons';
import { buttonClasses } from '@/components/ui/button';
import { COVERS, IMAGERY_AVOID, IMAGERY_USE, TIMINGS } from '@/lib/brand/brand';
import { cn } from '@/lib/cn';
import { EasingDemo, SonicLogo } from './interactive';
import { BrandLogo, IconBuild, LogoBuild } from './logo';
import { BrandSection, Card, DataTable, Sub } from './section';

const ICONS: ReadonlyArray<[string, (props: IconProps) => React.ReactElement]> = [
  ['Films', SocialFilmIcon],
  ['Series', SocialStreamIcon],
  ['Music', MusicIcon],
  ['Albums', SocialRecordIcon],
  ['Listening', SocialListenIcon],
  ['Trailers', SocialVideoIcon],
  ['Like', HeartIcon],
  ['Backlog', BookmarkIcon],
  ['Diary', NotebookIcon],
  ['People', UsersIcon],
  ['Search', SearchIcon],
  ['Explore', CompassIcon],
  ['Share', ShareIcon],
  ['Taste', SparklesIcon],
  ['Rewatch', RepeatIcon],
  ['Home', HomeIcon],
  ['Notifications', BellIcon],
  ['Lists', ListIcon],
  ['Community', ChatIcon],
  ['Comment', CommentIcon],
];

const pill = 'inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm font-medium';

function UseAvoid({
  title,
  items,
  yes,
}: {
  title: string;
  items: readonly string[];
  yes: boolean;
}) {
  return (
    <Card className="grid content-start gap-4 p-6">
      <h4
        className={cn(
          'flex items-center gap-2.5 text-[15px] font-medium',
          yes ? 'text-success' : 'text-danger',
        )}
      >
        {yes ? <CheckIcon /> : <CloseIcon />} {title}
      </h4>
      <ul>
        {items.map((item) => (
          <li key={item} className="border-t border-line py-3 font-display text-xl leading-snug">
            {item}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function GraphicsSection() {
  return (
    <BrandSection
      id="graphics"
      number="06"
      title="Posters, hairlines and one small dot"
      lede="The look borrows from the cinema lobby and keeps it quiet: poster proportions, solid surfaces, thin rules. There is no glass, no blur behind panels, no glow behind interface."
    >
      <Sub
        title="Covers come first"
        intro="The poster is the unit of the whole system, 2 by 3, albums square. When there is no picture, the app draws a typographic cover in one of eight deep tones, with a hairline ring of white at 10%. No shadow."
      >
        <div className="grid grid-cols-4 items-end gap-2.5 lg:grid-cols-8">
          {COVERS.map((cover) => (
            <div
              key={cover.title}
              className={cn(
                'grid content-between overflow-hidden rounded-[14px] p-3 text-[#f3efe6] ring-1 ring-inset ring-white/10',
                cover.square ? 'aspect-square' : 'aspect-[2/3]',
              )}
              style={{ background: cover.tone }}
            >
              <span className="text-[11px] font-medium tracking-[0.06em] opacity-75">
                {cover.kind}
              </span>
              <b className="font-display text-[clamp(0.9rem,1.4vw,1.25rem)] font-normal leading-[1.05] tracking-[-0.02em]">
                {cover.title}
              </b>
            </div>
          ))}
        </div>
      </Sub>

      <Sub
        title="Surfaces and pills"
        intro="Three surfaces, one hairline, one shadow. A card is transparent with a 1px ring. The dialog is the only thing that casts a shadow. Buttons and pills are fully round."
      >
        <div className="grid gap-3 md:grid-cols-3">
          <Card className="grid min-h-48 content-between gap-6 p-5">
            <p className="text-sm">
              <b className="font-medium">Card</b>
              <span className="mt-0.5 block text-[13px] text-muted">
                Transparent on the ground, 1px line ring, radius 20 at web scale
              </span>
            </p>
            <p className="font-display text-2xl">Your ratings become a portrait.</p>
          </Card>
          <div className="grid min-h-48 content-between gap-6 rounded-2xl bg-surface p-5 shadow-2xl ring-1 ring-inset ring-line">
            <p className="text-sm">
              <b className="font-medium">Dialog</b>
              <span className="mt-0.5 block text-[13px] text-muted">
                Surface fill, ring, the one shadow, over a 55% black scrim
              </span>
            </p>
            <p className="font-display text-2xl">Log this watch</p>
          </div>
          <Card className="grid min-h-48 content-start gap-4 p-5">
            <p className="text-sm">
              <b className="font-medium">Buttons and pills</b>
              <span className="mt-0.5 block text-[13px] text-muted">Radius full</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <span className={buttonClasses()}>Create your account</span>
              <span className={buttonClasses({ variant: 'secondary' })}>Log in</span>
              <span
                className={cn(pill, 'bg-accent/10 text-accent ring-1 ring-inset ring-accent/40')}
              >
                <HeartIcon filled /> Liked
              </span>
              <span className={buttonClasses({ variant: 'ghost' })}>Cancel</span>
            </div>
          </Card>
        </div>
      </Sub>

      <Sub
        title="Icons and stars"
        intro="One icon set, drawn at 1.75 stroke, sized to the text and coloured by the text. Arrows and ticks are icons too, never text glyphs. Stars are the single place the star colour lives, filled in half-star steps."
      >
        <ul className="grid grid-cols-3 gap-2 rounded-3xl bg-surface p-3 ring-1 ring-inset ring-line sm:grid-cols-5 lg:grid-cols-10">
          {ICONS.map(([label, Icon]) => (
            <li
              key={label}
              className="grid justify-items-center gap-2 px-1 pb-3 pt-4 text-xs text-muted"
            >
              <Icon className="size-7 text-fg" />
              {label}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-x-10 gap-y-5 rounded-3xl bg-surface p-6 ring-1 ring-inset ring-line">
          {(
            [
              [70, '3½ stars'],
              [100, '5 stars'],
              [40, '2 stars'],
            ] as const
          ).map(([rating, label]) => (
            <div key={rating} className="grid gap-1.5">
              <Stars rating={rating} className="text-3xl" />
              <span className="text-sm text-muted">{label}</span>
            </div>
          ))}
        </div>
      </Sub>

      <Sub
        title="The cue dot, as punctuation"
        intro="The small dot travels. It is a bullet, a status light, the full stop in the name. Always ember, always small, and one at a time."
      >
        <div className="grid gap-3 md:grid-cols-3">
          <Card className="p-6">
            <ul>
              {['Discover', 'Track', 'Taste', 'People'].map((word) => (
                <li key={word} className="flex items-baseline gap-3 py-1.5">
                  <i className="size-[7px] shrink-0 -translate-y-px rounded-full bg-accent" />
                  {word}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-muted">As a bullet</p>
          </Card>
          <Card className="grid content-between gap-4 p-6">
            <div className="flex items-center gap-7 text-2xl">
              <span className="relative inline-block">
                <BellIcon />
                <i className="absolute -right-0.5 -top-px size-[9px] rounded-full bg-accent ring-2 ring-bg" />
              </span>
              <span className="inline-flex items-center gap-2.5 text-[15px] text-muted">
                <span className="relative flex size-2.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent/60 [animation-duration:1.8s]" />
                  <span className="relative inline-flex size-2.5 rounded-full bg-accent" />
                </span>
                Now watching
              </span>
            </div>
            <p className="text-sm text-muted">As a signal</p>
          </Card>
          <Card className="grid content-between gap-4 p-6">
            <p className="font-display text-[2.5rem] italic leading-none">
              rewatch<span className="text-accent">.</span>
            </p>
            <p className="text-sm text-muted">As a full stop</p>
          </Card>
        </div>
      </Sub>

      <Sub
        title="The wash and the r."
        intro="Anything meant to be shared gets a soft ember light across the top, and a very large, very faint r. at the foot. The r. is the italic monogram at 6% opacity, cropped by the edge."
      >
        <div className="relative grid min-h-80 place-items-center overflow-hidden rounded-3xl bg-[#0c0c0e] ring-1 ring-inset ring-fg/15">
          <span
            aria-hidden
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle 520px at 50% 0%, rgba(255,106,61,0.26), transparent 100%)',
            }}
          />
          <BrandLogo lockup="wordmark" tone="color-on-dark" className="relative w-48 max-w-[60%]" />
          <BrandLogo
            lockup="monogram"
            tone="color-on-dark"
            label={null}
            className="absolute -bottom-[34%] -right-[2%] w-[46%] opacity-[0.06]"
          />
        </div>
      </Sub>

      <Sub
        title="Imagery"
        intro="Inside the product, real cover art always comes first. In brand pieces, typographic covers stand in, so no one else's picture speaks for Rewatch."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <UseAvoid title="Use" items={IMAGERY_USE} yes />
          <UseAvoid title="Avoid" items={IMAGERY_AVOID} yes={false} />
        </div>
      </Sub>
    </BrandSection>
  );
}

export function MotionSection() {
  return (
    <BrandSection
      id="motion"
      number="07"
      title="Quick, soft, never bouncy"
      lede="Things arrive fast and settle softly. Nothing overshoots unless it was thrown. The whole system fits on one page, and every film Rewatch makes reads from it."
    >
      <Sub
        title="Four curves"
        intro="Entrances ease out. Anything already on screen eases in and out. A surface growing from its source uses the drawer. Ease in is only for things leaving the frame."
      >
        <EasingDemo />
      </Sub>

      <Sub title="Timing">
        <DataTable head={['Move', 'Time', 'Rule']}>
          {TIMINGS.map((row) => (
            <tr key={row.move}>
              <td>{row.move}</td>
              <td className="whitespace-nowrap tabular-nums">{row.time || 'n/a'}</td>
              <td>{row.rule}</td>
            </tr>
          ))}
        </DataTable>
      </Sub>

      <Sub
        title="Logo build, and the cue"
        intro="The name materialises, the full stop drops on the one soft overshoot the system allows (an object visibly dropped), and blinks once, the cue. The icon makes the same moves: the first poster materialises, the second lands, the cue dot closes and opens once. The product's logo tilts three degrees on hover. Try both builds."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <LogoBuild className="aspect-[16/10]" wordmark="w-[70%]" />
          <IconBuild className="aspect-[16/10]" icon="h-auto w-[30%]" />
        </div>
      </Sub>

      <Sub
        title="The sound of it"
        intro="Everything that can be in tune is in tune, in the key of D. The sonic logo is two notes, like the icon's two posters: a felt piano D and A over a low D. Press play, with the sound up a little."
      >
        <SonicLogo />
      </Sub>
    </BrandSection>
  );
}
