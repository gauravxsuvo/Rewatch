import type { CSSProperties } from 'react';
import type { ShareLook } from '@/lib/share';

/** Pieces the pictures made for sharing have in common: looks, the mark, the fonts' names. */

export interface Palette {
  bg: string;
  fg: string;
  muted: string;
  line: string;
  accent: string;
  /** Colour of the big faint letter at the foot. */
  wash: string;
  washAlpha: number;
}

export const PALETTES: Record<ShareLook, Palette> = {
  night: {
    bg: '#0c0c0e',
    fg: '#f3f1ec',
    muted: 'rgba(243,241,236,0.62)',
    line: 'rgba(243,241,236,0.16)',
    accent: '#ff6a3d',
    wash: '255,106,61',
    washAlpha: 0.24,
  },
  paper: {
    bg: '#f3efe6',
    fg: '#17161a',
    muted: 'rgba(23,22,26,0.62)',
    line: 'rgba(23,22,26,0.16)',
    accent: '#e0492a',
    wash: '224,73,42',
    washAlpha: 0.2,
  },
  ember: {
    bg: '#ff6a3d',
    fg: '#160a05',
    muted: 'rgba(22,10,5,0.68)',
    line: 'rgba(22,10,5,0.22)',
    accent: '#160a05',
    wash: '255,255,255',
    washAlpha: 0.28,
  },
};

/** The same muted tones the app gives artwork that has no picture. */
const TONES = [
  '#2b3a4a',
  '#4a2f2a',
  '#2f4a3a',
  '#4a4128',
  '#3b2c4a',
  '#213f45',
  '#4d3523',
  '#2a2a33',
];
export const toneFor = (seed: string) => {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length]!;
};

export const SERIF = 'Newsreader';
export const SANS = 'Inter';

export const layer: CSSProperties = { position: 'absolute', display: 'flex' };

/** The mark: two posters, the second one just behind the first. */
export function Mark({ palette, size }: { palette: Palette; size: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 100 100">
      <g transform="translate(0 -4)">
        <rect
          x="38"
          y="18"
          width="40"
          height="60"
          rx="9"
          fill="none"
          stroke={palette.fg}
          strokeWidth="7"
        />
        <rect x="22" y="30" width="40" height="60" rx="9" fill={palette.bg} />
        <rect x="22" y="30" width="40" height="60" rx="9" fill={palette.accent} />
        <circle cx="52" cy="41" r="4.2" fill={palette.bg} />
      </g>
    </svg>
  );
}

/** The Lucide star, drawn on a 24 unit grid. */
const STAR =
  'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z';

/** A rating as five stars, filled in half-star steps. */
export function Stars({
  halves,
  size,
  gap = size / 4,
  color,
  emptyColor,
  idPrefix = 'star',
}: {
  /** 0 to 10 half stars. */
  halves: number;
  size: number;
  gap?: number;
  color: string;
  emptyColor: string;
  /** Distinguishes the clip paths when a picture holds more than one row. */
  idPrefix?: string;
}) {
  const width = 5 * size + 4 * gap;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={size}
      viewBox={`0 0 ${width} ${size}`}
    >
      {[0, 1, 2, 3, 4].map((index) => {
        const filled = Math.max(0, Math.min(2, halves - index * 2)); // 0, 1 or 2 halves
        const x = index * (size + gap);
        const scale = size / 24;
        return (
          <g key={index} transform={`translate(${x} 0) scale(${scale})`}>
            <path d={STAR} fill={emptyColor} />
            {/* Only plain SVG elements are allowed in here: no fragments. */}
            {filled > 0 ? (
              <clipPath id={`${idPrefix}-${index}`}>
                <rect x="0" y="0" width={filled === 2 ? 24 : 12} height="24" />
              </clipPath>
            ) : null}
            {filled > 0 ? (
              <path d={STAR} fill={color} clipPath={`url(#${idPrefix}-${index})`} />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** The soft light across the top of a card. */
export function Wash({ palette }: { palette: Palette }) {
  return (
    <div
      style={{
        ...layer,
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        backgroundImage: `radial-gradient(circle 1100px at 50% 0%, rgba(${palette.wash},${palette.washAlpha}) 0%, rgba(${palette.wash},0) 100%)`,
      }}
    />
  );
}

/** The big faint "r." at the foot of a card. */
export function Watermark({ palette }: { palette: Palette }) {
  return (
    <div
      style={{
        ...layer,
        left: 0,
        right: 0,
        bottom: -330,
        justifyContent: 'center',
        fontFamily: SERIF,
        fontStyle: 'italic',
        fontSize: 920,
        lineHeight: 1,
        color: palette.fg,
        opacity: 0.06,
      }}
    >
      r.
    </div>
  );
}

/** The mark and the name, centred, below the part of the screen Instagram covers. */
export function BrandRow({ palette, top }: { palette: Palette; top: number }) {
  return (
    <div
      style={{
        ...layer,
        left: 0,
        right: 0,
        top,
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: SERIF,
        fontStyle: 'italic',
        fontSize: 69,
        lineHeight: 1,
      }}
    >
      <Mark palette={palette} size={86} />
      <div style={{ display: 'flex', marginLeft: 22 }}>
        <span>rewatch</span>
        <span style={{ color: palette.accent }}>.</span>
      </div>
    </div>
  );
}
