# syntax=docker/dockerfile:1.7
# MASSAM Araştırma — canlı imaj (Next.js standalone + Prisma)
# Build: deploy/build-push.ps1 (ya da: docker build --platform linux/amd64 -t KULLANICI/massam:SURUM .)

ARG NODE_VERSION=22
ARG PRISMA_VERSION=6.19.3

# ── Ortak taban: Prisma engine'leri OpenSSL ister ─────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# ── Bağımlılıklar (dev dahil; build için gerekli) ─────────────────────────
FROM base AS deps
COPY package.json package-lock.json ./
# postinstall "prisma generate" çalıştırdığı için şema da gerekli
COPY prisma/schema.prisma ./prisma/schema.prisma
RUN npm ci --no-audit --no-fund

# ── Derleme ───────────────────────────────────────────────────────────────
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Derleme sırasında veritabanı ya da gizli anahtar gerekmez (tüm veri sayfaları force-dynamic)
RUN NODE_OPTIONS=--max-old-space-size=3072 npm run build

# ── Migration için ayrı, küçük Prisma CLI kurulumu ────────────────────────
FROM base AS prisma-cli
ARG PRISMA_VERSION
WORKDIR /opt/prisma-cli
RUN npm init -y >/dev/null \
 && npm install --no-audit --no-fund --omit=dev "prisma@${PRISMA_VERSION}" \
 && npm cache clean --force

# ── Çalışma imajı ─────────────────────────────────────────────────────────
FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0

COPY --from=prisma-cli /opt/prisma-cli /opt/prisma-cli
RUN printf '#!/bin/sh\nexec node /opt/prisma-cli/node_modules/prisma/build/index.js "$@"\n' > /usr/local/bin/prisma \
 && chmod 755 /usr/local/bin/prisma

COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
# PDF raporları yazı tiplerini ve logoyu process.cwd()/assets altından okur
COPY --from=builder --chown=node:node /app/assets ./assets
# Prisma'nın derlenmiş istemcisi ve query engine'i (standalone izleyicisi kaçırırsa diye)
COPY --from=builder --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=node:node /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder --chown=node:node /app/prisma/migrations ./prisma/migrations

COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]
