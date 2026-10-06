/** WCAG 2 contrast between two colours, so the brand page states what it measures. */

const channel = (value: number) => {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance of a `#RRGGBB` colour. */
export function luminance(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`Not a #RRGGBB colour: ${hex}`);
  const n = parseInt(match[1]!, 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** The ratio of the lighter to the darker of two colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/** One decimal, as the page states it ("17.3"). */
export function formatRatio(ratio: number): string {
  return ratio.toFixed(1);
}

export type Grade = 'AAA' | 'AA' | 'Large text only' | 'Not for text';

/** What a ratio allows, for text: 7 and up is AAA, 4.5 AA, 3 only large or bold type. */
export function gradeOf(ratio: number): Grade {
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3) return 'Large text only';
  return 'Not for text';
}
