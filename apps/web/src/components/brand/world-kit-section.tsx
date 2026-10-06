import Image from 'next/image';
import Link from 'next/link';
import { buttonClasses } from '@/components/ui/button';
import { DownloadIcon } from '@/components/ui/icons';
import {
  COLORWAYS,
  COLORWAY_INFO,
  KIT_CONTENTS,
  KIT_ZIP,
  LOCKUP_INFO,
  logoFile,
  MOCKUP_GROUPS,
  TOKENS_CSS,
} from '@/lib/brand/brand';
import { LOCKUPS } from '@/lib/brand/logo-data';
import { cn } from '@/lib/cn';
import { CopyTokens } from './interactive';
import { BrandLogo, type LogoTone } from './logo';
import { BrandSection, Card, Sub } from './section';

export function WorldSection() {
  return (
    <BrandSection
      id="world"
      number="08"
      title="How it looks out there"
      lede="Every picture below is drawn from the real logo files and the product's real copy. Names, titles and numbers are made up. The pieces are grouped by where they live."
    >
      {MOCKUP_GROUPS.map((group) => (
        <Sub key={group.title} title={group.title}>
          <div className="grid gap-x-4 gap-y-9 md:grid-cols-2">
            {group.items.map((item) => (
              <figure key={item.file} className={cn(!item.half && 'md:col-span-2')}>
                <Image
                  src={`/brand/mockups/${item.file}.webp`}
                  width={item.width}
                  height={item.height}
                  alt={item.alt}
                  sizes={
                    item.half
                      ? '(min-width: 1152px) 560px, (min-width: 768px) 45vw, 100vw'
                      : '(min-width: 1152px) 1088px, 100vw'
                  }

                  className="h-auto w-full rounded-3xl"
                />
                <figcaption className="mt-3 px-1 text-sm text-muted">
                  <b className="font-medium text-fg">{item.title}.</b> {item.caption}
                </figcaption>
              </figure>
            ))}
          </div>
        </Sub>
      ))}
    </BrandSection>
  );
}

const TONE_OF: Record<(typeof COLORWAYS)[number], LogoTone> = {
  'color-on-dark': 'color-on-dark',
  'color-on-light': 'color-on-light',
  black: 'black',
  white: 'white',
};

const PREVIEW_WIDTH = {
  wordmark: 'w-28',
  monogram: 'w-6',
  icon: 'w-7',
} as const;

export function KitSection() {
  return (
    <BrandSection
      id="kit"
      number="09"
      title="Everything in one folder"
      lede="One zip holds the logo and the icon as SVG and as transparent PNG in four sizes, the app icons, the favicons, the social pictures, the colours and a short README. Single files are below."
    >
      <div className="flex flex-wrap items-center gap-4">
        <a href={KIT_ZIP} download className={buttonClasses({ size: 'lg' })}>
          <DownloadIcon /> Download the kit (zip)
        </a>
        <p className="text-sm text-muted">Every logo has a transparent background.</p>
      </div>

      <Sub
        title="Single files"
        intro="The logo, its short form and the icon, each as a vector (SVG) and as a transparent PNG one thousand pixels wide. Other sizes of the PNGs are in the zip."
      >
        <div className="overflow-x-auto">
          <div className="grid min-w-[46rem] grid-cols-[7rem_repeat(4,minmax(0,1fr))] gap-2">
            <div />
            {COLORWAYS.map((way) => (
              <p key={way} className="px-1 pb-1 text-[13px] font-medium text-muted">
                {COLORWAY_INFO[way].label}
              </p>
            ))}
            {LOCKUPS.map((lockup) => (
              <div key={lockup} className="contents">
                <p className="flex items-center text-sm font-medium">{LOCKUP_INFO[lockup].label}</p>
                {COLORWAYS.map((way) => (
                  <div
                    key={way}
                    className="grid min-h-28 content-between justify-items-center gap-3 rounded-2xl p-3 ring-1 ring-inset ring-fg/15"
                    style={{
                      background: COLORWAY_INFO[way].ground,
                      color: way === 'color-on-light' || way === 'black' ? '#5C5A62' : '#A6A3AB',
                    }}
                  >
                    <BrandLogo
                      lockup={lockup}
                      tone={TONE_OF[way]}
                      label={null}
                      className={PREVIEW_WIDTH[lockup]}
                    />
                    <span className="flex gap-3 text-xs font-medium">
                      <a
                        href={logoFile(lockup, way, 'svg')}
                        download
                        aria-label={`Download the ${LOCKUP_INFO[lockup].label.toLowerCase()}, ${COLORWAY_INFO[way].label.toLowerCase()}, as SVG`}
                        className="underline-offset-2 hover:underline"
                      >
                        SVG
                      </a>
                      <a
                        href={logoFile(lockup, way, 'png')}
                        download
                        aria-label={`Download the ${LOCKUP_INFO[lockup].label.toLowerCase()}, ${COLORWAY_INFO[way].label.toLowerCase()}, as PNG`}
                        className="underline-offset-2 hover:underline"
                      >
                        PNG
                      </a>
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </Sub>

      <div className="grid items-start gap-10 lg:grid-cols-2">
        <Sub title="What is in the kit">
          <dl className="rounded-2xl ring-1 ring-inset ring-line">
            {KIT_CONTENTS.map((row) => (
              <div
                key={row.path}
                className="grid gap-0.5 border-t border-line px-4 py-3 first:border-t-0 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] sm:gap-4"
              >
                <dt className="break-words font-mono text-[13px]">{row.path}</dt>
                <dd className="text-sm text-muted">{row.note}</dd>
              </div>
            ))}
          </dl>
        </Sub>
        <Sub title="Tokens" intro="The same values the product uses, ready to paste.">
          <div>
            <CopyTokens css={TOKENS_CSS} />
          </div>
          <pre className="overflow-x-auto rounded-2xl bg-surface p-5 font-mono text-[13px] leading-7 text-muted ring-1 ring-inset ring-line">
            {TOKENS_CSS}
          </pre>
        </Sub>
      </div>

      <Card className="p-6 text-sm text-muted">
        Need something that is not here, or want a second pair of eyes on how you are using the
        logo? Write to us through the{' '}
        <Link href="/contact" className="text-fg underline underline-offset-2">
          contact page
        </Link>{' '}
        and send what you are making.
      </Card>
    </BrandSection>
  );
}
