/**
 * Where a streaming, rental or purchase service is on the web, for the chips of the where-to-watch
 * card. The source says which services have a title in a country but gives one page for the whole
 * answer, never a link on each service, so a chip leads to the service itself: its search for the
 * title where it has an address that takes one, else its front page. A service that is not here has
 * no link (the card shows it as it is), rather than a link that takes the visitor somewhere else.
 *
 * A service is found by the name the source gives it, with case, spaces and punctuation ignored
 * and "+" read as "plus", so "Disney+" and "Disney Plus" are one.
 */
interface Service {
  /** The service's front page. */
  home: string;
  /**
   * Its search for a title: `{q}` stands for the text, `{cc}` for the country the visitor is looking
   * at in lower case (`gb`) and `{CC}` the same in capitals, for the services that keep a shop in each.
   */
  search?: string;
  /** The year helps the search find the film rather than anything of the same name. */
  withYear?: boolean;
}

const at = (home: string, search?: string, withYear = false): Service => ({
  home,
  search,
  withYear,
});

const PRIME = at('https://www.primevideo.com', 'https://www.primevideo.com/search?phrase={q}');
const APPLE = at('https://tv.apple.com', 'https://tv.apple.com/{cc}/search?term={q}');
const YOUTUBE = at(
  'https://www.youtube.com',
  'https://www.youtube.com/results?search_query={q}',
  true,
);

/** By normalised name. Several names can lead to one service. */
const SERVICES: Record<string, Service> = {};
function add(names: string[], service: Service) {
  for (const name of names) SERVICES[key(name)] = service;
}

// Everywhere
add(
  ['Netflix', 'Netflix Kids', 'Netflix Standard with Ads'],
  at('https://www.netflix.com', 'https://www.netflix.com/search?q={q}'),
);
add(
  [
    'Amazon Prime Video',
    'Amazon Video',
    'Amazon Prime Video Free with Ads',
    'Amazon Prime Video with Ads',
  ],
  PRIME,
);
add(['Disney Plus'], at('https://www.disneyplus.com'));
add(['Apple TV', 'Apple TV Store', 'Apple TV Plus'], APPLE);
add(
  ['Google Play Movies'],
  at(
    'https://play.google.com/store/movies',
    'https://play.google.com/store/search?q={q}&c=movies&gl={CC}',
  ),
);
add(['YouTube', 'YouTube Free'], YOUTUBE);
add(['YouTube Premium'], at('https://www.youtube.com/premium'));
add(['Crunchyroll'], at('https://www.crunchyroll.com', 'https://www.crunchyroll.com/search?q={q}'));
add(['MUBI'], at('https://mubi.com'));
add(['Rakuten TV'], at('https://rakuten.tv'));
add(['Plex', 'Plex Channel'], at('https://watch.plex.tv'));
add(['Curiosity Stream'], at('https://curiositystream.com'));
add(['Shudder'], at('https://www.shudder.com'));
add(['Discovery+'], at('https://www.discoveryplus.com'));
add(['Viu'], at('https://www.viu.com'));

// United States and Canada
add(['Hulu'], at('https://www.hulu.com', 'https://www.hulu.com/search?q={q}'));
add(['HBO Max', 'Max Stream'], at('https://www.hbomax.com'));
add(
  ['Paramount Plus', 'Paramount Plus Premium', 'Paramount Plus Essential'],
  at('https://www.paramountplus.com'),
);
add(['Peacock', 'Peacock Premium'], at('https://www.peacocktv.com'));
add(['Tubi TV'], at('https://tubitv.com', 'https://tubitv.com/search/{q}'));
add(['Pluto TV'], at('https://pluto.tv'));
add(['MGM+'], at('https://www.mgmplus.com'));
add(['Starz'], at('https://www.starz.com'));
add(['AMC+', 'AMC Plus'], at('https://www.amcplus.com'));
add(['Acorn TV'], at('https://acorn.tv'));
add(
  ['Criterion Channel'],
  at('https://www.criterionchannel.com', 'https://www.criterionchannel.com/search?q={q}'),
);
add(['Kanopy'], at('https://www.kanopy.com'));
add(['Hoopla'], at('https://www.hoopladigital.com'));
add(['Philo'], at('https://www.philo.com'));
add(['fuboTV'], at('https://www.fubo.tv'));
add(['The Roku Channel'], at('https://therokuchannel.roku.com'));
add(['Crave'], at('https://www.crave.ca'));

// United Kingdom and Ireland
add(
  ['BBC iPlayer'],
  at('https://www.bbc.co.uk/iplayer', 'https://www.bbc.co.uk/iplayer/search?q={q}'),
);
add(['ITVX'], at('https://www.itv.com'));
add(['Channel 4'], at('https://www.channel4.com'));
add(['Now TV'], at('https://www.nowtv.com'));
add(['Sky Go', 'Sky'], at('https://www.sky.com'));
add(['Sky Store'], at('https://www.skystore.com'));
add(['BritBox'], at('https://www.britbox.com'));
add(['Curzon Home Cinema'], at('https://www.curzon.com'));
add(['BFI Player'], at('https://player.bfi.org.uk'));
add(['UKTV Play'], at('https://uktvplay.co.uk'));
add(['Hayu'], at('https://www.hayu.com'));

// Australia and New Zealand
add(['Stan'], at('https://www.stan.com.au'));
add(['BINGE'], at('https://binge.com.au'));
add(['Foxtel Now'], at('https://www.foxtel.com.au'));
add(['Fetch TV'], at('https://fetchtv.com.au'));
add(['7plus'], at('https://7plus.com.au'));
add(['9Now'], at('https://www.9now.com.au'));
add(['10'], at('https://10.com.au'));
add(['ABC iview'], at('https://iview.abc.net.au'));
add(['SBS On Demand'], at('https://www.sbs.com.au/ondemand'));
add(['TVNZ+'], at('https://www.tvnz.co.nz'));
add(['ThreeNow'], at('https://www.threenow.co.nz'));
add(['Neon TV'], at('https://www.neontv.co.nz'));

// India
add(['JioHotstar'], at('https://www.jiohotstar.com'));
add(['Disney+'], at('https://www.disneyplus.com'));
add(['Zee5'], at('https://www.zee5.com'));
add(['Sony Liv'], at('https://www.sonyliv.com'));
add(['Sun Nxt'], at('https://www.sunnxt.com'));
add(['Hoichoi'], at('https://www.hoichoi.tv'));
add(['MX Player'], at('https://www.mxplayer.in'));
add(['ShemarooMe'], at('https://www.shemaroome.com'));
add(['Hungama Play'], at('https://www.hungama.com'));
add(['ManoramaMax'], at('https://www.manoramamax.com'));
add(['aha'], at('https://www.aha.video'));
add(['Tata Play'], at('https://www.tataplay.com'));

// Europe
add(['Canal+'], at('https://www.canalplus.com'));
add(['SkyShowtime'], at('https://www.skyshowtime.com'));
add(['Viaplay'], at('https://viaplay.com'));
add(['SVT'], at('https://www.svtplay.se'));
add(['NRK TV'], at('https://tv.nrk.no'));
add(['DRTV'], at('https://www.dr.dk/drtv'));
add(['Yle Areena'], at('https://areena.yle.fi'));
add(['Ruutu'], at('https://www.ruutu.fi'));
add(['NPO Start'], at('https://npo.nl/start'));
add(['Videoland'], at('https://www.videoland.com'));
add(['NLZIET'], at('https://www.nlziet.nl'));
add(['RTL+'], at('https://plus.rtl.de'));
add(['Joyn'], at('https://www.joyn.de'));
add(['MagentaTV', 'Magenta TV'], at('https://www.magentatv.de'));
add(['ZDF'], at('https://www.zdf.de'));
add(['ARD Mediathek'], at('https://www.ardmediathek.de'));
add(['Netzkino'], at('https://www.netzkino.de'));
add(['Filmin'], at('https://www.filmin.es'));
add(['Movistar Plus+'], at('https://www.movistarplus.es'));
add(['rtve'], at('https://www.rtve.es'));
add(['Atres Player'], at('https://www.atresplayer.com'));
add(['Timvision'], at('https://www.timvision.it'));
add(['Rai Play'], at('https://www.raiplay.it'));
add(['Mediaset Infinity'], at('https://www.mediasetinfinity.it'));
add(['Pathé Thuis'], at('https://www.pathe-thuis.nl'));
add(['Arte'], at('https://www.arte.tv'));
add(['M6+'], at('https://www.m6plus.fr'));
add(['iciTouTV'], at('https://ici.tou.tv'));
add(['Play Suisse'], at('https://www.playsuisse.ch'));
add(['RTBF Auvio'], at('https://auvio.rtbf.be'));
add(['VRT MAX'], at('https://www.vrt.be/vrtmax'));
add(['TV 2 Play'], at('https://play.tv2.no'));
add(['Okko'], at('https://okko.tv'));
add(['Ivi'], at('https://www.ivi.ru'));
add(['Kinopoisk'], at('https://www.kinopoisk.ru'));

// Latin America
add(['Globoplay'], at('https://globoplay.globo.com'));
add(['Claro video'], at('https://www.clarovideo.com'));
add(['Looke'], at('https://www.looke.com.br'));
add(['DIRECTV GO'], at('https://www.directvgo.com'));
add(['VIX'], at('https://vix.com'));

// Asia and the Middle East
add(['U-NEXT'], at('https://video.unext.jp'));
add(['ABEMA'], at('https://abema.tv'));
add(['iQIYI'], at('https://www.iq.com'));
add(['WeTV'], at('https://wetv.vip'));
add(['TVING'], at('https://www.tving.com'));
add(['wavve'], at('https://www.wavve.com'));
add(['Watcha'], at('https://watcha.com'));
add(['Catchplay'], at('https://www.catchplay.com'));
add(['Rakuten Viki'], at('https://www.viki.com'));
add(['Kocowa'], at('https://www.kocowa.com'));
add(['Vidio'], at('https://www.vidio.com'));
add(['Shahid VIP'], at('https://shahid.mbc.net'));
add(['OSN+'], at('https://www.osnplus.com'));
add(['Exxen'], at('https://www.exxen.com'));

/** The table, for the tests (and for a script that checks every address still answers). */
export const WATCH_SERVICES: Readonly<Record<string, Service>> = SERVICES;

/** "Disney+" and "Disney Plus" alike: lower case, "+" as "plus", nothing but letters and digits. */
export function key(name: string): string {
  return name
    .toLowerCase()
    .replace(/\+/g, 'plus')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * A channel inside another service's store ("Paramount+ Amazon Channel", "AMC Plus Apple TV
 * channel"): it is watched in that store, so it leads there.
 */
function host(normalised: string): Service | undefined {
  if (normalised.endsWith('amazonchannel')) return PRIME;
  if (normalised.endsWith('appletvchannel')) return APPLE;
  return undefined;
}

/**
 * Where a chip for a service leads, for a title (its year helps where the search takes it, and the
 * country where the service has a shop in each): the service's own search, else its front page,
 * else nothing.
 */
export function watchLink(
  service: string,
  title: string,
  year?: number | null,
  country?: string | null,
): string | null {
  const normalised = key(service);
  const found = SERVICES[normalised] ?? host(normalised);
  if (!found) return null;
  if (!found.search) return found.home;
  const text = [title.trim().slice(0, 100), found.withYear && year ? year : '']
    .filter(Boolean)
    .join(' ');
  // Where the visitor is looking: the United States when no country is in play.
  const code = /^[A-Za-z]{2}$/.test(country ?? '') ? country! : 'US';
  return found.search
    .replace('{q}', encodeURIComponent(text))
    .replace('{cc}', code.toLowerCase())
    .replace('{CC}', code.toUpperCase());
}
