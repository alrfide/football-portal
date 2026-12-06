"use strict";
/*
 * Football Portal — single-origin reverse proxy (dependency-free, Node >= 18).
 *
 * Topology (one public port, three internal processes):
 *   browser ──> proxy :$PORT (default 8080)
 *                 ├─ /socket.io/*            ──> NestJS API  :4000 (WebSocket upgrade supported)
 *                 ├─ /api/*                  ──> NestJS API  :4000
 *                 │    EXCEPT the Next.js route handlers below, which must stay
 *                 │    on the web app because they set the httpOnly auth cookie:
 *                 ├─ /api/auth/login|register|logout, /api/favorite-team ──> Next.js web :3000
 *                 └─ everything else         ──> Next.js web :3000
 *
 * Env: PORT (public), API_PORT (default 4000), WEB_PORT (default 3000),
 *      API_HOST / WEB_HOST (default 127.0.0.1).
 */
const http = require("http");
const net = require("net");

const PORT = parseInt(process.env.PORT || "8080", 10);
const API = { host: process.env.API_HOST || "127.0.0.1", port: parseInt(process.env.API_PORT || "4000", 10) };
const WEB = { host: process.env.WEB_HOST || "127.0.0.1", port: parseInt(process.env.WEB_PORT || "3000", 10) };

// Paths owned by the Next.js app itself (route handlers under apps/web/src/app/api/).
const WEB_API_PREFIXES = ["/api/auth/login", "/api/auth/register", "/api/auth/logout", "/api/favorite-team"];

function targetFor(url) {
  if (url.startsWith("/socket.io/") || url === "/socket.io") return API;
  if (WEB_API_PREFIXES.some((p) => url === p || url.startsWith(p + "?") || url.startsWith(p + "/"))) return WEB;
  if (url.startsWith("/api/") || url === "/api") return API;
  return WEB;
}

const agent = new http.Agent({ keepAlive: true, maxSockets: 128 });

const server = http.createServer((req, res) => {
  const target = targetFor(req.url || "/");
  const headers = { ...req.headers };
  const clientIp = req.socket.remoteAddress || "";
  headers["x-forwarded-for"] = headers["x-forwarded-for"] ? `${headers["x-forwarded-for"]}, ${clientIp}` : clientIp;
  headers["x-forwarded-proto"] = headers["x-forwarded-proto"] || "http";
  if (req.headers.host) headers["x-forwarded-host"] = req.headers.host;
  // Keep the original Host header so Next.js / Nest see the public origin.

  const upstream = http.request(
    { host: target.host, port: target.port, method: req.method, path: req.url, headers, agent },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      upRes.pipe(res);
    }
  );
  upstream.on("error", (err) => {
    console.error(`[proxy] upstream ${target.port} error: ${err.message}`);
    if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "bad_gateway" }));
  });
  req.pipe(upstream);
});

// WebSocket / Socket.io upgrade: raw TCP tunnel after replaying the handshake.
server.on("upgrade", (req, socket, head) => {
  const target = targetFor(req.url || "/");
  const upstream = net.connect(target.port, target.host, () => {
    const headers = { ...req.headers };
    const clientIp = req.socket.remoteAddress || "";
    headers["x-forwarded-for"] = headers["x-forwarded-for"] ? `${headers["x-forwarded-for"]}, ${clientIp}` : clientIp;
    headers["x-forwarded-proto"] = headers["x-forwarded-proto"] || "http";
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (const [k, v] of Object.entries(headers)) {
      if (Array.isArray(v)) v.forEach((vv) => (raw += `${k}: ${vv}\r\n`));
      else if (v !== undefined) raw += `${k}: ${v}\r\n`;
    }
    raw += "\r\n";
    upstream.write(raw);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", (err) => {
    console.error(`[proxy] upgrade tunnel ${target.port} error: ${err.message}`);
    socket.destroy();
  });
  socket.on("error", () => upstream.destroy());
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[proxy] listening on :${PORT}  api=:${API.port} web=:${WEB.port}`);
});
