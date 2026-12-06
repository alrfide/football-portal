# Football Portal — single-container image (API + Web + reverse proxy).
# Build context = repo root (the football-portal folder), e.g. on Render:
#   Dockerfile Path: deploy-free/Dockerfile   |   Docker Build Context: . (repo root)
#
# One public port ($PORT, default 8080) served by deploy-free/proxy.js:
#   /api/* + /socket.io/* -> NestJS API (internal 4000), everything else -> Next.js (internal 3000).

# ---------- Stage 1: install + build ----------
FROM node:22-bookworm-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
# Real .env files are excluded by .dockerignore; build-time public vars are set explicitly below.
RUN pnpm install --frozen-lockfile

# Shared types first (api + web import the built dist), then Prisma client, then both apps.
RUN pnpm --filter @football-portal/shared-types build
RUN cd apps/api && npx prisma generate
RUN pnpm --filter @football-portal/api build
# Single-origin client config: browser calls /api on the same origin and the
# Socket.io client connects to the same origin (empty WS URL = same origin).
RUN cd apps/web && NEXT_PUBLIC_API_URL=/api NEXT_PUBLIC_WS_URL= API_URL=http://127.0.0.1:4000/api npx next build

# ---------- Stage 2: runtime ----------
FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app ./
COPY deploy-free ./deploy-free
RUN chmod +x deploy-free/start.sh
EXPOSE 8080
# PORT is provided by Render at runtime; start.sh defaults it to 8080.
CMD ["bash", "deploy-free/start.sh"]
