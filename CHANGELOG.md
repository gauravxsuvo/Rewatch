# Changelog

All notable changes to Rewatch are written down here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version numbers follow
[Semantic Versioning](https://semver.org/): a new feature raises the middle number, a fix
the last one, and a change that breaks something the first. How a release is cut is in
[CONTRIBUTING.md](CONTRIBUTING.md#releases).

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

[1.1.0]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/gauravxsuvo/Rewatch/releases/tag/v1.0.0
