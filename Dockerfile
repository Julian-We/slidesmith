# syntax=docker/dockerfile:1
# slidesmith image. Built locally by the launcher (bin/slidesmith) or with `npm run docker:build`.

# ---- build: compile all workspaces and collect the vendored front-end runtime ----
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/deck-core/package.json packages/deck-core/
COPY packages/svg-anim/package.json packages/svg-anim/
COPY packages/server/package.json packages/server/
COPY packages/editor/package.json packages/editor/
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime: server bundle + editor + vendored reveal.js; production deps only ----
FROM node:24-bookworm-slim AS runtime
ARG SLIDESMITH_VERSION=0.1.0
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    HOME=/tmp/home \
    SLIDESMITH_DECK_DIR=/deck \
    SLIDESMITH_TEMPLATES_DIR=/config/templates \
    SLIDESMITH_VERSION=${SLIDESMITH_VERSION}
# poppler-utils: PDF import (pdfinfo, pdftocairo → SVG).
RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/deck-core/package.json packages/deck-core/
COPY packages/svg-anim/package.json packages/svg-anim/
COPY packages/server/package.json packages/server/
COPY packages/editor/package.json packages/editor/
# npm installs both the glibc and musl builds of the Claude Code binary (~380 MB each); this image is
# Debian (glibc), so the musl one is removed.
RUN npm ci --omit=dev --workspace @slidesmith/server --include-workspace-root=false \
    && rm -rf node_modules/@anthropic-ai/claude-agent-sdk-*-musl \
    && npm cache clean --force \
    && rm -rf /root/.npm
COPY --from=build /app/packages/server/dist packages/server/dist
COPY --from=build /app/packages/server/static packages/server/static
COPY --from=build /app/packages/editor/dist packages/editor/dist
COPY --from=build /app/build/vendor build/vendor
COPY templates templates
RUN mkdir -p /deck && chown node:node /deck

# Default user; on Linux the launcher overrides it with the host user's UID:GID.
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "packages/server/dist/main.js"]

# Checksum of the build inputs (scripts/source-hash.sh); the launcher rebuilds when it differs.
# Last, so a new value doesn't invalidate the cached layers above.
ARG SLIDESMITH_SOURCE_HASH=""
LABEL org.slidesmith.source-hash=${SLIDESMITH_SOURCE_HASH}
