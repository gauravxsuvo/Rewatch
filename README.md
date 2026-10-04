# Rewatch

**A social network built around taste in entertainment and culture.**
Films, series, anime and music, track what you watch and listen to, rate and review it, build lists, follow people, and find people whose taste matches yours.

> _This is where I keep my taste._

Progress and roadmap: **[plan.md](plan.md)** (single source of truth).
Design: [ARCHITECTURE.md](ARCHITECTURE.md) · [DATABASE.md](DATABASE.md) · [API.md](API.md) · [ENVIRONMENT.md](ENVIRONMENT.md)
Running and releasing: [DEPLOY.md](DEPLOY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md)

---

## Stack

TypeScript monorepo · Fastify 5 API · PostgreSQL (16+, developed on 18) + Drizzle · Next.js 16 web · Zod contracts shared by both · Vitest.

```
apps/api            REST API (/v1) + background worker (src/worker.ts)
apps/web            Next.js web app
packages/contracts  shared Zod schemas & types
```

## Getting started

Prerequisites: Node.js ≥ 24, npm ≥ 11, Docker.

```bash
npm install
cp .env.example .env              # defaults work for local development
npm run db:up                     # start PostgreSQL 18 in Docker
npm run db:migrate                # apply migrations (+ job queue schema)
npm run db:seed                   # load the offline fixture catalog (idempotent)
npm run dev                       # API on :4000, worker, web on :3000
```

- Web: http://localhost:3000
- API: http://localhost:4000/v1/health
- API docs (OpenAPI): http://localhost:4000/v1/docs

**Emails in development** use the console driver: verification and password-reset links are printed in the `[worker]` output of `npm run dev`. Open them in the browser to complete the flow.

## Scripts

| Command                                                                     | What it does                                                                                                                                |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                                               | API (watch) + worker (watch) + web (dev)                                                                                                    |
| `npm run build`                                                             | build all workspaces                                                                                                                        |
| `npm run typecheck`                                                         | `tsc --noEmit` in all workspaces                                                                                                            |
| `npm run lint`                                                              | ESLint                                                                                                                                      |
| `npm test`                                                                  | all tests (API tests need Docker Postgres running)                                                                                          |
| `npm run db:up` / `db:down`                                                 | start / stop local Postgres                                                                                                                 |
| `npm run db:generate`                                                       | generate a migration from schema changes (review the SQL!)                                                                                  |
| `npm run db:migrate`                                                        | apply migrations and install/sync the pg-boss job schema                                                                                    |
| `npm run db:seed`                                                           | import the curated fixture catalog (films, series, anime, albums)                                                                           |
| `npm run db:import-popular`                                                 | import about 270 well-known titles with real artwork from the enabled providers (needs `TMDB_API_KEY`, see ENVIRONMENT.md)                  |
| `npm run admin:role -w @rewatch/api -- <username> <user\|moderator\|admin>` | make someone a moderator or an admin (the only way: there is no API for it). They then see **Moderation** in the side navigation (`/admin`) |

## Production

Rewatch runs as two container images, built from `apps/api/Dockerfile` (the API, which applies migrations on start and runs the background worker in the same process) and `apps/web/Dockerfile` (Next.js), with the repository root as the build context. [DEPLOY.md](DEPLOY.md) is the step-by-step for Portways at rewatch.cc, and

```bash
docker compose -f deploy/docker-compose.smoke.yml up --build -d   # the same images on your machine
```

runs them with PostgreSQL, S3 storage and a mailbox at http://localhost:8325 (site at http://localhost:3300).

## Versions and releases

Versions follow [Semantic Versioning](https://semver.org/) and are written up in [CHANGELOG.md](CHANGELOG.md) and on the [Releases](https://github.com/gauravxsuvo/Rewatch/releases) page; the running version is in the footer and at `/v1/health`. A release is one click: **Actions → Release → Run workflow** (see [CONTRIBUTING.md](CONTRIBUTING.md#releases)). Pull request titles are Conventional Commits (`feat:`, `fix:` …), and become the changelog.

## Testing

`npm run test:scripts` tests the release tooling. API tests run against a real PostgreSQL: the test harness migrates a template database once, then every test file gets its own database cloned from it, so files run in parallel with full isolation. See [apps/api/test](apps/api/test).

## Credits

Film and series data and images come from [TMDB](https://www.themoviedb.org) (this product uses the TMDB API but is not endorsed or certified by TMDB), anime data from [AniList](https://anilist.co), and music data from [MusicBrainz](https://musicbrainz.org) with cover art from the Cover Art Archive. The interface icons are [Lucide](https://lucide.dev), used under the ISC licence, which allows free use including commercial use.
