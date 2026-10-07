# Deploying Rewatch on Portways

How Rewatch goes live at **rewatch.cc** on a [Portways](portways-hosting-guide.md) instance, and
how it is updated afterwards. The platform's own rules are in
[portways-hosting-guide.md](portways-hosting-guide.md); every setting below is a field in the
Portways dashboard. Variables are explained in [ENVIRONMENT.md](ENVIRONMENT.md).

## The shape of it

```
 visitor ──▶ Cloudflare ──▶ rewatch.cc        web   (Next.js)      project "rewatch-web"
                                  │  server-side + /api/v1 proxy, signed with PROXY_SECRET
                                  ▼
                       api.rewatch.cc         api   (Fastify + the background worker)
                                  │                                  project "rewatch-api"
                       ┌──────────┴──────────┐
                  PostgreSQL add-on (16+)     S3 storage add-on (uploads)
```

- **Two projects, one repository.** Portways builds one directory per project, so the web app
  and the API are two projects pointing at the same repository, each with its own Dockerfile
  (`apps/web/Dockerfile`, `apps/api/Dockerfile`) and the **repository root as the build context**.
- **The API container does three jobs:** it applies database migrations when it starts, serves
  the API, and runs the background worker in the same process (`RUN_WORKER=true`, set in the
  image). One container is enough to start; see [Growing](#growing) for splitting it later.
- **Nothing important lives in a container.** Data is in PostgreSQL, uploads in S3 storage.
  Every deploy replaces the containers.
- **Deploys follow releases.** Both projects track the **`production`** branch, which only the
  Release workflow moves ([CONTRIBUTING.md](CONTRIBUTING.md#releases)). Pushing to `main` deploys
  nothing.

## Before you start

| You need                                         | Where                                                                                                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portways connected to GitHub                     | Portways **Settings → GitHub**: the repository is private, so it must be picked from the GitHub picker (the App needs access to `gauravxsuvo/Rewatch`).    |
| The domain `rewatch.cc` on Cloudflare            | Portways serves custom domains through its Cloudflare Tunnel; add each domain in the project's **Settings** and follow the DNS record it shows.            |
| A mailbox **`support@rewatch.cc`**               | The legal pages, the Report dialog and SECURITY.md tell people to write there. In Zoho, make it a mailbox or an alias of yours. **Do this before launch.** |
| Zoho SMTP app password for `no-reply@rewatch.cc` | Zoho → Security → App passwords ([ENVIRONMENT.md](ENVIRONMENT.md#api-appsapi)).                                                                            |
| A TMDB API key                                   | themoviedb.org → Settings → API.                                                                                                                           |
| Two secrets                                      | `PROXY_SECRET`, below. Make it once: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`                                            |

## 1. The database

Portways → **Databases → New → PostgreSQL**. Rewatch runs on **PostgreSQL 16 or newer** (it is
developed on 18, tested on 16 and 18 in CI, and the first migration refuses anything older). Take the
newest version the platform offers. (Extensions `citext`, `pg_trgm` and `unaccent` are created by
the migrations; they ship with standard PostgreSQL.)

Leave **PgBouncer off**: the job queue and the migration lock use session-level locks, which a
transaction pooler breaks. The whole site opens about 25 connections, far below the limit.

## 2. Storage for uploads

**Databases → New → Object Storage (S3)**. You will link it to the API in the next step; Portways
then injects `S3_ENDPOINT`, `S3_INTERNAL_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY` and `S3_FORCE_PATH_STYLE`, which is exactly what the API reads. Leave
**Allow public read** off: the API serves the files itself.

### A CDN for uploads (optional)

Profile pictures and banners can be served from a CDN domain on the storage add-on instead of
through the API, which takes that load off the API and lets Cloudflare cache them. The API needs
two settings and nothing else changes (the database holds keys, not links):

```
S3_CDN_URL=https://cdn.rewatch.cc
S3_CDN_KEY_PREFIX=public/        # optional; the folder of the bucket the CDN serves
```

With `S3_CDN_URL` set the API keeps new uploads under `public/` and hands out links on the CDN
address. `GET /v1/files/*` keeps working for links made before (cached pages, shared pictures).
A preview deployment (one with `S3_PREFIX`) ignores the CDN and serves its own files itself.

Do these in order, or avatars break:

1. Deploy the version of the API that knows `S3_CDN_URL`. It does nothing until the variable exists.
2. Copy what is already in the bucket into the CDN folder (Portways can run it): everything under
   `avatars/` and `banners/` to `public/avatars/` and `public/banners/`.
3. In Cloudflare DNS add the proxied CNAME `cdn` → the address the storage add-on shows.
4. Storage add-on → **Add CDN domain** → `cdn.rewatch.cc`.
5. Set `S3_CDN_URL` on the API project and redeploy. Check that an avatar loads from
   `https://cdn.rewatch.cc/avatars/…`.
6. After a few days, delete the old copies outside `public/`.

Files are cached for a day (`Cache-Control: public, max-age=86400, immutable`), so a picture that
was deleted can still be served from a cache for up to a day. Uploads are named after a random id,
so a replaced picture is a new address and never shows stale.

## 3. The API project

**New project** → pick **gauravxsuvo/Rewatch** → branch **`production`**.

| Field           | Value                                      |
| --------------- | ------------------------------------------ |
| Root directory  | _(empty, the repository root)_             |
| Dockerfile path | `apps/api/Dockerfile`                      |
| Port            | `4000`                                     |
| Subdomain       | e.g. `rewatch-api`                         |
| Custom domain   | `api.rewatch.cc` (Settings → Domains)      |
| Databases       | link the **PostgreSQL** and **S3** add-ons |
| Replicas        | `1` (see [Growing](#growing))              |

Environment variables (paste into the **Env** tab; **no quotes, one per line**):

```
NODE_ENV=production
WEB_ORIGINS=https://rewatch.cc
PUBLIC_WEB_URL=https://rewatch.cc
PROXY_SECRET=<the 64-character secret you made>
CLIENT_IP_HEADER=cf-connecting-ip
EMAIL_DRIVER=smtp
SMTP_URL=smtps://no-reply%40rewatch.cc:<zoho app password>@smtp.zoho.in:465
EMAIL_FROM=Rewatch <no-reply@rewatch.cc>
CATALOG_PROVIDERS=tmdb,anilist,musicbrainz
TMDB_API_KEY=<your TMDB key>
MUSICBRAINZ_USER_AGENT=Rewatch/1.0 (https://rewatch.cc)
ADMIN_EMAILS=<your own email address>
CATALOG_BOOTSTRAP=true
```

`DATABASE_URL` and the `S3_*` variables come from the linked add-ons. `ADMIN_EMAILS` makes
whoever **verifies** that address an admin (sign up with it and click the link in the email);
there is no other way to become one over the web. `CATALOG_BOOTSTRAP=true` loads about fifty
well-known titles the first time the worker starts, so the site does not open empty; it does
nothing once the catalog has forty works, so it can stay on.

The first deploy builds the image (a few minutes). The container applies the migrations, then
starts. Watch the build and container logs; a configuration mistake stops it at once with a
list of what is wrong.

## 4. The web project

**New project** → the same repository and branch **`production`**.

| Field           | Value                          |
| --------------- | ------------------------------ |
| Root directory  | _(empty, the repository root)_ |
| Dockerfile path | `apps/web/Dockerfile`          |
| Port            | `3000`                         |
| Subdomain       | e.g. `rewatch-web`             |
| Custom domain   | `rewatch.cc`                   |

Set these **when creating the project**: the `NEXT_PUBLIC_` ones are compiled into the page
and need a redeploy to change:

```
API_INTERNAL_URL=https://api.rewatch.cc
PROXY_SECRET=<the same secret as the API's>
CLIENT_IP_HEADER=cf-connecting-ip
NEXT_PUBLIC_SITE_URL=https://rewatch.cc
NEXT_PUBLIC_CONTACT_EMAIL=support@rewatch.cc
```

Also point `www.rewatch.cc` at the project if Portways lets you add a second domain, or add a
Cloudflare **Redirect Rule** from `www.rewatch.cc/*` to `https://rewatch.cc/${1}`; the site
redirects `www` to the plain address itself once it receives it.

## 5. Cloudflare

- **Do not turn on _Under Attack_ mode or _Bot Fight Mode_ for `api.rewatch.cc`.** The web server
  calls the API through that address; a Cloudflare challenge would answer it with a web page and
  every page of the site would fail. If you want bot protection on the main site, apply it to
  `rewatch.cc` only (a WAF rule on that hostname).
- SSL/TLS mode **Full** (or Full strict): Portways handles the origin side.
- **SSL/TLS → Edge Certificates → Always Use HTTPS: on.** Without it `http://rewatch.cc` opens
  as a plain page, and the API (which takes a sign-up or login only from `https://rewatch.cc`)
  answers "Request origin not allowed". A link written without `https://`, as Instagram and
  WhatsApp pass it on, opens that way. The web server also redirects to https when Cloudflare
  says the visitor came over http (a redirect rule in `next.config.ts`), but the edge setting is
  the better place for it: it answers before the request ever reaches us.
- **Caching → Cache Rules → one rule for covers.** Posters and album art go through
  `/_next/image`, which Cloudflare does not cache on its own (it shows `DYNAMIC`), so every view
  reaches the web container, and the container's own copy is lost on each deploy. Add a rule:
  _URI Path starts with_ `/_next/image` → cache eligibility **Eligible for cache**, Edge TTL
  **Ignore cache-control header and use this TTL: 30 days**. Cache Rules are included in the Free
  plan. A fixed 30 days (not the origin's one year) keeps catalog images inside TMDB's limit of
  6 months for caching its content. Check it: the second request for the same image shows
  `cf-cache-status: HIT`. Only public artwork is served from that path (profile pictures and
  banners are on the CDN, share cards are under `/share/`). Do not turn on _Cache Reserve_ or
  an image-transformation add-on: those are the paid parts.
- Search engines: add the site to Google Search Console and Bing Webmaster Tools and submit
  `https://rewatch.cc/sitemap.xml` ([the guide's SEO section](portways-hosting-guide.md)).

## 6. Email that arrives

Zoho signs messages for `rewatch.cc` only if the DNS says so. In Cloudflare DNS add what Zoho
shows under **Mail Admin → Domains** for SPF, DKIM and DMARC (for the India data centre the SPF
record is `v=spf1 include:zoho.in ~all`), then send yourself a verification email and check it is
not in spam. Zoho's free daily sending limit is small; if signups outgrow it, point `SMTP_URL`
at a transactional provider and nothing else changes.

## 7. Check it is really live

1. `https://api.rewatch.cc/v1/health` → `{"status":"ok","version":"…"}`; `/v1/health/ready` → `ready`.
2. `https://rewatch.cc` opens; the footer shows the version; `/terms` and `/privacy` open;
   `/robots.txt` and `/sitemap.xml` name `https://rewatch.cc`.
3. **Sign up** with the address you put in `ADMIN_EMAILS`. The verification email arrives; follow
   the link. You now see **Moderation** in the header.
4. Upload an avatar in **Settings → Profile**, reload, and it is still there. (It lives in the S3 add-on.)
5. **Your address is seen correctly.** Open **Moderation → Audit trail** and look at the entry for
   your sign-up: the IP should be your own, not an internal address. Then, from your phone on
   mobile data, try a wrong password twelve times for a made-up username; you get "too many
   attempts", and the same attempt from your computer still works, which proves visitors are
   counted separately. If everyone is counted as one address, `CLIENT_IP_HEADER` or `PROXY_SECRET`
   is wrong on one of the projects.
6. Search for a film the catalog does not have and add it from TMDB. After a minute **Browse**
   shows the starter titles with artwork.

## Updating

Cut a release ([CONTRIBUTING.md](CONTRIBUTING.md#releases)): **Actions → Release → Run workflow**.
The workflow tags the version and moves `production`; Portways sees the push and rebuilds both
projects. The API container migrates the database before it starts serving.

- Deploy changes in a way that tolerates the **other** half being old for a minute: the API and
  web are rebuilt at the same time, so add fields before using them and remove them in a later
  release.
- Check the deploy: the version in the footer and at `/v1/health` is the new one.

## Rolling back

Point `production` at the previous tag; Portways redeploys it:

```
git push --force origin v1.0.0^{commit}:refs/heads/production
```

A migration that already ran stays applied (migrations are written to be harmless to the previous
version for one release). If one must be undone, write a new migration and release it.

## Backups

Portways backs up its databases daily, with offsite copies, and keeps recent days of the storage
add-on. Restore from the **Databases** tab. Once a month, test a restore into a scratch database.
Uploaded images (avatars and banners) are the only files; everything else is in PostgreSQL.

## Growing

- **More API replicas.** Not yet: rate limits are kept in the process (a second replica doubles
  every limit) and the worker would run in each. Moving them to Redis is planned work (Phase 18
  in [plan.md](plan.md)). Until then give the single API container more memory/CPU if needed.
- **A separate worker.** Set `RUN_WORKER=false` on the API and run `node dist/worker.js` from the
  same image in its own project (it needs a Dockerfile whose command is that).
- **Moderators.** An admin can promote people: until that screen exists, run
  `node dist/db/role-cli.js <username> moderator` in the API container, or from your computer with
  `DATABASE_URL` pointed at the database through Portways' remote access.

## When something is wrong

| You see                                                     | It is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Migration failed: Rewatch requires PostgreSQL 16 or newer` | The database add-on is older than 16; create a newer one and link it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| The API container stops with `Invalid configuration`        | The log lists every bad variable. Fix them and redeploy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `Uploads must survive a redeploy`                           | The S3 add-on is not linked to the API project (or set `STORAGE_DRIVER=local` knowing uploads are lost on every deploy).                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Web pages say _That didn't load_                            | The web server cannot reach the API: check `API_INTERNAL_URL`, that the API is running, and that Cloudflare is not challenging `api.` (§5).                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Sign-in works but you are signed out on reload              | `WEB_ORIGINS` / `PUBLIC_WEB_URL` / `NEXT_PUBLIC_SITE_URL` are not exactly `https://rewatch.cc`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Every visitor gets "too many requests"                      | Visitors are counted as one address: `PROXY_SECRET` differs between the projects, or `CLIENT_IP_HEADER` is not set on both.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| No verification email                                       | At start the API log says `email: SMTP login ok` or `email: cannot log in to the SMTP server (…reason…)`; a failed send adds `job auth.mail failed`. `535 Authentication Failed` is the password (use the app password; write `@` in the user as `%40`, and encode any other special character in the password); `ENOTFOUND` or `ETIMEDOUT` is the host (`smtp.zoho.in` for India) or a blocked port (try `smtp://…@smtp.zoho.in:587`). Values go in **without quotes** (a quoted `EMAIL_FROM` is forgiven, a quoted `SMTP_URL` too, but nothing else is). Restart after changing them. |
| Sign-up or login says _Request origin not allowed_          | The page was opened over `http://` (or a host not in `WEB_ORIGINS`). Turn on Cloudflare's **Always Use HTTPS** (§5) and check `WEB_ORIGINS` is exactly `https://rewatch.cc`.                                                                                                                                                                                                                                                                                                                                                                                                            |
| Avatars show as broken pictures after setting `S3_CDN_URL`  | The existing files were not copied into `public/` first (§2), or the CDN domain is not added to the storage add-on yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Avatars vanish after a deploy                               | Storage is local disk; link the S3 add-on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Explore is empty                                            | Normal at first: it ranks what people do. Browse and search show everything.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

**The web build stops with `Next.js build worker exited with code: null and signal: SIGSEGV`** (after "Collecting page data using 15 workers"). Next starts one worker per CPU less one, and each loads every route, so on a big build host that is busy with other builds one of them can crash. The site keeps running the previous version, because a deploy only swaps containers after a successful build. Since 1.4.1 the build uses four workers (`BUILD_WORKERS` in `apps/web/next.config.ts`). If it still happens, redeploy once (a crash like this is often a one-off), and if it repeats, give the web project more memory.

## Trying the production images on your computer

```
docker compose -f deploy/docker-compose.smoke.yml up --build -d
```

starts the same two images with PostgreSQL, S3 storage and a mailbox at http://localhost:8325, and
the site at http://localhost:3300. `down -v` removes it.
