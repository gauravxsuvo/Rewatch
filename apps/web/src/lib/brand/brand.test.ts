import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import sitemap from '@/app/sitemap';
import {
  ART_TONES,
  COLORWAYS,
  CONTRAST_PAIRS,
  DARK_SWATCHES,
  FILE_STEM,
  GROUND_STEPS,
  KIT_ZIP,
  LIGHT_SWATCHES,
  logoFile,
  measure,
  MOCKUP_GROUPS,
  NAME_LINES,
  TOKENS,
  TOKENS_CSS,
} from './brand';
import { contrastRatio, formatRatio, gradeOf } from './contrast';
import { LOCKUPS, LOGOS } from './logo-data';
import { MARK_UNITS } from './mark-units';

const web = path.resolve(import.meta.dirname, '../../..');
const publicFile = (url: string) => path.join(web, 'public', url);
const read = (...parts: string[]) => readFileSync(path.join(web, ...parts), 'utf8');

/** The `--name: value;` pairs of the CSS block that starts with `selector`. */
function tokensOf(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [
      match[1]!,
      match[2]!.trim().toLowerCase(),
    ]),
  );
}

/** The file names in a zip, read from its central directory. */
function zipNames(file: string): string[] {
  const buffer = readFileSync(file);
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  expect(end, 'the zip has no end record').toBeGreaterThanOrEqual(0);
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    expect(buffer.readUInt32LE(at)).toBe(0x02014b50);
    const name = buffer.readUInt16LE(at + 28);
    const extra = buffer.readUInt16LE(at + 30);
    const comment = buffer.readUInt16LE(at + 32);
    names.push(buffer.toString('utf8', at + 46, at + 46 + name));
    at += 46 + name + extra + comment;
  }
  return names;
}

describe('contrast', () => {
  it('measures what WCAG measures', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    // Either way round
    expect(contrastRatio('#0c0c0e', '#f3f1ec')).toBe(contrastRatio('#f3f1ec', '#0c0c0e'));
    expect(() => contrastRatio('red', '#ffffff')).toThrow();
  });

  it('grades by what a ratio allows for text', () => {
    expect(gradeOf(17.3)).toBe('AAA');
    expect(gradeOf(6.9)).toBe('AA');
    expect(gradeOf(4.5)).toBe('AA');
    expect(gradeOf(4.1)).toBe('Large text only');
    expect(gradeOf(3)).toBe('Large text only');
    expect(gradeOf(2.5)).toBe('Not for text');
  });

  it('states the ratios the project measured for its own colours', () => {
    const stated = Object.fromEntries(
      CONTRAST_PAIRS.map((pair) => [`${pair.fg} on ${pair.bg}`, measure(pair).ratio]),
    );
    // The dark theme's are in MOTION.md; the light theme's follow from the same formula.
    expect(stated['#F3F1EC on #0C0C0E']).toBe('17.3');
    expect(stated['#A6A3AB on #0C0C0E']).toBe('7.9');
    expect(stated['#FF6A3D on #0C0C0E']).toBe('6.9');
    expect(stated['#160A05 on #FF6A3D']).toBe('6.8');
    expect(stated['#6F6C76 on #0C0C0E']).toBe('3.8');
    expect(stated['#17161A on #F8F7F4']).toBe('16.8');
    expect(stated['#5C5A62 on #F8F7F4']).toBe('6.3');
    expect(stated['#E0492A on #F8F7F4']).toBe('3.8');
    expect(stated['#FFFFFF on #E0492A']).toBe('4.1');
    expect(stated['#FF6A3D on #F3F1EC']).toBe('2.5');
    expect(formatRatio(contrastRatio('#C93D20', '#F8F7F4'))).toBe('4.7');
  });
});

describe('the colours', () => {
  const css = read('src/app/globals.css');
  const light = tokensOf(css, ':root');
  const dark = tokensOf(css, "[data-theme='dark']");

  it('are the ones the app uses', () => {
    for (const [name, value] of Object.entries(TOKENS.light)) {
      expect(light[name], `light ${name}`).toBe(value);
    }
    for (const [name, value] of Object.entries(TOKENS.dark)) {
      expect(dark[name], `dark ${name}`).toBe(value);
    }
  });

  it('are the ones the swatches and steps show', () => {
    const hex = (value: string) => value.toLowerCase();
    const [night, cream, mist, ember] = DARK_SWATCHES.map((swatch) => hex(swatch.hex));
    expect([night, cream, mist, ember]).toEqual([dark.bg, dark.fg, dark.muted, dark.accent]);
    const [paper, ink, slate, emberOnLight] = LIGHT_SWATCHES.map((swatch) => hex(swatch.hex));
    expect([paper, ink, slate, emberOnLight]).toEqual([
      light.bg,
      light.fg,
      light.muted,
      light.accent,
    ]);
    expect(GROUND_STEPS.dark.map((step) => hex(step.hex))).toEqual(
      ['bg', 'surface', 'surface-2', 'line', 'line-strong', 'subtle'].map((name) => dark[name]),
    );
    expect(GROUND_STEPS.light.map((step) => hex(step.hex))).toEqual(
      ['bg', 'surface', 'surface-2', 'line', 'line-strong', 'subtle'].map((name) => light[name]),
    );
  });

  it('keep the cover tones of the app', () => {
    ART_TONES.forEach((tone, index) => expect(tone.toLowerCase()).toBe(light[`art-${index + 1}`]));
  });

  it('are in the CSS the page offers to copy', () => {
    for (const value of [...Object.values(TOKENS.light), ...Object.values(TOKENS.dark)]) {
      expect(TOKENS_CSS).toContain(value);
    }
    expect(TOKENS_CSS).toContain("[data-theme='dark']");
  });
});

describe('the logo', () => {
  it('is the name, and the two-poster mark is only the icon', () => {
    expect([...LOCKUPS]).toEqual(['wordmark', 'monogram', 'icon']);
    // The logo and its short form are the name: no poster in them.
    for (const lockup of ['wordmark', 'monogram'] as const) {
      const shape = LOGOS[lockup];
      expect(shape.text, lockup).toBeTruthy();
      expect(shape.dot, lockup).toBeTruthy();
      expect(shape.ring, lockup).toBeUndefined();
      expect(shape.front, lockup).toBeUndefined();
      expect(shape.mono, lockup).toBeUndefined();
    }
    // The icon is the posters and nothing else: no name set beside it.
    expect(LOGOS.icon.ring).toBeTruthy();
    expect(LOGOS.icon.front).toBeTruthy();
    expect(LOGOS.icon.mono).toBeTruthy();
    expect(LOGOS.icon.text).toBeUndefined();
    expect(LOGOS.icon.dot).toBeUndefined();
    expect(MARK_UNITS.back.startsWith('M')).toBe(true);
  });

  it('is what the files in the kit draw', () => {
    for (const lockup of LOCKUPS) {
      for (const way of COLORWAYS) {
        const svg = readFileSync(publicFile(logoFile(lockup, way, 'svg')), 'utf8');
        const shape = LOGOS[lockup];
        const mono = way === 'black' || way === 'white';
        const parts = mono
          ? [shape.mono, shape.text, shape.dot]
          : [shape.ring, shape.front, shape.text, shape.dot];
        for (const part of parts) {
          if (part) expect(svg, `${lockup} ${way}`).toContain(part);
        }
        expect(svg).toContain(`viewBox="0 0 ${shape.width} ${shape.height}"`);
        // Outlines only: no live text and no font to ship
        expect(svg).not.toContain('<text');
        expect(svg).not.toContain('font-family');
      }
    }
  });

  it('puts the icon in its own folder, and no longer offers the mark with the name', () => {
    expect(logoFile('icon', 'black', 'svg')).toBe('/brand/icon/rewatch-icon-black.svg');
    expect(logoFile('wordmark', 'black', 'svg')).toBe('/brand/logo/rewatch-logo-black.svg');
    const logos = readdirSync(publicFile('/brand/logo'));
    // Only the name and its short form are logos: nothing with a poster in it.
    expect(logos.filter((file) => !/^rewatch-(logo|short-form)-/.test(file))).toEqual([]);
    expect(logos).toHaveLength(2 * COLORWAYS.length * 2);
    expect(readdirSync(publicFile('/brand/icon'))).toHaveLength(COLORWAYS.length * 2);
  });

  it('measures the name where the guides say', () => {
    const { height } = LOGOS.wordmark;
    // The h rises to the top of the artwork; the round letters dip a little below the baseline.
    expect(NAME_LINES.ascender).toBeLessThan(height);
    expect(height - NAME_LINES.ascender).toBeLessThan(15);
    expect(NAME_LINES.xHeight).toBeGreaterThan(height * 0.5);
    expect(NAME_LINES.xHeight).toBeLessThan(NAME_LINES.ascender);
  });
});

describe('the files the page offers', () => {
  it('exist: every logo as SVG and PNG, the zip and the preview picture', () => {
    for (const lockup of LOCKUPS) {
      for (const way of COLORWAYS) {
        for (const ext of ['svg', 'png'] as const) {
          expect(
            existsSync(publicFile(logoFile(lockup, way, ext))),
            `${lockup} ${way} ${ext}`,
          ).toBe(true);
        }
      }
    }
    expect(existsSync(publicFile(KIT_ZIP))).toBe(true);
    expect(existsSync(publicFile('/brand/og.png'))).toBe(true);
  });

  it('have logo PNGs a thousand pixels wide, with a transparent corner', async () => {
    for (const lockup of LOCKUPS) {
      for (const way of COLORWAYS) {
        const image = sharp(publicFile(logoFile(lockup, way, 'png')));
        const { width, channels } = await image.metadata();
        expect(width, `${lockup} ${way}`).toBe(1024);
        expect(channels).toBe(4);
        const { data } = await image.raw().toBuffer({ resolveWithObject: true });
        expect(data[3], `${lockup} ${way}`).toBe(0);
      }
    }
  });

  it('put the same logos in the zip', () => {
    const names = zipNames(publicFile(KIT_ZIP));
    for (const lockup of LOCKUPS) {
      for (const way of COLORWAYS) {
        const folder = lockup === 'icon' ? 'icon' : 'logo';
        const base = `rewatch-${FILE_STEM[lockup]}-${way}`;
        expect(names, base).toContain(`rewatch-brand-kit/${folder}/svg/${base}.svg`);
        for (const width of [256, 512, 1024, 2048]) {
          expect(names, base).toContain(
            `rewatch-brand-kit/${folder}/png/${way}/${base}-${width}w.png`,
          );
        }
      }
    }
    // The mark was a lockup once; the kit no longer carries it beside the name.
    expect(names.filter((name) => /horizontal|stacked/.test(name))).toEqual([]);
    expect(names).toContain('rewatch-brand-kit/README.md');
  });

  it('include the mockups, at the sizes the page says', async () => {
    const files = new Set(
      readdirSync(publicFile('/brand/mockups')).map((file) => file.replace('.webp', '')),
    );
    const listed = MOCKUP_GROUPS.flatMap((group) => group.items);
    expect(new Set(listed.map((item) => item.file))).toEqual(files);
    for (const item of listed) {
      const { width, height } = await sharp(
        publicFile(`/brand/mockups/${item.file}.webp`),
      ).metadata();
      expect([width, height], item.file).toEqual([item.width, item.height]);
      expect(item.alt.length, item.file).toBeGreaterThan(20);
    }
  });
});

describe('the page is unlisted', () => {
  it('is left out of the sitemap', () => {
    expect(
      sitemap()
        .map((entry) => entry.url)
        .filter((url) => url.includes('/brand')),
    ).toEqual([]);
  });

  it('keeps to the house style: no em dash in its words, no credit to a provider or icon set', () => {
    const files = [
      ...readdirSync(path.join(web, 'src/lib/brand')).map((f) => `src/lib/brand/${f}`),
      ...readdirSync(path.join(web, 'src/components/brand')).map(
        (f) => `src/components/brand/${f}`,
      ),
      'src/app/brand/page.tsx',
    ].filter((file) => !file.endsWith('logo-data.ts') && !file.endsWith('mark-units.ts'));
    const dash = String.fromCharCode(0x2014);
    for (const file of files) {
      const text = read(file);
      // (the test itself names the character)
      if (file.endsWith('brand.test.ts')) continue;
      expect(text.includes(dash), `${file} has an em dash`).toBe(false);
      expect(/lucide/i.test(text), `${file} names the icon set`).toBe(false);
      expect(/tmdb|anilist|musicbrainz/i.test(text), `${file} names a data provider`).toBe(false);
    }
  });
});
