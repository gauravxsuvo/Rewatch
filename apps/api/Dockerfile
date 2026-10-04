# syntax=docker/dockerfile:1
#
# Rewatch API (+ background worker). Build context: the repository root.
#   docker build -f apps/api/Dockerfile -t rewatch-api .
#
# One container does it all by default: it applies pending database migrations, starts the
# API, and runs the background worker inside the same process (RUN_WORKER=true). Set
# RUN_WORKER=false and run `node dist/worker.js` elsewhere to split them later.

FROM node:24-bookworm-slim AS build
WORKDIR /repo
# Dependencies first, so they are cached until a package.json or the lockfile changes.
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace=@rewatch/api --workspace=@rewatch/contracts --include-workspace-root
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN npm run build -w @rewatch/api

FROM node:24-bookworm-slim AS prod-deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace=@rewatch/api --workspace=@rewatch/contracts \
 && npm cache clean --force

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0 \
    RUN_WORKER=true
WORKDIR /app
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/drizzle ./drizzle
COPY --from=build /repo/apps/api/package.json ./package.json
# The local-disk upload driver writes under .data (production uses S3; see ENVIRONMENT.md).
RUN mkdir -p .data && chown -R node:node .data
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations are idempotent and take a database lock, so every container can run them.
CMD ["sh", "-c", "if [ \"$SKIP_MIGRATIONS\" != \"1\" ]; then node dist/db/migrate-cli.js || exit 1; fi; exec node dist/main.js"]
