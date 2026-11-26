"use strict";

const https = require("https");
const http = require("http");
const urlmod = require("url");
const path = require("path");

let dnsx = null;
try {
  dnsx = require(path.join(__dirname, "..", "..", "dnsx"));
} catch (e) {
  dnsx = null;
}

const PRIMARY_DOMAIN = process.env.PPV_API_DOMAIN || "api.ppv.st";
const STREAMS_TTL_MS = 60 * 1000; // 1 minute polling/cache per API guidance
const PING_TTL_MS = 15 * 60 * 1000; // Refresh mirror list every 15 minutes
const REQ_TIMEOUT_MS = 8000;

let mirrorDomains = [PRIMARY_DOMAIN];
let pingAt = 0;
let streamsCache = { at: 0, domain: PRIMARY_DOMAIN, data: null, error: null };

function normalizeDomain(d) {
  return String(d || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+.*$/, "");
}

function resolveIp(host, cb) {
  if (!dnsx || !dnsx.resolve || !host || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return cb(null, host);
  }
  dnsx.resolve(host, (err, res) => {
    const ip = !err && res && Array.isArray(res.ips) && res.ips[0] ? res.ips[0] : host;
    cb(null, ip);
  });
}

function fetchJson(targetUrl, cb) {
  let parsed;
  try {
    parsed = urlmod.parse(targetUrl);
  } catch (e) {
    return cb(e);
  }
  const mod = parsed.protocol === "http:" ? http : https;
  let done = false;
  function fin(err, data) {
    if (done) return;
    done = true;
    cb(err, data);
  }
  resolveIp(parsed.hostname, (_, ip) => {
    const opts = {
      hostname: ip || parsed.hostname,
      port: parsed.port || (parsed.protocol === "http:" ? 80 : 443),
      path: parsed.path || "/",
      headers: {
        Host: parsed.host || parsed.hostname,
        "User-Agent": "LiveTV-Hub/1.0",
        Accept: "application/json",
      },
      timeout: REQ_TIMEOUT_MS,
    };
    if (parsed.protocol !== "http:" && ip && ip !== parsed.hostname) {
      opts.servername = parsed.hostname;
    }
    const req = mod.get(opts, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const nextUrl = urlmod.resolve(targetUrl, res.headers.location);
        res.resume();
        return fetchJson(nextUrl, fin);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return fin(new Error("HTTP " + res.statusCode + " en " + parsed.hostname));
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          const json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          fin(null, json);
        } catch (e) {
          fin(new Error("JSON inválido en " + parsed.hostname));
        }
      });
      res.on("error", fin);
    });
    req.on("timeout", () => {
      try { req.destroy(); } catch (e) {}
      fin(new Error("Timeout en " + parsed.hostname));
    });
    req.on("error", fin);
  });
}

function refreshMirrors(cb) {
  const now = Date.now();
  if (pingAt && now - pingAt < PING_TTL_MS && mirrorDomains.length > 0) {
    return cb(null, mirrorDomains);
  }
  const candidates = mirrorDomains.slice();
  if (!candidates.includes(PRIMARY_DOMAIN)) candidates.unshift(PRIMARY_DOMAIN);

  let idx = 0;
  function tryNext(lastErr) {
    if (idx >= candidates.length) {
      return cb(lastErr || new Error("No se pudo contactar /api/ping"), mirrorDomains);
    }
    const dom = candidates[idx++];
    fetchJson("https://" + dom + "/api/ping", (err, data) => {
      if (!err && data && data.success && Array.isArray(data.domains)) {
        const nextList = [dom];
        for (let i = 0; i < data.domains.length; i++) {
          const clean = normalizeDomain(data.domains[i]);
          if (clean && !nextList.includes(clean)) nextList.push(clean);
        }
        if (!nextList.includes(PRIMARY_DOMAIN)) nextList.push(PRIMARY_DOMAIN);
        mirrorDomains = nextList;
        pingAt = Date.now();
        return cb(null, mirrorDomains);
      }
      tryNext(err);
    });
  }
  tryNext(null);
}

function normalizeStreamsPayload(raw, domain) {
  const categories = Array.isArray(raw && raw.streams) ? raw.streams : [];
  const normalized = categories.map((cat) => {
    const list = Array.isArray(cat && cat.streams) ? cat.streams : [];
    return {
      id: cat.id || 0,
      category: String(cat.category || "General"),
      always_live: cat.always_live ? 1 : 0,
      streams: list.map((s) => ({
        id: s.id || 0,
        name: String(s.name || "Evento"),
        tag: s.tag ? String(s.tag) : "",
        poster: s.poster ? String(s.poster) : "",
        uri_name: s.uri_name ? String(s.uri_name) : "",
        starts_at: Number(s.starts_at) || 0,
        ends_at: Number(s.ends_at) || 0,
        always_live: s.always_live ? 1 : 0,
        category_name: String(s.category_name || cat.category || "General"),
        iframe: typeof s.iframe === "string" ? s.iframe : "",
        allowpaststreams: s.allowpaststreams ? 1 : 0,
      })),
    };
  });
  return {
    success: true,
    domain: domain,
    timestamp: Number(raw && raw.timestamp) || Math.floor(Date.now() / 1000),
    performance: raw && raw.performance,
    domains: mirrorDomains.slice(),
    categories: normalized,
  };
}

function getStreams(cb, forceRefresh) {
  const now = Date.now();
  if (!forceRefresh && streamsCache.data && now - streamsCache.at < STREAMS_TTL_MS) {
    return cb(null, streamsCache.data);
  }
  refreshMirrors(() => {
    const candidates = mirrorDomains.slice();
    let idx = 0;
    function tryNext(lastErr) {
      if (idx >= candidates.length) {
        if (streamsCache.data) return cb(null, streamsCache.data);
        return cb(lastErr || new Error("No se pudieron cargar los streams de PPV"));
      }
      const dom = candidates[idx++];
      fetchJson("https://" + dom + "/api/streams", (err, raw) => {
        if (!err && raw && raw.success && Array.isArray(raw.streams)) {
          const normalized = normalizeStreamsPayload(raw, dom);
          streamsCache = { at: Date.now(), domain: dom, data: normalized, error: null };
          return cb(null, normalized);
        }
        tryNext(err || new Error("Respuesta inválida de " + dom));
      });
    }
    tryNext(null);
  });
}

function getStatus() {
  return {
    primaryDomain: PRIMARY_DOMAIN,
    domains: mirrorDomains.slice(),
    cachedAt: streamsCache.at,
    activeDomain: streamsCache.domain,
  };
}

module.exports = {
  getStreams,
  refreshMirrors,
  getStatus,
};
