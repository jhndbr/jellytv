"use strict";

/**
 * Motor de Catálogos estilo Stremio para JellyTV:
 *  - Cinemeta oficial de Stremio (Populares, Estrenos / Nuevas, Top IMDb)
 *  - Streaming Catalogs (Netflix, Prime Video, HBO/Max, Disney+, Paramount+, Apple TV+, Hulu, Peacock)
 *  - Cruce inteligente contra el backend + caché persistente en disco (catalog-match-cache.json)
 *    + caché por página con deduplicación en vuelo (0ms al volver a un catálogo ya cargado)
 */

var http = require("http");
var https = require("https");
var urlmod = require("url");
var fs = require("fs");
var path = require("path");

var CINEMETA_BASE = "https://v3-cinemeta.strem.io";
var STREAMING_BASE = "https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club/nfx,amp,dnp,hbm,atp,pmp,hlu,pcp";
var MATCH_CACHE_FILE = path.join(__dirname, "catalog-match-cache.json");
var CATALOG_CACHE_FILE = path.join(__dirname, "catalog-cache.json");

var CATALOGS = [
  { id: "popular", name: "Populares", source: "cinemeta", catalogId: "top", group: "featured", accent: "#f43f5e", badge: "TOP", desc: "Tendencias globales" },
  { id: "new", name: "Estrenos", source: "cinemeta", catalogId: "year", group: "featured", accent: "#f59e0b", badge: "NEW", desc: "Lanzamientos recientes" },
  { id: "imdb", name: "Top IMDb", source: "cinemeta", catalogId: "imdbRating", group: "featured", accent: "#eab308", badge: "IMDb", desc: "Mejor puntuadas en IMDb" },
  { id: "netflix", name: "Netflix", source: "streaming", catalogId: "nfx", group: "platforms", accent: "#e50914", badge: "N", desc: "Catálogo popular de Netflix" },
  { id: "prime", name: "Prime Video", source: "streaming", catalogId: "amp", group: "platforms", accent: "#00a8e1", badge: "Prime", desc: "Catálogo de Prime Video" },
  { id: "max", name: "Max", source: "streaming", catalogId: "hbm", group: "platforms", accent: "#8b5cf6", badge: "MAX", desc: "Catálogo de HBO y Max" },
  { id: "disney", name: "Disney+", source: "streaming", catalogId: "dnp", group: "platforms", accent: "#2563eb", badge: "D+", desc: "Catálogo de Disney+" },
  { id: "paramount", name: "Paramount+", source: "streaming", catalogId: "pmp", group: "platforms", accent: "#0064ff", badge: "P+", desc: "Catálogo de Paramount+" },
  { id: "appletv", name: "Apple TV+", source: "streaming", catalogId: "atp", group: "platforms", accent: "#cbd5e1", badge: "TV+", desc: "Originales de Apple TV+" },
  { id: "hulu", name: "Hulu", source: "streaming", catalogId: "hlu", group: "platforms", accent: "#1ce783", badge: "hulu", desc: "Catálogo de Hulu" },
  { id: "peacock", name: "Peacock", source: "streaming", catalogId: "pcp", group: "platforms", accent: "#facc15", badge: "Pck", desc: "Catálogo de Peacock" },
];

var CATALOG_BY_ID = {};
CATALOGS.forEach(function (c) { CATALOG_BY_ID[c.id] = c; });

var DAY_MS = 24 * 60 * 60 * 1000;
var CATALOG_CACHE_TTL = 7 * DAY_MS;   // 1 semana en disco
var PAGE_CACHE_TTL = 7 * DAY_MS;      // 1 semana en disco
var STALE_MAX_AGE = 30 * DAY_MS;      // hasta 1 mes sirve al instante mientras refresca en 2do plano
var MATCH_HIT_TTL = 14 * DAY_MS;      // 2 semanas para coincidencias encontradas
var MATCH_MISS_TTL = 7 * DAY_MS;      // 1 semana para no encontrados
var MAX_MATCH_CACHE = 8000;

var rawCatalogCache = {};
var rawCatalogInFlight = {};
var pageCache = {};
var pageInFlight = {};
var matchCache = {};
var homeIndex = { at: 0, movies: {}, series: {} };
var saveTimer = null;
var catalogSaveTimer = null;
var warmupStarted = false;
var imageHealer = function (u) { return u || ""; };

function setImageHealer(fn) {
  if (typeof fn === "function") imageHealer = fn;
}

function sanitizeExternalImage(rawUrl, imdbId, kind) {
  var u = String(rawUrl || "").trim();
  var cleanImdb = /^tt\d+$/i.test(String(imdbId || "").trim()) ? String(imdbId).trim() : "";
  var isBad = !u ||
    !/^https?:\/\//i.test(u) ||
    /[\x00-\x1f\x7f]/.test(u) ||
    /ratingposterdb\.com/i.test(u);
  if (!isBad) return u;
  if (cleanImdb) {
    return "https://images.metahub.space/" + (kind === "background" ? "background" : "poster") + "/medium/" + cleanImdb + "/img";
  }
  return "";
}

function compactRawMeta(m) {
  if (!m) return null;
  var imdbId = m.imdb_id || m.id || "";
  return {
    id: imdbId,
    imdb_id: imdbId,
    name: m.name || "",
    year: m.year || "",
    releaseInfo: m.releaseInfo || "",
    released: m.released || "",
    imdbRating: m.imdbRating || "",
    poster: sanitizeExternalImage(m.poster, imdbId, "poster"),
    background: sanitizeExternalImage(m.background, imdbId, "background"),
    runtime: m.runtime || "",
    genres: Array.isArray(m.genres) ? m.genres.slice(0, 4) : Array.isArray(m.genre) ? m.genre.slice(0, 4) : [],
    description: String(m.description || "").slice(0, 420),
    cast: Array.isArray(m.cast) ? m.cast.slice(0, 5) : [],
    director: Array.isArray(m.director) ? m.director.slice(0, 3) : (m.director || ""),
  };
}

function healPagePayloadImages(payload) {
  if (!payload || !Array.isArray(payload.items)) return payload;
  payload.items.forEach(function (it) {
    if (!it) return;
    it.poster = sanitizeExternalImage(it.poster, it.imdbId, "poster");
    it.background = sanitizeExternalImage(it.background, it.imdbId, "background");
    if (it.backendItem) {
      it.backendItem.poster = imageHealer(it.backendItem.poster);
      it.backendItem.backdrop = imageHealer(it.backendItem.backdrop);
    }
  });
  return payload;
}

function loadCachesFromDisk() {
  try {
    if (fs.existsSync(MATCH_CACHE_FILE)) {
      var parsed = JSON.parse(fs.readFileSync(MATCH_CACHE_FILE, "utf8"));
      if (parsed && typeof parsed === "object") matchCache = parsed;
    }
  } catch (e) {}
  try {
    if (fs.existsSync(CATALOG_CACHE_FILE)) {
      var cParsed = JSON.parse(fs.readFileSync(CATALOG_CACHE_FILE, "utf8"));
      if (cParsed && typeof cParsed === "object") {
        if (cParsed.raw && typeof cParsed.raw === "object") rawCatalogCache = cParsed.raw;
        if (cParsed.pages && typeof cParsed.pages === "object") pageCache = cParsed.pages;
      }
    }
  } catch (e) {}
}

function flushCacheSync() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (catalogSaveTimer) { clearTimeout(catalogSaveTimer); catalogSaveTimer = null; }
  try {
    fs.writeFileSync(MATCH_CACHE_FILE, JSON.stringify(matchCache), "utf8");
  } catch (e) {}
  try {
    fs.writeFileSync(CATALOG_CACHE_FILE, JSON.stringify({ raw: rawCatalogCache, pages: pageCache }), "utf8");
  } catch (e) {}
}

function scheduleMatchSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(function () {
    saveTimer = null;
    try { fs.writeFileSync(MATCH_CACHE_FILE, JSON.stringify(matchCache), "utf8"); } catch (e) {}
  }, 3000);
}

function scheduleCatalogSave() {
  if (catalogSaveTimer) return;
  catalogSaveTimer = setTimeout(function () {
    catalogSaveTimer = null;
    try { fs.writeFileSync(CATALOG_CACHE_FILE, JSON.stringify({ raw: rawCatalogCache, pages: pageCache }), "utf8"); } catch (e) {}
  }, 2500);
}

loadCachesFromDisk();

function fetchJson(targetUrl, redirects, cb) {
  if (redirects > 4) return cb(new Error("Demasiadas redirecciones"));
  var parsed;
  try { parsed = urlmod.parse(targetUrl); } catch (e) { return cb(e); }
  var mod = parsed.protocol === "https:" ? https : http;
  var done = false;
  function fin(err, data) {
    if (!done) { done = true; cb(err, data); }
  }
  var req = mod.get({
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
    path: parsed.path,
    timeout: 10000,
    headers: {
      "User-Agent": "JellyTV/4.0 (StremioCatalogClient)",
      Accept: "application/json",
    },
  }, function (res) {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      return fetchJson(urlmod.resolve(targetUrl, res.headers.location), redirects + 1, fin);
    }
    if (res.statusCode !== 200) {
      res.resume();
      return fin(new Error("HTTP " + res.statusCode + " consultando catálogo externo"));
    }
    var chunks = [];
    var total = 0;
    res.on("data", function (c) {
      total += c.length;
      if (total <= 8 * 1024 * 1024) chunks.push(c);
    });
    res.on("end", function () {
      try {
        fin(null, JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        fin(new Error("Respuesta inválida del catálogo Stremio"));
      }
    });
    res.on("error", fin);
  });
  req.on("timeout", function () { try { req.destroy(); } catch (e) {} fin(new Error("Tiempo agotado consultando catálogo Stremio")); });
  req.on("error", fin);
}

function normTitle(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(?:season|temporada|temp\.?|part|parte)\s*\d+\b/g, " ")
    .replace(/\b[st]\s*0?\d+\b$/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normTitleKeepNumbers(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(?:season|temporada|temp\.?)\s*\d+\b/g, " ")
    .replace(/\b[st]0?\d+\b$/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extractSeasonNum(str) {
  var s = String(str || "");
  var m = /\b(?:season|temporada|temp\.?)\s*(\d+)\b/i.exec(s) || /\b[ST]0?(\d+)\b/i.exec(s);
  return m ? parseInt(m[1], 10) : 0;
}

function extractYear(str) {
  var m = /\b(19\d{2}|20\d{2})\b/.exec(String(str || ""));
  return m ? parseInt(m[1], 10) : 0;
}

function isBackendSeries(item) {
  return !!(item && (item.kind === "serie" || item.type === "teleplay" || Number(item.volumeCount) > 1));
}

function tokenJaccard(a, b) {
  if (!a || !b) return 0;
  var ta = a.split(" ").filter(Boolean);
  var tb = b.split(" ").filter(Boolean);
  if (!ta.length || !tb.length) return 0;
  var setA = {};
  ta.forEach(function (w) { setA[w] = true; });
  var inter = 0;
  var union = Object.keys(setA).length;
  var seenB = {};
  tb.forEach(function (w) {
    if (seenB[w]) return;
    seenB[w] = true;
    if (setA[w]) inter++;
    else union++;
  });
  return union > 0 ? inter / union : 0;
}

function scoreCandidate(meta, cand) {
  if (!cand || !cand.id || /^mz_/i.test(String(cand.id))) return -999;
  var wantSeries = meta.type === "series";
  var candSeries = isBackendSeries(cand);
  if (wantSeries !== candSeries) return -999;

  var targetStrict = normTitleKeepNumbers(meta.name);
  var targetLoose = normTitle(meta.name);
  if (!targetStrict) return -999;

  var candNames = [
    normTitleKeepNumbers(cand.alias),
    normTitleKeepNumbers(cand.title),
    normTitle(cand.alias),
    normTitle(cand.title),
  ].filter(Boolean);

  var titleScore = 0;
  for (var i = 0; i < candNames.length; i++) {
    var cn = candNames[i];
    if (cn === targetStrict || cn === targetLoose) {
      titleScore = Math.max(titleScore, 100);
      break;
    }
    var jac = Math.max(tokenJaccard(targetStrict, cn), tokenJaccard(targetLoose, cn));
    if (jac >= 0.85) {
      titleScore = Math.max(titleScore, Math.round(70 + jac * 25));
    } else if (jac >= 0.68 && (cn.indexOf(targetStrict) === 0 || targetStrict.indexOf(cn) === 0)) {
      titleScore = Math.max(titleScore, 72);
    }
  }

  if (titleScore < 70) return -1;

  var metaYear = extractYear(meta.year || meta.releaseInfo || meta.released);
  var candYear = extractYear(cand.year || cand.releaseDate);
  var bonus = 0;

  if (metaYear && candYear) {
    var diff = Math.abs(metaYear - candYear);
    if (diff === 0) bonus += 25;
    else if (diff === 1) bonus += 16;
    else if (!wantSeries && diff > 2) bonus -= 55;
    else if (wantSeries && candYear >= metaYear) bonus += 4;
  }

  if (wantSeries) {
    var sNum = extractSeasonNum(cand.alias) || extractSeasonNum(cand.title);
    if (sNum === 1) bonus += 20;
    else if (sNum > 1) bonus += Math.max(0, 12 - sNum);
  }

  return titleScore + bonus;
}

function pickBestCandidate(meta, candidates) {
  var best = null;
  var bestScore = 69;
  for (var i = 0; i < (candidates || []).length; i++) {
    var sc = scoreCandidate(meta, candidates[i]);
    if (sc > bestScore) {
      bestScore = sc;
      best = candidates[i];
    }
  }
  return best;
}

function indexBackendItems(items) {
  if (!Array.isArray(items) || !items.length) return;
  homeIndex.at = Date.now();
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (!it || !it.id || /^mz_/i.test(String(it.id))) continue;
    var bucket = isBackendSeries(it) ? homeIndex.series : homeIndex.movies;
    var keys = [normTitleKeepNumbers(it.alias), normTitleKeepNumbers(it.title)].filter(Boolean);
    for (var k = 0; k < keys.length; k++) {
      if (!bucket[keys[k]]) bucket[keys[k]] = [];
      if (!bucket[keys[k]].some(function (x) { return x.id === it.id; })) {
        bucket[keys[k]].push(it);
      }
    }
  }
}

function getStremioCatalogUrl(cat, type) {
  var stremioType = type === "series" ? "series" : "movie";
  if (cat.source === "cinemeta") {
    return CINEMETA_BASE + "/catalog/" + stremioType + "/" + cat.catalogId + ".json";
  }
  return STREAMING_BASE + "/catalog/" + stremioType + "/" + cat.catalogId + ".json";
}

function fetchRawCatalog(cat, type, forceRefresh, cb) {
  var key = cat.id + ":" + type;
  var cached = rawCatalogCache[key];
  if (!forceRefresh && cached && Array.isArray(cached.metas) && cached.metas.length) {
    var age = Date.now() - cached.at;
    if (age < CATALOG_CACHE_TTL) {
      return process.nextTick(function () { cb(null, cached.metas); });
    }
    if (age < STALE_MAX_AGE) {
      process.nextTick(function () { cb(null, cached.metas); });
      fetchRawCatalog(cat, type, true, function () {});
      return;
    }
  }
  if (rawCatalogInFlight[key]) {
    rawCatalogInFlight[key].push(cb);
    return;
  }
  rawCatalogInFlight[key] = [cb];
  fetchJson(getStremioCatalogUrl(cat, type), 0, function (err, data) {
    var waiters = rawCatalogInFlight[key] || [];
    delete rawCatalogInFlight[key];
    var metas = !err && data && Array.isArray(data.metas)
      ? data.metas.slice(0, 120).map(compactRawMeta).filter(Boolean)
      : [];
    if (!err && metas.length) {
      rawCatalogCache[key] = { at: Date.now(), metas: metas };
      scheduleCatalogSave();
    } else if (cached && Array.isArray(cached.metas) && cached.metas.length) {
      // Fallback a caché previa si el addon externo falló
      metas = cached.metas;
      err = null;
    }
    waiters.forEach(function (fn) { fn(err, metas); });
  });
}

function compactBackendItem(it) {
  if (!it) return null;
  return {
    id: it.id,
    title: it.title,
    alias: it.alias || "",
    poster: imageHealer(it.poster || ""),
    backdrop: imageHealer(it.backdrop || it.landscape || ""),
    year: it.year || "",
    score: it.score || "",
    kind: it.kind || "",
    type: it.type || "",
    duration: it.duration || "",
    genres: it.genres || [],
    synopsis: it.synopsis || "",
    volumeCount: it.volumeCount || 0,
  };
}

function setMatchCache(key, item) {
  matchCache[key] = { at: Date.now(), item: item || null };
  scheduleMatchSave();
}

function resolveMetaAgainstBackend(meta, callBackendApi, cb) {
  var type = meta.type === "series" ? "series" : "movie";
  var year = extractYear(meta.year || meta.releaseInfo || meta.released);
  var cacheKey = type + ":" + (meta.imdbId || meta.id || normTitleKeepNumbers(meta.name)) + ":" + year;
  var now = Date.now();
  var cached = matchCache[cacheKey];
  if (cached && now - cached.at < (cached.item ? MATCH_HIT_TTL : MATCH_MISS_TTL)) {
    return process.nextTick(function () { cb(null, cached.item); });
  }

  var bucket = type === "series" ? homeIndex.series : homeIndex.movies;
  var normName = normTitleKeepNumbers(meta.name);
  if (bucket[normName] && bucket[normName].length) {
    var localHit = pickBestCandidate(meta, bucket[normName]);
    if (localHit) {
      var compactLocal = compactBackendItem(localHit);
      setMatchCache(cacheKey, compactLocal);
      return process.nextTick(function () { cb(null, compactLocal); });
    }
  }

  var query = String(meta.name || "")
    .replace(/[:'’"!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 44);
  if (!query) {
    setMatchCache(cacheKey, null);
    return process.nextTick(function () { cb(null, null); });
  }

  callBackendApi("search", { value: query, pageNum: 1 }, function (err, data) {
    if (err || !data || !Array.isArray(data.items)) return cb(null, null);
    var hit = pickBestCandidate(meta, data.items);
    if (!hit && query.indexOf(" ") !== -1 && query.length > 18) {
      var shortQ = String(meta.name || "").split(/[:\-–]/)[0].trim();
      if (shortQ && shortQ.length >= 3 && shortQ.toLowerCase() !== query.toLowerCase()) {
        return callBackendApi("search", { value: shortQ, pageNum: 1 }, function (err2, data2) {
          var hit2 = !err2 && data2 && Array.isArray(data2.items) ? pickBestCandidate(meta, data2.items) : null;
          var compact2 = compactBackendItem(hit2);
          setMatchCache(cacheKey, compact2);
          cb(null, compact2);
        });
      }
    }
    var compact = compactBackendItem(hit);
    setMatchCache(cacheKey, compact);
    cb(null, compact);
  });
}

function getCatalogPage(opts, callBackendApi, cb) {
  var cat = CATALOG_BY_ID[opts.id] || CATALOG_BY_ID.popular;
  var type = opts.type === "series" ? "series" : "movie";
  var page = Math.max(1, parseInt(opts.page, 10) || 1);
  var limit = Math.max(12, Math.min(40, parseInt(opts.limit, 10) || 24));
  var sortMode = opts.sort || "available_first";
  var forceRefresh = !!opts.refresh;

  var pageKey = cat.id + ":" + type + ":" + page + ":" + limit + ":" + sortMode;
  var cachedPage = pageCache[pageKey];
  if (!forceRefresh && cachedPage && cachedPage.payload) {
    var pageAge = Date.now() - cachedPage.at;
    var readyPayload = healPagePayloadImages(Object.assign({}, cachedPage.payload, { cached: true, cachedAt: cachedPage.at }));
    if (pageAge < PAGE_CACHE_TTL) {
      return process.nextTick(function () { cb(null, readyPayload); });
    }
    if (pageAge < STALE_MAX_AGE) {
      process.nextTick(function () { cb(null, readyPayload); });
      getCatalogPage(Object.assign({}, opts, { refresh: true }), callBackendApi, function () {});
      return;
    }
  }
  if (!forceRefresh && pageInFlight[pageKey]) {
    pageInFlight[pageKey].push(cb);
    return;
  }
  pageInFlight[pageKey] = [cb];

  function finishPage(err, payload) {
    var waiters = pageInFlight[pageKey] || [];
    delete pageInFlight[pageKey];
    if (!err && payload) {
      var nowAt = Date.now();
      payload.cachedAt = nowAt;
      pageCache[pageKey] = { at: nowAt, payload: payload };
      scheduleCatalogSave();
    }
    waiters.forEach(function (fn) { fn(err, payload); });
  }

  fetchRawCatalog(cat, type, forceRefresh, function (err, metas) {
    if (err) return finishPage(err);
    var offset = (page - 1) * limit;
    var slice = metas.slice(offset, offset + limit);
    if (!slice.length) {
      return finishPage(null, {
        ok: true,
        catalog: cat,
        type: type,
        page: page,
        limit: limit,
        totalCatalogItems: metas.length,
        hasMore: false,
        stats: { available: 0, unavailable: 0, checked: 0 },
        items: [],
      });
    }

    var results = new Array(slice.length);
    var idx = 0;
    var active = 0;
    var finished = 0;
    var CONCURRENCY = 6;

    function doneAll() {
      var availableCount = 0;
      results.forEach(function (r) { if (r && r.available) availableCount++; });
      var ordered = results.filter(Boolean);
      if (sortMode === "available_first") {
        ordered.sort(function (a, b) {
          if (a.available !== b.available) return a.available ? -1 : 1;
          return a.rank - b.rank;
        });
      } else if (sortMode === "rating") {
        ordered.sort(function (a, b) {
          if (a.available !== b.available) return a.available ? -1 : 1;
          return (Number(b.imdbRating) || 0) - (Number(a.imdbRating) || 0);
        });
      }
      finishPage(null, {
        ok: true,
        catalog: cat,
        type: type,
        page: page,
        limit: limit,
        totalCatalogItems: metas.length,
        hasMore: offset + slice.length < metas.length,
        stats: {
          available: availableCount,
          unavailable: ordered.length - availableCount,
          checked: ordered.length,
        },
        items: ordered,
      });
    }

    function pump() {
      while (active < CONCURRENCY && idx < slice.length) {
        var curPos = idx++;
        var curMeta = slice[curPos];
        (function (pos, meta) {
          active++;
          var imdbId = meta.imdb_id || meta.id || "";
          var normalizedMeta = {
            rank: offset + pos + 1,
            imdbId: imdbId,
            name: meta.name || "",
            type: type,
            year: String(extractYear(meta.year || meta.releaseInfo || meta.released) || ""),
            imdbRating: meta.imdbRating || "",
            poster: sanitizeExternalImage(meta.poster, imdbId, "poster"),
            background: sanitizeExternalImage(meta.background, imdbId, "background"),
            runtime: meta.runtime || "",
            genres: Array.isArray(meta.genres) ? meta.genres : Array.isArray(meta.genre) ? meta.genre : [],
            description: meta.description || "",
            cast: Array.isArray(meta.cast) ? meta.cast.slice(0, 5) : [],
            director: Array.isArray(meta.director) ? meta.director.join(", ") : (meta.director || ""),
          };
          resolveMetaAgainstBackend(normalizedMeta, callBackendApi, function (_, backendItem) {
            results[pos] = Object.assign({}, normalizedMeta, {
              available: !!backendItem,
              backendItem: backendItem || null,
            });
            active--;
            finished++;
            if (finished === slice.length) doneAll();
            else pump();
          });
        })(curPos, curMeta);
      }
    }

    pump();
  });
}

function pruneCaches() {
  var now = Date.now();
  Object.keys(rawCatalogCache).forEach(function (k) {
    if (now - rawCatalogCache[k].at > STALE_MAX_AGE) delete rawCatalogCache[k];
  });
  Object.keys(pageCache).forEach(function (k) {
    if (now - pageCache[k].at > STALE_MAX_AGE) delete pageCache[k];
  });
  Object.keys(matchCache).forEach(function (k) {
    var e = matchCache[k];
    var ttl = e && e.item ? MATCH_HIT_TTL : MATCH_MISS_TTL;
    if (!e || now - e.at > ttl) delete matchCache[k];
  });
  var remaining = Object.keys(matchCache);
  if (remaining.length > MAX_MATCH_CACHE) {
    remaining
      .sort(function (a, b) { return (matchCache[a].at || 0) - (matchCache[b].at || 0); })
      .slice(0, remaining.length - MAX_MATCH_CACHE)
      .forEach(function (k) { delete matchCache[k]; });
  }
}

function startBackgroundWarmup(callBackendApi) {
  if (warmupStarted || typeof callBackendApi !== "function") return;
  warmupStarted = true;
  var queue = [
    { id: "netflix", type: "movie" },
    { id: "netflix", type: "series" },
    { id: "prime", type: "movie" },
    { id: "prime", type: "series" },
    { id: "max", type: "movie" },
    { id: "max", type: "series" },
    { id: "disney", type: "movie" },
    { id: "paramount", type: "movie" },
    { id: "popular", type: "movie" },
    { id: "new", type: "movie" },
  ];
  var cursor = 0;
  function next() {
    if (cursor >= queue.length) return;
    var job = queue[cursor++];
    var pageKey = job.id + ":" + job.type + ":1:24:available_first";
    var existing = pageCache[pageKey];
    if (existing && Date.now() - existing.at < PAGE_CACHE_TTL) {
      return setTimeout(next, 200);
    }
    getCatalogPage({ id: job.id, type: job.type, page: 1, limit: 24, sort: "available_first", refresh: false }, callBackendApi, function () {
      setTimeout(next, 2200);
    });
  }
  setTimeout(next, 9000);
}

module.exports = {
  CATALOGS: CATALOGS,
  getCatalogsList: function () { return CATALOGS; },
  getCatalogPage: getCatalogPage,
  indexBackendItems: indexBackendItems,
  setImageHealer: setImageHealer,
  startBackgroundWarmup: startBackgroundWarmup,
  pruneCaches: pruneCaches,
  flushCacheSync: flushCacheSync,
  getStats: function () {
    return {
      cachedCatalogs: Object.keys(rawCatalogCache).length,
      cachedPages: Object.keys(pageCache).length,
      cachedMatches: Object.keys(matchCache).length,
      indexedMovies: Object.keys(homeIndex.movies).length,
      indexedSeries: Object.keys(homeIndex.series).length,
    };
  },
};
