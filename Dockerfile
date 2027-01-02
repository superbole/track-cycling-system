# Multi-stage build for a single non-root image (SPEC.md 2.2, 2.4, 9.4).
# Secrets are never baked in; configure at runtime via environment variables.
#
# deps / prod-deps use the full bookworm image so native modules such as
# better-sqlite3 can compile (python3, make, g++). The runtime stage stays slim.

ARG NODE_VERSION=22

# -----------------------------------------------------------------------------
# Dependencies (full install for build tooling)
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm AS deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/

RUN npm ci

# -----------------------------------------------------------------------------
# Build shared, web and server
# -----------------------------------------------------------------------------
FROM deps AS build
WORKDIR /app

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/web packages/web
COPY packages/server packages/server

RUN npm run build \
  && mkdir -p packages/server/migrations

# -----------------------------------------------------------------------------
# Production node_modules only (keeps workspace package deps)
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/

RUN npm ci --omit=dev \
  && mkdir -p \
    packages/server/node_modules \
    packages/shared/node_modules \
    packages/web/node_modules

# -----------------------------------------------------------------------------
# Production runtime
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime

# The runtime only needs `node`. Remove the bundled npm, corepack and yarn: they
# carry their own library copies (tar, cross-spawn, ...) that Trivy flags and
# that are never used at runtime. A minimal `npm` shim is added back so the
# documented `docker compose exec tcs npm run backup|restore` (SPEC.md 2.4) works.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --chmod=755 scripts/docker-npm-shim.sh /usr/local/bin/npm

RUN groupadd --gid 10001 tcs \
  && useradd --uid 10001 --gid tcs --home-dir /app --shell /usr/sbin/nologin tcs \
  && mkdir -p /data /backup \
  && chown tcs:tcs /data /backup

WORKDIR /app

ENV NODE_ENV=production \
  PORT=8080 \
  HOST=0.0.0.0 \
  TCS_MODE=local \
  TCS_DATA_DIR=/data \
  TCS_DEMO_MODE=false

COPY --from=prod-deps --chown=tcs:tcs /app/package.json /app/package-lock.json ./
COPY --from=prod-deps --chown=tcs:tcs /app/node_modules ./node_modules
COPY --from=prod-deps --chown=tcs:tcs /app/packages/shared/package.json ./packages/shared/
COPY --from=prod-deps --chown=tcs:tcs /app/packages/server/package.json ./packages/server/
COPY --from=prod-deps --chown=tcs:tcs /app/packages/web/package.json ./packages/web/
# Nested installs (npm may place workspace deps under packages/*/node_modules).
COPY --from=prod-deps --chown=tcs:tcs /app/packages/server/node_modules ./packages/server/node_modules
COPY --from=prod-deps --chown=tcs:tcs /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps --chown=tcs:tcs /app/packages/web/node_modules ./packages/web/node_modules

COPY --from=build --chown=tcs:tcs /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=tcs:tcs /app/packages/server/dist ./packages/server/dist
COPY --from=build --chown=tcs:tcs /app/packages/web/dist ./packages/web/dist
# Present after issue #3; empty directory is fine until then.
COPY --from=build --chown=tcs:tcs /app/packages/server/migrations ./packages/server/migrations
COPY docs/sample-entries.csv ./docs/sample-entries.csv

# Shown on /api/v1/health, so the staging tests know the new build is running.
ARG TCS_REVISION=""
ENV TCS_REVISION=$TCS_REVISION

# Links the published package to this repository on GHCR.
LABEL org.opencontainers.image.source="https://github.com/superbole/track-cycling-system"

USER tcs

VOLUME ["/data"]
EXPOSE 8080

# The short start interval lets `./tcs update` see a good start within seconds.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "packages/server/dist/index.js"]
