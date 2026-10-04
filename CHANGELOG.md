# Changelog

All notable changes to Rewatch are written down here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version numbers follow
[Semantic Versioning](https://semver.org/): a new feature raises the middle number, a fix
the last one, and a change that breaks something the first. How a release is cut is in
[CONTRIBUTING.md](CONTRIBUTING.md#releases).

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

[1.0.2]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/gauravxsuvo/Rewatch/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/gauravxsuvo/Rewatch/releases/tag/v1.0.0
