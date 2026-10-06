import type { CSSProperties, ReactNode } from 'react';
import { CloseIcon } from '@/components/ui/icons';
import {
  COLORWAYS,
  COLORWAY_INFO,
  CONSTRUCTION,
  LOCKUP_INFO,
  MISUSE,
  type Colorway,
} from '@/lib/brand/brand';
import { cn } from '@/lib/cn';
import {
  AppIconTile,
  BrandLogo,
  ClearSpaceDrawing,
  ConstructionDrawing,
  LockupGuides,
  type LogoTone,
} from './logo';
import { BrandSection, Card, Sub } from './section';

/** A ground the logo sits on, in the colour it is meant for. */
function Ground({
  ground,
  className,
  children,
  style,
}: {
  ground: string;
  className?: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div
      className={cn('grid place-items-center ring-1 ring-inset ring-fg/15', className)}
      style={{ background: ground, ...style }}
    >
      {children}
    </div>
  );
}

const TONE_OF: Record<Colorway, LogoTone> = {
  'color-on-dark': 'color-on-dark',
  'color-on-light': 'color-on-light',
  black: 'black',
  white: 'white',
};

function TheLogo() {
  return (
    <Sub
      title="The logo"
      intro="The name, in lowercase italic, with an ember full stop. It is the only logo. Set it on dark or on light, never on anything busy."
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Ground ground="#0C0C0E" className="relative min-h-60 rounded-3xl p-10">
          <BrandLogo lockup="wordmark" tone="color-on-dark" className="w-full max-w-[27.5rem]" />
          <Caption left="On dark" right="color-on-dark" ink="#F3F1EC" />
        </Ground>
        <Ground ground="#F8F7F4" className="relative min-h-60 rounded-3xl p-10">
          <BrandLogo lockup="wordmark" tone="color-on-light" className="w-full max-w-[27.5rem]" />
          <Caption left="On light" right="color-on-light" ink="#17161A" />
        </Ground>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(['monogram', 'icon'] as const).map((lockup) => (
          <Card key={lockup} className="flex flex-col gap-4 p-5">
            <div className="grid h-52 place-items-center rounded-xl bg-surface">
              <BrandLogo lockup={lockup} className={lockup === 'icon' ? 'w-20' : 'w-[5.25rem]'} />
            </div>
            <div>
              <h4 className="font-display text-2xl">
                {lockup === 'icon' ? 'The icon, which is not a logo' : LOCKUP_INFO[lockup].label}
              </h4>
              <p className="mt-1 text-sm text-muted">{LOCKUP_INFO[lockup].note}</p>
            </div>
          </Card>
        ))}
      </div>
    </Sub>
  );
}

function Caption({ left, right, ink }: { left: string; right: string; ink: string }) {
  return (
    <div
      className="absolute inset-x-4 bottom-3 flex justify-between gap-3 text-[13px] font-medium opacity-70"
      style={{ color: ink }}
    >
      <span>{left}</span>
      <span>{right}</span>
    </div>
  );
}

function HowTheNameIsSet() {
  return (
    <Sub
      title="How the name is set"
      intro="Newsreader Italic, regular weight, all lowercase, set tight at −0.025em and drawn as outlines, so no font is needed. The letters keep to the type's own lines. The full stop is the one ember piece, and it sits on the baseline."
    >
      <div className="overflow-hidden rounded-3xl bg-[#0c0c0e] p-4 ring-1 ring-inset ring-fg/15 sm:p-8">
        <LockupGuides />
      </div>
    </Sub>
  );
}

function Colourways() {
  return (
    <Sub
      title="Four colourways"
      intro="Pick by the ground the logo sits on. Never recolour it. In black and white the full stop takes the same colour as the name."
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {COLORWAYS.map((way) => (
          <article key={way} className="overflow-hidden rounded-3xl">
            <Ground ground={COLORWAY_INFO[way].ground} className="h-72 content-center gap-8 px-5">
              <BrandLogo lockup="wordmark" tone={TONE_OF[way]} className="w-[86%]" />
              <BrandLogo lockup="monogram" tone={TONE_OF[way]} className="w-9" />
            </Ground>
            <div className="border-t border-line bg-surface px-4 pb-4 pt-3.5 text-[13px] text-muted">
              <b className="block text-[15px] font-medium text-fg">{COLORWAY_INFO[way].label}</b>
              {COLORWAY_INFO[way].note}
              <code className="mt-1 block text-xs text-subtle">{COLORWAY_INFO[way].values}</code>
            </div>
          </article>
        ))}
      </div>
    </Sub>
  );
}

function ClearSpaceAndSizes() {
  return (
    <Sub
      title="Clear space and smallest size"
      intro={
        <>
          Keep a margin around the logo equal to <b className="font-medium text-fg">x</b>, the
          height of the letter e. Nothing else enters it: no edge, no text, no picture. Below the
          size shown, use the short form.
        </>
      }
    >
      <div className="grid items-center gap-8 lg:grid-cols-[1.5fr_1fr] lg:gap-12">
        <div className="rounded-3xl bg-surface p-4 ring-1 ring-inset ring-line sm:p-8">
          <ClearSpaceDrawing />
        </div>
        <div className="grid grid-cols-2 items-end gap-x-6 gap-y-8 rounded-3xl bg-surface p-8 ring-1 ring-inset ring-line sm:grid-cols-3">
          {(
            [
              ['wordmark', 'w-14'],
              ['monogram', 'w-4'],
              ['icon', 'w-4'],
            ] as const
          ).map(([lockup, size]) => (
            <figure key={lockup} className="grid justify-items-start gap-2.5">
              <BrandLogo lockup={lockup} className={size} />
              <figcaption className="text-[13px] text-muted">
                {LOCKUP_INFO[lockup].label}
                <br />
                {LOCKUP_INFO[lockup].smallest} · {LOCKUP_INFO[lockup].smallestPrint}
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </Sub>
  );
}

function AppIcons() {
  return (
    <Sub
      title="The icon: app icon and favicon"
      intro="The two-poster mark is the icon, not the logo. It lives where there is no room for a name: the favicon in a browser tab, the app on a home screen, a profile picture. It sits in a rounded tile at 90% of the tile's width, as it does in the product today. The product also sets it beside the name in its header, on share cards and in link previews. Stores want the full square and apply their own corners. Android masks to a circle, so the maskable version shrinks the icon to stay inside the safe zone."
    >
      <div className="flex flex-wrap items-end gap-x-9 gap-y-7 rounded-3xl bg-surface p-6 ring-1 ring-inset ring-line sm:p-10">
        {(
          [
            ['dark', 'Dark', 'the default'],
            ['light', 'Light', 'for light home screens'],
            ['ember', 'Ember', 'an alternate icon'],
          ] as const
        ).map(([look, name, note]) => (
          <figure key={look} className="grid gap-2.5">
            <AppIconTile look={look} className="size-36" />
            <figcaption className="text-[13px] text-muted">
              {name}
              <br />
              {note}
            </figcaption>
          </figure>
        ))}
        <figure className="grid gap-2.5">
          <div className="relative size-36">
            <AppIconTile look="dark" scale={0.7} rounded={false} className="size-full" />
            <span
              aria-hidden
              className="pointer-events-none absolute inset-[10%] rounded-full border-[1.5px] border-dashed border-accent"
            />
          </div>
          <figcaption className="text-[13px] text-muted">
            Maskable
            <br />
            dashed line is the safe zone
          </figcaption>
        </figure>
        <figure className="grid gap-3.5">
          <div className="flex items-end gap-3.5">
            {['size-16', 'size-12', 'size-8', 'size-4'].map((size) => (
              <AppIconTile key={size} look="dark" className={size} />
            ))}
          </div>
          <figcaption className="text-[13px] text-muted">
            64 · 48 · 32 · 16 px
            <br />
            favicon.ico holds 16, 32 and 48
          </figcaption>
        </figure>
      </div>
    </Sub>
  );
}

function Construction() {
  return (
    <Sub
      title="Construction of the icon"
      intro="The icon is built from one poster: 40 wide, 60 tall, the proportion of a one-sheet. The numbers are in mark units. The drawing box is 100 by 100."
    >
      <div className="grid items-center gap-8 lg:grid-cols-[1.5fr_1fr] lg:gap-12">
        <div className="rounded-3xl bg-surface p-4 ring-1 ring-inset ring-line sm:p-8">
          <ConstructionDrawing />
        </div>
        <dl>
          {CONSTRUCTION.map((row) => (
            <div
              key={row.term}
              className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-4 border-t border-line py-3.5"
            >
              <dt className="text-sm text-muted">{row.term}</dt>
              <dd className="tabular-nums">
                {row.value}
                <span className="block text-[13px] text-subtle">{row.note}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Sub>
  );
}

function XBadge() {
  return (
    <span
      aria-hidden
      className="absolute right-2.5 top-2.5 grid size-5 place-items-center rounded-full bg-danger text-danger-fg"
    >
      <CloseIcon className="size-3" />
    </span>
  );
}

const OFF_BRAND = { ring: '#7a5cff', front: '#2dd4bf', text: '#7a5cff', dot: '#2dd4bf' } as const;

/** What not to do, one drawing for each line of `MISUSE`, in the same order. */
function MisuseArt({ index }: { index: number }) {
  const wide = 'w-3/5';
  switch (index) {
    case 0:
      return (
        <BrandLogo
          lockup="wordmark"
          label={null}
          className={cn(wide, 'scale-x-[1.3] scale-y-[0.78]')}
        />
      );
    case 1:
      return <BrandLogo lockup="wordmark" label={null} colors={OFF_BRAND} className={wide} />;
    case 2:
      return <BrandLogo lockup="wordmark" label={null} className={cn(wide, '-rotate-[14deg]')} />;
    case 3:
      return <BrandLogo lockup="wordmark" label={null} outline className={wide} />;
    case 4:
      return (
        <BrandLogo
          lockup="wordmark"
          label={null}
          className={cn(wide, 'drop-shadow-[0_8px_7px_rgba(255,106,61,0.7)]')}
        />
      );
    case 5:
      return (
        <div className="flex w-[70%] items-center gap-2.5">
          <BrandLogo lockup="icon" label={null} className="w-6 shrink-0" />
          <BrandLogo lockup="wordmark" label={null} className="w-full" />
        </div>
      );
    case 6:
      return <BrandLogo lockup="wordmark" label={null} tone="color-on-dark" className={wide} />;
    default:
      return (
        <span
          className="text-2xl font-bold leading-none tracking-tight"
          style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}
        >
          rewatch
        </span>
      );
  }
}

function Misuse() {
  return (
    <Sub
      title="Please do not"
      intro="The logo is easy to look after because there is so little to get wrong. These are the ways it still gets hurt."
    >
      <div className="grid gap-x-3 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
        {MISUSE.map((item, index) => (
          <div key={item.title} className="grid content-start gap-2.5">
            <div
              className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-2xl bg-surface ring-1 ring-inset ring-line"
              style={
                index === 6
                  ? {
                      background:
                        'conic-gradient(from 30deg, #e8b04a, #3b82c4, #d94f70, #3aa17e, #e8b04a)',
                    }
                  : undefined
              }
            >
              <MisuseArt index={index} />
              <XBadge />
            </div>
            <p className="text-sm text-muted">
              <b className="font-medium text-fg">{item.title}</b> {item.body}
            </p>
          </div>
        ))}
      </div>
    </Sub>
  );
}

export function LogoSection() {
  return (
    <BrandSection
      id="logo"
      number="02"
      title="The name is the logo"
      lede="The logo is the name: rewatch. in lowercase italic, with an ember full stop, drawn as clean outlines. It never changes between uses. What changes is the colourway that suits the ground behind it. The two-poster mark is not a logo. It is the icon, for the favicon, the app and the avatar."
    >
      <TheLogo />
      <HowTheNameIsSet />
      <Colourways />
      <ClearSpaceAndSizes />
      <AppIcons />
      <Construction />
      <Misuse />
    </BrandSection>
  );
}
