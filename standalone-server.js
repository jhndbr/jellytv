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

// 3. Parches en memoria para magis.js y proxy.js (estabilidad CDN, concurrencia, tolerancia DPI)
var origCompile = Module.prototype._compile;
Module.prototype._compile = function (content, filename) {
  if (filename && filename.indexOf("magis.js") !== -1) {
    content = content.replace(
      /return\s+(\w+)\s*=\s*\1\.replace\(\/\^http:\\\/\\\/\/i\s*,\s*"https:\/\/"\)\s*,\s*\/\^https:\\\/\\\/\/\.test\(\1\)\?\1:"https:\/\/"\+\1/,
      'return /^https?:\\/\\//i.test($1) ? $1 : "http://" + $1'
    );
  }
  if (filename && filename.indexOf("proxy.js") !== -1) {
    content = content
      .replace(/http:\/\/127\.0\.0\.1:/g, "http://" + LAN_IP + ":")
      .replace(/HOST\s*=\s*"127\.0\.0\.1"/g, 'HOST = "' + LAN_IP + '"')
      .replace(/MAX_TOKENS\s*=\s*6/g, "MAX_TOKENS = 2000")
      .replace(/maxSockets\s*:\s*4\b/g, "maxSockets: 48")
      .replace(/Connection\s*:\s*"keep-alive"/g, 'Connection: "close"')
      .replace(
        /\/hls\/"\s*\+\s*(\w+)\s*\+\s*"\/"\s*\+\s*base64Url\(urlmod\.resolve\((\w+)\s*,\s*(\w+)\)\)/,
        '/hls/" + $1 + "/" + base64Url(urlmod.resolve($2, $3)) + (/\\.ts(\\?|$)/i.test($3) ? ".ts" : /\\.m3u8(\\?|$)/i.test($3) ? ".m3u8" : "")'
      )
      .replace(
        /\/\^\\\/hls\\\/\(\[a-f0-9\]\{24\}\)\\\/\(\[A-Za-z0-9_-\]\+\)\$\/\.exec\(/,
        '/^\\/hls\\/([a-f0-9]{24})\\/([A-Za-z0-9_-]+?)(?:\\.(?:ts|m3u8))?$/.exec('
      )
      .replace(
        /activeToken\s*!==\s*(\w+)\s*&&\s*\(killActiveStreams\(\)\s*,\s*\(?activeToken\s*=\s*\1\)?\);/,
        "activeToken = $1;"
      )
      .replace(
        /(\w+)\.url\s*=\s*\1\.url\.replace\(\/\^https:\\\/\\\/\/i\s*,\s*"http:\/\/"\)\s*,\s*\1\.resolvedIp\s*=\s*""/,
        '$1.url = $1.url.replace(/^https:\\/\\//i, "http://"), $1._maskSni = false, $1.resolvedIp = ""'
      )
      .replace(
        /"HEAD"===(\w+)\.method\)return (\w+)\.writeHead\((\w+)\.statusCode\|\|200,(\w+)\),\2\.end\(\),void \3\.resume\(\)/,
        '"HEAD"===$1.method)return ($2.headersSent||$2.finished?void 0:($2.writeHead($3.statusCode||200,$4),$2.end())),void $3.resume()'
      )
      .replace(
        /(\w+)\.writeHead\((\w+)\.statusCode\|\|200,(\w+)\),\2\.on\("error",function\(\)\{p\(\)\}\),\2\.pipe\(\1\)/,
        'if($1.headersSent||$1.finished){try{$2.resume()}catch(err){}return}$1.writeHead($2.statusCode||200,$3),$2.on("error",function(){p()}),$2.pipe($1)'
      );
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
var streamEngine = require("./stream-engine");
var castEngine = require("./cast-engine");
var catalogEngine = require("./catalog-engine");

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

function resolveLiveChannelDirect(channelCode, force, cb) {
  if (typeof force === "function") { cb = force; force = false; }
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
var dlnaStreams = {};
var DLNA_STREAM_TTL = 45 * 60 * 1000;
var activeCast = null;
var castOpSeq = 0;
var lastCastStopAt = 0;
var lastStoppedDeviceId = "";

function buildResolvedStreamEntry(data, cb) {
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

  // Inspección rápida con ffprobe para conocer códec real, 10-bit, altura, duración y pistas reales
  streamEngine.probeStream(localProxy, function (_, probe) {
    var audioTracks = probe && probe.audioTracks && probe.audioTracks.length ? probe.audioTracks : fallbackAudios;
    var entry = {
      at: Date.now(),
      proxyPath: localProxy,
      url: data.url,
      codec: (probe && probe.videoCodec ? probe.videoCodec.toUpperCase() : codec) || "H264",
      videoCodec: (probe && probe.videoCodec) || "",
      is10Bit: !!(probe && probe.is10Bit),
      width: (probe && probe.width) || 0,
      height: (probe && probe.height) || 0,
      mime: mime,
      isHevc: (probe && probe.videoCodec ? probe.videoCodec !== "h264" : isHevcHint),
      duration: (probe && probe.duration > 0 ? probe.duration : Number(data.duration) || 0),
      audioTracks: audioTracks,
      subtitles: subs,
    };
    cb(entry);
  });
}

function teardownActiveCast(sendStopToTv, cb) {
  cb = typeof cb === "function" ? cb : function () {};
  streamEngine.killActiveDlnaFf();
  streamEngine.stopOwnerHls("cast");
  if (!activeCast) return cb();
  var prev = activeCast;
  activeCast = null;
  if (prev.nextTimer) { clearTimeout(prev.nextTimer); prev.nextTimer = null; }
  if (prev.client) {
    if (sendStopToTv) {
      lastCastStopAt = Date.now();
      lastStoppedDeviceId = (prev.device && prev.device.id) || "";
      var done = false;
      var finish = function () {
        if (done) return;
        done = true;
        try { prev.client.destroy(); } catch (e) {}
        cb();
      };
      var guard = setTimeout(finish, 1100);
      try {
        prev.client.stop(function () {
          clearTimeout(guard);
          finish();
        });
      } catch (e) {
        clearTimeout(guard);
        finish();
      }
      return;
    } else {
      try { prev.client.destroy(); } catch (e) {}
    }
  }
  cb();
}

function getNextSeasonObj(cast) {
  if (!cast || !Array.isArray(cast.seasons) || cast.seasons.length < 2) return null;
  var curIdx = cast.seasons.findIndex(function (s) { return s && s.id === cast.seriesId; });
  if (curIdx >= 0 && curIdx < cast.seasons.length - 1) return cast.seasons[curIdx + 1];
  return null;
}

function hasNextCastEpisode(cast) {
  if (!cast || !cast.seriesId) return false;
  var eps = cast.episodes || [];
  if (cast.epIndex >= 0 && cast.epIndex < eps.length - 1) return true;
  if (cast.epIndex >= 0 && cast.epIndex === eps.length - 1 && getNextSeasonObj(cast)) return true;
  return false;
}

function hasPrevCastEpisode(cast) {
  return !!(cast && cast.seriesId && Array.isArray(cast.episodes) && cast.epIndex > 0);
}

function getNextEpisodePreview(cast) {
  if (!cast || !cast.seriesId) return "";
  var eps = cast.episodes || [];
  if (cast.epIndex >= 0 && cast.epIndex < eps.length - 1) {
    var nxt = eps[cast.epIndex + 1];
    var num = nxt.number || (cast.epIndex + 2);
    var nm = String(nxt.title || ("Episodio " + num)).replace(/^.*_[0-9]+$/, "Episodio " + num);
    return "Ep " + num + (nm && nm !== "Episodio " + num ? " · " + nm : "");
  }
  var nextSeason = getNextSeasonObj(cast);
  if (nextSeason) return "Temporada " + (nextSeason.number || "siguiente") + " · Ep 1";
  return "";
}

function hydrateCastEpisodeQueue(cast) {
  if (!cast || !cast.seriesId) return;
  var sid = cast.seriesId;
  var cid = cast.contentId;
  callVod("detail", { contentId: sid }, function (err, det) {
    if (err || !det || !activeCast || activeCast.seriesId !== sid) return;
    var eps = Array.isArray(det.episodes) ? det.episodes : [];
    var rawSeasons = Array.isArray(det.seasons) ? det.seasons : [];
    var seen = {};
    var seasons = rawSeasons.filter(function (s) {
      if (!s || !s.id || seen[s.id]) return false;
      seen[s.id] = true;
      return true;
    });
    if (eps.length && (!activeCast.episodes || !activeCast.episodes.length)) {
      activeCast.episodes = eps.map(function (e, i) {
        return { id: e.id, number: e.number || (i + 1), title: e.title || ("Episodio " + (e.number || (i + 1))), duration: e.duration || "" };
      });
    }
    if (seasons.length) activeCast.seasons = seasons;
    var foundIdx = (activeCast.episodes || []).findIndex(function (e) { return e.id === cid; });
    if (foundIdx >= 0) activeCast.epIndex = foundIdx;
  });
}

function getCastStatusSnapshot() {
  if (!activeCast) return { active: false };
  var isLive = !!activeCast.isLive;
  var realPos = isLive ? 0 : Math.max(0, Math.floor((activeCast.seekOffset || 0) + (activeCast.currentTime || 0)));
  var channels = activeCast.channels || [];
  var chIdx = typeof activeCast.channelIndex === "number" ? activeCast.channelIndex : -1;
  var hasNextCh = isLive && channels.length > 1 && chIdx >= 0;
  var hasPrevCh = isLive && channels.length > 1 && chIdx >= 0;
  var nextChName = hasNextCh ? (channels[(chIdx + 1) % channels.length].name || "") : "";
  return {
    active: true,
    isLive: isLive,
    device: activeCast.device,
    contentId: activeCast.contentId,
    seriesId: activeCast.seriesId,
    channelCode: activeCast.channelCode || "",
    title: activeCast.title,
    subtitle: activeCast.subtitle,
    poster: activeCast.poster,
    playerState: activeCast.playerState || "BUFFERING",
    currentTime: realPos,
    duration: isLive ? 0 : (activeCast.duration || 0),
    volume: activeCast.volume,
    audioIndex: activeCast.audioIndex,
    audioTracks: isLive ? [] : (activeCast.audioTracks || []),
    subtitles: isLive ? [] : (activeCast.subtitles || []),
    subIndex: isLive ? -1 : activeCast.subIndex,
    maxHeight: activeCast.maxHeight || 0,
    modeLabel: activeCast.modeLabel || "",
    profileLabel: (activeCast.device && activeCast.device.profileLabel) || "",
    error: activeCast.error || "",
    isSeries: !isLive && !!activeCast.seriesId,
    epIndex: activeCast.epIndex,
    totalEpisodes: (activeCast.episodes || []).length,
    hasNextEpisode: isLive ? hasNextCh : hasNextCastEpisode(activeCast),
    hasPrevEpisode: isLive ? hasPrevCh : hasPrevCastEpisode(activeCast),
    nextEpisodeTitle: isLive ? nextChName : getNextEpisodePreview(activeCast),
    hasNextChannel: hasNextCh,
    hasPrevChannel: hasPrevCh,
    channelIndex: chIdx,
    totalChannels: channels.length,
    autoNextEnabled: !isLive && !!activeCast.autoNextEnabled,
    upNextStatus: activeCast.upNextStatus || "",
  };
}

function launchCastMediaOnCurrentSession(startSec, audioIdx, subIdx, cb, forceTranscode) {
  var cast = activeCast;
  if (!cast || !cast.streamEntry) return cb(new Error("Sin sesión de Cast activa"));
  streamEngine.stopOwnerHls("cast");
  if (cast.nextTimer) { clearTimeout(cast.nextTimer); cast.nextTimer = null; }

  var offset = Math.max(0, Math.floor(Number(startSec) || 0));
  var aIdx = Math.max(0, parseInt(audioIdx, 10) || 0);
  var sIdx = subIdx !== undefined && subIdx !== null ? parseInt(subIdx, 10) : cast.subIndex;
  var sessionNonce = crypto.randomBytes(6).toString("hex");

  cast.sessionNonce = sessionNonce;
  cast.loadingMedia = true;
  cast.ffEndedCleanly = false;
  cast.hlsId = "";
  cast.seekOffset = offset;
  cast.currentTime = 0;
  cast.audioIndex = aIdx;
  cast.subIndex = isNaN(sIdx) ? -1 : sIdx;
  cast.playerState = "BUFFERING";
  cast.error = "";

  var isStillValid = function () {
    return activeCast === cast && cast.sessionNonce === sessionNonce;
  };

  var baseLan = "http://" + LAN_IP + ":" + WEB_PORT;
  var selSub = cast.subIndex >= 0 && cast.subtitles && cast.subtitles[cast.subIndex]
    ? cast.subtitles[cast.subIndex]
    : null;
  var srtUrl = selSub ? (baseLan + selSub.url.replace(/^\/sub\?/, "/sub-srt?") + "&offset=" + offset) : "";

  // 1) Samsung Smart TV / DLNA -> MPEG-TS con metadatos DIDL-Lite completos (duración + poster + SRT)
  if (cast.device && cast.device.type === "dlna") {
    streamEngine.killActiveDlnaFf();
    var dlnaToken = crypto.randomBytes(8).toString("hex");
    dlnaStreams[dlnaToken] = Object.assign({}, cast.streamEntry, {
      at: Date.now(),
      sessionNonce: sessionNonce,
      start: offset,
      audio: aIdx,
      maxHeight: cast.maxHeight || 0,
      deviceProfile: cast.device,
      forceTranscode: !!forceTranscode,
      subtitleUrl: srtUrl,
    });
    cast.modeLabel = !forceTranscode && streamEngine.canDirectCopy(cast.streamEntry, cast.maxHeight, cast.device)
      ? "Direct Copy"
      : (streamEngine.HAS_VAAPI ? "VA-API H.264" : "CPU H.264");
    var dlnaUrl = baseLan + "/dlna-stream/" + dlnaToken + ".ts";
    return cast.client.play({
      url: dlnaUrl,
      contentType: "video/mpeg",
      title: cast.title + (cast.subtitle ? " · " + cast.subtitle : ""),
      subtitle: cast.subtitle,
      poster: cast.poster,
      duration: Math.max(0, (cast.duration || 0) - offset),
      subtitleUrl: srtUrl,
    }, function (playErr) {
      if (!isStillValid()) return cb(new Error("Sesión cancelada"));
      cast.loadingMedia = false;
      if (playErr) {
        cast.error = playErr.message;
        return cb(playErr);
      }
      cast.playerState = "PLAYING";
      cb(null, getCastStatusSnapshot());
    });
  }

  // 2) Google TV / Chromecast y Roku -> HLS unificado con perfil por dispositivo y fallback automático
  streamEngine.startHlsSession(cast.streamEntry, {
    ownerKey: "cast",
    start: offset,
    audio: aIdx,
    maxHeight: cast.maxHeight || 0,
    deviceProfile: cast.device,
    forceTranscode: !!forceTranscode,
    onEndedCleanly: function () {
      if (isStillValid()) {
        cast.ffEndedCleanly = true;
      }
    },
  }, function (hlsErr, sess) {
    if (!isStillValid()) {
      if (sess && sess.hlsId) streamEngine.stopHlsSession(sess.hlsId);
      return cb(new Error("Sesión cancelada"));
    }
    if (hlsErr) {
      cast.loadingMedia = false;
      cast.error = hlsErr.message;
      return cb(hlsErr);
    }
    cast.hlsId = sess.hlsId;
    cast.modeLabel = sess.modeLabel;

    var hlsUrl = baseLan + "/hls/" + sess.hlsId + "/index.m3u8";
    var absSubs = (cast.subtitles || []).map(function (s) {
      return { lang: s.lang, label: s.label, url: baseLan + s.url + "&offset=" + offset };
    });

    cast.client.play({
      url: hlsUrl,
      contentType: "application/vnd.apple.mpegurl",
      title: cast.title,
      subtitle: cast.subtitle,
      poster: cast.poster,
      subtitles: absSubs,
      subtitleUrl: srtUrl,
      activeSubTrackId: cast.subIndex >= 0 ? cast.subIndex + 1 : 0,
    }, function (playErr) {
      if (!isStillValid()) {
        streamEngine.stopHlsSession(sess.hlsId);
        return cb(new Error("Sesión cancelada"));
      }
      // Fallback automático: si la TV rechazó Direct Copy (LOAD_FAILED), reintentar transcodificando
      if (playErr && playErr.isLoadFailed && !forceTranscode && /^Direct Copy/i.test(cast.modeLabel || "")) {
        console.log("[cast] TV rechazó Direct Copy (" + playErr.message + "), cambiando automáticamente a transcodificación...");
        streamEngine.logPlaybackEvent({
          kind: "cast-fallback",
          device: (cast.device && cast.device.name) || "",
          profile: (cast.device && cast.device.profileId) || "",
          error: playErr.message,
        });
        return launchCastMediaOnCurrentSession(offset, aIdx, sIdx, cb, true);
      }
      cast.loadingMedia = false;
      if (playErr) {
        cast.error = playErr.message;
        streamEngine.logPlaybackEvent({
          kind: "cast-error",
          device: (cast.device && cast.device.name) || "",
          profile: (cast.device && cast.device.profileId) || "",
          error: playErr.message,
        });
        return cb(playErr);
      }
      cast.playerState = "PLAYING";
      cb(null, getCastStatusSnapshot());
    });
  });
}

function launchCastLiveOnCurrentSession(cb, forceTranscode) {
  var cast = activeCast;
  if (!cast || !cast.liveStream) return cb(new Error("Sin canal en vivo activo"));
  streamEngine.stopOwnerHls("cast");
  if (cast.nextTimer) { clearTimeout(cast.nextTimer); cast.nextTimer = null; }

  var sessionNonce = crypto.randomBytes(6).toString("hex");
  cast.sessionNonce = sessionNonce;
  cast.loadingMedia = true;
  cast.hlsId = "";
  cast.playerState = "BUFFERING";
  cast.error = "";

  var isStillValid = function () {
    return activeCast === cast && cast.sessionNonce === sessionNonce;
  };
  var baseLan = "http://" + LAN_IP + ":" + WEB_PORT;

  // 1) Samsung DLNA -> MPEG-TS Live continuo
  if (cast.device && cast.device.type === "dlna") {
    streamEngine.killActiveDlnaFf();
    var dlnaToken = crypto.randomBytes(8).toString("hex");
    dlnaStreams[dlnaToken] = {
      at: Date.now(),
      sessionNonce: sessionNonce,
      proxyPath: cast.liveStream.localProxyPath,
      isLive: true,
      maxHeight: cast.maxHeight || 0,
      deviceProfile: cast.device,
      forceTranscode: !!forceTranscode,
    };
    cast.modeLabel = forceTranscode ? (streamEngine.HAS_VAAPI ? "LIVE VA-API" : "LIVE CPU") : "LIVE Direct Copy";
    var dlnaUrl = baseLan + "/dlna-stream/" + dlnaToken + ".ts";
    return cast.client.play({
      url: dlnaUrl,
      contentType: "video/mpeg",
      title: cast.title,
      subtitle: "TV en Vivo",
      poster: cast.poster,
      isLive: true,
    }, function (playErr) {
      if (!isStillValid()) return cb(new Error("Sesión cancelada"));
      cast.loadingMedia = false;
      if (playErr) {
        cast.error = playErr.message;
        return cb(playErr);
      }
      cast.playerState = "PLAYING";
      cb(null, getCastStatusSnapshot());
    });
  }

  // 2) Google TV / Android TV / Chromecast y Roku -> HLS Live con ventana deslizante
  streamEngine.startLiveHlsSession(cast.liveStream.localProxyPath, {
    ownerKey: "cast",
    maxHeight: cast.maxHeight || 0,
    deviceProfile: cast.device,
    forceTranscode: !!forceTranscode,
  }, function (hlsErr, sess) {
    if (!isStillValid()) {
      if (sess && sess.hlsId) streamEngine.stopHlsSession(sess.hlsId);
      return cb(new Error("Sesión cancelada"));
    }
    if (hlsErr) {
      cast.loadingMedia = false;
      cast.error = hlsErr.message;
      return cb(hlsErr);
    }
    cast.hlsId = sess.hlsId;
    cast.modeLabel = sess.modeLabel;
    var hlsUrl = baseLan + "/hls/" + sess.hlsId + "/index.m3u8";
    cast.client.play({
      url: hlsUrl,
      contentType: "application/vnd.apple.mpegurl",
      title: cast.title,
      subtitle: "TV en Vivo",
      poster: cast.poster,
      isLive: true,
    }, function (playErr) {
      if (!isStillValid()) {
        streamEngine.stopHlsSession(sess.hlsId);
        return cb(new Error("Sesión cancelada"));
      }
      if (playErr && playErr.isLoadFailed && !forceTranscode && /^LIVE Direct Copy/i.test(cast.modeLabel || "")) {
        console.log("[cast-live] TV rechazó LIVE Direct Copy, cambiando a transcodificación...");
        return launchCastLiveOnCurrentSession(cb, true);
      }
      cast.loadingMedia = false;
      if (playErr) {
        cast.error = playErr.message;
        return cb(playErr);
      }
      cast.playerState = "PLAYING";
      cb(null, getCastStatusSnapshot());
    });
  });
}

function switchCastLiveChannel(delta, cb) {
  cb = cb || function () {};
  if (!activeCast || !activeCast.isLive) return cb(new Error("No hay canal en vivo activo en TV"));
  var cast = activeCast;
  var channels = cast.channels || [];
  if (channels.length < 2) return cb(new Error("No hay otros canales en la lista"));
  var nextIdx = (cast.channelIndex + delta + channels.length) % channels.length;
  var ch = channels[nextIdx];
  if (!ch || !ch.channelCode) return cb(new Error("Canal inválido"));

  cast.upNextStatus = "Sintonizando " + (ch.name || ch.channelCode) + "...";
  cast.playerState = "BUFFERING";
  resolveLiveChannelDirect(ch.channelCode, false, function (rErr, liveStream) {
    if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
    if (rErr || !liveStream) {
      cast.upNextStatus = "";
      cast.error = (rErr && rErr.message) || "No se pudo sintonizar el canal";
      return cb(new Error(cast.error));
    }
    cast.channelIndex = nextIdx;
    cast.channelCode = ch.channelCode;
    cast.contentId = "live:" + ch.channelCode;
    cast.title = ch.name || liveStream.name || ch.channelCode;
    cast.subtitle = "TV en Vivo";
    cast.poster = ch.logo || "";
    cast.liveStream = liveStream;
    cast.upNextStatus = "";
    launchCastLiveOnCurrentSession(cb);
  });
}

function advanceCastEpisode(delta, isAuto, cb) {
  cb = cb || function () {};
  if (!activeCast || !activeCast.seriesId) return cb(new Error("No hay serie activa en TV"));
  if (activeCast.advancingNext) return cb(null, getCastStatusSnapshot());

  var cast = activeCast;
  var eps = cast.episodes || [];
  var targetIdx = cast.epIndex + delta;

  function launchResolvedEp(targetSeriesId, targetEpisodes, epIdx, showTitleOverride) {
    var ep = targetEpisodes[epIdx];
    if (!ep || !ep.id) {
      cast.advancingNext = false;
      cast.upNextStatus = "";
      return cb(new Error("No hay más episodios disponibles"));
    }
    var epNum = ep.number || (epIdx + 1);
    var cleanName = String(ep.title || ("Episodio " + epNum)).replace(/^.*_[0-9]+$/, "Episodio " + epNum);
    var epSubLabel = "Episodio " + epNum + (cleanName !== "Episodio " + epNum ? " · " + cleanName : "");

    var prevAudioCode = cast.audioTracks && cast.audioTracks[cast.audioIndex] ? cast.audioTracks[cast.audioIndex].code : "";
    var prevSubLang = cast.subIndex >= 0 && cast.subtitles && cast.subtitles[cast.subIndex] ? cast.subtitles[cast.subIndex].lang : "";

    console.log("[cast-autonext] " + (isAuto ? "Auto-avanzando" : "Cambiando") + " a " + cast.title + " - " + epSubLabel);
    cast.upNextStatus = "Cargando " + epSubLabel + "...";
    cast.playerState = "BUFFERING";

    callVodRaw("resolve", { contentId: ep.id, seriesContentId: targetSeriesId }, function (rErr, data) {
      if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
      if (rErr || !data || !data.returnValue || !data.proxyPath) {
        cast.advancingNext = false;
        cast.upNextStatus = "";
        cast.error = (rErr && rErr.message) || "Error cargando siguiente episodio";
        return cb(new Error(cast.error));
      }

      buildResolvedStreamEntry(data, function (entry) {
        if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
        var nextAudioIdx = streamEngine.pickPreferredAudio(entry.audioTracks, prevAudioCode);
        var nextSubIdx = prevSubLang ? streamEngine.pickMatchingSubtitle(entry.subtitles, prevSubLang) : -1;

        cast.seriesId = targetSeriesId;
        cast.episodes = targetEpisodes;
        cast.epIndex = epIdx;
        cast.contentId = ep.id;
        if (showTitleOverride) cast.title = showTitleOverride;
        cast.subtitle = epSubLabel;
        cast.duration = entry.duration || parseDurationSec(ep.duration) || 0;
        cast.streamEntry = entry;
        cast.audioTracks = entry.audioTracks;
        cast.subtitles = entry.subtitles;
        cast.ffEndedCleanly = false;
        cast.upNextStatus = "";

        updateServerProgress(targetSeriesId, {
          item: { id: targetSeriesId, title: cast.title, poster: cast.poster || "", kind: "serie", type: "teleplay" },
          position: 1,
          duration: cast.duration || 0,
          epId: ep.id,
          epLabel: "Ep " + epNum,
        });

        launchCastMediaOnCurrentSession(0, nextAudioIdx, nextSubIdx, function (lErr, snap) {
          cast.advancingNext = false;
          if (lErr) return cb(lErr);
          cb(null, snap);
        });
      });
    });
  }

  cast.advancingNext = true;
  if (targetIdx >= 0 && targetIdx < eps.length) {
    return launchResolvedEp(cast.seriesId, eps, targetIdx);
  }

  if (delta > 0 && targetIdx >= eps.length) {
    var nextSeason = getNextSeasonObj(cast);
    if (nextSeason && nextSeason.id) {
      cast.upNextStatus = "Cargando siguiente temporada...";
      return callVod("detail", { contentId: nextSeason.id }, function (sErr, sDet) {
        if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
        var sEps = !sErr && sDet && Array.isArray(sDet.episodes) ? sDet.episodes : [];
        if (!sEps.length) {
          cast.advancingNext = false;
          cast.upNextStatus = "";
          return cb(new Error("No hay episodios en la siguiente temporada"));
        }
        var mapped = sEps.map(function (e, i) {
          return { id: e.id, number: e.number || (i + 1), title: e.title || ("Episodio " + (e.number || (i + 1))), duration: e.duration || "" };
        });
        launchResolvedEp(nextSeason.id, mapped, 0, (sDet.item && sDet.item.title) || cast.title);
      });
    }
  }

  cast.advancingNext = false;
  cb(new Error("No hay otro episodio disponible"));
}

// ============================================================================
// MANTENIMIENTO PERIÓDICO (Cachés + sesiones inactivas + auto-discovery TVs)
// ============================================================================
function pruneAll() {
  var now = Date.now();
  Object.keys(webStreamCache).forEach(function (k) {
    if (now - webStreamCache[k].at > WEB_STREAM_TTL) delete webStreamCache[k];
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
    return sendJson(res, 200, {
      ok: true,
      version: pkg.version,
      uptime: Math.floor((Date.now() - STARTED_AT) / 1000),
      vaapi: streamEngine.HAS_VAAPI,
      ffprobe: streamEngine.HAS_FFPROBE,
      lanIp: LAN_IP,
      activeCast: activeCast ? {
        device: activeCast.device.name,
        type: activeCast.device.type,
        profile: activeCast.device.profileId || "",
        isLive: !!activeCast.isLive,
        title: activeCast.title,
        state: activeCast.playerState,
        mode: activeCast.modeLabel || "",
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
      buildResolvedStreamEntry(data, function (entry) {
        var token = crypto.randomBytes(10).toString("hex");
        webStreamCache[token] = entry;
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

  // Servir HLS unificado (Web hls.js + Google TV + Roku) con Content-Length, Range y HEAD
  var hlsMatch = /^\/(?:hls|hls-cast)\/([0-9a-f]+)\/([A-Za-z0-9_-]+\.(?:m3u8|ts))$/.exec(pathname);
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
      onMode: function (modeLabel) {
        if (activeCast && activeCast.sessionNonce === dEntry.sessionNonce) activeCast.modeLabel = modeLabel;
      },
      onEndedCleanly: function () {
        if (activeCast && activeCast.sessionNonce === dEntry.sessionNonce) activeCast.ffEndedCleanly = true;
      },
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
        liveCatCache = { at: Date.now(), list: Array.isArray(list) ? list : [] };
        sendJson(res, 200, { ok: true, categories: liveCatCache.list }, req);
      }
    );
  }

  if (pathname === "/api/live/channels" && req.method === "GET") {
    var colId = (u.query && u.query.columnId) || 76182;
    var lPage = Math.max(1, parseInt((u.query && u.query.page) || "1", 10) || 1);
    var lSize = Math.max(1, Math.min(250, parseInt((u.query && u.query.pageSize) || "120", 10) || 120));
    var lForce = u.query && u.query.refresh === "1";
    var lcKey = colId + ":" + lPage + ":" + lSize;
    var cachedCh = liveChanCache[lcKey];
    if (!lForce && cachedCh && Date.now() - cachedCh.at < LIVE_CHAN_TTL) {
      return sendJson(res, 200, { ok: true, channels: cachedCh.channels, hasMore: cachedCh.hasMore }, req);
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
      return sendJson(res, 200, { ok: true, devices: cached.devices, cached: true, active: getCastStatusSnapshot() }, req);
    }
    return castEngine.discoverDevices(LAN_IP, function (err, devices) {
      if (err) return sendJson(res, 500, { ok: false, error: err.message });
      sendJson(res, 200, { ok: true, devices: devices, cached: false, active: getCastStatusSnapshot() }, req);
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
    return sendJson(res, 200, getCastStatusSnapshot());
  }

  if (pathname === "/api/cast/play" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err || !body) return sendJson(res, (err && err.statusCode) || 400, { ok: false, error: (err && err.message) || "JSON inválido" });
      var host = String(body.host || "").trim();
      var type = castEngine.normalizeType(body.type);
      if (!type) return sendJson(res, 400, { ok: false, error: "Tipo de TV no soportado. Usá Google TV, Samsung o Roku." });
      if (!castEngine.isValidHost(host)) return sendJson(res, 400, { ok: false, error: "Host del televisor inválido" });
      var rawPort = parseInt(body.port, 10);
      var port = rawPort >= 1 && rawPort <= 65535 ? rawPort : castEngine.DEFAULT_PORTS[type];
      var contentId = String(body.contentId || "").trim();
      var seriesId = String(body.seriesId || "").trim();
      if (!contentId) return sendJson(res, 400, { ok: false, error: "Falta contentId del video" });

      var myOpSeq = ++castOpSeq;
      var isStale = function () { return myOpSeq !== castOpSeq; };

      var resolvePayload = { contentId: contentId, seriesContentId: seriesId };
      if (body.track !== undefined && body.track !== "" && !isNaN(parseInt(body.track, 10))) {
        resolvePayload.trackIndex = parseInt(body.track, 10);
      }

      function resolveWithRetry(attempt, done) {
        callVodRaw("resolve", resolvePayload, function (rErr, data) {
          if (isStale()) return done(null, null, true);
          if (!rErr && data && data.returnValue && data.proxyPath) {
            return done(null, data, false);
          }
          if (attempt < 1) {
            console.log("[cast] resolve falló (" + ((rErr && rErr.message) || "sin proxyPath") + "), reintentando...");
            return setTimeout(function () {
              if (isStale()) return done(null, null, true);
              resolveWithRetry(attempt + 1, done);
            }, 600);
          }
          done(rErr || new Error("No se pudo resolver el video para TV"), null, false);
        });
      }

      resolveWithRetry(0, function (rErr, data, cancelled) {
        if (cancelled || isStale()) {
          return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
        }
        if (rErr || !data) {
          return sendJson(res, 502, { ok: false, error: (rErr && rErr.message) || "No se pudo resolver el video para TV" });
        }

        buildResolvedStreamEntry(data, function (entry) {
          if (isStale()) {
            return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
          }
          var defaultAudio = body.audio !== undefined && body.audio !== ""
            ? parseInt(body.audio, 10)
            : streamEngine.pickPreferredAudio(entry.audioTracks);

          var defaultDevName = type === "chromecast" ? "Google TV" : type === "dlna" ? "Samsung TV" : "Roku TV";
          var cachedDevs = (castEngine.getCachedDevices() && castEngine.getCachedDevices().devices) || [];
          var matchedDev = cachedDevs.find(function (d) { return d && d.host === host && d.type === type; }) || null;
          var devModel = String(body.model || (matchedDev && matchedDev.model) || "");
          var devName = String(body.deviceName || (matchedDev && matchedDev.name) || defaultDevName);
          var prof = castEngine.classifyDeviceProfile(type, devModel, devName);
          var deviceInfo = {
            id: type + ":" + host + ":" + port,
            name: devName,
            model: devModel,
            host: host,
            port: port,
            dmrPath: body.dmrPath || (matchedDev && matchedDev.dmrPath) || undefined,
            type: type,
            profileId: body.profileId || prof.profileId,
            profileLabel: prof.profileLabel,
          };

          var inputEpisodes = Array.isArray(body.episodes) ? body.episodes.map(function (e, idx) {
            return { id: e.id, number: e.number || (idx + 1), title: e.title || "", duration: e.duration || "" };
          }) : [];
          var inputEpIndex = typeof body.epIndex === "number" ? body.epIndex : inputEpisodes.findIndex(function (e) { return e.id === contentId; });

          function buildSessionObj(clientObj, prevVol) {
            return {
              device: deviceInfo,
              client: clientObj,
              streamEntry: entry,
              contentId: contentId,
              seriesId: seriesId,
              episodes: inputEpisodes,
              seasons: Array.isArray(body.seasons) ? body.seasons : [],
              epIndex: inputEpIndex,
              autoNextEnabled: body.autoNext !== false && !!seriesId,
              advancingNext: false,
              loadingMedia: false,
              nextTimer: null,
              upNextStatus: "",
              ffEndedCleanly: false,
              sessionNonce: "",
              hlsId: "",
              maxHeight: parseInt(body.maxHeight, 10) || 0,
              title: String(body.title || data.name || "JellyTV"),
              subtitle: String(body.subtitle || ""),
              poster: String(body.poster || ""),
              duration: Number(body.duration) || entry.duration || 0,
              audioTracks: entry.audioTracks,
              audioIndex: isNaN(defaultAudio) ? 0 : defaultAudio,
              subtitles: entry.subtitles,
              subIndex: body.subIndex !== undefined ? parseInt(body.subIndex, 10) : -1,
              seekOffset: Math.max(0, Math.floor(Number(body.start) || 0)),
              currentTime: 0,
              playerState: "BUFFERING",
              volume: typeof prevVol === "number" && !isNaN(prevVol) ? prevVol : 1,
              modeLabel: "",
              error: "",
            };
          }

          function createAndLaunchFresh() {
            if (isStale()) {
              return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
            }
            var switchingDifferentTv = !!(activeCast && activeCast.device && activeCast.device.id !== deviceInfo.id);
            teardownActiveCast(switchingDifferentTv, function () {
              if (isStale()) {
                return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
              }
              // Si recién se detuvo esta misma Google TV hace <650ms, dar margen para que cierre el receptor previo
              var stopElapsed = Date.now() - lastCastStopAt;
              var cooldownMs = type === "chromecast" && lastStoppedDeviceId === deviceInfo.id && stopElapsed < 650
                ? (650 - stopElapsed)
                : 0;

              setTimeout(function () {
                if (isStale()) {
                  return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
                }

                var boundClient = null;
                var lastProgSavedAt = 0;
                var onUpdate = function (upd) {
                  if (!activeCast || activeCast.client !== boundClient) return;
                  if (typeof upd.volume === "number" && !isNaN(upd.volume)) activeCast.volume = upd.volume;
                  // Ignorar estados transitorios/errores del stream anterior mientras se carga uno nuevo
                  if (activeCast.loadingMedia) return;

                  if (upd.playerState) activeCast.playerState = upd.playerState;
                  if (typeof upd.currentTime === "number" && !isNaN(upd.currentTime)) activeCast.currentTime = upd.currentTime;
                  if (typeof upd.duration === "number" && upd.duration > 30 && activeCast.duration <= 0) {
                    activeCast.duration = Math.floor(upd.duration);
                  }
                  if (upd.error) activeCast.error = upd.error;

                  var realPos = Math.max(0, Math.floor((activeCast.seekOffset || 0) + (activeCast.currentTime || 0)));
                  var now = Date.now();
                  if (realPos > 15 && now - lastProgSavedAt > 15000) {
                    lastProgSavedAt = now;
                    var pKey = activeCast.seriesId || activeCast.contentId;
                    updateServerProgress(pKey, {
                      item: {
                        id: pKey,
                        title: activeCast.title,
                        poster: activeCast.poster || "",
                        kind: activeCast.seriesId ? "serie" : "película",
                        type: activeCast.seriesId ? "teleplay" : "movie",
                      },
                      position: realPos,
                      duration: activeCast.duration || 0,
                      epId: activeCast.seriesId ? activeCast.contentId : "",
                      epLabel: activeCast.seriesId && activeCast.epIndex >= 0
                        ? "Ep " + ((activeCast.episodes && activeCast.episodes[activeCast.epIndex] && activeCast.episodes[activeCast.epIndex].number) || (activeCast.epIndex + 1))
                        : "",
                    });
                  }

                  if (activeCast.seriesId && activeCast.autoNextEnabled && !activeCast.advancingNext && hasNextCastEpisode(activeCast)) {
                    var finishedChromecast = upd.playerState === "IDLE" && upd.idleReason === "FINISHED";
                    var nearEnd = activeCast.duration > 60 && realPos >= activeCast.duration - 35;
                    var finishedDlnaOrRoku = upd.idleReason === "STOPPED" && (activeCast.ffEndedCleanly || nearEnd);
                    if (finishedChromecast || finishedDlnaOrRoku) {
                      var snapNonce = activeCast.sessionNonce;
                      activeCast.upNextStatus = "Pasando al siguiente episodio...";
                      if (activeCast.nextTimer) clearTimeout(activeCast.nextTimer);
                      activeCast.nextTimer = setTimeout(function () {
                        if (activeCast && activeCast.sessionNonce === snapNonce && !activeCast.advancingNext) {
                          advanceCastEpisode(1, true);
                        }
                      }, 1600);
                    }
                  }
                };

                var onClose = function () {
                  if (activeCast && activeCast.client === boundClient) {
                    streamEngine.stopOwnerHls("cast");
                    activeCast = null;
                  }
                };

                var client = type === "chromecast"
                  ? castEngine.createChromecastClient(host, port, onUpdate, onClose)
                  : type === "dlna"
                    ? castEngine.createDlnaClient(host, port, onUpdate, onClose, { dmrPath: body.dmrPath })
                    : castEngine.createRokuClient(host, port, onUpdate, onClose);
                boundClient = client;

                client.connect(function (cErr) {
                  if (isStale()) {
                    try { client.destroy(); } catch (e) {}
                    return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
                  }
                  if (cErr) {
                    try { client.destroy(); } catch (e) {}
                    return sendJson(res, 502, { ok: false, error: cErr.message });
                  }

                  var sessionObj = buildSessionObj(client, 1);
                  activeCast = sessionObj;
                  if (seriesId) hydrateCastEpisodeQueue(activeCast);

                  launchCastMediaOnCurrentSession(sessionObj.seekOffset, sessionObj.audioIndex, sessionObj.subIndex, function (lErr, snap) {
                    if (isStale() || activeCast !== sessionObj) {
                      return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
                    }
                    if (lErr) {
                      if (activeCast === sessionObj) teardownActiveCast(false);
                      return sendJson(res, 502, { ok: false, error: lErr.message });
                    }
                    sendJson(res, 200, { ok: true, status: snap });
                  });
                });
              }, cooldownMs);
            });
          }

          // Reutilizar conexión TLS viva si cambiamos de título en la MISMA Google TV (evita cerrar/relanzar la app)
          var canReuseChromecast = type === "chromecast" &&
            activeCast &&
            activeCast.device &&
            activeCast.device.id === deviceInfo.id &&
            activeCast.client &&
            typeof activeCast.client.isAlive === "function" &&
            activeCast.client.isAlive();

          if (canReuseChromecast) {
            var reusedClient = activeCast.client;
            var prevVol = activeCast.volume;
            if (activeCast.nextTimer) { clearTimeout(activeCast.nextTimer); activeCast.nextTimer = null; }
            var reusedSession = buildSessionObj(reusedClient, prevVol);
            activeCast = reusedSession;
            if (seriesId) hydrateCastEpisodeQueue(activeCast);

            return launchCastMediaOnCurrentSession(reusedSession.seekOffset, reusedSession.audioIndex, reusedSession.subIndex, function (lErr, snap) {
              if (isStale() || activeCast !== reusedSession) {
                return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
              }
              if (lErr) {
                console.log("[cast] fallo al reutilizar sesión de Google TV, reconectando limpio:", lErr.message);
                return createAndLaunchFresh();
              }
              sendJson(res, 200, { ok: true, status: snap });
            });
          }

          createAndLaunchFresh();
        });
      });
    });
  }

  if (pathname === "/api/cast/play-live" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err || !body) return sendJson(res, (err && err.statusCode) || 400, { ok: false, error: (err && err.message) || "JSON inválido" });
      var host = String(body.host || "").trim();
      var type = castEngine.normalizeType(body.type);
      if (!type) return sendJson(res, 400, { ok: false, error: "Tipo de TV no soportado. Usá Google TV, Samsung o Roku." });
      if (!castEngine.isValidHost(host)) return sendJson(res, 400, { ok: false, error: "Host del televisor inválido" });
      var rawPort = parseInt(body.port, 10);
      var port = rawPort >= 1 && rawPort <= 65535 ? rawPort : castEngine.DEFAULT_PORTS[type];
      var channelCode = String(body.channelCode || "").trim();
      if (!channelCode) return sendJson(res, 400, { ok: false, error: "Falta channelCode del canal en vivo" });

      var myOpSeq = ++castOpSeq;
      var isStale = function () { return myOpSeq !== castOpSeq; };

      resolveLiveChannelDirect(channelCode, !!body.force, function (rErr, liveStream) {
        if (isStale()) return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
        if (rErr || !liveStream) {
          return sendJson(res, 502, { ok: false, error: (rErr && rErr.message) || "No se pudo resolver el canal en vivo" });
        }

        var defaultDevName = type === "chromecast" ? "Google TV" : type === "dlna" ? "Samsung TV" : "Roku TV";
        var cachedDevs = (castEngine.getCachedDevices() && castEngine.getCachedDevices().devices) || [];
        var matchedDev = cachedDevs.find(function (d) { return d && d.host === host && d.type === type; }) || null;
        var devModel = String(body.model || (matchedDev && matchedDev.model) || "");
        var devName = String(body.deviceName || (matchedDev && matchedDev.name) || defaultDevName);
        var prof = castEngine.classifyDeviceProfile(type, devModel, devName);
        var deviceInfo = {
          id: type + ":" + host + ":" + port,
          name: devName,
          model: devModel,
          host: host,
          port: port,
          dmrPath: body.dmrPath || (matchedDev && matchedDev.dmrPath) || undefined,
          type: type,
          profileId: body.profileId || prof.profileId,
          profileLabel: prof.profileLabel,
        };

        var inputChannels = Array.isArray(body.channels) ? body.channels.map(function (c) {
          return { channelCode: c.channelCode, name: c.name || c.channelCode, logo: c.logo || "" };
        }) : [];
        var chIdx = typeof body.channelIndex === "number"
          ? body.channelIndex
          : inputChannels.findIndex(function (c) { return c.channelCode === channelCode; });

        function buildLiveSessionObj(clientObj, prevVol) {
          return {
            isLive: true,
            device: deviceInfo,
            client: clientObj,
            liveStream: liveStream,
            channelCode: channelCode,
            channels: inputChannels,
            channelIndex: chIdx,
            contentId: "live:" + channelCode,
            seriesId: "",
            episodes: [],
            seasons: [],
            epIndex: -1,
            autoNextEnabled: false,
            advancingNext: false,
            loadingMedia: false,
            nextTimer: null,
            upNextStatus: "",
            ffEndedCleanly: false,
            sessionNonce: "",
            hlsId: "",
            maxHeight: parseInt(body.maxHeight, 10) || 0,
            title: String(body.title || liveStream.name || channelCode),
            subtitle: "TV en Vivo",
            poster: String(body.poster || ""),
            duration: 0,
            audioTracks: [],
            audioIndex: 0,
            subtitles: [],
            subIndex: -1,
            seekOffset: 0,
            currentTime: 0,
            playerState: "BUFFERING",
            volume: typeof prevVol === "number" && !isNaN(prevVol) ? prevVol : 1,
            modeLabel: "",
            error: "",
          };
        }

        function createAndLaunchLive() {
          if (isStale()) return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
          var switchingDifferentTv = !!(activeCast && activeCast.device && activeCast.device.id !== deviceInfo.id);
          teardownActiveCast(switchingDifferentTv, function () {
            if (isStale()) return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
            var boundClient = null;
            var onUpdate = function (upd) {
              if (!activeCast || activeCast.client !== boundClient) return;
              if (typeof upd.volume === "number" && !isNaN(upd.volume)) activeCast.volume = upd.volume;
              if (activeCast.loadingMedia) return;
              if (upd.playerState) activeCast.playerState = upd.playerState;
              if (upd.error) activeCast.error = upd.error;
            };
            var onClose = function () {
              if (activeCast && activeCast.client === boundClient) {
                streamEngine.stopOwnerHls("cast");
                streamEngine.killActiveDlnaFf();
                activeCast = null;
              }
            };
            var client = type === "chromecast"
              ? castEngine.createChromecastClient(host, port, onUpdate, onClose)
              : type === "dlna"
                ? castEngine.createDlnaClient(host, port, onUpdate, onClose, { dmrPath: deviceInfo.dmrPath })
                : castEngine.createRokuClient(host, port, onUpdate, onClose);
            boundClient = client;

            client.connect(function (cErr) {
              if (isStale()) {
                try { client.destroy(); } catch (e) {}
                return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
              }
              if (cErr) {
                try { client.destroy(); } catch (e) {}
                return sendJson(res, 502, { ok: false, error: cErr.message });
              }
              var sessionObj = buildLiveSessionObj(client, 1);
              activeCast = sessionObj;
              launchCastLiveOnCurrentSession(function (lErr, snap) {
                if (isStale() || activeCast !== sessionObj) {
                  return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
                }
                if (lErr) {
                  if (activeCast === sessionObj) teardownActiveCast(false);
                  return sendJson(res, 502, { ok: false, error: lErr.message });
                }
                sendJson(res, 200, { ok: true, status: snap });
              });
            });
          });
        }

        var canReuseChromecast = type === "chromecast" &&
          activeCast &&
          activeCast.device &&
          activeCast.device.id === deviceInfo.id &&
          activeCast.client &&
          typeof activeCast.client.isAlive === "function" &&
          activeCast.client.isAlive();

        if (canReuseChromecast) {
          var reusedClient = activeCast.client;
          var prevVol = activeCast.volume;
          if (activeCast.nextTimer) { clearTimeout(activeCast.nextTimer); activeCast.nextTimer = null; }
          var reusedSession = buildLiveSessionObj(reusedClient, prevVol);
          activeCast = reusedSession;
          return launchCastLiveOnCurrentSession(function (lErr, snap) {
            if (isStale() || activeCast !== reusedSession) {
              return sendJson(res, 200, { ok: false, cancelled: true, error: "Transmisión cancelada" });
            }
            if (lErr) {
              console.log("[cast-live] fallo al reutilizar sesión de Google TV, reconectando:", lErr.message);
              return createAndLaunchLive();
            }
            sendJson(res, 200, { ok: true, status: snap });
          });
        }

        createAndLaunchLive();
      });
    });
  }

  if (pathname === "/api/cast/control" && req.method === "POST") {
    return readJsonBody(req, function (err, body) {
      if (err || !body) return sendJson(res, (err && err.statusCode) || 400, { ok: false, error: (err && err.message) || "JSON inválido" });
      var action = String(body.action || "");

      if (action === "stop") {
        castOpSeq++;
        return teardownActiveCast(true, function () {
          sendJson(res, 200, { ok: true, status: { active: false } });
        });
      }
      if (!activeCast) return sendJson(res, 200, { ok: true, status: { active: false } });
      var cast = activeCast;

      if (action === "pause") {
        return cast.client.pause(function () {
          if (activeCast === cast) cast.playerState = "PAUSED";
          sendJson(res, 200, { ok: true, status: getCastStatusSnapshot() });
        });
      }
      if (action === "resume") {
        return cast.client.resume(function () {
          if (activeCast === cast) cast.playerState = "PLAYING";
          sendJson(res, 200, { ok: true, status: getCastStatusSnapshot() });
        });
      }
      if (action === "volume") {
        var vol = Math.max(0, Math.min(1, Number(body.value)));
        return cast.client.setVolume(vol, function () {
          if (activeCast === cast) cast.volume = vol;
          sendJson(res, 200, { ok: true, status: getCastStatusSnapshot() });
        });
      }
      if (action === "subtitle") {
        var sIdx = parseInt(body.value, 10);
        cast.subIndex = isNaN(sIdx) ? -1 : sIdx;
        if (cast.device && (cast.device.type === "dlna" || cast.device.type === "roku")) {
          var curPosS = Math.floor((cast.seekOffset || 0) + (cast.currentTime || 0));
          return launchCastMediaOnCurrentSession(curPosS, cast.audioIndex, cast.subIndex, function (sErr, snap) {
            if (sErr) return sendJson(res, 502, { ok: false, error: sErr.message });
            sendJson(res, 200, { ok: true, status: snap });
          });
        }
        return cast.client.setSubtitle(cast.subIndex >= 0 ? cast.subIndex + 1 : 0, function () {
          sendJson(res, 200, { ok: true, status: getCastStatusSnapshot() });
        });
      }
      if (action === "seek") {
        if (cast.isLive) {
          return sendJson(res, 200, { ok: true, status: getCastStatusSnapshot() });
        }
        var target = Math.max(0, Math.floor(Number(body.value) || 0));
        // Seek instantáneo nativo si el destino ya está dentro del búfer HLS generado (0ms!)
        if (cast.client && cast.client.supportsNativeSeek && cast.hlsId) {
          var transcodedSec = streamEngine.getTranscodedDuration(cast.hlsId);
          var winStart = cast.seekOffset || 0;
          var winEnd = winStart + transcodedSec - 3;
          if (target >= winStart && target <= winEnd) {
            var rel = target - winStart;
            return cast.client.seek(rel, function (skErr) {
              if (!skErr && activeCast === cast) {
                cast.currentTime = rel;
                return sendJson(res, 200, { ok: true, instantSeek: true, status: getCastStatusSnapshot() });
              }
              if (activeCast !== cast) return sendJson(res, 200, { ok: true, status: getCastStatusSnapshot() });
              launchCastMediaOnCurrentSession(target, cast.audioIndex, cast.subIndex, function (sErr, snap) {
                if (sErr && sErr.message === "Sesión cancelada") return sendJson(res, 200, { ok: false, cancelled: true });
                if (sErr) return sendJson(res, 502, { ok: false, error: sErr.message });
                sendJson(res, 200, { ok: true, status: snap });
              });
            });
          }
        }
        return launchCastMediaOnCurrentSession(target, cast.audioIndex, cast.subIndex, function (sErr, snap) {
          if (sErr && sErr.message === "Sesión cancelada") return sendJson(res, 200, { ok: false, cancelled: true });
          if (sErr) return sendJson(res, 502, { ok: false, error: sErr.message });
          sendJson(res, 200, { ok: true, status: snap });
        });
      }
      if (action === "audio") {
        var newAudio = Math.max(0, parseInt(body.value, 10) || 0);
        var curPos = Math.floor((cast.seekOffset || 0) + (cast.currentTime || 0));
        return launchCastMediaOnCurrentSession(curPos, newAudio, cast.subIndex, function (aErr, snap) {
          if (aErr) return sendJson(res, 502, { ok: false, error: aErr.message });
          sendJson(res, 200, { ok: true, status: snap });
        });
      }
      if (action === "quality") {
        cast.maxHeight = Math.max(0, parseInt(body.value, 10) || 0);
        if (cast.isLive) {
          return launchCastLiveOnCurrentSession(function (qErr, snap) {
            if (qErr) return sendJson(res, 502, { ok: false, error: qErr.message });
            sendJson(res, 200, { ok: true, status: snap });
          }, cast.maxHeight > 0);
        }
        var curPosQ = Math.floor((cast.seekOffset || 0) + (cast.currentTime || 0));
        return launchCastMediaOnCurrentSession(curPosQ, cast.audioIndex, cast.subIndex, function (qErr, snap) {
          if (qErr) return sendJson(res, 502, { ok: false, error: qErr.message });
          sendJson(res, 200, { ok: true, status: snap });
        });
      }
      if (action === "nextChannel" || (action === "nextEpisode" && cast.isLive)) {
        return switchCastLiveChannel(1, function (nErr, snap) {
          if (nErr) return sendJson(res, 400, { ok: false, error: nErr.message });
          sendJson(res, 200, { ok: true, status: snap });
        });
      }
      if (action === "prevChannel" || (action === "prevEpisode" && cast.isLive)) {
        return switchCastLiveChannel(-1, function (pErr, snap) {
          if (pErr) return sendJson(res, 400, { ok: false, error: pErr.message });
          sendJson(res, 200, { ok: true, status: snap });
        });
      }
      if (action === "nextEpisode") {
        return advanceCastEpisode(1, false, function (nErr, snap) {
          if (nErr) return sendJson(res, 400, { ok: false, error: nErr.message });
          sendJson(res, 200, { ok: true, status: snap });
        });
      }
      if (action === "prevEpisode") {
        return advanceCastEpisode(-1, false, function (pErr, snap) {
          if (pErr) return sendJson(res, 400, { ok: false, error: pErr.message });
          sendJson(res, 200, { ok: true, status: snap });
        });
      }
      if (action === "toggleAutoNext") {
        cast.autoNextEnabled = body.value !== undefined ? !!body.value : !cast.autoNextEnabled;
        return sendJson(res, 200, { ok: true, status: getCastStatusSnapshot() });
      }
      sendJson(res, 400, { ok: false, error: "Acción desconocida: " + action });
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
  teardownActiveCast(false);
  streamEngine.shutdownAll();
  flushUserStateSync();
  catalogEngine.flushCacheSync();
  try { webServer.close(); } catch (e) {}
  setTimeout(function () { process.exit(0); }, 250);
}
process.on("SIGTERM", function () { gracefulShutdown("SIGTERM"); });
process.on("SIGINT", function () { gracefulShutdown("SIGINT"); });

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

  // Refresco periódico silencioso de TVs cada 90s
  var tvTimer = setInterval(function () {
    castEngine.discoverDevices(LAN_IP, function () {});
  }, 90000);
  if (tvTimer.unref) tvTimer.unref();

  // Pre-calentar índice local y cachés semanales de plataformas en segundo plano
  setTimeout(function () {
    callVod("home", { root: "movies", pageNum: 1 }, function () {});
    callVod("home", { root: "series", pageNum: 1 }, function () {});
    callVod("home", { root: "featured", pageNum: 1 }, function () {});
    catalogEngine.startBackgroundWarmup(callVod);
  }, 2500);
});
