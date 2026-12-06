#!/bin/bash
# Football Portal — combined single-container start script.
# Starts: NestJS API (internal :4000) + Next.js web (internal :3000) + proxy (public :$PORT).
set -e
cd "$(dirname "$0")/.."   # repo root inside the container (/app)

PUBLIC_PORT="${PORT:-8080}"
# Public origin for Socket.io / CORS (Render provides RENDER_EXTERNAL_URL).
export CORS_ORIGIN="${CORS_ORIGIN:-${RENDER_EXTERNAL_URL:-http://localhost:${PUBLIC_PORT}}}"

echo "[start] running Prisma migrations…"
# DATABASE_URL comes from the environment (Render env vars). Engines are
# bundled with the generated client, so no download is needed at runtime.
(cd apps/api && npx prisma migrate deploy)

echo "[start] starting API on internal :4000…"
(cd apps/api && PORT=4000 node dist/main.js) &
API_PID=$!

echo "[start] starting web on internal :3000…"
# API_URL is server-side only (SSR + auth route handlers call the API directly).
(cd apps/web && API_URL="http://127.0.0.1:4000/api" npx next start -p 3000) &
WEB_PID=$!

# Wait until both internal services answer before opening the public port.
for i in $(seq 1 60); do
  ok=1
  (exec 3<>/dev/tcp/127.0.0.1/4000) 2>/dev/null || ok=0
  (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null || ok=0
  [ "$ok" = "1" ] && break
  sleep 1
done

echo "[start] starting proxy on :${PUBLIC_PORT}…"
PORT="$PUBLIC_PORT" API_PORT=4000 WEB_PORT=3000 node deploy-free/proxy.js &
PROXY_PID=$!

trap 'kill $API_PID $WEB_PID $PROXY_PID 2>/dev/null; wait' INT TERM
wait $PROXY_PID
