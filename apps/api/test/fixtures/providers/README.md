# Provider response samples

JSON bodies in the exact shape returned by each provider's API, trimmed to the
fields Rewatch reads (and to a few cast members / episodes / tracks). They exercise
the normalisers and the importer without network access.

Identifiers that link to the fixture catalog (TMDB/IMDb/AniList/MAL ids, the
Radiohead MBID) are real, so cross-provider deduplication is tested against real
data. Other ids (people, staff, tracks, releases) and image paths are
illustrative.

| File                             | Endpoint                                                            |
| -------------------------------- | ------------------------------------------------------------------- |
| `tmdb-movie-157336.json`         | `GET /3/movie/157336?append_to_response=credits,external_ids`       |
| `tmdb-tv-30991.json`             | `GET /3/tv/30991?append_to_response=credits,external_ids`           |
| `tmdb-tv-30991-season-0.json`    | `GET /3/tv/30991/season/0`                                          |
| `tmdb-tv-30991-season-1.json`    | `GET /3/tv/30991/season/1`                                          |
| `anilist-1.json`                 | `POST /` (GraphQL `Media(id: 1, type: ANIME)`)                      |
| `anilist-199.json`               | `POST /` (GraphQL `Media(id: 199, type: ANIME)`)                    |
| `musicbrainz-release-group.json` | `GET /ws/2/release-group/{mbid}?inc=artist-credits+releases+genres` |
| `musicbrainz-release.json`       | `GET /ws/2/release/{mbid}?inc=recordings+artist-credits`            |
