# Rewatch — Environment

All configuration comes from environment variables, validated at startup by Zod (`apps/api/src/config/env.ts`). The API and the worker refuse to start with invalid configuration. Copy `.env.example` to `.env` for local development; the API loads `.env` from the repository root.

## API (`apps/api`)

| Variable                 | Required           | Default                               | Description                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`               | no                 | `development`                         | `development` · `test` · `production`                                                                                                                                                                                                                                                                                  |
| `HOST`                   | no                 | `0.0.0.0`                             | bind address                                                                                                                                                                                                                                                                                                           |
| `PORT`                   | no                 | `4000`                                | HTTP port                                                                                                                                                                                                                                                                                                              |
| `DATABASE_URL`           | **yes**            | –                                     | PostgreSQL connection string                                                                                                                                                                                                                                                                                           |
| `DATABASE_POOL_MAX`      | no                 | `10`                                  | max pool connections per process                                                                                                                                                                                                                                                                                       |
| `LOG_LEVEL`              | no                 | `info`                                | `fatal` · `error` · `warn` · `info` · `debug` · `trace` · `silent`                                                                                                                                                                                                                                                     |
| `WEB_ORIGINS`            | no                 | `http://localhost:3000`               | comma-separated origins allowed for CORS and CSRF origin checks                                                                                                                                                                                                                                                        |
| `TRUST_PROXY`            | no                 | `false`                               | which proxies may report the client IP via `X-Forwarded-For`: `true`/`false`, a hop count, or a comma list of addresses/CIDRs (`loopback`, `10.0.0.0/8`). Set it to the Next.js servers' addresses (`loopback` locally). Client IPs drive rate limits and login throttling, so never trust addresses you don't control |
| `RATE_LIMIT_MAX`         | no                 | `300`                                 | global requests per minute per client                                                                                                                                                                                                                                                                                  |
| `APP_VERSION`            | no                 | package version                       | reported by `/v1/health`                                                                                                                                                                                                                                                                                               |
| `PUBLIC_WEB_URL`         | no                 | `http://localhost:3000`               | public URL of the web app, used for links in emails                                                                                                                                                                                                                                                                    |
| `EMAIL_DRIVER`           | no                 | `console`                             | `console` (emails are printed in the worker log) or `smtp`. **Must be `smtp` in production**                                                                                                                                                                                                                           |
| `SMTP_URL`               | with smtp          | –                                     | e.g. `smtps://user:pass@smtp.example.com:465`                                                                                                                                                                                                                                                                          |
| `EMAIL_FROM`             | no                 | `Rewatch <no-reply@rewatch.local>`    | sender address                                                                                                                                                                                                                                                                                                         |
| `SESSION_COOKIE_SECURE`  | no                 | `false` (forced `true` in production) | `Secure` session cookie; when on, the cookie is named `__Host-rewatch_session`                                                                                                                                                                                                                                         |
| `STORAGE_DIR`            | no                 | `.data/uploads`                       | directory for uploaded images (local-disk storage driver; relative to the API working directory)                                                                                                                                                                                                                       |
| `CATALOG_PROVIDERS`      | no                 | `fixture`                             | comma list of metadata providers: `fixture` (offline curated catalog), `tmdb`, `anilist`, `musicbrainz`                                                                                                                                                                                                                |
| `TMDB_API_KEY`           | with `tmdb`        | –                                     | TMDB v3 API key, or v4 read-access token (sent as Bearer)                                                                                                                                                                                                                                                              |
| `MUSICBRAINZ_USER_AGENT` | with `musicbrainz` | –                                     | identifying User-Agent MusicBrainz requires, e.g. `Rewatch/0.1 (https://rewatch.example)`                                                                                                                                                                                                                              |

Fixed (not configurable): session idle timeout 30 days, absolute lifetime 180 days, 50 live sessions per user; link lifetimes verify 48 h / reset 1 h / email change 24 h; account deletion grace 30 days.

The worker (`src/worker.ts`) reads the same variables as the API.

**Production values** (domain **rewatch.cc**, bought 2026-10-04): `PUBLIC_WEB_URL=https://rewatch.cc`, `WEB_ORIGINS=https://rewatch.cc`, `EMAIL_FROM="Rewatch <no-reply@rewatch.cc>"`, `NEXT_PUBLIC_SITE_URL=https://rewatch.cc`, `MUSICBRAINZ_USER_AGENT="Rewatch/<version> (https://rewatch.cc)"`. Nothing else depends on the domain.

**Email.** The sender mailbox is `no-reply@rewatch.cc` on Zoho Workspace, which signs in with an **app password** (Zoho → Security → App passwords), not the account password. Zoho serves each account from one data centre, so the host must match it: this account is on the India centre, `smtp.zoho.in:465` (other centres: `smtp.zoho.com`, `.eu`, `.com.au`). In `.env`:

```
EMAIL_DRIVER=smtp
SMTP_URL=smtps://no-reply%40rewatch.cc:<app-password>@smtp.zoho.in:465   # the "@" in the user name is written %40
EMAIL_FROM="Rewatch <no-reply@rewatch.cc>"
```

Dev keeps `EMAIL_DRIVER=console` so test accounts never send real mail (`EMAIL_DRIVER=smtp npm run dev` turns delivery on for one run). Two commands help while working on the templates: `npm run email:preview -w @rewatch/api` writes every email to `apps/api/.data/email-preview/*.html` for a browser, and `npm run email:test -w @rewatch/api -- you@example.com` sends all of them through `SMTP_URL` with sample (non-working) links and `[Test]` in the subject. The app password lives only in `.env` (git-ignored); rotate it in Zoho if it ever leaves your machine.

**Providers on a public site (Phase 11).** Signed-in people can search TMDB, AniList and MusicBrainz and add what they find, so those providers' quotas are spent by your users: per person 20 additions an hour, 500 works waiting in all, results cached for fifteen minutes, per-address limits (in memory until Redis), and each provider's own rate limit in the HTTP client. TMDB's free API is for non-commercial use and needs attribution (the footer has it); see the launch-readiness table in plan.md before charging or showing ads. **Deploy order:** `npm run db:migrate` (it also creates new job queues), then the API and the worker; a worker started first exits with "did you run `npm run db:migrate`?".

Also fixed: catalog refresh every 30 days, provider fetch log kept 7 days, image uploads ≤ 5 MB (avatar 512×512, banner 1500×500 WebP).

Added in later phases (documented here when implemented): S3-compatible object storage, Redis.

## Web (`apps/web`)

| Variable               | Required | Default                 | Description                                                                                                                                                            |
| ---------------------- | -------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_INTERNAL_URL`     | no       | `http://localhost:4000` | API base URL used by the Next.js server (RSC fetches and the `/api/v1` proxy). The API must only be reachable from the web servers (and trusted proxies) in production |
| `NEXT_PUBLIC_SITE_URL` | no       | `http://localhost:3000` | canonical public URL (metadata, OG)                                                                                                                                    |

## Tests

| Variable                  | Default                                              | Description                                                        |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------ |
| `TEST_DATABASE_ADMIN_URL` | `postgres://rewatch:rewatch@localhost:5432/postgres` | connection used to create the template and per-file test databases |

## Local infrastructure

`docker-compose.yml` provides PostgreSQL 18 (`rewatch`/`rewatch`, database `rewatch`, port 5432). Data persists in the `rewatch-pg` volume; `npm run db:down -- -v` wipes it.

**Docker Desktop on Windows:** the second large message on a TCP connection to the published port (a statement with a few tens of kilobytes of parameters) waits about 42 ms for a delayed ACK; a fresh connection's first message does not. It makes bulk writes (the first rebuild of a person's statistics, the merge tests) look slower than the database is, and it does not occur on Linux, where the API and database share a network. Timings in the volume suites are chosen with that in mind; small statements are unaffected.
