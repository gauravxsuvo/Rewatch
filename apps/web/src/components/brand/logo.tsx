import { Fragment, type CSSProperties, type SVGProps } from 'react';
import { NAME_LINES, type Colorway } from '@/lib/brand/brand';
import { LOCKUPS, LOGOS, type Lockup } from '@/lib/brand/logo-data';
import { MARK_UNITS } from '@/lib/brand/mark-units';
import { cn } from '@/lib/cn';
import { ReplayStage } from './interactive';

/** How to colour a logo: a colourway of the kit, the page's own colours, or ink for an ember ground. */
export type LogoTone = Colorway | 'theme' | 'ink';

type Parts = Record<'ring' | 'front' | 'text' | 'dot', string>;

const COLOUR: Record<'color-on-dark' | 'color-on-light' | 'theme', Parts> = {
  'color-on-dark': { ring: '#F3F1EC', front: '#FF6A3D', text: '#F3F1EC', dot: '#FF6A3D' },
  'color-on-light': { ring: '#17161A', front: '#E0492A', text: '#17161A', dot: '#E0492A' },
  theme: { ring: 'var(--fg)', front: 'var(--accent)', text: 'var(--fg)', dot: 'var(--accent)' },
};
const MONO: Record<'black' | 'white' | 'ink', string> = {
  black: '#000000',
  white: '#FFFFFF',
  ink: '#160A05',
};

type SvgProps = Omit<SVGProps<SVGSVGElement>, 'viewBox' | 'children'>;

const PARTS = ['ring', 'front', 'mono', 'text', 'dot'] as const;

/**
 * Each part of each lockup is drawn once per page, as a path with an id (`p-wordmark-text`), and
 * every logo is a small `<use>` of a symbol that refers to those: the outlines are tens of
 * kilobytes, and the page shows dozens of logos. The colour symbols take their colours from custom
 * properties set on the logo; the one-colour symbols take the text colour.
 */
export function BrandSymbols() {
  return (
    <svg width={0} height={0} aria-hidden focusable="false" className="absolute">
      <defs>
        {LOCKUPS.map((lockup) => {
          const shape = LOGOS[lockup];
          const box = `0 0 ${shape.width} ${shape.height}`;
          const part = (key: (typeof PARTS)[number], fill?: string) =>
            shape[key] ? (
              <use href={`#p-${lockup}-${key}`} style={fill ? { fill } : undefined} />
            ) : null;
          return (
            <Fragment key={lockup}>
              {PARTS.map((key) =>
                shape[key] ? (
                  <path
                    key={key}
                    id={`p-${lockup}-${key}`}
                    fillRule={key === 'front' || key === 'mono' ? 'evenodd' : undefined}
                    d={shape[key]}
                  />
                ) : null,
              )}
              <symbol id={`lk-${lockup}`} viewBox={box}>
                {part('ring', 'var(--l-ring)')}
                {part('front', 'var(--l-front)')}
                {part('text', 'var(--l-text)')}
                {part('dot', 'var(--l-dot)')}
              </symbol>
              <symbol id={`lk-${lockup}-mono`} viewBox={box} fill="currentColor">
                {part('mono')}
                {part('text')}
                {part('dot')}
              </symbol>
            </Fragment>
          );
        })}
      </defs>
    </svg>
  );
}

/**
 * The logo building itself: the name materialises, the full stop drops on the one soft overshoot
 * the system allows and blinks once, the cue. Press it to see it again. Needs `BrandSymbols`.
 */
export function LogoBuild({
  className,
  wordmark = 'w-[78%]',
  hint = true,
}: {
  className?: string;
  /** How wide the name is in its box. */
  wordmark?: string;
  hint?: boolean;
}) {
  const { width, height } = LOGOS.wordmark;
  return (
    <ReplayStage className={className} label="Replay the logo build" hint={hint}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="rewatch."
        className={cn('brand-build relative h-auto overflow-visible', wordmark)}
      >
        <g className="brand-word">
          <use href="#p-wordmark-text" fill="var(--fg)" />
        </g>
        <g className="brand-stop">
          <use href="#p-wordmark-dot" fill="var(--accent)" />
        </g>
      </svg>
    </ReplayStage>
  );
}

/**
 * The icon building itself: the first poster materialises, the second lands on the same soft
 * overshoot, and the cue dot closes and opens once. Press it to see it again.
 */
export function IconBuild({
  className,
  icon = 'h-auto w-[56%]',
  hint = true,
}: {
  className?: string;
  /** How big the icon is in its box: by width in a square, by height in a wide box. */
  icon?: string;
  hint?: boolean;
}) {
  return (
    <ReplayStage className={className} label="Replay the icon build" hint={hint}>
      <svg
        viewBox="20 8 64 80"
        role="img"
        aria-label="The Rewatch icon: two posters and a cue dot"
        className={cn('brand-build relative overflow-visible', icon)}
      >
        <path className="brand-ring" fill="var(--fg)" d={MARK_UNITS.back} />
        <path
          className="brand-front"
          fill="var(--accent)"
          fillRule="evenodd"
          d={MARK_UNITS.front}
        />
        <circle className="brand-dot" cx={52} cy={37} r={4.2} fill="var(--accent)" />
      </svg>
    </ReplayStage>
  );
}

/**
 * The Rewatch logo as the kit draws it: outlines only, so no font is needed. `tone` picks the
 * colourway; `theme` follows the page's own colours, so it is right in both themes. The one-colour
 * tones use the mark with its gap around the front poster. Needs `BrandSymbols` on the page
 * (except `outline`, which draws the paths itself).
 */
export function BrandLogo({
  lockup,
  tone = 'theme',
  label = 'Rewatch',
  colors,
  outline = false,
  style,
  ...props
}: SvgProps & {
  lockup: Lockup;
  tone?: LogoTone;
  label?: string | null;
  /** Colours of the four parts, for showing what not to do. */
  colors?: Parts;
  /** Only the outlines, for showing what not to do. */
  outline?: boolean;
}) {
  const shape = LOGOS[lockup];
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };
  const box = `0 0 ${shape.width} ${shape.height}`;
  const mono = !colors && (tone === 'black' || tone === 'white' || tone === 'ink');
  const parts: Parts | null =
    colors ??
    (tone === 'theme' || tone === 'color-on-dark' || tone === 'color-on-light'
      ? COLOUR[tone]
      : null);

  if (outline) {
    const stroke = (part: keyof Parts) => ({
      fill: 'none',
      stroke: parts?.[part] ?? 'var(--fg)',
      strokeWidth: 10,
    });
    return (
      <svg viewBox={box} {...a11y} {...props} style={style}>
        {shape.ring ? <path style={stroke('ring')} d={shape.ring} /> : null}
        {shape.front ? <path style={stroke('front')} fillRule="evenodd" d={shape.front} /> : null}
        {shape.text ? <path style={stroke('text')} d={shape.text} /> : null}
        {shape.dot ? <path style={stroke('dot')} d={shape.dot} /> : null}
      </svg>
    );
  }

  const paint: CSSProperties = mono
    ? { color: MONO[tone as 'black' | 'white' | 'ink'] }
    : ({
        '--l-ring': parts?.ring,
        '--l-front': parts?.front,
        '--l-text': parts?.text,
        '--l-dot': parts?.dot,
      } as CSSProperties);
  return (
    <svg viewBox={box} {...a11y} {...props} style={{ ...paint, ...style }}>
      <use href={`#lk-${lockup}${mono ? '-mono' : ''}`} />
    </svg>
  );
}

const TILE = {
  dark: { bg: '#0C0C0E', mono: false, ring: '#F3F1EC', front: '#FF6A3D' },
  light: { bg: '#F8F7F4', mono: false, ring: '#17161A', front: '#E0492A' },
  ember: { bg: '#FF6A3D', mono: true, ink: '#160A05' },
} as const;

/**
 * An app icon: the mark on a tile. `scale` is the mark's share of the tile (0.9 is the
 * product's own icon); a rounded tile is `rounded`, a full square is what a store wants.
 */
export function AppIconTile({
  look,
  scale = 0.9,
  rounded = true,
  className,
  style,
}: {
  look: keyof typeof TILE;
  scale?: number;
  rounded?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const tile = TILE[look];
  const offset = 50 * (1 - scale);
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden
      className={className}
      style={{ borderRadius: rounded ? '22.5%' : 0, ...style }}
    >
      <rect width="100" height="100" fill={tile.bg} />
      <g transform={`translate(${offset} ${offset}) scale(${scale})`}>
        {tile.mono ? (
          <path fill={tile.ink} fillRule="evenodd" d={MARK_UNITS.mono} />
        ) : (
          <>
            <path fill={tile.ring} d={MARK_UNITS.back} />
            <path fill={tile.front} fillRule="evenodd" d={MARK_UNITS.front} />
          </>
        )}
      </g>
    </svg>
  );
}

// ── Drawings ────────────────────────────────────────────────────────────────

/** The mark with its measurements: the poster, the offsets, the outline, the radius, the dot. */
export function ConstructionDrawing() {
  const dim = { stroke: 'var(--muted)', strokeWidth: 0.3, fill: 'none' } as const;
  const text = { fontSize: 2.6, fill: 'var(--muted)' } as const;
  const gridLines = [10, 20, 30, 40, 50, 60, 70, 80, 90];
  return (
    <svg
      viewBox="0 0 100 100"
      role="img"
      aria-label="Construction drawing of the mark with its measurements"
      className="h-auto w-full overflow-visible font-sans"
    >
      <g stroke="var(--line-strong)" strokeWidth={0.25} fill="none">
        {gridLines.map((n) => (
          <path key={`v${n}`} d={`M${n} 0V100`} />
        ))}
        {gridLines.map((n) => (
          <path key={`h${n}`} d={`M0 ${n}H100`} />
        ))}
      </g>
      <path d={MARK_UNITS.back} fill="var(--fg)" opacity={0.2} />
      <path d={MARK_UNITS.front} fill="var(--accent)" opacity={0.55} fillRule="evenodd" />
      <g fill="none" stroke="var(--accent)" strokeWidth={0.35} strokeDasharray="1.2 1">
        <rect x={38} y={14} width={40} height={60} rx={9} />
        <rect x={22} y={26} width={40} height={60} rx={9} />
      </g>
      {/* the front poster's width and height */}
      <path {...dim} d="M22 91H62M22 89V93M62 89V93" />
      <text {...text} x={42} y={97} textAnchor="middle">
        40
      </text>
      <path {...dim} d="M15 26V86M13 26H17M13 86H17" />
      <text {...text} x={11} y={56} textAnchor="middle" transform="rotate(-90 11 56)">
        60
      </text>
      {/* the second poster's offsets */}
      <path {...dim} d="M22 6H38M22 4V8M38 4V8" />
      <text {...text} x={30} y={3} textAnchor="middle">
        16
      </text>
      <path {...dim} d="M89 14V26M87 14H91M87 26H91" />
      <text {...text} x={92.5} y={21.2}>
        12
      </text>
      {/* the outline's weight */}
      <path {...dim} d="M82 46H88M78 44V48M81.5 44V48" />
      <text {...text} x={89.5} y={47.2}>
        7
      </text>
      {/* ratio, radius, cue dot */}
      <text x={42} y={58} textAnchor="middle" style={{ fontSize: 3.2, fill: 'var(--fg)' }}>
        2 : 3
      </text>
      <path {...dim} d="M31 77L24.64 83.36" />
      <circle cx={31} cy={77} r={0.7} fill="var(--fg)" />
      <text {...text} x={33.5} y={80} style={{ ...text, fill: 'var(--fg)' }}>
        r 9
      </text>
      <path {...dim} d="M56.2 37H63" />
      <text {...text} x={64} y={38}>
        r 4.2
      </text>
    </svg>
  );
}

export function LockupGuides() {
  const { width, height } = LOGOS.wordmark;
  const padLeft = 70;
  const padTop = 90;
  const padRight = 760;
  const lines = [
    { y: 0, label: 'Ascender' },
    { y: NAME_LINES.ascender - NAME_LINES.xHeight, label: 'x-height' },
    { y: NAME_LINES.ascender, label: 'Baseline' },
  ];
  return (
    <svg
      viewBox={`0 0 ${width + padLeft + padRight} ${height + padTop * 2}`}
      role="img"
      aria-label="The name stands on one baseline. The letters rise to the x-height, and the h rises to the ascender. The full stop sits on the baseline."
      className="h-auto w-full"
    >
      <g transform={`translate(${padLeft} ${padTop})`}>
        <BrandLogo lockup="wordmark" tone="color-on-dark" width={width} height={height} />
      </g>
      {lines.map((line) => (
        <g key={line.label}>
          <path
            d={`M${padLeft - 40} ${padTop + line.y}H${padLeft + width + 40}`}
            stroke="#ff6a3d"
            strokeWidth={3}
            strokeDasharray="14 10"
            opacity={0.85}
          />
          <text
            x={padLeft + width + 70}
            y={padTop + line.y + 18}
            fontSize={56}
            fill="#a6a3ab"
            className="font-sans"
          >
            {line.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** The clear space: x on every side, where x is the height of the letter e. */
export function ClearSpaceDrawing() {
  const { width, height } = LOGOS.wordmark;
  const x = Math.round(NAME_LINES.xHeight);
  const total = { w: width + x * 2, h: height + x * 2 };
  const corners = [
    [0, 0],
    [total.w - x, 0],
    [0, total.h - x],
    [total.w - x, total.h - x],
  ] as const;
  return (
    <svg
      viewBox={`0 0 ${total.w} ${total.h}`}
      role="img"
      aria-label="Clear space: x on every side, where x is the height of the letter e"
      className="h-auto w-full"
    >
      <rect
        x={2}
        y={2}
        width={total.w - 4}
        height={total.h - 4}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={3}
        strokeDasharray="16 12"
      />
      <rect
        x={x}
        y={x}
        width={width}
        height={height}
        fill="none"
        stroke="var(--line-strong)"
        strokeWidth={2}
        strokeDasharray="8 8"
      />
      {corners.map(([cx, cy]) => (
        <g key={`${cx}-${cy}`}>
          <rect
            x={cx}
            y={cy}
            width={x}
            height={x}
            style={{ fill: 'color-mix(in oklab, var(--accent) 10%, transparent)' }}
            stroke="var(--accent)"
            strokeWidth={3}
          />
          <text
            x={cx + x / 2}
            y={cy + x / 2 + 70}
            textAnchor="middle"
            fontSize={210}
            fontStyle="italic"
            fill="var(--accent)"
            className="font-display"
          >
            x
          </text>
        </g>
      ))}
      <g transform={`translate(${x} ${x})`}>
        <BrandLogo lockup="wordmark" width={width} height={height} />
      </g>
    </svg>
  );
}
