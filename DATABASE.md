# Rewatch: Database Design

PostgreSQL is the system of record (16 or newer; developed and tested on 18, and on 16 in CI). This document is the target schema; each table is tagged with the phase that introduces it. Status column: ✅ implemented · ⏳ designed.

The implemented source of truth is `apps/api/src/db/schema/*.ts` (Drizzle) and the SQL migrations in `apps/api/drizzle/`. This document explains _why_.

---

## 1. Conventions

| Topic         | Convention                                                                                                                                                                                                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Naming        | `snake_case`, plural table names, `<table>_<cols>_idx` / `_key` / `_check`                                                                                                                                                                                                 |
| Primary keys  | `uuid DEFAULT uuidv7()` for entities. Join tables use composite PKs. Small lookup tables use natural text keys (`media_kinds.code`) or `smallint` identity.                                                                                                                |
| Timestamps    | `timestamptz`. `created_at DEFAULT now()`, `updated_at` maintained by trigger `set_updated_at()`                                                                                                                                                                           |
| Soft deletion | `deleted_at timestamptz` on user-generated content (users, reviews, lists, comments, discussions). Partial indexes `WHERE deleted_at IS NULL`. Hard deletion by purge jobs where privacy requires.                                                                         |
| Enums         | `text` + `CHECK (col IN (...))` (ADR-015)                                                                                                                                                                                                                                  |
| Polymorphism  | exclusive arcs (`num_nonnulls(a_id, b_id) = 1`) for integrity-critical relations; `(entity_type, entity_id)` for durable logs (ADR-017)                                                                                                                                    |
| Text limits   | Every user-supplied text column has a `CHECK (char_length(col) <= N)`                                                                                                                                                                                                      |
| Counters      | Denormalised in stats tables / counter columns, updated in the same transaction as the source change (or by batch jobs at scale) and reconciled nightly                                                                                                                    |
| Ordering      | `position text COLLATE "C"` fractional keys (ADR-016)                                                                                                                                                                                                                      |
| Ratings       | `smallint CHECK (rating BETWEEN 1 AND 100)`; UI uses steps of 10 (½★) (ADR-008)                                                                                                                                                                                            |
| Cascades      | `ON DELETE CASCADE` from owner → owned rows (user → their likes/follows/etc.). `ON DELETE SET NULL` for optional references that must survive (e.g. `reviews.diary_entry_id`). `RESTRICT` for catalog rows referenced by user data (media are merged/hidden, not deleted). |

### Extensions

`citext` (case-insensitive emails), `pg_trgm` (fuzzy search), `unaccent` (accent-insensitive search). `uuidv7()` is built into PG18; the baseline migration creates an equivalent on older servers.

### Shared functions ✅ (Phase 1)

- `set_updated_at()`: `BEFORE UPDATE` trigger function setting `NEW.updated_at = now()`.
- `immutable_unaccent(text)` ✅, IMMUTABLE wrapper so `unaccent` can be used in generated columns / indexes (migration `0002_catalog.sql`).
- `media_validate_hierarchy()` ✅, trigger function enforcing the media hierarchy (see `media`).

---

## 2. Identity & Auth (Phase 2) ✅

Source: `apps/api/src/db/schema/auth.ts`, migration `0001_auth.sql`.

### `users` ✅

| column                  | type                           | notes                                                                                                      |
| ----------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| id                      | uuid PK                        | uuidv7                                                                                                     |
| username                | text NOT NULL                  | `CHECK (username ~ '^[a-z0-9_]{3,30}$')`: lowercase canonical, so unique = case-insensitive                |
| email                   | citext NOT NULL                | `CHECK` length ≤ 254 and contains `@`                                                                      |
| email_verified_at       | timestamptz                    |                                                                                                            |
| role                    | text NOT NULL DEFAULT 'user'   | `user · moderator · admin`                                                                                 |
| status                  | text NOT NULL DEFAULT 'active' | `active · suspended · banned · deactivated`                                                                |
| suspended_until         | timestamptz                    | required when `suspended`; may persist on `deactivated` (see below); never on active/banned                |
| deletion_requested_at   | timestamptz                    | only while `deactivated` (CHECK); purge job erases after 30 days                                           |
| last_active_at          | timestamptz                    | coarse (updated at most hourly)                                                                            |
| terms_accepted_at       | timestamptz                    | when the person accepted the Terms and Privacy Policy at signup (NULL for accounts older than Release 1.0) |
| terms_version           | text                           | which version (the date in `TERMS_VERSION`)                                                                |
| created_at / updated_at | timestamptz                    | `updated_at` by trigger                                                                                    |

Indexes: `users_username_key UNIQUE (username)`, `users_email_key UNIQUE (email)`, `users_deletion_requested_at_idx (deletion_requested_at) WHERE deletion_requested_at IS NOT NULL`.

**Suspension vs deactivation.** Deactivating keeps `suspended_until`; reactivation (signing in) restores `suspended` if it has not elapsed, so deactivate→reactivate cannot be used to escape a suspension. An elapsed suspension is treated as `active` at read time.

### `password_credentials` ✅

`user_id uuid PK → users ON DELETE CASCADE`, `password_hash text NOT NULL` (Argon2id PHC string; re-hashed on login when parameters change), `created_at`, `updated_at` (trigger).

### `user_identities` ⏳ (future OAuth)

`id`, `user_id → users CASCADE`, `provider text`, `provider_subject text`, `email citext`, `created_at`; `UNIQUE (provider, provider_subject)`. Not created yet: adding OAuth is purely additive.

### `sessions` ✅

| column       | type                 | notes                                                     |
| ------------ | -------------------- | --------------------------------------------------------- |
| id           | uuid PK              |                                                           |
| user_id      | uuid → users CASCADE |                                                           |
| token_hash   | bytea NOT NULL       | SHA-256 of the token, `UNIQUE`, `CHECK octet_length = 32` |
| client       | text NOT NULL        | `web · native`                                            |
| created_at   | timestamptz          |                                                           |
| last_used_at | timestamptz NOT NULL | sliding idle expiry (30 d); touched at most every 5 min   |
| expires_at   | timestamptz NOT NULL | absolute expiry (180 d), computed by the DB clock         |
| revoked_at   | timestamptz          |                                                           |
| ip           | inet                 | at creation (API shows it coarsened)                      |
| user_agent   | text                 | ≤ 512 chars                                               |

Indexes: `sessions_token_hash_key UNIQUE`, `sessions_user_id_active_idx (user_id) WHERE revoked_at IS NULL`, `sessions_expires_at_idx`. At most 50 live sessions per user (oldest revoked on login).

### `auth_tokens` ✅

Single-use emailed tokens for `verify_email · reset_password · change_email`.
`id`, `user_id → users CASCADE`, `purpose` (CHECK), `token_hash bytea UNIQUE` (32 bytes), **`email citext NOT NULL`**: the address the link was sent to (current email, or the requested new one for `change_email`), `expires_at` (DB clock), `consumed_at`, `created_at`. Indexes: `(user_id, purpose) WHERE consumed_at IS NULL`, `(expires_at)`.

Binding tokens to the recipient address means verify/reset links die automatically when the email changes. Tokens are minted by the worker when the email is sent; plaintext tokens exist only in the email. Consumption is a single atomic `UPDATE … WHERE consumed_at IS NULL AND expires_at > now() RETURNING`.

### `auth_throttle` ✅

`key text PK` (≤ 400 chars), `failures int > 0`, `last_failure_at`, `blocked_until`. Keys: `login:<identifier>|<ip>` (threshold 5), `login:<identifier>` (threshold 20), `reauth:<user_id>` (threshold 5). Block = 30 s · 2^(failures − threshold), capped at 15 min; counters reset after 1 h without failures. Keyed by the typed identifier, not the account, so behaviour is identical for unknown accounts. Index `(last_failure_at)` for cleanup.

### `audit_log` ✅

`id`, `actor_id uuid NULL → users SET NULL`, `action text` (`CHECK action ~ '^[a-z_]+.[a-z_.]+$'`, e.g. `auth.login`, `account.deletion_requested`), `entity_type text`, `entity_id uuid`, `ip inet`, `metadata jsonb DEFAULT '{}'`, `created_at`. Indexes `(actor_id, created_at DESC)`, `(entity_type, entity_id, created_at DESC)`. Append-only; partition by month at scale. When an account is purged its own `auth.*`/`account.*` history (which holds IPs) is erased and a single anonymous `account.purged` row remains.

### Job queue (`pgboss` schema) ✅

Owned and migrated by pg-boss (installed by `npm run db:migrate`, never at app start). Queues: `auth.mail` (6 retries, backoff), `account.purge` (daily 03:17 UTC), `auth.cleanup` (hourly). Jobs are enqueued in the same transaction as the change that causes them.

---

## 3. Catalog (Phase 3) ✅

Source: `apps/api/src/db/schema/catalog.ts`, migration `0002_catalog.sql` (tables generated; function, trigger and seed rows hand-written). The catalog is written **only** by the importer (`modules/catalog-import/importer.ts`).

### `media_kinds` ✅ (lookup, seeded)

| column                              | notes                                                                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| code text PK                        | `film · series · season · episode · album · track` (future `book · game · podcast · podcast_episode`)      |
| label, label_plural                 | display                                                                                                    |
| parent_kind text → media_kinds NULL | required parent kind for hierarchy validation                                                              |
| addressed_by                        | `slug` (own page: film, series, album, track) · `position` (season, episode, addressed under the parent)   |
| is_top_level bool                   | listed in catalog browse (film, series, album)                                                             |
| allowed_statuses text[]             | film `{completed}`, series/season `{in_progress,completed,paused,dropped}`, others `{completed}` (Phase 5) |
| tracks_progress bool                | series/season: progress derived from children                                                              |
| consumption_verb, sort_order        | `watch · listen · read · play`; display order                                                              |

### `media` ✅

As designed, with these implementation details:

- `slug` is set for **slug-addressed kinds, including tracks** (`/track/reckoner`), and NULL for seasons/episodes. Unique per kind: `media_kind_slug_key (kind, slug) WHERE slug IS NOT NULL`. Slugs are assigned once on creation and never change (stable URLs): `title`, then `title-year` (films/series) or `title-artist[-year]` (albums/tracks), then a numeric suffix. Titles with nothing sluggable (e.g. only CJK) get `<kind>-<year>`.
- Trigger `media_validate_hierarchy` (BEFORE INSERT/UPDATE OF kind, parent_id, slug, disc_number): parent kind must equal `media_kinds.parent_kind`; top-level kinds have no parent; slug present exactly for slug-addressed kinds; disc numbers only on tracks; `kind` is immutable.
- `media_children_key`: `UNIQUE (parent_id, coalesce(disc_number, 1), position) WHERE parent_id IS NOT NULL` (no duplicate S1E1; also the children listing order). `CHECK ((parent_id IS NULL) = (position IS NULL))`, `position >= 0` (season 0 = specials).
- `search_vector` GENERATED: weighted `title` (A) + `original_title` (B), `simple` config over `immutable_unaccent`. GIN indexes on it and on `immutable_unaccent(lower(title)) gin_trgm_ops`.
- `media_catalog_idx (kind, coalesce(release_date, make_date(release_year,1,1), '0001-01-01') DESC, id DESC) WHERE parent_id IS NULL AND merged_into_id IS NULL`: the browse order (same expression as `RELEASE_SORT` in `modules/media`).
- `media_refresh_idx (metadata_refreshed_at) WHERE parent_id IS NULL` drives the refresh job.
- `attributes jsonb` holds only strings/numbers/booleans (`network`, `albumType`); merged (never replaced) on re-import.
- `parent_id` is `ON DELETE RESTRICT` (raises `23001 restrict_violation`): catalog rows are merged/hidden, not deleted.

### `genres` ✅ / `media_genres` ✅

Seeded vocabulary: 18 screen genres, 19 music genres and 10 formats (`anime`, `animation`, `documentary`, `short`, `miniseries`, `soundtrack`, `ep`, `single`, `live`, `compilation`). Provider vocabularies are mapped onto it (`genre-map.ts`); unknown genres are dropped. `media_genres.weight` keeps the provider's order (first = 1.0, then −0.1 each, min 0.1); `source` lets a re-import replace only its own rows.

### `people` ✅ / `media_credits` ✅

As designed. `media_credits` has a `source` column (re-imports replace only their own credits) and `UNIQUE (media_id, person_id, role, coalesce(character_name,''), source)`; reads de-duplicate across sources. A person's `domain` (`music` vs `screen`, which decides `/artist` vs `/person`) is derived from whether most of their credited works are albums/tracks.

### `media_relations` ✅

As designed, plus `source`. PK `(from_media_id, type, to_media_id)`; read in both directions (an incoming `sequel_of` is shown as "Sequel").

### `external_ids` ✅

`namespace` (`tmdb:movie`, `tmdb:tv`, `tmdb:season`, `tmdb:episode`, `tmdb:person`, `imdb`, `anilist`, `anilist:staff`, `anilist:studio`, `mal`, `musicbrainz:release-group`, `musicbrainz:track`, `musicbrainz:artist`, `fixture:<kind>` …), `external_id`, exclusive arc media/person, unique per namespace separately for media and people.

### `provider_fetches` ✅

Raw responses (≤ 512 KB, credentials never recorded) with `provider`, `request_key`, `status`, `payload`, `fetched_at`; pruned after 7 days by `catalog.refresh`.

### Import identity rules

The importer resolves an incoming work, in order: (1) any shared external id (same kind; merged rows resolve to their target); (2) for children, the same position under the same parent; (3) for top-level works, a **unique** match on kind + normalised title/original title + release year ±1 among works with no id from the incoming provider (ambiguous → new row). People: external ids, then someone already credited **on the same work** under the same normalised name. Imports take transaction-scoped advisory locks on every external id involved (sorted), and retry on unique violations, so concurrent imports converge on one row.

---

## 4. Profiles & Social Graph (Phase 4) ✅

Source: `apps/api/src/db/schema/social.ts`, migration `0003_social.sql`.

### `user_profiles` ✅

`user_id PK → users CASCADE`, `display_name` (≤50), `bio` (≤500), `pronouns` (≤30), `location` (≤60), `website_url` (≤200, `^https?://`), `socials` (jsonb object, `{ "instagram": "maya" }`: usernames by place, checked by `user_profiles_socials_check`; the link is built from the username when read, never stored; migration `0018_profile_socials`), `avatar_key`, `banner_key`, `updated_at` (trigger). A missing row means "all empty".

### `user_settings` ✅

`user_id PK`; `profile_visibility`, `favourites_visibility`, `activity_visibility`, `diary_visibility`, `ratings_visibility`, `backlog_visibility` (`public · followers · private`); `default_list_visibility` (`public · unlisted · private`); `require_follow_approval`; `show_spoilers` (`never · progress · always`); `updated_at`. A missing row means defaults (everything public, no approval, spoilers by progress). **A private account (`require_follow_approval`) caps every `public` section at `followers`.**

### `profile_favourites` ✅

As designed. Category rules (enforced by the service): film → film, series → series, anime → film/series with the `anime` format, album → album, track → track, artist → a person. `media_id`/`person_id` are `RESTRICT` (catalog rows are never deleted).

### `follows` ✅ / `blocks` ✅ / `mutes` ✅

As designed. Every follow/unfollow/approve/block between two users takes a transaction-scoped advisory lock on the unordered pair, so a follow can never slip in beside a concurrent block. Blocking deletes follows in both directions in the same transaction. A follow reads the target's `user_settings` row `FOR SHARE`, so switching approval off (which accepts all pending requests) cannot leave a request stranded.

### `user_stats` ✅

`user_id PK`, `followers_count`, `following_count` (≥ 0), accepted follows only. Updated in the same transaction as the edge change (atomic upserts); purging accounts subtracts their edges from other users' counters; the `social.reconcile` job (daily 03:41 UTC) recomputes and repairs drift. Counts include deactivated accounts' follows (lists hide those accounts): see plan.md Known Issues. Later phases add per-kind counts.

### `uploads` ✅

`id`, `owner_id → users CASCADE`, `purpose (avatar · banner)`, `storage_key` (unique, `<folder>/<uuid>.webp`), `content_type`, `bytes`, `width`, `height`, `created_at`. Only keys present here are served. Replaced/removed images and purged accounts' files are deleted from storage after the transaction commits.

---

## 5. Tracking (Phase 5) ✅

Source: `apps/api/src/db/schema/tracking.ts`, migration `0004_tracking.sql` (the column collation and the triggers are hand-written).

### `user_media` ✅, a user's current relationship with one work

PK `(user_id → users CASCADE, media_id → media RESTRICT)`.

| column                                 | notes                                                                                                                                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| status text NULL                       | `in_progress · completed · paused · dropped`; trigger `user_media_validate_status` checks it against `media_kinds.allowed_statuses` (film, episode, album, track: only `completed`) |
| rating smallint NULL                   | 1–100 in the database; the API accepts 10…100 in steps of 10 (half-stars)                                                                                                           |
| liked bool                             | default false                                                                                                                                                                       |
| completion_count int                   | max(diary entries, 1 while completed); recomputed when the status enters or leaves `completed` and whenever the diary changes                                                       |
| progress_count int                     | series / season: aired episodes watched (specials, season 0, do not count towards a series); kept by the roll-up, repaired by reconcile                                             |
| first_completed_on / last_completed_on | min / max of the diary entries' dates                                                                                                                                               |
| rated_at, status_changed_at            | move only when the rating / status actually changes                                                                                                                                 |
| created_at / updated_at                | `updated_at` by trigger                                                                                                                                                             |

Checks: not empty (`status IS NOT NULL OR rating IS NOT NULL OR liked`: empty rows are deleted), `rated_at` set exactly when `rating` is, `status_changed_at` set exactly when `status` is, counts ≥ 0. Indexes: `(media_id)`, `(user_id, updated_at DESC)`, and two partial indexes on rated rows for the ratings page: `(user_id, rated_at DESC, media_id DESC)` and `(user_id, rating DESC, rated_at DESC, media_id DESC)`.

**Series and seasons** have a row of their own, and so does every episode watched. The roll-up (ADR-025): after an episode changes, its season and series are recomputed from the episodes, all aired episodes watched → `completed`; was completed but no longer is → `in_progress` (or no status if nothing is left); some watched while not started / paused / dropped → `in_progress`; a status the user chose is otherwise kept. Setting a container to `completed` marks every aired episode; clearing it unmarks them (their ratings and likes stay).

### `diary_entries` ✅, each occasion of watching or listening

`id`, `user_id → users CASCADE`, `media_id → media RESTRICT`, `consumed_on date NOT NULL` (≥ 1900-01-01; the API defaults to today in UTC and refuses dates more than a day ahead), `is_repeat bool`, `rating smallint NULL` (the rating at that time), `liked bool`, `note text` (1–500), `source text` (`manual · import · scrobble`), timestamps. Indexes: `(user_id, consumed_on DESC, id DESC)` (the diary order), `(user_id, media_id, consumed_on)`, `(media_id, created_at DESC)`. Partition by hash(user_id) at scale. Entries are history: clearing a status or rating never deletes them.

### `backlog_items` ✅, ordered intent ("want to watch / listen")

PK `(user_id, media_id)`, `position text COLLATE "C"` (a fractional-index key, ADR-016: base-62 digits in ASCII order, no trailing zero digit, `^[0-9A-Za-z]{1,64}$`), `note` (1–280), `added_at`. Indexes: `(user_id, position)`, `(user_id, added_at DESC, media_id DESC)`, `(media_id)`. Only films, series, albums and tracks can be queued (service), at most 2,000 per user. Appending or prepending grows a key by one digit per ~60 inserts; inserting into the same gap again and again by one digit per ~5, when a key would pass 40 characters the whole backlog is renumbered with evenly spaced keys (`evenKeys`). Removed automatically when the work is completed or started (service).

### `media_stats` ✅

`media_id PK → media CASCADE`, `rating_count`, `rating_sum bigint`, `rating_histogram int[10]` (index 0 = half a star), `completed_count`, `in_progress_count`, `backlog_count`, `like_count` (all ≥ 0), `updated_at`. `review_count` was added in Phase 6 (see § 6); list and favourite counts and the popularity / trending scores are added by their phases. Every account counts, whatever its privacy (aggregates reveal nobody), until it is purged. Updated in the same transaction as the change: deltas are collected during the request, then the affected rows are created if missing, locked in media-id order and updated with plain `+ delta` (counters clamp at 0). `tracking.reconcile` (daily 03:53 UTC) recomputes everything from `user_media` and `backlog_items` and repairs drift, and series `progress_count`; erasing accounts recomputes the works they touched. Hot-row mitigation at scale: buffer deltas in `media_stat_deltas` and fold every minute (Phase 18).

---

## 6. Reviews & Conversation (Phase 6)

### `reviews` ✅

`id`, `user_id → users CASCADE`, `media_id → media RESTRICT`, `diary_entry_id → diary_entries SET NULL`, `body text` (1–20,000 characters while live; `''` once deleted), `rating smallint NULL` (1–100: the author's rating when the review was last saved), `contains_spoilers bool`, `spoiler_through_media_id → media RESTRICT NULL` (a season or episode of the reviewed series or season; only with `contains_spoilers`, validated by the service), `like_count`, `comment_count` (≥ 0), `moderation_state text` (`visible · hidden · removed`, CHECK; set by Phase 10), `published_at`, `edited_at`, `deleted_at`, timestamps (`updated_at` by trigger).
`UNIQUE (user_id, media_id) WHERE deleted_at IS NULL` (one live review per person and work, ADR-027). Partial indexes `WHERE deleted_at IS NULL AND moderation_state = 'visible'`: `(media_id, published_at DESC, id DESC)` (recent), `(media_id, like_count DESC, published_at DESC, id DESC)` (popular), `(user_id, published_at DESC, id DESC)` (a profile's reviews); `(diary_entry_id)` and `(deleted_at)` for the diary link and the tombstone purge. Deleting sets `deleted_at`, empties `body` and clears `rating` and `diary_entry_id`; the nightly job removes rows deleted more than 30 days ago (comments and likes cascade).

### `review_likes` ✅

`review_id → reviews CASCADE`, `user_id → users CASCADE`, `created_at`. PK `(review_id, user_id)`, index `(user_id, created_at DESC)`.

### `comments` ✅

`id`, `author_id → users CASCADE`, `review_id → reviews CASCADE`, `parent_id → comments CASCADE NULL` (one level of replies: trigger `comments_validate_parent` requires a top-level comment of the same review), `body` (1–5,000 while live, `''` once deleted), `like_count`, `moderation_state`, `edited_at`, `deleted_at`, timestamps. Partial indexes `(review_id, created_at, id) WHERE parent_id IS NULL` (a thread), `(parent_id, created_at, id) WHERE parent_id IS NOT NULL` (replies), `(author_id)`, `(deleted_at)`. Phase 7 added `list_id → lists CASCADE NULL`, made `review_id` nullable and added `CHECK (num_nonnulls(review_id, list_id) = 1)` (ADR-017); the trigger now requires the parent to be a top-level comment under the same review or the same list, and `comments_list_idx (list_id, created_at, id) WHERE parent_id IS NULL AND list_id IS NOT NULL` serves list threads (`comments_review_idx` is limited to review comments).

### `comment_likes` ✅

PK `(comment_id, user_id)`, index `(user_id, created_at DESC)`.

### `media_stats.review_count` ✅

Live, visible reviews of the work (≥ 0). Kept by the reviews module with single-row deltas (taken last in the transaction, so it never forms a lock cycle with the tracking ledger), repaired by `conversation.maintain`, and released when an account is erased. The tracking code (`tracking.reconcile`) never writes it.

---

## 7. Lists (Phase 7)

### `lists` ✅

`id`, `owner_id → users CASCADE`, `slug` (`^[a-z0-9]+(-[a-z0-9]+)*$`, ≤ 120; made from the title at creation and never changed), `title` (1–120), `description` (1–5,000, NULL for none), `visibility (public · unlisted · private)`, `is_ranked bool`, `cover_media_id → media SET NULL` (one of the list's works; NULL = the first), `item_count`, `like_count`, `save_count`, `comment_count` (≥ 0), `version int ≥ 1` (bumped by every change to the list or its items), `moderation_state`, `edited_at` (when content last changed), `created_at`, `updated_at` (trigger).
`UNIQUE (owner_id, slug)`; partial indexes `WHERE moderation_state = 'visible'`: `(owner_id, created_at DESC, id DESC)` and `(owner_id, like_count DESC, created_at DESC, id DESC)` (a profile's lists, newest and most liked). Not soft-deleted: deleting removes the row and everything under it (ADR-032). Designed but not built: uploaded covers (`cover_key`).

### `list_items` ✅

`id`, `list_id → lists CASCADE`, `media_id → media RESTRICT NULL`, `person_id → people RESTRICT NULL`, `position text COLLATE "C"` (fractional-index key, `^[0-9A-Za-z]{1,64}$`), `note` (1–1,000, NULL for none), `added_by → users SET NULL`, `created_at`. `CHECK (num_nonnulls(media_id, person_id) = 1)`; partial unique indexes `(list_id, media_id)` and `(list_id, person_id)` (each at most once); `(list_id, position, id)` (the order); `(media_id, list_id)` and `(person_id, list_id)` ("lists containing this"). Every change to a list's items happens under the list row's lock, so positions within a list never collide.

### `list_likes` ✅ / `list_saves` ✅

PK `(list_id, user_id)`, `created_at`; indexes `list_likes (user_id, created_at DESC)` and `list_saves (user_id, created_at DESC, list_id DESC)` (the saved page). Saves are private to the saver; both counters live on `lists`.

### `list_collaborators` ⏳ (designed, not built)

`list_id → lists CASCADE`, `user_id → users CASCADE`, `role (editor · viewer)`, `status (invited · accepted)`, `invited_by`, `created_at`; PK `(list_id, user_id)`. Editors could add, move and remove items (`added_by` already records who did); only the owner edits details, visibility and deletion. The ownership check in `modules/lists` is one function, so adding this is a query change plus the invitation flow.

---

## 8. Activity & Feed (Phase 8)

### `activities` ✅

`id uuidv7`, `actor_id → users CASCADE`, `verb` (`logged · rated · reviewed · created_list · added_to_list · favourited · followed`), `entity_id` (the subject: diary entry / work (rated) / review / list / followed user / the actor for a favourites shelf), `media_id → media RESTRICT` (for `logged`, `rated`, `reviewed` only: kind filters read it), `scope` (the favourites category; for `favourited` only), `dedupe_key text NOT NULL` (the event's identity), `like_count`, `created_at`, `bumped_at` (CHECK `bumped_at >= created_at`).
Indexes: `UNIQUE (dedupe_key)`, `(actor_id, bumped_at DESC, id DESC)` (the per-person probe and the profile page), `(entity_id)` (removing an activity with its subject). CHECKs: verb and scope in their sets, `media_id` set exactly for the verbs about a work, `scope` set exactly for `favourited`, `like_count >= 0`.
There is no payload, stored visibility or soft delete (ADR-033): the subject is the source of truth. `entity_id` is not a foreign key (it points at tables by verb), so the nightly job removes rows whose subject is gone; reads never show them anyway. Account erasure cascades the actor's rows; rows that announce following an erased account are removed with it.

### `activity_likes` ✅, PK `(activity_id, user_id)`, both CASCADE; `(user_id, created_at DESC)` for erasure. `activities.like_count` is changed by atomic deltas and repaired nightly.

### `feed_entries` ⏳ (scale path, not built): `(user_id, activity_id)` PK, hash partitioned by user_id.

## 9. Notifications (Phase 9)

### `notifications` ✅

`id uuidv7`, `recipient_id → users CASCADE`, `type` (`follow · follow_request · follow_accepted · review_like · list_like · list_save · comment_like · activity_like · comment · reply · mention`), `entity_type` (`user · review · list · comment · activity`), `entity_id` (the subject; not a foreign key, it points at different tables by type), `group_key`, `dedupe_key`, `actor_count`, `read_at`, `created_at`, `bumped_at` (CHECK `bumped_at >= created_at`; the sort key, it only increases).
Two kinds of row, told apart by which key is set (CHECK `num_nonnulls(group_key, dedupe_key) = 1`): **grouped** (`group_key`: while unread, new people join the one row) and **single** (`dedupe_key`: one per event). Indexes: `(recipient_id, bumped_at DESC, id DESC)` (the centre) and the same `WHERE read_at IS NULL` (the badge and the unread filter); `UNIQUE (recipient_id, group_key) WHERE read_at IS NULL AND group_key IS NOT NULL` (an open group; a read one is closed); `UNIQUE (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL`; `(entity_id)` (retracting a person, removing with the subject). CHECKs: `type` and `entity_type` in their sets, the type's entity type (`mention` is the only one with two), `actor_count >= 0`.
There is no payload, excerpt or stored visibility (ADR-036): the subject and the people are read when the notification is. `actor_count` counts the people behind it by atomic deltas and is repaired nightly; a notification with nobody behind it is deleted (so are those whose subject is gone, by the nightly job). Read ones are kept 90 days, any 365.

### `notification_actors` ✅

`notification_id → notifications CASCADE`, `actor_id → users CASCADE`, `created_at`; PK `(notification_id, actor_id)`; indexes `(notification_id, created_at DESC, actor_id DESC)` (the latest three) and `(actor_id)` (retracting one person, erasing an account). The latest three people a viewer can see are read per notification; a person the viewer blocked or muted, or whose account is gone, is skipped.

### `notification_preferences` ✅, PK `(user_id, type)`, `in_app bool default true`, `updated_at`; `type` CHECKed. Sparse: no row means the default (on). Designed, not built: `email` and `push` columns for the channels that do not exist yet (ARCHITECTURE.md § Notifications).

## 10. Moderation (Phase 10)

Migration `0009_moderation.sql`. `reviews`, `comments` and `lists` already carried `moderation_state (visible · hidden · removed)` (Phases 6–7); this phase adds the tables that set it and small partial indexes over the rows that are not `visible` (`reviews_moderated_idx`, `comments_moderated_idx`, `lists_moderated_idx`: a handful of rows, so the moderators' lists and counts never scan the content tables) and `users_restricted_idx` (`status IN ('suspended','banned')`).

### `reports` ✅

One person's complaint about one thing (ADR-039): `id`, `reporter_id → users SET NULL`, `entity_type (review · comment · list · user)`, `entity_id` (no foreign key: the record outlives the thing; for a profile it is the user), `entity_owner_id → users SET NULL` (who is accountable), `reason (spam · harassment · hate · spoilers · sexual · violence · impersonation · other)`, `details` (1–2000 or NULL), `snapshot jsonb` (`label`, `excerpt`, `path`, `body`, `details`, `createdAt` of what the reporter saw), `status (open · actioned · dismissed)`, `resolved_at`, `action_id → moderation_actions SET NULL` (the decision that closed it), `created_at`. CHECK `(status = 'open') = (resolved_at IS NULL)`. `UNIQUE (reporter_id, entity_type, entity_id) WHERE status = 'open'` (a person has one open report per thing). Indexes: `(entity_type, entity_id, created_at) WHERE open` (the queue groups open reports by thing), `(entity_type, entity_id, created_at DESC, id DESC)` (one thing's reports), `(entity_owner_id)`, `(reporter_id, created_at DESC)` (the hourly cap), `(resolved_at) WHERE status <> 'open'` (retention). The queue is `GROUP BY (entity_type, entity_id)` over the open partial index, so its cost follows the number of open reports (≈ 57 ms at 60 000), never the resolved history.

### `moderation_actions` ✅

One row per decision (ADR-041): `id`, `moderator_id → users SET NULL`, `action (hide · remove · restore · warn · suspend · unsuspend · ban · unban · scrub · dismiss)`, `entity_type`, `entity_id`, `target_user_id → users SET NULL` (the author, or the person acted on), `category` (a report reason or NULL), `message` (what the person was told, 1–1000), `note` (for moderators, 1–2000), `expires_at` (a suspension's end), `subject jsonb` (`{ label, path }`: what it was about, kept after the thing is gone), `created_at`. CHECK `(action = 'suspend') = (expires_at IS NOT NULL)`. **Append-only**: a trigger refuses `DELETE`, `TRUNCATE` and any `UPDATE`, except that erasing an account may set `moderator_id` / `target_user_id` to NULL (the decision stays). Indexes: `(entity_type, entity_id, created_at DESC, id DESC)` (a thing's history and an author's notice), `(target_user_id, created_at DESC, id DESC)` (a person's history), `(created_at DESC, id DESC)` (the log), `(moderator_id, created_at DESC)`. Every row is mirrored into `audit_log` as `moderation.<action>` in the same transaction.

### Notifications (changes)

`notifications.type` gains `moderation`, `entity_type` gains `moderation_action` (CHECK: a `moderation` notification points at a `moderation_action`); `notification_preferences.type` is CHECKed against the 11 types that have a switch, so `moderation` cannot be turned off. A moderators' notice has `actor_count = 0` and no `notification_actors`; its read-time rule is "the recipient is the decision's `target_user_id`" and the nightly job keeps it (every other type still needs a person).

### What else this phase changes in older tables

- `reviews.moderation_state` / `comments.moderation_state` / `lists.moderation_state` are now written (only by `modules/moderation`, under the thing's row lock). `media_stats.review_count` and `reviews.comment_count` / `lists.comment_count` count **visible** rows only: a hide or remove subtracts, a restore adds, deleting a moderated thing subtracts nothing (it was already out), and the nightly repair counts the same way.
- Banned accounts do not count towards `media_stats` ratings, completions, in-progress, backlog and likes (`tracking.recomputeStats` skips them); a ban and an unban recompute every work the person touched, in the same transaction.
- Reports about a person's things lose their `snapshot` (only the `label` stays) when the account is erased; the decision log keeps its rows with the person reference emptied. Resolved reports are deleted after 365 days by the nightly job; open ones stay.

## 11. Search & Discovery (Phase 11)

Migration `0010_search_discovery`.

### Search indexes ✅

- `users`: `users_username_prefix_idx` (btree, `text_pattern_ops`: `LIKE 'ab%'`) and `users_username_trgm_idx` (GIN trigram). `user_profiles`: `user_profiles_display_name_prefix_idx` / `_trgm_idx` on `immutable_unaccent(lower(display_name))`.
- `lists.search_vector` (generated: title weight A, description B, accents removed) with partial GIN `lists_search_vector_idx` and trigram `lists_title_trgm_idx`, both `WHERE visibility = 'public' AND moderation_state = 'visible'`; `lists_popular_idx (like_count DESC, created_at DESC, id DESC)` on the same predicate (Explore).
- `reviews.search_vector` (generated, `to_tsvector('simple', immutable_unaccent(body))`) with partial GIN `reviews_search_vector_idx WHERE deleted_at IS NULL AND moderation_state = 'visible' AND NOT contains_spoilers`: **a review with spoilers is not in the index at all**. `reviews_published_idx (published_at DESC, id DESC)` on live reviews (popular reviews).
- Works and people keep their Phase 3 vectors and trigram indexes.
- Every `ORDER BY … DESC` that should use a descending index says `NULLS LAST` (drizzle builds them that way); without it the planner sorts instead (15 ms against 0.1 ms on the Explore shelves).

### `media_stats` scores ✅

`popularity_score int`, `acclaim_score float8` (default 70), `gem_score float8`, `trending_score float8`, `scored_at`. Plain columns written **only** by the hourly `discovery.scores` job (not generated: an index on a generated column would be rewritten by every rating, and the tracking path stays cheap). Formulas (the same in the migration, which fills them once):

- `popularity = 2·ratings + 3·completed + 2·in_progress + backlog + likes + 4·reviews`
- `acclaim = (rating_sum + 8·70) / (rating_count + 8)`, a Bayesian average on the 0–100 scale
- `gem = acclaim − 8·ln(1 + popularity)`
- `trending = Σ weight · 0.5^(age / 3 days)` over the last 14 days: a log (non-imported diary entry) 3, a review 4, a rating 2, a backlog add 1; episodes and tracks count for their series or album; banned accounts do not count; works with no recent event are set back to 0

Indexes: `media_stats_popularity_idx (popularity_score DESC, media_id DESC)`, `media_stats_acclaim_idx WHERE rating_count >= 3`, `media_stats_gem_idx WHERE rating_count >= 3 AND acclaim_score >= 70`, `media_stats_trending_idx WHERE trending_score > 0`. Time-window indexes for the job: `user_media_rated_at_idx (rated_at DESC) WHERE rating IS NOT NULL`, `diary_entries_created_idx (created_at DESC) WHERE source <> 'import'`, `backlog_items_added_at_idx (added_at DESC)`.

**Every top-level work has a `media_stats` row from the moment it exists**: trigger `media_stats_for_new_work` (`AFTER INSERT ON media WHEN parent_id IS NULL`) and a backfill, so Browse and Explore order by score with an inner join. Seasons, episodes and tracks get theirs when somebody tracks them. (Never `DELETE FROM media_stats`.)

### `catalog_requests` ✅

A signed-in person's request to add a work from a provider (ADR-045): `id`, `user_id` (CASCADE), `provider`, `kind` (`film · series · album`), `external_id`, `status` (`queued · imported · skipped · failed`), `media_id` (SET NULL, only when imported), `reason`, `created_at`, `finished_at` (set exactly when not queued). Unique `(user_id, provider, kind, external_id) WHERE status = 'queued'` (asking twice is the same request); `catalog_requests_thing_idx (provider, kind, external_id) WHERE queued` (the first request for a thing queues the job, the others share its outcome); `(user_id, created_at DESC)` counts the hourly allowance. The `catalog.import` job closes every open request for its thing; the daily `catalog.refresh` fails those older than 24 hours and deletes finished ones after 90 days.

### `catalog_merges` ✅

What a moderator merged into what (ADR-048): `entity` (`media · person`), `from_id`, `into_id` (plain ids, no foreign keys: a log that outlives its targets), `from_title`, `into_title`, `actor_id` (SET NULL), `note`, `moved jsonb` (the counts), `created_at`. Index `(created_at DESC, id DESC)`.

### Merging rows ✅

A merge sets `media.merged_into_id` / `people.merged_into_id` on the duplicate (and on its matched children) and re-points everything that was merged into it, so a redirect is always one hop. Tables it rewrites, with the collision rule: `user_media` (more recent rating, further status, liked if either, `completion_count` recounted from the diary), `diary_entries`, `backlog_items` (the survivor's slot), `profile_favourites` (the survivor's place, the shelf renumbered), `reviews` (older of two deleted; `spoiler_through_media_id` mapped), `list_items` and `lists.cover_media_id` (the survivor's place; `item_count` recounted, `version` bumped), `activities` (`rated` keys rewritten), `media_credits`, `media_genres`, `media_relations`, `external_ids` (so a later import of the duplicate's provider id lands on the survivor), `media_stats`.

## 12. Statistics (Phase 12) ✅

Source: `apps/api/src/db/schema/statistics.ts` and `social.ts` (`user_stats`), migration `0011_statistics.sql` (the trigger and the backfill are hand-written). Design: ADR-049 (what counts) and ADR-050 (how the rows are kept).

### What counts

A **viewing** of a work is one of: a diary entry (its `consumed_on`, its `is_repeat`); or, for a work with no diary entry that is `completed` or has a rating, one implicit viewing dated the day it was completed (`status_changed_at`), else the day it was rated (`rated_at`), in UTC. Liked-only works, backlog items and unfinished series are not viewings. Seasons never count; works that are adult or merged away count for nothing. A **title** is a film, a series or an album; an **episode** belongs to its series and a **track** to its album and are _parts_. A title is **watched** in a period (`all` or a year) when it has a viewing in it, so every year is a subset of all time.

**Categories** (exclusive, so numbers add up): `film`, `series`, `anime` (a film or series tagged with the `anime` genre), `album`. Parts take their title's category.

**Minutes** per viewing: film → `runtime_minutes`; episode → its own runtime, else the series' `runtime_minutes`; album → `duration_ms` rounded to minutes, else the sum of its tracks'. Series, seasons and tracks add none (their episodes or album carry the time), and an unknown runtime counts as zero.

### `user_feature_stats`

`(user_id → users CASCADE, period, feature_type, feature_id, category)` primary key, then `works`, `rated_count`, `rating_sum` (ratings are 10–100). `period` is `all` or `YYYY`. One row says: in this period and category, this many distinct titles have this feature, of which this many are rated and the ratings add up to this. Feature types: `total` (id empty: the titles themselves), `rating` (ids `1`–`10`: the histogram of current ratings, half a star first), `genre` and `format` (genre id), `decade` (`1990`), `director`, `creator`, `actor` (the first five billed, `STATS_CAST_DEPTH`), `artist` (person id). A person counts once per title per role. CHECKs: `rated_count ≤ works`, `rating_sum ≤ 100 · rated_count`. The key puts the feature before the category so one list is one range scan; no other index. A row at zero is deleted.

### `user_period_stats`

`(user_id → users CASCADE, month, category)`: `titles` (viewings of titles), `parts` (viewings of episodes and tracks), `rewatches` (title viewings flagged repeat, ≤ `titles`), `minutes`. `month` is the first of the month. A year's chart is its months; the all-time chart sums them by year.

### `user_stats` (extended)

`liked_count`, `in_progress_count`, `paused_count`, `dropped_count` (series), `backlog_count`: the person's current state, maintained like the rest. **`stats_checked_at`** says the person's rows above are a complete, valid baseline; NULL means rebuild them before trusting them (index `(stats_checked_at NULLS FIRST)` serves the nightly job). Trigger `users_stats_row` gives every new account its row with the baseline set (an account with nothing tracked has a valid empty one); the migration did the same for existing accounts without tracking data and left the rest NULL.

### How the rows are kept

One SQL query defines what any set of a person's works contributes to all three places (`modules/statistics/contribution.ts`). `tracking.run` gives each transaction a `StatsTracker`: `touch(ids)` before a work's rows are written records its contribution now; `settle()` computes it again and applies the difference as atomic deltas, in the same transaction, in a savepoint (a fault clears the baseline instead of failing the write). A full recompute is the same query over all the person's works, diffed against what is stored. `statistics.reconcile` (nightly) rebuilds people without a baseline, then re-checks those checked longest ago; a merge of works clears the baseline of everyone who tracked them. Catalog changes (a genre added, a runtime filled in, an adult flag) reach the numbers at the next rebuild.

## 13. Taste (Phase 13, migration `0013_taste`)

Everything here cascades with its account. The arithmetic and the reasons are in ARCHITECTURE.md § 9.

### `user_taste`

`user_id` PK → users CASCADE, `computed_at` (when the profile was worked out), `titles` and `rated` (what it is read from, `0 ≤ rated ≤ titles`), `rating_mean real` (10–100, NULL exactly when `rated = 0`), `matches_computed_at` (when the person's list of similar people was last worked out). Index `(computed_at)` serves the nightly rotation. A row exists from a person's first profile.

### `user_taste_features`

`(user_id, feature_type, feature_id)` PK: `feature_type` one of `kind`, `genre`, `format`, `decade`, `director`, `creator`, `actor`, `artist`; `feature_id` is a genre id, a person id, a decade (`1990`) or a kind (`film`); `weight real` (`> 0`, `≤ 1`, unit length within a type), and the figures it was worked out from: `works` (`> 0`), `rated_count` (`≤ works`), `rating_sum` (`≤ 100 × rated_count`). Only the strongest traits of a type are stored (`TASTE_TRAIT_LIMITS`: 4 / 24 / 8 / 14 / 30 / 30 / 40 / 40, about 190 rows at most). Replaced as a whole under the person's tracking lock. Index `(feature_type, feature_id, weight DESC)` is the way into "who else leans towards this" for candidate search.

### `taste_feature_df`

`(feature_type, feature_id)` PK → `people int > 0`: how many people have each trait stored, counted by `taste.maintain` from `user_taste_features` (the document frequency behind a trait's rarity). A trait nobody has is absent.

### `taste_matches`

`(user_a, user_b)` PK, both → users CASCADE, `CHECK (user_a < user_b)`: one row per pair, read by both people's lists. `score smallint` (0–100), `confidence real` (0–1), `co_rated` (titles rated by both), `loved_together` (favourites in common), `computed_at`. Indexes `(user_a, score DESC, user_b)` and `(user_b, score DESC, user_a)` serve a person's list as two range scans; `(computed_at)` serves the nightly deletion of rows older than 30 days. It is a cache of what the match page works out afresh: nothing reads it for an explanation, and eligibility (blocks, mutes, privacy) is applied again whenever it is read. (The first design kept `components` and `explanation` as JSON; the page works those out on demand, so they are not stored.)

### `user_stats.stats_changed_at`

`timestamptz`, NULL until the statistics first change: stamped by the function that applies statistics changes (`statistics/repository.ts: apply`), under the person's tracking lock, in the same transaction. A profile is stale when it is older than this. Partial index on the non-null rows serves the 15-minute job. The migration stamps everyone who already has statistics, so the first job builds their profiles.

## 14. Recommendations & Moods (Phase 14, migration `0014_recommendations_moods`)

The arithmetic and the reasons are in ARCHITECTURE.md § 9 and 9a.

### `genres` (moods)

Fifteen rows of type `mood` seeded by the migration (`MOODS` in the contracts; a test keeps them equal), `applies_to` the kinds the mood is for. Browse's genre list, the statistics and taste read only `genre` and `format`, so moods never show there.

### `media_moods`

`(media_id → media CASCADE, mood_id → genres CASCADE)` PK: `derived real` (0–1, what the work's genres suggest, set hourly), `votes int ≥ 0` (people who tagged it, banned accounts excluded), `score real` **generated** `1 − (1 − derived) × (1 − votes::real / (votes + 2))`, `updated_at`. CHECK: `derived` in 0–1, `votes ≥ 0`, `derived > 0 OR votes > 0` (a row nothing speaks for is deleted). Index `(mood_id, score DESC NULLS LAST, media_id DESC NULLS LAST)`. Top-level films, series and albums only.

### `media_tag_votes`

`(media_id → media RESTRICT, mood_id → genres CASCADE, user_id → users CASCADE)` PK, `created_at`. Index `(user_id, media_id)` serves "my tags on this work" and the five-a-work limit. A catalog row is merged or hidden, never deleted, so the work reference restricts (as for tracking); the merge tool moves the rows.

### `recommendations`

`(user_id → users CASCADE, media_id → media CASCADE)` PK: `category` (`film`, `series`, `anime`, `album`), `score real > 0` (the score a pick was chosen at, after the diversity pass), `sources text[]` (non-empty, among `content`, `neighbours`, `following`, `related`, `popular`), `reasons jsonb` (an array of stored reasons, ids only: `{type:'trait', trait:{type,id}}` or `{type:'related', relation, role, mediaId, rating}`), `computed_at`. At most 40 per category per person. Indexes `(user_id, score DESC, media_id DESC)`, `(user_id, category, score DESC, media_id DESC)` and `(computed_at)` (the nightly deletion of picks older than fourteen days). It is a cache: eligibility (listed, not theirs, not hidden) and the people behind a pick are applied again whenever it is read.

### `recommendation_feedback`

`(user_id → users CASCADE, media_id → media RESTRICT)` PK: `feedback` (`dismissed`, `not_interested`, `already_seen`), `created_at`. Indexes `(media_id)` (the merge) and `(user_id, created_at DESC)` (the hidden list). Private to the person.

### `user_taste.recs_computed_at`

`timestamptz`, NULL until the person's picks were first worked out; the picks are stale when it is older than `user_taste.computed_at` (the profile changed) or six hours.

## 15. Discussions (Phase 15, migration `0015_discussions`)

Replies are `comments`, not a new table (ADR-065): the comment system already has authors, one level of replies, likes, edits, tombstones, mentions, reports and notifications, and a discussion is one more thing a comment can hang under.

### `discussions` ✅

`id` (UUIDv7), `author_id → users CASCADE`, `media_id → media RESTRICT` **or** `person_id → people RESTRICT` (exclusive arc: `discussions_subject_check`), `subject_id` (**generated**: `coalesce(media_id, person_id)`; UUIDs do not collide across tables, so one set of indexes serves a work's list and a person's), `title` (1–140, empty only once deleted), `body` (≤ 10 000, may be empty: a question can be a title alone), `contains_spoilers`, `spoiler_through_media_id → media RESTRICT` (a scope needs the flag; a person's discussion has no spoilers: `discussions_spoiler_scope_check`), `vote_count`, `reply_count` (live, visible replies of every level; both ≥ 0), `moderation_state` (`visible · hidden · removed`, as everywhere), `pinned_at` / `pinned_by → users SET NULL`, `locked_at` / `locked_by → users SET NULL` / `locked_by_staff` (moderators' locks only they lift), `last_activity_at` (the sort key of "active"; only ever increases), `edited_at`, `deleted_at`, timestamps (`updated_at` by trigger). Deleting keeps the row and erases `title` and `body`; the nightly job removes tombstones after 30 days.

Indexes, all partial on `deleted_at IS NULL AND moderation_state = 'visible'`: per subject `(subject_id, last_activity_at DESC, id DESC)`, `(subject_id, created_at DESC, id DESC)` and `(subject_id, vote_count DESC, created_at DESC, id DESC)` (the three orders of a work's page); `(subject_id, pinned_at DESC)` for the pinned; the same three orders without the subject for the community page (`discussions_recent_idx`, `discussions_created_idx`, `discussions_top_idx`). Also `(author_id, created_at DESC)` (the hourly cap), partial indexes on `media_id`, `person_id` and `spoiler_through_media_id` (the merge tool and the RESTRICT checks), on deleted rows (the purge) and on moderated rows (the moderators' lists and counts). Every `DESC` is declared `NULLS LAST` and every query that should use one says so.

### `discussion_votes` ✅

PK `(discussion_id CASCADE, user_id CASCADE)`, `created_at`; `(user_id, created_at DESC)` for erasure. Up-votes only. `discussions.vote_count` moves by atomic deltas guarded by `INSERT … ON CONFLICT DO NOTHING`.

### Changes to older tables

- `comments.discussion_id → discussions CASCADE`; `comments_subject_check` is now `num_nonnulls(review_id, list_id, discussion_id) = 1`; `comments_discussion_idx (discussion_id, created_at, id) WHERE parent_id IS NULL AND discussion_id IS NOT NULL`; the trigger `comments_validate_parent` also compares `discussion_id` (a reply goes under a top-level comment of the same discussion).
- `reports_entity_type_check` and `moderation_actions_entity_type_check` allow `discussion`; `notifications_entity_type_check` allows `discussion` and `notifications_type_entity_check` lets a `mention` point at one.
- Nothing is added to `media_stats`: a work's page lists its discussions by index and shows no total.

## 15b. Imports (migration `0016_imports`)

### `imports` ✅

`id` (UUIDv7), `user_id → users CASCADE`, `source` (`letterboxd`), `status` (`queued`, `running`, `done`, `failed`, `cancelled`), `total`, and the counters `processed` (= `imported + not_found + failed`), `imported`, `added` (new to the catalog), `not_found`, `failed` (`imports_counts_check`), `lease_until` (the worker's hold on it), `created_at`, `started_at`, `finished_at`. A person has at most one open import: partial unique `imports_open_key (user_id) WHERE status IN ('queued','running')`. `imports_user_idx (user_id, created_at DESC)`. Finished imports are deleted after 90 days; open ones nobody touched for 3 days are closed (nightly, `conversation.maintain`).

### `import_items` ✅

One row per film: `import_id → imports CASCADE`, `position` (file order), `name`, `year`, `payload jsonb` (the rating, viewings, like, watchlist flag and review), `state` (`pending`, `done`, `not_found`, `failed`), `attempts` (tries that ended in a provider outage; given up at 3), `media_id → media SET NULL`, `reason`. `import_items_run_idx (import_id, state, attempts, position)` serves "the next films to do".

### Changes to older tables

- `media_film_title_key_idx` and `media_film_original_title_key_idx`: expression indexes on `regexp_replace(lower(immutable_unaccent(title)), '[^a-z0-9]+', '', 'g')` for top-level films, so a title is found again with case, accents and punctuation set aside.
- `diary_entries.source = 'import'` (allowed since Phase 5, and left out of the trending index) is now written.

## 15c. Track artwork (migration `0017_track_artwork`)

No new columns. A track has no cover of its own, so the importer now stores its album's cover URL in `media.poster_url` for each track, and the migration gives the tracks imported before that the same cover (`UPDATE media … FROM media album WHERE track.parent_id = album.id AND track.poster_url IS NULL`). Reads also fall back to the parent's cover for a track (`SUMMARY_COLUMNS` in `modules/media/repository.ts`), so a track whose album gets its art later is covered too.

## 16. Recap & Badges (Phase 16)

- `yearly_recaps`: `(user_id, year)` PK, `data jsonb`, `generated_at`, `version`.
- `badges`: `code PK`, `name`, `description`, `criteria jsonb`.
- `user_badges`: `(user_id, badge_code)` PK, `awarded_at`.

---

## 17. Data consistency rules

| Risk                      | Defence                                                                                                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate users           | `UNIQUE(username)` on lowercase-checked column; `UNIQUE(email)` citext; signup in a transaction catching `23505` → `username_taken` / `email_taken`                                                   |
| Duplicate media/people    | `UNIQUE(provider, external_id)`; importer resolves all known external ids first; `merged_into_id` redirects                                                                                           |
| Concurrent rating changes | One user: a per-user advisory transaction lock serialises tracking writes. Many users: `media_stats` rows are locked in media-id order and updated by atomic deltas in the same transaction (ADR-024) |
| Concurrent list edits     | The list row's lock orders every change and `lists.version` is the optimistic check; fractional positions avoid renumbering                                                                           |
| Deleted content           | Soft delete + partial indexes; comments under deleted reviews cascade; activities/notifications referencing deleted entities are filtered at read and pruned by job                                   |
| Deleted users             | Deactivate → grace → hard delete with `CASCADE` from `users`; reports keep snapshots (`reporter_id SET NULL`)                                                                                         |
| Orphans                   | FKs everywhere integrity matters; exclusive-arc CHECKs; hierarchy trigger                                                                                                                             |
| Counter drift             | Transactional updates + nightly reconciliation job comparing against source counts                                                                                                                    |
