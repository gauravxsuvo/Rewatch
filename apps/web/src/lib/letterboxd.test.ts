import { describe, expect, it } from 'vitest';
import {
  buildItems,
  classify,
  parseCsv,
  ratingOf,
  readCsvFile,
  reviewText,
  type BuildOptions,
  type LetterboxdFile,
} from './letterboxd';

const ALL: BuildOptions = { reviews: true, watchlist: true, likes: true };

const file = (name: string, text: string): LetterboxdFile => {
  const read = readCsvFile(name, text);
  if (!read) throw new Error(`${name} was not read as a film list`);
  return read;
};

const DIARY = `Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date
2021-03-02,Parasite,2019,https://boxd.it/aaa,4.5,,,2021-03-01
2022-01-10,Parasite,2019,https://boxd.it/aaa,5,Yes,"night, rewatch",2022-01-09
2022-02-01,"Lock, Stock and Two Smoking Barrels",1998,https://boxd.it/bbb,,,,2022-02-01
`;
const RATINGS = `Date,Name,Year,Letterboxd URI,Rating
2021-03-02,Parasite,2019,https://boxd.it/aaa,4.5
2020-05-05,Heat,1995,https://boxd.it/ccc,0.5
`;
const WATCHED = `Date,Name,Year,Letterboxd URI
2020-05-05,Heat,1995,https://boxd.it/ccc
2020-06-06,Alien,1979,https://boxd.it/ddd
`;
const WATCHLIST = `Date,Name,Year,Letterboxd URI
2023-03-03,Later Film,2020,https://boxd.it/eee
2022-02-02,Earlier Film,2019,https://boxd.it/fff
`;
const LIKES = `Date,Name,Year,Letterboxd URI
2020-06-06,Alien,1979,https://boxd.it/ddd
`;
const REVIEWS = `Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date
2022-01-10,Parasite,2019,https://boxd.it/aaa,5,Yes,"Brilliant.<br />Truly &amp; deeply, brilliant.

Second paragraph, with a comma.",,2022-01-09
`;

describe('parseCsv', () => {
  it('reads plain rows', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('reads quoted cells with commas, doubled quotes and line breaks inside', () => {
    expect(parseCsv('name,text\n"Lock, Stock","He said ""hi""\nthen left"\n')).toEqual([
      ['name', 'text'],
      ['Lock, Stock', 'He said "hi"\nthen left'],
    ]);
  });

  it('copes with Windows line endings, a byte order mark and no final newline', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('keeps empty cells and skips blank lines', () => {
    expect(parseCsv('a,b,c\n\n1,,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });
});

describe('classify', () => {
  it('tells the files apart by their columns', () => {
    expect(classify('x.csv', ['Date', 'Name', 'Year', 'Letterboxd URI', 'Rating'])).toBe('ratings');
    expect(
      classify('x.csv', [
        'Date',
        'Name',
        'Year',
        'Letterboxd URI',
        'Rating',
        'Rewatch',
        'Tags',
        'Watched Date',
      ]),
    ).toBe('diary');
    expect(
      classify('x.csv', [
        'Date',
        'Name',
        'Year',
        'Letterboxd URI',
        'Rating',
        'Rewatch',
        'Review',
        'Tags',
        'Watched Date',
      ]),
    ).toBe('reviews');
  });

  it('tells the four-column files apart by their names, and admits it when it cannot', () => {
    const plain = ['Date', 'Name', 'Year', 'Letterboxd URI'];
    expect(classify('watchlist.csv', plain)).toBe('watchlist');
    expect(classify('likes/films.csv', plain)).toBe('likes');
    expect(classify('watched.csv', plain)).toBe('watched');
    expect(classify('my films.csv', plain)).toBeNull();
  });

  it('ignores files that are not lists of films', () => {
    expect(classify('profile.csv', ['Date Joined', 'Username', 'Given Name'])).toBeUndefined();
    expect(readCsvFile('comments.csv', 'Date,Comment\n2020-01-01,hi\n')).toBeNull();
    // A list export starts with a title line, not a header.
    expect(readCsvFile('lists/best.csv', 'Letterboxd list export v7\nDate,Name\n')).toBeNull();
  });
});

describe('ratingOf', () => {
  it('turns stars into the stored scale', () => {
    expect(ratingOf('0.5')).toBe(10);
    expect(ratingOf('3.5')).toBe(70);
    expect(ratingOf('5')).toBe(100);
  });

  it('refuses what is not a rating', () => {
    expect(ratingOf('')).toBeUndefined();
    expect(ratingOf(undefined)).toBeUndefined();
    expect(ratingOf('6')).toBeUndefined();
    expect(ratingOf('2.25')).toBeUndefined();
    expect(ratingOf('nope')).toBeUndefined();
  });
});

describe('reviewText', () => {
  it('keeps line breaks and drops tags and entities', () => {
    expect(reviewText('Great.<br />Really &amp; truly.<br><b>Wow</b> &lt;3')).toBe(
      'Great.\nReally & truly.\nWow <3',
    );
  });

  it('removes control characters', () => {
    expect(reviewText('a\u0000b\u0007c')).toBe('abc');
  });
});

describe('buildItems', () => {
  const files = () => [
    file('diary.csv', DIARY),
    file('ratings.csv', RATINGS),
    file('watched.csv', WATCHED),
    file('watchlist.csv', WATCHLIST),
    file('likes/films.csv', LIKES),
    file('reviews.csv', REVIEWS),
  ];

  it('brings everything about a film together', () => {
    const { items } = buildItems(files(), ALL);
    const parasite = items.find((item) => item.name === 'Parasite');
    expect(parasite).toEqual({
      name: 'Parasite',
      year: 2019,
      rating: 90,
      entries: [
        { date: '2021-03-01', rating: 90 },
        { date: '2022-01-09', rating: 100, rewatch: true },
      ],
      review: 'Brilliant.\nTruly & deeply, brilliant.\n\nSecond paragraph, with a comma.',
    });
  });

  it('uses the watched date, not the day it was logged', () => {
    const { items } = buildItems([file('diary.csv', DIARY)], ALL);
    expect(items.find((item) => item.name.startsWith('Lock'))?.entries).toEqual([
      { date: '2022-02-01' },
    ]);
  });

  it('keeps the ratings page’s rating over the viewings’, and falls back to the latest viewing', () => {
    const { items } = buildItems(files(), ALL);
    expect(items.find((item) => item.name === 'Heat')).toMatchObject({ rating: 10, watched: true });
    const fromDiary = buildItems([file('diary.csv', DIARY)], ALL).items;
    expect(fromDiary.find((item) => item.name === 'Parasite')?.rating).toBe(100);
  });

  it('marks watched and liked films', () => {
    const { items } = buildItems(files(), ALL);
    expect(items.find((item) => item.name === 'Alien')).toEqual({
      name: 'Alien',
      year: 1979,
      watched: true,
      liked: true,
    });
  });

  it('puts the watchlist last, oldest first, as films only on the watchlist', () => {
    const { items } = buildItems(files(), ALL);
    expect(items.slice(-2)).toEqual([
      { name: 'Earlier Film', year: 2019, watchlist: true },
      { name: 'Later Film', year: 2020, watchlist: true },
    ]);
  });

  it('leaves out what the person turned off', () => {
    const { items, counts } = buildItems(files(), {
      reviews: false,
      watchlist: false,
      likes: false,
    });
    expect(items.find((item) => item.name === 'Parasite')?.review).toBeUndefined();
    expect(items.some((item) => item.watchlist)).toBe(false);
    expect(items.some((item) => item.liked)).toBe(false);
    expect(counts).toMatchObject({ reviews: 0, watchlist: 0, likes: 0 });
  });

  it('counts what each file held', () => {
    expect(buildItems(files(), ALL).counts).toEqual({
      ratings: 2,
      diary: 3,
      reviews: 1,
      watched: 2,
      watchlist: 2,
      likes: 1,
    });
  });

  it('merges a film that appears in several files once, even without an address', () => {
    const a = file(
      'ratings.csv',
      'Date,Name,Year,Letterboxd URI,Rating\n2020-01-01,Heat,1995,,4\n',
    );
    const b = file('watched.csv', 'Date,Name,Year,Letterboxd URI\n2020-01-01,Heat,1995,\n');
    const { items } = buildItems([a, b], ALL);
    expect(items).toEqual([{ name: 'Heat', year: 1995, rating: 80, watched: true }]);
  });

  it('skips rows with no title and reads an unknown year as none', () => {
    const rows = file(
      'watched.csv',
      'Date,Name,Year,Letterboxd URI\n2020-01-01,,1995,x\n2020-01-01,Odd,,y\n',
    );
    const { items, skipped } = buildItems([rows], ALL);
    expect(skipped).toBe(1);
    expect(items).toEqual([{ name: 'Odd', year: null, watched: true }]);
  });

  it('ignores a file it could not place', () => {
    const unknown = file('my films.csv', 'Date,Name,Year,Letterboxd URI\n2020-01-01,Heat,1995,x\n');
    expect(unknown.kind).toBeNull();
    expect(buildItems([unknown], ALL).items).toEqual([]);
  });
});
