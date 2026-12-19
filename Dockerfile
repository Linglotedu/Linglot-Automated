# The Linglot assistant on a Linux server. Build: docker build -t linglot:<version> .
# Everything the bot keeps (database, config, secrets and their key, Zalo session, logs, backups) is in one volume, /data.

# 1. Build the same bundle a Windows release ships (bot.mjs, assets, native modules), without the zip.
FROM node:24.24.0-bookworm AS build
WORKDIR /src
COPY package.json package-lock.json .npmrc ./
COPY packages ./packages
COPY apps ./apps
COPY packs ./packs
COPY scripts ./scripts
COPY installer ./installer
COPY test ./test
COPY tsconfig.json tsconfig.base.json ./
RUN npm ci --no-audit --no-fund
ARG BUILD=0
ARG COMMIT=unknown
RUN node scripts/build-release.mjs --out /out --build "$BUILD" --commit "$COMMIT" --no-zip

# 2. Run it: a slim Node, a non-root user, one volume.
FROM node:24.24.0-bookworm-slim
ENV NODE_ENV=production \
    LINGLOT_ROOT=/app \
    LINGLOT_DATA=/data \
    LINGLOT_HOST=linux-docker \
    LINGLOT_ADMIN_HOST=0.0.0.0 \
    LINGLOT_ADMIN_PORT=47800
WORKDIR /app
COPY --from=build --chown=root:root /out/stage/ /app/
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 47800
# /healthz needs no sign-in and says only whether the bot runs.
HEALTHCHECK --interval=60s --timeout=10s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.LINGLOT_ADMIN_PORT||47800)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["node", "/app/bot.mjs"]
CMD ["start"]
