# Rewatch: Architecture

Companion to [plan.md](plan.md). Database detail lives in [DATABASE.md](DATABASE.md), API contracts in [API.md](API.md).

---

## 1. System overview

```
                     ┌──────────────────────────────┐
  Browser  ─────────▶│ apps/web  (Next.js 16)       │
                     │  • RSC pages (SSR, OG cards)  │      internal HTTP (cookie forwarded)
                     │  • /api/v1/* → proxy ─────────┼──────────────────────────┐
                     └──────────────────────────────┘                          ▼
                                                              ┌──────────────────────────────┐
  Mobile (future) ───────── Bearer token ────────────────────▶│ apps/api  (Fastify, /v1)     │
                                                              │  modular monolith             │
                                                              └───────┬───────────┬──────────┘
                                                                      │           │ enqueue
                                                                      ▼           ▼
                                                         ┌────────────────┐  ┌──────────────────┐
                                                         │ PostgreSQL 18  │◀─│ worker process   │
                                                         │ system of      │  │ (pg-boss jobs)   │
                                                         │ record + queue │  └────────┬─────────┘
                                                         └────────────────┘           │
                                                                    MediaProviders · Email · ObjectStorage
```

### Why a separate API (not Next.js route handlers)

- Native mobile clients are an explicit goal; a standalone, versioned API serves web and mobile identically.
- The API and web tiers scale independently (API is CPU/DB bound; web is render bound).
- Workers reuse the same domain services without a web framework in the loop.

### Why a modular monolith (not microservices)

- One deployable, one database, transactional consistency between e.g. a rating and its aggregate.
- Module boundaries are enforced by convention and folder structure so that hot modules (feed, search, recommendations) can be extracted later behind the interfaces already in place.

## 2. Repository layout

```
/
├─ apps/
│  ├─ api/                     Fastify API + worker
│  │  ├─ src/
│  │  │  ├─ main.ts            HTTP entry
│  │  │  ├─ worker.ts          background job worker entry
│  │  │  ├─ app.ts             buildApp(): registers plugins + modules
│  │  │  ├─ config/            env schema (Zod), typed config
│  │  │  ├─ db/                client, schema/*.ts (Drizzle), migrate, seed
│  │  │  ├─ lib/               errors, cursor, ids, crypto, time, framework-free helpers
│  │  │  ├─ plugins/           error handler, security, rate limit, auth, request context
│  │  │  ├─ modules/<domain>/  routes.ts · service.ts · repository.ts · policy.ts
│  │  │  └─ jobs/              queue bootstrap + job handlers
│  │  ├─ drizzle/              SQL migrations (generated + hand-written), reviewed in PRs
│  │  └─ test/                 harness (db template per worker), API tests
│  └─ web/                     Next.js app
│     └─ src/
│        ├─ app/               routes (RSC)
│        ├─ components/        ui/ (primitives) · feature components
│        └─ lib/               api client, formatting, auth helpers
├─ packages/
│  └─ contracts/               Zod schemas + inferred types shared by api/web (and mobile via OpenAPI)
├─ docker-compose.yml
└─ *.md                        plan & design docs
```

### Module anatomy (API)

| Layer           | Responsibility                                                            | May call                                |
| --------------- | ------------------------------------------------------------------------- | --------------------------------------- |
| `routes.ts`     | HTTP binding: schemas, auth guard, map to service, map result to response | service                                 |
| `service.ts`    | Business rules, authorization, transactions, emits domain events          | own repository, other modules' services |
| `repository.ts` | SQL / Drizzle queries; no business rules                                  | db                                      |
| `policy.ts`     | Pure authorization/visibility decisions                                   | nothing (pure)                          |

Rules: no SQL in routes; no HTTP concepts in services; cross-module access goes through the other module's service, never its repository; services accept an optional transaction handle so a use case can span modules atomically.

## 3. Request lifecycle

1. `onRequest`: request id (from `x-request-id` or generated), structured logger child.
2. Security headers (helmet), CORS (allow-listed origins only), body size limits.
3. Rate limit (global bucket per client IP, resolved through trusted proxies; stricter per-route buckets for auth). Runs before authentication so floods never reach a session lookup.
4. Auth plugin (`plugins/auth.ts`) resolves the session (Bearer header, else cookie) → `request.viewer` (`{ userId, username, role, status, emailVerified, sessionId, via } | null`). Touches `sessions.last_used_at` at most every 5 min and `users.last_active_at` at most hourly. A dead cookie is cleared in the response.
5. CSRF guard (same hook): unsafe requests with a non-allow-listed `Origin` are rejected; unsafe cookie-authenticated requests must carry an allowed `Origin`. Only JSON bodies are parsed (no `text/plain`, a CORS-simple type).
6. Route guard `requireAuth({ write?, verified?, role? })` declared per route (`preHandler`).
7. Zod validation of params/query/body → 400 `validation_failed` with field details.
8. Route → service (authorization via policies) → repository.
9. Response serialised through Zod response schema (prevents accidental field leaks).
10. Errors mapped centrally to the error envelope; unexpected errors logged with request id, generic 500 returned.

**Client IP.** Browser calls reach the API through the Next.js proxy, and server-rendered calls through `apiServer`, which forwards `X-Forwarded-For`. The API trusts that header only from `TRUST_PROXY` addresses (loopback in development). Next.js keeps an incoming `X-Forwarded-For` rather than appending to it, so production needs an edge proxy/LB in front of the web servers that appends the real client address.

## 4. Media domain model

```
media_kinds:  film · series ─▶ season ─▶ episode · album ─▶ track · (book, game, podcast ─▶ podcast_episode …)

media ──parent_id──▶ media               (strict containment, validated against media_kinds.parent_kind)
media ──media_relations──▶ media         (soundtrack_of, sequel_of, adaptation_of, appears_on, remake_of, spin_off_of …)
media ──media_credits──▶ people          (director, writer, cast, creator, artist, composer, producer …)
media ──media_genres──▶ genres           (genre · format[anime, documentary] · mood · theme)
media ──external_ids──▶ (provider, id)   (tmdb, anilist, musicbrainz, imdb, mal, spotify …)
```

Everything a user does (rate, review, log, list, discuss) targets a `media` row of _any_ kind, so films, series, seasons, episodes, albums and tracks share one implementation of each feature. Kind-specific behaviour (allowed statuses, whether progress is tracked, label wording) is data in `media_kinds`, not branches scattered through code.

**Anime** is modelled as the `anime` _format_ genre on film/series rows rather than a separate kind: an anime series has seasons and episodes exactly like any series, and a film like _Spirited Away_ is both a film and anime. The Anime section and "favourite anime" slot filter on that format.

**Artists** are rows in `people` (kind `person` or `group`). An artist page is the person page with music credits foregrounded. Favourites, list items and discussions can target a person through exclusive-arc columns; ratings and reviews target works.

### MediaProvider abstraction

```ts
interface MediaProvider {
  id: ProviderId; // 'tmdb' | 'anilist' | 'musicbrainz' | 'fixture' | …
  supports: MediaKind[];
  search(query, opts): Promise<ProviderSearchResult[]>;
  fetch(ref: ProviderRef): Promise<NormalizedMedia>; // includes children refs, credits, genres, images, external ids
  fetchPerson(ref): Promise<NormalizedPerson>;
}
```

- **Normalisation:** every provider maps into `NormalizedMedia` / `NormalizedPerson`; the importer is the only code that writes catalog rows.
- **Identity & dedupe:** `external_ids (provider, entity_type, external_id)` is unique. Before creating a row, the importer resolves all external ids it knows (e.g. TMDB returns IMDb id; AniList returns MAL id) to find an existing entity, then merges. True duplicates found later are merged with `media.merged_into_id` redirects.
- **Resilience:** per-provider token-bucket rate limiter, timeouts, retry with jitter for idempotent GETs, circuit breaker; failures never break page rendering, we serve what we have and schedule a refresh job.
- **Caching:** imported data _is_ the cache; `media.metadata_refreshed_at` drives periodic refresh jobs. Raw provider responses are kept briefly in `provider_fetches` for debugging/re-normalisation.
- **Images:** stored as provider URLs/paths initially, served through an image proxy route that resizes and sets long cache headers (CDN-friendly); later mirrored to our object storage.
- **Keyless development:** a `fixture` provider ships a curated catalog so the app is fully usable offline and tests are deterministic.

Implemented (Phase 3) in `modules/catalog-import`:

| Piece                      | Role                                                                                                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `types.ts`                 | `NormalizedMedia` / `NormalizedPerson` / `MediaProvider` (`fetchMedia(kind, id)`), `ProviderError` (`not_found · unavailable · invalid_response · unsupported`)                                                                                                                      |
| `http.ts`                  | `ProviderHttpClient`: token bucket per provider, per-attempt timeout, retries with exponential backoff + full jitter (honours `Retry-After`), circuit breaker (opens after 5 failed requests for 60 s, half-open trial), records responses to `provider_fetches` without credentials |
| `providers/tmdb.ts`        | films; series with every season fetched (episodes, stills); Japanese animation tagged anime                                                                                                                                                                                          |
| `providers/anilist.ts`     | GraphQL; anime films and series; episodes are numbered placeholders that never overwrite real titles                                                                                                                                                                                 |
| `providers/musicbrainz.ts` | release group + its earliest official release's tracklist; `feat.` credits; Cover Art Archive artwork                                                                                                                                                                                |
| `providers/fixture*.ts`    | offline curated catalog (12 films, 3 series with 57 episodes, 6 albums with 88 tracks, 81 people)                                                                                                                                                                                    |
| `importer.ts`              | the only catalog writer; identity rules in DATABASE.md § Import identity rules                                                                                                                                                                                                       |
| `service.ts`               | import by provider ref (permanent failures skipped, transient ones retried by the job), moderator request, fixture seed, scheduled refresh                                                                                                                                           |

Enabled providers come from `CATALOG_PROVIDERS` (default `fixture`). Not yet implemented: provider `search` (Phase 11, search-on-miss) and standalone `fetchPerson` (people arrive with credits).

Web pages render from the database only, a provider outage never breaks a page; imports and refreshes are jobs.

### Tracking model (Phase 5)

Four concepts, four tables (ADR-009): **state** (`user_media`: status, rating, like, one row per user and work, current), **history** (`diary_entries`: each occasion, with the rating at the time), **intent** (`backlog_items`: an ordered queue) and **aggregates** (`media_stats`). `modules/tracking` owns state and aggregates and exposes `run(userId, work)`; `modules/diary` and `modules/backlog` run inside it, so every change goes through the same rules:

- **One lock per user.** `run` opens a transaction and takes `pg_advisory_xact_lock` on the user: marking an episode touches the episode, its season and its series, and two requests from one person (two tabs, a double click) must not interleave on those rows. Other users never wait.
- **Aggregates by deltas.** Every row change records its effect on the work's numbers in a `StatsLedger`; at the end of the transaction the ledger creates missing `media_stats` rows, locks them in media-id order and applies `+ delta` (one statement for any number of works). No read-modify-write, no lost updates, no deadlocks between transactions touching several works. (An upsert cannot carry negative deltas: CHECK constraints run on the proposed row before `ON CONFLICT` resolves.) Counters clamp at 0 so drift never fails a user's request; `tracking.reconcile` repairs it.
- **Two bookkeepers, one transaction.** Besides the works' aggregates, `run` gives the transaction a `StatsTracker` that keeps the _person's_ statistics (Phase 12, below): whatever writes a work's `user_media` row, diary entries or backlog item first calls `ctx.stats.touch(workIds)`, and `run` settles it at the end.
- **Derived container state (ADR-025).** Seasons and series have no data of their own to enter: they are recomputed from episode rows after every change (aired episodes only; specials excluded from the series). Bulk operations (mark a season, mark through an episode, clear a series) are set-based SQL, not a loop of single writes.
- **Side effects stay consistent.** Completing or starting a work takes it off the backlog (and its count down) in the same transaction; leaving or entering `completed` re-derives the completion count from the diary.
- **Visibility.** Other people's diary, ratings and backlog are read through `social.sectionOwner(viewer, username, section)`, which applies the Phase 4 resolver (blocks, private accounts, section settings) and answers 404 for anything hidden.
- **Ordering.** The backlog uses fractional-index keys (`lib/fractional-index.ts`): one write per reorder, `COLLATE "C"` so byte order is the order, end-biased so appending stays short, renumbered when a key passes 40 characters. Phase 7 lists reuse it.

### Reviews & conversation model (Phase 6)

A **review** is one person's long-form take on one work (`reviews`, one live row per person and work, ADR-027), optionally linked to the diary entry it is about. **Comments** hang under a review, one level deep (`comments`, enforced by a trigger), and reviews and comments can be **liked** (`review_likes`, `comment_likes`, counters on the liked row). `modules/reviews` and `modules/comments` own them; likes live with the thing they like so the like and its counter change in one statement pair.

- **Who can see what.** Reviews and comments are part of the author's _public profile_: they follow the profile setting (and the private-account cap), blocks in either direction, and the account status, the same rules as `social.profileAccess`, evaluated per row by `social/visibility-sql.ts` for lists that mix many authors (ADR-029). The rating and the viewing date shown with a review follow the author's _ratings_ and _diary_ settings. Hidden is always 404, and a list simply leaves the row out.
- **Spoiler shield (ADR-028).** A review says whether it `containsSpoilers` and, for a series or season, how far (`spoiler_through_media_id`: a season or episode). The server decides per viewer: the author, a viewer who asked (`?reveal=true`) or whose `showSpoilers` setting is `always` read it; with `never` every spoiler review is shielded; with `progress` (default) the viewer must have got through the target, a single query over the viewer's `user_media` rows (`coveredTargets`). A shielded review is serialised with `body: null`, so the text is not in any response, page or preview; only the client asks for it, on request.
- **Counters.** `like_count` and `comment_count` change by atomic `+1`/`−1` in the same transaction as the row they count (guarded by the row's `INSERT … ON CONFLICT DO NOTHING` so a repeated like moves nothing); `media_stats.review_count` is a single-row delta taken last, so it cannot take part in a lock cycle with the tracking ledger. `conversation.maintain` repairs all of them nightly, and erasing an account releases its likes, comments and reviews from other rows' counters first.
- **Deleting (ADR-030).** A deleted review or comment keeps its row but loses its text and rating at once (`deleted_at`, `body = ''`); a comment with replies stays on screen as a placeholder. Tombstones older than 30 days are removed by the nightly job (a review takes its comments and likes with it).
- **Write guards.** Every write is rate-limited per route and needs a non-suspended account; text rejects control and bidi characters; React renders it as text, never as HTML.

### Lists & collections model (Phase 7)

A **list** (`lists`) is a curated, ordered collection of works and people (`list_items`: exactly one of `media_id` / `person_id`, each at most once per list), owned by one person, with a title, description, ranked flag and an optional cover (one of its works). Others can **like** (`list_likes`) and **save** (`list_saves`, private to the saver) it and **comment** on it (`comments.list_id`: a comment hangs under a review _or_ a list, ADR-017's exclusive arc). `modules/lists` owns lists, items, likes and saves; `modules/comments` serves both kinds of thread through a `subject` (`{ kind: 'review' | 'list', id }`).

- **Who can open a list (ADR-031).** The list's own visibility, on top of the owner's account: `public` as far as the owner's profile lets the viewer in (a private account caps it at followers), `unlisted` for anyone with the link (the owner exists for them and no block), `private` for the owner only. Moderation hides a list from everyone. `listVisibleTo` in `social/visibility-sql.ts` evaluates this per row for lists that mix owners (a work's lists, saved lists); the tests pin it against the profile resolver. Only `public` lists are listed on profiles and under works; unlisted ones are `noindex`.
- **Order and concurrency (ADR-032).** Items are placed with fractional keys (`lib/fractional-index.ts`) through `lib/ordering.ts`: the same placement logic as the backlog: "after / before these items" or "first / last", one write, renumbering only when keys grow long. Every change to a list or its items first locks the list's row (`SELECT … FOR UPDATE`) and bumps `lists.version`, so concurrent edits serialise, keys never collide, and the item count stays exact. A client may send the `version` it loaded; a stale one is a 409 (`version_conflict`, with the current version) instead of a lost update. Because moves are expressed relative to neighbours, two people reordering at once merge instead of conflicting.
- **Counters and cleanup.** `item_count`, `like_count`, `save_count` and `comment_count` change by atomic deltas in the same transaction as the row they count; `conversation.maintain` repairs them nightly, and erasing an account releases its likes, saves and comments from other lists first (its own lists cascade away). Deleting a list removes it, its items, likes, saves and comments at once.
- **Limits.** 200 lists per person and 1,000 items per list, enforced under a lock; works that have been merged away or flagged adult drop out of item pages (and ranks) until the Phase 10 tools move them.
- **Collaboration (designed, not built).** `list_collaborators` (list, user, role, status) would add editors; every owner check already goes through one function (`lockOwn`), `list_items.added_by` records who added what, and `version` is the conflict guard collaborators need.

## 5. Authentication & authorization

### Identity

- `users` holds identity (username, email, role, status). Credentials live in `password_credentials`; future OAuth logins are rows in `user_identities (provider, provider_subject)`, so adding "Sign in with Google/Apple" is additive.
- Usernames: lowercase canonical `^[a-z0-9_]{3,30}$`, reserved list (routes, brand, staff words), unique index. Case-insensitive by construction (input is lowercased; DB CHECK enforces lowercase). Email uses `citext` unique.

### Sessions

- 32 random bytes → base64url token given to the client; only `sha256(token)` is stored.
- Web: cookie `rewatch_session` (`__Host-rewatch_session` in production): HttpOnly, Secure, SameSite=Lax, Path=/.
- Mobile: same token as `Authorization: Bearer`.
- Expiry: idle timeout (30 days, sliding) + absolute lifetime (180 days), both evaluated by the database clock. New token on every login (no fixation). Password change revokes all other sessions; password reset, deactivation and deletion revoke all sessions. At most 50 live sessions per user.
- Session list exposes device label (parsed UA), IP (coarsened to /24 or /48), created/last used; revoke one or all.

### Emailed links

- Verification, password reset and email change use single-use tokens (`auth_tokens`), stored hashed and **bound to the address they were sent to**, so changing the email kills every link sent to the old one.
- The API never sees the plaintext: it enqueues an `auth.mail` job carrying only ids/addresses, and the worker mints the token at send time. Plaintext exists only in the email (ADR-018).
- Link pages POST the token from client code (link scanners that merely fetch the page cannot consume it) and set `Referrer-Policy: no-referrer`.
- Lifetimes: verify 48 h, reset 1 h, email change 24 h. One live link per purpose; at most one email per kind per minute.

### Brute force & abuse

- Per-IP route limits (login 10/min, signup 10/h, email-sending routes 5/15 min, token redemption 20/15 min).
- Progressive throttle in Postgres (`auth_throttle`, multi-instance safe): key `login:<identifier>|<ip>` blocks after 5 failures, key `login:<identifier>` after 20 (distributed guessing); block = 30 s × 2^(excess), capped at 15 min; counters decay after 1 h without failures. A victim on another network is only affected by the high-threshold key. Re-authentication (password confirmation on change-password/email, deactivate, delete) has its own per-account key.
- No account enumeration through login or reset: identical error for unknown accounts and wrong passwords, a dummy Argon2 verification for unknown accounts, throttle keys derived from the typed identifier (not the account), and `password/forgot` does constant request-time work (the lookup happens in the job). Signup necessarily reveals a taken email (`email_taken`), bounded by its rate limit, see plan.md Known Issues.

### Authorization

- Every protected route declares a guard: `requireAuth()`, `requireAuth({ write: true })` (refuses suspended accounts), `requireAuth({ verified: true })`, `requireAuth({ role: 'moderator' })`. Handlers read the principal with `viewerOf(request)`.
- Object-level checks live in `policy.ts` per module and in a shared **visibility resolver**: given `(viewer, ownerId, setting)` it computes the relationship (self · follower · public · blocked) once and answers `canView`. Every read path that returns user content goes through it.
- **Visibility resolver** (`modules/social/visibility.ts`): resolves the viewer's `audience` towards an owner (`self · follower · other · anonymous`) and block/mute state in one query; `canView(audience, visibility)` is the single policy for `public · followers · private` settings, and `effectiveVisibility` caps a private account's public sections at followers. Blocks hide users from each other everywhere (the blocked side gets 404). Every later module reading user content goes through it.
- Account status: `suspended` users can read but not write (an elapsed suspension counts as active); `banned` users cannot authenticate and their sessions stop resolving; `deactivated` users are invisible to others and signing in reactivates them, restoring an unexpired suspension, so deactivation cannot be used to escape one.

## 6. Feed architecture

**What an activity is (ADR-033).** A row of `activities` says "this person did this to that": a verb, the actor, the subject (`entity_id`: a diary entry, a review, a list, a work for a rating, a followed user; `scope`: the favourites category) and, for activities about a work, `media_id`. It holds no copy of the subject. The feed reads what to show from the subject through the module that owns it, and decides whether it exists and may be seen from the subject and the actor's settings, at read time. So editing, deleting, hiding, moderating or changing the privacy of the subject, and blocking, muting or unfollowing the actor, all take effect on the next read without anything having to remember to update the feed. Modules record activities with `activityRepository.*(tx, …)` inside the transaction of the change they report (no lost or phantom activity, no service cycle); the same call repeated folds into one row through `dedupe_key`.

**Folding and moving up.** An event's identity is its key: `logged:<entry>`, `reviewed:<review>`, `created_list:<list>`, `rated:<person>:<work>`, `favourited:<person>:<category>`, `followed:<person>:<target>`, `added_to_list:<list>:<person>:<six-hour bucket>`. A repeat of a bumping event (a changed rating, another addition) sets `bumped_at` to now (never backwards) and `created_at` to the earliest moment; the card for additions reads the list's items added by that person between those two moments. `bumped_at` is the only sort key: it only increases, so a keyset cursor `(bumped_at, id)` can skip something that moved up past it but can never serve something twice.

**Phase 8 (fan-out-on-read, ADR-034):**

```sql
SELECT … FROM follows f JOIN users u ON u.id = f.followee_id LEFT JOIN user_settings s …
CROSS JOIN LATERAL (
  SELECT … FROM activities a
  WHERE a.actor_id = u.id AND (a.bumped_at, a.id) < ($cursor) AND <the subject exists and the viewer may see it>
  ORDER BY a.bumped_at DESC NULLS LAST, a.id DESC NULLS LAST LIMIT $n + 1
) act
WHERE f.follower_id = $me AND f.status = 'accepted' AND <not muted> AND <actor and activity setting visible>
ORDER BY act.bumped_at DESC NULLS LAST, act.id DESC NULLS LAST LIMIT $n + 1;
```

Each followed person is one probe of `activities_actor_idx (actor_id, bumped_at DESC, id DESC)` that stops after a page's worth (the `NULLS LAST` in the ordering matches how the index is declared, which is what lets the index serve it), and the probes are merged. The visibility rules sit inside the probe, so a person whose recent activity is all hidden from the viewer cannot starve the page. The cost follows the number of people followed, not the amount of activity: with 40,000 activities and 300 followed, a page reads at most 6,300 index rows (~14 ms), asserted by `EXPLAIN` tests. A person's own page is the same query for one actor; a single activity (for a like) is the same query by id.

**Scale path (hybrid fan-out):** a `feed_entries (user_id, activity_id)` table (partitioned by hash of user_id) populated by a job on activity insert for followers of _normal_ accounts; activities from very high-follower accounts are merged at read time. The `activity` service's `feed` hides which strategy is used; switching requires no API change. Retention (pruning or range-partitioning `activities` by `bumped_at`) comes with it.

**What the card shows** comes from the owners: reviews through `reviews.byIds` (spoiler shield applied for the viewer), lists through `lists.byIds` and `lists.additions`, entries through `diary.byIds` (the rating only where ratings are visible), current ratings through `tracking.ratingsOf`, shelves through `profiles.shelves`, users through `social.summariesByIds`: one batched call each per page, so a page costs a handful of queries whatever its size.

### Notifications (Phase 9)

**What a notification is (ADR-036).** A row of `notifications` says "something happened to this person, about that": a `type`, the recipient, the subject (`entity_type` + `entity_id`: a user, review, list, comment or activity, which one follows from the type, enforced by a CHECK) and, in `notification_actors`, the people behind it. Like activities (ADR-033) it holds no copy of its subject or of anybody's words: the centre reads the title of the review, the start of the comment and the people's names from their owners when it is opened, and decides whether the notification exists for this viewer at that moment, the subject must still be live and openable by them (the same review, list and comment rules as everywhere, in SQL: `reviewOpenTo`, `listOpenTo`, `commentOpenTo`), and at least one person behind it must be an account they can see, not blocked either way and not muted. So a deleted review, a list taken private, a block, a mute, a deactivation or moderation takes effect on the next read with nothing having to find and fix copies; unblocking brings back what a block hid. What has no more reason to exist is also removed: unliking, unfollowing, withdrawing a request, deleting a comment or review take the person or the notification out in the same transaction, and the nightly job removes the rest (subjects hard-deleted behind the application's back, accounts erased).

**Grouped and single (the two keys).** Likes, saves and follows are _grouped_ (`group_key`): while the recipient has not read the notification, a new person joins it (`actor_count` + a `notification_actors` row, `bumped_at` moves to now): "Ann, Bob and 3 others liked your review of Dune". Reading it closes the group; the next like starts a new notification. This is a partial unique index (`(recipient_id, group_key) WHERE read_at IS NULL`), so two likes arriving at once land on the same row, and the row lock serialises them. Comments, replies, mentions, follow requests and accepted requests are _single_ (`dedupe_key`, unique per recipient): one per event, and repeating the event does nothing (editing a comment that mentions someone cannot tell them twice; a person named in a comment they are also replied to in gets one notification, the richer one). Exactly one of the two keys is set (CHECK). `follow_accepted` renews instead: the same person accepting again brings the old notification back as unread.

**How they are written (ADR-037).** In the transaction of the event, by `notificationRepository.*(tx, …)` called from the module that owns the event (the same pattern as activities): follow / accept / decline / unfollow / block in `social`, likes and mentions in `reviews`, likes, saves and deletion in `lists`, comments, replies, mentions, likes in `comments`, likes in `activity`. One statement does the gating and the insert: the recipient must be an account others can see, must not be the actor, must not have switched the type off, and neither side may have blocked the other or the recipient muted the actor, so nothing is ever created that its recipient asked not to get (and no query has to filter it later for those reasons; blocks and mutes are still checked at read time because they can come after). A second statement adds the person and moves the counter. Everything is keyed by the subject, so retracting one person is `(subject id, type, person)`.

**Mentions.** `@username` in a comment or a review notifies the person named (at most ten names per text; `modules/notifications/mentions.ts`; not inside an address or a link; a username is never confirmed or denied to the author). An edit notifies only the names it adds (the previous text is known under the row lock). A comment's recipients are told at most once, in order of how much it concerns them: the author of the comment replied to (`reply`), the owner of the review or list (`comment`), then those named (`mention`).

**Reading and the badge.** `GET /notifications` is one query over `notifications_recipient_idx (recipient_id, bumped_at DESC NULLS LAST, id DESC NULLS LAST)` (the partial `notifications_unread_idx` for the unread filter and the badge): per candidate row a lateral lookup of the latest three visible people and the subject check, stopping at a page. The badge counts up to 99 with the same rules, so the number always matches the list. Measured on 30,000 notifications for one person among 170,000: ~2 ms and 21 rows for a page, 100 rows for the badge, and a reader with 20,000 read notifications and 7 unread reads 7 rows (asserted by `EXPLAIN` tests). Marking read is limited to the caller's own rows; "mark all" takes the newest time the client has shown, so a notification that arrived or grew meanwhile stays unread. The web polls the badge once a minute while a tab is visible (and when it returns); there is no push yet.

**Preferences and channels (ADR-038).** One switch per type (`notification_preferences (user_id, type, in_app)`); a missing row is the default, on. Only the notification centre exists. Email and push are designed as columns beside `in_app` and a delivery step in `notify` that runs for the same recipients the in-app step accepted (digest batching and unsubscribe links belong to that work, not to this table): nothing reads the preference table except the one statement that creates a notification, so adding a channel does not touch the event sites.

**Retention.** Read notifications are kept 90 days, anything else a year (`conversation.maintain`, nightly). A notification can be a hot row (one viral review keeps one open group; each like locks it briefly): the designed mitigation is the same as for counters, buffer and fold deltas in Phase 18.

### Moderation (Phase 10)

`modules/moderation` owns reports, decisions and the moderators' reads; the modules that own content (`reviews`, `comments`, `lists`) keep owning how it is read, and call into it only for the author's notice. The whole design is in ADR-039 to ADR-043; the shape of it:

- **Reporting.** `POST /v1/reports` checks that the reporter can open the thing (through the owning module's `visibleStub`), that it is not theirs and that they are under the hourly cap (an advisory lock per reporter makes the cap exact), snapshots it (`modules/moderation/repository.ts: entity()` builds the label, path, text and a few facts in one SQL per kind) and inserts with `ON CONFLICT DO NOTHING` on the open-report unique index.
- **Deciding.** `act()` is one transaction: lock the thing (`FOR UPDATE`, the same lock the author's edit and delete take, so they serialise), check the state machine (hide / remove / restore between `visible`, `hidden`, `removed`; nothing on what its author deleted; user actions by status and rank), apply it, move the visibility counters, insert the log row, close the thing's open reports (`reports.action_id`), create the notice, enqueue the email, mirror into `audit_log`. A ban also revokes the sessions and recomputes the aggregates of every work the person touched.
- **Reading as a moderator.** The case page reads the thing without the visibility rules (`entity()`), its reports (newest first, with each snapshot) and its history; the queue is `GROUP BY (entity_type, entity_id)` over `reports_open_entity_idx` (sorted by wait or by count, keyset on the aggregate); the moderated-content list reads three tiny partial indexes; the user list is a prefix search on the username and display-name indexes (Phase 11). Measured with 60 000 open reports on 20 000 things among 200 000 resolved ones and 100 000 decisions: the queue ~57 ms, the log, a thing's reports and history, a person's history and an author's notices under 1 ms, the moderated list ~12 ms, the overview ~30 ms (asserted by `EXPLAIN` tests: no sequential scan of the big tables, rows read bounded by the open set).
- **Seen by the author.** `reviews`, `lists` and `comments` select `moderation_state`; for the rows that are not visible (only the author's own can reach the presenter) one indexed lookup of the latest `hide`/`remove` decision gives the category and the moderator's words. Comments under a moderated parent keep their place as a placeholder.
- **Staff.** `requireAuth({ role: 'moderator' })` for everything under `/v1/admin`, `{ role: 'admin' }` for the raw audit trail; a suspended moderator can read, not decide. Moderators never see email addresses; admins do.
- **Upkeep.** `conversation.maintain` also deletes resolved reports older than a year; account erasure empties the copies of text in reports about the erased person (the decision log is kept, with the person reference emptied).
- **Not here (deliberately):** auto-hiding by report count, appeals (a support process, Phase 20), email-verified gating of writes (a production-hardening policy, behind the existing `verified` guard).

### Search, discovery and the catalog merge (Phase 11)

Four modules, one idea each; the decisions are ADR-044 to ADR-048.

- **Search** (`modules/search`, behind the `SearchService` interface). A query is folded (case, accents, `ø→o`, `ß→ss`) and cut into letter-and-digit words, so no query syntax can reach a `tsquery`; a trailing year is a preference, not a filter. Each group is two statements: a CTE ranks ids (so the expensive presentation columns are computed for one page, never for every match), then the page's rows are read in that order. Scores are readable sums: exact title, title starts with the words, text rank, trigram similarity, matching year, a little popularity. **Matching is two-step:** every word a prefix of a title word is tried first (the GIN index), and trigram similarity (typos) is added only when fewer than 30 titles match that way; the choice looks at the first 30 matches whatever page is asked for, so every page of a search is ranked alike. Members search the username and display-name indexes separately and then apply visibility (an OR across two tables would read both); lists and reviews materialise their matches from their own partial indexes first (otherwise the planner starts from the owners). Pages are offset windows into the best 100.
- **Import on miss** (`modules/catalog-import`). `MediaProvider.search(kind, query, limit)` for TMDB, AniList, MusicBrainz and the offline fixtures; `lookup.ts` asks the enabled providers in parallel (six-second timeout each, a failed one is reported and not cached, answers kept 15 minutes), dedupes the same title and year from two providers, and marks what the catalog already holds. A request is one transaction: the person's advisory lock (so the hourly allowance is exact), the thing's advisory lock (so only the first request queues the job), the 500-open ceiling, the row and the job. The importer is unchanged: its conservative identity rules (ADR-023) decide whether the result is a duplicate.
- **Discovery** (`modules/discovery`). The hourly `discovery.scores` job writes the scores on `media_stats` (DATABASE.md § 11); each Explore shelf is its own request. Works shelves are one index walk (`media_stats_*_idx`) joined to `media`; **popular with people you follow** probes each followed person on their own (`LATERAL`, the visibility of that person's ratings or diary checked inside the probe), so its cost follows the number of people followed, not the number of members; lists and reviews use the viewer's visibility in SQL. Nothing is cached yet (every shelf is milliseconds; measured below).
- **Merge** (`modules/catalog-merge`). One transaction under a global advisory lock: both rows locked, a temp table `merge_pairs(loser, survivor)` built from the pair and its children matched by season / episode / disc and track number, children only the duplicate has re-parented, then each table that points at a work is rewritten through that table, collisions first (DATABASE.md § 11). Statistics of every touched work are recomputed in the same transaction; series progress is repaired right after commit. The row stays as a redirect, every reader already follows `merged_into_id`, and the merge is logged (`catalog_merges`) and audited (`catalog.merge`).

Measured (60 000 works, 25 000 members, 8 000 lists, 30 000 reviews, 120 000 diary entries; `EXPLAIN` tests, nothing sequential on the shelves): works search 10–30 ms, member search 0.2–5 ms through the indexes (20 ms when the planner rightly scans 25 000 rows), lists 1–7 ms, reviews 9–75 ms (the cost of a very common word grows with the reviews containing it), every Explore shelf of works 0.1 ms, popular lists 16 ms, popular reviews 35 ms, popular with 300 followed people 26 ms, browse popular / top rated 0.2 ms, newest in a decade 6 ms, the score job over 60 000 rows under a second; merging a duplicate that 20 000 people tracked (half of them also the survivor), with 20 000 diary entries and activities, 3 000 reviews and 3 000 lists: 2.5 s.

### Statistics (Phase 12)

One module, `modules/statistics`; the decisions are ADR-049 and ADR-050. A person's page is a few range scans of precomputed rows, and the rows are kept up to date by the same transaction that changed the tracking.

- **One definition.** `contribution.ts` holds a single SQL query: what a set of a person's works contributes to `user_feature_stats`, `user_period_stats` and the counters of `user_stats` (DATABASE.md § 12). A viewing is a diary entry or, for a work with none that is completed or rated, one implicit viewing on the day it was completed or rated; titles (films, series, albums) carry the genres, decades and people, episodes and tracks only count as parts and give hours. Contributions of different works simply add, because a work's contribution depends only on that work's own rows and on the catalog.
- **Retract and re-apply.** `StatsTracker.touch(ids)` records what the works contribute _before_ a write; `settle()` computes it _after_ and applies the difference with atomic deltas (an update of the rows that exist, an insert of the missing ones, a delete of those that reach zero; counters clamp at zero so drift never fails a request). It runs inside the person's tracking lock, so one person's rows have one writer at a time, and inside a savepoint, so a fault in statistics never fails the person's write: the baseline marker (`stats_checked_at`) is cleared and the rows are rebuilt on the next write, read or night. The same query over _all_ the person's works is the full recompute, which is what reconciliation diffs against; "incremental equals recompute" holds by construction and is the central test (random operation sequences, compared after every step; removing any `touch` call from the code makes it fail within a few steps).
- **Baselines.** New accounts start with a valid empty baseline (a trigger). Accounts that existed before the migration, and everyone who tracks works that a moderator merged, have none: their rows are built at their first write, their first stats page, or by the nightly `statistics.reconcile` job, whichever comes first. The job then re-checks the people checked longest ago, a few hundred a night, repairing and counting any difference. Catalog changes (a genre added by a re-import) are the one thing no transaction of the person's sees, so they reach the numbers at the next rebuild; people merges do not invalidate anyone (a famous actor has a million viewers).
- **Reading.** `GET /users/:username/stats` takes the person through `social.sectionOwner(…, 'diary')`: no new setting, the diary's visibility is the statistics' visibility, ratings figures follow the ratings setting, the backlog size the backlog setting. Top lists are one windowed query over the person's rows of the period (the key is `(user, period, feature, id, category)`, so a list is one range); names come from the genres table and the people service. When ratings are hidden the order of equal entries uses no rating at all.
- **Keeping the cost independent of the catalog.** Every catalog lookup in the query is a `LATERAL … OFFSET 0` subquery driven from the person's rows, so the planner probes the catalog by key once per viewing. Left to itself it chose to walk every work of the catalog for each viewing (14 s for a heavy person, tens of milliseconds for someone with a dozen films) and to probe the 404 000 genre pairs from the genre side; a volume test now asserts that no catalog table is ever scanned when a person is rebuilt.

Measured (a person with 4 000 films, 150 series with 3 600 episodes, 150 albums and 12 000 diary entries, about 20 000 stored figures, among 60 000-odd rows of other people): the page reads in 3–15 ms (the list queries 0.1–3 ms, all index range scans); a diary log costs 33 ms against 26 ms for a person with nothing (the cost follows the work touched, not the history); a rating, a status change or an un-watch about 26 ms; marking a 60-episode series watched 90 ms and clearing it 48 ms; a full rebuild of that person 0.65 s, and 0.5 ms of contribution queries for someone with one film. The nightly job rebuilds a first-time person in about 15 ms of work (60 ms on Docker Desktop for Windows, see ENVIRONMENT.md) and re-checks a valid one in about 12 ms.

## 7. Background jobs

pg-boss on the same Postgres: transactional enqueue (job created in the same transaction as the domain change via `fromDrizzle(tx)`: no lost or phantom jobs), retries with backoff, cron schedules, singleton keys for dedupe. Jobs: email, catalog import/refresh, counter reconciliation, trending/popularity scores, taste features, taste matches, recommendations, recap generation, account purge, OG card pre-render.

Implemented (Phase 2):

- `src/jobs/types.ts`: job names, payload types, the `JobQueue` interface services depend on.
- `src/jobs/pg-boss.ts`: queue policies (`QUEUES`), cron `SCHEDULES`, and three roles: **installer** (`npm run db:migrate` creates/migrates the `pgboss` schema and syncs queue policies), **producer** (API process: enqueue only), **worker** (`src/worker.ts`: handlers, maintenance, cron).
- `src/services.ts`: composition root shared by API and worker; `createJobHandlers` maps each job to a service method.
- Tests use `InlineJobQueue` (jobs run on `drain()`); `test/jobs.test.ts` exercises real pg-boss (transactional enqueue, worker delivery).

| Queue                   | Trigger                                        | Work                                                                                                                                                                                                                                     |
| ----------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.mail`             | signup, resend, forgot, change email/password  | mint link token + send email (6 retries, backoff)                                                                                                                                                                                        |
| `account.purge`         | daily 03:17 UTC                                | hard-delete accounts 30 days after a deletion request                                                                                                                                                                                    |
| `auth.cleanup`          | hourly                                         | delete dead sessions, spent tokens, stale throttle rows                                                                                                                                                                                  |
| `catalog.import`        | moderator request, a person's request, refresh | fetch a work from a provider and import it (8 retries, backoff from 1 min), then close the open `catalog_requests` for it                                                                                                                |
| `catalog.refresh`       | daily 04:23 UTC                                | enqueue re-imports of works not refreshed for 30 days (network providers only); prune `provider_fetches` > 7 days                                                                                                                        |
| `social.reconcile`      | daily 03:41 UTC                                | recompute follower/following counters, repair drift                                                                                                                                                                                      |
| `discovery.scores`      | hourly at :13                                  | recompute popularity, acclaim and gem scores and the trending score of every work (`media_stats`), set back to zero what has no recent event                                                                                             |
| `tracking.reconcile`    | daily 03:53 UTC                                | recompute per-work aggregates (ratings, completions, backlog, likes) and series progress counters, repair drift                                                                                                                          |
| `statistics.reconcile`  | daily 04:29 UTC                                | rebuild the statistics of people without a baseline (existing accounts, after a merge of works, after a fault), then re-check those checked longest ago, up to 500 a night within ten minutes, repairing any difference                  |
| `taste.refresh`         | every 15 minutes                               | work out the taste profile of up to 300 people whose statistics changed since their profile was made (and of people who have none), oldest change first                                                                                  |
| `taste.maintain`        | daily 04:47 UTC                                | count how many people have each trait (rarity) afresh, re-work the 300 oldest profiles so they follow the new counts, drop match caches older than 30 days                                                                               |
| `moderation.mail`       | warn, suspend, unsuspend, ban, unban           | email the person the decision and the moderator's words (6 retries, backoff); carries the decision's id only                                                                                                                             |
| `conversation.maintain` | daily 04:11 UTC                                | repair review / comment / like counters and per-work review counts; remove deleted reviews and comments older than 30 days; drop activities and notifications whose subject is gone, apply notification retention, repair their counters |

Migration path: when job volume or latency requires it, swap the `Queue` adapter to BullMQ/Redis or a cloud queue; handlers are framework-agnostic functions.

## 8. Search

`SearchService` interface with a Postgres implementation (built in Phase 11, see § 6 "Search, discovery and the catalog merge"): `tsvector` (weighted title / original title, accents removed) for words and prefixes, `pg_trgm` similarity for typos as the fallback, popularity as a small boost, per-type queries run in parallel with small limits. When scale or relevance demands it, a Meilisearch / OpenSearch implementation is fed by an outbox / job: the interface and result shape stay the same. Cost to watch: reviews with a very common word (Phase 18).

## 9. Taste (built, Phase 13), recommendations and moods (built, Phase 14)

`modules/taste` is `algorithm.ts` (arithmetic only: no database, so every rule is unit-tested), `repository.ts` (all the SQL), `service.ts` (freshness, presentation, the jobs) and `routes.ts`. Reads: `GET /v1/users/:username/taste`, `GET /v1/taste/match/:username`, `GET /v1/me/taste/people`.

**Taste DNA (a person's traits).** Read from the person's all-time `user_feature_stats` rows, the one definition of what they watched (ADR-049/057), so the profile can never disagree with the statistics page. For each feature of type kind, genre, format, decade, director, creator, actor or artist: `weight = sqrt(titles) × idf × affinity`.

- `idf = 1 + ln((people + 1) / (holders + 1))` over the people who have a profile (`taste_feature_df`, counted nightly): what everybody watches counts for less, a rare thread counts for more.
- `affinity` is 1 for a trait the person rated none of, and rises to 1.5 or falls to 0.5 with how far they rate it above or below **their own mean** (damped by three pseudo-ratings, so one 5-star film is not a passion): a generous rater is not a fan of everything.
- The strongest 4 / 24 / 8 / 14 / 30 / 30 / 40 / 40 of each type are kept (`TASTE_TRAIT_LIMITS`), a person counts from two titles, and each type is scaled to unit length so that the cosine of two people's traits of one type is a plain dot product in SQL. Ties break on titles then key: the result never depends on row order.
- **When it is worked out.** `user_stats.stats_changed_at` is stamped by the one function that applies statistics changes, so any change to the rows, however it came about (a rating, an episode, a merge, a repair), leaves the profile stale. A read of a stale profile works it out first, under the person's tracking lock (read-your-writes); `taste.refresh` does it every 15 minutes for everyone else; `taste.maintain` counts rarity afresh each night and re-works the oldest 300.

**Taste Match (A, B)** is the sum of three parts, each worth at most its weight and earned as `1 − exp(−evidence / scale)` of it (ADR-059):

1. _What they lean towards_ (weight 0.40, evidence = titles of the smaller profile, scale 8): the weighted mean of the cosines of the trait types both have (genres 3, directors 2, artists 2, formats, decades, creators, actors 1, kind 0.5).
2. _How they rate what both rated_ (0.30, evidence = titles rated by both, scale 5, at least 3): the **mean-centred cosine** of the pairs, each rating centred on its owner's own mean, from −1 (opposite opinions, which subtract) to 1; undefined (and so absent) if one of them rated all of them at their own mean.
3. _What both love_ (0.30, evidence = favourites in common, scale 3): the cosine of the two sets of favourites (rated four stars or more, or liked), each favourite weighted by `idf` over the people who rated, completed or liked it: sharing a niche favourite counts more than sharing _Interstellar_.

The score is `round(100 × clamp(Σ part))`: symmetric by construction, within 0–100, monotone in the evidence (one more thing in common never lowers it) and never high on little evidence (three shared ratings earn 45% of the ratings part). Calibration was done on personas (twins 85+, near twins 60–75, genre cousins 20–30, strangers 0–10, opposite opinions near 0, a newcomer with two titles under 25) and is asserted by tests. The explanation (shared favourites, the widest disagreements, traits both lean towards, traits only one has) is worked out for the pair page only. The evidence itself comes from three queries over a batch of candidates (the viewer's ratings and favourites against each candidate's, the dot products of the trait rows, the types each has); the same arithmetic over an in-memory world (`test/support/taste-world.ts`) is the reference the database results are compared with.

**People with your taste.** Candidates come from three index-served signals (ADR-061): the viewer's strongest distinctive traits (`user_taste_features_feature_idx`, the 60 strongest holders of each of 24 traits), who loves what the viewer loves (60 favourites, up to 40 lovers each) and the people followed by the people they follow; decades and the kind of thing never select candidates. Up to 150 candidates that the viewer may be offered are scored and cached in `taste_matches` (one row per pair, `user_a < user_b`), the list is read from the cache by its two indexes, and eligibility is applied again at read time per row (ADR-060): profile, diary and ratings open to the viewer, no block either way, not muted, not followed, at least five titles, score at least 20. A person's list is worked out when they open it and kept six hours (or until their own profile changes), and one request at a time works it out (`pg_try_advisory_xact_lock`).

**Privacy (ADR-060).** The profile and the match need the diary **and** the ratings to be open to the viewer, because the profile is read from both (the weights carry the person's ratings); no new switch. A hidden section is a 404, indistinguishable from a missing person. The viewer's own settings do not matter for a match they ask for (it compares what the other person shows them).

**Recommendations (ADR-063/064).** `modules/recommendations` is `algorithm.ts` (arithmetic only), `repository.ts` (the SQL), `service.ts` (working the picks out, presenting them) and `routes.ts`. Reads: `GET /v1/me/recommendations`, `GET /v1/me/recommendations/hidden`; writes: `PUT|DELETE /v1/me/recommendations/:mediaId/feedback`.

A pick rests on four independent signals, each from 0 to 1 (the neighbours' may be negative), added by share and scaled by quality:

1. _Content_ (0.40): the work's features, in the vocabulary of taste (its category, genres and formats, decade, directors, creators, artists and first five billed), against the person's stored traits. Per type the work is a binary vector of unit length and the person's traits have unit length too, so the cosine is the sum of the person's weights of the work's features over `√n`; the types are weighted as in a match (genre 3, director and artist 2, format, decade, creator, actor 1, kind 0.5), and a type counts only when both have it (a work with no credits imported is not marked down; a feature the work has and the person lacks counts against it).
2. _Neighbours_ (0.25): the up-to-40 closest people from the match cache whose diary and ratings are open to the viewer and who are not muted (followed people are included; the match list leaves them out only because they need no introduction). Each opinion is the rating centred on its owner's own mean (±30 points is full, a like is 1), weighted by how alike they are (the match score over 100), averaged with a doubt of one neighbour at zero: one person's word is a hint, ten people's nearly a verdict, and the dislike of similar people lowers a score.
3. _Following_ (0.20): `1 − exp(−n/2)` for the `n` people the viewer follows (most recent 300, ratings open, not muted) who rated it four stars or more in the last 120 days.
4. _Related_ (0.15): a sequel, prequel, remake, adaptation, spin-off or soundtrack of a work they rated four stars or more or liked (full for a like or a rating of 100, a third at 80, none at 70 or less), scaled by how close the relation is.

The sum is multiplied by `0.6 + 0.4 × quality` (the Bayesian acclaim: 40 or less is 0, 100 is 1, an unrated work 0.5), and a work needs 0.1 to be a pick. A signal is named as a source only when it earns at least 0.02 of the score, and taste only when a genre, a person or an era can be named. Calibrated on a science-fiction fan (a Villeneuve film in their genre first, other science fiction, a thriller, then a western and a romance below the line; a sequel to a five-star film surfaces whatever its genre).

**Candidates are all reached through an index** (`SEARCH` in the repository): the 8 strongest genres and formats of the viewer's taste (the 40 best rated works of each, by the genre index), their 16 strongest people (12 each, by the credits index), the 80 works they loved and their relations, the 40 neighbours' best rated (by the per-person rating index), and the recent loved ratings of the followed people (each probed on its own, `LATERAL`), every one leaving out what is already theirs (`notYetMine`: a status, rating or like, a diary entry, the backlog, a hidden choice). The pool (a few hundred works) then gets its features, the neighbours' opinions and its quality in four queries and is scored in code. Per category (film, series, anime, album; exclusive as in the statistics) the best 40 are kept after a diversity pass in which a pick loses 15% of its score for each pick of the same director or artist already chosen; the score stored is the one a pick was chosen at, so ordering by score keeps the chosen order.

**The cache and when it is read.** `recommendations` holds the picks per person (sources and reasons that are facts about the work and the person's own history: a matching trait, a related work they loved), worked out when the page is opened and kept six hours or until the profile was worked out again (`user_taste.recs_computed_at`), one request at a time (`pg_try_advisory_xact_lock`), dropped after fourteen days by the nightly job. Whatever is read is filtered again: listed, and not theirs by now (watched, rated, queued, hidden), so a pick vanishes the moment it is rated. Names, pictures and the people behind a pick are looked up **at read time** (ADR-064): followed people are named only while their ratings are open to the viewer, they are not muted and no block exists; neighbours are counted from the current list; a pick that rested only on people nobody can be named for any more is dropped; every pick keeps at least one reason (when nothing else is true, how well it is rated). Below five titles the page is what is well rated (the best acclaimed works the viewer has not got, of the kind asked for); when the personal picks run out it is filled the same way, and `personal` says how many were picked.

**Feedback.** `recommendation_feedback` (one row per person and work: `dismissed`, `not_interested`, `already_seen`) hides a work from the person's picks and mood pages for good. Private, no effect on the profile, with an undo and a list. Allowed to a suspended account (a private preference, nothing is posted).

## 9a. Moods (ADR-062)

`modules/moods`. The vocabulary is curated in code (`MOODS` in `@rewatch/contracts`: slug, name, tagline, the kinds of work it is for and a map of genre slugs to a hint from 0 to 1), seeded into `genres` with type `mood` by migration 0014 and kept equal by a test; fifteen moods: feel-good, cozy, funny, romantic, heartbreaking, tense, scary, dark, mind-bending, epic, adrenaline, thought-provoking, chill, energetic (albums), melancholy.

A work's strength in a mood is `score = 1 − (1 − derived)(1 − votes / (votes + 2))`, a generated column of `media_moods`: each part can raise it and neither can lower it, so a vote never hurts and a genre never hides a crowd. `derived` is what the genres suggest, `1 − Π(1 − 0.6 × hint × genre weight)` over the work's genres (two weak hints add up, one strong one is enough), capped at 0.7 so that votes can beat it, for top-level films, series and albums of a kind the mood is for; `moods.refresh` (hourly) sets it, writing only what changed. `votes` counts the people (banned accounts excluded) who tagged the work with the mood; `PUT|DELETE /v1/media/:id/moods/:slug` takes a per-(work, mood) advisory lock, changes `media_tag_votes` and recounts that one pair, and the same job recounts every pair afresh and repairs drift. A work is in a mood from 0.35: two votes, or one vote and a hint of its genre; a person who has tagged a work always sees their own tag, whatever the crowd says.

Who may tag: signed in, not suspended, and having rated, liked or finished the work (so a tag is someone's judgement, not a click), at most five moods per work, a mood the work's kind can have; tags are never attributed in any response. The merge tool moves tags to the surviving work (one per person and mood), recounts them, drops the duplicate's mood rows and moves the choices to hide a work; an erased account's tags are released and recounted in the purge transaction.

**Reads.** `GET /v1/moods` (with how many works are in each, of a kind or all), `GET /v1/moods/:slug` (works ordered by `score × (0.5 + 0.5 × quality)`; signed in, what is theirs is left out unless `seen=show`; `limit` 1–48, `offset` up to 480, `hasMore`), `GET /v1/media/:id/moods` (what it feels like, whether the viewer may tag it and why not). Open to visitors. A mood page is one ranked query over the mood's works (20 ms for 6 250 works).

## 9b. Discussions (ADR-065…067)

`modules/discussions` (repository, service, routes) owns the starter: a title and optional text about one work or one person, its votes, its lock and pin, its spoiler shield and the lists. Everything said **under** it is a comment (`comments.discussion_id`), handled by `modules/comments`, which asks the discussions service two things: is it open (`visibleStub`, `lockForReply`) and is the viewer behind its shield (`shieldedFor`).

**Visibility.** The same rules as reviews, evaluated per row: the author must exist for the viewer (visible account, no block either way, profile open to them; `profileVisibleTo`), the discussion must be live and `visible`, and the work or person must still stand (not merged away, not hidden as adult). The author reads their own moderated discussion with a notice (`readableBy`); nobody else does, and nobody reads its replies. Votes, replies, reports, lists and notifications use the strict fragment.

**Lists are served in index order (ADR-066).** A first version joined the people table into the listing query and let the planner choose; at 200 000 discussions it started from the 3 000 authors, probed the discussion table for each and sorted the result (150–300 ms). The lists now take the author and the subject as `LATERAL … OFFSET 0` lookups per candidate row, in the order of the partial index, so the query stops after a page: the same lists take 0.4–1 ms at that volume (asserted, with the index used, by `discussions-performance.test.ts`). Pinned discussions are read on their own (`discussions_pinned_idx`) and prepended to the first page only.

**Spoiler shield.** A discussion says whether it `containsSpoilers` and, for a series or season, how far (the review rules, reused: `coveredTargets`, `isShielded`). Behind the shield the server sends no text **and no replies** (the replies talk about it; `GET …/comments` is empty and so is `GET /comments/:id/replies` for one of its replies), and a notification about a reply carries no excerpt. The title is always shown (a list can never give anything away; the editor and the Guidelines say to keep it spoiler-free). `?reveal=true` lifts the shield for that request. A person's discussion cannot be marked as spoilers: spoilers are measured against a work.

**Locking and pinning.** A discussion's author, or a moderator, closes it to new replies; what a moderator closed (`locked_by_staff`) only a moderator opens. A reply takes the discussion's row `FOR KEY SHARE` and checks the lock; a lock takes it `FOR UPDATE`, so a lock waits for replies under way and a reply that starts after it is refused, while replies do not queue on one another (a first version took `FOR NO KEY UPDATE`, which formed a lock cycle with a moderator hiding a reply, found by reading the lock orders and now covered by a concurrency test). Pinning is for moderators, three per work or person, counted under an advisory lock; a moderator's lock or pin is recorded in the audit trail. Neither is a sanction, so neither goes through the decision log.

**Moderation.** `discussion` is a fifth thing that can be reported and decided on (hide, remove, restore, with the author's notice); a reply is a `comment`, labelled "Reply in the discussion “…”", and hiding it moves the discussion's `reply_count`. A moderated discussion cannot be locked, pinned or edited (the moderator restores it first). The author of a discussion does **not** moderate it: unlike a review's or a list's owner they cannot delete other people's replies (they report them).

**Notifications.** No new type: a reply tells the author of the discussion (`comment`) and the author of the reply replied to (`reply`), `@name` in the text or in a reply tells the person (`mention`, whose subject may now be a discussion); the preference switches are the existing ones. The visibility of a notice is checked when it is read (`discussionOpenTo`).

**Counters and cleanup.** `vote_count` and `reply_count` change by atomic deltas in the transaction of the row they count; a new reply also moves `last_activity_at` (a deletion does not take it back). `discussions.maintain` (inside `conversation.maintain`) recounts both and removes tombstones after 30 days; erasing an account takes its votes and replies out of other people's discussions' counters, and its own discussions go with it. The merge tool moves discussions (and their spoiler scopes) to the surviving work or person.

**Limits.** Ten discussions an hour per person (a per-person advisory lock and a count, so the cap is exact across instances); route limits on every write; titles are one line of at most 140 characters, text at most 10 000, replies at most 5 000.

**Database setting.** The application's connections run with `jit = off`: with a few more branches in the notification centre's visibility checks the badge query crossed PostgreSQL's JIT threshold and spent 170 ms compiling for 2 ms of work. Every query this application runs is short.

## 10. Frontend architecture

- **Rendering:** RSC for pages (SEO, OG, fast first paint). Client components only for interactive islands (rating widget, log sheet, follow button, list builder).
- **Data:** `lib/api/server.ts` (server-side fetch with forwarded cookie, `cache: 'no-store'` for personalised data, tagged revalidation for public media data) and `lib/api/client.ts` (browser fetch to `/api/v1` with JSON + error envelope parsing). Contracts from `@rewatch/contracts` give end-to-end types.
- **Routing:** `/@username` → rewrite → `/u/[username]`; media under `/<kind>/[slug]`.
- **Design language:** dark-first editorial, artwork dominant, serif display headings, restrained neutral palette with one accent; motion only to communicate state (hover, sheet open, optimistic toggle). Skeletons mirror final layout. Empty states invite the core loop ("Log your first film").
- **Accessibility:** Radix primitives for dialogs/menus/popovers, visible focus rings, rating widget operable by keyboard (arrow keys, 0.5 steps), colour contrast AA in both themes, `prefers-reduced-motion` respected.

## 11. Security architecture

| Threat                            | Control                                                                                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credential stuffing / brute force | Rate limits, progressive throttle, Argon2id cost, breach-safe responses                                                                                                                                                      |
| Session theft                     | HttpOnly/Secure/SameSite cookies, hashed tokens at rest, revocation, short idle expiry                                                                                                                                       |
| CSRF                              | SameSite=Lax + Origin check on unsafe methods for cookie auth; JSON-only bodies                                                                                                                                              |
| XSS                               | React escaping; no `dangerouslySetInnerHTML` for user content; CSP; sanitised link rendering                                                                                                                                 |
| SQL injection                     | Parameterised queries only                                                                                                                                                                                                   |
| IDOR / broken access control      | Server-side policies on every object access; tests per privacy matrix                                                                                                                                                        |
| Upload abuse                      | Raw `image/*` bodies only (not CORS-simple), 5 MB limit, format sniffed from bytes, decompression-bomb pixel limit, re-encode to WebP at fixed size (metadata stripped), random server-issued keys, only tracked keys served |
| Enumeration / scraping            | Rate limits per IP & session, cursor pagination with capped page sizes                                                                                                                                                       |
| Abuse & harassment                | Block/mute, reports, moderation actions, audit log                                                                                                                                                                           |
| Secrets leakage                   | Env-only secrets, redaction in logs, Zod response schemas prevent over-sharing                                                                                                                                               |

## 12. Scaling analysis

| Scale          | Shape                                                                                                                       | What matters                                                                           | Plan                                                                                                                                                                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **10k users**  | Single API instance + single Postgres (small). ~100k ratings.                                                               | Correct schema & indexes                                                               | Everything as designed; no caching required.                                                                                                                                                                                                                                                                                              |
| **100k users** | 2+ API instances, 1 worker, managed Postgres with PITR. ~10M ratings/diary rows, ~5M follows.                               | Rate limits shared across instances; image delivery                                    | Redis for rate limit + hot read cache; CDN for images & OG cards; pg-boss fine.                                                                                                                                                                                                                                                           |
| **1M users**   | API autoscaled, several workers, Postgres primary + read replicas. ~100M+ user_media rows, ~50M follows, activities ~1B/yr. | Feed latency for heavy followers; counter hot rows; search relevance; stats/taste jobs | Read replicas for feed/search/profile reads; hybrid fan-out-on-write feed; batched counter deltas for hot media; partition `activities`, `diary_entries`, `notifications` by time (monthly); dedicated search engine; taste jobs incremental (dirty-user queue).                                                                          |
| **10M users**  | Multi-region read edge, sharding considered. Billions of rows in user_media / listens.                                      | Write throughput, storage, recomputation costs                                         | Partition `user_media`/`diary_entries` by hash(user_id); listen events in a separate append-only (possibly columnar) store; recommendations via offline pipeline (embeddings, ANN via pgvector or dedicated vector store); move queue to a broker; consider Citus/sharding by user_id for user-owned data while catalog stays replicated. |

Design choices made now to keep that path open:

- **UUIDv7 everywhere**: no central sequence bottleneck, time-ordered locality, globally unique across shards, natural cursors.
- **User-owned tables keyed by `(user_id, …)`**: they shard/partition by user cleanly.
- **Catalog separate from user data**: read-heavy and cacheable/replicable independently.
- **Counters in separate stats tables**: hot-row updates don't bloat or lock the main rows; can switch to delta batching transparently.
- **Activities/notifications are append-mostly logs with (type,id) references**: partition-friendly, no cross-partition FK constraints needed.
- **Interfaces at the seams** (FeedService, SearchService, Queue, MediaProvider, ObjectStorage, EmailSender): infrastructure can change without touching domain code.
- **No unbounded queries**: every list endpoint is paginated with capped limits; aggregates are precomputed.

---

## 13. Deployment & releases (Release 1.0)

How the code in this repository becomes rewatch.cc, and how it changes afterwards. Step by step: [DEPLOY.md](DEPLOY.md); how to cut a release: [CONTRIBUTING.md](CONTRIBUTING.md#releases).

```
GitHub  main ──(PR, CI)──▶ Release workflow ──▶ tag vX.Y.Z + GitHub Release + CHANGELOG.md
                                      └──▶ branch "production" ──▶ Portways rebuilds both projects
Portways   rewatch-web  (apps/web/Dockerfile)  ──▶ rewatch.cc
           rewatch-api  (apps/api/Dockerfile)  ──▶ api.rewatch.cc   (migrate → API + worker)
           PostgreSQL add-on (16+) · S3 storage add-on
```

- **Two images, one build context.** Portways builds one directory per project, so the web app and the API are two projects on the same repository, each built from its own Dockerfile with the repository root as context (the workspace packages and the lockfile are outside the app folders). Both are multi-stage on `node:24-bookworm-slim`, run as the unprivileged `node` user, and have a health check. The web image is Next's `standalone` output (about 390 MB, ~95 MB of memory at rest); the API image holds the tsup bundle, the production dependencies and the `drizzle/` migrations (about 480 MB, ~230 MB at rest with the worker).
- **The API container does the whole back end.** Its command applies the migrations (`dist/db/migrate-cli.js`, retrying while the database starts, under an advisory lock so containers starting together take turns), then runs `main.js`, which starts the API and, `RUN_WORKER=true`, the image's default, the worker in the same process on its own connection pools (`worker-runtime.ts`; `worker.ts` is the same runtime as a process of its own). pg-boss is safe with several workers, so splitting them later is a setting.
- **Configuration is runtime, except what the browser needs.** One image runs anywhere: the API's address (`API_INTERNAL_URL`) is read when the web server runs, which is why the `/api/v1` hand-over is `src/proxy.ts` and not a `rewrites()` entry (a rewrite's destination is frozen when the site is built). Only `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_CONTACT_EMAIL` are compiled in, and the Dockerfile defaults them to the production values.
- **The visitor's address.** In production every request reaches the API from the web server, through Cloudflare, so `request.ip` is never the visitor. The web server reads the address from the header Cloudflare fills (`CLIENT_IP_HEADER`), rebuilds `X-Forwarded-For` and two `X-Rewatch-*` headers from it (dropping the browser's), and signs them with a secret both servers hold (`PROXY_SECRET`); the API believes them only with the secret (`clientIpOf`, constant-time compare), falls back to the edge header for direct callers, then to `TRUST_PROXY`. Checked in a real browser against the production images: a visitor who changes `X-Forwarded-For` on every attempt is still limited, and a second visitor is not.
- **Uploads leave the container.** `ObjectStorage` has a third driver, S3-compatible (`lib/storage-s3.ts`, AWS SDK v3, path-style, checksums only when required so MinIO and friends accept it). The API reads and writes with its own credentials and serves the bytes (`GET /v1/files/*`, immutable), so the bucket is private. In production the configuration refuses to start without it unless local disk is chosen on purpose, because a deploy replaces the container's disk.
- **First admin and a non-empty catalog without a shell.** `ADMIN_EMAILS` promotes whoever _verifies_ a listed address (the unverified sign-up proves nothing), when they verify and once at start; `CATALOG_BOOTSTRAP` loads about fifty well-known titles while the catalog has fewer than forty works, under an advisory lock, skipping what is present, then refreshes the Explore scores. Both are idempotent and safe to leave on.
- **Consent is recorded.** Signup requires `acceptTerms` and stores `users.terms_accepted_at` and `terms_version` (`TERMS_VERSION` in the contracts); the minimum age is `MINIMUM_AGE` (16). The legal pages (`/terms`, `/privacy`, `/cookies`, `/guidelines`, `/contact`) state what the code does: one essential cookie, no trackers, 30-day deletion grace.
- **Versions.** One number for the whole repository (root and every workspace `package.json`), Semantic Versioning, Conventional Commits. The API reports it (`/v1/health`, the OpenAPI document) and the footer shows it. A release is a click: the workflow requires CI to have passed on the latest `main`, bumps, writes the changelog from the commits since the last tag (or uses a hand-written section), commits, tags, publishes the GitHub Release and fast-forwards `production`. The platform deploys `production` only, so a deploy is always a numbered release.
- **What is not there yet:** more than one API replica (rate limits are in memory, Redis, Phase 18), a CSP for the site (Phase 20), error tracking and metrics, a bot challenge on signup, a self-service data export.

## Architectural Decision Records

**ADR-001 Monorepo with npm workspaces.** Shared contracts between API and web without publishing packages. npm is installed everywhere; pnpm/turbo can be added later without restructuring.

**ADR-002 Fastify API separate from Next.js.** See §1. Fastify: fast, schema-first, mature plugin ecosystem (helmet, rate-limit, cookie, swagger).

**ADR-003 PostgreSQL (16 or newer, developed on 18) + Drizzle.** Drizzle keeps queries close to SQL (important for keyset pagination, partial indexes, CTEs), gives inferred types without codegen, and generates SQL migrations we review and can hand-edit. Functions/triggers live in hand-written migrations.

**ADR-004 UUIDv7 keys.** Native `uuidv7()` in PG18; the baseline migration supplies an equivalent function on older servers (a millisecond timestamp, random bits, version and variant set), which is how it runs on the PostgreSQL 16 that Portways offers. Sortable by creation time → efficient B-tree inserts and keyset cursors (`id < $cursor`). Public ids are UUIDs; human-readable slugs for media, people and lists.

**ADR-005 Single polymorphic media table.** Avoids duplicating ratings/reviews/lists per media type. Kind-specific attributes go in typed nullable columns where commonly queried (runtime, season/episode numbers, release date) and `attributes jsonb` for rare, display-only extras. Hierarchy validated by trigger.

**ADR-006 One people table.** Actors, directors and musicians overlap in reality (e.g. musician-actors); one row per human/group avoids duplicate identities. Roles live on credits.

**ADR-007 Anime/documentary as formats.** Structural kind determines behaviour (episodes, progress); format is a classification. Avoids an "anime series" kind that duplicates "series".

**ADR-008 Ratings normalised 1–100.** Half-stars map to 10, 20 … 100. A future 10-point or 100-point scale needs no migration of stored data.

**ADR-009 Separate concepts.** Rating (quality judgement), like (heart/affection, Letterboxd-style), review (text), favourite (profile-pinned identity), backlog (intent), diary entry (an occurrence). Each has its own storage so they can evolve independently and be combined freely.

**ADR-010 Opaque, hashed session tokens.** Revocable instantly (unlike stateless JWTs), one mechanism for cookie and bearer clients, DB lookup is a single indexed read (cacheable later).

**ADR-011 Feed fan-out-on-read first.** Simplest correct design with good performance at early scale; hybrid fan-out designed and isolated behind `FeedService`.

**ADR-012 pg-boss.** Transactional enqueue on the same database removes a whole class of consistency bugs at early scale; replaceable adapter.

**ADR-013 Postgres search first.** FTS + trigram is sufficient early and avoids sync infrastructure; interface allows swapping.

**ADR-014 MediaProvider abstraction.** Multiple providers, normalisation, fixture provider for offline dev and deterministic tests.

**ADR-015 Text + CHECK for closed enums.** Cheaper to evolve than native enums (adding a value = replacing a CHECK in a migration, no type rewrite pitfalls). Lookup tables when rows carry metadata (`media_kinds`, `genres`).

**ADR-016 Fractional indexing for ordering.** Reordering one item updates one row (no renumbering), safe under concurrent edits when combined with row versioning. Keys are `text COLLATE "C"`.

**ADR-017 Polymorphism strategy.** Integrity-critical relations (favourites, list items, comments, likes) use exclusive-arc nullable FKs with `num_nonnulls(...) = 1` CHECKs or per-target tables. Logs that must survive target deletion (reports, activities, notifications, audit) use `(entity_type, entity_id)` pairs plus snapshots.

**ADR-018 Link tokens minted at send time.** Job payloads live in the database (and its backups) for days; putting plaintext reset tokens there would make a database read equivalent to account takeover. The worker generates the token, stores its hash and sends it in one step. Tokens are bound to the recipient address.

**ADR-019 Jobs enqueued in the business transaction.** A signup that rolls back sends no email; a committed one always does. Implemented with pg-boss's Drizzle adapter on the same transaction.

**ADR-021 Raw image bodies for uploads.** `multipart/form-data` is a CORS-simple content type that any site can POST cross-origin without a preflight; `image/jpeg|png|webp` bodies are not, so the browser's preflight joins our Origin check. It also removes a multipart parser from the attack surface. The declared type is never trusted: the bytes are sniffed and re-encoded.

**ADR-022 Privacy lives with the social graph.** `user_settings` is owned by `modules/social` (follow approval and section visibility are graph concerns); `modules/profiles` builds on it. A private account caps public sections at followers, so "private" means private everywhere without touching each setting.

**ADR-023 Conservative catalog identity.** Cross-provider matching uses shared ids first, then a unique title + year match restricted to works the incoming provider doesn't know yet, and people only by name _on the same work_. Ambiguity creates a duplicate rather than a wrong merge: duplicates are cheap to merge later (`merged_into_id`), wrong merges corrupt users' data.

**ADR-020 Database clock for auth time.** Session and token expiries are written as `now() + interval` and checked against `now()` in SQL, so app/DB clock skew can never shorten or extend a credential.

**ADR-024 Per-user lock, delta aggregates.** Tracking writes for one user serialise on an advisory transaction lock, so roll-ups across episode, season and series rows are race-free without row-lock ordering rules. Aggregates (`media_stats`) change by atomic deltas applied after locking the affected rows in media-id order, never read-modify-write, and clamp at zero; a nightly job recomputes them from the source rows, so any bug or crash can only cause bounded, self-healing drift.

**ADR-025 Containers are derived from episodes.** A series or season is "completed" exactly when every aired episode is watched; specials (season 0) are tracked but never block completion of the series, and unaired episodes do not count. Setting a container's status to completed marks its episodes, clearing it unmarks them (ratings and likes stay), so the stored status and the episode rows can never disagree.

**ADR-026 History is not state.** Diary entries record occasions; `user_media` records where you are now. Clearing a status never deletes entries, and editing an entry never rewrites your current rating, an old entry is a fact about the past. The number of completions is derived from the entries (at least one while the status is completed).

**ADR-027 One review per person per work.** A review is your standing take on a work (like a rating, not like a diary entry): one live row per person and work, a unique partial index, rewrites in place. It may link to the diary entry it is about (default: your latest) to show _when_ you saw it, and carries a snapshot of your rating taken whenever it is saved. Reviews per viewing would be a unique-index change; the schema already links to entries.

**ADR-028 The server shields spoilers.** Hiding spoilers in the client would still ship them in every response, page source and link preview. The API decides per viewer, from the viewer's tracked progress and `showSpoilers` setting, and sends `body: null` for a shielded review; the client fetches the text only when the viewer asks. Coverage rules are conservative: later episodes cover earlier ones, finishing a container covers what is inside, specials cover only themselves.

**ADR-029 Row-level visibility mirrors the resolver.** Lists of content by many authors (a work's reviews, a thread of comments) cannot ask the visibility resolver about every author, so `social/visibility-sql.ts` expresses the same policy as SQL fragments (visible account, no block, profile and section settings, private-account cap, accepted follow). The two implementations are pinned against each other by tests that read the same content through both.

**ADR-030 Deleting erases now, tombstones later.** A deleted review or comment loses its text immediately; the row stays only to keep threads and counters coherent and to give moderation (Phase 10) a window, and is removed after 30 days. Replies keep their place under a deleted comment.

**ADR-031 A list is as open as its own setting, capped by its owner.** `public` lists are the owner's public face, so they follow the profile (and the private-account cap); `unlisted` is the explicit "share by link" choice and so ignores the profile setting (it still needs a visible account and no block); `private` is the owner's. Deciding per list, in SQL per row, keeps a work's "lists containing this" and the saved page one query each instead of one resolver call per owner.

**ADR-033 Activities point at their subject.** Copying what an activity says (the review text, the list title, whether it is visible) into the activity would put every edit, deletion, privacy change and moderation action in the position of having to find and fix the copies. Instead an activity is `(actor, verb, subject id)` and the feed asks the subject, so correctness does not depend on every writer remembering. The price is a join per verb at read time (primary-key lookups, inside the per-person probe) and that merging works must repoint `entity_id` (`rated` points at the work). Events that repeat are one row (`dedupe_key`), and the row's `bumped_at` is the sort key because it only increases: keyset paging may skip what moved up but never repeats. Rejected: payload JSON with denormalised display data (stale on every edit), a stored per-activity visibility (stale on every settings change), sorting by `id` (a changed rating or a growing burst could not move up).

**ADR-034 Feed fan-out-on-read by per-person probes.** A `LATERAL` probe per followed person, each reading at most one page from `activities_actor_idx`, merged and cut to a page. The probe contains the visibility rules (so pages are full) and the cost is bounded by `followed × (page + 1)` rows. Measured on 40,000 activities / 300 followed: 6,300 index rows, ~14 ms. This is the design that needs no write amplification and no cache invalidation; it is good for thousands of followed accounts at most, after which `feed_entries` (designed, not built) takes over behind the same service. A planner detail worth knowing: the index is declared `DESC NULLS LAST`, so the queries say `NULLS LAST` too.

**ADR-035 Emails are plain, robust HTML.** One layout for every message: nested presentation tables with inline styles (mail clients ignore most CSS), fluid width up to 560 px so it works with no media query support, a `<style>` block for phones and `prefers-color-scheme: dark` as an enhancement, a button built for Outlook's quirks, a link to paste when buttons fail, a preheader, a plain-text alternative, and no images or remote resources (nothing is fetched when a message is opened; the wordmark is text). The brand red is darkened for white text so contrast is above 4.5:1. Delivery is through the sending mailbox's SMTP; the credential (a Zoho app password, not the account password) is only in `.env`; development keeps the console driver so test accounts cannot send mail.

**ADR-036 Notifications point at their subject and their people.** The same reasoning as ADR-033: a notification that copied the review's title, the comment's text or the visibility of its subject would have to be fixed by every edit, deletion, privacy change, block and moderation action. So it is `(recipient, type, subject id)` plus a set of people, and the centre asks the owners at read time; the subject check and the "someone I can still see" check are SQL that mirrors the review, list and comment readers. Notifications that stop being true are removed where the change happens (unlike, unfollow, delete) and the rest are simply not shown. Grouping is a row-level fact (an open group is a partial unique index), the people are rows so that one of them can be taken back exactly, and a counter makes the number cheap for a viral subject. Rejected: counting and naming people from a JSON payload (an unlike could not find the person; a block could not hide only them), computing groups at read time (keyset paging over groups is the hard part of a feed), storing the excerpt (spoilers and edits).

**ADR-037 Notifications are created in the event's transaction, gated by the recipient's own rules in the same statement.** No queue, no worker hop: the notification exists exactly when the like, follow or comment does (a rollback leaves nothing; a retry cannot duplicate it), and the preference, block and mute checks are part of the `INSERT … SELECT`, so there is no moment when something unwanted exists. The cost is a statement or two inside hot paths (likes), measured to be small and bounded by the existing write rate limits. Rejected: an outbox and a delivery job (needed only when a channel is slow, which the in-app one is not), and checking preferences when reading (the unread count would have to explain what it hid).

**ADR-038 Preferences are per type, sparse, in-app only for now.** A person who never opened the page has no rows; the default is on. Email and push are not built: a channel that sends mail needs batching, unsubscribe handling and bounce policy, so it is designed (columns beside `in_app`, a delivery step after the in-app one) rather than half-built. Types are a closed enum (ADR-015); adding one (Phase 15 discussions) is a migration of two CHECK constraints and one switch in the UI.

**ADR-032 One lock and one version per list; delete means delete.** A list's items are an ordered set many requests may edit, so every change locks the list row (which also makes keys unique and the count exact) and bumps `version`; clients that want protection from lost updates send the version back. Moves name neighbours, not indexes, so concurrent reorders compose. Lists are removed for good, items, likes, saves and comments cascade, because nothing needs a tombstone: moderation (Phase 10) reports keep their own snapshots.

**ADR-039 Reports are per person, the queue is per thing.** A report is one person's complaint (reason, details, a snapshot of what they saw); the moderators' queue groups the open reports of one review, comment, list or profile into one case, so a thing is decided once however many people reported it, and the decision closes all of them. One open report per person and thing (a repeat is a no-op), twenty an hour per person, and only what the reporter can open can be reported (the same 404 as reading it), so reporting cannot probe. Snapshots survive edits and deletions (so the person can still be dealt with); the reporter is shown to moderators only and never told the outcome. Auto-hiding by report count was rejected: brigading someone's content off the site would be one click per account.

**ADR-040 `hidden` and `removed`: invisible to others, a notice for the author.** Every reader already filtered on `moderation_state = 'visible'`; this phase adds one thing, the author can still read their own item, with a notice (`moderation` on the review, comment or list, never sent to anyone else). `hidden` shows the author their text; `removed` withholds it from them too. A moderated item cannot be edited (that would be reworking it back into view while moderators decide), only deleted. Counters follow visibility (a hide subtracts from the work's review count or the thread's comment count, a restore adds, deleting a moderated item subtracts nothing), so the repair job counts visible rows only. The author-aware reads are explicit (`readableBy`, `listReadableBy`, the author branch of the comment readers) and used only where the author is the reader: likes, comments, reports, work and profile lists of others, the feed and notifications stay on the strict visible-only fragments, and the partial indexes still serve strangers' queries.

**ADR-041 People are sanctioned by status, by rank, and in a log nobody can edit.** `warn`, `suspend` (until a date, at most a year; read but not write, enforced by the same `write` guard as always), `unsuspend`, `ban` / `unban` (admins only: sessions end at once, a pending deletion is cancelled, the person's ratings stop counting towards works and come back on an unban) and `scrub` (a profile's free text and images). Staff act only on people of lower rank and never on themselves, so moderators cannot touch each other or admins and no admin can lock another admin out; roles are granted from the command line (`admin:role`), never over HTTP. Each decision is one transaction, the change, the append-only `moderation_actions` row (trigger: no update, delete or truncate; erasing an account may only empty a person reference), the closed reports, the notice, the email job and the `audit_log` mirror, so it all happens or none of it does; two moderators acting at once serialise on the thing's row and the second gets a 409.

**ADR-042 A moderators' notice is a notification with no people.** Type `moderation`, pointing at the decision (`moderation_action`); no preference switch, no block or mute applies (a person is always told what was done to them), shown to its target only, counted by the badge. Suspensions, bans, unbans and warnings are also emailed (a banned person cannot read a notification). The reporter hears nothing.

**ADR-043 Every route that writes declares whether a suspended account may use it.** `requireAuth` returns a guard that carries its requirements, and a test walks every registered route: any `POST`, `PUT`, `PATCH` or `DELETE` without `write: true` must be on a short, reasoned allow-list (signing out, securing the account, blocking and muting, leaving, reading notifications, undoing a follow), and that list may not go stale. A future route cannot forget the suspension check.

**ADR-044 Search is one interface, matched in two steps, ranked by pieces you can name.** Words first (every typed word starts a title word, served by the GIN index), trigram similarity only when fewer than thirty match, so a typo still finds its work without every query paying for fuzzy matching; scores are sums of named parts (exact title, starts with, text rank, similarity, year, a little popularity) and pages are windows into the best hundred, because relevance has no stable keyset. Open to anonymous visitors. What may be found is decided in SQL by the viewer: **a review marked as containing spoilers is not in the index at all** (a search must not confirm what a spoiler says), lists must be public, members who set their profile to private cannot be found, blocks and profile privacy apply to lists and reviews. Query text becomes letter-and-digit words, so nothing a person types can form `tsquery` syntax.

**ADR-045 Adding from other sources is a signed-in person's request, with allowances.** Anyone on the internet can press "add", so it spends third-party quota only for an account, within 20 requests an hour per person (counted under an advisory lock, exact under parallel requests), 500 works waiting in all, one import job per thing however many people ask (a row per person, a lock per thing), and results cached for fifteen minutes. Providers search by name and report their own failures (a provider that is down is named, the others still answer). The importer's conservative identity rules (ADR-023) are unchanged; a request ends `ready`, `failed` (the source has no such thing) or, after a day, `failed: timeout`.

**ADR-046 Scores are written by a job, not generated.** `popularity`, `acclaim` (Bayesian average, eight votes of prior at 70), `gem` and `trending` (recent events with a three-day half-life, rolled up to the series or album) are plain columns on `media_stats`, written hourly. Generated columns would always be exact, but an index on them is rewritten by every rating on the hottest row of the catalog; Explore does not need to be exact to the minute. The weights are named in the code and the docs because they are guesses to be tuned on real data.

**ADR-047 Explore is shelves, each its own request, each an index walk.** A slow shelf never holds the page back; works shelves read one score index in order and join `media`; "popular with people you follow" probes each followed person separately so its cost follows the number followed; lists and reviews apply the viewer's visibility in SQL and exclude spoilers. Not cached until measured (every shelf is milliseconds). Browse gains `sort` and `decade`; searching moved to the search page.

**ADR-048 Merging is one transaction, with rules for collisions, and no undo.** A pairs table maps the duplicate and its matched children to the survivor; every table that points at a work is rewritten through it, after resolving the collisions a unique key would raise (the newer rating and the further status win, the older of two reviews is deleted, the survivor keeps its place in lists, shelves and backlogs); the duplicate stays as a redirect that readers follow once, merged-into chains are re-pointed so they stay one hop, provider ids move to the survivor so a later import lands there, and the merge is logged and audited. A global lock allows one merge at a time. Moderators merge; the preview says what will move and collide first.

**ADR-049 Statistics describe what was watched, defined once and dated honestly.** A viewing is a diary entry, or, for a work with none that is completed or rated, one implicit viewing on the day it was completed (else rated); a rating alone counts because people rate without pressing "watched", and the diary alone would leave most pages empty. A work is watched in a year if it has a viewing in it, so every year is part of all time. Films, series and albums are titles; episodes and tracks are parts that give hours but never titles (so a long series is not counted two hundred times); seasons never count. Four exclusive categories (film, series, anime, album) so that figures add up. Time uses runtimes and durations and counts the unknown as zero rather than guessing. There is no separate privacy switch: statistics follow the diary setting, rating figures the ratings setting.

**ADR-050 Statistics are kept by retracting and re-applying one definition, inside the transaction that changed the tracking.** The contribution of a set of works is a single query; a write records the contribution of the works it will touch before, and the difference with their contribution after is applied as atomic deltas under the person's existing tracking lock. A full recompute is the same query, so nightly reconciliation can diff it against the stored rows and a test can compare the two after every step of a random sequence. A fault in statistics never fails the write (savepoint, baseline cleared, rebuilt later). The alternatives were rejected on measurement or reasoning: recomputing the whole person on every write costs history-sized work per tap; a debounced background recompute shows stale numbers just after logging and loads the job queue with every active person; hand-written delta rules for each kind of transition are exactly the code that drifts.

**ADR-051 The first admin is named by the operator and proved by a verified email.** `ADMIN_EMAILS` (environment) lists addresses; an account that verifies one becomes an admin, at that moment and at API start. It never demotes and never touches a banned account, and an unverified sign-up with the address gets nothing. This keeps ADR-041's rule that roles are granted by the operator and never over HTTP, without needing a shell on a platform that may not offer one.

**ADR-052 The visitor's address is vouched for by the web server with a shared secret.** The alternatives were to trust `X-Forwarded-For` (a visitor can write it: Next.js keeps an incoming value, and the platform edge's behaviour is not ours to assume), or to let browsers call the API directly (the session cookie is `__Host-`, bound to one host, and the server-side renders would still arrive from the web server). Believing a header only with the secret, and rebuilding it from the one header the edge itself fills, makes the address unforgeable by a visitor and costs two small functions.

**ADR-053 The API proxy is a runtime `proxy.ts`, not a build-time rewrite.** A `rewrites()` destination is baked into the routes manifest when the site is built, and the platform passes only `NEXT_PUBLIC_*` variables to a build. A proxy reads `API_INTERNAL_URL` per request, so one image runs against any API, and it is where the headers that say who the visitor is are rebuilt. A 5 MB upload, cookies in both directions and the Origin header pass through it unchanged.

**ADR-054 Uploads go to S3-compatible storage behind the API.** Container disks do not survive a deploy. The API keeps being the only reader and writer (private bucket, immutable cache headers, the same key shape as before), so no URL or permission model changed and the local-disk driver remains for development and for operators who choose it.

**ADR-055 One version, released by a workflow, deployed from a branch only a release moves.** Predictable numbers (SemVer, one for the whole repository), notes people can read (Conventional Commits into a changelog), a single audited path to production (the Release workflow, gated on CI) and an easy rollback (point `production` at an older tag). Direct pushes to `main` deploy nothing, which lets work land continuously while launches stay deliberate.

**ADR-056 The worker may run inside the API process.** A launch needs fewer moving parts, not more: one container applies the migrations, serves requests and runs the jobs, each with its own connection pools so a slow job cannot starve requests. `RUN_WORKER=false` plus the standalone `worker.js` is the escape hatch for when the API scales out or a job needs more room.

**ADR-057 Taste is read from the statistics rows, and a trait's weight is how it distinguishes a person, not how often it turns up.** The statistics already are the single definition of what someone watched (ADR-049), so a taste profile built on them cannot disagree with the statistics page, costs a few hundred rows to read rather than the history, and stays correct through merges and repairs for free. The weight is `sqrt(titles) × rarity × affinity`: counting titles alone makes everybody "a drama person", so what many people have is discounted (inverse document frequency over the people with a profile) and what the person rates above their own mean is lifted. Each type is scaled to unit length, so comparing two people is a dot product the database can do. Rejected: reading tracking rows directly (a second definition of "watched" to keep equal to the first), and learned embeddings (nothing to learn from yet, and nothing to explain with).

**ADR-058 A profile is stale when the statistics changed after it was made, and is mended on read.** One column (`user_stats.stats_changed_at`) is stamped by the one function that applies statistics changes, so staleness cannot be missed by a new write path. A person reading a stale profile works it out under their tracking lock (the statistics are written under it, so the rows are read whole) and so sees their own change at once; a 15-minute job covers everyone else; a nightly job counts rarity and re-works the oldest. The random-sequence test fails within a few steps if the stamp is removed.

**ADR-059 A match is three parts earned by evidence.** The first design averaged parts weighted by their confidence and then shrank the result; on personas it let one coincidental shared favourite lower a score and gave "no favourites in common" the same weight as evidence of disagreement. The adopted form adds `weight × (1 − exp(−evidence / scale)) × similarity` per part: absent evidence contributes nothing, more evidence never lowers the score, opposite opinions on what both rated (a signed, mean-centred cosine) subtract, and the score is symmetric and bounded without any normalising step to explain. The parts and their points are shown on the page, so the number can be checked by eye.

**ADR-060 Taste needs the diary and the ratings open to the viewer.** The profile's weights carry what someone rated, so showing a profile to someone who may not see the ratings would leak them through the order and the bars. Rather than build a second, ratings-blind profile, taste is simply unavailable (a 404) unless both sections are open, which is easy to state, to test and to keep true; the suggestions apply the same rule per row at read time (with block, mute and follow), so a stored score never shows someone who has since closed their profile or been blocked.

**ADR-062 A work's mood is its genres' suggestion and people's votes, each able to raise it and neither to lower it.** A new site has no votes and a mood page with nothing on it is useless, so the genres (a curated map, capped below what a crowd can reach) place a work first and the people who have seen it take over: `1 − (1 − derived)(1 − votes/(votes + 2))`, stored as a generated column so the page's index can serve it. The first design stored moods as rows of `media_genres` with a source; that table has one row per work and genre, so a hint and a vote could not both be kept and the importer's replace-by-source could not tell them apart, hence `media_moods`. Tags are judgements, so only people who rated, liked or finished a work can give them, five at most, and nothing says who gave what.

**ADR-063 A recommendation is four signals with their own evidence, found through indexes and stored as facts.** Taste against the work, similar people's opinions, followed people's loves and relations to what was loved are independent (a work can have any of them), so each is a 0–1 number with its own damping and the score is their sum by share, scaled by quality: more evidence never lowers a pick, except a dislike by similar people. Candidates are reached from the person's traits, neighbours and followed people through the genre, credit, rating and relation indexes (never a scan of ratings or people), so a first read takes about a quarter of a second at 15 000 films and 2 000 raters and a repeat read 24 ms. What is stored is what stays true (a matching trait, a related work); the cache is a convenience, never the authority.

**ADR-064 What a pick says about other people is decided when it is read.** A stored pick may be hours old and the people behind it may have closed their ratings, blocked the viewer or been muted since: naming or counting them would reveal what they chose to keep. So the people (followed people with their names, neighbours as a count) are looked up when the page is read, with the same visibility rules as everywhere else, and a pick that only they spoke for is dropped. The cost is two small queries over the shown works; the gain is that no stored score can outlive somebody's privacy choice.

**ADR-061 Suggestions are sampled candidates, scored in batch, cached per pair.** Finding the closest people among everyone would mean scoring everyone; instead three index-served signals nominate up to 150 candidates, three queries gather the evidence for all of them, and the pairs are stored once each (`taste_matches`, `user_a < user_b`) so the same row serves both people's lists. The list is read from the cache, so it is as fast as two index range scans however many people there are; the match page always works a pair out afresh. The measured costs at 3 000 people (candidates 13 ms, evidence for 150 people 67 ms, a cold list 140 ms, a warm one 12 ms, one match 37 ms) are asserted by `taste-performance.test.ts`, which also proves the index use. The honest limit is the pool: the best match in a very large community may not be among the sampled candidates (Phase 18: neighbour search by vectors).

**ADR-065 Replies to a discussion are comments.** A separate reply table would have duplicated the comment system: authors, one level of replies, likes, edits, tombstones, mentions, notifications, reports and the moderation decisions on them. A comment gains a third subject (`comments.discussion_id`, the exclusive arc of ADR-032 extended), and the reply count, the lock and the shield live on the discussion. The plan's `discussion_replies`, `discussion_reply_votes` and per-reply votes are therefore not tables: a reply's "vote" is its like, and votes (up only: a vote says "this is worth discussing") belong to the discussion, which is what sorts a list.

**ADR-066 A list walks its index and checks each candidate.** Visibility of a discussion depends on its author (profile, blocks, status) and on its work or person; written as joins, the planner chose to start from the people table. The lists take those checks as per-row `LATERAL … OFFSET 0` lookups in the order of the partial index and stop at the limit; the checks are the same fragments as every other reader, and the test suite proves both the plan and the answers.

**ADR-067 The shield covers the replies, and the author does not moderate the discussion.** The review rules left a known gap (a spoiler review's comments are hidden only by the web); a discussion's whole point is the talk under it, so the server withholds the replies too. And a discussion is a shared space about a work, not the author's property: moderators and the people who wrote the replies manage them, which is why a discussion's author can lock their thread but not delete other people's words.

**ADR-068 An import is a stored, resumable job that matches before it adds.** Importing a Letterboxd history means finding a few thousand films and applying a few thousand small changes, some of which first need a film fetched from the wider catalog, so it cannot be one request or one job. The browser reads the files and sends one row per film; the API stores them (`imports`, `import_items`) and queues `import.run`, which works in four-minute slices, renews a lease so two workers never share an import, and hands the import back to the queue so others get a turn. Each film is looked for in the catalog by title and year (indexed, with case, accents and punctuation set aside), then in the film database (a year narrows the search, and is dropped if that finds nothing). A candidate must have the same title, or nearly (three quarters of its words and the year within one), because a wrong match would put a film in someone's diary that they never saw. The history is applied through the tracking engine inside `tracking.run`, so statistics and aggregates stay right, but without feed announcements, and never over what the person already has (an existing rating stays, a day already logged is not logged twice), which also makes running it again harmless. A provider outage counts an attempt and ends the slice with an error, so the queue retries with backoff; a film is given up after three. Reviews are written directly, with no activity or mention notifications.
