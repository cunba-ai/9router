# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:22.23.4-alpine
ARG ALPINE_MIRROR=dl-cdn.alpinelinux.org
ARG NPM_REGISTRY=https://registry.npmjs.org/
ARG APP_VERSION=unknown
# EasyTier release bundled in the runtime image (dashboard → EasyTier Networking).
# The checksums pin 2.6.4; override them together with EASYTIER_VERSION.
ARG EASYTIER_VERSION=2.6.4
ARG EASYTIER_DOWNLOAD_BASE=https://github.com/EasyTier/EasyTier/releases/download
ARG EASYTIER_CORE_SHA256=35b854e0c5853c02733870488c977200f6aa06d09c08d5dc7f9f9e150e7be8d5
ARG EASYTIER_CLI_SHA256=8da66644ec50dcf618fccf76780991f52dfbe2939797abc0efe0ef4d4c4d3383

FROM ${NODE_IMAGE} AS base
ARG ALPINE_MIRROR
WORKDIR /app

# Use the official Alpine mirror by default. A repository variable/build arg can
# override it for environments that require a regional mirror.
RUN if [ "$ALPINE_MIRROR" != "dl-cdn.alpinelinux.org" ]; then \
      sed -i "s|dl-cdn.alpinelinux.org|${ALPINE_MIRROR}|g" /etc/apk/repositories; \
    fi

FROM base AS builder
ARG NPM_REGISTRY

RUN apk add --no-cache python3 make g++ linux-headers

COPY package.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm install \
      --registry="${NPM_REGISTRY}" \
      --fetch-retries=5 \
      --fetch-retry-factor=2 \
      --fetch-retry-mintimeout=10000 \
      --fetch-retry-maxtimeout=120000 \
      --fetch-timeout=300000

COPY . ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# https://github.com/decolua/9router/issues/5245
# wreq-js and playwright-core are lazy runtime dependencies (loaded by
# lazyRuntime.js via createRequire). Next standalone tracing does not include
# them, so OpenCode Free fails with HTTP 502 ("resolve is undefined").
# Install them (with their native bindings/transitive deps) in an isolated dir
# so the runner stage can copy them into /app/node_modules.
RUN --mount=type=cache,target=/root/.npm \
    mkdir -p /opt/lazy-runtime && cd /opt/lazy-runtime && \
    npm init -y >/dev/null && \
    npm install --no-save \
      --registry="${NPM_REGISTRY}" \
      --fetch-retries=5 \
      --fetch-retry-factor=2 \
      --fetch-retry-mintimeout=10000 \
      --fetch-retry-maxtimeout=120000 \
      --fetch-timeout=300000 \
      wreq-js playwright-core

FROM ${NODE_IMAGE} AS runner
ARG ALPINE_MIRROR
ARG APP_VERSION
WORKDIR /app

RUN if [ "$ALPINE_MIRROR" != "dl-cdn.alpinelinux.org" ]; then \
      sed -i "s|dl-cdn.alpinelinux.org|${ALPINE_MIRROR}|g" /etc/apk/repositories; \
    fi

LABEL org.opencontainers.image.title="9router" \
      org.opencontainers.image.version="${APP_VERSION}"

ENV NODE_ENV=production
ENV PORT=20128
ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATA_DIR=/app/data

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/custom-server.js ./custom-server.js
COPY --from=builder /app/open-sse ./open-sse
# Next file tracing can omit sibling files; MITM runs server.js as a separate process.
COPY --from=builder /app/src/mitm ./src/mitm
# Standalone node_modules may omit deps only required by the MITM child process.
COPY --from=builder /app/node_modules/node-forge ./node_modules/node-forge
# Ensure `next` is available at runtime in case tracing did not include it.
COPY --from=builder /app/node_modules/next ./node_modules/next
# sql.js loads dist/sql-wasm.wasm by path at runtime; tracing only follows JS imports,
# so the last-resort DB driver would abort with ENOENT on the missing binary.
COPY --from=builder /app/node_modules/sql.js ./node_modules/sql.js
# node-machine-id is createRequire-loaded at runtime; tracing omits it.
COPY --from=builder /app/node_modules/node-machine-id ./node_modules/node-machine-id
# wreq-js + playwright-core (and deps) are lazy-loaded at runtime and omitted by
# tracing. See https://github.com/decolua/9router/issues/5245
COPY --from=builder /opt/lazy-runtime/node_modules/. ./node_modules/

RUN mkdir -p /app/data && chown -R node:node /app && \
  mkdir -p /app/data-home && chown node:node /app/data-home && \
  ln -sf /app/data-home /root/.9router 2>/dev/null || true

# Avoid a full distribution upgrade in the runtime image. It makes builds less
# reproducible and is unrelated to installing the runtime entrypoint helper.
RUN apk add --no-cache su-exec ffmpeg && \
  printf '#!/bin/sh\nchown -R node:node /app/data /app/data-home 2>/dev/null\nexec su-exec node "$@"\n' > /entrypoint.sh && \
  chmod +x /entrypoint.sh

# File capabilities let the unprivileged `node` user create the TUN device EasyTier needs.
# The container must run with `cap_add: [NET_ADMIN]` and `/dev/net/tun` (see
# docker-compose.yml); NET_RAW is already part of Docker's default capability set.
ARG EASYTIER_VERSION
ARG EASYTIER_DOWNLOAD_BASE
ARG EASYTIER_CORE_SHA256
ARG EASYTIER_CLI_SHA256
RUN apk add --no-cache libcap unzip && \
    for attempt in 1 2 3 4 5; do \
      wget -q -T 30 -O /tmp/easytier.zip \
        "${EASYTIER_DOWNLOAD_BASE}/v${EASYTIER_VERSION}/easytier-linux-x86_64-v${EASYTIER_VERSION}.zip" && break; \
      rm -f /tmp/easytier.zip; echo "easytier download attempt ${attempt} failed"; sleep $((attempt * 3)); \
    done && \
    test -s /tmp/easytier.zip && \
    unzip -q /tmp/easytier.zip -d /tmp/easytier && \
    install -m 0755 /tmp/easytier/easytier-linux-x86_64/easytier-core \
      /tmp/easytier/easytier-linux-x86_64/easytier-cli /usr/local/bin/ && \
    rm -rf /tmp/easytier /tmp/easytier.zip && \
    cd /usr/local/bin && \
    echo "${EASYTIER_CORE_SHA256}  easytier-core" | sha256sum -c - && \
    echo "${EASYTIER_CLI_SHA256}  easytier-cli" | sha256sum -c - && \
    setcap cap_net_admin,cap_net_raw+ep easytier-core

EXPOSE 20128

ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "custom-server.js"]
