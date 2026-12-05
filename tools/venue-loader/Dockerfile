# syntax=docker/dockerfile:1
# tools/venue-loader — self-contained ingestion image.
#
# Dependencies live in this directory's package.json / package-lock.json: the
# repo root package.json is an Expo app manifest and must not grow CLI deps.
#
#   docker build -t relationos-venue-loader tools/venue-loader
#   docker run --rm relationos-venue-loader --help
#   docker run --rm relationos-venue-loader --city=pune --target=local --dry-run
#
# Alpine because sharp ships prebuilt musl binaries (@img/sharp-linuxmusl-x64),
# so no libvips/apt layer and no compile step is needed at build time.

FROM node:22-alpine

ENV NODE_ENV=production \
    npm_config_update_notifier=false \
    npm_config_fund=false \
    npm_config_audit=false \
    SHARP_IGNORE_GLOBAL_LIBVIPS=1

WORKDIR /app

# Manifest first: dependency reinstalls only when they change.
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node src ./src
COPY --chown=node:node datasets ./datasets

# Datasets and photography are bind-mounted read-only by docker-compose.yml, so a
# new city never means a rebuild. /assets is the conventional mount point for
# --images-dir.
RUN mkdir -p /assets && chown node:node /assets
USER node

LABEL org.opencontainers.image.title="RelationOS venue loader" \
  org.opencontainers.image.description="Enum-validated multi-city venue + WebP ingestion for Supabase and any S3-compatible bucket" \
  org.opencontainers.image.licenses="MIT"

ENTRYPOINT ["node", "/app/src/cli.mjs"]
CMD ["--help"]
