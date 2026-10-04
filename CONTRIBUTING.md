# Contributing to Rewatch

Rewatch is a TypeScript monorepo (`apps/api`, `apps/web`, `packages/contracts`). Start with
[README.md](README.md) to run it, and [plan.md](plan.md) for what is built and what is next —
it is the single source of truth for progress.

## Branches and commits

- `main` is the latest work that has passed CI. Nothing is deployed from it directly. It cannot be force-pushed or deleted (nor can `production` or a release tag); by convention it changes only through pull requests, and the Release workflow refuses to run unless CI passed on its latest commit.
- Work on a branch (`feat/taste-dna`, `fix/login-throttle`), open a pull request into `main`,
  and let CI run. Pull requests are squash-merged, so **the title is what the changelog
  will say**, so write it as a [Conventional Commit](https://www.conventionalcommits.org/):

  | Prefix                                              | Means                           | Version it raises |
  | --------------------------------------------------- | ------------------------------- | ----------------- |
  | `feat:`                                             | something new for people        | minor             |
  | `fix:`                                              | something that was wrong        | patch             |
  | `perf:`                                             | faster, nothing else changed    | patch             |
  | `feat!:` / `fix!:` or a `BREAKING CHANGE:` line     | something existing now differs  | major             |
  | `docs:` `chore:` `ci:` `test:` `refactor:` `build:` | housekeeping (not in the notes) | none              |

  Add a scope when it helps: `feat(taste): …`, `fix(api): …`.

- Before pushing: `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`
  (the tests need the local database: `npm run db:up`).

## Releases

A release is a version number, a changelog entry, a tag, a GitHub Release page, and the
deploy — and one click does all of it.

1. Make sure `main` is green on the **Actions** tab.
2. **Actions → Release → Run workflow.** Choose `patch` for fixes, `minor` for new features,
   `major` for breaking changes, or type an exact version. Tick **dry run** first if you want to
   see the notes before anything happens.
3. The workflow checks CI passed on the latest commit of `main`, bumps every `package.json`,
   writes the new section of [CHANGELOG.md](CHANGELOG.md) from the commits since the last tag,
   commits `chore(release): vX.Y.Z`, tags it, publishes the Release, and moves the
   **`production`** branch to the tag. The hosting platform deploys that branch (see
   [DEPLOY.md](DEPLOY.md)), so a release is exactly what goes live.

From a terminal the same thing is `gh workflow run release.yml -f bump=minor`, or, to prepare
a release locally, `npm run release -- minor --dry-run`.

If a release needs hand-written notes, add a `## [X.Y.Z]` section to `CHANGELOG.md` in a pull
request first; the workflow uses it as written.

**Hotfix:** fix on a branch, merge, run the release with `patch`. There is no separate hotfix
branch because only a release moves `production`.

**Rolling back:** run the Release workflow forward with the fix, or, in a hurry, point the
`production` branch back at the previous tag:
`git push --force origin vX.Y.Z^{commit}:refs/heads/production` (the platform redeploys it).
A migration that already ran is not undone — write a new one.

## Database changes

Change the schema in `apps/api/src/db/schema`, run `npm run db:generate -w @rewatch/api`, read
the SQL it wrote (remove anything unrelated), and commit it. Migrations run when the API
container starts, so they must be safe to apply while the previous version is still serving.
Do not edit a migration that has shipped.

## Dependencies

Dependabot opens a weekly pull request for minor and patch updates (grouped) and one per GitHub Action or base image. Merge them when CI is green. **Major versions of Node, TypeScript and the Node typings are left to people**: upgrade them together, on a branch, with the whole suite and both container images (`node:24-bookworm-slim` appears in the two Dockerfiles, `engines` in `package.json` and the CI workflow).

## Documents

`plan.md` records what is done; `ARCHITECTURE.md`, `DATABASE.md`, `API.md` and
`ENVIRONMENT.md` say how and why. A change that makes one of them untrue updates it in the
same pull request.
