ARG NODE_IMAGE=node:22-bookworm-slim@sha256:d649c27dae7ba0137b3cef5dd75baa422c08dc3d9e3fc0c23dfb172dc3cc6436

FROM ${NODE_IMAGE} AS build

WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN corepack install && pnpm install --frozen-lockfile

COPY server server
COPY web web
COPY scripts/generate-third-party-licenses.mjs scripts/generate-third-party-licenses.mjs
RUN pnpm build \
    && node scripts/generate-third-party-licenses.mjs /app/THIRD_PARTY_LICENSES.txt

FROM ${NODE_IMAGE} AS runtime

ARG YTDLP_VERSION=2026.7.4
ARG BUILD_VERSION=dev
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown
ARG SOURCE_URL=unknown
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg chromium ca-certificates tini \
    && pip3 install --break-system-packages --no-cache-dir "yt-dlp[default,curl-cffi]==${YTDLP_VERSION}" \
    && groupadd --gid 10001 vdm \
    && useradd --uid 10001 --gid vdm --create-home --shell /usr/sbin/nologin vdm \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN corepack install \
    && pnpm install --prod --frozen-lockfile --filter @vdm/server... \
    && pnpm store prune

COPY --from=build --chown=vdm:vdm /app/server/dist server/dist
COPY --from=build --chown=vdm:vdm /app/web/dist web/dist
COPY --chown=vdm:vdm LICENSE ./LICENSE
COPY --chown=vdm:vdm THIRD_PARTY_NOTICES.md ./THIRD_PARTY_NOTICES.md
COPY --from=build --chown=vdm:vdm /app/THIRD_PARTY_LICENSES.txt ./THIRD_PARTY_LICENSES.txt

RUN mkdir -p /data/downloads \
    && chown -R vdm:vdm /data /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000
ENV DATABASE_PATH=/data/vdm.db
ENV DOWNLOAD_DIR=/data/downloads
ENV DOWNLOADER_MODE=ytdlp

LABEL org.opencontainers.image.title="Video Download Manager" \
      org.opencontainers.image.description="Self-hosted multi-platform video download manager" \
      org.opencontainers.image.version="${BUILD_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="${SOURCE_URL}"

USER vdm
EXPOSE 4000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/dist/index.js"]
