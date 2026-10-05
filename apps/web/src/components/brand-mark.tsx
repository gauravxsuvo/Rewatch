/**
 * The mark: two posters, the second one just behind the first (a film seen again), and the small
 * dot in the corner that a projectionist watches for on a reel. It takes its colours from the
 * page: the back poster in the text colour, the front one in the accent, and the page colour for
 * the dot and the gap between them.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={className}>
      <g transform="translate(0 -4)">
        <rect
          x="38"
          y="18"
          width="40"
          height="60"
          rx="9"
          fill="none"
          stroke="currentColor"
          strokeWidth="7"
        />
        <rect x="22" y="30" width="40" height="60" rx="9" fill="var(--bg)" />
        <rect x="22" y="30" width="40" height="60" rx="9" fill="var(--accent)" />
        <circle cx="52" cy="41" r="4.2" fill="var(--bg)" />
      </g>
    </svg>
  );
}
