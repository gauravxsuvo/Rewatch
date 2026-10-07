# Changelog

All notable changes to Rewatch are written down here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version numbers follow
[Semantic Versioning](https://semver.org/): a new feature raises the middle number, a fix
the last one, and a change that breaks something the first. How a release is cut is in
[CONTRIBUTING.md](CONTRIBUTING.md#releases).

## [1.4.1] - 2026-10-07

### Fixed

- build the web app with four workers, so a busy build host does not crash it (#21) ([3f41e39](https://github.com/gauravxsuvo/Rewatch/commit/3f41e391d1d7bd641404fd9f20baea1801c8673f))

## [1.4.0] - 2026-10-07

Look for songs and artists beyond Rewatch, pick any country for where to watch, and send people to
the real service. Album covers load more reliably.

### Added

- **Songs and artists in the wider catalog.** The panel on Search that looks beyond Rewatch has
  Songs and Artists next to Films, Series & anime and Albums. A song is found by its title or its
  artist, and adding it adds its album. An artist's name lists their albums, studio albums first,
  oldest first. Put the artist in a song search ("karma police radiohead") to find the right one:
  the source does not say which recording of a famous title is the famous one.
- **Every country for where to watch, with a search.** The country list has every country, the ones
  where the title is on offer come first, and a search box finds a country by its name, by what
  people call it ("UK", "Holland", "Ivory Coast") or by its code. Arrow keys, Enter and Escape work
  from the box. A country with no offers says how many countries the title is on offer in.
- **A mark for each music service.** The where-to-listen buttons show a small mark beside the name
  of each service.

### Changed

- **A streaming service opens on the service.** A chip in where to watch used to open the data
  provider's page for the whole title. It now opens the service itself, at a search for the title
  where the service has one (Netflix, Prime Video, Hulu, YouTube, Apple TV, Google Play and a few
  more) and at its front page otherwise. A service we do not know is shown without a link.
- **No data source is named on the site.** The "Streaming data from" line under where to watch is
  gone. The Terms and the Privacy Policy now say where the information comes from, and their date
  is October 7, 2026.
- Albums found by title no longer have songs mixed in. Songs have their own tab.

### Fixed

- **Album covers that never showed.** Covers come through slow redirects, and one slow first look
  left the lettered cover in place for good. A cover is now asked for again, the lettered cover
  shows while it waits, and the picture fades in. An album with no cover on file ends on the
  lettered cover, with no broken image on the way.

### Upgrading

- No migration and nothing to set. Pictures the site has already fetched are kept for a week
  instead of four hours.

## [1.3.0] - 2026-10-07

Filter by language, age rating and explicit lyrics, see where a film or an album can be watched or
heard, and find songs and artists from search.

### Added

- **Language, age rating and lyrics filters.** Browse, and the Films and series and Songs tabs of
  Search, have a Language menu and a Rating menu. Pick several age ratings at once; R also holds
  TV-MA. The Rating menu also has a Lyrics choice for explicit or clean songs and albums. Films,
  series and albums show their rating or an explicit badge, and explicit songs get an "E" in a
  tracklist. A work with no known rating is left out when you filter by age, so a filter never
  promises more than it knows.
- **Where to watch and listen.** A work's page has a card. For films and series it lists where to
  stream, rent or buy in your country, with a country picker. For anime it links to the services
  that stream it. For albums and songs it links straight to Apple Music and Deezer, and to
  Spotify and others where they can be found; the rest are search links, labelled as searches.
  It is not a promise that a title is there, and the card says so. It shows a short credit to
  JustWatch, which TMDB's terms ask for.
- **Songs and artists in search.** Search has Songs and Artists groups, and music is found by the
  name of its artist. Press Enter in the search box to open "See all results". One letter is
  enough to search.
- **A brand page.** `/brand` holds the logo kit, colours, type and voice, with files to download.
  It is not linked anywhere; search for it or open the link. In the kit the logo is the name,
  "rewatch.", and the two-poster mark is the favicon and app icon.

### Changed

- Albums and songs remember their barcode and ISRC from MusicBrainz, which is how a service finds
  exactly the same work.

### Upgrading

- A migration (0019) runs when the API starts.
- Works imported before this release have no rating, language or lyrics marking until they are
  refreshed. Run `npm run db:backfill-facts` once (add `-- --codes` for barcodes and ISRCs). New
  imports and the monthly refresh fill them in by themselves.
- Optional settings for more direct music links: `SPOTIFY_CLIENT_ID` with
  `SPOTIFY_CLIENT_SECRET`, and `SONGLINK_API_KEY`. Nothing breaks without them. See
  ENVIRONMENT.md.

## [1.2.3] - 2026-10-05

Log out, like, save, vote and the other one-click buttons work again.

### Fixed

- **Buttons that only send a click did nothing.** Log out, like (activity, review, list, comment),
  save a list, vote, pin and lock a discussion, accept a follow request, resend the verification
  email and cancel an import all send a request with nothing in it. On the way to the API such a
  request now arrives as an empty body with no content type, which the API refused with "415
  Unsupported Media Type". Log out looked like it did nothing: the page reloaded and you stayed
  signed in. The API now lets an empty body through. A body with bytes and no content type, and
  a content type it does not read (including `text/plain`), are still refused as before.

## [1.2.2] - 2026-10-05

Profile pictures show up again when uploads are served from the CDN, and new pictures take about
a third less space.

### Fixed

- **Profile pictures on the CDN.** A picture served from `cdn.rewatch.cc` was sent through the
  image optimiser, which refuses a host it was not told about, so every avatar showed as initials.
  Only catalog photos (films, series, albums, people) go through the optimiser now; a profile
  picture is shown as it is.

### Changed

- **Smaller pictures.** A new avatar is saved at 384 by 384 (sharp at the 144 pixels it is shown
  at, even on a sharp screen) and a new banner at the same size as before, both at WebP quality 75. That is about 12 KB and 42 KB instead of 24 KB and 58 KB, so pages with many faces load
  faster. Pictures already saved are left as they are.

## [1.2.1] - 2026-10-05

Opening Rewatch from a link in Instagram or WhatsApp now works for signing up and logging in,
and profile pictures and banners can come from a CDN.

### Fixed

- **A link opened over plain `http://` no longer breaks sign-up.** A link typed without
  `https://` opened the site as an insecure page, and signing up or logging in from it said
  "Request origin not allowed". Such a link now goes to the https site, and if a page is ever
  opened some other way the message says to open https://rewatch.cc instead of repeating the
  API's wording.

### Added

- **Uploads can be served from a CDN.** Set `S3_CDN_URL` and profile pictures and banners are
  kept in the folder the CDN serves (`S3_CDN_KEY_PREFIX`, default `public/`) and linked on its
  address, which takes that load off the API. Nothing changes until it is set, links made before
  keep working, and a preview deployment ignores it. The steps, in order, are in DEPLOY.md.

### Changed

- **Uploaded pictures are cached for a day, not a year,** so a picture that was deleted cannot
  be served from a cache for long. A replaced picture is a new address and never shows stale.

## [1.2.0] - 2026-10-05

Profiles and reviews travel: share them as pictures for Stories and Status, and links to
Rewatch now preview with the right cover, banner and stars. Add your socials, crop your photos,
and enjoy calmer dropdowns and cover art on every song.

### Added

- **Share your profile.** A Share button on every profile makes a 9:16 picture for Instagram
  Stories and WhatsApp status: your picture, name, link, titles, hours and rewatches, and your
  favourite films with their covers, in three looks (Night, Paper, Ember). On a phone it opens
  the share sheet; on a laptop you can save the picture or copy the link. It only shows what
  the person looking can already see on your profile.
- **Share a review.** A Share button on every review makes a 9:16 picture for Stories: the
  cover, the title, the stars, the start of the review and who wrote it. A review with spoilers
  never prints its text.
- **Link previews.** Sharing a link to Rewatch now shows a picture. A profile shows the person's
  banner, picture, numbers and favourites. A review shows the work, the stars and the start of
  the text over its writer's banner. A film, series, season, episode, album or song shows its
  cover with the title, genres and rating. Lists, actors and artists have one too, and every
  other page shows the site's. Previews show only what anyone may see, so a private profile
  shows just a name and a picture.
- **Socials.** Add your Instagram, X, Threads, TikTok, YouTube, Twitch, Bluesky, Mastodon,
  Letterboxd, Spotify, Last.fm, Facebook, LinkedIn or GitHub in Settings, Profile, as a username
  or a pasted link. They show on a new Socials tab on your profile.
- **Crop before you upload.** Choosing a profile picture or a banner opens a crop step: drag to
  move, zoom with the slider, the wheel or two fingers.
- **A new look for dropdowns.** One styled dropdown replaces the browser's own on the status
  picker, the privacy settings, the spoiler scope, the import and the admin forms.

### Changed

- The filters on a profile (activity, diary, ratings, reviews, backlog, lists and stats) are
  dropdowns, like the ones on Browse, instead of rows of chips.
- A profile picture can weigh up to 1 MB and a banner up to 2 MB (it was 5 MB for both). The
  crop step shrinks a photo to fit, so large photos are still fine to pick.
- A new logo: two posters, one just behind the other, with a small cue dot. It is the browser
  icon, the home screen icon and the mark in the side navigation.

### Fixed

- Saving the profile form with the website left empty no longer says "Invalid input: expected
  string, received null". The same went for clearing the display name, bio, pronouns or location.
- Songs and tracklists have cover art. Each track shows its album's cover on its own page, in
  tracklists, diaries and lists. Tracks added earlier are filled in by the update.
- The filter sheet on a phone no longer sits behind the bottom navigation.

## [1.1.0] - 2026-10-05

Rewatch learns your taste, helps you find what to watch next, and gets a new shape: a side
navigation, a notification panel, calmer filters, loading skeletons and a Letterboxd import.

### Added

- **Taste.** A Taste DNA on `/@you/taste`: the genres, directors, actors, artists and decades
  that make up what you rate, worked out from evidence so a few ratings never read as a pattern.
  A Taste Match between two people on `/@you/match`, with the reasons, and **People with your
  taste** on `/people`.
- **For you and moods.** Picks made for you, each with the reasons behind it ("Because you
  watch Science Fiction", "Loved by people with your taste"), which you can hide. Mood pages
  (feel-good, cozy, tense and more) filled from genres and from what people who have seen a work
  say about it.
- **Discussions.** Start a conversation about any film, series, season, episode, album, track
  or person. Replies, up-votes, pins and locks, spoiler protection, a Community page, and the
  same moderation as reviews.
- **A side navigation.** Home, Explore, Browse, Moods and Community, then Notifications, For
  you, People, Diary, Backlog and Lists, in a rail down the left (a bar along the bottom on a
  phone). Search and your account are in the top bar; Settings, the light and dark switch and
  Log out are under More.
- **Notifications in a panel** that slides out from the side navigation, with All and Unread,
  "Mark all as read" and a live unread count.
- **Import from Letterboxd** (Settings, Import). Drop in your export (the ZIP, or its CSV files)
  and your ratings, diary entries with their real dates, watched films, watchlist, likes and
  reviews come over. Films Rewatch does not have yet are found and added for you. What you
  already have is kept, nothing is announced to your followers, and the import runs in the
  background with progress you can leave and come back to. Films it cannot find are listed.
- **Finding what is missing.** When a search finds little, the wider catalog is searched for you
  and **Add and open** brings a title in and takes you to it. A song is offered as the album it
  is on. A new site now opens with about 270 well-known titles instead of 55.
- **Loading skeletons** on most pages, so a slow page shows its shape at once.

### Changed

- **Browse filters** are three menus (Order, Decade, Genre) instead of rows of chips, and the
  genres are grouped into format, genre and release type.
- **Explore** opens on a "Start with these" shelf of catalog titles while nobody has rated or
  logged anything, instead of empty shelves.
- **One icon set** across the interface, and the arrows and stars that were text are icons too.
- **Wording.** Interface text, emails and docs no longer use em dashes, and read in plainer
  sentences.
- The site no longer names the film, anime and music databases it draws on, and no longer links
  to the source repository.

### Database

- Migrations `0013` to `0016` add the tables and indexes for taste, recommendations and moods,
  discussions and imports. They only add; nothing existing is changed or removed. They run when
  the API starts.

### Known limits

- A film whose title differs a lot between Letterboxd and the film database (a translated title,
  an alternative cut) can be "not found" in an import; the list afterwards links to a search.
- Letterboxd lists, comments and tags are not imported.
- A first import of a large history fetches most films one by one, so a thousand films take
  the better part of half an hour. It carries on in the background.

## [1.0.2] - 2026-10-04

### Fixed

- **api:** a feed only ever probes the people the viewer follows (#10) ([901c2a9](https://github.com/gauravxsuvo/Rewatch/commit/901c2a990bfa8ee89a5ab0ecc47fa8b90d412c1a))
- **api:** say why email does not arrive, forgive pasted quotes, and quiet the health checks (#9) ([a3d3e73](https://github.com/gauravxsuvo/Rewatch/commit/a3d3e7336194314ffbb3b1025bf62229a7ac212c))

## [1.0.1] - 2026-10-04

### Fixed

- **api:** run on PostgreSQL 16, the version the hosting platform offers (#8) ([9de4e87](https://github.com/gauravxsuvo/Rewatch/commit/9de4e87393bc6ad9adfc1a26cb61a80d69744430))

## [1.0.0] - 2026-10-04

The first public release of Rewatch: a place to keep your taste in films, series, anime and
music, and to find the people who share it.

### Added

- **Accounts.** Sign up with an email address (you must be 16 or older and accept the Terms and
  Privacy Policy), verify it, log in, reset a password, change your email or password, see and
  end your sessions, deactivate or delete your account (30 days' grace, then erased).
- **One catalog** of films, series (with seasons and episodes), anime and albums (with tracks),
  fed by TMDB, AniList and MusicBrainz. Search for something we do not have and add it from the
  source in a few seconds.
- **Tracking.** Mark things watched or listened to, rate them in half stars, like them, follow a
  series season by season, keep a dated diary (with rewatches and notes) and a backlog.
- **Reviews and comments** with spoiler protection decided by the server: a review that spoils
  something you have not got to yet is sent without its text.
- **Lists and collections**, ranked or not, with notes and covers; like, save and comment.
- **Profiles and privacy.** A public page at `rewatch.cc/@you` with favourites, activity, diary,
  ratings, lists and reviews, each section public, followers-only or private; private accounts,
  follow requests, block and mute.
- **An activity feed** of the people you follow, and **notifications** for follows, likes,
  comments, replies and mentions.
- **Search and Explore.** Search everything at once (`⌘K`), browse by kind, genre, decade and
  sort, and Explore shelves that fill up as people use the site.
- **Statistics.** Personal numbers on the Stats tab of every profile with a visible diary:
  titles and hours by year and month, ratings, decades, and your top genres, directors, actors,
  artists and more.
- **Moderation and safety.** Report a review, comment, list or profile; moderators work a queue
  with a case page, decisions that tell the person affected, and an append-only log.
- **Legal and community pages:** Terms, Privacy Policy, Cookies, Community Guidelines, Contact.
- **Running it.** Docker images for the API (which also runs the background worker) and the web
  app, uploads in S3-compatible storage, migrations applied on start, `ADMIN_EMAILS` to name the
  first admins, `CATALOG_BOOTSTRAP` to load a starter set of well-known titles, a GitHub CI
  pipeline and a one-click release workflow.

### Known limits

- Explore is empty until people have logged something; Browse and search show the whole catalog.
- Rate limits are kept in memory, so the API runs as one instance for now.
- Sign-in is by email and password only; there is no data export yet (write to support).

[1.4.1]: https://github.com/gauravxsuvo/Rewatch/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/gauravxsuvo/Rewatch/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/gauravxsuvo/Rewatch/compare/v1.2.3...v1.3.0
[1.2.3]: https://github.com/gauravxsuvo/Rewatch/compare/v1.2.2...v1.2.3
[1.2.2]: https://github.com/gauravxsuvo/Rewatch/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/gauravxsuvo/Rewatch/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/gauravxsuvo/Rewatch/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/gauravxsuvo/Rewatch/releases/tag/v1.0.0
