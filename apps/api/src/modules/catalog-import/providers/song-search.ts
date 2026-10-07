import { fold } from '../../search/query';
import { parseDate, shortText } from '../normalize';
import type { ProviderHit } from '../types';
import type { MbArtistCredit, MbRecording, MbReleaseGroup } from './musicbrainz';

// ── What was typed ──────────────────────────────────────────────────────────

const MAX_WORDS = 8;

/** The marks keyboards and titles use for an apostrophe. MusicBrainz keeps "don't" as one word. */
const APOSTROPHES = /[‘’ʼ´′`]/g;
const WORD = /[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu;
const YEAR = /^(?:19|20)\d\d$/;
/** "(Taylor's Version)", "[Live]", or a bracket left open at the end of the text. */
const BRACKETED = /[([{][^)\]}]*(?:[)\]}]|$)/g;

/**
 * A query as lower-case words, at most `max`. "Ain’t No Sunshine!" is ain't, no, sunshine: an
 * apostrophe inside a word stays, because the source holds the word that way. Lower case also
 * means no word is read as the search operators AND, OR and NOT.
 */
export function queryWords(query: string, max = MAX_WORDS): string[] {
  return (query.replace(APOSTROPHES, "'").toLowerCase().match(WORD) ?? []).slice(0, max);
}

/** Joins a title to an artist ("Karma Police by Radiohead") and says nothing about either. */
const CONNECTORS = new Set(['by', 'feat', 'ft', 'featuring', 'with', 'x', 'vs', 'and', 'from']);
/** Dressing that comes with a pasted title ("... (Official Video)") and is never in the source. */
const DECORATORS = new Set([
  'official',
  'video',
  'music',
  'lyrics',
  'lyric',
  'audio',
  'hd',
  'hq',
  'mv',
  'song',
  'songs',
  'track',
  'single',
  'ost',
  'remastered',
  'remaster',
  'deluxe',
  'edition',
]);

export interface SongSearch {
  /** Every word typed. */
  words: string[];
  /** Words a song must have in its title or in its artist's name. */
  required: string[];
  /** Words that only help: in brackets, a year beside other words, or dressing. They rank a song and never leave it out. */
  soft: string[];
  /**
   * Words that join a title to an artist ("by"). They may be part of the title ("Stand by Me"),
   * so they help find a song, but they are not asked of every song, or "Karma Police by
   * Radiohead" would need a "by" in it.
   */
  joining: string[];
}

/** Sorts what was typed into the words that must match and the words that only help. */
export function parseSongSearch(query: string): SongSearch {
  const text = query.replace(APOSTROPHES, "'").toLowerCase();
  const bracketed = [...text.matchAll(BRACKETED)].flatMap((found) => found[0].match(WORD) ?? []);
  const plain = text.replace(BRACKETED, ' ').match(WORD) ?? [];
  const needed = plain.filter((word) => !CONNECTORS.has(word) && !DECORATORS.has(word));
  // A year helps ("hotel california eagles 1976") unless it is all there is: "1999" is a title.
  const named = needed.filter((word) => !YEAR.test(word));
  // "by" alone, or only a bracket, is all there is to go on: then it is what must match.
  const required = (
    named.length > 0 ? named : needed.length > 0 ? needed : plain.length > 0 ? plain : bracketed
  ).slice(0, MAX_WORDS);
  const words = [...plain, ...bracketed].slice(0, MAX_WORDS * 2);
  return {
    words,
    required,
    soft: words.filter((word) => !required.includes(word) && !CONNECTORS.has(word)),
    joining: words.filter((word) => !required.includes(word) && CONNECTORS.has(word)),
  };
}

// ── The question for MusicBrainz ────────────────────────────────────────────

/** Words typed without their apostrophe, as they are in the source. */
const CONTRACTIONS = new Map<string, string>(
  [
    ...[
      'do',
      'does',
      'did',
      'is',
      'are',
      'was',
      'were',
      'have',
      'has',
      'had',
      'should',
      'could',
      'would',
      'must',
    ].map((stem) => `${stem}nt:${stem}n't`),
    "cant:can't wont:won't aint:ain't im:i'm ive:i've ill:i'll id:i'd youre:you're youve:you've",
    "youll:you'll youd:you'd hes:he's shes:she's theyre:they're theyve:they've theyll:they'll",
    "weve:we've thats:that's whats:what's whos:who's theres:there's heres:here's lets:let's cmon:c'mon",
  ]
    .flatMap((entry) => entry.split(' '))
    .map((pair) => pair.split(':') as [string, string]),
);

/** How a word is written in a search: quoted when it has an apostrophe, with its apostrophe back if it lost it. */
function forms(word: string): string[] {
  if (word.includes("'")) return [`"${word}"`];
  const full = CONTRACTIONS.get(word);
  return full ? [word, `"${full}"`] : [word];
}

export function wordTerm(word: string): string {
  const options = forms(word);
  return options.length > 1 ? `(${options.join(' OR ')})` : options[0]!;
}

/** Where a song counts: on a record that is out (not a bootleg), and one that is an album, an EP or a single. */
const RELEASED = 'status:official AND primarytype:(album OR single OR ep)';

/** A word is in the song's title or in the artist's name. */
function clauseFor(word: string): string {
  return `(recording:${wordTerm(word)} OR artist:${wordTerm(word)})`;
}

/**
 * Every word is in the song's title or in the artist's name, so "karma police radiohead" finds
 * the song by the band. The words in `boost` are asked for too, but only to put the songs that
 * have them first among the hundred MusicBrainz sends back (a "+" marks what is required).
 */
export function songQuery(required: string[], boost: string[] = []): string {
  return [...required.map((word) => `+${clauseFor(word)}`), `+(${RELEASED})`]
    .concat(boost.map(clauseFor))
    .join(' ');
}

/** Letters a word may be off by and still be the word: a slip in four letters, two in five or more. */
function slips(word: string): number {
  if (/^\d+$/.test(word)) return 0;
  return word.length >= 5 ? 2 : word.length === 4 ? 1 : 0;
}

/** Past this many words, leaving one out is too many questions for one search. */
const MAX_LEFT_OUT_WORDS = 6;

/**
 * The same question for when the exact one found nothing, or nothing that was typed: words may
 * have a slip in them, the last one may be half typed, a word may be in the title of the record
 * the song is on ("karma police ok computer"), and with three words or more one may be missing or
 * wrong ("let it go from frozen"). It is only asked then, so it can afford to be wide.
 */
export function looseSongQuery(required: string[], boost: string[] = []): string {
  const clause = (word: string, last: boolean) => {
    const bare = word.replace(/'/g, '');
    const options = [
      ...forms(word),
      ...(slips(bare) > 0 ? [`${bare}~${slips(bare)}`] : []),
      ...(last && bare.length >= 2 ? [`${bare}*`] : []),
    ];
    const any = `(${options.join(' OR ')})`;
    return `(recording:${any} OR artist:${any} OR release:${any})`;
  };
  const group = (left?: number) =>
    `(${required
      .flatMap((word, index) =>
        index === left ? [] : [clause(word, index === required.length - 1)],
      )
      .join(' AND ')})`;
  const groups =
    required.length >= 3 && required.length <= MAX_LEFT_OUT_WORDS
      ? [group(), ...required.map((_word, index) => group(index))]
      : [group()];
  return [`+(${groups.join(' OR ')})`, `+(${RELEASED})`].concat(boost.map(clauseFor)).join(' ');
}

// ── Putting what came back in order ─────────────────────────────────────────

/** Format characters draw nothing, yet some credits have them inside a name (one Laufey has a hidden tag letter). */
const INVISIBLE = /\p{Cf}/gu;

/** A word as it is compared: no accents, no capitals, no apostrophe ("Don't" is "dont", as it is typed). */
function plainWords(text: string): string[] {
  return (
    fold(text.replace(INVISIBLE, '').replace(APOSTROPHES, "'"))
      .replace(/'/g, '')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/** A title and what is said about it: "Halo (Live)" and "Halo - Live" are Halo, said to be live. */
function titleParts(title: string): { main: string[]; marks: string[] } {
  const bracketed = [...title.matchAll(BRACKETED)].flatMap((found) => plainWords(found[0]));
  const [head, ...rest] = title.replace(BRACKETED, ' ').split(/ \p{Pd} /u);
  return { main: plainWords(head ?? ''), marks: [...bracketed, ...rest.flatMap(plainWords)] };
}

/** Said in a title, these make a song somebody else's take on it, unless they were asked for. */
const TAKES = new Set([
  'live',
  'remix',
  'mix',
  'demo',
  'instrumental',
  'acoustic',
  'karaoke',
  'cover',
  'tribute',
  'slowed',
  'reverb',
  'nightcore',
  'sped',
  'unplugged',
  'session',
  'sessions',
  'medley',
  'reprise',
  'rehearsal',
]);

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_value, index) => index);
  for (let row = 1; row <= a.length; row++) {
    const current = [row];
    for (let column = 1; column <= b.length; column++) {
      current[column] = Math.min(
        previous[column]! + 1,
        current[column - 1]! + 1,
        previous[column - 1]! + (a[row - 1] === b[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** How a typed word is found in some words: 0 as it is, 1 with a slip or half typed, null not at all. */
function fit(word: string, pool: readonly string[], last: boolean): 0 | 1 | null {
  if (pool.includes(word)) return 0;
  const slack = slips(word);
  const near = pool.some(
    (other) =>
      (slack > 0 && distance(word, other, slack) <= slack) ||
      (last && word.length >= 2 && other.startsWith(word)),
  );
  return near ? 1 : null;
}

/**
 * The title and what was typed are one inside the other, word for word and in order: the title
 * is a block of what was typed ("karma police" in "karma police radiohead"), or what was typed is
 * a block of the title ("what if we" in "what if we could"). A word with a slip, or the last one
 * half typed, still counts.
 */
function phraseFits(typed: readonly string[], title: readonly string[]): boolean {
  const same = (at: number, other: string) =>
    fit(typed[at]!, [other], at === typed.length - 1) !== null;
  for (let start = 0; start + title.length <= typed.length; start++) {
    if (title.length > 0 && title.every((word, index) => same(start + index, word))) return true;
  }
  for (let start = 0; start + typed.length <= title.length; start++) {
    if (typed.length > 0 && typed.every((_word, index) => same(index, title[start + index]!))) {
      return true;
    }
  }
  return false;
}

const MISSING = 3;

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const PRIMARY_RANK: Record<string, number> = { Album: 0, EP: 1, Single: 2 };

/** A record that is the artist's own sorts first, then a compilation, then live takes and the like. */
function secondaryRank(group: Pick<MbReleaseGroup, 'secondary-types'>): number {
  return Math.max(
    0,
    ...(group['secondary-types'] ?? []).map((type) =>
      type === 'Soundtrack' ? 0 : type === 'Compilation' ? 1 : 2,
    ),
  );
}

type SongGroup = Pick<
  MbReleaseGroup,
  'id' | 'title' | 'primary-type' | 'secondary-types' | 'first-release-date'
>;

/**
 * The record a song is on: its own album if it is on one, else its EP, else its single. A
 * compilation or a live record is only what is left, and goes last.
 */
function recordOf(
  recording: MbRecording,
): { group: SongGroup; tier: number; key: string } | undefined {
  const records = (recording.releases ?? []).flatMap((release) => {
    const group = release['release-group'];
    return group?.id && PRIMARY_RANK[group['primary-type'] ?? ''] !== undefined
      ? [
          {
            group,
            tier: secondaryRank(group),
            // Sorts as text: the kind of record, whether it is out, then the oldest.
            key: `${secondaryRank(group)}${PRIMARY_RANK[group['primary-type']!]}${release.status === 'Official' ? 0 : 1}${group['first-release-date'] || '9999'}`,
          },
        ]
      : [];
  });
  return records.sort((a, b) => compareText(a.key, b.key))[0];
}

/** What kind of record it is, for "From the live album ..." */
function recordLabel(group: SongGroup): string {
  const secondary = group['secondary-types'] ?? [];
  const live = secondary.includes('Live');
  switch (group['primary-type']) {
    case 'Single':
      return live ? 'live single' : 'single';
    case 'EP':
      return live ? 'live EP' : 'EP';
    default:
      if (live) return 'live album';
      if (secondary.includes('Soundtrack')) return 'soundtrack';
      if (secondary.includes('Compilation')) return 'compilation';
      if (secondary.includes('Remix')) return 'remix album';
      if (secondary.includes('Demo')) return 'demo';
      return 'album';
  }
}

/** The credit up to "feat.": who the song is by, as against who is on it. */
function primaryArtists(credits: MbArtistCredit[]): MbArtistCredit[] {
  const end = credits.findIndex((credit) =>
    /\b(feat|ft|featuring)\b\.?/i.test(credit.joinphrase ?? ''),
  );
  return end === -1 ? credits : credits.slice(0, end + 1);
}

interface Ranked {
  title: string;
  credits: MbArtistCredit[];
  /** Who the song is by and what it is called, as one: the same song on several records is one. */
  song: string;
  group: SongGroup;
  /** How good a record this is for the song (see `recordOf`), to pick the best across recordings. */
  record: string;
  year: number | null;
  cost: number;
  phrase: number;
  extra: number;
  take: number;
  primary: number;
  soft: number;
  tier: number;
  releases: number;
  date: string;
  order: number;
}

/**
 * Songs as the record each is on, best first, one per song and one per record.
 *
 * MusicBrainz has hundreds of recordings under a famous title (every live take and cover is
 * one) and no sign of which is the famous one, so they are put in order here, by what was
 * typed first: the title is what was typed or has it in it, then every word found, the title
 * with nothing else in it, then the artist, then the plain recording before a live or remixed
 * take, then a record of the artist's own
 * before a live one, then the recording that is on the most releases (the original is on far
 * more records than a cover is), then the oldest. A song on an album comes as the album; one
 * that was only ever a single comes as the single.
 *
 * `clean` says the best of them is the song that was typed, word for word (a slip in one word
 * is allowed): nothing else is worth a wider question. With `wide`, a word may also be in the title of a record the song is on.
 */
export function rankSongs(
  recordings: MbRecording[],
  search: SongSearch,
  limit: number,
  wide = false,
): { hits: ProviderHit[]; clean: boolean } {
  const typed = search.words.flatMap(plainWords);
  const required = search.required.flatMap(plainWords);
  const soft = search.soft.flatMap(plainWords);
  const joining = search.joining.flatMap(plainWords);
  // The word being typed when the search was made may be half of its word.
  const last = required[required.length - 1];
  // What was typed, and what it comes to without the words that only join a title to an artist.
  const sayings = [typed, typed.filter((word) => !joining.includes(word))];

  const ranked = recordings.flatMap<Ranked>((recording, order) => {
    const record = recordOf(recording);
    const title = shortText(recording.title?.replace(INVISIBLE, ''));
    if (!record || !title) return [];
    const credits = (recording['artist-credit'] ?? []).map((credit) => ({
      ...credit,
      name: credit.name.replace(INVISIBLE, ''),
    }));
    const { main, marks } = titleParts(title);
    const artist = credits.flatMap((credit) => plainWords(credit.name));
    // The year it came out is something that can be typed ("hotel california eagles 1976").
    const came = parseDate(recording['first-release-date'] || record.group['first-release-date']);
    const everything = [...main, ...marks, ...artist, ...(came.year ? [String(came.year)] : [])];

    // The records the song is on, whose titles a wide question lets a word be in.
    const onRecords = wide
      ? [
          ...new Set(
            (recording.releases ?? []).flatMap((release) =>
              plainWords(release['release-group']?.title ?? ''),
            ),
          ),
        ]
      : [];

    let cost = 0;
    for (const [index, word] of required.entries()) {
      // Only a title can be half typed: "pol" is not the "French Police" it is the start of.
      const found =
        fit(word, everything, false) ??
        (fit(word, onRecords, false) === null ? null : 1) ??
        fit(word, [...main, ...marks], index === required.length - 1);
      cost += found === null ? MISSING : found;
    }
    // The title is what was typed or has it in it, in that order: not "Hallelujah Leonard Cohen"
    // for "Leonard Cohen: Hallelujah", and not "If What" by "What We Do Be" for "what if we".
    const phrase = sayings.some((said) => phraseFits(said, main)) ? 0 : 1;
    // Words of the title that nobody typed ("What If We Could" for "what if we").
    const extra = main.filter(
      (word) => !typed.some((told) => fit(told, [word], told === last) !== null),
    ).length;
    const take =
      marks.some((mark) => TAKES.has(mark)) && !typed.some((word) => TAKES.has(word)) ? 1 : 0;
    // What was typed besides the title is meant for the artist; it should be who the song is by.
    const byWhom = plainWords(
      primaryArtists(credits)
        .map((credit) => credit.name)
        .join(' '),
    );
    const primary = required.some(
      (word) => fit(word, main, false) === null && fit(word, byWhom, false) === null,
    )
      ? 1
      : 0;
    return [
      {
        title,
        credits,
        song: `${plainWords(title).join(' ')}|${plainWords(credits[0]?.name ?? '').join(' ')}`,
        group: record.group,
        record: record.key,
        year: came.year,
        cost,
        phrase,
        extra,
        take,
        primary,
        soft: soft.filter((word) => fit(word, everything, false) === null).length,
        tier: record.tier,
        releases: recording.releases?.length ?? 0,
        date: recording['first-release-date'] || '9999',
        order,
      },
    ];
  });

  ranked.sort(
    (a, b) =>
      a.phrase - b.phrase ||
      a.cost - b.cost ||
      a.extra - b.extra ||
      a.take - b.take ||
      a.primary - b.primary ||
      a.soft - b.soft ||
      a.tier - b.tier ||
      b.releases - a.releases ||
      compareText(a.date, b.date) ||
      a.order - b.order,
  );

  // A song's recordings are on different records ("Ain't No Sunshine" the album track, and the
  // one on a film's soundtrack): it comes as the best of them all, in the place its best
  // recording earned.
  const bestRecord = new Map<string, Ranked>();
  for (const entry of ranked) {
    const held = bestRecord.get(entry.song);
    if (!held || compareText(entry.record, held.record) < 0) bestRecord.set(entry.song, entry);
  }

  const top = ranked[0];
  const clean = !!top && top.cost <= 1 && top.phrase === 0 && top.extra === 0;

  const heard = new Set<string>();
  const records = new Set<string>();
  const hits: ProviderHit[] = [];
  for (const { title, credits, song, year } of ranked) {
    if (hits.length >= limit) break;
    const { group } = bestRecord.get(song)!;
    // The same song by the same artist on an album, a single and a live record is one song.
    if (heard.has(song) || records.has(group.id)) continue;
    heard.add(song);
    records.add(group.id);

    const label = recordLabel(group);
    const alone =
      label === 'single' && plainWords(group.title).join(' ') === titleParts(title).main.join(' ');
    hits.push({
      kind: 'album',
      externalId: group.id,
      title,
      year,
      posterUrl: `https://coverartarchive.org/release-group/${group.id}/front-250`,
      byline: shortText(
        credits
          .map((credit) => `${credit.name}${credit.joinphrase ?? ''}`)
          .join('')
          .trim(),
        300,
      ),
      overview: alone ? 'Single' : shortText(`From the ${label} “${group.title}”`, 200),
    });
  }
  return { hits, clean };
}
