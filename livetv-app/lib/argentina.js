"use strict";

const https = require("https");
const http = require("http");
const urlmod = require("url");

const AR_M3U_URL = process.env.AR_M3U_URL || "https://iptv-org.github.io/iptv/countries/ar.m3u";
const CACHE_TTL_MS = 30 * 60 * 1000;
const REQ_TIMEOUT_MS = 8000;

let cache = { at: 0, list: [] };

function parseM3u(text) {
  const lines = String(text || "").split(/\r?\n/);
  const list = [];
  const seen = new Set();
  let current = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      const comma = line.lastIndexOf(",");
      const attrs = comma > 0 ? line.slice(8, comma) : line.slice(8);
      const name = comma > 0 ? line.slice(comma + 1).trim() : "Canal AR";
      const logoMatch = /tvg-logo="([^"]*)"/i.exec(attrs);
      const idMatch = /tvg-id="([^"]*)"/i.exec(attrs);
      const groupMatch = /group-title="([^"]*)"/i.exec(attrs);
      current = {
        id: idMatch ? idMatch[1] : "",
        name: name || "Canal AR",
        logo: logoMatch ? logoMatch[1] : "",
        group: groupMatch && groupMatch[1] ? groupMatch[1] : "TV Argentina",
      };
    } else if (!line.startsWith("#") && /^https?:\/\//i.test(line)) {
      if (current && !seen.has(line) && !/\[Geo-blocked\]/i.test(current.name)) {
        seen.add(line);
        list.push({
          id: current.id || "ar_" + (list.length + 1),
          name: current.name,
          logo: current.logo,
          group: current.group,
          url: line,
        });
      }
      current = null;
    }
  }
  return list;
}

function getChannels(cb, forceRefresh) {
  const now = Date.now();
  if (!forceRefresh && cache.list.length && now - cache.at < CACHE_TTL_MS) {
    return cb(null, cache.list);
  }
  let parsed;
  try {
    parsed = urlmod.parse(AR_M3U_URL);
  } catch (e) {
    return cb(e, cache.list);
  }
  const mod = parsed.protocol === "http:" ? http : https;
  let done = false;
  function fin(err, list) {
    if (done) return;
    done = true;
    cb(err, list);
  }
  const req = mod.get(
    {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === "http:" ? 80 : 443),
      path: parsed.path || "/",
      headers: { "User-Agent": "Mozilla/5.0" },
      timeout: REQ_TIMEOUT_MS,
    },
    (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return fin(new Error("HTTP " + res.statusCode), cache.list);
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const parsedList = parseM3u(Buffer.concat(chunks).toString("utf8"));
        if (parsedList.length) {
          cache = { at: Date.now(), list: parsedList };
        }
        fin(null, cache.list);
      });
      res.on("error", (e) => fin(e, cache.list));
    }
  );
  req.on("timeout", () => {
    try { req.destroy(); } catch (e) {}
    fin(new Error("Timeout cargando canales de Argentina"), cache.list);
  });
  req.on("error", (e) => fin(e, cache.list));
}

module.exports = {
  getChannels,
  parseM3u,
};
