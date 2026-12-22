FROM mwader/static-ffmpeg:9.1-1@sha256:52d9dd0ea1d6521e6205634f27bb187860b1c5a4bb8f7f1279aded27184ae138 AS ffmpeg

FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS base
WORKDIR /app/server
RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-mutagen && \
    rm -rf /var/lib/apt/lists/*
COPY --from=ffmpeg /ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg /ffprobe /usr/local/bin/ffprobe

FROM base AS dev
COPY server/package.json server/bun.lock* ./
RUN bun install --frozen-lockfile && mkdir -p /data/covers /audiobooks && chown -R bun:bun /app /data
USER bun
EXPOSE 3000
CMD ["sh", "-c", "bun install --no-save >/dev/null 2>&1 || bun install; exec bun --watch src/index.ts"]

FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS web-dev
WORKDIR /app/web
COPY web/package.json web/bun.lock* ./
RUN bun install --frozen-lockfile && chown -R bun:bun /app
USER bun
EXPOSE 5173
CMD ["sh", "-c", "bun install --no-save >/dev/null 2>&1 || bun install; exec bun run dev"]

FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS web-build
WORKDIR /app/web
COPY web/package.json web/bun.lock* ./
RUN bun install --frozen-lockfile
COPY web/ ./
RUN bun run build

FROM base AS prod-deps
COPY server/package.json server/bun.lock* ./
RUN bun install --production --frozen-lockfile

FROM base AS prod
LABEL org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0"
ENV NODE_ENV=production
ENV WEB_DIST_DIR=/app/web/dist
ENV HOME=/tmp
ENV PYTHONDONTWRITEBYTECODE=1
COPY --from=prod-deps /app/server/node_modules ./node_modules
COPY server/package.json ./
COPY server/src ./src
COPY server/drizzle ./drizzle
COPY server/scripts ./scripts
COPY --from=web-build /app/web/dist /app/web/dist
RUN mkdir -p /data/covers /audiobooks /android-apk && chown -R bun:bun /data /audiobooks
COPY .dockerignore android-apk* /tmp/apk-stage/
RUN cp /tmp/apk-stage/*.apk /tmp/apk-stage/output-metadata.json /android-apk/ 2>/dev/null || true && rm -rf /tmp/apk-stage
USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["bun", "src/index.ts"]
