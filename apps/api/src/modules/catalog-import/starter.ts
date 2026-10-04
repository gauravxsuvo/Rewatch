import type { CatalogProvider, ImportableKind } from '@rewatch/contracts';
import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { media } from '../../db/schema';
import { catalogImportRepository } from './repository';
import { providerNamespace } from './service';

/**
 * A starter set of well-known works, so a new installation does not open on an empty
 * Explore page. Anything else arrives when someone searches for it (import on miss).
 * Loaded by `npm run db:import-popular`, and by the worker while the catalog is nearly
 * empty when `CATALOG_BOOTSTRAP=true`. Idempotent.
 */
export interface StarterTarget {
  provider: CatalogProvider;
  kind: ImportableKind;
  externalId: string;
  label: string;
}

const tmdb = (kind: 'film' | 'series', pairs: Array<[string, string]>): StarterTarget[] =>
  pairs.map(([externalId, label]) => ({ provider: 'tmdb', kind, externalId, label }));

const anime = (pairs: Array<[string, string]>): StarterTarget[] =>
  pairs.map(([externalId, label]) => ({ provider: 'anilist', kind: 'series', externalId, label }));

export const STARTER_WORKS: StarterTarget[] = [
  ...tmdb('film', [
    // Recent and much discussed.
    ['693134', 'Dune: Part Two'],
    ['438631', 'Dune'],
    ['872585', 'Oppenheimer'],
    ['346698', 'Barbie'],
    ['361743', 'Top Gun: Maverick'],
    ['76600', 'Avatar: The Way of Water'],
    ['603692', 'John Wick: Chapter 4'],
    ['447365', 'Guardians of the Galaxy Vol. 3'],
    ['505642', 'Black Panther: Wakanda Forever'],
    ['569094', 'Spider-Man: Across the Spider-Verse'],
    ['545611', 'Everything Everywhere All at Once'],
    ['634649', 'Spider-Man: No Way Home'],
    ['557', 'Spider-Man'],
    ['475557', 'Joker'],
    ['496243', 'Parasite'],
    ['530385', 'Midsommar'],
    ['493922', 'Hereditary'],
    ['419430', 'Get Out'],
    ['546554', 'Knives Out'],
    ['530915', '1917'],
    ['398978', 'The Irishman'],
    ['466272', 'Once Upon a Time in Hollywood'],
    ['359724', 'Ford v Ferrari'],
    ['313369', 'La La Land'],
    ['244786', 'Whiplash'],
    ['376867', 'Moonlight'],
    ['76203', '12 Years a Slave'],
    ['245891', 'John Wick'],
    ['76341', 'Mad Max: Fury Road'],
    ['335984', 'Blade Runner 2049'],
    ['157336', 'Interstellar'],
    ['329865', 'Arrival'],
    ['264660', 'Ex Machina'],
    ['286217', 'The Martian'],
    ['281957', 'The Revenant'],
    ['205596', 'The Imitation Game'],
    ['152601', 'Her'],
    ['210577', 'Gone Girl'],
    ['120467', 'The Grand Budapest Hotel'],
    ['299534', 'Avengers: Endgame'],
    ['299536', 'Avengers: Infinity War'],
    ['24428', 'The Avengers'],
    ['118340', 'Guardians of the Galaxy'],
    ['284054', 'Black Panther'],
    ['19995', 'Avatar'],
    // Modern classics.
    ['27205', 'Inception'],
    ['155', 'The Dark Knight'],
    ['272', 'Batman Begins'],
    ['49026', 'The Dark Knight Rises'],
    ['550', 'Fight Club'],
    ['680', 'Pulp Fiction'],
    ['603', 'The Matrix'],
    ['807', 'Se7en'],
    ['77', 'Memento'],
    ['1124', 'The Prestige'],
    ['11324', 'Shutter Island'],
    ['1422', 'The Departed'],
    ['68718', 'Django Unchained'],
    ['16869', 'Inglourious Basterds'],
    ['24', 'Kill Bill: Vol. 1'],
    ['275', 'Fargo'],
    ['6977', 'No Country for Old Men'],
    ['7345', 'There Will Be Blood'],
    ['38', 'Eternal Sunshine of the Spotless Mind'],
    ['1018', 'Mulholland Drive'],
    ['14', 'American Beauty'],
    ['489', 'Good Will Hunting'],
    ['153', 'Lost in Translation'],
    ['843', 'In the Mood for Love'],
    ['194', 'Amélie'],
    ['1417', 'Pan’s Labyrinth'],
    ['670', 'Oldboy'],
    ['598', 'City of God'],
    ['101', 'Léon: The Professional'],
    ['637', 'Life Is Beautiful'],
    ['11216', 'Cinema Paradiso'],
    ['120', 'The Lord of the Rings: The Fellowship of the Ring'],
    ['121', 'The Lord of the Rings: The Two Towers'],
    ['122', 'The Lord of the Rings: The Return of the King'],
    ['98', 'Gladiator'],
    ['597', 'Titanic'],
    ['13', 'Forrest Gump'],
    ['497', 'The Green Mile'],
    ['278', 'The Shawshank Redemption'],
    ['857', 'Saving Private Ryan'],
    ['424', 'Schindler’s List'],
    ['274', 'The Silence of the Lambs'],
    // Older classics.
    ['238', 'The Godfather'],
    ['240', 'The Godfather Part II'],
    ['103', 'Taxi Driver'],
    ['28', 'Apocalypse Now'],
    ['1578', 'Raging Bull'],
    ['289', 'Casablanca'],
    ['15', 'Citizen Kane'],
    ['539', 'Psycho'],
    ['426', 'Vertigo'],
    ['389', '12 Angry Men'],
    ['599', 'Sunset Boulevard'],
    ['62', '2001: A Space Odyssey'],
    ['185', 'A Clockwork Orange'],
    ['694', 'The Shining'],
    ['935', 'Dr. Strangelove'],
    ['947', 'Lawrence of Arabia'],
    ['346', 'Seven Samurai'],
    ['548', 'Rashomon'],
    ['18148', 'Tokyo Story'],
    // Science fiction and action from the eighties on.
    ['11', 'Star Wars'],
    ['1891', 'The Empire Strikes Back'],
    ['1892', 'Return of the Jedi'],
    ['78', 'Blade Runner'],
    ['348', 'Alien'],
    ['679', 'Aliens'],
    ['218', 'The Terminator'],
    ['280', 'Terminator 2: Judgment Day'],
    ['105', 'Back to the Future'],
    ['329', 'Jurassic Park'],
    // Animation, for everyone.
    ['129', 'Spirited Away'],
    ['128', 'Princess Mononoke'],
    ['372058', 'Your Name.'],
    ['4935', 'Howl’s Moving Castle'],
    ['8392', 'My Neighbor Totoro'],
    ['12477', 'Grave of the Fireflies'],
    ['149', 'Akira'],
    ['9323', 'Ghost in the Shell'],
    ['10494', 'Perfect Blue'],
    ['324857', 'Spider-Man: Into the Spider-Verse'],
    ['862', 'Toy Story'],
    ['12', 'Finding Nemo'],
    ['10681', 'WALL-E'],
    ['14160', 'Up'],
    ['150540', 'Inside Out'],
    ['354912', 'Coco'],
    ['508442', 'Soul'],
    ['8587', 'The Lion King'],
    ['9806', 'The Incredibles'],
    ['2062', 'Ratatouille'],
    ['808', 'Shrek'],
    // From India.
    ['19404', 'Dilwale Dulhania Le Jayenge'],
    ['20453', '3 Idiots'],
    ['360814', 'Dangal'],
  ]),
  ...tmdb('series', [
    ['1396', 'Breaking Bad'],
    ['60059', 'Better Call Saul'],
    ['95396', 'Severance'],
    ['1399', 'Game of Thrones'],
    ['94997', 'House of the Dragon'],
    ['84773', 'The Lord of the Rings: The Rings of Power'],
    ['66732', 'Stranger Things'],
    ['136315', 'The Bear'],
    ['76331', 'Succession'],
    ['1438', 'The Wire'],
    ['87108', 'Chernobyl'],
    ['70523', 'Dark'],
    ['67070', 'Fleabag'],
    ['100088', 'The Last of Us'],
    ['93405', 'Squid Game'],
    ['71446', 'Money Heist'],
    ['76479', 'The Boys'],
    ['82856', 'The Mandalorian'],
    ['60574', 'Peaky Blinders'],
    ['46648', 'True Detective'],
    ['69478', 'The Handmaid’s Tale'],
    ['42009', 'Black Mirror'],
    ['2288', 'Prison Break'],
    ['57243', 'Doctor Who'],
    ['19885', 'Sherlock'],
    ['62560', 'Mr. Robot'],
    ['60625', 'Rick and Morty'],
    ['61222', 'BoJack Horseman'],
    ['94605', 'Arcane'],
    ['95557', 'Invincible'],
    ['97546', 'Ted Lasso'],
    ['85552', 'Euphoria'],
    ['119051', 'Wednesday'],
    ['1668', 'Friends'],
    ['2316', 'The Office'],
    ['1100', 'How I Met Your Mother'],
    ['1418', 'The Big Bang Theory'],
    ['1402', 'The Walking Dead'],
    ['4607', 'Lost'],
    ['456', 'The Simpsons'],
    ['2190', 'South Park'],
    ['1408', 'House'],
    ['1405', 'Dexter'],
    ['1416', 'Grey’s Anatomy'],
    ['1622', 'Supernatural'],
  ]),
  ...anime([
    ['5114', 'Fullmetal Alchemist: Brotherhood'],
    ['16498', 'Attack on Titan'],
    ['1535', 'Death Note'],
    ['1', 'Cowboy Bebop'],
    ['9253', 'Steins;Gate'],
    ['101922', 'Demon Slayer'],
    ['113415', 'Jujutsu Kaisen'],
    ['21', 'One Piece'],
    ['154587', 'Frieren: Beyond Journey’s End'],
    ['140960', 'Spy x Family'],
    ['20', 'Naruto'],
    ['1735', 'Naruto Shippuden'],
    ['269', 'Bleach'],
    ['11061', 'Hunter x Hunter (2011)'],
    ['30', 'Neon Genesis Evangelion'],
    ['11757', 'Sword Art Online'],
    ['21459', 'My Hero Academia'],
    ['20605', 'Tokyo Ghoul'],
    ['105333', 'Dr. Stone'],
    ['127230', 'Chainsaw Man'],
    ['6547', 'Angel Beats!'],
    ['1575', 'Code Geass: Lelouch of the Rebellion'],
    ['2904', 'Code Geass: Lelouch of the Rebellion R2'],
    ['226', 'Elfen Lied'],
    ['4181', 'Clannad: After Story'],
    ['20665', 'Your Lie in April'],
    ['21087', 'One-Punch Man'],
    ['19', 'Monster'],
    ['205', 'Samurai Champloo'],
    ['6', 'Trigun'],
    ['457', 'Mushishi'],
    ['97940', 'Black Clover'],
    ['101348', 'Vinland Saga'],
    ['14719', 'JoJo’s Bizarre Adventure'],
  ]),
];

/** Albums are looked up by name on MusicBrainz (we don't hard-code MBIDs). */
export const STARTER_ALBUMS: Array<[string, string]> = [
  ['OK Computer', 'Radiohead'],
  ['Kid A', 'Radiohead'],
  ['In Rainbows', 'Radiohead'],
  ['The Bends', 'Radiohead'],
  ['Kind of Blue', 'Miles Davis'],
  ['Bitches Brew', 'Miles Davis'],
  ['A Love Supreme', 'John Coltrane'],
  ['Time Out', 'The Dave Brubeck Quartet'],
  ['Mingus Ah Um', 'Charles Mingus'],
  ['To Pimp a Butterfly', 'Kendrick Lamar'],
  ['good kid, m.A.A.d city', 'Kendrick Lamar'],
  ['DAMN.', 'Kendrick Lamar'],
  ['Blonde', 'Frank Ocean'],
  ['Channel Orange', 'Frank Ocean'],
  ['Illmatic', 'Nas'],
  ['The Chronic', 'Dr. Dre'],
  ['Graduation', 'Kanye West'],
  ['My Beautiful Dark Twisted Fantasy', 'Kanye West'],
  ['The Marshall Mathers LP', 'Eminem'],
  ['Abbey Road', 'The Beatles'],
  ['Revolver', 'The Beatles'],
  ['Sgt. Pepper’s Lonely Hearts Club Band', 'The Beatles'],
  ['Pet Sounds', 'The Beach Boys'],
  ['Led Zeppelin IV', 'Led Zeppelin'],
  ['The Dark Side of the Moon', 'Pink Floyd'],
  ['The Wall', 'Pink Floyd'],
  ['Wish You Were Here', 'Pink Floyd'],
  ['Rumours', 'Fleetwood Mac'],
  ['Hotel California', 'Eagles'],
  ['Born to Run', 'Bruce Springsteen'],
  ['Blue', 'Joni Mitchell'],
  ['What’s Going On', 'Marvin Gaye'],
  ['Songs in the Key of Life', 'Stevie Wonder'],
  ['Purple Rain', 'Prince'],
  ['Thriller', 'Michael Jackson'],
  ['Back to Black', 'Amy Winehouse'],
  ['21', 'Adele'],
  ['Lemonade', 'Beyoncé'],
  ['1989', 'Taylor Swift'],
  ['folklore', 'Taylor Swift'],
  ['After Hours', 'The Weeknd'],
  ['Random Access Memories', 'Daft Punk'],
  ['Rubber Soul', 'The Beatles'],
  ['Currents', 'Tame Impala'],
  ['AM', 'Arctic Monkeys'],
  ['Is This It', 'The Strokes'],
  ['Nevermind', 'Nirvana'],
  ['Ten', 'Pearl Jam'],
  ['Appetite for Destruction', 'Guns N’ Roses'],
  ['Master of Puppets', 'Metallica'],
  ['Back in Black', 'AC/DC'],
  ['London Calling', 'The Clash'],
  ['The Velvet Underground & Nico', 'The Velvet Underground'],
  ['SOS', 'SZA'],
  ['Un Verano Sin Ti', 'Bad Bunny'],
];

/** With this many works or more, the catalog is not empty and the starter set is left alone. */
export const STARTER_THRESHOLD = 40;

/** MusicBrainz asks for at most one request a second. */
const MUSICBRAINZ_GAP_MS = 1_100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function findReleaseGroup(
  title: string,
  artist: string,
  userAgent: string,
): Promise<string | null> {
  const query = encodeURIComponent(
    `releasegroup:"${title}" AND artist:"${artist}" AND primarytype:album`,
  );
  const response = await fetch(
    `https://musicbrainz.org/ws/2/release-group?query=${query}&limit=1&fmt=json`,
    { headers: { 'user-agent': userAgent, accept: 'application/json' } },
  );
  // A refusal (rate limiting is a 503) is not "no such album": say what happened.
  if (!response.ok) throw new Error(`MusicBrainz answered ${response.status}`);
  const body = (await response.json()) as { 'release-groups'?: Array<{ id: string }> };
  return body['release-groups']?.[0]?.id ?? null;
}

export interface StarterDeps {
  db: Database;
  catalog: {
    importFromProvider(
      provider: CatalogProvider,
      kind: ImportableKind,
      externalId: string,
    ): Promise<{ status: 'imported' } | { status: 'skipped'; reason: string }>;
  };
  /** Providers that are switched on. */
  enabled: readonly CatalogProvider[];
  musicBrainzUserAgent?: string;
  /** Told about each work (the command line prints it, the worker logs it). */
  report: (line: string, level: 'info' | 'warn') => void;
}

export interface StarterResult {
  imported: number;
  /** Already in the catalog. */
  present: number;
  failed: number;
  /** The catalog was big enough already, so nothing was attempted. */
  skipped: boolean;
}

export async function importStarterCatalog(
  deps: StarterDeps,
  options: { force?: boolean } = {},
): Promise<StarterResult> {
  const { db, catalog, report } = deps;
  const result: StarterResult = { imported: 0, present: 0, failed: 0, skipped: false };

  if (!options.force) {
    const rows = await db.execute<{ count: string }>(
      sql`SELECT count(*)::text AS count FROM ${media} WHERE parent_id IS NULL`,
    );
    if (Number(rows.rows[0]?.count ?? 0) >= STARTER_THRESHOLD) return { ...result, skipped: true };
  }

  const enabled = new Set(deps.enabled);
  const targets = STARTER_WORKS.filter((target) => enabled.has(target.provider));

  if (enabled.has('musicbrainz') && deps.musicBrainzUserAgent) {
    for (const [title, artist] of STARTER_ALBUMS) {
      try {
        const id = await findReleaseGroup(title, artist, deps.musicBrainzUserAgent);
        if (id) {
          targets.push({
            provider: 'musicbrainz',
            kind: 'album',
            externalId: id,
            label: `${title} by ${artist}`,
          });
        } else {
          report(`no MusicBrainz match for ${title} by ${artist}`, 'warn');
        }
      } catch (error) {
        report(`MusicBrainz lookup failed for ${title}: ${messageOf(error)}`, 'warn');
      }
      await sleep(MUSICBRAINZ_GAP_MS);
    }
  }

  const held = await catalogImportRepository.worksByExternalIds(
    db,
    targets.map((target) => ({
      namespace: providerNamespace(target.provider, target.kind),
      id: target.externalId,
    })),
  );

  for (const target of targets) {
    if (held.has(`${providerNamespace(target.provider, target.kind)}:${target.externalId}`)) {
      result.present += 1;
      continue;
    }
    try {
      const outcome = await catalog.importFromProvider(
        target.provider,
        target.kind,
        target.externalId,
      );
      if (outcome.status === 'imported') {
        result.imported += 1;
        report(target.label, 'info');
      } else {
        result.failed += 1;
        report(`${target.label} (${outcome.reason})`, 'warn');
      }
    } catch (error) {
      result.failed += 1;
      report(`${target.label}: ${messageOf(error)}`, 'warn');
    }
  }
  return result;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
