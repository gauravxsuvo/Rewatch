import { describe, expect, it } from 'vitest';
import type { MbArtistCredit, MbRecording, MbReleaseGroup } from './musicbrainz';
import {
  looseSongQuery,
  parseSongSearch,
  queryWords,
  rankSongs,
  songQuery,
  wordTerm,
} from './song-search';

const credit = (name: string, id = name.toLowerCase(), joinphrase = ''): MbArtistCredit => ({
  name,
  joinphrase,
  artist: { id, name },
});

type Group = Pick<
  MbReleaseGroup,
  'id' | 'title' | 'primary-type' | 'secondary-types' | 'first-release-date'
>;

const group = (
  id: string,
  title: string,
  type = 'Album',
  secondary: string[] = [],
  date = '2000-01-01',
): Group => ({
  id,
  title,
  'primary-type': type,
  'secondary-types': secondary,
  'first-release-date': date,
});

/** A recording as MusicBrainz lists it: on `on` many releases (one each, so the count is real). */
function recording(
  title: string,
  by: MbArtistCredit[],
  on: Group[],
  first?: string,
  id = `${title}|${by.map((c) => c.name).join()}`,
): MbRecording {
  return {
    id,
    title,
    'first-release-date': first,
    'artist-credit': by,
    releases: on.map((record, index) => ({
      id: `${record.id}-r${index}`,
      status: 'Official',
      'release-group': record,
    })),
  };
}

const ask = (query: string, found: MbRecording[], limit = 10) =>
  rankSongs(found, parseSongSearch(query), limit).hits;
const askWide = (query: string, found: MbRecording[]) =>
  rankSongs(found, parseSongSearch(query), 10, true).hits;
const isClean = (query: string, found: MbRecording[]) =>
  rankSongs(found, parseSongSearch(query), 10).clean;

describe('what was typed', () => {
  it('splits a title and an artist however they are joined', () => {
    for (const query of [
      'Let You Break My Heart Again Laufey',
      'let you break my heart again by laufey',
      'Laufey - Let You Break My Heart Again',
      'Laufey: Let You Break My Heart Again',
    ]) {
      expect([...parseSongSearch(query).required].sort()).toEqual(
        ['again', 'break', 'heart', 'laufey', 'let', 'my', 'you'].sort(),
      );
    }
    // "by" is kept to help find the song, but a song does not have to say it.
    expect(parseSongSearch('karma police by radiohead')).toMatchObject({
      required: ['karma', 'police', 'radiohead'],
      joining: ['by'],
    });
    expect(parseSongSearch('stand by me')).toMatchObject({
      required: ['stand', 'me'],
      joining: ['by'],
    });
  });

  it('keeps an apostrophe inside a word, whatever mark was typed, and drops the rest', () => {
    expect(queryWords('Ain’t No Sunshine!')).toEqual(["ain't", 'no', 'sunshine']);
    expect(queryWords('Don`t Stop Believin’')).toEqual(["don't", 'stop', 'believin']);
    expect(queryWords("Sweet Child O' Mine")).toEqual(['sweet', 'child', 'o', 'mine']);
    expect(queryWords('Beyoncé – Halo')).toEqual(['beyoncé', 'halo']);
    expect(queryWords('米津玄師 Lemon')).toEqual(['米津玄師', 'lemon']);
    expect(queryWords('Karma AND Police OR NOT')).toEqual(['karma', 'and', 'police', 'or', 'not']);
  });

  it('treats brackets and pasted dressing as help, never as a requirement', () => {
    expect(parseSongSearch("Love Story (Taylor's Version)")).toMatchObject({
      required: ['love', 'story'],
      soft: ["taylor's", 'version'],
    });
    expect(parseSongSearch('Shape of You Ed Sheeran (Official Video) lyrics')).toMatchObject({
      required: ['shape', 'of', 'you', 'ed', 'sheeran'],
      soft: ['lyrics', 'official', 'video'],
    });
    // An unclosed bracket still counts as one.
    expect(parseSongSearch('creep (live').soft).toEqual(['live']);
  });

  it('treats a year as a hint unless it is all there is', () => {
    expect(parseSongSearch('hotel california eagles 1976')).toMatchObject({
      required: ['hotel', 'california', 'eagles'],
      soft: ['1976'],
    });
    // "1999" is a title, and with an artist it is still asked for, so it is found.
    expect(parseSongSearch('1999').required).toEqual(['1999']);
    expect(parseSongSearch('1999 prince')).toMatchObject({
      required: ['prince'],
      soft: ['1999'],
    });
    // A number that is not a year is a word.
    expect(parseSongSearch('7 rings').required).toEqual(['7', 'rings']);
    expect(parseSongSearch('22 taylor swift').required).toEqual(['22', 'taylor', 'swift']);
  });

  it('falls back to what there is when only a joining word or a bracket was typed', () => {
    expect(parseSongSearch('by').required).toEqual(['by']);
    expect(parseSongSearch('(Intro)').required).toEqual(['intro']);
    expect(parseSongSearch('!!!').required).toEqual([]);
    expect(parseSongSearch('   ').required).toEqual([]);
  });

  it('asks about at most eight words', () => {
    const search = parseSongSearch('one two three four five six seven eight nine ten');
    expect(search.required).toHaveLength(8);
  });
});

describe('the question for the music database', () => {
  it('asks for every word in the title or the artist, on a record that is out', () => {
    expect(songQuery(['karma', 'police', 'radiohead'])).toBe(
      '+(recording:karma OR artist:karma) +(recording:police OR artist:police) +(recording:radiohead OR artist:radiohead) +(status:official AND primarytype:(album OR single OR ep))',
    );
  });

  it('counts a single and an EP as a record, not only an album', () => {
    expect(songQuery(['what'])).toContain('primarytype:(album OR single OR ep)');
  });

  it('asks for boost words without requiring them', () => {
    const query = songQuery(['love', 'story'], ["taylor's", 'by']);
    expect(query).toMatch(/\+\(recording:love OR artist:love\)/);
    expect(query).toMatch(
      / \(recording:"taylor's" OR artist:"taylor's"\) \(recording:by OR artist:by\)$/,
    );
  });

  it('quotes a word with an apostrophe and gives a word that lost one both ways', () => {
    expect(wordTerm("don't")).toBe('"don\'t"');
    expect(wordTerm('dont')).toBe('(dont OR "don\'t")');
    expect(wordTerm('aint')).toBe('(aint OR "ain\'t")');
    expect(wordTerm('im')).toBe('(im OR "i\'m")');
    expect(wordTerm('police')).toBe('police');
    expect(songQuery(["ain't", 'no'])).toContain('recording:"ain\'t"');
  });

  it('is only wide when the exact question found nothing: slips, a half-typed word, one word out', () => {
    const loose = looseSongQuery(['karma', 'polise', 'pol']);
    // Three words: the whole of them, and each one left out.
    expect(loose.match(/\) OR \(/g)).toHaveLength(3);
    expect(loose).toContain('karma~2');
    expect(loose).toContain('polise~2');
    // Only the last word may be half typed.
    expect(loose).toContain('pol*');
    expect(loose).not.toContain('karma*');
    // Short words have no slack, and numbers never do.
    expect(looseSongQuery(['my', 'heart'])).not.toContain('my~');
    expect(looseSongQuery(['my', 'heart'])).not.toContain('my*');
    expect(looseSongQuery(['1999', 'prince'])).not.toContain('1999~');
    // Two words are never asked with one left out: that is every song with either.
    expect(looseSongQuery(['xyz', 'hallo']).match(/\) OR \(/g)?.length ?? 0).toBe(0);
    // Past six words, leaving one out is too many questions for one search.
    expect(
      looseSongQuery(['a', 'b', 'c', 'd', 'e', 'f', 'g']).match(/\) OR \(/g)?.length ?? 0,
    ).toBe(0);
    expect(looseSongQuery(['karma'], ['by'])).toMatch(/\(recording:by OR artist:by\)$/);
  });

  it('lets a word be in the title of the record only when it is wide', () => {
    expect(looseSongQuery(['karma', 'police', 'ok', 'computer'])).toContain('release:');
    expect(songQuery(['karma', 'police', 'ok', 'computer'])).not.toContain('release:');
  });
});

describe('songs put in order', () => {
  const radiohead = [credit('Radiohead')];
  const ok = group('g-ok', 'OK Computer', 'Album', [], '1997-05-21');

  it('a song only ever released as a single comes as the single', () => {
    const hits = ask('what if we? by emi choi', [
      recording(
        'what if we?',
        [credit('Emi Choi')],
        [group('g-wiw', 'what if we?', 'Single')],
        '2024-09-06',
      ),
    ]);
    expect(hits).toEqual([
      {
        kind: 'album',
        externalId: 'g-wiw',
        title: 'what if we?',
        year: 2024,
        byline: 'Emi Choi',
        posterUrl: 'https://coverartarchive.org/release-group/g-wiw/front-250',
        overview: 'Single',
      },
    ]);
  });

  it('says what kind of record a song is on', () => {
    const song = (record: Group) =>
      ask('song', [recording('Song', radiohead, [record])])[0]!.overview;
    expect(song(group('g', 'A Record', 'Album'))).toBe('From the album “A Record”');
    expect(song(group('g', 'A Record', 'EP'))).toBe('From the EP “A Record”');
    expect(song(group('g', 'Other Name', 'Single'))).toBe('From the single “Other Name”');
    expect(song(group('g', 'A Record', 'Album', ['Live']))).toBe('From the live album “A Record”');
    expect(song(group('g', 'A Record', 'Album', ['Compilation']))).toBe(
      'From the compilation “A Record”',
    );
    expect(song(group('g', 'A Record', 'Album', ['Soundtrack']))).toBe(
      'From the soundtrack “A Record”',
    );
  });

  it('a song on an album comes as the album, not the single or the compilation', () => {
    const [hit, ...rest] = ask('karma police', [
      recording(
        'Karma Police',
        radiohead,
        [
          group('g-best', 'Best Of', 'Album', ['Compilation']),
          group('g-single', 'Karma Police', 'Single'),
          ok,
        ],
        '1997-08-25',
      ),
    ]);
    expect(rest).toEqual([]);
    expect(hit).toMatchObject({
      externalId: 'g-ok',
      title: 'Karma Police',
      year: 1997,
      overview: 'From the album “OK Computer”',
    });
  });

  it('leaves out a song that is on no album, EP or single', () => {
    expect(
      ask('karma police', [
        recording('Karma Police', radiohead, [group('g-b', 'A Broadcast', 'Broadcast')]),
        recording('Karma Police', radiohead, []),
        { id: 'x', title: 'Karma Police', releases: [{ id: 'r' }] },
      ]),
    ).toEqual([]);
  });

  it('the original comes before covers, and a record of its own before a live one', () => {
    const cover = recording('Creep', [credit('Some Band')], [group('g-tribute', 'A Tribute')]);
    const original = recording(
      'Creep',
      radiohead,
      [
        group('g-pablo', 'Pablo Honey', 'Album', [], '1993-02-22'),
        group('g-best', 'Best Of', 'Album', ['Compilation']),
        group('g-hits', 'Hits Vol. 3', 'Album', ['Compilation']),
      ],
      '1992-09-21',
    );
    const live = recording(
      'Creep',
      [credit('Live Band')],
      [group('g-l1', 'One', 'Album', ['Live']), group('g-l2', 'Two', 'Album', ['Live'])],
    );
    // MusicBrainz sent the cover first; the original has three releases to the cover's one.
    const hits = ask('creep', [cover, live, original]);
    expect(hits.map((hit) => [hit.byline, hit.externalId])).toEqual([
      ['Radiohead', 'g-pablo'],
      ['Some Band', 'g-tribute'],
      ['Live Band', 'g-l1'],
    ]);
    // The song's year is when the recording first came out, not when the album was reissued.
    expect(hits[0]!.year).toBe(1992);
  });

  it('the title as typed comes before longer titles and before titles made of the artist', () => {
    const hits = ask('what if we', [
      recording('What If We Could', [credit('Blue October')], [group('a', 'Foiled')]),
      recording('If What', [credit('What We Do Be')], [group('b', 'Spin')]),
      recording('what if we?', [credit('Emi Choi')], [group('c', 'what if we?', 'Single')]),
    ]);
    expect(hits.map((hit) => hit.title)).toEqual(['what if we?', 'What If We Could', 'If What']);
  });

  it('a title that has the artist in it does not beat the artist', () => {
    const cohen = [credit('Leonard Cohen')];
    const hits = ask('hallelujah leonard cohen', [
      recording(
        'Leonard Cohen: Hallelujah',
        [credit('Calmus Ensemble')],
        [group('a', 'Liebesleid')],
      ),
      recording(
        'Hallelujah (Leonard Cohen)',
        [credit('SafetySuit')],
        [group('b', 'Hallelujah', 'EP')],
      ),
      recording('Hallelujah', cohen, [group('c', 'Various Positions')]),
    ]);
    expect(hits.map((hit) => hit.byline)).toEqual([
      'Leonard Cohen',
      'SafetySuit',
      'Calmus Ensemble',
    ]);
  });

  it('a live, remixed or sped up take comes after the song itself, unless it was asked for', () => {
    const studio = recording('Halo', [credit('Beyoncé')], [group('g-s', 'I Am… Sasha Fierce')]);
    const take = recording('Halo (Live)', [credit('Beyoncé')], [group('g-l', 'I Am… Yours')]);
    const remix = recording('Halo - Remix', [credit('Beyoncé')], [group('g-r', 'Remixes')]);
    const order = ask('halo beyonce', [remix, take, studio]).map((hit) => hit.externalId);
    expect(order[0]).toBe('g-s');
    expect(order.slice(1).sort()).toEqual(['g-l', 'g-r']);
    // Asked for, it is the song: the plain one is missing a word, so it goes second.
    expect(ask('halo beyonce live', [studio, take]).map((hit) => hit.externalId)).toEqual([
      'g-l',
      'g-s',
    ]);
  });

  it('a song is one hit however many records it is on, and comes as the best of them', () => {
    const withers = [credit('Bill Withers', 'bw')];
    const hits = ask("ain't no sunshine", [
      // The recording on the most releases is on a film soundtrack...
      recording(
        'Ain’t No Sunshine',
        withers,
        [
          group('g-film', 'Notting Hill', 'Album', ['Soundtrack'], '1999-05-01'),
          group('g-hits', 'Greatest Hits', 'Album', ['Compilation']),
          group('g-live', 'Live', 'Album', ['Live']),
        ],
        '1971-05-01',
      ),
      // ...and the album track is another recording of it.
      recording(
        'Ain’t No Sunshine',
        withers,
        [group('g-album', 'Just As I Am', 'Album', [], '1971-04-01')],
        '1971-04-01',
      ),
    ]);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ externalId: 'g-album', byline: 'Bill Withers', year: 1971 });
  });

  it('one record holds one song of the search', () => {
    const hits = ask('song', [
      recording('Song', radiohead, [ok], undefined, 'a'),
      recording('Song (Reprise)', radiohead, [ok], undefined, 'b'),
    ]);
    expect(hits.map((hit) => hit.title)).toEqual(['Song']);
  });

  it('counts the same artist twice only once, even when a credit hides a character', () => {
    const hidden = `La${String.fromCodePoint(0xe0031)}ufey`;
    const hits = ask('let you break my heart again', [
      recording(
        'Let You Break My Heart Again',
        [credit('Laufey', 'a', ' & '), credit('Philharmonia Orchestra', 'p')],
        [group('g-1', 'Let You Break My Heart Again', 'Single')],
        '2021-08-13',
      ),
      recording(
        'Let You Break My Heart Again',
        [credit(hidden, 'different-id')],
        [group('g-2', 'Let You Break My Heart Again', 'Single')],
        '2021-08-13',
      ),
    ]);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.byline).toBe('Laufey & Philharmonia Orchestra');
    expect(hits[0]!.byline).not.toContain(String.fromCodePoint(0xe0031));
  });

  it('a word with a slip or half typed still finds the song, after the exact ones', () => {
    const police = recording('Karma Police', radiohead, [ok]);
    const chameleon = recording(
      'Karma Chameleon',
      [credit('Culture Club')],
      [group('g-cc', 'Colour')],
    );
    expect(ask('karma polise', [chameleon, police]).map((hit) => hit.title)).toEqual([
      'Karma Police',
      'Karma Chameleon',
    ]);
    expect(ask('karma pol', [chameleon, police]).map((hit) => hit.title)[0]).toBe('Karma Police');
    // Half a word is the start of a title, not the start of an artist's name.
    const frenchPolice = recording(
      'Karma',
      [credit('French Police')],
      [group('g-fp', 'French Police')],
    );
    expect(ask('karma pol', [frenchPolice, police]).map((hit) => hit.title)).toEqual([
      'Karma Police',
      'Karma',
    ]);
    // A word typed without its apostrophe is the same word.
    const dont = recording('Don’t Stop Believin’', [credit('Journey')], [group('g-e', 'Escape')]);
    expect(ask('dont stop believin journey', [dont])[0]).toMatchObject({ byline: 'Journey' });
  });

  it('words in brackets only choose between versions of the same song', () => {
    const swift = [credit('Taylor Swift')];
    const hits = ask("love story (taylor's version)", [
      recording('Love Story', swift, [group('g-1', 'Fearless'), group('g-1b', 'Hits')]),
      recording('Love Story (Taylor’s Version)', swift, [
        group('g-2', 'Fearless (Taylor’s Version)'),
      ]),
    ]);
    expect(hits.map((hit) => hit.externalId)).toEqual(['g-2', 'g-1']);
  });

  it('finds a song by its title and the record it is on, when the question is wide', () => {
    const police = recording('Karma Police', radiohead, [ok]);
    const cover = recording(
      'Karma Police',
      [credit('Some Band')],
      [group('g-tribute', 'A Tribute')],
    );
    // The record's title is not in the song or the artist, so it only counts when wide.
    expect(askWide('karma police ok computer', [cover, police]).map((hit) => hit.byline)).toEqual([
      'Radiohead',
      'Some Band',
    ]);
    expect(isClean('karma police ok computer', [police])).toBe(false);
  });

  it('says when the best answer is the song as typed, and when it is not', () => {
    const police = recording('Karma Police', radiohead, [ok]);
    expect(isClean('karma police', [police])).toBe(true);
    // With the artist, and with a word that only joins them.
    expect(isClean('karma police radiohead', [police])).toBe(true);
    expect(isClean('karma police by radiohead', [police])).toBe(true);
    expect(isClean('radiohead - karma police', [police])).toBe(true);
    // Nothing found, a title with more in it, an artist's other songs, a typo.
    expect(isClean('karma police', [])).toBe(false);
    expect(
      isClean('bohemian rapsody queen', [
        recording(
          'Queen Tribute / Bohemian Rapsody / We Will Rock You',
          [credit('Joy Singers')],
          [ok],
        ),
      ]),
    ).toBe(false);
    expect(isClean('radiohead', [police])).toBe(false);
    // One word with a slip is still the song; two are not sure enough.
    expect(isClean('karma polise', [police])).toBe(true);
    expect(isClean('karma polise radiohad', [police])).toBe(false);
  });

  it('a year is a hint: the song that came out then comes before one with more releases', () => {
    const original = recording(
      'Hotel California',
      [credit('Eagles')],
      [group('g-hc', 'Hotel California', 'Album', [], '1976-12-08')],
      '1976-12-08',
    );
    // Two songs of one title by different artists, so the year is all that tells them apart.
    const rival = recording(
      'Hotel California',
      [credit('Some Band')],
      [
        group('g-1', 'One', 'Album', [], '1993-01-01'),
        group('g-2', 'Two', 'Album', [], '1994-01-01'),
        group('g-3', 'Three', 'Album', [], '1995-01-01'),
      ],
      '1993-01-01',
    );
    expect(ask('hotel california', [original, rival]).map((hit) => hit.byline)).toEqual([
      'Some Band',
      'Eagles',
    ]);
    expect(ask('hotel california 1976', [rival, original]).map((hit) => hit.byline)).toEqual([
      'Eagles',
      'Some Band',
    ]);
  });

  it('finds a song by its title and the record it is on, when the question is wide', () => {
    const police = recording('Karma Police', radiohead, [ok]);
    const cover = recording(
      'Karma Police',
      [credit('Some Band')],
      [group('g-tribute', 'A Tribute')],
    );
    // The record's title is not in the song or the artist, so it only counts when wide.
    expect(askWide('karma police ok computer', [cover, police]).map((hit) => hit.byline)).toEqual([
      'Radiohead',
      'Some Band',
    ]);
    expect(isClean('karma police ok computer', [police])).toBe(false);
  });

  it('says when the best answer is the song as typed, and when it is not', () => {
    const police = recording('Karma Police', radiohead, [ok]);
    expect(isClean('karma police', [police])).toBe(true);
    // With the artist, and with a word that only joins them.
    expect(isClean('karma police radiohead', [police])).toBe(true);
    expect(isClean('karma police by radiohead', [police])).toBe(true);
    expect(isClean('radiohead - karma police', [police])).toBe(true);
    // Nothing found, a title with more in it, an artist's other songs, a typo.
    expect(isClean('karma police', [])).toBe(false);
    expect(
      isClean('bohemian rapsody queen', [
        recording(
          'Queen Tribute / Bohemian Rapsody / We Will Rock You',
          [credit('Joy Singers')],
          [ok],
        ),
      ]),
    ).toBe(false);
    expect(isClean('radiohead', [police])).toBe(false);
    // One word with a slip is still the song; two are not sure enough.
    expect(isClean('karma polise', [police])).toBe(true);
    expect(isClean('karma polise radiohad', [police])).toBe(false);
  });

  it('a year is a hint: the song that came out then comes first', () => {
    const eagles = [credit('Eagles')];
    const original = recording(
      'Hotel California',
      eagles,
      [group('g-hc', 'Hotel California', 'Album', [], '1976-12-08')],
      '1976-12-08',
    );
    const later = recording(
      'Hotel California',
      [credit('Eagles', 'other-id')],
      [
        group('g-hfo', 'Hell Freezes Over', 'Album', ['Live'], '1994-11-08'),
        group('g-hits', 'Greatest Hits 1971-1975', 'Album', ['Compilation'], '1976-02-17'),
        group('g-hits2', 'The Very Best Of', 'Album', ['Compilation'], '2003-06-24'),
      ],
      '1993-01-01',
    );
    expect(ask('hotel california eagles 1976', [later, original]).map((hit) => hit.year)).toEqual([
      1976,
    ]);
    // The same song twice is one hit; with two different songs the year decides.
    const other = recording(
      'Hotel California (Reprise)',
      [credit('Some Band')],
      [group('g-sb', 'Covers')],
      '1976-01-01',
    );
    expect(
      ask('hotel california 1976', [later, other, original]).map((hit) => hit.externalId)[0],
    ).toBe('g-hc');
  });

  it('keeps to the limit', () => {
    const found = ['a', 'b', 'c'].map((name) =>
      recording('Song', [credit(name)], [group(`g-${name}`, name)]),
    );
    expect(ask('song', found, 2)).toHaveLength(2);
    expect(ask('song', found, 0)).toEqual([]);
  });
});
