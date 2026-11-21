"use strict";

/**
 * Lanzador Standalone + Servidor LAN + Web UI + M3U + HDHomeRun (Plex/Jellyfin) + Exportador STRM (Jellyfin/Kodi)
 * No modifica los archivos originales del servicio webOS.
 */

var http = require("http");
var net = require("net");
var os = require("os");
var urlmod = require("url");
var fs = require("fs");
var path = require("path");
var Module = require("module");

// 1. Detectar IP local de la red (LAN)
function getLanIp() {
  if (process.env.LAN_IP) return process.env.LAN_IP;
  var ifaces = os.networkInterfaces();
  var keys = Object.keys(ifaces);
  for (var i = 0; i < keys.length; i++) {
    var name = keys[i];
    if (/^(lo|docker|br-|veth|virbr|tun|tap)/i.test(name)) continue;
    var list = ifaces[name] || [];
    for (var j = 0; j < list.length; j++) {
      var addr = list[j];
      if (addr && addr.family === "IPv4" && !addr.internal) {
        return addr.address;
      }
    }
  }
  return "127.0.0.1";
}

var LAN_IP = getLanIp();
var WEB_PORT = parseInt(process.env.WEB_PORT, 10) || 8920;

// 2. Interceptar server.listen("127.0.0.1") para que todos los servidores internos (API 8910, Proxy HLS, Relay 8787)
//    escuchen en "0.0.0.0" y sean accesibles desde la Smart TV, Jellyfin, Plex o Kodi en la red local.
var origListen = net.Server.prototype.listen;
net.Server.prototype.listen = function () {
  var args = Array.prototype.slice.call(arguments);
  if (args.length >= 2 && args[1] === "127.0.0.1") {
    args[1] = "0.0.0.0";
  }
  return origListen.apply(this, args);
};

// 3. Al cargar proxy.js y ffmpeg-relay.js en memoria, sustituir el host "127.0.0.1" de las URLs generadas
//    por la IP LAN real, para que los manifiestos .m3u8, segmentos HLS y subtítulos tengan Content-Length exacto
//    y sean reproducibles desde cualquier TV, celular, Jellyfin, Plex o Kodi en la red local.
//    Además, aseguramos que los segmentos lleven sufijo .ts o .m3u8 para que el FFmpeg de Jellyfin no los rechace por allowed_segment_extensions.
var origCompile = Module.prototype._compile;
Module.prototype._compile = function (content, filename) {
  if (filename && (filename.indexOf("proxy.js") !== -1 || filename.indexOf("ffmpeg-relay.js") !== -1)) {
    content = content
      .replace(/http:\/\/127\.0\.0\.1:/g, "http://" + LAN_IP + ":")
      .replace(/HOST\s*=\s*"127\.0\.0\.1"/g, 'HOST = "' + LAN_IP + '"')
      .replace(/MAX_TOKENS\s*=\s*6/g, "MAX_TOKENS = 2000")
      .replace(
        '/hls/" + e + "/" + base64Url(urlmod.resolve(t, r))',
        '/hls/" + e + "/" + base64Url(urlmod.resolve(t, r)) + (/\\.ts(\\?|$)/i.test(r) ? ".ts" : /\\.m3u8(\\?|$)/i.test(r) ? ".m3u8" : "")'
      )
      .replace(
        'var o = /^\\/hls\\/([a-f0-9]{24})\\/([A-Za-z0-9_-]+)$/.exec(',
        'var o = /^\\/hls\\/([a-f0-9]{24})\\/([A-Za-z0-9_-]+?)(?:\\.(?:ts|m3u8))?$/.exec('
      )
      .replace(
        "activeToken !== n && (killActiveStreams(), (activeToken = n));",
        "activeToken = n;"
      );
  }
  return origCompile.call(this, content, filename);
};

// 4. Mock de "webos-service"
var origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "webos-service") {
    return function MockWebOSService(name) {
      this.name = name;
      this.register = function () {};
    };
  }
  return origLoad.apply(this, arguments);
};

// 5. Enlace simbólico automático a ffmpeg del sistema si no existe ./ffmpeg
var localFfmpeg = path.join(__dirname, "ffmpeg");
if (!fs.existsSync(localFfmpeg)) {
  var sysPaths = ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/bin/ffmpeg"];
  for (var s = 0; s < sysPaths.length; s++) {
    if (fs.existsSync(sysPaths[s])) {
      try {
        fs.symlinkSync(sysPaths[s], localFfmpeg);
        console.log("[standalone] Enlace simbólico a ffmpeg creado -> " + sysPaths[s]);
      } catch (e) {}
      break;
    }
  }
}

// 6. Cargar módulos originales
var magis = require("./magis");
var tvplus = require("./tvplus");
var proxy = require("./proxy");
require("./index.js");

var brokenChannels = {
  beinsportsxtra: true,
  aztecadeportes: true,
  movistarligadecampeones: true,
  espn5mexico: true,
};

function getTvPlusList() {
  if (!tvplus) return [];
  var list = Array.isArray(tvplus.channels)
    ? tvplus.channels
    : typeof tvplus.channels === "function"
    ? tvplus.channels()
    : [];
  return list.filter(function (c) {
    return c && c.code && !brokenChannels[c.code];
  });
}

function rewriteLocalhost(obj, hostHeader) {
  var targetHost = (hostHeader || LAN_IP).split(":")[0] || LAN_IP;
  var json = JSON.stringify(obj);
  json = json.replace(/http:\/\/127\.0\.0\.1:(\d+)/g, "http://" + targetHost + ":$1");
  return JSON.parse(json);
}

function callApi(cmd, payload, cb) {
  var q = encodeURIComponent(JSON.stringify(payload || {}));
  var finished = false;
  var req = http.get("http://127.0.0.1:8910/" + cmd + "?q=" + q, function (res) {
    var chunks = [];
    res.on("data", function (c) {
      chunks.push(c);
    });
    res.on("end", function () {
      if (finished) return;
      finished = true;
      try {
        var data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        cb(null, data);
      } catch (e) {
        cb(e);
      }
    });
  });
  req.setTimeout(45000, function () {
    if (finished) return;
    finished = true;
    cb(new Error("La API tardó demasiado en responder"));
    req.destroy(new Error("La API tardó demasiado en responder"));
  });
  req.on("error", function (e) {
    if (!finished) {
      finished = true;
      cb(e);
    }
  });
}

// Asegura que la URL de relay de ffmpeg lleve ?aac=1 para que navegadores, Smart TVs, Jellyfin y Plex
// siempre reciban audio AAC estéreo compatible (evita audio mudo cuando la fuente viene en AC3/EAC3).
function ensureAacParam(urlStr) {
  if (!urlStr) return urlStr;
  if (/:8787\/(s|t)\//.test(urlStr) && urlStr.indexOf("aac=1") === -1) {
    return urlStr + (urlStr.indexOf("?") === -1 ? "?aac=1" : "&aac=1");
  }
  return urlStr;
}

// 7. Interfaz Web retirada: el servidor expone solo API y formatos compatibles
// con Jellyfin/Plex/Kodi. El bloque anterior se conserva fuera del codigo activo.
/*
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>XuperTV - Smart TV & Media Center</title>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1"></script>
<script src="https://cdn.jsdelivr.net/npm/mpegts.js@latest/dist/mpegts.js"></script>
<style>
  :root { --bg: #0b0e14; --card: #151a24; --accent: #e50914; --text: #f1f5f9; --muted: #94a3b8; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; }
  header { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; padding: 14px 24px; background: #10141d; border-bottom: 1px solid #1e293b; position: sticky; top: 0; z-index: 20; }
  .brand { font-size: 1.3rem; font-weight: 800; color: var(--accent); letter-spacing: 0.5px; }
  .nav { display: flex; gap: 8px; flex-wrap: wrap; }
  button, .btn { background: #1e293b; color: var(--text); border: 1px solid #334155; padding: 8px 14px; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 0.9rem; text-decoration: none; }
  button.active, button:hover, button:focus { background: var(--accent); border-color: var(--accent); outline: 2px solid #fff; }
  .search-bar { display: flex; gap: 6px; }
  input { background: #0f172a; color: #fff; border: 1px solid #334155; padding: 8px 12px; border-radius: 6px; min-width: 220px; }
  main { padding: 20px 24px; }
  #player-box { display: none; background: #000; border-radius: 10px; overflow: hidden; margin-bottom: 24px; border: 1px solid #334155; }
  .player-header { display: flex; justify-content: space-between; align-items: center; padding: 10px 16px; background: #111827; flex-wrap: wrap; gap: 8px; }
  video { width: 100%; max-height: 72vh; background: #000; display: block; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); gap: 16px; }
  .card { background: var(--card); border-radius: 8px; overflow: hidden; cursor: pointer; transition: transform 0.15s; border: 2px solid transparent; display: flex; flex-direction: column; }
  .card:hover, .card:focus { transform: scale(1.04); border-color: var(--accent); outline: none; }
  .card img { width: 100%; aspect-ratio: 2/3; object-fit: cover; background: #0f172a; }
  .card.live img { aspect-ratio: 16/9; object-fit: contain; padding: 12px; }
  .card-body { padding: 10px; flex: 1; display: flex; flex-direction: column; justify-content: space-between; }
  .card-title { font-size: 0.92rem; font-weight: 600; line-height: 1.3; margin-bottom: 4px; }
  .card-meta { font-size: 0.78rem; color: var(--muted); }
  .status { padding: 14px; color: var(--muted); font-size: 0.95rem; }
  .m3u-banner { background: #1e293b; padding: 10px 24px; font-size: 0.82rem; color: #cbd5e1; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
  .m3u-banner code { background: #0f172a; padding: 3px 7px; border-radius: 4px; color: #38bdf8; }
</style>
</head>
<body>
<header>
  <div class="brand">XUPERTV MEDIA CENTER</div>
  <div class="nav">
    <button onclick="loadHome('movies', this)" class="active">Películas</button>
    <button onclick="loadHome('series', this)">Series</button>
    <button onclick="loadHome('anime', this)">Anime</button>
    <button onclick="loadHome('kids', this)">Infantil</button>
    <button onclick="loadLiveSports(this)">⚽ Deportes (TvPlus)</button>
    <button onclick="loadLiveMagis(this)">📺 TV en Vivo (Magis)</button>
  </div>
  <div class="search-bar">
    <input id="q" type="text" placeholder="Buscar película o serie..." onkeydown="if(event.key==='Enter') doSearch()">
    <button onclick="doSearch()">Buscar</button>
  </div>
</header>
<div class="m3u-banner">
  <div>
    TV en Vivo M3U: <code id="m3u-url"></code> &nbsp;|&nbsp;
    Catálogo VOD M3U: <code id="vod-m3u-url"></code> &nbsp;|&nbsp;
    Catálogo Series M3U: <code id="series-m3u-url"></code> &nbsp;|&nbsp;
    Sintonizador Jellyfin/Plex HDHomeRun: <code id="hdhr-url"></code>
  </div>
  <div style="display:flex;gap:6px;">
    <a class="btn" href="/playlist.m3u" target="_blank">Live.m3u</a>
    <a class="btn" href="/vod.m3u" target="_blank">VOD.m3u</a>
    <a class="btn" href="/series.m3u" target="_blank">Series.m3u</a>
  </div>
</div>
<main>
  <div id="player-box">
    <div class="player-header">
      <div id="now-playing">Reproduciendo...</div>
      <div style="display:flex;gap:8px;align-items:center;">
        <span id="stream-url-label" style="font-size:0.75rem;color:#94a3b8;"></span>
        <button onclick="closePlayer()">Cerrar ✕</button>
      </div>
    </div>
    <video id="video" controls autoplay playsinline></video>
    <div id="episodes-bar" style="padding:10px 16px; display:none; gap:8px; flex-wrap:wrap; background:#0f172a;"></div>
  </div>
  <div id="status" class="status">Cargando catálogo...</div>
  <div id="grid" class="grid"></div>
</main>
<script>
document.getElementById('m3u-url').textContent = location.origin + '/playlist.m3u';
document.getElementById('vod-m3u-url').textContent = location.origin + '/vod.m3u';
document.getElementById('series-m3u-url').textContent = location.origin + '/series.m3u';
document.getElementById('hdhr-url').textContent = location.origin;

let hls = null, mpegtsPlayer = null;

function setActive(btn) {
  if (!btn) return;
  document.querySelectorAll('.nav button').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

async function api(cmd, payload = {}) {
  const q = encodeURIComponent(JSON.stringify(payload));
  const r = await fetch('/api/' + cmd + '?q=' + q);
  return await r.json();
}

function stopPlayers() {
  const v = document.getElementById('video');
  if (hls) { hls.destroy(); hls = null; }
  if (mpegtsPlayer) { mpegtsPlayer.destroy(); mpegtsPlayer = null; }
  v.pause();
  v.removeAttribute('src');
  v.load();
}

function closePlayer() {
  stopPlayers();
  document.getElementById('player-box').style.display = 'none';
}

function playUrl(url, title, isHls) {
  stopPlayers();
  const box = document.getElementById('player-box');
  const v = document.getElementById('video');
  v.muted = false;
  v.volume = 1.0;
  box.style.display = 'block';
  document.getElementById('now-playing').textContent = title || 'Reproduciendo';
  document.getElementById('stream-url-label').textContent = url;
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (isHls || url.includes('.m3u8')) {
    if (window.Hls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.loadSource(url);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(()=>{}));
    } else {
      v.src = url;
      v.play().catch(()=>{});
    }
  } else if (/\.ts(\?|$)/i.test(url) && window.mpegts && mpegts.isSupported()) {
    mpegtsPlayer = mpegts.createPlayer({ type: 'mse', isLive: false, url: url });
    mpegtsPlayer.attachMediaElement(v);
    mpegtsPlayer.load();
    mpegtsPlayer.play().catch(()=>{});
  } else {
    v.src = url;
    v.play().catch(()=>{});
  }
}

async function openItem(item) {
  const st = document.getElementById('status');
  const epBar = document.getElementById('episodes-bar');
  epBar.style.display = 'none';
  epBar.innerHTML = '';

  if (item.kind === 'serie' || item.type === 'teleplay') {
    st.textContent = 'Cargando episodios de ' + item.title + '...';
    const det = await api('detail', { contentId: item.id });
    const eps = (det && det.episodes) || [];
    if (eps.length) {
      st.textContent = item.title + ' (' + eps.length + ' episodios)';
      epBar.style.display = 'flex';
      document.getElementById('player-box').style.display = 'block';
      eps.forEach(ep => {
        const b = document.createElement('button');
        b.textContent = 'Ep ' + ep.number + (ep.title ? ': ' + ep.title : '');
        b.onclick = () => resolveVod(ep.id, item.id, item.title + ' - Ep ' + ep.number);
        epBar.appendChild(b);
      });
      resolveVod(eps[0].id, item.id, item.title + ' - Ep ' + eps[0].number);
      return;
    }
  }
  resolveVod(item.id, '', item.title);
}

async function resolveVod(contentId, seriesContentId, title) {
  const st = document.getElementById('status');
  st.textContent = 'Resolviendo stream para ' + title + '...';
  // La ruta normal evita arrancar ffmpeg en cada reproducción. El relay solo
  // se usa como respaldo para pistas incompatibles o archivos sin reproducción directa.
  let res = await api('resolve', { contentId, seriesContentId });
  if (!res || !res.returnValue) {
    res = await api('resolveSmooth', { contentId, seriesContentId, container: 'mp4', audioPreference: 'es-lat' });
  }
  if (!res || !res.returnValue) {
    st.textContent = 'Error: ' + ((res && res.errorText) || 'No se pudo resolver');
    return;
  }
  let playTarget = res.proxyPath || res.url;
  if (playTarget && playTarget.includes(':8787/') && !playTarget.includes('aac=1')) {
    playTarget += (playTarget.includes('?') ? '&' : '?') + 'aac=1';
  }
  st.textContent = 'Reproduciendo: ' + (res.name || title) + ' [' + (res.quality || '') + ' / ' + (res.audio || 'AAC') + ']';
  playUrl(playTarget, title, !!res.isHls);
}

async function resolveLiveChannel(channelCode, name) {
  const st = document.getElementById('status');
  st.textContent = 'Conectando señal en vivo: ' + name + '...';
  const res = await api('resolveLive', { channelCode, name });
  if (!res || !res.returnValue) {
    st.textContent = 'Error en ' + name + ': ' + ((res && res.errorText) || 'Señal no disponible en este momento');
    return;
  }
  st.textContent = 'En Vivo: ' + name;
  playUrl(res.proxyPath || res.url, 'EN VIVO: ' + name, true);
}

function renderCatalog(items) {
  const grid = document.getElementById('grid');
  grid.innerHTML = '';
  (items || []).forEach(item => {
    const c = document.createElement('div');
    c.className = 'card';
    c.tabIndex = 0;
    c.onclick = () => openItem(item);
    c.onkeydown = (e) => { if (e.key === 'Enter') openItem(item); };
    c.innerHTML = '<img loading="lazy" src="' + (item.poster || '') + '" alt="">' +
      '<div class="card-body"><div class="card-title">' + (item.title || '') + '</div>' +
      '<div class="card-meta">' + (item.year || '') + ' · ★ ' + (item.score || '') + ' · ' + (item.kind || '') + '</div></div>';
    grid.appendChild(c);
  });
}

async function loadHome(root, btn) {
  setActive(btn);
  document.getElementById('status').textContent = 'Cargando ' + root + '...';
  const r = await api('home', { root, pageNum: 1 });
  document.getElementById('status').textContent = 'Mostrando ' + ((r.items && r.items.length) || 0) + ' títulos';
  renderCatalog(r.items || []);
}

async function doSearch() {
  const val = document.getElementById('q').value.trim();
  if (!val) return;
  document.getElementById('status').textContent = 'Buscando "' + val + '"...';
  const r = await api('search', { value: val, pageNum: 1 });
  document.getElementById('status').textContent = 'Resultados para "' + val + '": ' + ((r.items && r.items.length) || 0);
  renderCatalog(r.items || []);
}

async function loadLiveSports(btn) {
  setActive(btn);
  const grid = document.getElementById('grid');
  grid.innerHTML = '';
  const r = await fetch('/api/tvplusChannels').then(x => x.json());
  const list = (r && r.channels) || [];
  document.getElementById('status').textContent = 'Canales Deportivos TvPlus (' + list.length + ')';
  list.forEach(ch => {
    const c = document.createElement('div');
    c.className = 'card live';
    c.tabIndex = 0;
    c.onclick = () => resolveLiveChannel('tvplus:' + ch.code, ch.name);
    c.innerHTML = '<div class="card-body"><div class="card-title">⚽ ' + ch.name + '</div><div class="card-meta">Código: tvplus:' + ch.code + '</div></div>';
    grid.appendChild(c);
  });
}

async function loadLiveMagis(btn) {
  setActive(btn);
  document.getElementById('status').textContent = 'Cargando canales en vivo de Magis...';
  const r = await api('liveChannels', { pageNum: 1, pageSize: 120 });
  const grid = document.getElementById('grid');
  grid.innerHTML = '';
  const list = (r && r.channels) || [];
  document.getElementById('status').textContent = 'Canales en Vivo Magis (' + list.length + ')';
  list.forEach(ch => {
    const c = document.createElement('div');
    c.className = 'card live';
    c.tabIndex = 0;
    c.onclick = () => resolveLiveChannel(ch.channelCode, ch.name);
    c.innerHTML = (ch.logo ? '<img loading="lazy" src="' + ch.logo + '">' : '') +
      '<div class="card-body"><div class="card-title">📺 ' + ch.name + '</div><div class="card-meta">Canal #' + ch.index + ' (' + ch.channelCode + ')</div></div>';
    grid.appendChild(c);
  });
}

loadHome('movies');
</script>
</body>
</html>`;
*/

var vodResolveCache = {};
var VOD_RESOLVE_TTL = 10 * 60 * 1000;

// 8. Servidor principal (M3U Live + M3U VOD + Emulador HDHomeRun para Plex/Jellyfin)
var webServer = http.createServer(function (req, res) {
  var u = urlmod.parse(req.url, true);
  var pathname = u.pathname || "/";
  var hostHeader = req.headers.host || (LAN_IP + ":" + WEB_PORT);
  var baseOrigin = "http://" + hostHeader;

  if (pathname === "/" || pathname === "/index.html") {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ returnValue: false, errorText: "Frontend disabled" }));
  }

  // Canales deportivos TvPlus
  if (pathname === "/api/tvplusChannels") {
    var chs = getTvPlusList();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ returnValue: true, channels: chs }));
  }

  // Proxy de comandos de API con reescritura a IP LAN y soporte AAC
  if (pathname.indexOf("/api/") === 0) {
    var cmd = pathname.slice(5);
    var payload = {};
    if (u.query && u.query.q) {
      try {
        payload = JSON.parse(u.query.q);
      } catch (e) {}
    }
    return callApi(cmd, payload, function (err, data) {
      if (err) {
        res.writeHead(502, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ returnValue: false, errorText: err.message }));
      }
      var rewritten = rewriteLocalhost(data, hostHeader);
      if (rewritten && rewritten.proxyPath) {
        rewritten.proxyPath = ensureAacParam(rewritten.proxyPath);
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify(rewritten));
    });
  }

  // =========================================================================
  // EMULADOR HDHOMERUN PARA PLEX / JELLYFIN / EMBY (Live TV Tuner)
  // =========================================================================
  if (pathname === "/discover.json") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      FriendlyName: "XuperTV HDHomeRun",
      Manufacturer: "Silicondust",
      ModelNumber: "HDTC-2US",
      FirmwareName: "hdhomeruntc_atsc",
      TunerCount: 4,
      FirmwareVersion: "20200101",
      DeviceID: "12345678",
      DeviceAuth: "xuper123",
      BaseURL: baseOrigin,
      LineupURL: baseOrigin + "/lineup.json"
    }));
  }

  if (pathname === "/lineup_status.json") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      ScanInProgress: 0,
      ScanPossible: 1,
      Source: "Cable",
      SourceList: ["Cable"]
    }));
  }

  if (pathname === "/lineup.json") {
    var lineup = [];
    var sportsList = getTvPlusList();
    for (var sIdx = 0; sIdx < sportsList.length; sIdx++) {
      lineup.push({
        GuideNumber: String(100 + sIdx),
        GuideName: sportsList[sIdx].name,
        URL: baseOrigin + "/live/tvplus:" + encodeURIComponent(sportsList[sIdx].code) + "/stream.m3u8"
      });
    }
    return callApi("liveChannels", { pageNum: 1, pageSize: 200 }, function (err, data) {
      var list = (data && data.channels) || [];
      for (var j = 0; j < list.length; j++) {
        lineup.push({
          GuideNumber: String(200 + j),
          GuideName: list[j].name,
          URL: baseOrigin + "/live/" + encodeURIComponent(list[j].channelCode) + "/stream.m3u8"
        });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(lineup));
    });
  }

  // =========================================================================
  // LISTAS M3U (TV EN VIVO Y PELÍCULAS VOD) PARA KODI / JELLYFIN / SMART TV
  // =========================================================================
  if (pathname === "/playlist.m3u") {
    var lines = ["#EXTM3U"];
    var sports = getTvPlusList();
    for (var i = 0; i < sports.length; i++) {
      lines.push('#EXTINF:-1 tvg-chno="' + (100 + i) + '" group-title="Deportes TvPlus",' + sports[i].name);
      lines.push(baseOrigin + "/live/tvplus:" + encodeURIComponent(sports[i].code) + "/stream.m3u8");
    }
    return callApi("liveChannels", { pageNum: 1, pageSize: 200 }, function (err, data) {
      var list = (data && data.channels) || [];
      for (var j = 0; j < list.length; j++) {
        var c = list[j];
        var logoAttr = c.logo ? ' tvg-logo="' + c.logo + '"' : "";
        lines.push('#EXTINF:-1 tvg-chno="' + (200 + j) + '"' + logoAttr + ' group-title="TV en Vivo",' + c.name);
        lines.push(baseOrigin + "/live/" + encodeURIComponent(c.channelCode) + "/stream.m3u8");
      }
      var body = lines.join("\n") + "\n";
      res.writeHead(200, {
        "Content-Type": "audio/x-mpegurl; charset=utf-8",
        "Content-Disposition": 'inline; filename="playlist.m3u"',
        "Access-Control-Allow-Origin": "*",
      });
      res.end(body);
    });
  }

  // Lista M3U de Películas (VOD) para Kodi / VLC / IPTV Smarters / Jellyfin
  if (pathname === "/vod.m3u") {
    return callApi("home", { root: "movies", pageNum: 1 }, function (err, data) {
      var lines = ["#EXTM3U"];
      var items = (data && data.items) || [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || !it.id) continue;
        var logo = it.poster ? ' tvg-logo="' + it.poster + '"' : "";
        var grp = it.row || "Películas";
        var label = it.title + (it.year && it.year !== "—" ? " (" + it.year + ")" : "");
        lines.push('#EXTINF:-1' + logo + ' group-title="' + grp.replace(/"/g, "") + '",' + label);
        lines.push(baseOrigin + "/vod/" + encodeURIComponent(it.id) + "/stream.mp4");
      }
      res.writeHead(200, {
        "Content-Type": "audio/x-mpegurl; charset=utf-8",
        "Content-Disposition": 'inline; filename="vod.m3u"',
        "Access-Control-Allow-Origin": "*",
      });
      res.end(lines.join("\n") + "\n");
    });
  }

  // Lista M3U de Series: Android TV/ExoPlayer necesita una entrada distinta por episodio.
  if (pathname === "/series.m3u") {
    return callApi("home", { root: "series", pageNum: 1 }, function (err, data) {
      if (err) {
        res.writeHead(502, { "Content-Type": "text/plain" });
        return res.end("Error cargando series");
      }
      var items = (data && data.items) || [];
      var lines = ["#EXTM3U"];
      var idx = 0;
      function next() {
        if (idx >= items.length) {
          res.writeHead(200, {
            "Content-Type": "audio/x-mpegurl; charset=utf-8",
            "Content-Disposition": 'inline; filename="series.m3u"',
            "Access-Control-Allow-Origin": "*",
          });
          return res.end(lines.join("\n") + "\n");
        }
        var show = items[idx++];
        if (!show || !show.id) return next();
        callApi("detail", { contentId: show.id }, function (detailErr, detail) {
          var eps = (!detailErr && detail && detail.episodes) || [];
          for (var i = 0; i < eps.length; i++) {
            var ep = eps[i];
            if (!ep || !ep.id) continue;
            var epTitle = show.title + " - S01E" + (ep.number < 10 ? "0" : "") + ep.number +
              (ep.title ? " " + ep.title : "");
            lines.push("#EXTINF:-1 tvg-name=\"" + epTitle.replace(/"/g, "") +
              "\" group-title=\"" + (show.title || "Series").replace(/"/g, "") + "\"," + epTitle);
            lines.push(baseOrigin + "/vod/" + encodeURIComponent(ep.id) +
              "/stream.mp4?seriesId=" + encodeURIComponent(show.id));
          }
          next();
        });
      }
      next();
    });
  }

  // =========================================================================
  // ENDPOINTS DINÁMICOS DE RESOLUCIÓN AL VUELO (/live/... y /vod/...)
  // =========================================================================
  var liveMatch = /^\/live\/([^\/]+)\/stream\.m3u8$/.exec(pathname);
  if (liveMatch) {
    var code = decodeURIComponent(liveMatch[1]);
    return callApi("resolveLive", { channelCode: code }, function (err, data) {
      if (err || !data || !data.proxyPath) {
        res.writeHead(502, { "Content-Type": "text/plain" });
        return res.end("Error resolviendo canal: " + ((data && data.errorText) || (err && err.message) || "sin señal"));
      }
      var rewritten = rewriteLocalhost(data, hostHeader);
      res.writeHead(302, {
        Location: rewritten.proxyPath,
        "Access-Control-Allow-Origin": "*",
      });
      res.end();
    });
  }

  var vodMatch = /^\/vod\/([^\/]+)\/stream\.(mp4|ts)$/.exec(pathname);
  if (vodMatch) {
    var contentId = decodeURIComponent(vodMatch[1]);
    var seriesContentId = (u.query && u.query.seriesId) || "";
    var cacheKey = contentId + ":" + seriesContentId;
    var cachedVod = vodResolveCache[cacheKey];
    if (cachedVod && Date.now() - cachedVod.at < VOD_RESOLVE_TTL && cachedVod.data) {
      var rwCached = rewriteLocalhost(cachedVod.data, hostHeader);
      res.writeHead(302, {
        Location: cachedVod.isRelay ? ensureAacParam(rwCached.proxyPath) : rwCached.proxyPath,
        "Access-Control-Allow-Origin": "*",
      });
      return res.end();
    }
    return callApi("resolve", { contentId: contentId, seriesContentId: seriesContentId }, function (err, data) {
      if (!err && data && data.returnValue && data.proxyPath) {
        vodResolveCache[cacheKey] = { at: Date.now(), data: data, isRelay: false };
        var rw = rewriteLocalhost(data, hostHeader);
        res.writeHead(302, { Location: rw.proxyPath, "Access-Control-Allow-Origin": "*" });
        return res.end();
      }
      return callApi("resolveSmooth", { contentId: contentId, seriesContentId: seriesContentId, container: "mp4", audioPreference: "es-lat" }, function (err2, data2) {
        if (err2 || !data2 || !data2.proxyPath) {
          res.writeHead(502, { "Content-Type": "text/plain" });
          return res.end("Error resolviendo VOD");
        }
        vodResolveCache[cacheKey] = { at: Date.now(), data: data2, isRelay: true };
        var rw2 = rewriteLocalhost(data2, hostHeader);
        res.writeHead(302, {
          Location: ensureAacParam(rw2.proxyPath),
          "Access-Control-Allow-Origin": "*",
        });
        res.end();
      });
    });
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

webServer.listen(WEB_PORT, "0.0.0.0", function () {
  console.log("=================================================================");
  console.log("  XUPERTV BACKEND ACTIVO");
  console.log("  - Lista M3U Live TV       : http://" + LAN_IP + ":" + WEB_PORT + "/playlist.m3u");
  console.log("  - Lista M3U Películas VOD : http://" + LAN_IP + ":" + WEB_PORT + "/vod.m3u");
  console.log("  - Lista M3U Series        : http://" + LAN_IP + ":" + WEB_PORT + "/series.m3u");
  console.log("  - Sintonizador HDHomeRun  : http://" + LAN_IP + ":" + WEB_PORT);
  console.log("=================================================================");
});
