/**
 * What the brand page says, as data: the colours with the contrast they measure, the type scale,
 * the voice, the files to download. The page is made from this and from `logo-data.ts`; a test
 * keeps the colours equal to the ones the app uses (`globals.css`) and every file it names real.
 */
import { contrastRatio, formatRatio, gradeOf, type Grade } from './contrast';
import type { Lockup } from './logo-data';

// ── The logo ─────────────────────────────────────────────────────────────────

export const COLORWAYS = ['color-on-dark', 'color-on-light', 'black', 'white'] as const;
export type Colorway = (typeof COLORWAYS)[number];

export const COLORWAY_INFO: Record<
  Colorway,
  { label: string; note: string; values: string; ground: string }
> = {
  'color-on-dark': {
    label: 'Colour, on dark',
    note: "The default. The app's dark theme.",
    values: '#F3F1EC · #FF6A3D',
    ground: '#0C0C0E',
  },
  'color-on-light': {
    label: 'Colour, on light',
    note: "The app's light theme, Paper, white.",
    values: '#17161A · #E0492A',
    ground: '#F8F7F4',
  },
  black: {
    label: 'Black',
    note: 'One colour on light grounds. Print, stamps, engraving.',
    values: '#000000',
    ground: '#FFFFFF',
  },
  white: {
    label: 'White',
    note: 'One colour on dark grounds and photos. Vinyl, embroidery, glass.',
    values: '#FFFFFF',
    ground: '#0C0C0E',
  },
};

export const LOCKUP_INFO: Record<
  Lockup,
  { label: string; note: string; smallest: string; smallestPrint: string }
> = {
  wordmark: {
    label: 'Logo',
    note: 'The logo. Headers, documents, slides, email signatures, posters, merchandise.',
    smallest: '56 px wide',
    smallestPrint: '16 mm wide',
  },
  monogram: {
    label: 'Short form',
    note: 'The italic r. printed large and faint at the foot of every share card. A quiet signature, or a tight square where the name will not fit.',
    smallest: '16 px',
    smallestPrint: '5 mm',
  },
  icon: {
    label: 'Icon',
    note: 'The two posters. Favicon, app icon, avatar. Not a logo: it never sits beside the name.',
    smallest: '16 px',
    smallestPrint: '5 mm',
  },
};

export const KIT_ZIP = '/brand/rewatch-brand-kit.zip';

/** What each file is called: the logo is called "logo", whatever the drawing is named in code. */
export const FILE_STEM: Record<Lockup, string> = {
  wordmark: 'logo',
  monogram: 'short-form',
  icon: 'icon',
};

/** A logo file: the SVG, or a PNG one thousand pixels wide. The icon has its own folder. */
export function logoFile(lockup: Lockup, colorway: Colorway, ext: 'svg' | 'png'): string {
  const folder = lockup === 'icon' ? 'icon' : 'logo';
  return `/brand/${folder}/rewatch-${FILE_STEM[lockup]}-${colorway}.${ext}`;
}

/**
 * Where the name stands, in the wordmark's own units (10 to a mark unit, measured from the top of
 * the artwork). The h rises to the top, so the baseline is one ascender down; the clear space
 * around the logo is the x-height, the height of the letter e.
 */
export const NAME_LINES = { ascender: 589.875, xHeight: 351.45 } as const;

/** The parts of the logo and the icon, and what each one is for. */
export const LOGO_PARTS = [
  {
    title: 'The name',
    body: 'Lowercase, italic, Newsreader. Quiet and a little literary, like a title card. It is the logo.',
  },
  {
    title: 'The full stop',
    body: 'The name ends in an ember full stop. It is the same small signal as a cue dot, written as punctuation, and it makes the name a statement.',
  },
  {
    title: 'The icon',
    body: 'Second viewing: two posters, the second just behind the first. It is the favicon and the app icon, for the places with no room for a name. It never sits beside the name.',
  },
  {
    title: 'The cue dot',
    body: 'Projectionists watch the top right corner of the picture for a small dot. It means a reel is about to end. In the icon it is cut out of the front poster, the sign that there is something to see again.',
  },
] as const;

/** The measurements of the icon, in its own units (a 100 by 100 box). */
export const CONSTRUCTION = [
  { term: 'Poster', value: '40 × 60', note: 'Two to three, like a cinema one-sheet' },
  { term: 'Corner radius', value: '9', note: "22.5% of the poster's width" },
  {
    term: 'Second poster',
    value: '16 left, 12 down',
    note: 'Of the first. It sits just in front.',
  },
  { term: 'Outline', value: '7', note: "The weight of the first poster's line" },
  {
    term: 'Cue dot',
    value: 'Radius 4.2',
    note: '75% across and 18% down the front poster, cut right through',
  },
  {
    term: 'One-colour gap',
    value: '3.5',
    note: 'Cut around the front poster in black and white, so two shapes stay two',
  },
] as const;

export const MISUSE = [
  { title: 'Stretch or squash it.', body: 'Scale it evenly.' },
  {
    title: 'Recolour it.',
    body: 'Use one of the four colourways. The name is ink, the full stop is ember.',
  },
  {
    title: 'Tilt it.',
    body: "It sits level. Only the product's hover nudge, 3 degrees, is allowed.",
  },
  { title: 'Outline it.', body: 'The shapes are solid.' },
  { title: 'Add shadows or glows.', body: 'The logo is flat.' },
  { title: 'Put the icon beside it.', body: 'The icon is not part of the logo.' },
  { title: 'Put colour on a busy picture.', body: 'Use the white logo.' },
  { title: 'Reset the name.', body: 'It is Newsreader Italic, drawn once.' },
] as const;

// ── Colour ───────────────────────────────────────────────────────────────────

export interface Swatch {
  name: string;
  hex: string;
  note: string;
  /** The colour of text laid on it. */
  ink: string;
}

export const DARK_SWATCHES: readonly Swatch[] = [
  { name: 'Night', hex: '#0C0C0E', note: 'The only background', ink: '#F3F1EC' },
  { name: 'Cream', hex: '#F3F1EC', note: 'Text, and the name', ink: '#0C0C0E' },
  { name: 'Mist', hex: '#A6A3AB', note: 'Supporting lines', ink: '#0C0C0E' },
  { name: 'Ember', hex: '#FF6A3D', note: 'The accent. The full stop.', ink: '#160A05' },
];

export const LIGHT_SWATCHES: readonly Swatch[] = [
  { name: 'Paper', hex: '#F8F7F4', note: 'The only background', ink: '#17161A' },
  { name: 'Ink', hex: '#17161A', note: 'Text, and the name', ink: '#F8F7F4' },
  { name: 'Slate', hex: '#5C5A62', note: 'Supporting lines', ink: '#F8F7F4' },
  { name: 'Ember, on light', hex: '#E0492A', note: 'The accent', ink: '#FFFFFF' },
];

/** The proportions of a good screen: a rough guide, not a rule to measure. */
export const PROPORTIONS = [
  { name: 'Night', share: 68, bg: '#0C0C0E', ink: '#A6A3AB' },
  { name: 'Cream', share: 20, bg: '#F3F1EC', ink: '#0C0C0E' },
  { name: 'Mist', share: 8, bg: '#A6A3AB', ink: '#0C0C0E' },
  { name: 'Ember', share: 4, bg: '#FF6A3D', ink: '#160A05' },
] as const;

export interface Step {
  name: string;
  hex: string;
  ink: string;
}

/** Raised surfaces, tracks and hairlines: small steps of the background, never new colours. */
export const GROUND_STEPS = {
  dark: [
    { name: 'bg', hex: '#0C0C0E', ink: '#A6A3AB' },
    { name: 'surface', hex: '#141417', ink: '#A6A3AB' },
    { name: 'surface 2', hex: '#1B1B1F', ink: '#A6A3AB' },
    { name: 'line', hex: '#26262C', ink: '#A6A3AB' },
    { name: 'line strong', hex: '#34343C', ink: '#C9C6CD' },
    { name: 'subtle', hex: '#6F6C76', ink: '#0C0C0E' },
  ],
  light: [
    { name: 'bg', hex: '#F8F7F4', ink: '#5C5A62' },
    { name: 'surface', hex: '#FFFFFF', ink: '#5C5A62' },
    { name: 'surface 2', hex: '#F0EEE9', ink: '#5C5A62' },
    { name: 'line', hex: '#E2DFD8', ink: '#5C5A62' },
    { name: 'line strong', hex: '#CFCBC2', ink: '#17161A' },
    { name: 'subtle', hex: '#8A8790', ink: '#17161A' },
  ],
} as const satisfies Record<'dark' | 'light', readonly Step[]>;

export interface ContrastPair {
  label: string;
  fg: string;
  bg: string;
  use: string;
}

/** The pairs the product uses (and one it must not), with the ratio worked out from the colours. */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { label: 'Cream on Night', fg: '#F3F1EC', bg: '#0C0C0E', use: 'All text' },
  { label: 'Mist on Night', fg: '#A6A3AB', bg: '#0C0C0E', use: 'Supporting text' },
  {
    label: 'Ember on Night',
    fg: '#FF6A3D',
    bg: '#0C0C0E',
    use: 'Accented words, numerals, the ring',
  },
  { label: 'Ink on Ember', fg: '#160A05', bg: '#FF6A3D', use: "The primary button's label" },
  {
    label: 'Subtle on Night',
    fg: '#6F6C76',
    bg: '#0C0C0E',
    use: 'Counters, weekdays, step numerals',
  },
  { label: 'Ink on Paper', fg: '#17161A', bg: '#F8F7F4', use: 'All text' },
  { label: 'Slate on Paper', fg: '#5C5A62', bg: '#F8F7F4', use: 'Supporting text' },
  {
    label: 'Ember on Paper',
    fg: '#E0492A',
    bg: '#F8F7F4',
    use: 'The full stop, the icon, big words, rings',
  },
  {
    label: 'White on Ember',
    fg: '#FFFFFF',
    bg: '#E0492A',
    use: 'Light theme button labels, bold or large',
  },
  { label: 'Ember on Cream', fg: '#FF6A3D', bg: '#F3F1EC', use: 'Not for text, not for the logo' },
];

export function measure(pair: ContrastPair): { ratio: string; grade: Grade } {
  const ratio = contrastRatio(pair.fg, pair.bg);
  return { ratio: formatRatio(ratio), grade: gradeOf(ratio) };
}

/** The darker ember the light theme already has on hover: what to use when small text must be ember. */
export const EMBER_FOR_SMALL_TEXT = { fg: '#C93D20', bg: '#F8F7F4' } as const;

export const SHARE_LOOKS = [
  {
    name: 'Night',
    detail: '#0C0C0E · wash of ember at 24%',
    bg: '#0C0C0E',
    ink: '#F3F1EC',
    wash: 'rgba(255, 106, 61, 0.24)',
  },
  {
    name: 'Paper',
    detail: '#F3EFE6 · ink #17161A · ember #E0492A',
    bg: '#F3EFE6',
    ink: '#17161A',
    wash: 'rgba(224, 73, 42, 0.2)',
  },
  {
    name: 'Ember',
    detail: '#FF6A3D · ink #160A05 · wash of white at 28%',
    bg: '#FF6A3D',
    ink: '#160A05',
    wash: 'rgba(255, 255, 255, 0.28)',
  },
] as const;

/** The deep tones the app draws a cover in when it has no picture. */
export const ART_TONES = [
  '#2B3A4A',
  '#4A2F2A',
  '#2F4A3A',
  '#4A4128',
  '#3B2C4A',
  '#213F45',
  '#4D3523',
  '#2A2A33',
] as const;

export const COVERS = [
  { kind: 'FILM', title: 'Salt & Neon', tone: ART_TONES[0], square: false },
  { kind: 'SERIES', title: 'The Quiet Hour', tone: ART_TONES[1], square: false },
  { kind: 'FILM', title: 'Midnight Reel', tone: ART_TONES[2], square: false },
  { kind: 'ANIME', title: 'Paper Moons', tone: ART_TONES[3], square: false },
  { kind: 'FILM', title: 'Last Train to Marlow', tone: ART_TONES[4], square: false },
  { kind: 'SERIES', title: 'Harbour Lights', tone: ART_TONES[5], square: false },
  { kind: 'ALBUM', title: 'Slow Weather', tone: ART_TONES[6], square: true },
  { kind: 'ALBUM', title: 'Static Garden', tone: ART_TONES[7], square: true },
] as const;

// ── Type ─────────────────────────────────────────────────────────────────────

export interface TypeRow {
  name: string;
  spec: string;
  sample: string;
  /** Tailwind classes that set the sample the way the product sets it. */
  className: string;
}

/** Taken from the product's own pages (the landing page and the share cards). */
export const TYPE_SCALE: readonly TypeRow[] = [
  {
    name: 'Display',
    spec: 'Newsreader 400 · 44 to 84 px, fluid · −0.025em · 1.02',
    sample: 'This is where you keep your taste.',
    className: 'font-display text-display font-normal',
  },
  {
    name: 'Section heading',
    spec: 'Newsreader 400 · 30 to 36 px',
    sample: 'One diary for everything you watch and listen to.',
    className: 'font-display text-3xl sm:text-4xl',
  },
  {
    name: 'Item title',
    spec: 'Newsreader 400 · 24 px',
    sample: 'Discover, Track, Taste, People',
    className: 'font-display text-2xl',
  },
  {
    name: 'Step numeral',
    spec: 'Newsreader italic · 48 px · subtle',
    sample: '01 02 03 04',
    className: 'font-display text-5xl italic text-subtle',
  },
  {
    name: 'Lead',
    spec: 'Inter 400 · 18 px · 1.65 · muted',
    sample:
      'Rewatch is a home for everything you watch and listen to, and a way to find the people who love it as much as you do.',
    className: 'max-w-xl text-lg leading-relaxed text-muted',
  },
  {
    name: 'Body',
    spec: 'Inter 400 · 16 px · 1.6',
    sample:
      'A diary for everything you watch and listen to. Rate it, review it, mark the episode you stopped on.',
    className: 'max-w-xl',
  },
  {
    name: 'Eyebrow',
    spec: 'Inter 500 · 14 px · +0.025em · muted',
    sample: 'Films · Series · Anime · Music',
    className: 'text-sm font-medium tracking-wide text-muted',
  },
];

export const TYPE_NOTES = [
  {
    title: 'Optical size on',
    body: 'Newsreader has an optical size axis. Let the browser set it, so large headlines get finer strokes and small text stays sturdy.',
  },
  {
    title: 'One accented word',
    body: 'A headline may set one word in ember italic, as "taste." does. Never a whole line, and never two words.',
  },
  {
    title: 'Fallbacks',
    body: 'Georgia stands in for Newsreader, and the system sans for Inter. Both keep the proportions close enough to hold a layout.',
  },
] as const;

// ── Voice ────────────────────────────────────────────────────────────────────

export const VOICE_RULES = [
  {
    title: 'Short and plain',
    body: 'One idea per sentence. A colon after a term, a comma where a pause helps. We do not use em dashes.',
  },
  {
    title: 'Names people already use',
    body: 'Diary, ratings, lists, taste, people. A person manages notifications, not webhook config.',
  },
  {
    title: 'Sentence case',
    body: 'Headlines, buttons and labels start with a capital and then settle down. Taste DNA keeps its capitals because it is a name.',
  },
  {
    title: 'Say what happens',
    body: 'A button names its result: Create your account. Log in. An error says what went wrong and how to fix it.',
  },
  {
    title: 'Warm, not loud',
    body: 'No exclamation marks, no superlatives. Confidence stays quiet.',
  },
  {
    title: 'Say Rewatch',
    body: 'In a sentence it is Rewatch, with a capital R and no full stop. The italic rewatch. with the ember dot belongs to the logo alone.',
  },
] as const;

export const WE_SAY = [
  'This is where you keep your taste.',
  'Create your account',
  'Rate it, review it, mark the episode you stopped on.',
  'Your ratings become a portrait: the genres, directors, artists and decades that make you, you.',
] as const;

export const WE_DO_NOT_SAY = [
  'Join the ultimate community of passionate cinephiles!',
  'Unlock your full entertainment potential',
  "Sign up now, it's free!!",
  'Oops! Something went wrong :(',
] as const;

export const LINES = [
  {
    line: 'This is where you keep your taste.',
    use: 'The tagline. Headlines, posters, the link preview.',
    display: true,
  },
  {
    line: 'Where you keep your taste.',
    use: 'The short form. Ads, bios, the last line of a film.',
    display: true,
  },
  {
    line: 'This is where I keep my taste.',
    use: 'The first-person line, for a member talking about themselves.',
    display: true,
  },
  {
    line: 'Films · Series · Anime · Music',
    use: 'The descriptor. Under the logo, in a footer, in a store listing.',
    display: false,
  },
  {
    line: 'Rewatch is a social network built around taste. Keep a diary of the films, series, anime and music you love, rate and review them, build lists, and find the people whose taste matches yours.',
    use: 'The boilerplate. Press, partner pages, an about box.',
    display: false,
  },
] as const;

// ── Graphic language ─────────────────────────────────────────────────────────

export const IMAGERY_USE = [
  'Real cover art, from the people who made it',
  'Typographic covers in the eight deep tones',
  'Flat colour and hairline rings',
] as const;

export const IMAGERY_AVOID = [
  'Stock photos of people on sofas',
  'Filters, tints or blur over artwork',
  "Anyone else's picture in a brand piece",
] as const;

// ── Motion ───────────────────────────────────────────────────────────────────

export const EASINGS = [
  { name: 'Ease out', curve: [0.23, 1, 0.32, 1], use: 'Every entrance' },
  { name: 'Ease in out', curve: [0.77, 0, 0.175, 1], use: 'Moving from A to B on screen' },
  { name: 'Drawer', curve: [0.32, 0.72, 0, 1], use: 'A dialog growing out of its row' },
  { name: 'Ease in', curve: [0.55, 0, 1, 0.45], use: 'Only exits that leave the frame' },
] as const;

export const TIMINGS = [
  {
    move: 'Micro, a press or a hover',
    time: '0.15 to 0.25 s',
    rule: "The product uses 200 ms for the logo's tilt",
  },
  {
    move: 'Entrance',
    time: '0.4 to 0.7 s',
    rule: 'Scale .95 to 1, opacity 0 to 1, blur 12 px to 0, ease out',
  },
  { move: 'Stagger', time: '40 to 70 ms', rule: 'Per word or row' },
  { move: 'Push-in on a hold', time: 'The whole hold', rule: 'Scale 1.00 to 1.03 or 1.05, linear' },
  {
    move: 'Never',
    time: '',
    rule: 'Ease in on an entrance. Scale from zero. Motion when the viewer asks for less.',
  },
] as const;

// ── In the world ─────────────────────────────────────────────────────────────

export interface Mockup {
  /** The file in `public/brand/mockups`, without `.webp`. */
  file: string;
  width: number;
  height: number;
  title: string;
  caption: string;
  /** What the picture shows, for people who cannot see it. */
  alt: string;
  /** Half the width of the page when two sit side by side. */
  half?: boolean;
}

export const MOCKUP_GROUPS: ReadonlyArray<{ title: string; items: readonly Mockup[] }> = [
  {
    title: 'On screens',
    items: [
      {
        file: 'home-screens',
        width: 1596,
        height: 1215,
        title: 'Home screen, dark and light',
        caption: 'The tile is full-bleed and the phone adds the corners.',
        alt: 'Two phones side by side, one dark and one light, each with the Rewatch icon among the apps.',
      },
      {
        file: 'browser',
        width: 1596,
        height: 1046,
        title: 'The landing page',
        caption: 'The icon in the tab, the wordmark in the header.',
        alt: 'A browser window showing the Rewatch landing page with the headline "This is where you keep your taste."',
      },
      {
        file: 'taste-dna',
        width: 1124,
        height: 1644,
        title: 'Taste DNA and a match',
        caption: 'Ember for the data, one at a time.',
        alt: 'A phone showing a Taste DNA card with genre bars, a decades chart and a match ring.',
        half: true,
      },
      {
        file: 'splash',
        width: 1124,
        height: 1644,
        title: 'Store and splash art',
        caption: 'The wordmark on Night and on Paper.',
        alt: 'The rewatch. wordmark on a dark card and on a light card, with the ember app icon.',
        half: true,
      },
    ],
  },
  {
    title: 'Shared and posted',
    items: [
      {
        file: 'share-cards',
        width: 1596,
        height: 1065,
        title: 'Share cards',
        caption: 'Nine by sixteen, in the three looks. Cards keep the big faint r. at the foot.',
        alt: 'Three review cards, one dark, one light and one ember, each with a cover, stars, a quote and the logo.',
      },
      {
        file: 'link-preview',
        width: 1124,
        height: 1286,
        title: 'Link preview',
        caption: '1200 by 630.',
        alt: 'A chat with a link to Rewatch shown as a large preview card.',
        half: true,
      },
      {
        file: 'profile',
        width: 1124,
        height: 1286,
        title: 'Profile',
        caption: 'Avatar and header on any network.',
        alt: 'A social profile with the Rewatch header, avatar, bio and four covers.',
        half: true,
      },
      {
        file: 'social-posts',
        width: 1596,
        height: 703,
        title: 'Square posts',
        caption: 'One line each, in the three looks.',
        alt: 'Three square posts with one headline each, dark, light and ember.',
      },
    ],
  },
  {
    title: 'On paper',
    items: [
      {
        file: 'business-cards',
        width: 1596,
        height: 973,
        title: 'Business cards',
        caption: '3.5 by 2 inches. The name is a sample.',
        alt: 'Three business cards, each with the rewatch. wordmark: one dark, one light with a name, one ember.',
      },
      {
        file: 'posters',
        width: 1596,
        height: 1033,
        title: 'One-sheet posters',
        caption: 'Two to three, the proportion of a cinema one-sheet.',
        alt: 'Two framed posters, one ember with a big faint r., one dark with the rewatch. wordmark.',
      },
      {
        file: 'letterhead-slides',
        width: 1596,
        height: 1065,
        title: 'Letterhead and slides',
        caption: 'A4 and 16 by 9.',
        alt: 'A letter on Rewatch letterhead beside two presentation slides.',
      },
    ],
  },
  {
    title: 'Objects and places',
    items: [
      {
        file: 'ticket',
        width: 1596,
        height: 734,
        title: 'A ticket',
        caption:
          'The cue dot becomes the punched hole. Events, launch invitations, a printed thank you.',
        alt: 'A cinema ticket reading "Second viewing." with a hole punched in the corner.',
      },
      {
        file: 'merch',
        width: 1596,
        height: 1099,
        title: 'Merchandise',
        caption: 'Black on canvas, colour on a dark tee, a pin, and a sheet of stickers.',
        alt: 'A tote bag, a black t-shirt, an enamel pin and four stickers carrying the rewatch. wordmark and the short form r.',
      },
      {
        file: 'billboard',
        width: 1596,
        height: 756,
        title: 'Out of home',
        caption: 'One line, large, and the address. It reads from across a road.',
        alt: 'A billboard at night reading "This is where you keep your taste." with the logo and rewatch.cc.',
      },
    ],
  },
];

// ── The kit ──────────────────────────────────────────────────────────────────

export const KIT_CONTENTS = [
  { path: 'README.md', note: 'how to use everything' },
  { path: 'logo-overview.png', note: 'every logo on one sheet' },
  { path: 'brand-tokens.css and .json', note: 'colours and font names' },
  {
    path: 'logo/svg/',
    note: '8 files: the logo and the short form, rewatch-<file>-<colourway>.svg',
  },
  { path: 'logo/png/<colourway>/', note: 'the same 8 at 256, 512, 1024 and 2048 px wide' },
  { path: 'icon/', note: 'the two-poster icon, SVG and PNG, in the four colourways' },
  { path: 'app-icon/', note: 'rounded, square, maskable: dark, light, ember' },
  { path: 'favicon/', note: 'favicon.ico, adaptive favicon.svg, touch icons' },
  { path: 'social/', note: 'avatars, link preview, X header' },
] as const;

/** The product's tokens, for pasting. The same values as `globals.css` (a test keeps them equal). */
export const TOKENS = {
  light: {
    bg: '#f8f7f4',
    surface: '#ffffff',
    'surface-2': '#f0eee9',
    line: '#e2dfd8',
    'line-strong': '#cfcbc2',
    fg: '#17161a',
    muted: '#5c5a62',
    subtle: '#8a8790',
    accent: '#e0492a',
    'accent-fg': '#ffffff',
  },
  dark: {
    bg: '#0c0c0e',
    surface: '#141417',
    'surface-2': '#1b1b1f',
    line: '#26262c',
    'line-strong': '#34343c',
    fg: '#f3f1ec',
    muted: '#a6a3ab',
    subtle: '#6f6c76',
    accent: '#ff6a3d',
    'accent-fg': '#160a05',
  },
} as const;

const block = (selector: string, tokens: Record<string, string>) =>
  `${selector} {\n${Object.entries(tokens)
    .map(([name, value]) => `  --${name}: ${value};`)
    .join('\n')}\n}`;

export const TOKENS_CSS = `${block(':root', TOKENS.light)}\n${block("[data-theme='dark']", TOKENS.dark)}\n`;
