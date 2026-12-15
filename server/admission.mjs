// Only a loopback Caddy explicitly configured as our proxy may supply client IPs.
import { isIP } from "node:net";

export function intCap(value, fallback) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

const MAX_SOCKETS = intCap(process.env.WORMDRIVE_MAX_SOCKETS, 1024);
const MAX_TRACKED = 4096;
const sources = new Map();
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const publicOrigin = process.env.WORMDRIVE_ORIGIN;
if (publicOrigin && (!/^https?:\/\//.test(publicOrigin) || new URL(publicOrigin).origin !== publicOrigin)) {
  throw new Error("WORMDRIVE_ORIGIN must be a canonical HTTP(S) origin without a trailing slash");
}

// Fixed-size buckets. No per-message timers or retained frame contents.
export function budget(capacity, interval) {
  let remaining = capacity;
  let since = Date.now();
  return (cost = 1) => {
    const now = Date.now();
    remaining = Math.min(capacity, remaining + Math.max(0, now - since) * capacity / interval);
    since = now;
    if (cost > remaining) return false;
    remaining -= cost;
    return true;
  };
}

export function admit(request, count) {
  const { headers, socket } = request;
  const local = loopback.has(socket.remoteAddress);
  const proxy = local && process.env.WORMDRIVE_TRUST_PROXY === "1";
  // Existing loopback TLS terminators forward the HTTPS scheme and original Host.
  const secure = socket.encrypted || (local && headers["x-forwarded-proto"] === "https");
  const origin = publicOrigin || `${secure ? "https" : "http"}://${headers.host}`;
  if (!headers.host || headers.origin !== origin) return 403;
  if (count >= MAX_SOCKETS) return 503;
  const address = proxy ? headers["x-forwarded-for"]?.split(",").at(-1).trim() : socket.remoteAddress;
  if (!isIP(address)) return 400;
  // Older units have no trusted client-IP setting. Give the entire local
  // TLS proxy a larger, still bounded pool without trusting client headers.
  const legacy = local && !proxy && headers["x-forwarded-proto"] === "https";
  const key = legacy ? "loopback-proxy" : address;
  let source = sources.get(key);
  if (!source) {
    if (sources.size >= MAX_TRACKED) return 503;
    const scale = legacy ? 8 : 1;
    source = {
      open: 0, hosts: 0, last: 0,
      maxOpen: intCap(process.env.WORMDRIVE_MAX_PER_IP, 64 * scale),
      maxHosts: intCap(process.env.WORMDRIVE_MAX_HOSTS_PER_IP, 12 * scale),
      start: budget(intCap(process.env.WORMDRIVE_STARTS_PER_MINUTE, 120 * scale), 60_000),
      create: budget(30 * scale, 60_000),
      join: budget(120 * scale, 60_000),
      turn: budget(48, 60_000),
      frames: budget(1024 * scale, 10_000),
      bytes: budget(4 * 1024 * 1024 * scale, 10_000),
    };
    sources.set(key, source);
  }
  source.last = Date.now();
  if (source.open >= source.maxOpen || !source.start()) return 429;
  request.source = source;
  return 0;
}

export function canCreate(ws) {
  return ws.source.create() && (ws.role?.kind === "host" || ws.source.hosts < ws.source.maxHosts);
}

export function reapSources(now) {
  for (const [address, source] of sources) {
    if (source.open === 0 && now - source.last > 60_000) sources.delete(address);
  }
}
