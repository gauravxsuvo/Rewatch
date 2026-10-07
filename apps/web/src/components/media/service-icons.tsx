import { Cloud, Music, Music2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * The small mark of a music service, for the where-to-listen card. Lucide has no brand logos, so
 * each is drawn here as a compact tile in the service's colour; the glyph inside a tile is Lucide's
 * where Lucide has one that fits (a note, a cloud). `id` is the platform's id from the API. A
 * service with no mark gets a plain note, so a new one never shows a gap.
 *
 * The marks are decorative: the name is always beside them.
 */
const MARKS: Record<string, ReactNode> = {
  spotify: (
    <>
      <circle cx="12" cy="12" r="12" fill="#1DB954" />
      <g fill="none" stroke="#000" strokeLinecap="round">
        <path d="M5.9 8.7c4.1-1.2 9.3-.9 12.9 1.2" strokeWidth="1.9" />
        <path d="M6.7 12.2c3.4-.9 7.3-.6 10.2 1" strokeWidth="1.6" />
        <path d="M7.5 15.5c2.7-.7 5.4-.4 7.4.8" strokeWidth="1.3" />
      </g>
    </>
  ),
  appleMusic: (
    <>
      <rect width="24" height="24" rx="5.5" fill="#FA243C" />
      <Music x="5" y="5" width="14" height="14" color="#fff" strokeWidth="2.4" />
    </>
  ),
  youtubeMusic: (
    <>
      <circle cx="12" cy="12" r="12" fill="#FF0000" />
      <circle cx="12" cy="12" r="7.4" fill="none" stroke="#fff" strokeWidth="1.4" />
      <path d="M10.1 8.7 15.6 12l-5.5 3.3z" fill="#fff" />
    </>
  ),
  youtube: (
    <>
      <rect y="3.5" width="24" height="17" rx="5" fill="#FF0000" />
      <path d="M9.8 8.6 16 12l-6.2 3.4z" fill="#fff" />
    </>
  ),
  deezer: (
    <>
      <rect width="24" height="24" rx="5.5" fill="#15151B" />
      <rect x="3" y="15.5" width="3" height="3.5" rx=".5" fill="#40AB5D" />
      <rect x="6.9" y="12.6" width="3" height="6.4" rx=".5" fill="#B9D537" />
      <rect x="10.8" y="9.6" width="3" height="9.4" rx=".5" fill="#F9C31E" />
      <rect x="14.7" y="6.7" width="3" height="12.3" rx=".5" fill="#EF5466" />
      <rect x="18.6" y="4.8" width="2.4" height="14.2" rx=".5" fill="#A238FF" />
    </>
  ),
  tidal: (
    <>
      <rect width="24" height="24" rx="5.5" fill="#000" />
      <g fill="#fff">
        <path d="m7.2 6.6 2.4 2.4-2.4 2.4L4.8 9z" />
        <path d="m12 6.6 2.4 2.4-2.4 2.4L9.6 9z" />
        <path d="m16.8 6.6 2.4 2.4-2.4 2.4L14.4 9z" />
        <path d="m12 11.4 2.4 2.4-2.4 2.4-2.4-2.4z" />
      </g>
    </>
  ),
  amazonMusic: (
    <>
      <rect width="24" height="24" rx="5.5" fill="#25D1DA" />
      <Music2 x="6" y="3.5" width="12" height="12" color="#05263A" strokeWidth="2.2" />
      <path
        d="M5.4 16.4c4 2.6 9.2 2.6 13.2 0m-2.3-.4 2.3.4-.5 2.3"
        fill="none"
        stroke="#05263A"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  soundcloud: (
    <>
      <rect width="24" height="24" rx="5.5" fill="#FF5500" />
      <Cloud x="4" y="4.5" width="16" height="16" color="#fff" fill="#fff" strokeWidth="1.5" />
    </>
  ),
  pandora: (
    <>
      <rect width="24" height="24" rx="5.5" fill="#005483" />
      <path
        d="M9 18.5v-13h4.2a3.9 3.9 0 0 1 0 7.8H9"
        fill="none"
        stroke="#fff"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
};

export function ServiceIcon({ id, className }: { id: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      focusable="false"
      className={cn('size-5 shrink-0', className)}
    >
      {MARKS[id] ?? (
        <>
          <rect width="24" height="24" rx="5.5" fill="#3B3B45" />
          <Music x="5" y="5" width="14" height="14" color="#fff" strokeWidth="2.2" />
        </>
      )}
    </svg>
  );
}
