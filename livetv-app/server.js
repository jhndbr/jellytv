"use strict";

const http = require("http");
const net = require("net");
const os = require("os");
const fs = require("fs");
const path = require("path");
const urlmod = require("url");
const Module = require("module");

const ppv = require("./lib/ppv");
const argentina = require("./lib/argentina");

function getLanIp() {
  if (process.env.LAN_IP) return process.env.LAN_IP;
  const ifaces = os.networkInterfaces();
  const keys = Object.keys(ifaces);
  for (let i = 0; i < keys.length; i++) {
    const name = keys[i];
    if (/^(lo|docker|br-|veth|virbr|tun|tap)/i.test(name)) continue;
    const list = ifaces[name] || [];
    for (let j = 0; j < list.length; j++) {
      const addr = list[j];
      if (addr && addr.family === "IPv4" && !addr.internal) return addr.address;
    }
  }
  return "127.0.0.1";
}

const LAN_IP = getLanIp();
const PORT = parseInt(process.env.PORT, 10) || 8930;

// Permitir que proxy.js (si se carga TvPlus) escuche en LAN y genere URLs accesibles desde TV/celular
const origListen = net.Server.prototype.listen;
net.Server.prototype.listen = function () {
  const args = Array.prototype.slice.call(arguments);
  if (args.length >= 2 && args[1] === "127.0.0.1") {
    args[1] = "0.0.0.0";
  }
  return origListen.apply(this, args);
};

const origCompile = Module.prototype._compile;
Module.prototype._compile = function (content, filename) {
  if (filename && filename.indexOf("proxy.js") !== -1) {
    content = content
      .replace(/http:\/\/127\.0\.0\.1:/g, "http://" + LAN_IP + ":")
      .replace(/HOST\s*=\s*"127\.0\.0\.1"/g, 'HOST = "' + LAN_IP + '"')
      .replace(/MAX_TOKENS\s*=\s*6/g, "MAX_TOKENS = 2000")
      .replace("activeToken !== n && (killActiveStreams(), (activeToken = n));", "activeToken = n;");
  }
  return origCompile.call(this, content, filename);
};

// Cargar módulos TvPlus opcionales desde el directorio padre si existen
let tvplus = null;
let proxy = null;
let dnsx = null;
try {
  tvplus = require(path.join(__dirname, "..", "tvplus"));
  proxy = require(path.join(__dirname, "..", "proxy"));
  dnsx = require(path.join(__dirname, "..", "dnsx"));
} catch (e) {
  tvplus = null;
}

const BROKEN_TVPLUS = {
  beinsportsxtra: true,
  aztecadeportes: true,
  movistarligadecampeones: true,
  espn5mexico: true,
};

function getTvPlusChannels() {
  if (!tvplus) return [];
  const list = Array.isArray(tvplus.channels)
    ? tvplus.channels
    : typeof tvplus.channels === "function"
    ? tvplus.channels()
    : [];
  return list
    .filter((c) => c && c.code && !BROKEN_TVPLUS[c.code])
    .map((c) => ({ code: c.code, name: c.name }));
}

const tvPlusCache = {};
const TVPLUS_TTL_MS = 45 * 1000;

function resolveTvPlus(code, hostHeader, force, cb) {
  if (!tvplus || !proxy) return cb(new Error("Módulo TvPlus no disponible"));
  const targetHost = (hostHeader || LAN_IP).split(":")[0] || LAN_IP;
  const cached = tvPlusCache[code];
  if (!force && cached && Date.now() - cached.at < TVPLUS_TTL_MS && cached.proxyPath) {
    return cb(null, cached.proxyPath.replace(/http:\/\/[^:]+:(\d+)/, "http://" + targetHost + ":$1"));
  }
  tvplus.resolve(
    code,
    (err, tvRes) => {
      if (err || !tvRes || !tvRes.url) {
        return cb(err || new Error("Señal TvPlus no disponible: " + code));
      }
      const sHost = urlmod.parse(tvRes.url || "").hostname || "";
      const finishProxy = (ip) => {
        proxy.start((pErr) => {
          if (pErr) return cb(pErr);
          const token = proxy.add(tvRes.url, tvRes.headers || {}, 0, ip, null, true, false);
          const proxyPath = proxy.baseUrl() + "/media/" + token + "/stream.m3u8";
          tvPlusCache[code] = { at: Date.now(), proxyPath };
          cb(null, proxyPath.replace(/http:\/\/[^:]+:(\d+)/, "http://" + targetHost + ":$1"));
        });
      };
      if (sHost && dnsx && dnsx.resolve) {
        dnsx.resolve(sHost, (e2, r2) => {
          const ip = (r2 && r2.ips && r2.ips[0]) || "";
          finishProxy(ip);
        });
      } else {
        finishProxy("");
      }
    },
    { force: !!force }
  );
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

const INDEX_HTML_PATH = path.join(__dirname, "public", "index.html");

const server = http.createServer((req, res) => {
  const u = urlmod.parse(req.url, true);
  const pathname = u.pathname || "/";
  const hostHeader = req.headers.host || LAN_IP + ":" + PORT;
  const baseOrigin = "http://" + hostHeader;

  if (req.method === "OPTIONS") {
    res.writeHead(200, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,OPTIONS",
      "Access-Control-Allow-Headers": "*",
    });
    return res.end();
  }

  // Web App UI (Smart TV, PC y Celular)
  if (pathname === "/" || pathname === "/index.html") {
    try {
      const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      return res.end(html);
    } catch (e) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      return res.end("Error cargando interfaz");
    }
  }

  if (pathname === "/health") {
    return sendJson(res, 200, {
      ok: true,
      service: "livetv-app",
      webUrl: baseOrigin,
      m3uUrl: baseOrigin + "/playlist.m3u",
      tvPlusAvailable: !!tvplus,
      ppv: ppv.getStatus(),
    });
  }

  // API: PPV Streams (api.ppv.st con caché 60s y espejos automáticos)
  if (pathname === "/api/ppv/streams") {
    const force = u.query && u.query.fresh === "1";
    return ppv.getStreams((err, data) => {
      if (err) return sendJson(res, 502, { success: false, error: err.message });
      sendJson(res, 200, data);
    }, force);
  }

  if (pathname === "/api/ppv/ping") {
    return ppv.refreshMirrors((err, domains) => {
      sendJson(res, err ? 502 : 200, {
        success: !err,
        domains: domains || [],
        error: err ? err.message : undefined,
      });
    });
  }

  // API: TV Argentina (canales abiertos)
  if (pathname === "/api/ar/channels") {
    const force = u.query && u.query.fresh === "1";
    return argentina.getChannels((err, list) => {
      if (err && (!list || !list.length)) {
        return sendJson(res, 502, { success: false, error: err.message, channels: [] });
      }
      sendJson(res, 200, { success: true, count: list.length, channels: list });
    }, force);
  }

  // API: Deportes TvPlus
  if (pathname === "/api/tvplus/channels") {
    const list = getTvPlusChannels();
    return sendJson(res, 200, { success: true, count: list.length, channels: list });
  }

  // Resolver canal TvPlus al vuelo
  const tvMatch = /^\/live\/tvplus\/([^/]+)\/stream\.m3u8$/.exec(pathname);
  if (tvMatch) {
    const code = decodeURIComponent(tvMatch[1]);
    const force = u.query && u.query.fresh === "1";
    return resolveTvPlus(code, hostHeader, force, (err, proxyPath) => {
      if (err || !proxyPath) {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Señal no disponible: " + ((err && err.message) || code));
      }
      res.writeHead(302, {
        Location: proxyPath,
        "Access-Control-Allow-Origin": "*",
      });
      res.end();
    });
  }

  // Lista M3U directa para TiviMate / Kodi / Televizo / SS IPTV / VLC
  if (pathname === "/playlist.m3u") {
    const lines = ["#EXTM3U"];
    const sports = getTvPlusChannels();
    for (let i = 0; i < sports.length; i++) {
      lines.push('#EXTINF:-1 tvg-chno="' + (100 + i) + '" group-title="Deportes TvPlus",' + sports[i].name);
      lines.push(baseOrigin + "/live/tvplus/" + encodeURIComponent(sports[i].code) + "/stream.m3u8");
    }
    return argentina.getChannels((err, arList) => {
      const list = arList || [];
      for (let j = 0; j < list.length; j++) {
        const ch = list[j];
        const logo = ch.logo ? ' tvg-logo="' + ch.logo.replace(/"/g, "") + '"' : "";
        const tid = ch.id ? ' tvg-id="' + ch.id.replace(/"/g, "") + '"' : "";
        lines.push('#EXTINF:-1' + tid + ' tvg-chno="' + (200 + j) + '"' + logo + ' group-title="TV Argentina",' + ch.name);
        lines.push(ch.url);
      }
      res.writeHead(200, {
        "Content-Type": "audio/x-mpegurl; charset=utf-8",
        "Content-Disposition": 'inline; filename="playlist.m3u"',
        "Access-Control-Allow-Origin": "*",
      });
      res.end(lines.join("\n") + "\n");
    });
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("=================================================================");
  console.log("  LIVETV HUB ACTIVO (TV + PC + Celular)");
  console.log("  - App Web (TV/PC/Móvil) : http://" + LAN_IP + ":" + PORT);
  console.log("  - Lista M3U (TiviMate)  : http://" + LAN_IP + ":" + PORT + "/playlist.m3u");
  console.log("  - Eventos PPV API       : http://" + LAN_IP + ":" + PORT + "/api/ppv/streams");
  console.log("=================================================================");
});
