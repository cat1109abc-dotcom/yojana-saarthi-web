// Yojana Saarthi web helpline: static site + a tiny proxy that keeps the Sarvam API key on the server.
//
// The Sarvam browser SDK makes exactly one authenticated HTTP call:
//   GET {baseUrl}orgs/{org}/workspaces/{ws}/apps/{app}/url  ->  { url, reference_id }
// It then opens the returned short-lived, single-use signed WebSocket URL directly.
// This server answers that one call, adds the X-API-Key header, and never sends the key to the browser.

import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

const env = (name, fallback = "") => (process.env[name] ?? fallback).trim();

const CONFIG = {
  port: Number(env("PORT", "3000")),
  apiKey: env("SARVAM_API_KEY"),
  orgId: env("SARVAM_ORG_ID", "019e9105-ceca-7cef-8937-b9e80290f743"),
  workspaceId: env("SARVAM_WORKSPACE_ID", "019e9105-cefc-724b-9aa6-dd3d84310c9a"),
  appId: env("SARVAM_APP_ID", "Yojana-Saar-96bd8800-43dd"),
  // Empty = latest committed version. Set e.g. "2" to pin.
  version: env("SARVAM_AGENT_VERSION"),
  upstream: env("SARVAM_RUNTIME_URL", "https://apps.sarvam.ai/api/app-runtime/"),
  // Credit protection (each call minute is billed to your Sarvam account).
  maxCallsPerIpPerHour: Number(env("MAX_CALLS_PER_IP_PER_HOUR", "6")),
  maxCallsPerDay: Number(env("MAX_CALLS_PER_DAY", "200")),
  maxCallMinutes: Number(env("MAX_CALL_MINUTES", "8")),
  // Optional: comma-separated list of origins allowed to start calls, e.g. https://yojana.onrender.com
  allowedOrigins: env("ALLOWED_ORIGINS")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean),
};

if (!CONFIG.apiKey) {
  console.warn("[warn] SARVAM_API_KEY is not set. The page will load, but calls will fail until you set it.");
}

// ---------- simple in-memory rate limiting ----------
const ipHits = new Map(); // ip -> [timestamps]
let dayKey = new Date().toISOString().slice(0, 10);
let dayCount = 0;

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length) return fwd.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

function checkLimits(ip) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== dayKey) {
    dayKey = today;
    dayCount = 0;
  }
  if (dayCount >= CONFIG.maxCallsPerDay) {
    return "The helpline has reached today's call limit for this demo. Please try again tomorrow.";
  }
  const now = Date.now();
  const recent = (ipHits.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= CONFIG.maxCallsPerIpPerHour) {
    ipHits.set(ip, recent);
    return "You have started several calls in the last hour. Please wait a little and try again.";
  }
  recent.push(now);
  ipHits.set(ip, recent);
  dayCount += 1;
  return null;
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, hits] of ipHits) {
    const recent = hits.filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length) ipHits.set(ip, recent);
    else ipHits.delete(ip);
  }
}, 10 * 60 * 1000).unref();

// ---------- helpers ----------
function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function originAllowed(req) {
  if (!CONFIG.allowedOrigins.length) return true;
  const origin = (req.headers.origin || req.headers.referer || "").replace(/\/$/, "");
  return CONFIG.allowedOrigins.some((o) => origin === o || origin.startsWith(o + "/"));
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("not a file");
    const data = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": rel === "/index.html" ? "no-cache" : "public, max-age=300",
      "Permissions-Policy": "microphone=(self)",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
  }
}

// ---------- the one proxied call ----------
const SIGNED_URL_RE = /^\/api\/sarvam\/orgs\/([^/]+)\/workspaces\/([^/]+)\/apps\/([^/]+)\/url$/;

async function handleSignedUrl(req, res, url, match) {
  const [, org, ws, app] = match.map(decodeURIComponent);
  // Only ever start sessions for *this* agent, so the proxy can't be used to run other apps on your key.
  if (org !== CONFIG.orgId || ws !== CONFIG.workspaceId || app !== CONFIG.appId) {
    return sendJson(res, 403, { error: "This server only serves the configured agent." });
  }
  if (!originAllowed(req)) {
    return sendJson(res, 403, { error: "Origin not allowed." });
  }
  if (!CONFIG.apiKey) {
    return sendJson(res, 500, { error: "Server is missing SARVAM_API_KEY." });
  }
  const limitMsg = checkLimits(clientIp(req));
  if (limitMsg) {
    res.setHeader("x-retry-after", "600");
    return sendJson(res, 429, { error: limitMsg });
  }

  const upstream = new URL(
    `orgs/${encodeURIComponent(CONFIG.orgId)}/workspaces/${encodeURIComponent(CONFIG.workspaceId)}/apps/${encodeURIComponent(CONFIG.appId)}/url`,
    CONFIG.upstream,
  );
  upstream.searchParams.set("interaction_type", "call");
  const version = CONFIG.version || url.searchParams.get("version");
  if (version && /^\d+$/.test(version)) upstream.searchParams.set("version", version);

  try {
    const r = await fetch(upstream, {
      method: "GET",
      headers: { "X-API-Key": CONFIG.apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    const text = await r.text();
    if (!r.ok) {
      console.error(`[sarvam] signed URL failed: ${r.status} ${text.slice(0, 300)}`);
      // Don't leak upstream details; give the browser a status the SDK understands.
      const status = [401, 403, 404, 429].includes(r.status) ? r.status : 502;
      return sendJson(res, status, { error: `Sarvam returned ${r.status}` });
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(text);
  } catch (err) {
    console.error("[sarvam] signed URL error:", err?.message || err);
    sendJson(res, 502, { error: "Could not reach Sarvam." });
  }
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const { pathname } = url;

  if (req.method === "GET" && pathname === "/healthz") {
    return sendJson(res, 200, { ok: true, keyConfigured: Boolean(CONFIG.apiKey) });
  }

  // Public, non-secret settings the page needs to build the SDK config.
  if (req.method === "GET" && pathname === "/api/config") {
    return sendJson(res, 200, {
      orgId: CONFIG.orgId,
      workspaceId: CONFIG.workspaceId,
      appId: CONFIG.appId,
      version: CONFIG.version || null,
      maxCallMinutes: CONFIG.maxCallMinutes,
    });
  }

  if (pathname.startsWith("/api/sarvam/")) {
    if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed" });
    const match = pathname.match(SIGNED_URL_RE);
    if (!match) return sendJson(res, 404, { error: "Not found" });
    return handleSignedUrl(req, res, url, match);
  }

  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, pathname);
  res.writeHead(405).end();
});

server.listen(CONFIG.port, "0.0.0.0", () => {
  console.log(`Yojana Saarthi helpline running on http://localhost:${CONFIG.port}`);
  console.log(`Agent: ${CONFIG.appId}  version: ${CONFIG.version || "latest committed"}`);
});
