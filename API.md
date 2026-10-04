# Rewatch — API

REST + JSON, versioned under `/v1`. Interactive OpenAPI docs are served at `/v1/docs` (generated from the same Zod schemas the server validates with). Status column: ✅ implemented · ⏳ designed.

---

## 1. Conventions

### Transport

- Base URL: `http://localhost:4000/v1` in development. The web app proxies `/api/v1/*` → API so browser requests are same-origin.
- Request bodies: `application/json` only (mutations with other content types are rejected — part of CSRF defence). Uploads use dedicated `multipart/form-data` endpoints.
- Field naming: `camelCase` in JSON.
- Timestamps: ISO-8601 UTC strings. Dates without time: `YYYY-MM-DD`.
- IDs: UUID strings. Media, people and lists are also addressable by slug.

### Authentication

- Web: `rewatch_session` cookie (`__Host-rewatch_session` in production) — HttpOnly, SameSite=Lax, Path=/, Secure in production — set by signup/login.
- Native clients: `Authorization: Bearer <token>`; the token is returned by signup/login when the body has `"client": "native"` (no cookie is set then). A Bearer header takes precedence over a cookie.
- Sessions expire after 30 days unused (sliding) and at most 180 days after sign-in. A request with an expired or revoked cookie gets a cookie-clearing `Set-Cookie`.
- **CSRF:** any unsafe request (`POST/PUT/PATCH/DELETE`) whose `Origin` is not allow-listed is rejected with `403 csrf_rejected` (this also blocks login CSRF); unsafe requests authenticated by **cookie** must carry an allowed `Origin`. Bodies must be `application/json` (`text/plain` → 415).
- **Guards:** protected routes declare `requireAuth({ write?, verified?, role? })` → `401 unauthenticated`, `403 account_suspended` (suspended accounts may read, not write), `403 email_unverified`, `403 forbidden` (role).

### Errors

Every non-2xx response:

```json
{
  "error": {
    "code": "validation_failed",
    "message": "Request validation failed",
    "details": { "fields": [{ "path": "username", "message": "Too short" }] },
    "requestId": "01J…"
  }
}
```

| HTTP | code                                                                                                | meaning                                                                            |
| ---- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 400  | `validation_failed`                                                                                 | input failed schema validation (`details.fields`)                                  |
| 400  | `bad_request`                                                                                       | malformed request (bad JSON, bad cursor)                                           |
| 401  | `unauthenticated`                                                                                   | no/invalid/expired session                                                         |
| 403  | `forbidden`                                                                                         | authenticated but not allowed                                                      |
| 403  | `csrf_rejected`                                                                                     | missing/invalid Origin on cookie-authenticated mutation                            |
| 401  | `invalid_credentials`                                                                               | wrong username/email/password (same answer for unknown accounts)                   |
| 403  | `invalid_credentials`                                                                               | wrong current password on a re-authenticated action (`details.fields`)             |
| 403  | `account_suspended` / `email_unverified` / `account_banned`                                         | account state prevents the action                                                  |
| 400  | `invalid_token`                                                                                     | emailed link token unknown, used, expired, or no longer bound to the account email |
| 404  | `not_found`                                                                                         | resource doesn't exist **or** viewer may not know it exists                        |
| 409  | `conflict` / domain codes (`username_taken`, `email_taken`, `already_verified`, `version_conflict`) | state conflict (field-level conflicts include `details.fields`)                    |
| 413  | `payload_too_large`                                                                                 | body too large                                                                     |
| 415  | `unsupported_media_type`                                                                            | wrong content type                                                                 |
| 429  | `rate_limited`                                                                                      | includes `Retry-After` header                                                      |
| 500  | `internal_error`                                                                                    | unexpected; logged with `requestId`                                                |
| 503  | `unavailable`                                                                                       | dependency down (e.g. readiness)                                                   |

Private resources the viewer cannot access return **404**, not 403, to avoid leaking existence.

### Pagination

Cursor (keyset) pagination for every growing collection:

```
GET /v1/users/alex/reviews?limit=20&cursor=eyJ…
```

```json
{ "items": [ … ], "nextCursor": "eyJ…" }
```

- `limit`: default 20, max 100 (endpoint specific).
- `cursor`: opaque base64url; clients must not parse it. `nextCursor: null` means end.
- Stable under concurrent inserts (keyset on `(sort_key, id)`).

### Rate limits

Headers `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset`; `429` with `Retry-After` and `details.retryAfterSeconds`. Default global bucket: 300 req/min per client IP (resolved through trusted proxies, see ENVIRONMENT.md `TRUST_PROXY`). Auth endpoints add stricter per-IP buckets (below); password checks are additionally throttled per identifier and per account (progressive blocks up to 15 min, stored in Postgres).

### Versioning

Breaking changes → `/v2`. Additive changes (new fields, endpoints) are made in place; clients must ignore unknown fields.

---

## 2. Endpoints

### Health — Phase 1

| Method | Path               | Auth | Description                                          | Status |
| ------ | ------------------ | ---- | ---------------------------------------------------- | ------ |
| GET    | `/v1/health`       | –    | Liveness: `{ status: "ok", version, uptimeSeconds }` | ✅     |
| GET    | `/v1/health/ready` | –    | Readiness: checks DB; 503 with `unavailable` if down | ✅     |
| GET    | `/v1/docs`         | –    | OpenAPI UI (`/v1/docs/json` for spec)                | ✅     |

### Auth — Phase 2

| Method | Path                           | Body / notes                                                                                                                                                                                                                              | Per-IP limit | Status |
| ------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------ |
| POST   | `/v1/auth/signup`              | `{ username, email, password, client?: "web" \| "native" }` → 201 `{ user, token?, expiresAt? }`; signed in; verification email queued. 400 for reserved names or weak passwords (`details.fields`); 409 `username_taken` / `email_taken` | 10 / hour    | ✅     |
| POST   | `/v1/auth/login`               | `{ identifier (username or email), password, client? }` → `{ user, token?, expiresAt?, notice? }`; `notice` is `reactivated` or `deletion_cancelled`. 401 `invalid_credentials`, 403 `account_banned`, 429 when throttled                 | 10 / min     | ✅     |
| POST   | `/v1/auth/logout`              | revokes the current session and clears the cookie → 204                                                                                                                                                                                   | –            | ✅     |
| GET    | `/v1/auth/sessions`            | `{ items }` of `{ id, current, client, deviceLabel, approximateIp, createdAt, lastUsedAt, expiresAt }`                                                                                                                                    | –            | ✅     |
| DELETE | `/v1/auth/sessions/:id`        | revoke one of your sessions → 204 (404 for anyone else's)                                                                                                                                                                                 | –            | ✅     |
| POST   | `/v1/auth/sessions/revoke-all` | `{ includeCurrent?: boolean }` → `{ revoked }`                                                                                                                                                                                            | –            | ✅     |
| POST   | `/v1/auth/verify-email`        | `{ token }` → 204; 400 `invalid_token`                                                                                                                                                                                                    | 20 / 15 min  | ✅     |
| POST   | `/v1/auth/verify-email/resend` | authenticated → 202; 409 `already_verified`; 429 within 60 s of the previous email                                                                                                                                                        | 5 / 15 min   | ✅     |
| POST   | `/v1/auth/password/forgot`     | `{ email }` → always 202, identical work for unknown addresses; at most one email per minute per account                                                                                                                                  | 5 / 15 min   | ✅     |
| POST   | `/v1/auth/password/reset`      | `{ token, password }` → 204; signs out every session; marks the email verified                                                                                                                                                            | 20 / 15 min  | ✅     |
| POST   | `/v1/auth/password/change`     | `{ currentPassword, newPassword }` → 204; signs out other sessions; notice emailed                                                                                                                                                        | 10 / 15 min  | ✅     |
| POST   | `/v1/auth/email/change`        | `{ newEmail, password }` → 202; confirmation link sent to the new address                                                                                                                                                                 | 10 / 15 min  | ✅     |
| POST   | `/v1/auth/email/confirm`       | `{ token }` → 204; email changed and verified, old-address links invalidated, old address notified; 409 `email_taken` if claimed meanwhile                                                                                                | 20 / 15 min  | ✅     |
| GET    | `/v1/me`                       | `{ id, username, email, emailVerified, role, status, suspendedUntil, createdAt, displayName, avatarUrl }`                                                                                                                                 | –            | ✅     |
| POST   | `/v1/me/deactivate`            | `{ password }` → 204; hidden and signed out everywhere; signing in reactivates                                                                                                                                                            | 10 / 15 min  | ✅     |
| POST   | `/v1/me/delete`                | `{ password }` → 202 `{ purgeAfter }`; deactivated now, erased after 30 days; signing in cancels                                                                                                                                          | 10 / 15 min  | ✅     |

Endpoints that take `password` / `currentPassword` for a signed-in account are also throttled per account (5 failures → progressive block).

### Media & People — Phase 3 ✅

Catalog reads are public (no auth). The API never emits web URLs: every media summary carries an `address` — `{ kind, slug, path }`, e.g. `{ "kind": "series", "slug": "severance", "path": [1, 4] }` for S1E4 — from which clients build links. Merged duplicates resolve to their target; adult works are not served.

| Method | Path                                             | Description                                                                                                                                                                                                        | Status |
| ------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| GET    | `/v1/media?kind=&genre=&q=&limit=&cursor=`       | browse top-level works newest first (cursor-paginated); with `q`: title search (word-prefix full-text + trigram typo tolerance, accent-insensitive, top `limit` ≤ 50, no cursor). `kind` ∈ film/series/album/track | ✅     |
| GET    | `/v1/genres?kind=`                               | genre + format vocabulary (formats first)                                                                                                                                                                          | ✅     |
| GET    | `/v1/media/by-slug/:kind/:slug?season=&episode=` | a work by kind + slug; `season`/`episode` address children of a series (400 for other kinds)                                                                                                                       | ✅     |
| GET    | `/v1/media/:id`                                  | any media by id: detail with genres, byline, ancestors (root first), previous/next sibling, `childKind`/`childCount`, external links                                                                               | ✅     |
| GET    | `/v1/media/:id/children?limit=&cursor=`          | seasons / episodes / tracks in disc/position order                                                                                                                                                                 | ✅     |
| GET    | `/v1/media/:id/credits`                          | `{ groups: [{ role, credits: [{ person, characterName, isPrimary }] }] }`, roles in canonical order, ≤ 100 per role                                                                                                | ✅     |
| GET    | `/v1/media/:id/related`                          | `{ items: [{ type, direction: outgoing \| incoming, media }] }`                                                                                                                                                    | ✅     |
| GET    | `/v1/people?q=&limit=`                           | name search (top results)                                                                                                                                                                                          | ✅     |
| GET    | `/v1/people/:slug`                               | person / band / studio: facts, `domain` (`music` → shown under /artist), role counts, external links                                                                                                               | ✅     |
| GET    | `/v1/people/:slug/credits?role=&limit=&cursor=`  | filmography / discography newest first; track credits roll up into their album                                                                                                                                     | ✅     |
| POST   | `/v1/admin/catalog/import`                       | moderator: `{ provider, kind: film\|series\|album, externalId }` → 202 `{ queued: true }`; 400 `provider_disabled` / `unsupported_kind`; audited; 60/min                                                           | ✅     |

### Profiles & Social — Phase 4 ✅

Profiles respect the owner's privacy settings server-side; anything a viewer may not see is `null` in the response, and lists the viewer may not see are **404**. A user who blocked the viewer does not exist for them (404 everywhere). Deactivated and banned accounts are 404. `avatarUrl` / `bannerUrl` are paths on the API origin (`/v1/files/…`).

| Method        | Path                                           | Description                                                                                                                                                                                                                             | Status |
| ------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| GET           | `/v1/users/:username`                          | profile: identity, details (if allowed), `isPrivate`, counts, `relationship` (`isSelf, following: none\|pending\|accepted, followedBy, blocking, muting`; null when anonymous), `access { details, favourites, connections }`           | ✅     |
| PATCH         | `/v1/me/profile`                               | `{ displayName?, bio?, pronouns?, location?, websiteUrl? }` — partial; `""` clears; control/bidi characters rejected; website normalised to `https://`; http(s) only                                                                    | ✅     |
| PUT / DELETE  | `/v1/me/avatar`, `/v1/me/banner`               | **raw image body** (`Content-Type: image/jpeg\|png\|webp`, ≤ 5 MB; 413/415 otherwise) → `{ url }`. Format is sniffed from the bytes; the image is re-encoded to WebP (avatar 512², banner 1500×500), metadata stripped. 20 uploads/hour | ✅     |
| GET           | `/v1/files/:folder/:name`                      | an uploaded image (`immutable`, cached for a year); only server-issued keys                                                                                                                                                             | ✅     |
| GET / PATCH   | `/v1/me/settings`                              | privacy & preferences (partial PATCH). Turning `requireFollowApproval` off accepts all pending requests                                                                                                                                 | ✅     |
| GET           | `/v1/users/:username/favourites`               | `{ categories: [{ category, items: [{ position, media \| person }] }] }` — all six categories in order                                                                                                                                  | ✅     |
| PUT           | `/v1/me/favourites/:category`                  | `{ items: [{ mediaId } \| { personId }] }` (≤ 5, ordered) replaces the category; 400 `invalid_favourite` with `details.fields` for wrong kinds/duplicates/unknown ids                                                                   | ✅     |
| POST / DELETE | `/v1/users/:username/follow`                   | follow → `{ status: accepted \| pending }` (idempotent); 400 `cannot_follow_self`, 409 `blocked` (you blocked them), 404 if they blocked you. DELETE unfollows or withdraws a request (idempotent)                                      | ✅     |
| GET           | `/v1/users/:username/followers` · `/following` | paginated user summaries, newest first; hides blocked and hidden accounts                                                                                                                                                               | ✅     |
| GET           | `/v1/me/follow-requests`                       | pending requests                                                                                                                                                                                                                        | ✅     |
| POST / DELETE | `/v1/me/follow-requests/:userId`               | approve / decline (404 if no such request)                                                                                                                                                                                              | ✅     |
| POST / DELETE | `/v1/users/:username/block` · `/mute`          | idempotent; blocking removes follows both ways; allowed while suspended                                                                                                                                                                 | ✅     |
| GET           | `/v1/me/blocks` · `/v1/me/mutes`               | paginated                                                                                                                                                                                                                               | ✅     |

Follow/block/mute: 120 requests / 15 min per client IP. Following and editing require a non-suspended account (`write` guard).

### Tracking — Phase 5 ✅

Everything about the viewer's own state is under `/me`; other people's diary, ratings and backlog follow their privacy settings (anything hidden is a **404**, like a missing user). Writes need a non-suspended account. Ratings are `10…100` in steps of 10 (half-stars); `null` clears.

| Method         | Path                             | Description                                                                                                                                                                                                                                                                                   | Status |
| -------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| GET            | `/v1/me/media/:mediaId`          | the viewer's state: `status`, `rating`, `liked`, `completionCount`, first/last completed dates, `inBacklog`, `allowedStatuses`, `verb` (watch / listen), `progress` (series & seasons: `{ completed, total }` aired episodes)                                                                 | ✅     |
| PUT            | `/v1/me/media/:mediaId`          | `{ status?, rating?, liked? }` partial upsert (`null` clears; at least one field). 400 `invalid_status` when the kind does not have the status. Completing a series/season marks its aired episodes; `status: null` unmarks them. 600 / 15 min                                                | ✅     |
| DELETE         | `/v1/me/media/:mediaId`          | clears status, rating and like → the empty state (diary entries and the backlog are kept)                                                                                                                                                                                                     | ✅     |
| GET            | `/v1/me/media/:mediaId/progress` | series / season only: `{ completed, total, children: [{ id, completed, total }] }` — children with progress (seasons of a series; watched episodes of a season)                                                                                                                               | ✅     |
| POST           | `/v1/me/media/:mediaId/progress` | series / season only: `{ mode: "complete" \| "clear", through?: episodeId }` → `{ state, progress }`. `through` marks every aired episode up to and including that one, in series order (400 `invalid_progress` if it is not one). 60 / 15 min                                                | ✅     |
| GET            | `/v1/media/:id/stats`            | public: `{ ratingCount, ratingAverage (out of 5), histogram[10], completedCount, inProgressCount, backlogCount, likeCount, reviewCount }`                                                                                                                                                     | ✅     |
| POST           | `/v1/me/diary`                   | `{ mediaId, consumedOn?, isRepeat?, rating?, liked?, note? }` → 201 `{ entry, state }`. Marks the work completed; `rating` / `liked` (absent = unchanged) become your current ones and are recorded on the entry. `consumedOn` defaults to today (UTC), ≤ one day ahead, ≥ 1900. 300 / 15 min | ✅     |
| GET            | `/v1/users/:username/diary`      | newest first, cursor-paginated; filters `kind`, `year`. `rating` / `liked` are `null` unless the viewer may see the owner's ratings                                                                                                                                                           | ✅     |
| PATCH / DELETE | `/v1/me/diary/:id`               | PATCH `{ consumedOn?, isRepeat?, rating?, liked?, note? }` edits the entry only (not your current rating); DELETE removes the entry (the work stays watched). 404 for anyone else's entry                                                                                                     | ✅     |
| GET            | `/v1/users/:username/ratings`    | rated works, `sort` = `recent` (default) \| `highest`, filter `kind`; includes the like flag (privacy: "ratings & likes")                                                                                                                                                                     | ✅     |
| GET            | `/v1/users/:username/backlog`    | filters `kind` (film, series, album, track), sort `position` (default: the owner's order) \| `added` \| `release` \| `popularity` (completed by most people until Phase 11)                                                                                                                   | ✅     |
| POST           | `/v1/me/backlog`                 | `{ mediaId, note?, to?: "first" \| "last" }` → 201 (200 if already queued; idempotent). 400 `not_backlog_kind` for seasons and episodes, 409 `backlog_full` at 2,000 items. Adding to the end by default                                                                                      | ✅     |
| PATCH          | `/v1/me/backlog/:mediaId`        | `{ after?, before?, to?, note? }` — place it next to neighbours that are in your backlog (`after` and/or `before`) or at an end (`to`, not combined with them), and/or edit the note. 400 `invalid_placement`                                                                                 | ✅     |
| DELETE         | `/v1/me/backlog/:mediaId`        | idempotent → 204. A work also leaves the backlog by itself when it is completed or started                                                                                                                                                                                                    | ✅     |

Profiles (`GET /v1/users/:username`) report which sections the viewer may open in `access.diary / ratings / backlog`. Diary entries carry `reviewId` (the live review linked to the entry, or `null`).

### Reviews & Comments — Phase 6 ✅

A review is one person's long-form take on one work (one per person per work, ADR-027). Reviews and comments are as visible as the author's **profile**: hidden or private profiles, deactivated or banned accounts, and blocks in either direction make them a **404** (never a 403); in lists they are simply left out. Writes need a non-suspended account. Nothing a viewer may not read is ever sent: the text of a spoiler review the viewer has not got through is `null` with `shielded: true` (ADR-028).

A review (`Review`) carries: `id`, `media` (summary), `author` (summary), `rating` (the author's rating when the review was saved; `null` if unrated or the author keeps ratings private from this viewer), `body` (`null` while shielded), `shielded`, `containsSpoilers`, `spoilerThrough` (a season or episode summary, or `null` = the whole work), `watchedOn` (the linked diary entry's date, if the viewer may see that diary), `diaryEntryId` (author only), `likeCount`, `commentCount`, `likedByMe`, `publishedAt`, `editedAt`.

| Method | Path                          | Description                                                                                                                                                                                                                                                                                                                                                                    | Status |
| ------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| GET    | `/v1/media/:mediaId/reviews`  | `sort` = `popular` (default: most liked, then newest), `recent`, or `friends` (people you follow, and you; 401 when signed out); cursor-paginated. 404 for an unknown work. A cursor from one sort is a 400 for another                                                                                                                                                        | ✅     |
| GET    | `/v1/users/:username/reviews` | newest first, filter `kind`; 404 when the profile is hidden from the viewer                                                                                                                                                                                                                                                                                                    | ✅     |
| GET    | `/v1/me/reviews?mediaId=`     | your own review of a work as a page of zero or one items (what the media page needs to offer "write" or "edit")                                                                                                                                                                                                                                                                | ✅     |
| POST   | `/v1/reviews`                 | `{ mediaId, body (1–20,000), containsSpoilers?, spoilerThroughMediaId?, diaryEntryId? }` → 201. The rating shown is your current rating; `diaryEntryId` omitted = your latest diary entry for the work, `null` = none, an id must be your own entry for the same work (400 otherwise). 409 `review_exists` (with `details.reviewId`), 400 `invalid_spoiler_scope`. 60 / 15 min | ✅     |
| GET    | `/v1/reviews/:id`             | one review. `?reveal=true` returns the text even behind the shield (the viewer asked for it)                                                                                                                                                                                                                                                                                   | ✅     |
| PATCH  | `/v1/reviews/:id`             | `{ body?, containsSpoilers?, spoilerThroughMediaId?, diaryEntryId? }` (at least one). Saving refreshes the rating shown to your current one; `editedAt` moves only if the text or spoiler settings changed; clearing `containsSpoilers` clears the scope. 404 for anyone else's review                                                                                         | ✅     |
| DELETE | `/v1/reviews/:id`             | 204. The text is erased at once (the row stays as a tombstone until the nightly job removes it), the work's review count drops, its comments become unreachable; you can write a new review afterwards                                                                                                                                                                         | ✅     |
| POST   | `/v1/reviews/:id/like`        | `{ liked: true, likeCount }`; idempotent. 400 `own_content` on your own review. 600 / 15 min                                                                                                                                                                                                                                                                                   | ✅     |
| DELETE | `/v1/reviews/:id/like`        | `{ liked: false, likeCount }`; idempotent, and still possible after the author blocked you                                                                                                                                                                                                                                                                                     | ✅     |
| GET    | `/v1/reviews/:id/comments`    | top-level comments, **oldest first**, cursor-paginated; each has `replyCount` (replies the viewer can see). A deleted comment with replies stays as a placeholder (`deleted: true`, no author, no text); comments by people the viewer cannot see are left out                                                                                                                 | ✅     |
| POST   | `/v1/reviews/:id/comments`    | `{ body (1–5,000), parentId? }` → 201. `parentId` must be a top-level comment of the same review: a reply to a reply is 400 `comment_too_deep`. 120 / 15 min                                                                                                                                                                                                                   | ✅     |
| GET    | `/v1/comments/:id/replies`    | replies under a top-level comment, oldest first, cursor-paginated                                                                                                                                                                                                                                                                                                              | ✅     |
| PATCH  | `/v1/comments/:id`            | `{ body }`; the author only (404 otherwise)                                                                                                                                                                                                                                                                                                                                    | ✅     |
| DELETE | `/v1/comments/:id`            | 204; the comment's author, or the owner of the review or list it is under; idempotent. The text is erased at once                                                                                                                                                                                                                                                              | ✅     |
| POST   | `/v1/comments/:id/like`       | like, as for reviews (400 `own_content`); DELETE on the same path unlikes                                                                                                                                                                                                                                                                                                      | ✅     |

Spoilers. A review marked `containsSpoilers` is shielded from a viewer unless they are the author, asked for `?reveal=true`, have `showSpoilers = always`, or (`progress`, the default) have got through what it spoils: for a film, album or track, they finished it; for a series or season review "through" a season or episode, they watched that episode or any later one in the series (for a season: finished it, or watched an episode of a later one), or finished the series; with no scope, they finished the work. Specials (season 0) are covered only by watching them. `showSpoilers = never` shields every spoiler review until the viewer asks. Comments are not shielded by the API (the web hides them behind the same shield).

### Lists — Phase 7 ✅

A list is a curated, ordered collection of works and people. Who can open one depends on its `visibility` (ADR-031): `public` lists are as visible as the owner's profile (and are the only ones listed on profiles and under works), `unlisted` ones open for anyone with the link, `private` ones for the owner only. A list the viewer may not open is a **404** (never a 403), as is anything of an account that is hidden, blocked either way, deactivated or banned. Writes need a non-suspended account.

A list (`List`) carries: `id`, `slug` (fixed at creation), `owner` (summary), `title`, `description`, `visibility`, `isRanked`, `coverMediaId`, `itemCount`, `likeCount`, `saveCount`, `commentCount`, `likedByMe`, `savedByMe`, `version`, `preview` (up to four works, the cover first), `createdAt`, `updatedAt`. An item (`ListItem`): `id`, `rank` (1-based place among the items shown), exactly one of `media` / `person`, `note`, `addedAt`.

| Method | Path                              | Description                                                                                                                                                                                                                                                                          | Status |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| POST   | `/v1/lists`                       | `{ title (1–120), description?, visibility? (default: your setting), isRanked? }` → 201. 409 `too_many_lists` (200 per person). 60 / 15 min                                                                                                                                          | ✅     |
| GET    | `/v1/lists/:id`                   | one list                                                                                                                                                                                                                                                                             | ✅     |
| GET    | `/v1/users/:username/lists/:slug` | one list by its owner and slug                                                                                                                                                                                                                                                       | ✅     |
| PATCH  | `/v1/lists/:id`                   | `{ title?, description? (empty clears), visibility?, isRanked?, coverMediaId? (null = first), version? }`, at least one change. 400 `invalid_cover` unless the cover is one of the list's works; 409 `version_conflict` (`details.currentVersion`) if `version` is stale. Owner only | ✅     |
| DELETE | `/v1/lists/:id`                   | 204. Removes the list for good, with its items, likes, saves and comments. Owner only                                                                                                                                                                                                | ✅     |
| GET    | `/v1/lists/:id/items`             | items in the owner's order, cursor-paginated; works merged away or flagged adult are left out                                                                                                                                                                                        | ✅     |
| POST   | `/v1/lists/:id/items`             | `{ mediaId \| personId, note? (≤ 1,000), after? \| before? \| to?, version? }` → 201 `{ item, version, itemCount }`. Last unless a place is given. 409 `already_in_list` (`details.itemId`), 409 `list_full` (1,000), 400 `invalid_placement`, 404 unknown or hidden subject         | ✅     |
| PATCH  | `/v1/lists/:id/items/:itemId`     | `{ note? (empty clears), after? \| before? \| to?, version? }` → `{ item, version, itemCount }`. `after` / `before` are ids of items in the same list                                                                                                                                | ✅     |
| DELETE | `/v1/lists/:id/items/:itemId`     | 204; idempotent. Removing the cover's work clears the cover                                                                                                                                                                                                                          | ✅     |
| POST   | `/v1/lists/:id/like`              | `{ liked: true, likeCount }`; idempotent. 400 `own_content` on your own list. 600 / 15 min                                                                                                                                                                                           | ✅     |
| DELETE | `/v1/lists/:id/like`              | `{ liked: false, likeCount }`; idempotent, and still possible after a block or after the list went private                                                                                                                                                                           | ✅     |
| POST   | `/v1/lists/:id/save`              | `{ saved: true, saveCount }`; idempotent; 400 `own_content` on your own. Saved lists are private to you                                                                                                                                                                              | ✅     |
| DELETE | `/v1/lists/:id/save`              | `{ saved: false, saveCount }`; idempotent                                                                                                                                                                                                                                            | ✅     |
| GET    | `/v1/lists/:id/comments`          | top-level comments, oldest first (see Comments above); `POST` adds one or a reply                                                                                                                                                                                                    | ✅     |
| GET    | `/v1/users/:username/lists`       | `sort` = `recent` (default) or `popular`; the owner sees all their lists, anyone else the public ones (404 when the profile is hidden)                                                                                                                                               | ✅     |
| GET    | `/v1/media/:mediaId/lists`        | public lists that contain a work ("lists containing this"); `sort` = `popular` (default) or `recent`                                                                                                                                                                                 | ✅     |
| GET    | `/v1/me/lists`                    | your lists, most recently changed first; with `?mediaId=`, each entry says which item holds that work (`itemId`) — what an "add to list" picker needs                                                                                                                                | ✅     |
| GET    | `/v1/me/saved-lists`              | lists you saved, newest save first; those you can no longer open drop out                                                                                                                                                                                                            | ✅     |

Concurrency. Every change to a list or its items bumps `version` (the response of an item change carries the new one). Sending the `version` you loaded makes a stale edit a 409 instead of a lost update; leaving it out is allowed (placement is relative to neighbours, so concurrent reorders merge). Comments on a list are the same `Comment` shape with `listId` set and `reviewId` null; a comment hangs under exactly one of the two.

### Feed — Phase 8 ✅

| Method | Path                           | Description                                                                                                                                                                                                                                                                                                                                                                         | Status |
| ------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| GET    | `/v1/feed`                     | what the people you follow did, newest first (accepted follows; muted people, anything blocked, anything their settings or the subject hide, are left out; your own activity is not included). `type` = `logs` · `ratings` · `reviews` · `lists` · `favourites` · `follows`; `kind` = a media kind (activities about a work only); `limit` (default 20), `cursor`. Needs an account | ✅     |
| GET    | `/v1/users/:username/activity` | one person's activity, same filters; 404 if their profile or their activity setting does not let the viewer in; anonymous allowed                                                                                                                                                                                                                                                   | ✅     |
| POST   | `/v1/activities/:id/like`      | `{ liked: true, likeCount }`; idempotent. 400 `own_content` on your own; 404 if you may not see it. 600 / 15 min                                                                                                                                                                                                                                                                    | ✅     |
| DELETE | `/v1/activities/:id/like`      | `{ liked: false, likeCount }`; idempotent, and still possible after a block or after the person hid their activity                                                                                                                                                                                                                                                                  | ✅     |

An activity is a discriminated union on `verb`; every one has `id`, `actor`, `at` (when it happened or last changed), `likeCount`, `likedByMe`:

- `logged` → `entry` (a diary entry: the work, date, rewatch, note; its rating and like only if the viewer may see the actor's ratings)
- `rated` → `media`, `rating` (their rating now)
- `reviewed` → `review` (a full review as the viewer may read it, spoiler shield included)
- `created_list` → `list`
- `added_to_list` → `list`, `count` (added in the burst and still there), `items` (the latest four: `media` or `person`)
- `favourited` → `category`, `items` (the shelf as it is now)
- `followed` → `target` (a user)

Paging is keyset on `(at, id)`: no activity is returned twice; one that moves up while you page may be missed until you refresh.

### Notifications — Phase 9 ✅

| Method | Path                              | Description                                                                                                                                                                                                                                                                                          | Status |
| ------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| GET    | `/v1/notifications`               | your notifications, newest first (by the time each was last bumped); `unread=true` for the unread ones; `limit` (default 20), `cursor`. Anything whose subject you can no longer open, and anything whose people you blocked, muted or cannot see, is left out. Needs an account                     | ✅     |
| GET    | `/v1/notifications/unread-count`  | `{ count, capped }`: the unread ones you would see, counted up to 99 (`capped` when there are more). Built for polling: 300 / 15 min                                                                                                                                                                 | ✅     |
| POST   | `/v1/notifications/read`          | `{ ids: [≤100] }` or `{ all: true, upTo? }` (the newest `at` you have shown: what arrived or grew after it stays unread). Idempotent; ids that are not yours are ignored. Returns the new `{ count, capped }`. 300 / 15 min                                                                          | ✅     |
| GET    | `/v1/me/notification-preferences` | `{ items: [{ type, inApp }] }`: one entry per type, in order; all on until changed                                                                                                                                                                                                                   | ✅     |
| PATCH  | `/v1/me/notification-preferences` | `{ items: [{ type, inApp }] }`: the types you send change, the others keep their setting; a type twice, an unknown type or extra fields is a 400. Turning a type off stops new notifications of it; it does not remove those you have. Returns the full list. (`PATCH`, not `PUT`, as for settings.) | ✅     |

A notification is a discriminated union on `type`; every one has `id`, `actors` (the latest people you can see, newest first, at most 3), `actorCount` (everyone behind it), `at` (when it happened or last gained a person), `read`:

- `follow` · `follow_request` · `follow_accepted` — nothing more (the people are the point)
- `review_like` → `review` (`id`, `author`, `media`)
- `list_like` · `list_save` → `list` (`id`, `slug`, `title`, `owner`)
- `comment` · `reply` · `comment_like` → `comment` (`id`, `excerpt`, `on`: `{ kind: 'review', review }` or `{ kind: 'list', list }`)
- `activity_like` → `activity` (`id`, `verb`, `media` for a log, rating or review)
- `mention` → `in`: `{ kind: 'comment', comment }` or `{ kind: 'review', review }`

`excerpt` is the start of the comment (about 140 characters, one line) or `null` when the thread is under a spoiler review: the text is never in the response then. Likes, saves and follows are **grouped**: while a notification is unread, new people join it and it moves to the top; reading it closes it. Comments, replies, mentions and requests are one per event. Types: `follow` (someone follows you), `follow_request` (someone asks to follow your private account), `follow_accepted` (your request was approved), `review_like`, `list_like`, `list_save`, `comment_like`, `activity_like`, `comment` (on your review or list), `reply` (to your comment), `mention` (`@username` in a review or a comment; at most ten names per text; only the names an edit adds are told again). A person is told at most once per comment. Nothing is sent about your own actions, to someone who switched the type off, or between people who blocked each other; a muted person's notifications are not created. Paging is keyset on `(at, id)`; one that gained a person while you paged may be missed until you refresh.

### Moderation — Phase 10 ✅

**Everyone signed in**

| Method | Path                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Status |
| ------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| POST   | `/v1/reports`       | `{ entityType: review\|comment\|list\|user, entityId, reason: spam\|harassment\|hate\|spoilers\|sexual\|violence\|impersonation\|other, details? (≤ 2000) }` → `{ reported: true }`: **201** when filed, **200** when you already had an open report on it (nothing changes). Only what you can open (else 404, the same as reading it) and never your own (400 `own_content`). Needs a non-suspended account; 20 an hour per person (429); 60 / 15 min per IP | ✅     |
| GET    | `/v1/me/moderation` | `{ suspension: { until, category, message, at } \| null }`: what you were told when your account was suspended, while it lasts                                                                                                                                                                                                                                                                                                                                 | ✅     |

Reviews, comments and lists carry `moderation: null \| { state: hidden\|removed, category, message, at }`. **Only the author is ever sent a non-null one**; everyone else gets a 404 for a hidden or removed review or list, and a comment as nothing at all, or as a placeholder (`author: null`, `body: null`, `moderation` without `category` and `message`) when replies hang under it. A `hidden` item's author still reads their own text; a `removed` one's `body` is `null` (a list's `description` too). A moderated item cannot be edited (409 `content_moderated`), only deleted. A review or list the author can read this way is returned by `GET /reviews/:id`, `GET /me/reviews?mediaId=`, `GET /users/:username/reviews` and `…/lists` (their own), and `GET /lists/:id` · `/users/:u/lists/:slug`; its likes, comments and items are out of reach for everyone (404).

**Moderators** (`role` ≥ moderator; a suspended moderator can read but not decide; anyone else gets 401/403)

| Method | Path                                    | Description                                                                                                                                                                                                                                                                                                 | Status |
| ------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| GET    | `/v1/admin/overview`                    | open cases and reports, how long the oldest has waited, decisions in the last 7 days, hidden and removed content, active suspensions, banned accounts                                                                                                                                                       | ✅     |
| GET    | `/v1/admin/cases`                       | the **queue**: things with open reports, one entry each (`entityType`, `entityId`, `reportCount`, `reasons`, `firstReportedAt`, `lastReportedAt`, `entityState`, `owner`, `label`, `excerpt`); `sort=oldest` (default) or `most_reported`, `entityType`, `reason`, `limit`, `cursor`                        | ✅     |
| GET    | `/v1/admin/cases/:entityType/:entityId` | one thing as it is now (`content`, read without the visibility rules), every report about it (reporter, reason, details, the snapshot they saw, status) and what moderators did (`history`). Works for any thing that exists, reported or not; 404 when it does not exist and nothing is on record about it | ✅     |
| POST   | `/v1/admin/actions`                     | a decision (below). 120 / min. Returns the logged decision with `resolvedReports`                                                                                                                                                                                                                           | ✅     |
| GET    | `/v1/admin/actions`                     | the decision log, newest first; `entityType`, `entityId`, `targetUserId`, `moderatorId`, `action`; moderators see the private `note` too                                                                                                                                                                    | ✅     |
| GET    | `/v1/admin/content`                     | reviews, comments and lists that are hidden or removed now, most recently decided first; `state`, `type`                                                                                                                                                                                                    | ✅     |
| GET    | `/v1/admin/users`                       | find people by the start of a username or display name (`q`), `status`, `role`; newest accounts first                                                                                                                                                                                                       | ✅     |
| GET    | `/v1/admin/users/:id`                   | a person's record: status and role, counts (reviews, comments, lists, reports about their things open and in all, reports they filed, decisions), the last 20 decisions. The email address is shown to admins only (`null` for moderators)                                                                  | ✅     |

**Admins**

| Method | Path              | Description                                                                                                                                                                        | Status |
| ------ | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| GET    | `/v1/admin/audit` | the raw audit trail (sign-ins, account events, staff changes, every decision), with the address each came from; `action` (a prefix such as `moderation.`), `actorId`; newest first | ✅     |

**`POST /v1/admin/actions`** — `{ action, entityType, entityId, category?, message?, note?, until? }`:

| `action`        | on                      | does                                                                                                                                                                                                 | `message` (told to the person) |
| --------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `hide`          | review · comment · list | gone for everyone but its author, who reads it with a notice (and their own text)                                                                                                                    | optional                       |
| `remove`        | review · comment · list | as `hide`, and the author cannot read the text either                                                                                                                                                | **required**                   |
| `restore`       | review · comment · list | visible again (not once its author deleted it)                                                                                                                                                       | optional                       |
| `warn`          | user                    | a notice and an email, no other change                                                                                                                                                               | **required**                   |
| `suspend`       | user                    | until `until` (a future moment, at most a year ahead): they can read, not write. Deciding again replaces the end. Not on a banned account                                                            | **required**                   |
| `unsuspend`     | user                    | ends it                                                                                                                                                                                              | optional                       |
| `ban` · `unban` | user · **admins only**  | `ban` ends every session at once, clears a pending deletion and takes the person's ratings, completions, backlog and likes out of every work's numbers; `unban` puts them back (sessions stay ended) | `ban` **required**             |
| `scrub`         | user (a profile)        | clears display name, bio, pronouns, location, website and both images                                                                                                                                | **required**                   |
| `dismiss`       | any                     | closes the open reports with no action; nobody is told. 409 when there are none                                                                                                                      | –                              |

`category` is one of the report reasons; `note` (≤ 2000) is for moderators only; `message` (≤ 1000) is what the person reads. Staff act only on people of **lower rank** and never on themselves (403). A decision closes **every** open report on the thing in the same transaction (`reports.status` becomes `actioned`, or `dismissed`), tells the person (a `moderation` notification, plus an email for warn, suspend, unsuspend, ban and unban), is appended to the log and mirrored into the audit trail — all or nothing. Moving a thing to the state it is already in, lifting a suspension that is not there, or deciding about something its author deleted is a 409 `moderation_conflict` (two moderators acting at once: one wins, the other reloads).

**Notifications** gain `{ type: 'moderation', action, category, message, until, subject: { kind, label, path } | null }` with no people (`actors: []`); it has no preference switch (`GET /me/notification-preferences` lists the 11 types that do) and only its person ever reads it.

**Error codes:** `content_moderated` (409, editing a moderated thing), `moderation_conflict` (409), `own_content` (400, reporting yourself), plus `account_suspended` (403) for every write a suspended account tries.

**Staff are made from the command line**, never over HTTP: `npm run admin:role -w @rewatch/api -- <username> <user|moderator|admin>` (audited as `admin.role_changed`).

### Search & Discovery — Phase 11 ✅

**Open to anyone** (anonymous visitors included; search 240 a minute per address, Explore 120)

| Method | Path                   | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Status |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| GET    | `/v1/search`           | `q` (2–100 characters), `types` (comma list of `works,people,members,lists,reviews`; all by default), `kind` (narrows works), `limit` (1–20, default 5) → `{ query, works, people, members, lists, reviews, more }`: the best few of each group; `more[group]` says there are more. Accents and case ignored; typos found; a trailing year (`dune 2021`) favours that year. `members` are `{ id, username, displayName, avatarUrl, isPrivate, followers }`; `reviews` are `{ id, author, media, rating, snippet, likeCount, publishedAt }` | ✅     |
| GET    | `/v1/search/:type`     | one group, paged: `q`, `kind` (works), `limit` (≤ 50), `cursor` → `{ items, nextCursor }`. A page is a window into the best **100** (relevance has no stable keyset): a tampered or out-of-window cursor is 400                                                                                                                                                                                                                                                                                                                            | ✅     |
| GET    | `/v1/explore/:section` | `trending · new · popular · acclaimed · gems · following · lists · reviews`; `kind` = `film · series · anime · album`; `limit` ≤ 24 → `{ section, items }` (works come with `ratingAverage`, `ratingCount` and, for `following`, `friends: { count, sample }`). `following` needs an account (401)                                                                                                                                                                                                                                         | ✅     |
| GET    | `/v1/media`            | browse: `kind`, `genre`, **`sort`** = `newest` (default) · `popular` · `rating` (three ratings or more), **`decade`** (1900–2020, a multiple of 10); `q` still gives the title typeahead the pickers use (ranked as the search is)                                                                                                                                                                                                                                                                                                         | ✅     |

What search never finds: lists that are not public, moderated lists and reviews, reviews **marked as containing spoilers**, adult or merged-away works, deactivated or banned accounts, people who blocked the viewer or were blocked by them, members whose profile is set to _private_, and anything of a profile the viewer may not enter (lists, reviews). A followers-only or approval-needed profile is found (`isPrivate: true` for the latter) so people can ask to follow.

**Signed in** — adding what the catalog lacks (import on miss; these spend TMDB / AniList / MusicBrainz quota)

| Method | Path                       | Description                                                                                                                                                                                                                                                                                                                                                                                                                    | Status |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| GET    | `/v1/catalog/lookup`       | `q`, `kind` = `film · series · album` → `{ items: [{ provider, kind, externalId, title, year, posterUrl, byline, overview, inCatalog }], unavailable }`: what the enabled providers have (anime comes from AniList, as series or films); `inCatalog` is the address of the work when it is already here; `unavailable` names a provider that did not answer in six seconds. 30 / minute per address; answers cached 15 minutes | ✅     |
| POST   | `/v1/catalog/requests`     | `{ provider, kind, externalId }` → **200** `{ id: null, status: "ready", address }` when it is already in the catalog, **202** `{ id, status: "queued" }` otherwise. 400 `provider_disabled` (provider or kind not enabled), 429 `catalog_request_limit` (20 an hour per person), 503 `catalog_busy` (500 works already waiting). Needs a non-suspended account. Asking again for the same thing returns your open request     | ✅     |
| GET    | `/v1/catalog/requests/:id` | `{ id, status: queued \| ready \| failed, address, reason }`; yours only (404). `reason`: `not_found` (the source has no such thing), `timeout` (nobody finished it within a day), … Poll about every 1.5 s                                                                                                                                                                                                                    | ✅     |

**Moderators** — the catalog merge tool (`role` ≥ moderator; a suspended moderator can read but not merge)

| Method | Path                                | Description                                                                                                                                                                                                                                                                                                                                | Status |
| ------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| GET    | `/v1/admin/catalog/:entity/similar` | `entity` = `media · person`, `id` → up to ten works (same kind) or people with a similar name                                                                                                                                                                                                                                              | ✅     |
| GET    | `/v1/admin/catalog/:entity/preview` | `fromId` (the duplicate), `intoId` (the survivor) → both, and `counts`: what would move (`trackers`, `diaryEntries`, `backlogItems`, `favourites`, `reviews`, `listItems`, `activities`, `credits`, `matchedChildren`, `movedChildren`) and where two collide (`trackerCollisions`, `reviewCollisions`, `listCollisions`). Changes nothing | ✅     |
| POST   | `/v1/admin/catalog/:entity/merge`   | `{ fromId, intoId, note? }` → `{ id, entity, intoId, counts }`. One transaction; **no undo**. 409 `not_mergeable` (same one, different kinds, a season / episode / track, already merged), 409 `merge_busy` (another merge is running), 404 for a missing one; 20 / minute                                                                 | ✅     |
| GET    | `/v1/admin/catalog/merges`          | the merges so far, newest first: `{ entity, fromId, intoId, fromTitle, intoTitle, actor, note, counts, createdAt }`                                                                                                                                                                                                                        | ✅     |

After a merge the duplicate answers like the survivor: `GET /v1/media/:id`, `/media/by-slug/…` and `/people/:slug` follow the redirect (one hop, always), and the duplicate is gone from search, browse, Explore and lists.

### Statistics — Phase 12 ✅

| Method | Path                        | Description                                                                                                                                                                                                                                                                                                |
| ------ | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v1/users/:username/stats` | `period` = `all` (default) or a year (1900–2100), `kind` = `film · series · anime · album`, `rank` = `watched` (default) · `rating`, `limit` (1–25, default 10) → `{ username, period, kind, rank, years, overview, trend, ratings, now, top }`. 120 / minute per address. Anonymous visitors may read it. |

- `years`: the years with something in them, newest first.
- `overview`: `works` (distinct titles), `viewings` (rewatches included), `rewatches`, `episodes`, `tracks`, `minutes`, `ratedCount`, `average` (out of 5), and `byKind` (works and minutes per category, whatever `kind` says).
- `trend`: `{ unit: month | year, points: [{ at, titles, parts, minutes }] }` — the twelve months of a year (zeros included), or every year from the first to the last with something.
- `ratings`: `{ count, average, histogram }` (ten buckets, half a star first), **null** without access to the person's ratings.
- `now`: `{ watching, paused, dropped, backlog, liked }`, all-time view only (else null); `backlog` is null without access to their backlog, `liked` without access to their ratings.
- `top`: `genres`, `formats`, `directors`, `creators`, `actors`, `artists` (each up to `limit` entries `{ key, label, slug, domain, imageUrl, works, ratedCount, average }`) and `decades` (all of them, oldest first). With `rank=rating`, a list holds only entries with at least three rated works, best average first.
- **Who may read it:** it follows the owner's **diary** setting — without access it is the same 404 as a missing user (private diary, blocks either way, private accounts, deactivated or banned). The rating figures (`ratings`, `average`, `ratedCount`, `now.liked`, the order by rating) follow the **ratings** setting and are null / ignored without access; the order of equal entries then never depends on ratings. Reading builds a person's rows once if they have none yet (existing accounts).
- Errors: 400 `validation_failed` for a bad `period`, `kind`, `rank` or `limit`; 404 `not_found`.

### Taste — Phase 13

`GET /v1/users/:username/taste` (Taste DNA), `GET /v1/taste/match/:username`, `GET /v1/me/taste/people`.

### Recommendations & Moods — Phase 14

`GET /v1/me/recommendations?kind=`, `POST /v1/me/recommendations/:mediaId/feedback`, `GET /v1/moods`, `GET /v1/moods/:slug?kind=`, `POST /v1/media/:id/tags` (vote).

### Discussions — Phase 15

`GET /v1/media/:id/discussions?sort=`, `POST /v1/discussions`, `GET/PATCH/DELETE /v1/discussions/:id`, `GET/POST /v1/discussions/:id/replies`, `PUT /v1/discussions/:id/vote`, `PUT /v1/discussion-replies/:id/vote`.

### Recap & Badges — Phase 16

`GET /v1/users/:username/recap/:year`, `GET /v1/users/:username/badges`.
