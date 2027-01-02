"use strict";

/**
 * JellyTV — Plataforma Web Nativa (v4.0)
 * Backend unificado en proceso:
 *  - Catálogo VOD directo (magis + proxy + dnsx) con caché y deduplicación en vuelo
 *  - Catálogos estilo Stremio (Cinemeta + Netflix, Prime, HBO/Max, Disney+, Paramount+, Apple TV+, Hulu, Peacock)
 *  - Streaming profesional HLS (VA-API / Direct Copy + ffprobe + Content-Length/Range) y Samsung DLNA MPEG-TS
 *  - Cast automático a Google TV, Samsung Smart TV y Roku con Auto-Siguiente Episodio
 */

var http = require("http");
var https = require("https");
var net = require("net");
var os = require("os");
var urlmod = require("url");
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var zlib = require("zlib");
var Module = require("module");

var pkg = require("./package.json");
var STARTED_AT = Date.now();

// 0. Cargar configuración local desde .env (sin dependencias; no pisa env ya definidas)
(function loadDotEnv() {
  try {
    var envFile = path.join(__dirname, ".env");
    if (!fs.existsSync(envFile)) return;
    var lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === "#") continue;
      if (line.indexOf("export ") === 0) line = line.slice(7).trim();
      var eq = line.indexOf("=");
      if (eq <= 0) continue;
      var key = line.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue;
      var val = line.slice(eq + 1).trim();
      if (
        val.length >= 2 &&
        ((val.charAt(0) === '"' && val.charAt(val.length - 1) === '"') ||
          (val.charAt(0) === "'" && val.charAt(val.length - 1) === "'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch (e) {}
})();

// 1. Detectar IP LAN principal
function getLanIp() {
  if (process.env.LAN_IP) return process.env.LAN_IP;
  var ifaces = os.networkInterfaces();
  var keys = Object.keys(ifaces);
  for (var i = 0; i < keys.length; i++) {
    var name = keys[i];
    if (/^(lo|docker|br-|veth|virbr|tun|tap|wg)/i.test(name)) continue;
    var list = ifaces[name] || [];
    for (var j = 0; j < list.length; j++) {
      var addr = list[j];
      if (addr && addr.family === "IPv4" && !addr.internal) return addr.address;
    }
  }
  return "127.0.0.1";
}

var LAN_IP = getLanIp();
var WEB_PORT = parseInt(process.env.WEB_PORT, 10) || 8920;

// Aumentar sockets globales para concurrencia en catálogos y CDN
http.globalAgent.maxSockets = 48;
https.globalAgent.maxSockets = 48;

// 2. Exponer proxy interno en 0.0.0.0 para que TVs en LAN también puedan acceder si hace falta
var origListen = net.Server.prototype.listen;
net.Server.prototype.listen = function () {
  var args = Array.prototype.slice.call(arguments);
  if (args.length >= 2 && args[1] === "127.0.0.1") {
    args[1] = "0.0.0.0";
  }
  return origListen.apply(this, args);
};

// 3. Parche mínimo verificado para magis.js (proxy.js ya está desminificado y corregido en código)
var origCompile = Module.prototype._compile;
Module.prototype._compile = function (content, filename) {
  if (filename && filename.indexOf("magis.js") !== -1) {
    var magisRe = /return\s+(\w+)\s*=\s*\1\.replace\(\/\^http:\\\/\\\/\/i\s*,\s*"https:\/\/"\)\s*,\s*\/\^https:\\\/\\\/\/\.test\(\1\)\?\1:"https:\/\/"\+\1/;
    if (magisRe.test(content)) {
      content = content.replace(magisRe, 'return /^https?:\\/\\//i.test($1) ? $1 : "http://" + $1');
    } else {
      console.warn("[jellytv] WARN: parche HTTP de magis.js no coincidió (posible cambio en magis.js)");
    }
  }
  return origCompile.call(this, content, filename);
};

// 4. Asegurar enlace simbólico ./ffmpeg -> sistema
var localFfmpeg = path.join(__dirname, "ffmpeg");
if (!fs.existsSync(localFfmpeg)) {
  var sysPaths = ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/bin/ffmpeg"];
  for (var s = 0; s < sysPaths.length; s++) {
    if (fs.existsSync(sysPaths[s])) {
      try { fs.symlinkSync(sysPaths[s], localFfmpeg); } catch (e) {}
      break;
    }
  }
}

// 5. Cargar módulos directamente en proceso (sin loopback HTTP ni mocks webOS)
var magis = require("./magis");
var proxy = require("./proxy");
var dnsx = require("./dnsx");
var upstream = require("./upstream");
var readAhead = require("./read-ahead");
var streamEngine = require("./stream-engine");
var castEngine = require("./cast-engine");
var castSessionMod = require("./cast-session");
var catalogEngine = require("./catalog-engine");

if (proxy.setHost) proxy.setHost(LAN_IP);
if (process.env.UPSTREAM_PROXY && upstream && upstream.configure) {
  upstream.configure(process.env.UPSTREAM_PROXY);
}

// Iniciar proxy interno de medios
proxy.start(function (err) {
  if (err) console.error("[proxy] error iniciando proxy interno:", err.message);
});

process.on("uncaughtException", function (e) {
  console.error("[jellytv] uncaughtException:", (e && e.stack) || e);
});
process.on("unhandledRejection", function (e) {
  console.error("[jellytv] unhandledRejection:", e);
});

// ============================================================================
// CAPA DE SERVICIO VOD EN PROCESO + CACHÉ + DEDUPLICACIÓN EN VUELO
// ============================================================================
var apiCache = {};
var apiInFlight = {};
var API_CACHE_TTLS = {
  home: 5 * 60 * 1000,
  detail: 10 * 60 * 1000,
  search: 3 * 60 * 1000,
};
var MAX_API_CACHE = 900;

function attachSubtitles(data) {
  if (!data || !Array.isArray(data.subtitles) || !data.subtitles.length) return data;
  data.subtitles = data.subtitles.map(function (sub) {
    return { lang: sub.lang, format: sub.format, url: proxy.addSubtitle(sub.url) };
  });
  return data;
}

function resolveVodDirect(payload, cb) {
  var opts = {
    trackIndex: payload.trackIndex,
    quality: payload.quality,
    hevc: payload.hevc,
    uhd: payload.uhd,
    title: payload.title || payload.name || "",
    episodeNumber: payload.episodeNumber || payload.episodeIndex || 0,
  };
  magis.resolve(payload.contentId, payload.seriesContentId || "", opts, function (err, a) {
    if (err || !a || !a.url) {
      return cb(err || new Error("No se pudo resolver el stream VOD"));
    }
    var host = "";
    try { host = urlmod.parse(a.url || "").hostname || ""; } catch (e) {}
    dnsx.resolve(host, function (_, dnsRes) {
      var ip = (dnsRes && dnsRes.ips && dnsRes.ips[0]) || "";
      proxy.start(function (pErr) {
        if (pErr) return cb(pErr);
        var isHls = /\.m3u8($|[?#])/i.test(a.url || "") || /mpegurl/i.test(a.mime || "");
        var ext = isHls ? "m3u8" : a.mime === "video/mp4" ? "mp4" : "ts";
        var token = proxy.add(a.url, a.headers, a.duration, ip, a.backupUrls);
        var out = Object.assign({}, a);
        out.proxyPath = proxy.baseUrl() + "/media/" + token + "/stream." + ext;
        out.isHls = isHls;
        if (isHls && !out.mime) out.mime = "application/x-mpegurl";
        attachSubtitles(out);
        out.returnValue = true;
        cb(null, out);
      });
    });
  });
}

var AR_M3U_URL = process.env.AR_M3U_URL || "https://iptv-org.github.io/iptv/countries/ar.m3u";
var arChannelsCache = { at: 0, list: [] };
var arChannelMap = {};
var AR_M3U_TTL = 30 * 60 * 1000;

function arChannelPriority(name) {
  var n = String(name || "").toLowerCase();
  if (/\[not 24\/7\]|\[geo-blocked\]/.test(n)) return 999;
  var patterns = [
    /\btelefe\b/, /\bel\s*trece\b|\beltrece\b/, /\bam[eé]rica\s*tv\b/, /\bel\s*nueve\b/,
    /\btv\s*p[uú]blica\b/, /\btn\b|\btodo\s*noticias\b/, /\bc5n\b/, /\ba24\b/,
    /\bcr[oó]nica\b/, /\bcanal\s*26\b/, /\bla\s*naci[oó]n\b|\bln\+/, /\bespn\b/,
    /\btyc\b/, /\bdsports\b/, /\bdeportv\b/, /\bencuentro\b/, /\bpakapaka\b/,
    /\bciudad\b/, /\bbravo\s*tv\b/, /\bnet\s*tv\b/,
  ];
  for (var i = 0; i < patterns.length; i++) {
    if (patterns[i].test(n)) return i + 1;
  }
  return 100;
}

function parseArM3u(raw) {
  var lines = String(raw || "").split(/\r?\n/);
  var list = [];
  var seenUrl = {};
  var pending = null;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    if (line.indexOf("#EXTINF:") === 0) {
      var comma = line.lastIndexOf(",");
      var name = comma >= 0 ? line.slice(comma + 1).trim() : "Canal AR";
      var logoM = /tvg-logo="([^"]+)"/i.exec(line);
      var refM = /http-referrer="([^"]+)"/i.exec(line);
      var uaM = /http-user-agent="([^"]+)"/i.exec(line);
      var headers = {};
      if (refM && refM[1]) headers.Referer = refM[1];
      if (uaM && uaM[1]) headers["User-Agent"] = uaM[1];
      pending = {
        name: name.replace(/\s*\[Not 24\/7\]\s*/ig, " ").trim(),
        logo: (logoM && logoM[1]) || "",
        uhd: /1080p|4k|fhd/i.test(name),
        headers: headers,
        prio: arChannelPriority(name),
      };
    } else if (line.charAt(0) === "#") {
      continue;
    } else if (pending && /^https?:\/\//i.test(line)) {
      if (!seenUrl[line]) {
        seenUrl[line] = true;
        var code = "ar:" + crypto.createHash("sha1").update(line).digest("hex").slice(0, 12);
        var entry = {
          channelCode: code,
          name: pending.name,
          logo: pending.logo,
          uhd: pending.uhd,
          now: "En vivo · AR",
          url: line,
          headers: pending.headers,
          prio: pending.prio,
        };
        list.push(entry);
        arChannelMap[code] = entry;
      }
      pending = null;
    }
  }
  list.sort(function (a, b) {
    if (a.prio !== b.prio) return a.prio - b.prio;
    return a.name.localeCompare(b.name, "es");
  });
  return list.map(function (c, idx) {
    return {
      channelCode: c.channelCode,
      index: idx + 1,
      name: c.name,
      logo: c.logo,
      uhd: c.uhd,
      now: c.now,
    };
  });
}

function fetchArgentinaChannels(force, cb) {
  if (!force && arChannelsCache.list.length && Date.now() - arChannelsCache.at < AR_M3U_TTL) {
    return cb(null, arChannelsCache.list);
  }
  var parsed = urlmod.parse(AR_M3U_URL);
  var mod = parsed.protocol === "http:" ? http : https;
  var req = mod.get(AR_M3U_URL, {
    timeout: 10000,
    headers: { "User-Agent": "Mozilla/5.0", Accept: "*/*" },
  }, function (res) {
    if (res.statusCode !== 200) {
      res.resume();
      return cb(new Error("Lista Argentina HTTP " + res.statusCode));
    }
    var chunks = [];
    res.on("data", function (c) { chunks.push(c); });
    res.on("end", function () {
      var list = parseArM3u(Buffer.concat(chunks).toString("utf8"));
      arChannelsCache = { at: Date.now(), list: list };
      cb(null, list);
    });
  });
  req.on("timeout", function () { try { req.destroy(); } catch (e) {} cb(new Error("Timeout cargando TV Argentina")); });
  req.on("error", cb);
}

function resolveLiveChannelDirect(channelCode, force, cb) {
  if (typeof force === "function") { cb = force; force = false; }
  if (String(channelCode || "").indexOf("ar:") === 0) {
    var finishAr = function (ch) {
      if (!ch || !ch.url) return cb(new Error("Canal argentino no encontrado"));
      proxy.start(function (pErr) {
        if (pErr) return cb(pErr);
        var token = proxy.add(ch.url, ch.headers || {}, 0, "", [], true, false);
        var proxyPath = proxy.baseUrl() + "/media/" + token + "/stream.m3u8";
        var localProxyPath = String(proxyPath).replace("http://" + LAN_IP + ":", "http://127.0.0.1:");
        cb(null, {
          channelCode: channelCode,
          name: ch.name || channelCode,
          url: ch.url,
          proxyPath: proxyPath,
          localProxyPath: localProxyPath,
          mime: "application/x-mpegurl",
          isLive: true,
        });
      });
    };
    if (arChannelMap[channelCode]) return finishAr(arChannelMap[channelCode]);
    return fetchArgentinaChannels(true, function (err) {
      if (err) return cb(err);
      finishAr(arChannelMap[channelCode]);
    });
  }
  magis.resolveLive(channelCode, function (err, a) {
    if (err || !a || !a.url) {
      return cb(err || new Error("No se pudo resolver el canal en vivo"));
    }
    var host = "";
    try { host = urlmod.parse(a.url || "").hostname || ""; } catch (e) {}
    dnsx.resolve(host, function (_, dnsRes) {
      var ip = (dnsRes && dnsRes.ips && dnsRes.ips[0]) || "";
      proxy.start(function (pErr) {
        if (pErr) return cb(pErr);
        var token = proxy.add(a.url, a.headers, 0, ip, a.backupUrls, true, false);
        var proxyPath = proxy.baseUrl() + "/media/" + token + "/stream.m3u8";
        var localProxyPath = String(proxyPath).replace("http://" + LAN_IP + ":", "http://127.0.0.1:");
        cb(null, {
          channelCode: channelCode,
          name: a.name || channelCode,
          url: a.url,
          proxyPath: proxyPath,
          localProxyPath: localProxyPath,
          mime: a.mime || "application/x-mpegurl",
          isLive: true,
        });
      });
    });
  }, !!force);
}

var liveCatCache = { at: 0, list: [] };
var liveChanCache = {};
var LIVE_CAT_TTL = 15 * 60 * 1000;
var LIVE_CHAN_TTL = 5 * 60 * 1000;

function callVodRaw(cmd, payload, cb) {
  payload = payload || {};
  var done = false;
  var timer = setTimeout(function () {
    if (!done) {
      done = true;
      cb(new Error("El portal tardó demasiado en responder (" + cmd + ")"));
    }
  }, 22000);
  function fin(err, data) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (err) return cb(err);
    var resObj = data && typeof data === "object" ? Object.assign({ returnValue: true }, data) : { returnValue: true, value: data };
    cb(null, resObj);
  }

  if (cmd === "home") return magis.home(payload.root || "movies", payload.pageNum || 1, fin);
  if (cmd === "search") return magis.search(payload.value || "", payload.pageNum || 1, fin);
  if (cmd === "detail") return magis.detail(payload.contentId, fin);
  if (cmd === "resolve") return resolveVodDirect(payload, fin);
  fin(new Error("Comando no soportado: " + cmd));
}

var primaryImageHost = "";

function learnLiveImageHost(items) {
  if (!Array.isArray(items) || !items.length) return;
  var counts = {};
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (!it) continue;
    var u = it.poster || it.backdrop || it.landscape || "";
    var m = /^https?:\/\/([^\/]+)\/public\/images\//i.exec(String(u));
    if (m && m[1]) counts[m[1]] = (counts[m[1]] || 0) + 1;
  }
  var bestHost = "";
  var bestCount = 0;
  Object.keys(counts).forEach(function (h) {
    if (counts[h] > bestCount) { bestCount = counts[h]; bestHost = h; }
  });
  if (bestHost && bestCount >= 5) primaryImageHost = bestHost;
}

function healImageUrl(rawUrl) {
  var u = String(rawUrl || "").trim();
  if (!u) return "";
  var m = /^https?:\/\/([^\/]+)(\/public\/images\/.+)$/i.exec(u);
  if (m) {
    var host = primaryImageHost || m[1];
    return "https://" + host + m[2];
  }
  return u;
}

function healItemImages(it) {
  if (!it || typeof it !== "object") return;
  if (it.poster) it.poster = healImageUrl(it.poster);
  if (it.backdrop) it.backdrop = healImageUrl(it.backdrop);
  if (it.landscape) it.landscape = healImageUrl(it.landscape);
}

function healVodDataImages(data) {
  if (!data || typeof data !== "object") return;
  if (Array.isArray(data.items)) data.items.forEach(healItemImages);
  if (data.item) healItemImages(data.item);
  if (Array.isArray(data.episodes)) data.episodes.forEach(healItemImages);
}

catalogEngine.setImageHealer(healImageUrl);

function callVod(cmd, payload, cb) {
  var ttl = API_CACHE_TTLS[cmd];
  if (!ttl) return callVodRaw(cmd, payload, cb);

  var key = cmd + ":" + JSON.stringify(payload || {});
  var cached = apiCache[key];
  if (cached && Date.now() - cached.at < ttl) {
    healVodDataImages(cached.data);
    return process.nextTick(function () { cb(null, cached.data); });
  }
  if (apiInFlight[key]) {
    apiInFlight[key].push(cb);
    return;
  }
  apiInFlight[key] = [cb];
  callVodRaw(cmd, payload, function (err, data) {
    var waiters = apiInFlight[key] || [];
    delete apiInFlight[key];
    if (!err && data && data.returnValue !== false) {
      if (cmd === "home" && Array.isArray(data.items)) {
        learnLiveImageHost(data.items);
      }
      healVodDataImages(data);
      apiCache[key] = { at: Date.now(), data: data };
      if (cmd === "home" && Array.isArray(data.items)) {
        catalogEngine.indexBackendItems(data.items);
      }
    }
    waiters.forEach(function (fn) { fn(err, data); });
  });
}

// ============================================================================
// PERSISTENCIA LIGERA DE ESTADO DE USUARIO (Seguir viendo + Mi Lista en LAN)
// ============================================================================
var USER_STATE_FILE = path.join(__dirname, "user-state.json");
var userState = { progress: {}, myList: [] };
var userStateSaveTimer = null;

function loadUserState() {
  try {
    if (fs.existsSync(USER_STATE_FILE)) {
      var parsed = JSON.parse(fs.readFileSync(USER_STATE_FILE, "utf8"));
      if (parsed && typeof parsed === "object") {
        userState.progress = parsed.progress && typeof parsed.progress === "object" ? parsed.progress : {};
        userState.myList = Array.isArray(parsed.myList) ? parsed.myList.slice(0, 200) : [];
      }
    }
  } catch (e) {}
}

function flushUserStateSync() {
  if (userStateSaveTimer) { clearTimeout(userStateSaveTimer); userStateSaveTimer = null; }
  try {
    var entries = Object.entries(userState.progress || {})
      .sort(function (a, b) { return ((b[1] && b[1].updatedAt) || 0) - ((a[1] && a[1].updatedAt) || 0); })
      .slice(0, 80);
    fs.writeFileSync(USER_STATE_FILE, JSON.stringify({
      progress: Object.fromEntries(entries),
      myList: (userState.myList || []).slice(0, 200),
    }, null, 2) + "\n", "utf8");
  } catch (e) {}
}

function scheduleUserStateSave() {
  if (userStateSaveTimer) return;
  userStateSaveTimer = setTimeout(flushUserStateSync, 2500);
}

function updateServerProgress(keyId, meta) {
  if (!keyId || !meta) return;
  var prev = userState.progress[keyId] || {};
  userState.progress[keyId] = Object.assign({}, prev, meta, { updatedAt: Date.now() });
  scheduleUserStateSave();
}

loadUserState();

// ============================================================================
// HELPERS HTTP (JSON con Gzip, Estáticos con ETag/HEAD/Gzip, Body seguro)
// ============================================================================
var PUBLIC_DIR = path.join(__dirname, "public");
var MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

function sendJson(res, status, obj, req) {
  var payload = Buffer.from(JSON.stringify(obj), "utf8");
  var headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  };
  var acceptEnc = req && req.headers && String(req.headers["accept-encoding"] || "");
  if (payload.length > 1536 && /\bgzip\b/i.test(acceptEnc)) {
    return zlib.gzip(payload, function (err, gz) {
      if (err) {
        res.writeHead(status, headers);
        return res.end(payload);
      }
      headers["Content-Encoding"] = "gzip";
      headers["Vary"] = "Accept-Encoding";
      res.writeHead(status, headers);
      res.end(gz);
    });
  }
  res.writeHead(status, headers);
  res.end(payload);
}

function readJsonBody(req, cb) {
  var chunks = [];
  var total = 0;
  var tooLarge = false;
  req.on("data", function (c) {
    if (tooLarge) return;
    total += c.length;
    if (total > 1048576) {
      tooLarge = true;
      var err = new Error("Cuerpo JSON demasiado grande (máximo 1MB)");
      err.statusCode = 413;
      return cb(err);
    }
    chunks.push(c);
  });
  req.on("end", function () {
    if (tooLarge) return;
    try {
      var raw = Buffer.concat(chunks).toString("utf8");
      cb(null, raw ? JSON.parse(raw) : {});
    } catch (e) {
      e.statusCode = 400;
      cb(e);
    }
  });
  req.on("error", function (err) { if (!tooLarge) cb(err); });
}

function serveStaticFile(pathname, req, res) {
  var rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  var resolved = path.resolve(PUBLIC_DIR, rel);
  if (resolved !== PUBLIC_DIR && resolved.indexOf(PUBLIC_DIR + path.sep) !== 0) return false;
  var stat;
  try {
    if (!fs.existsSync(resolved)) return false;
    stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;
  } catch (e) {
    return false;
  }
  var etag = '"' + stat.size.toString(16) + "-" + Math.floor(stat.mtimeMs).toString(16) + '"';
  if (req && req.headers["if-none-match"] === etag) {
    res.writeHead(304, { ETag: etag, "Cache-Control": "no-cache" });
    res.end();
    return true;
  }
  var ext = path.extname(resolved).toLowerCase();
  var contentType = MIME_TYPES[ext] || "application/octet-stream";
  fs.readFile(resolved, function (err, body) {
    if (err) {
      if (!res.headersSent) res.writeHead(500);
      return res.end();
    }
    var headers = {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    };
    if (req && req.method === "HEAD") {
      headers["Content-Length"] = body.length;
      res.writeHead(200, headers);
      return res.end();
    }
    var compressible = /\.(html|js|css|svg|json)$/.test(ext);
    var acceptEnc = req && req.headers && String(req.headers["accept-encoding"] || "");
    if (compressible && body.length > 1024 && /\bgzip\b/i.test(acceptEnc)) {
      return zlib.gzip(body, function (gErr, gz) {
        if (gErr) {
          res.writeHead(200, headers);
          return res.end(body);
        }
        headers["Content-Encoding"] = "gzip";
        headers["Vary"] = "Accept-Encoding";
        res.writeHead(200, headers);
        res.end(gz);
      });
    }
    res.writeHead(200, headers);
    res.end(body);
  });
  return true;
}

function parseDurationSec(dur) {
  if (!dur) return 0;
  if (typeof dur === "number" && dur > 0) return Math.floor(dur);
  var s = String(dur).trim();
  var hms = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(s);
  if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  var ms = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (ms) return Number(ms[1]) * 60 + Number(ms[2]);
  var n = Number(s);
  if (!isNaN(n) && n > 0) return n > 300 ? Math.floor(n) : Math.floor(n * 60);
  return 0;
}

// ============================================================================
// GESTIÓN DE STREAMS WEB Y SESIÓN DE CAST A TV (CON AUTO-SIGUIENTE EPISODIO)
// ============================================================================
var webStreamCache = {};
var WEB_STREAM_TTL = 45 * 60 * 1000;
var resolvedEntryCache = {};
var RESOLVED_ENTRY_TTL = 8 * 60 * 1000;
var dlnaStreams = {};
var DLNA_STREAM_TTL = 45 * 60 * 1000;

function resolveCacheKey(contentId, seriesId, trackIndex) {
  return String(contentId || "") + "|" + String(seriesId || "") + "|" + (trackIndex !== undefined && trackIndex !== "" && !isNaN(trackIndex) ? String(trackIndex) : "");
}

function getCachedResolvedEntry(key) {
  var c = resolvedEntryCache[key];
  if (c && Date.now() - c.at < RESOLVED_ENTRY_TTL) return c;
  if (c) delete resolvedEntryCache[key];
  return null;
}

function setCachedResolvedEntry(key, entry, meta) {
  resolvedEntryCache[key] = { at: Date.now(), entry: entry, meta: meta || {} };
  var keys = Object.keys(resolvedEntryCache);
  if (keys.length > 40) {
    keys.sort(function (a, b) { return resolvedEntryCache[a].at - resolvedEntryCache[b].at; });
    delete resolvedEntryCache[keys[0]];
  }
}

function inferHeightFromQuality(qualityText) {
  var q = String(qualityText || "").toLowerCase();
  if (/2160|4k|uhd/.test(q)) return 2160;
  if (/1080|fhd/.test(q)) return 1080;
  if (/720|\bhd\b/.test(q)) return 720;
  if (/480|\bsd\b/.test(q)) return 480;
  return 0;
}

function buildResolvedStreamEntry(data, cb, cacheKey) {
  var codec = String(data.codec || (data.selectedTrack && data.selectedTrack.codec) || "");
  var mime = String(data.mime || "");
  var isHevcHint = /hevc|h\.?265|hvc1/i.test(codec + " " + mime);
  var localProxy = String(data.proxyPath).replace("http://" + LAN_IP + ":", "http://127.0.0.1:");
  var fallbackAudios = streamEngine.parseAudioTracksString(data.audio);
  var subs = (data.subtitles || []).map(function (s, idx) {
    var subUrl = String(s.url || "").replace("http://" + LAN_IP + ":", "http://127.0.0.1:");
    return {
      index: idx,
      lang: s.lang || "es",
      label: streamEngine.langLabel(s.lang || "es"),
      url: "/sub?url=" + encodeURIComponent(subUrl),
    };
  });

  // Inspección confiable con ffprobe (con reintento profundo + metadatos de respaldo del portal)
  streamEngine.probeStream(localProxy, function (_, probe) {
    var audioTracks = probe && probe.audioTracks && probe.audioTracks.length ? probe.audioTracks : fallbackAudios;
    var probedHeight = (probe && probe.height) || 0;
    var fallbackHeight = inferHeightFromQuality(data.quality || (data.selectedTrack && data.selectedTrack.quality));
    var detectedCodec = (probe && probe.videoCodec) || (isHevcHint ? "hevc" : (codec ? codec.toLowerCase() : ""));
    var entry = {
      at: Date.now(),
      proxyPath: localProxy,
      url: data.url,
      codec: (detectedCodec ? detectedCodec.toUpperCase() : codec) || "H264",
      videoCodec: detectedCodec,
      is10Bit: !!(probe && probe.is10Bit),
      isHdr: !!(probe && probe.isHdr),
      width: (probe && probe.width) || 0,
      height: probedHeight || fallbackHeight,
      probeOk: probedHeight > 0,
      mime: mime,
      isHevc: detectedCodec ? (detectedCodec === "hevc" || detectedCodec === "h265") : isHevcHint,
      duration: (probe && probe.duration > 0 ? probe.duration : Number(data.duration) || 0),
      audioTracks: audioTracks,
      subtitles: subs,
    };
    cb(entry);
  }, { cacheKey: cacheKey });
}

var castSession = castSessionMod.createCastSessionManager({
  castEngine: castEngine,
  streamEngine: streamEngine,
  readAhead: readAhead,
  callVod: callVod,
  callVodRaw: callVodRaw,
  resolveLiveChannelDirect: resolveLiveChannelDirect,
  buildResolvedStreamEntry: buildResolvedStreamEntry,
  updateServerProgress: updateServerProgress,
  parseDurationSec: parseDurationSec,
  webStreamCache: webStreamCache,
  dlnaStreams: dlnaStreams,
  getCachedResolvedEntry: getCachedResolvedEntry,
  setCachedResolvedEntry: setCachedResolvedEntry,
  resolveCacheKey: resolveCacheKey,
  getBaseLanUrl: function () { return "http://" + LAN_IP + ":" + WEB_PORT; },
});

// ============================================================================
// MANTENIMIENTO PERIÓDICO (Cachés + sesiones inactivas + auto-discovery TVs)
// ============================================================================
function pruneAll() {
  var now = Date.now();
  Object.keys(webStreamCache).forEach(function (k) {
    if (now - webStreamCache[k].at > WEB_STREAM_TTL) delete webStreamCache[k];
  });
  Object.keys(resolvedEntryCache).forEach(function (k) {
    if (now - resolvedEntryCache[k].at > RESOLVED_ENTRY_TTL) delete resolvedEntryCache[k];
  });
  Object.keys(dlnaStreams).forEach(function (k) {
    if (now - dlnaStreams[k].at > DLNA_STREAM_TTL) delete dlnaStreams[k];
  });
  Object.keys(apiCache).forEach(function (k) {
    var cmd = k.split(":")[0];
    if (now - apiCache[k].at > (API_CACHE_TTLS[cmd] || 300000)) delete apiCache[k];
  });
  var apiKeys = Object.keys(apiCache);
  if (apiKeys.length > MAX_API_CACHE) {
    apiKeys
      .sort(function (a, b) { return apiCache[a].at - apiCache[b].at; })
      .slice(0, apiKeys.length - MAX_API_CACHE)
      .forEach(function (k) { delete apiCache[k]; });
  }
  streamEngine.pruneIdleSessions();
  catalogEngine.pruneCaches();
}

var pruneInterval = setInterval(pruneAll, 3 * 60 * 1000);
if (pruneInterval.unref) pruneInterval.unref();

// ============================================================================
// SERVIDOR HTTP PRINCIPAL (:8920)
// ============================================================================
var webServer = http.createServer(function (req, res) {
  var u = urlmod.parse(req.url, true);
  var pathname = u.pathname || "/";

  if (req.method === "OPTIONS") {
    res.writeHead(200, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    });
    return res.end();
  }

  // Archivos estáticos de la Web App (./public)
  if ((req.method === "GET" || req.method === "HEAD") && serveStaticFile(pathname, req, res)) {
    return;
  }

  // Health & diagnósticos
  if (pathname === "/health") {
    var sess = magis.session || {};
    var curCast = castSession.getActive();
    return sendJson(res, 200, {
      ok: true,
      version: pkg.version,
      uptime: Math.floor((Date.now() - STARTED_AT) / 1000),
      vaapi: streamEngine.HAS_VAAPI,
      ffprobe: streamEngine.HAS_FFPROBE,
      lanIp: LAN_IP,
      activeCast: curCast ? {
        device: curCast.device.name,
        type: curCast.device.type,
        profile: curCast.device.profileId || "",
        isLive: !!curCast.isLive,
        title: curCast.title,
        state: curCast.playerState,
        mode: curCast.modeLabel || "",
      } : null,
      streams: streamEngine.getStats(),
      recentPlaybackLogs: streamEngine.getPlaybackLogs().slice(0, 10),
      discoveredTvs: castEngine.getCachedDevices().devices.length,
      caches: {
        api: Object.keys(apiCache).length,
        webTokens: Object.keys(webStreamCache).length,
        dlnaTokens: Object.keys(dlnaStreams).length,
        catalogs: catalogEngine.getStats(),
      },
      session: { ready: !!sess.ready, usingSeed: !!sess.usesSeed, lastError: sess.lastError || "" },
      seeds: magis.seedStatus ? magis.seedStatus() : null,
    }, req);
  }

  // Estado sincronizado de usuario en LAN
  if (pathname === "/api/user-state" && req.method === "GET") {
    Object.keys(userState.progress || {}).forEach(function (k) {
      if (userState.progress[k] && userState.progress[k].item) healItemImages(userState.progress[k].item);
    });
    (userState.myList || []).forEach(healItemImages);
    return sendJson(res, 200, { ok: true, progress: userState.progress, myList: userState.myList, liveImageHost: primaryImageHost }, req);
  }
  if (pathname === "/api/user-state" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      if (body.progressKey && body.progressEntry && typeof body.progressEntry === "object") {
        updateServerProgress(String(body.progressKey), body.progressEntry);
      }
      if (Array.isArray(body.myList)) {
        userState.myList = body.myList.slice(0, 200);
        scheduleUserStateSave();
      }
      return sendJson(res, 200, { ok: true });
    });
  }

  // Proxy ligero de respaldo para portadas (evita ERR_QUIC_PROTOCOL_ERROR o hosts viejos en navegador)
  if (pathname === "/api/img" && (req.method === "GET" || req.method === "HEAD")) {
    var rawImg = String((u.query && u.query.u) || "").trim();
    var healedImg = healImageUrl(rawImg);
    var isAllowedImg = /^https:\/\/[^\/]+\/public\/images\/[A-Za-z0-9._-]+$/i.test(healedImg) ||
      /^https:\/\/images\.metahub\.space\/(?:poster|background)\/(?:small|medium|large)\/tt\d+\/img$/i.test(healedImg);
    if (!isAllowedImg) {
      res.writeHead(400, { "Content-Type": "text/plain" });
      return res.end("Invalid image URL");
    }
    var fetchImg = function (targetUrl, redirects) {
      if (redirects > 3) {
        if (!res.headersSent) res.writeHead(502);
        return res.end();
      }
      var iReq = https.get(targetUrl, {
        timeout: 8000,
        rejectUnauthorized: false,
        headers: { "User-Agent": "Mozilla/5.0", Accept: "image/*" },
      }, function (iRes) {
        if (iRes.statusCode >= 300 && iRes.statusCode < 400 && iRes.headers.location) {
          iRes.resume();
          return fetchImg(urlmod.resolve(targetUrl, iRes.headers.location), redirects + 1);
        }
        if (iRes.statusCode !== 200) {
          iRes.resume();
          if (!res.headersSent) res.writeHead(502);
          return res.end();
        }
        var hdrs = {
          "Content-Type": iRes.headers["content-type"] || "image/jpeg",
          "Cache-Control": "public, max-age=604800",
          "Access-Control-Allow-Origin": "*",
        };
        if (iRes.headers["content-length"]) hdrs["Content-Length"] = iRes.headers["content-length"];
        res.writeHead(200, hdrs);
        if (req.method === "HEAD") { iRes.resume(); return res.end(); }
        iRes.pipe(res);
      });
      iReq.on("timeout", function () { try { iReq.destroy(); } catch (e) {} if (!res.headersSent) res.writeHead(504); res.end(); });
      iReq.on("error", function () { if (!res.headersSent) res.writeHead(502); res.end(); });
    };
    return fetchImg(healedImg, 0);
  }

  // Catálogos estilo Stremio (cacheados por página + persistencia de coincidencias)
  if (pathname === "/api/catalogs" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, catalogs: catalogEngine.getCatalogsList() }, req);
  }
  if (pathname === "/api/catalog" && req.method === "GET") {
    var catOpts = {
      id: String((u.query && u.query.id) || "popular"),
      type: String((u.query && u.query.type) || "movie"),
      page: parseInt((u.query && u.query.page) || "1", 10) || 1,
      limit: parseInt((u.query && u.query.limit) || "24", 10) || 24,
      sort: String((u.query && u.query.sort) || "available_first"),
      refresh: u.query && u.query.refresh === "1",
    };
    return catalogEngine.getCatalogPage(catOpts, callVod, function (err, payload) {
      if (err) return sendJson(res, 502, { ok: false, error: err.message });
      sendJson(res, 200, payload, req);
    });
  }

  // Resolver VOD para reproductor Web (con ffprobe real + soporte HLS + fallback fMP4)
  if (pathname === "/api/web-resolve") {
    var contentId = (u.query && u.query.contentId) || "";
    var seriesId = (u.query && u.query.seriesId) || "";
    var trackIndex = u.query && u.query.track !== undefined && u.query.track !== "" ? parseInt(u.query.track, 10) : undefined;
    if (!contentId) return sendJson(res, 400, { returnValue: false, errorText: "contentId requerido" });

    var resolvePayload = { contentId: contentId, seriesContentId: seriesId };
    if (trackIndex !== undefined && !isNaN(trackIndex)) resolvePayload.trackIndex = trackIndex;

    return callVodRaw("resolve", resolvePayload, function (err, data) {
      if (err || !data || !data.returnValue || !data.proxyPath) {
        return sendJson(res, 502, {
          returnValue: false,
          errorText: (err && err.message) || "No se pudo resolver el stream",
        });
      }
      var rKey = resolveCacheKey(contentId, seriesId, trackIndex);
      buildResolvedStreamEntry(data, function (entry) {
        var token = crypto.randomBytes(10).toString("hex");
        webStreamCache[token] = entry;
        setCachedResolvedEntry(rKey, entry, { name: data.name || "" });
        var defaultAudio = streamEngine.pickPreferredAudio(entry.audioTracks);
        var resPresets = [{ label: "Auto / Original", value: 0 }];
        if (!entry.height || entry.height > 1080) resPresets.push({ label: "1080p HD", value: 1080 });
        if (!entry.height || entry.height > 720) resPresets.push({ label: "720p Fluido", value: 720 });
        resPresets.push({ label: "480p Ahorro", value: 480 });

        sendJson(res, 200, {
          returnValue: true,
          token: token,
          playUrl: "/stream/" + token + ".mp4",
          hlsStartUrl: "/api/web-hls-start?token=" + token,
          name: data.name || "",
          codec: entry.codec,
          width: entry.width,
          height: entry.height,
          quality: data.quality || (entry.height ? entry.height + "p" : "HD"),
          isHevc: entry.isHevc,
          is10Bit: entry.is10Bit,
          vaapi: streamEngine.HAS_VAAPI,
          duration: entry.duration,
          audioTracks: entry.audioTracks,
          defaultAudio: defaultAudio,
          availableTracks: data.availableTracks || [],
          selectedTrackIndex: Number(data.trackIndex) || 0,
          resolutionPresets: resPresets,
          subtitles: entry.subtitles,
        }, req);
      });
    });
  }

  // Iniciar sesión HLS para el reproductor web (arranque rápido + seek en buffer + cero cortes)
  if (pathname === "/api/web-hls-start" && req.method === "GET") {
    var tok = String((u.query && u.query.token) || "");
    var wEntry = webStreamCache[tok];
    if (!wEntry) return sendJson(res, 404, { ok: false, error: "Stream expirado, volvé a abrir el título." });
    var startSec = Math.max(0, Math.floor(Number(u.query && u.query.start) || 0));
    var audioIdx = Math.max(0, parseInt((u.query && u.query.audio) || "0", 10) || 0);
    var maxHeight = Math.max(0, parseInt((u.query && u.query.maxHeight) || "0", 10) || 0);
    var sid = String((u.query && u.query.sid) || "default");

    streamEngine.killWebMp4(sid);
    return streamEngine.startHlsSession(wEntry, {
      ownerKey: "web:" + sid,
      start: startSec,
      audio: audioIdx,
      maxHeight: maxHeight,
    }, function (err, sess) {
      if (err) return sendJson(res, 502, { ok: false, error: err.message });
      sendJson(res, 200, {
        ok: true,
        hlsId: sess.hlsId,
        hlsUrl: "/hls/" + sess.hlsId + "/index.m3u8",
        modeLabel: sess.modeLabel,
        startOffset: startSec,
      });
    });
  }

  // Detener streams web activos del cliente
  if (pathname === "/api/stream-stop") {
    var stopSid = String((u.query && u.query.sid) || "default");
    streamEngine.stopOwnerHls("web:" + stopSid);
    streamEngine.killWebMp4(stopSid);
    return sendJson(res, 200, { ok: true });
  }

  // Servir HLS unificado (Web hls.js + Google TV + Roku, TS y fMP4) con Content-Length, Range y HEAD
  var hlsMatch = /^\/(?:hls|hls-cast)\/([0-9a-f]+)\/([A-Za-z0-9_-]+\.(?:m3u8|ts|m4s|mp4))$/.exec(pathname);
  if (hlsMatch) {
    return streamEngine.serveHlsFile(hlsMatch[1], hlsMatch[2], req, res);
  }

  // Fallback Web fMP4 progresivo
  var streamMatch = /^\/stream\/([0-9a-f]+)\.mp4$/.exec(pathname);
  if (streamMatch) {
    var mp4Entry = webStreamCache[streamMatch[1]];
    if (!mp4Entry) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Stream expirado");
    }
    var fStart = Math.max(0, Math.floor(Number(u.query && u.query.start) || 0));
    var fAudio = Math.max(0, parseInt((u.query && u.query.audio) || "0", 10) || 0);
    var fMaxH = Math.max(0, parseInt((u.query && u.query.maxHeight) || "0", 10) || 0);
    var fSid = String((u.query && u.query.sid) || "default");
    streamEngine.stopOwnerHls("web:" + fSid);
    return streamEngine.streamWebMp4(mp4Entry, { start: fStart, audio: fAudio, maxHeight: fMaxH, sid: fSid }, req, res);
  }

  // Subtítulos WebVTT (/sub) o SRT desplazado (/sub-srt) con Content-Length exacto y HEAD
  if (pathname === "/sub" || pathname === "/sub-srt") {
    var wantSrt = pathname === "/sub-srt";
    var rawSubUrl = String((u.query && u.query.url) || "");
    var offsetSec = Math.max(0, Number(u.query && u.query.offset) || 0);
    var parsedSub;
    try { parsedSub = urlmod.parse(rawSubUrl); } catch (e) { parsedSub = null; }
    if (!parsedSub || !/^https?:$/.test(parsedSub.protocol || "") ||
        !/^(127\.0\.0\.1|localhost|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(parsedSub.hostname || "")) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("URL de subtítulo inválida");
    }
    var subMod = parsedSub.protocol === "https:" ? https : http;
    var subReq = subMod.get(rawSubUrl, { timeout: 12000 }, function (subRes) {
      if (subRes.statusCode !== 200) {
        subRes.resume();
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Error cargando subtítulo (" + subRes.statusCode + ")");
      }
      var chunks = [];
      subRes.on("data", function (c) { chunks.push(c); });
      subRes.on("end", function () {
        var rawTxt = Buffer.concat(chunks).toString("utf8");
        var outTxt = wantSrt ? streamEngine.convertToShiftedSrt(rawTxt, offsetSec) : streamEngine.convertToWebVtt(rawTxt, offsetSec);
        var buf = Buffer.from(outTxt, "utf8");
        res.writeHead(200, {
          "Content-Type": wantSrt ? "application/x-subrip; charset=utf-8" : "text/vtt; charset=utf-8",
          "Content-Length": buf.length,
          "Cache-Control": "no-cache",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(req.method === "HEAD" ? undefined : buf);
      });
    });
    subReq.on("error", function () {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Error descargando subtítulo");
    });
    return;
  }

  // Stream MPEG-TS directo para Samsung Smart TV / DLNA (VOD y TV en Vivo)
  var dlnaMatch = /^\/dlna-stream\/([0-9a-f]+)\.ts$/.exec(pathname);
  if (dlnaMatch) {
    var dEntry = dlnaStreams[dlnaMatch[1]];
    if (!dEntry) {
      res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
      return res.end("DLNA stream expired");
    }
    var dlnaCbs = {
      onMode: function (modeLabel) { castSession.onDlnaMode(dEntry.sessionNonce, modeLabel); },
      onEndedCleanly: function () { castSession.onDlnaEnded(dEntry.sessionNonce); },
    };
    if (dEntry.isLive) {
      return streamEngine.streamDlnaLiveTs(dEntry, req, res, dlnaCbs);
    }
    return streamEngine.streamDlnaTs(dEntry, req, res, dlnaCbs);
  }

  // =========================================================================
  // TV EN VIVO (Categorías, Canales, Reproducción Web HLS y Cast a TV)
  // =========================================================================
  function isSessionExpiredErr(err) {
    var m = String((err && err.message) || "");
    return /aaa100027|登录已过期|portal200001|unauthori|expired/i.test(m);
  }

  function runWithLiveAuthRetry(invokeFn, onResult) {
    var triedReset = false;
    var triedShared = false;
    function attempt() {
      invokeFn(function (err, a, b) {
        if (!err) return onResult(null, a, b);
        if (isSessionExpiredErr(err)) {
          if (!triedReset && magis.resetSessionAfterLiveFailure) {
            triedReset = true;
            console.log("[live] sesión expirada (" + err.message + "), renovando...");
            magis.resetSessionAfterLiveFailure();
            return attempt();
          }
          if (!triedShared && magis.loginSharedAccount) {
            triedShared = true;
            console.log("[live] probando cuenta compartida para TV en vivo...");
            return magis.loginSharedAccount(function (lErr, ok) {
              if (!lErr && ok) return attempt();
              onResult(err);
            });
          }
        }
        onResult(err, a, b);
      });
    }
    attempt();
  }

  if (pathname === "/api/live/categories" && req.method === "GET") {
    var forceLiveCat = u.query && u.query.refresh === "1";
    if (!forceLiveCat && liveCatCache.list.length && Date.now() - liveCatCache.at < LIVE_CAT_TTL) {
      return sendJson(res, 200, { ok: true, categories: liveCatCache.list }, req);
    }
    return runWithLiveAuthRetry(
      function (cb) { magis.getLiveCategories(cb); },
      function (err, list) {
        if (err) return sendJson(res, 502, { ok: false, error: err.message });
        var cleaned = (Array.isArray(list) ? list : []).map(function (c) {
          var rawName = String((c && c.name) || "").trim();
          var niceName = /^channellist$/i.test(rawName) ? "Todos" : rawName;
          return Object.assign({}, c, { name: niceName || "General" });
        });
        // Agregar categoría "Argentina" (canales públicos AR + ESPN AR vía iptv-org) si no viene en Magis
        if (!cleaned.some(function (c) { return /^argentina$/i.test(c.name); })) {
          var insertAt = Math.min(2, cleaned.length);
          cleaned.splice(insertAt, 0, { id: "ar_public", name: "Argentina", code: "ar_public" });
        }
        liveCatCache = { at: Date.now(), list: cleaned };
        sendJson(res, 200, { ok: true, categories: liveCatCache.list }, req);
      }
    );
  }

  if (pathname === "/api/live/channels" && req.method === "GET") {
    var colId = String((u.query && u.query.columnId) || "76182");
    var lForce = u.query && u.query.refresh === "1";

    if (colId === "ar_public") {
      return fetchArgentinaChannels(lForce, function (err, arList) {
        if (err) return sendJson(res, 502, { ok: false, error: err.message });
        sendJson(res, 200, { ok: true, channels: arList, hasMore: false }, req);
      });
    }

    var wantAll = u.query && u.query.all === "1";
    var lPage = Math.max(1, parseInt((u.query && u.query.page) || "1", 10) || 1);
    var lSize = Math.max(1, Math.min(250, parseInt((u.query && u.query.pageSize) || (wantAll ? "250" : "120"), 10) || 120));
    var lcKey = colId + ":" + (wantAll ? "all" : (lPage + ":" + lSize));
    var cachedCh = liveChanCache[lcKey];
    if (!lForce && cachedCh && Date.now() - cachedCh.at < LIVE_CHAN_TTL) {
      return sendJson(res, 200, { ok: true, channels: cachedCh.channels, hasMore: cachedCh.hasMore }, req);
    }

    if (wantAll) {
      var collected = [];
      var seenCode = {};
      var pageNum = 1;
      var fetchNextPage = function () {
        runWithLiveAuthRetry(
          function (cb) { magis.getLiveChannels(colId, pageNum, 250, cb); },
          function (err, channels, hasMore) {
            if (err && collected.length === 0) return sendJson(res, 502, { ok: false, error: err.message });
            (channels || []).forEach(function (c) {
              if (!c || !c.channelCode || seenCode[c.channelCode]) return;
              seenCode[c.channelCode] = true;
              collected.push({
                channelCode: c.channelCode,
                index: c.index,
                name: c.name,
                logo: healImageUrl(c.logo || ""),
                uhd: !!c.uhd,
                now: c.now || "En vivo",
              });
            });
            if (!err && hasMore && (channels || []).length > 0 && pageNum < 6) {
              pageNum += 1;
              return fetchNextPage();
            }
            liveChanCache[lcKey] = { at: Date.now(), channels: collected, hasMore: false };
            sendJson(res, 200, { ok: true, channels: collected, hasMore: false }, req);
          }
        );
      };
      return fetchNextPage();
    }

    return runWithLiveAuthRetry(
      function (cb) { magis.getLiveChannels(colId, lPage, lSize, cb); },
      function (err, channels, hasMore) {
        if (err) return sendJson(res, 502, { ok: false, error: err.message });
        var clean = (channels || []).map(function (c) {
          return {
            channelCode: c.channelCode,
            index: c.index,
            name: c.name,
            logo: healImageUrl(c.logo || ""),
            uhd: !!c.uhd,
            now: c.now || "En vivo",
          };
        });
        liveChanCache[lcKey] = { at: Date.now(), channels: clean, hasMore: !!hasMore };
        sendJson(res, 200, { ok: true, channels: clean, hasMore: !!hasMore }, req);
      }
    );
  }

  if (pathname === "/api/live/resolve" && req.method === "GET") {
    var chCode = String((u.query && u.query.channelCode) || "").trim();
    var lSid = String((u.query && u.query.sid) || "default");
    var lMaxH = Math.max(0, parseInt((u.query && u.query.maxHeight) || "0", 10) || 0);
    var lForceTranscode = u.query && u.query.forceTranscode === "1";
    if (!chCode) return sendJson(res, 400, { ok: false, error: "channelCode requerido" });
    streamEngine.killWebMp4(lSid);
    return resolveLiveChannelDirect(chCode, u.query && u.query.force === "1", function (err, liveStream) {
      if (err || !liveStream) {
        return sendJson(res, 502, { ok: false, error: (err && err.message) || "No se pudo resolver el canal" });
      }
      streamEngine.startLiveHlsSession(liveStream.localProxyPath, {
        ownerKey: "web:" + lSid,
        maxHeight: lMaxH,
        deviceProfile: "web",
        forceTranscode: lForceTranscode,
      }, function (hlsErr, sess) {
        if (hlsErr) return sendJson(res, 502, { ok: false, error: hlsErr.message });
        sendJson(res, 200, {
          ok: true,
          channelCode: chCode,
          name: liveStream.name,
          hlsId: sess.hlsId,
          hlsUrl: "/hls/" + sess.hlsId + "/index.m3u8",
          modeLabel: sess.modeLabel,
          isLive: true,
        });
      });
    });
  }

  if (pathname === "/api/cast/logs" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, logs: streamEngine.getPlaybackLogs() }, req);
  }

  // =========================================================================
  // CAST A TV (100% DESCUBRIMIENTO AUTOMÁTICO: Google TV + Samsung + Roku)
  // =========================================================================
  if (pathname === "/api/cast/devices" && req.method === "GET") {
    var forceRefresh = u.query && u.query.refresh === "1";
    var cached = castEngine.getCachedDevices();
    if (!forceRefresh && cached.at > 0 && Date.now() - cached.at < 35000) {
      return sendJson(res, 200, { ok: true, devices: cached.devices, cached: true, active: castSession.getStatusSnapshot() }, req);
    }
    return castEngine.discoverDevices(LAN_IP, function (err, devices) {
      if (err) return sendJson(res, 500, { ok: false, error: err.message });
      sendJson(res, 200, { ok: true, devices: devices, cached: false, active: castSession.getStatusSnapshot() }, req);
    });
  }

  // Helper 1-clic para abrir Media Assistant en Roku OS 11.5+
  if (pathname === "/api/cast/roku-install" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err || !body) return sendJson(res, 400, { ok: false, error: "JSON inválido" });
      var host = String(body.host || "").trim();
      var port = parseInt(body.port, 10) || 8060;
      castEngine.installRokuMediaAssistant(host, port, function (iErr) {
        if (iErr) return sendJson(res, 502, { ok: false, error: iErr.message });
        sendJson(res, 200, { ok: true, message: "Se abrió Media Assistant en tu Roku para instalarlo." });
      });
    });
  }

  if (pathname === "/api/cast/status" && req.method === "GET") {
    return sendJson(res, 200, castSession.getStatusSnapshot());
  }

  if (pathname === "/api/cast/play" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err || !body) return sendJson(res, (err && err.statusCode) || 400, { ok: false, error: (err && err.message) || "JSON inválido" });
      castSession.playVod(body, function (cErr, result) {
        if (cErr) return sendJson(res, cErr.statusCode || 502, { ok: false, error: cErr.message });
        sendJson(res, 200, result);
      });
    });
  }

  if (pathname === "/api/cast/play-live" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err || !body) return sendJson(res, (err && err.statusCode) || 400, { ok: false, error: (err && err.message) || "JSON inválido" });
      castSession.playLive(body, function (cErr, result) {
        if (cErr) return sendJson(res, cErr.statusCode || 502, { ok: false, error: cErr.message });
        sendJson(res, 200, result);
      });
    });
  }

  if (pathname === "/api/cast/control" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err || !body) return sendJson(res, (err && err.statusCode) || 400, { ok: false, error: (err && err.message) || "JSON inválido" });
      castSession.control(body, function (cErr, result) {
        if (cErr) return sendJson(res, cErr.statusCode || 502, { ok: false, error: cErr.message });
        sendJson(res, 200, result);
      });
    });
  }

  // API VOD directa (home, search, detail)
  if (pathname === "/api/home" || pathname === "/api/search" || pathname === "/api/detail") {
    var cmd = pathname.slice(5);
    var payload = {};
    if (u.query && u.query.q) {
      try { payload = JSON.parse(u.query.q); } catch (e) {}
    }
    return callVod(cmd, payload, function (err, data) {
      if (err) return sendJson(res, 502, { returnValue: false, errorText: err.message });
      sendJson(res, 200, data, req);
    });
  }

  // Fallback SPA para rutas directas (/movies, /catalogs/netflix/movie, /title/tt123, /search?q=...)
  if ((req.method === "GET" || req.method === "HEAD") && !/^\/(?:api|hls|hls-cast|stream|dlna-stream|sub|sub-srt)(?:\/|$)/.test(pathname) && !/\.[a-z0-9]+$/i.test(pathname)) {
    if (serveStaticFile("/", req, res)) return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

// Apagado limpio
var shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[jellytv] Recibida señal " + signal + ", limpiando procesos FFmpeg y cachés...");
  try { clearInterval(pruneInterval); } catch (e) {}
  castSession.teardown(false);
  streamEngine.shutdownAll();
  flushUserStateSync();
  catalogEngine.flushCacheSync();
  try { webServer.close(); } catch (e) {}
  setTimeout(function () { process.exit(0); }, 250);
}
process.on("SIGTERM", function () { gracefulShutdown("SIGTERM"); });
process.on("SIGINT", function () { gracefulShutdown("SIGINT"); });

webServer.keepAliveTimeout = 65000;
webServer.headersTimeout = 66000;

webServer.listen(WEB_PORT, "0.0.0.0", function () {
  console.log("=================================================================");
  console.log("  JELLYTV PLATAFORMA WEB v" + pkg.version);
  console.log("  - App Web        : http://" + LAN_IP + ":" + WEB_PORT);
  console.log("  - Cast TV Auto   : Google TV · Samsung Smart TV · Roku");
  console.log("  - Streaming      : HLS + " + (streamEngine.HAS_VAAPI ? "VA-API HW H.264" : "CPU libx264") + (streamEngine.HAS_FFPROBE ? " + FFprobe" : ""));
  console.log("  - Health         : http://" + LAN_IP + ":" + WEB_PORT + "/health");
  console.log("=================================================================");

  // Descubrimiento inicial de TVs en segundo plano (0ms al abrir el modal de TVs)
  setTimeout(function () {
    castEngine.discoverDevices(LAN_IP, function (_, devs) {
      console.log("[cast] descubrimiento inicial: " + (devs ? devs.length : 0) + " TV(s) detectada(s)");
    });
  }, 1500);

  // Refresco periódico silencioso de TVs cada 5 min (solo SSDP/mDNS y omitido mientras hay Cast activo para no saturar Wi-Fi)
  var tvTimer = setInterval(function () {
    if (castSession.getActive()) return;
    castEngine.discoverDevices(LAN_IP, { skipTcpScan: true }, function () {});
  }, 300000);
  if (tvTimer.unref) tvTimer.unref();

  // Pre-calentar índice local y cachés semanales de plataformas en segundo plano
  setTimeout(function () {
    callVod("home", { root: "movies", pageNum: 1 }, function () {});
    callVod("home", { root: "series", pageNum: 1 }, function () {});
    callVod("home", { root: "featured", pageNum: 1 }, function () {});
    catalogEngine.startBackgroundWarmup(callVod);
  }, 2500);
});
