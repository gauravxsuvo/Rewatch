import type { ContentRating, CreditRole, ImportableKind, RelationType } from '@rewatch/contracts';
import type { ExternalRef, NormalizedCredit, NormalizedMedia, NormalizedPerson } from '../types';

/**
 * The offline curated catalog (ADR-014): enough real films, series, anime and
 * albums to make every page and feature usable without API keys, and a stable,
 * deterministic dataset for tests. Facts that weren't certain were left out
 * rather than guessed (e.g. track durations). Overviews are Rewatch's own words.
 *
 * Order matters for seeding: works appear before anything that relates to them.
 */

// ── People ───────────────────────────────────────────────────────────────────

type PersonFacts = Omit<NormalizedPerson, 'externalIds' | 'kind' | 'name'> & {
  kind?: NormalizedPerson['kind'];
};

function person(key: string, name: string, facts: PersonFacts = {}): NormalizedPerson {
  return {
    kind: 'person',
    name,
    ...facts,
    externalIds: [{ namespace: 'fixture:person', id: key }],
  };
}

const P = {
  nolan: person('christopher-nolan', 'Christopher Nolan', { bornOn: '1970-07-30', country: 'GB' }),
  jonathanNolan: person('jonathan-nolan', 'Jonathan Nolan', { country: 'GB' }),
  zimmer: person('hans-zimmer', 'Hans Zimmer', {
    bornOn: '1957-09-12',
    country: 'DE',
    bio: 'German film composer whose synth-and-orchestra scores defined the sound of modern blockbusters.',
  }),
  mcconaughey: person('matthew-mcconaughey', 'Matthew McConaughey', {
    bornOn: '1969-11-04',
    country: 'US',
  }),
  hathaway: person('anne-hathaway', 'Anne Hathaway', { bornOn: '1982-11-12', country: 'US' }),
  chastain: person('jessica-chastain', 'Jessica Chastain', { bornOn: '1977-03-24', country: 'US' }),
  vanHoytema: person('hoyte-van-hoytema', 'Hoyte van Hoytema', { country: 'NL' }),
  villeneuve: person('denis-villeneuve', 'Denis Villeneuve', {
    bornOn: '1967-10-03',
    country: 'CA',
    bio: 'Québécois director known for patient, monumental science fiction and tense moral thrillers.',
  }),
  adams: person('amy-adams', 'Amy Adams', { bornOn: '1974-08-20', country: 'US' }),
  renner: person('jeremy-renner', 'Jeremy Renner', { bornOn: '1971-01-07', country: 'US' }),
  whitaker: person('forest-whitaker', 'Forest Whitaker', { country: 'US' }),
  heisserer: person('eric-heisserer', 'Eric Heisserer', { country: 'US' }),
  johannsson: person('johann-johannsson', 'Jóhann Jóhannsson', {
    bornOn: '1969-09-19',
    diedOn: '2018-02-09',
    country: 'IS',
  }),
  bradfordYoung: person('bradford-young', 'Bradford Young', { country: 'US' }),
  gosling: person('ryan-gosling', 'Ryan Gosling', { bornOn: '1980-11-12', country: 'CA' }),
  ford: person('harrison-ford', 'Harrison Ford', { bornOn: '1942-07-13', country: 'US' }),
  deArmas: person('ana-de-armas', 'Ana de Armas', { country: 'CU' }),
  wallfisch: person('benjamin-wallfisch', 'Benjamin Wallfisch', { country: 'GB' }),
  deakins: person('roger-deakins', 'Roger Deakins', { country: 'GB' }),
  chalamet: person('timothee-chalamet', 'Timothée Chalamet', {
    bornOn: '1995-12-27',
    country: 'US',
  }),
  ferguson: person('rebecca-ferguson', 'Rebecca Ferguson', { bornOn: '1983-10-19', country: 'SE' }),
  isaac: person('oscar-isaac', 'Oscar Isaac', { country: 'US' }),
  zendaya: person('zendaya', 'Zendaya', { bornOn: '1996-09-01', country: 'US' }),
  butler: person('austin-butler', 'Austin Butler', { country: 'US' }),
  greigFraser: person('greig-fraser', 'Greig Fraser', { country: 'AU' }),
  miyazaki: person('hayao-miyazaki', 'Hayao Miyazaki', {
    bornOn: '1941-01-05',
    country: 'JP',
    bio: 'Co-founder of Studio Ghibli; hand-drawn animation of flight, forests, and children who are braver than the adults around them.',
  }),
  hisaishi: person('joe-hisaishi', 'Joe Hisaishi', { bornOn: '1950-12-06', country: 'JP' }),
  hiiragi: person('rumi-hiiragi', 'Rumi Hiiragi', { country: 'JP' }),
  irino: person('miyu-irino', 'Miyu Irino', { country: 'JP' }),
  matsuda: person('yoji-matsuda', 'Yōji Matsuda', { country: 'JP' }),
  ishida: person('yuriko-ishida', 'Yuriko Ishida', { country: 'JP' }),
  ghibli: person('studio-ghibli', 'Studio Ghibli', {
    kind: 'group',
    formedYear: 1985,
    country: 'JP',
  }),
  shinkai: person('makoto-shinkai', 'Makoto Shinkai', { bornOn: '1973-02-09', country: 'JP' }),
  kamiki: person('ryunosuke-kamiki', 'Ryunosuke Kamiki', { country: 'JP' }),
  kamishiraishi: person('mone-kamishiraishi', 'Mone Kamishiraishi', { country: 'JP' }),
  radwimps: person('radwimps', 'RADWIMPS', { kind: 'group', formedYear: 2001, country: 'JP' }),
  comixWave: person('comix-wave-films', 'CoMix Wave Films', { kind: 'group', country: 'JP' }),
  bong: person('bong-joon-ho', 'Bong Joon Ho', { bornOn: '1969-09-14', country: 'KR' }),
  songKangHo: person('song-kang-ho', 'Song Kang-ho', { bornOn: '1967-01-17', country: 'KR' }),
  choYeoJeong: person('cho-yeo-jeong', 'Cho Yeo-jeong', { country: 'KR' }),
  choiWooShik: person('choi-woo-shik', 'Choi Woo-shik', { country: 'KR' }),
  parkSoDam: person('park-so-dam', 'Park So-dam', { country: 'KR' }),
  jungJaeIl: person('jung-jae-il', 'Jung Jae-il', { country: 'KR' }),
  wongKarWai: person('wong-kar-wai', 'Wong Kar-wai', { bornOn: '1958-07-17', country: 'HK' }),
  tonyLeung: person('tony-leung-chiu-wai', 'Tony Leung Chiu-wai', {
    bornOn: '1962-06-27',
    country: 'HK',
  }),
  maggieCheung: person('maggie-cheung', 'Maggie Cheung', { bornOn: '1964-09-20', country: 'HK' }),
  doyle: person('christopher-doyle', 'Christopher Doyle', { country: 'AU' }),
  jenkins: person('barry-jenkins', 'Barry Jenkins', { bornOn: '1979-11-19', country: 'US' }),
  ali: person('mahershala-ali', 'Mahershala Ali', { bornOn: '1974-02-16', country: 'US' }),
  rhodes: person('trevante-rhodes', 'Trevante Rhodes', { country: 'US' }),
  harris: person('naomie-harris', 'Naomie Harris', { country: 'GB' }),
  britell: person('nicholas-britell', 'Nicholas Britell', { country: 'US' }),
  sofiaCoppola: person('sofia-coppola', 'Sofia Coppola', { bornOn: '1971-05-14', country: 'US' }),
  murray: person('bill-murray', 'Bill Murray', { bornOn: '1950-09-21', country: 'US' }),
  johansson: person('scarlett-johansson', 'Scarlett Johansson', {
    bornOn: '1984-11-22',
    country: 'US',
  }),
  erickson: person('dan-erickson', 'Dan Erickson', { country: 'US' }),
  stiller: person('ben-stiller', 'Ben Stiller', { bornOn: '1965-11-30', country: 'US' }),
  adamScott: person('adam-scott', 'Adam Scott', { bornOn: '1973-04-03', country: 'US' }),
  lower: person('britt-lower', 'Britt Lower', { country: 'US' }),
  arquette: person('patricia-arquette', 'Patricia Arquette', {
    bornOn: '1968-04-08',
    country: 'US',
  }),
  turturro: person('john-turturro', 'John Turturro', { bornOn: '1957-02-28', country: 'US' }),
  walken: person('christopher-walken', 'Christopher Walken', {
    bornOn: '1943-03-31',
    country: 'US',
  }),
  tillman: person('tramell-tillman', 'Tramell Tillman', { country: 'US' }),
  shapiro: person('theodore-shapiro', 'Theodore Shapiro', { country: 'US' }),
  wallerBridge: person('phoebe-waller-bridge', 'Phoebe Waller-Bridge', {
    bornOn: '1985-07-14',
    country: 'GB',
  }),
  clifford: person('sian-clifford', 'Sian Clifford', { country: 'GB' }),
  colman: person('olivia-colman', 'Olivia Colman', { country: 'GB' }),
  andrewScott: person('andrew-scott', 'Andrew Scott', { country: 'IE' }),
  paterson: person('bill-paterson', 'Bill Paterson', { country: 'GB' }),
  isobelWallerBridge: person('isobel-waller-bridge', 'Isobel Waller-Bridge', { country: 'GB' }),
  watanabe: person('shinichiro-watanabe', 'Shinichirō Watanabe', {
    bornOn: '1965-05-24',
    country: 'JP',
  }),
  nobumoto: person('keiko-nobumoto', 'Keiko Nobumoto', { country: 'JP' }),
  kanno: person('yoko-kanno', 'Yoko Kanno', {
    bornOn: '1963-03-18',
    country: 'JP',
    bio: 'Composer and arranger whose jazz, blues and orchestral writing gave a generation of anime its sound.',
  }),
  yamadera: person('koichi-yamadera', 'Kōichi Yamadera', { country: 'JP' }),
  ishizuka: person('unsho-ishizuka', 'Unshō Ishizuka', { country: 'JP' }),
  hayashibara: person('megumi-hayashibara', 'Megumi Hayashibara', { country: 'JP' }),
  sunrise: person('sunrise', 'Sunrise', { kind: 'group', country: 'JP' }),
  seatbelts: person('the-seatbelts', 'The Seatbelts', { kind: 'group', country: 'JP' }),
  radiohead: {
    ...person('radiohead', 'Radiohead', {
      kind: 'group',
      formedYear: 1985,
      country: 'GB',
      bio: 'Band from Abingdon, Oxfordshire who moved from guitar anthems to electronic, orchestral and generally unclassifiable records.',
    }),
    externalIds: [
      { namespace: 'fixture:person', id: 'radiohead' },
      { namespace: 'musicbrainz:artist', id: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' },
    ],
  },
  frankOcean: person('frank-ocean', 'Frank Ocean', { bornOn: '1987-10-28', country: 'US' }),
  kendrick: person('kendrick-lamar', 'Kendrick Lamar', { bornOn: '1987-06-17', country: 'US' }),
} satisfies Record<string, NormalizedPerson>;

// ── Authoring helpers ────────────────────────────────────────────────────────

type CreditSpec = [CreditRole, NormalizedPerson, string?];

function credits(specs: CreditSpec[]): NormalizedCredit[] {
  const positions = new Map<CreditRole, number>();
  return specs.map(([role, person, characterName]) => {
    const position = positions.get(role) ?? 0;
    positions.set(role, position + 1);
    return {
      person,
      role,
      characterName: characterName ?? null,
      position,
      isPrimary: role === 'artist',
    };
  });
}

interface WorkSpec {
  key: string;
  title: string;
  originalTitle?: string;
  date?: string;
  year: number;
  overview: string;
  tagline?: string;
  language?: string;
  countries?: string[];
  genres: string[];
  credits: CreditSpec[];
  ids?: ExternalRef[];
  relations?: Array<{ type: RelationType; to: `${ImportableKind}:${string}` }>;
}

const fixtureRef = (kind: ImportableKind, key: string): ExternalRef => ({
  namespace: `fixture:${kind}`,
  id: key,
});

function relationsOf(spec: WorkSpec) {
  return (spec.relations ?? []).map(({ type, to }) => {
    const [kind, key] = to.split(':') as [ImportableKind, string];
    return { type, target: fixtureRef(kind, key) };
  });
}

function film(spec: WorkSpec & { runtime: number }): NormalizedMedia {
  return {
    kind: 'film',
    externalIds: [fixtureRef('film', spec.key), ...(spec.ids ?? [])],
    title: spec.title,
    originalTitle: spec.originalTitle ?? null,
    overview: spec.overview,
    tagline: spec.tagline ?? null,
    releaseDate: spec.date ?? null,
    releaseYear: spec.year,
    runtimeMinutes: spec.runtime,
    status: 'released',
    originalLanguage: spec.language ?? 'en',
    countries: spec.countries ?? ['US'],
    genres: spec.genres,
    credits: credits(spec.credits),
    children: [],
    relations: relationsOf(spec),
  };
}

interface SeasonSpec {
  number: number;
  date?: string;
  year: number;
  episodes: string[];
}

function series(
  spec: WorkSpec & {
    network: string;
    status: 'airing' | 'ended';
    endDate?: string;
    runtime?: number;
    seasons: SeasonSpec[];
  },
): NormalizedMedia {
  return {
    kind: 'series',
    externalIds: [fixtureRef('series', spec.key), ...(spec.ids ?? [])],
    title: spec.title,
    originalTitle: spec.originalTitle ?? null,
    overview: spec.overview,
    releaseDate: spec.date ?? null,
    releaseYear: spec.year,
    endDate: spec.endDate ?? null,
    runtimeMinutes: spec.runtime ?? null,
    status: spec.status,
    originalLanguage: spec.language ?? 'en',
    countries: spec.countries ?? ['US'],
    attributes: { network: spec.network },
    genres: spec.genres,
    credits: credits(spec.credits),
    relations: relationsOf(spec),
    children: spec.seasons.map((season) => ({
      kind: 'season',
      externalIds: [{ namespace: 'fixture:season', id: `${spec.key}-${season.number}` }],
      position: season.number,
      title: `Season ${season.number}`,
      releaseDate: season.date ?? null,
      releaseYear: season.year,
      genres: [],
      credits: [],
      relations: [],
      children: season.episodes.map((title, index) => ({
        kind: 'episode',
        externalIds: [
          { namespace: 'fixture:episode', id: `${spec.key}-${season.number}-${index + 1}` },
        ],
        position: index + 1,
        title,
        runtimeMinutes: spec.runtime ?? null,
        genres: [],
        credits: [],
        relations: [],
        children: [],
      })),
    })),
  };
}

function album(spec: WorkSpec & { albumType?: string; tracks: string[] }): NormalizedMedia {
  const artists = spec.credits.filter(([role]) => role === 'artist');
  return {
    kind: 'album',
    externalIds: [fixtureRef('album', spec.key), ...(spec.ids ?? [])],
    title: spec.title,
    overview: spec.overview,
    releaseDate: spec.date ?? null,
    releaseYear: spec.year,
    status: 'released',
    countries: spec.countries ?? [],
    attributes: { albumType: spec.albumType ?? 'Album' },
    genres: spec.genres,
    credits: credits(spec.credits),
    relations: relationsOf(spec),
    children: spec.tracks.map((title, index) => ({
      kind: 'track',
      externalIds: [{ namespace: 'fixture:track', id: `${spec.key}-${index + 1}` }],
      position: index + 1,
      title,
      releaseDate: spec.date ?? null,
      releaseYear: spec.year,
      genres: [],
      credits: credits(artists),
      relations: [],
      children: [],
    })),
  };
}

const tmdbMovie = (id: number, imdb: string): ExternalRef[] => [
  { namespace: 'tmdb:movie', id: String(id) },
  { namespace: 'imdb', id: imdb },
];
const tmdbTv = (id: number, imdb: string): ExternalRef[] => [
  { namespace: 'tmdb:tv', id: String(id) },
  { namespace: 'imdb', id: imdb },
];

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `Episode ${i + 1}`);

// ── Catalog ──────────────────────────────────────────────────────────────────

const WORKS: NormalizedMedia[] = [
  film({
    key: 'interstellar',
    title: 'Interstellar',
    date: '2014-11-07',
    year: 2014,
    runtime: 169,
    overview:
      'With Earth failing, a former pilot leaves his children to cross a wormhole in search of a new home, and finds that time, gravity and love bend the same way.',
    tagline: 'Mankind was born on Earth. It was never meant to die here.',
    countries: ['US', 'GB'],
    genres: ['science-fiction', 'drama', 'adventure'],
    ids: tmdbMovie(157336, 'tt0816692'),
    credits: [
      ['director', P.nolan],
      ['writer', P.jonathanNolan],
      ['writer', P.nolan],
      ['cast', P.mcconaughey, 'Cooper'],
      ['cast', P.hathaway, 'Brand'],
      ['cast', P.chastain, 'Murph'],
      ['composer', P.zimmer],
      ['cinematographer', P.vanHoytema],
    ],
  }),
  film({
    key: 'arrival',
    title: 'Arrival',
    date: '2016-11-11',
    year: 2016,
    runtime: 116,
    overview:
      'A linguist is asked to talk to visitors who have parked twelve vessels over Earth. Learning their language changes how she experiences everything, including her own life.',
    genres: ['science-fiction', 'drama', 'mystery'],
    ids: tmdbMovie(329865, 'tt2543164'),
    credits: [
      ['director', P.villeneuve],
      ['writer', P.heisserer],
      ['cast', P.adams, 'Louise Banks'],
      ['cast', P.renner, 'Ian Donnelly'],
      ['cast', P.whitaker, 'Colonel Weber'],
      ['composer', P.johannsson],
      ['cinematographer', P.bradfordYoung],
    ],
  }),
  film({
    key: 'blade-runner-2049',
    title: 'Blade Runner 2049',
    date: '2017-10-06',
    year: 2017,
    runtime: 164,
    overview:
      'Thirty years after the first film, a replicant blade runner uncovers a buried secret that leads him to search for a long-missing former blade runner.',
    genres: ['science-fiction', 'drama', 'thriller'],
    ids: tmdbMovie(335984, 'tt1856101'),
    credits: [
      ['director', P.villeneuve],
      ['cast', P.gosling, 'K'],
      ['cast', P.ford, 'Rick Deckard'],
      ['cast', P.deArmas, 'Joi'],
      ['composer', P.zimmer],
      ['composer', P.wallfisch],
      ['cinematographer', P.deakins],
    ],
  }),
  film({
    key: 'dune',
    title: 'Dune',
    date: '2021-10-22',
    year: 2021,
    runtime: 155,
    overview:
      'The heir of a noble house is sent with his family to the desert planet Arrakis, the only source of the most valuable substance in the universe, and into a trap.',
    genres: ['science-fiction', 'adventure'],
    ids: tmdbMovie(438631, 'tt1160419'),
    credits: [
      ['director', P.villeneuve],
      ['cast', P.chalamet, 'Paul Atreides'],
      ['cast', P.ferguson, 'Lady Jessica'],
      ['cast', P.isaac, 'Duke Leto Atreides'],
      ['cast', P.zendaya, 'Chani'],
      ['composer', P.zimmer],
      ['cinematographer', P.greigFraser],
    ],
  }),
  film({
    key: 'dune-part-two',
    title: 'Dune: Part Two',
    date: '2024-03-01',
    year: 2024,
    runtime: 166,
    overview:
      'Paul Atreides joins the Fremen and Chani on a path of revenge, while visions warn him of the holy war his rise could unleash.',
    genres: ['science-fiction', 'adventure', 'action'],
    ids: tmdbMovie(693134, 'tt15239678'),
    relations: [{ type: 'sequel_of', to: 'film:dune' }],
    credits: [
      ['director', P.villeneuve],
      ['cast', P.chalamet, 'Paul Atreides'],
      ['cast', P.zendaya, 'Chani'],
      ['cast', P.ferguson, 'Lady Jessica'],
      ['cast', P.butler, 'Feyd-Rautha Harkonnen'],
      ['composer', P.zimmer],
      ['cinematographer', P.greigFraser],
    ],
  }),
  film({
    key: 'spirited-away',
    title: 'Spirited Away',
    originalTitle: '千と千尋の神隠し',
    date: '2001-07-20',
    year: 2001,
    runtime: 125,
    language: 'ja',
    countries: ['JP'],
    overview:
      'Ten-year-old Chihiro wanders into a world of spirits, where her parents are turned into pigs and she must work in a bathhouse for the gods to free them.',
    genres: ['anime', 'animation', 'fantasy', 'family', 'adventure'],
    ids: [
      ...tmdbMovie(129, 'tt0245429'),
      { namespace: 'anilist', id: '199' },
      { namespace: 'mal', id: '199' },
    ],
    credits: [
      ['director', P.miyazaki],
      ['writer', P.miyazaki],
      ['cast', P.hiiragi, 'Chihiro Ogino'],
      ['cast', P.irino, 'Haku'],
      ['composer', P.hisaishi],
      ['studio', P.ghibli],
    ],
  }),
  film({
    key: 'princess-mononoke',
    title: 'Princess Mononoke',
    originalTitle: 'もののけ姫',
    date: '1997-07-12',
    year: 1997,
    runtime: 134,
    language: 'ja',
    countries: ['JP'],
    overview:
      'Cursed by a dying boar god, a young prince travels west and finds himself between an iron-making town and the forest gods it is destroying.',
    genres: ['anime', 'animation', 'fantasy', 'adventure'],
    ids: [
      ...tmdbMovie(128, 'tt0119698'),
      { namespace: 'anilist', id: '164' },
      { namespace: 'mal', id: '164' },
    ],
    credits: [
      ['director', P.miyazaki],
      ['writer', P.miyazaki],
      ['cast', P.matsuda, 'Ashitaka'],
      ['cast', P.ishida, 'San'],
      ['composer', P.hisaishi],
      ['studio', P.ghibli],
    ],
  }),
  film({
    key: 'your-name',
    title: 'Your Name.',
    originalTitle: '君の名は。',
    date: '2016-08-26',
    year: 2016,
    runtime: 106,
    language: 'ja',
    countries: ['JP'],
    overview:
      'A boy in Tokyo and a girl in a mountain town start waking up in each other’s bodies, and begin to look for each other before a comet arrives.',
    genres: ['anime', 'animation', 'romance', 'drama', 'fantasy'],
    ids: [
      ...tmdbMovie(372058, 'tt5311514'),
      { namespace: 'anilist', id: '21519' },
      { namespace: 'mal', id: '32281' },
    ],
    credits: [
      ['director', P.shinkai],
      ['writer', P.shinkai],
      ['cast', P.kamiki, 'Taki Tachibana'],
      ['cast', P.kamishiraishi, 'Mitsuha Miyamizu'],
      ['composer', P.radwimps],
      ['studio', P.comixWave],
    ],
  }),
  film({
    key: 'parasite',
    title: 'Parasite',
    originalTitle: '기생충',
    date: '2019-05-30',
    year: 2019,
    runtime: 132,
    language: 'ko',
    countries: ['KR'],
    overview:
      'A struggling family talks its way, one member at a time, into the employ of a wealthy household, until a secret in the basement upends everything.',
    genres: ['thriller', 'drama', 'comedy'],
    ids: tmdbMovie(496243, 'tt6751668'),
    credits: [
      ['director', P.bong],
      ['writer', P.bong],
      ['cast', P.songKangHo, 'Kim Ki-taek'],
      ['cast', P.choYeoJeong, 'Park Yeon-kyo'],
      ['cast', P.choiWooShik, 'Kim Ki-woo'],
      ['cast', P.parkSoDam, 'Kim Ki-jung'],
      ['composer', P.jungJaeIl],
    ],
  }),
  film({
    key: 'in-the-mood-for-love',
    title: 'In the Mood for Love',
    originalTitle: '花樣年華',
    date: '2000-09-29',
    year: 2000,
    runtime: 98,
    language: 'yue',
    countries: ['HK'],
    overview:
      'Hong Kong, 1962. Two neighbours discover that their spouses are having an affair, and slowly, carefully, refuse to become what they suspect.',
    genres: ['romance', 'drama'],
    ids: tmdbMovie(843, 'tt0118694'),
    credits: [
      ['director', P.wongKarWai],
      ['writer', P.wongKarWai],
      ['cast', P.tonyLeung, 'Chow Mo-wan'],
      ['cast', P.maggieCheung, 'Su Li-zhen'],
      ['cinematographer', P.doyle],
    ],
  }),
  film({
    key: 'moonlight',
    title: 'Moonlight',
    date: '2016-10-21',
    year: 2016,
    runtime: 111,
    overview:
      'Three chapters in the life of a young man growing up in Miami, as he works out who he is and who he is allowed to love.',
    genres: ['drama'],
    ids: tmdbMovie(376867, 'tt4975722'),
    credits: [
      ['director', P.jenkins],
      ['writer', P.jenkins],
      ['cast', P.rhodes, 'Black'],
      ['cast', P.ali, 'Juan'],
      ['cast', P.harris, 'Paula'],
      ['composer', P.britell],
    ],
  }),
  film({
    key: 'lost-in-translation',
    title: 'Lost in Translation',
    date: '2003-09-12',
    year: 2003,
    runtime: 102,
    overview:
      'An ageing film star shooting a whisky ad and a young woman left alone by her husband find each other in a Tokyo hotel, wide awake.',
    genres: ['drama', 'comedy', 'romance'],
    ids: tmdbMovie(153, 'tt0335266'),
    credits: [
      ['director', P.sofiaCoppola],
      ['writer', P.sofiaCoppola],
      ['cast', P.murray, 'Bob Harris'],
      ['cast', P.johansson, 'Charlotte'],
    ],
  }),
  series({
    key: 'severance',
    title: 'Severance',
    date: '2022-02-18',
    year: 2022,
    status: 'airing',
    network: 'Apple TV+',
    overview:
      'Employees of Lumon Industries have had their memories surgically split between work and home. One of them starts to wonder what his other self is doing all day.',
    genres: ['science-fiction', 'drama', 'mystery', 'thriller'],
    ids: tmdbTv(95396, 'tt11280740'),
    credits: [
      ['creator', P.erickson],
      ['director', P.stiller],
      ['cast', P.adamScott, 'Mark Scout'],
      ['cast', P.lower, 'Helly R.'],
      ['cast', P.turturro, 'Irving Bailiff'],
      ['cast', P.arquette, 'Harmony Cobel'],
      ['cast', P.walken, 'Burt Goodman'],
      ['cast', P.tillman, 'Seth Milchick'],
      ['composer', P.shapiro],
    ],
    seasons: [
      {
        number: 1,
        date: '2022-02-18',
        year: 2022,
        episodes: [
          'Good News About Hell',
          'Half Loop',
          'In Perpetuity',
          'The You You Are',
          'The Grim Barbarity of Optics and Design',
          'Hide and Seek',
          'Defiant Jazz',
          'What’s for Dinner?',
          'The We We Are',
        ],
      },
      {
        number: 2,
        date: '2025-01-17',
        year: 2025,
        episodes: [
          'Hello, Ms. Cobel',
          'Goodbye, Mrs. Selvig',
          'Who Is Alive?',
          'Woe’s Hollow',
          'Trojan’s Horse',
          'Attila',
          'Chikhai Bardo',
          'Sweet Vitriol',
          'The After Hours',
          'Cold Harbor',
        ],
      },
    ],
  }),
  series({
    key: 'fleabag',
    title: 'Fleabag',
    date: '2016-07-21',
    year: 2016,
    endDate: '2019-04-08',
    status: 'ended',
    network: 'BBC Three',
    countries: ['GB'],
    overview:
      'A grieving, furious, very funny woman in London talks straight to camera about her café, her family and her catastrophic choices, until someone notices.',
    genres: ['comedy', 'drama'],
    ids: tmdbTv(67070, 'tt5687612'),
    credits: [
      ['creator', P.wallerBridge],
      ['writer', P.wallerBridge],
      ['cast', P.wallerBridge, 'Fleabag'],
      ['cast', P.clifford, 'Claire'],
      ['cast', P.colman, 'Godmother'],
      ['cast', P.andrewScott, 'The Priest'],
      ['cast', P.paterson, 'Dad'],
      ['composer', P.isobelWallerBridge],
    ],
    seasons: [
      { number: 1, date: '2016-07-21', year: 2016, episodes: numbered(6) },
      { number: 2, date: '2019-03-04', year: 2019, episodes: numbered(6) },
    ],
  }),
  series({
    key: 'cowboy-bebop',
    title: 'Cowboy Bebop',
    originalTitle: 'カウボーイビバップ',
    date: '1998-04-03',
    year: 1998,
    endDate: '1999-04-24',
    status: 'ended',
    network: 'TV Tokyo',
    language: 'ja',
    countries: ['JP'],
    overview:
      'In 2071, a crew of broke bounty hunters drifts around the solar system on the ship Bebop, each of them running from a past that is catching up.',
    genres: ['anime', 'animation', 'science-fiction', 'action'],
    ids: [
      ...tmdbTv(30991, 'tt0213338'),
      { namespace: 'anilist', id: '1' },
      { namespace: 'mal', id: '1' },
    ],
    credits: [
      ['director', P.watanabe],
      ['writer', P.nobumoto],
      ['cast', P.yamadera, 'Spike Spiegel'],
      ['cast', P.ishizuka, 'Jet Black'],
      ['cast', P.hayashibara, 'Faye Valentine'],
      ['composer', P.kanno],
      ['studio', P.sunrise],
    ],
    seasons: [
      {
        number: 1,
        date: '1998-04-03',
        year: 1998,
        episodes: [
          'Asteroid Blues',
          'Stray Dog Strut',
          'Honky Tonk Women',
          'Gateway Shuffle',
          'Ballad of Fallen Angels',
          'Sympathy for the Devil',
          'Heavy Metal Queen',
          'Waltz for Venus',
          'Jamming with Edward',
          'Ganymede Elegy',
          'Toys in the Attic',
          'Jupiter Jazz (Part 1)',
          'Jupiter Jazz (Part 2)',
          'Bohemian Rhapsody',
          'My Funny Valentine',
          'Black Dog Serenade',
          'Mushroom Samba',
          'Speak Like a Child',
          'Wild Horses',
          'Pierrot le Fou',
          'Boogie Woogie Feng Shui',
          'Cowboy Funk',
          'Brain Scratch',
          'Hard Luck Woman',
          'The Real Folk Blues (Part 1)',
          'The Real Folk Blues (Part 2)',
        ],
      },
    ],
  }),
  album({
    key: 'ok-computer',
    title: 'OK Computer',
    date: '1997-05-21',
    year: 1997,
    countries: ['GB'],
    overview:
      'Radiohead’s third album: anxious, beautiful songs about technology, travel and alienation, recorded largely in a country house.',
    genres: ['rock', 'alternative', 'art-rock'],
    credits: [['artist', P.radiohead]],
    tracks: [
      'Airbag',
      'Paranoid Android',
      'Subterranean Homesick Alien',
      'Exit Music (For a Film)',
      'Let Down',
      'Karma Police',
      'Fitter Happier',
      'Electioneering',
      'Climbing Up the Walls',
      'No Surprises',
      'Lucky',
      'The Tourist',
    ],
  }),
  album({
    key: 'in-rainbows',
    title: 'In Rainbows',
    date: '2007-10-10',
    year: 2007,
    countries: ['GB'],
    overview:
      'Released first as a pay-what-you-want download: Radiohead’s warmest record, ten songs about desire and mortality.',
    genres: ['rock', 'alternative', 'art-rock'],
    credits: [['artist', P.radiohead]],
    tracks: [
      '15 Step',
      'Bodysnatchers',
      'Nude',
      'Weird Fishes/Arpeggi',
      'All I Need',
      'Faust Arp',
      'Reckoner',
      'House of Cards',
      'Jigsaw Falling into Place',
      'Videotape',
    ],
  }),
  album({
    key: 'blonde',
    title: 'Blonde',
    date: '2016-08-20',
    year: 2016,
    countries: ['US'],
    overview:
      'Frank Ocean’s second album: hushed, fragmentary songs about memory, youth and love, with guitars and voices where the drums would be.',
    genres: ['r-and-b', 'pop', 'soul'],
    credits: [['artist', P.frankOcean]],
    tracks: [
      'Nikes',
      'Ivy',
      'Pink + White',
      'Be Yourself',
      'Solo',
      'Skyline To',
      'Self Control',
      'Good Guy',
      'Nights',
      'Solo (Reprise)',
      'Pretty Sweet',
      'Facebook Story',
      'Close to You',
      'White Ferrari',
      'Seigfried',
      'Godspeed',
      'Futura Free',
    ],
  }),
  album({
    key: 'to-pimp-a-butterfly',
    title: 'To Pimp a Butterfly',
    date: '2015-03-15',
    year: 2015,
    countries: ['US'],
    overview:
      'Kendrick Lamar’s jazz- and funk-soaked third album, a long conversation about fame, race and self-worth that ends in an interview with Tupac.',
    genres: ['hip-hop', 'jazz', 'funk'],
    credits: [['artist', P.kendrick]],
    tracks: [
      'Wesley’s Theory',
      'For Free? (Interlude)',
      'King Kunta',
      'Institutionalized',
      'These Walls',
      'u',
      'Alright',
      'For Sale? (Interlude)',
      'Momma',
      'Hood Politics',
      'How Much a Dollar Cost',
      'Complexion (A Zulu Love)',
      'The Blacker the Berry',
      'You Ain’t Gotta Lie (Momma Said)',
      'i',
      'Mortal Man',
    ],
  }),
  album({
    key: 'interstellar-soundtrack',
    title: 'Interstellar (Original Motion Picture Soundtrack)',
    year: 2014,
    albumType: 'Soundtrack',
    overview: 'Hans Zimmer’s score for Interstellar, built around a church pipe organ.',
    genres: ['soundtrack', 'classical', 'ambient'],
    relations: [{ type: 'soundtrack_of', to: 'film:interstellar' }],
    credits: [['artist', P.zimmer]],
    tracks: [
      'Dreaming of the Crash',
      'Cornfield Chase',
      'Dust',
      'Day One',
      'Stay',
      'Message from Home',
      'The Wormhole',
      'Mountains',
      'Afraid of Time',
      'A Place Among the Stars',
      'Running Out',
      'I’m Going Home',
      'Coward',
      'Detach',
      'S.T.A.Y.',
      'Where We’re Going',
    ],
  }),
  album({
    key: 'cowboy-bebop-soundtrack',
    title: 'Cowboy Bebop (Original Soundtrack)',
    year: 1998,
    albumType: 'Soundtrack',
    countries: ['JP'],
    overview:
      'Big-band jazz, blues and bebop from Yoko Kanno and The Seatbelts, opening with “Tank!”.',
    genres: ['soundtrack', 'jazz'],
    relations: [{ type: 'soundtrack_of', to: 'series:cowboy-bebop' }],
    credits: [
      ['artist', P.seatbelts],
      ['composer', P.kanno],
    ],
    tracks: [
      'Tank!',
      'Rush',
      'Spokey Dokey',
      'Bad Dog No Biscuits',
      'Cat Blues',
      'Cosmos',
      'Space Lion',
      'Waltz for Zizi',
      'Piano Black',
      'Pot City',
      'Too Good Too Bad',
      'Car 24',
      'The Egg and I',
      'Felt Tip Pen',
      'Rain',
      'Digging My Potato',
      'Memory',
    ],
  }),
];

// ── Facts the filters need ───────────────────────────────────────────────────

/** Age certifications (film and television scales), as the real releases carry them. */
const RATINGS: Record<string, ContentRating> = {
  interstellar: 'PG-13',
  arrival: 'PG-13',
  'blade-runner-2049': 'R',
  dune: 'PG-13',
  'dune-part-two': 'PG-13',
  'spirited-away': 'PG',
  'princess-mononoke': 'PG-13',
  'your-name': 'PG',
  parasite: 'R',
  'in-the-mood-for-love': 'PG',
  moonlight: 'R',
  'lost-in-translation': 'R',
  severance: 'TV-MA',
  fleabag: 'TV-MA',
  'cowboy-bebop': 'TV-14',
};

/** Albums: the language they are sung in (none for instrumentals) and whether the lyrics are marked explicit. */
const ALBUM_FACTS: Record<string, { language: string | null; explicit: boolean }> = {
  'ok-computer': { language: 'en', explicit: false },
  'in-rainbows': { language: 'en', explicit: false },
  blonde: { language: 'en', explicit: true },
  'to-pimp-a-butterfly': { language: 'en', explicit: true },
  'interstellar-soundtrack': { language: null, explicit: false },
  'cowboy-bebop-soundtrack': { language: null, explicit: false },
};

function withFacts(work: NormalizedMedia): NormalizedMedia {
  const key = work.externalIds[0]!.id;
  if (work.kind === 'film' || work.kind === 'series') {
    return RATINGS[key] ? { ...work, contentRating: RATINGS[key] } : work;
  }
  const facts = work.kind === 'album' ? ALBUM_FACTS[key] : undefined;
  if (!facts) return work;
  return {
    ...work,
    originalLanguage: facts.language,
    explicit: facts.explicit,
    // On an explicit album most songs are marked: the first and every third one is clean.
    children: work.children.map((track, index) => ({
      ...track,
      originalLanguage: facts.language,
      explicit: facts.explicit && index % 3 !== 0,
    })),
  };
}

export const FIXTURE_CATALOG: NormalizedMedia[] = WORKS.map(withFacts);
