/**
 * @pwngh/wormdrive
 *
 * Copyright (c) Preston Neal
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @license MIT
 */

// wormdrive signaling server
// Relays WebRTC offers/answers/ICE between a share's host and its receivers,
// and (in production) serves the built frontend from ../dist.
// It never sees tokens or file bytes — those travel only over the data channel.

import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { WebSocketServer } from "ws";
import { settingsForJoin } from "./ice.mjs";
import { admit, budget, canCreate, intCap, reapSources } from "./admission.mjs";

const PORT = Number(process.env.PORT ?? 8787);
const WS_PATH = "/ws";
const DIST = fileURLToPath(new URL("../dist", import.meta.url));

// Locked-down CSP for the served app. The receiver renders untrusted
// sender-supplied content via highlight.js/mammoth/xlsx/pdfjs, so keep the
// surface tight: no plugins, no framing, blobs only for previews + workers.
// (style 'unsafe-inline' is required — viewers set inline style attributes.)
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

// ── rooms ────────────────────────────────────────────────────────────────────
/** @type {Map<string, { host: import("ws").WebSocket, peers: Map<string, import("ws").WebSocket>, join: () => boolean }>} */
const rooms = new Map();
let pendingBytes = 0;

// Guard every send on OPEN: a socket can close between when we look it up in a
// room and when we write to it, and ws throws on a send to a closing/closed
// socket — which here would surface as an uncaught exception.
function send(ws, msg) {
  if (ws.readyState !== ws.OPEN) return;
  let frame;
  try {
    frame = JSON.stringify(msg);
  } catch {
    // Opaque client data may exceed JSON's nesting limit. Drop that frame.
    return;
  }
  writeFrame(ws, frame, "send");
}

function writeFrame(ws, frame, method) {
  if (ws.readyState !== ws.OPEN) return;
  const bytes = Buffer.byteLength(frame) + 10; // include frame header
  if (ws.bufferedAmount + bytes > 512 * 1024 || pendingBytes + bytes > 16 * 1024 * 1024) {
    ws.terminate();
    return;
  }
  pendingBytes += bytes;
  ws[method](frame, () => { pendingBytes -= bytes; });
}

// Tear down a room and notify its peers. "gone" tells receivers the host is
// done so they stop waiting on a data channel that will never open; we drop the
// map entry last so a late message during teardown can't re-find the room.
function closeRoom(shareId) {
  const room = rooms.get(shareId);
  if (!room) return;
  room.host.role = undefined;
  room.host.source.hosts -= 1;
  for (const peer of room.peers.values()) {
    peer.role = undefined;
    send(peer, { t: "gone" });
  }
  rooms.delete(shareId);
}

// Caps default to production values; the env overrides exist only so the smoke
// suite can exercise them cheaply (a tiny cap, a short grace) instead of opening
// 5000 sockets or waiting 30s for the reaper. A malformed override falls back to
// the default rather than silently disabling the cap (NaN) or zeroing it ("").
const MAX_PEERS_PER_ROOM = intCap(process.env.WORMDRIVE_MAX_PEERS, 32);
const MAX_ROOMS = intCap(process.env.WORMDRIVE_MAX_ROOMS, 5000);

// Dispatch one validated client frame. The protocol is deliberately tiny —
// create/join/signal/close — and the server only brokers identities and relays
// opaque SDP/ICE blobs; it never inspects or stores their contents. Unknown
// frame types are dropped silently rather than answered, so a probing client
// learns nothing about the protocol from error replies.
function handleMessage(ws, msg) {
  switch (msg.t) {
    case "create": {
      // Bound the id length before it ever becomes a map key, so a peer can't
      // grow the rooms map's key footprint with an arbitrarily long string.
      if (typeof msg.shareId !== "string" || !msg.shareId || msg.shareId.length > 64) return;
      const existing = rooms.get(msg.shareId);
      if (existing?.host !== ws && !canCreate(ws)) {
        send(ws, { t: "error", reason: "rate-limited" });
        return;
      }
      // Check for a clash BEFORE shedding our own role: a rejected create must
      // not tear down the caller's existing valid room. (Same socket replaying
      // after reconnect is fine; a different live host is the clash.)
      if (
        existing &&
        existing.host !== ws &&
        existing.host.readyState === existing.host.OPEN
      ) {
        send(ws, { t: "error", reason: "room-exists" });
        return;
      }
      // One room per socket: a host re-creating under a new id (or a socket
      // that joined as a peer) must shed its old role first, or abandoned
      // rooms accumulate in the map forever.
      if (
        ws.role &&
        !(ws.role.kind === "host" && ws.role.shareId === msg.shareId)
      ) {
        handleClose(ws);
        ws.role = undefined;
      }
      if (existing && existing.host !== ws) closeRoom(msg.shareId); // stale host: reclaim the id
      // Cap total rooms (after shedding, so a host hopping rooms isn't falsely
      // rejected). Replays/reclaims reuse the id and don't grow the map.
      if (!rooms.has(msg.shareId) && rooms.size >= MAX_ROOMS) {
        send(ws, { t: "error", reason: "server-full" });
        return;
      }
      if (existing?.host !== ws) ws.source.hosts += 1;
      rooms.set(
        msg.shareId,
        existing?.host === ws ? existing : { host: ws, peers: new Map(), join: budget(64, 60_000) }
      );
      ws.role = { kind: "host", shareId: msg.shareId };
      send(ws, { t: "created" });
      return;
    }
    case "join": {
      if (ws.role) return; // already a host or a peer on this socket
      if (!ws.source.join()) return send(ws, { t: "error", reason: "rate-limited" });
      const room = rooms.get(msg.shareId);
      if (!room || room.host.readyState !== room.host.OPEN) {
        send(ws, { t: "error", reason: "no-such-share" });
        return;
      }
      if (room.peers.size >= MAX_PEERS_PER_ROOM) {
        send(ws, { t: "error", reason: "room-full" });
        return;
      }
      if (!room.join()) return send(ws, { t: "error", reason: "rate-limited" });
      const peerId = randomBytes(12).toString("base64url");
      room.peers.set(peerId, ws);
      ws.role = { kind: "peer", shareId: msg.shareId, peerId };
      const ice = settingsForJoin(ws.source);
      send(ws, { t: "joined", peerId, ice: ice.peer });
      send(room.host, { t: "peer", peerId, ice: ice.host });
      return;
    }
    case "signal": {
      const role = ws.role;
      if (!role) return;
      const room = rooms.get(role.shareId);
      if (!room) return;
      if (role.kind === "host") {
        // A host addresses one named peer; a missing target is silently dropped
        // (the peer may have left mid-handshake) rather than erroring back.
        const target = room.peers.get(msg.to);
        if (target) send(target, { t: "signal", from: "host", data: msg.data });
      } else {
        // Peers may only address the host. The relay stamps the sender's peerId
        // server-side rather than trusting msg.from, so one peer can't
        // impersonate another in the host's signaling exchange.
        send(room.host, { t: "signal", from: role.peerId, data: msg.data });
      }
      return;
    }
    case "close": {
      if (ws.role?.kind === "host") closeRoom(ws.role.shareId);
      return;
    }
    default:
      return;
  }
}

// Clean up whatever role a disconnecting socket held. A host leaving tears down
// the whole room (its share is over); a peer leaving only removes itself and
// tells the host so the host can prune that peer's connection. Also invoked
// from "create" to shed a stale role before adopting a new one.
function handleClose(ws) {
  const role = ws.role;
  if (!role) return;
  if (role.kind === "host") {
    if (rooms.get(role.shareId)?.host === ws) closeRoom(role.shareId);
  } else {
    const room = rooms.get(role.shareId);
    if (room?.peers.get(role.peerId) === ws) {
      room.peers.delete(role.peerId);
      send(room.host, { t: "peer-gone", peerId: role.peerId });
    }
  }
}

// ── static serving (production) ─────────────────────────────────────────────
// Serve ../dist for non-WS requests. Read-only (GET/HEAD), confined to DIST via
// a normalized-path prefix check. Only app routes fall back to index.html.
async function serveStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" }).end();
    return;
  }
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }

  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  } catch {
    // Malformed %-encoding must 400, not throw — an exception here is an
    // unhandled rejection, which kills the process.
    res.writeHead(400).end();
    return;
  }
  const filePath = normalize(
    join(DIST, urlPath === "/" ? "index.html" : urlPath)
  );
  if (filePath !== DIST && !filePath.startsWith(DIST + sep)) {
    res.writeHead(403).end();
    return;
  }

  // One prior release may still have live tabs importing a viewer for the first time.
  // Only Vite's single-level fingerprinted files can fall back to dist.old.
  const hashed = /^\/assets\/[\w.-]+-[\w-]{8}\.(?:m?js|css|wasm|woff2)(?:\.map)?$/.test(urlPath);
  let file;
  try {
    try {
      file = await open(filePath);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      if (hashed) file = await open(join(DIST + ".old", urlPath));
      else if (!extname(urlPath) && !/^\/(assets|fonts)\//.test(urlPath)) {
        file = await open(join(DIST, "index.html"));
      } else throw err;
    }
    const info = await file.stat();
    if (!info.isFile()) return res.writeHead(404).end();
    res.writeHead(200, {
      "content-type": MIME[extname(filePath)] ?? (extname(urlPath) ? "application/octet-stream" : MIME[".html"]),
      "content-length": info.size,
      "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": CSP,
    });
    if (req.method === "HEAD") res.end();
    else await pipeline(file.createReadStream(), res);
  } catch {
    if (!res.headersSent) res.writeHead(404, { "cache-control": "no-store" }).end("not found");
    else res.destroy();
  } finally {
    await file?.close().catch(() => {});
  }
}

// ── wire-up ──────────────────────────────────────────────────────────────────
let draining = false;
const server = createServer(serveStatic);
const wss = new WebSocketServer({
  server,
  path: WS_PATH,
  autoPong: false, // account for control frames before replying
  verifyClient({ req }, done) {
    const status = draining ? 503 : admit(req, wss.clients.size);
    done(status === 0, status);
  },
  // Signaling frames carry only SDP/ICE blobs; 256 KiB is generous headroom.
  // ws drops the socket on any larger frame, capping per-message memory.
  maxPayload: 256 * 1024,
});
wss.on("error", (err) => console.error("[wormdrive] wss error:", err.message));
server.on("error", (err) => {
  console.error("[wormdrive] server error:", err.message);
  process.exit(1);
});

wss.on("connection", (ws, req) => {
  ws.source = req.source;
  ws.source.open += 1;
  const frames = budget(512, 10_000);
  ws.isAlive = true;
  ws.connectedAt = Date.now();
  function accept(raw) {
    if (draining || ws.readyState !== ws.OPEN) return false;
    if (frames() && ws.source.frames() && ws.source.bytes(raw.length)) return true;
    ws.terminate();
    return false;
  }
  ws.on("ping", (raw) => {
    if (accept(raw)) writeFrame(ws, raw, "pong");
  });
  ws.on("pong", (raw) => {
    if (accept(raw)) ws.isAlive = true;
  });
  ws.on("message", (raw) => {
    if (!accept(raw)) return;
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg && typeof msg === "object") handleMessage(ws, msg);
  });
  ws.on("close", () => {
    ws.source.open -= 1;
    ws.source.last = Date.now();
    if (!draining) handleClose(ws);
  });
  ws.on("error", () => {
    /* close handler does the cleanup */
  });
});

const ROLE_GRACE_MS = intCap(process.env.WORMDRIVE_ROLE_GRACE_MS, 30_000);
const HEARTBEAT_MS = intCap(process.env.WORMDRIVE_HEARTBEAT_MS, 30_000);
const heartbeat = setInterval(() => {
  const now = Date.now();
  reapSources(now);
  for (const ws of wss.clients) {
    // Reap sockets that connected but never created/joined a room.
    if (!ws.role && now - ws.connectedAt > ROLE_GRACE_MS) {
      ws.terminate();
      continue;
    }
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    writeFrame(ws, "", "ping");
  }
}, HEARTBEAT_MS);
wss.on("close", () => clearInterval(heartbeat));

// A relay restart is not a user-initiated share destruction. Established data
// channels stay up and hosts can replay create when the service returns.
function shutdown() {
  if (draining) return;
  draining = true;
  clearInterval(heartbeat);
  server.close();
  wss.close();
  for (const ws of wss.clients) ws.close(1012, "service restart");
  setTimeout(() => {
    for (const ws of wss.clients) ws.terminate();
    server.closeAllConnections();
  }, 1500).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(PORT, process.env.WORMDRIVE_BIND, () => {
  console.log(
    `[wormdrive] signaling + static on http://localhost:${PORT}  (ws at ${WS_PATH})`
  );
});
