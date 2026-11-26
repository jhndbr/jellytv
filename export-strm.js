"use strict";

/**
 * Exportador de Biblioteca .strm + .nfo para Jellyfin, Kodi y Emby.
 * Crea carpetas en ./media-library/Movies y ./media-library/Shows
 * apuntando al servidor local XuperTV.
 */

var http = require("http");
var https = require("https");
var urlmod = require("url");
var fs = require("fs");
var path = require("path");
var os = require("os");

var imageQueue = [];
var imageActive = 0;
var IMAGE_CONCURRENCY = 12;
var downloadedImages = 0;

function enqueueImageDownload(imgUrl, destPath) {
  if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) return;
  try {
    if (fs.existsSync(destPath) && fs.statSync(destPath).size > 500) return;
  } catch (e) {}
  imageQueue.push({ url: imgUrl, dest: destPath });
}

function downloadFileOnce(imgUrl, destPath, redirects, cb) {
  if (redirects > 4) return cb(new Error("too many redirects"));
  var parsed;
  try {
    parsed = urlmod.parse(imgUrl);
  } catch (e) {
    return cb(e);
  }
  var mod = parsed.protocol === "https:" ? https : http;
  var done = false;
  function fin(err) {
    if (!done) {
      done = true;
      cb(err);
    }
  }
  var req = mod.get(
    {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
      path: parsed.path,
      rejectUnauthorized: false,
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "image/*,*/*;q=0.8",
      },
      timeout: 12000,
    },
    function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return downloadFileOnce(urlmod.resolve(imgUrl, res.headers.location), destPath, redirects + 1, fin);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return fin(new Error("HTTP " + res.statusCode));
      }
      var chunks = [];
      res.on("data", function (c) {
        chunks.push(c);
      });
      res.on("end", function () {
        var buf = Buffer.concat(chunks);
        if (buf.length < 300) return fin(new Error("empty image"));
        try {
          fs.writeFileSync(destPath, buf);
          downloadedImages++;
          fin(null);
        } catch (e) {
          fin(e);
        }
      });
      res.on("error", fin);
    }
  );
  req.on("error", fin);
  req.on("timeout", function () {
    try {
      req.abort();
    } catch (e) {}
    fin(new Error("timeout"));
  });
}

function drainImageQueue(cb) {
  if (!imageQueue.length && imageActive === 0) return cb();
  function next() {
    if (!imageQueue.length && imageActive === 0) return cb();
    while (imageActive < IMAGE_CONCURRENCY && imageQueue.length) {
      var job = imageQueue.shift();
      imageActive++;
      downloadFileOnce(job.url, job.dest, 0, function () {
        imageActive--;
        next();
      });
    }
  }
  next();
}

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
      if (addr && addr.family === "IPv4" && !addr.internal) return addr.address;
    }
  }
  return "127.0.0.1";
}

var LAN_IP = getLanIp();
var WEB_PORT = parseInt(process.env.WEB_PORT, 10) || 8920;
var BASE_URL = "http://" + LAN_IP + ":" + WEB_PORT;
var OUT_DIR = path.join(__dirname, "media-library");

function sanitize(name) {
  return String(name || "Sin Titulo")
    .replace(/[\/\\?%*:|"<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseSeriesTitleAndSeason(rawTitle) {
  var t = String(rawTitle || "Sin titulo").trim();
  var yearMatch = /\((\d{4})\)\s*$/.exec(t);
  var yearInTitle = "";
  if (yearMatch) {
    yearInTitle = yearMatch[1];
    t = t.slice(0, yearMatch.index).trim();
  }
  var seasonNum = 1;
  var sMatch = /\s+(?:T|Temp\.?|Temporada|S|Season)\s*(\d{1,2})\s*$/i.exec(t);
  if (sMatch) {
    seasonNum = parseInt(sMatch[1], 10) || 1;
    t = t.slice(0, sMatch.index).trim();
  }
  return {
    cleanTitle: t || String(rawTitle || "Sin titulo").trim(),
    seasonNum: seasonNum,
    yearInTitle: yearInTitle,
  };
}

function splitList(strOrArr) {
  if (!strOrArr) return [];
  if (Array.isArray(strOrArr)) {
    return strOrArr.map(function (x) { return String(x || "").trim(); }).filter(Boolean);
  }
  return String(strOrArr)
    .split(/[,\/]/)
    .map(function (x) { return x.trim(); })
    .filter(Boolean);
}

function durationMinutes(durStr) {
  var s = String(durStr || "").trim();
  if (!s) return "";
  var m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(s);
  if (m) {
    var mins = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    return mins > 0 ? String(mins) : "";
  }
  var n = parseInt(s, 10);
  if (n > 0) return String(n > 600 ? Math.round(n / 60) : n);
  return "";
}

function callApi(cmd, payload, cb) {
  var q = encodeURIComponent(JSON.stringify(payload || {}));
  http
    .get("http://127.0.0.1:8910/" + cmd + "?q=" + q, function (res) {
      var chunks = [];
      res.on("data", function (c) {
        chunks.push(c);
      });
      res.on("end", function () {
        try {
          cb(null, JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch (e) {
          cb(e);
        }
      });
    })
    .on("error", cb);
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function uniqueFolderName(desiredName, id, usedNames) {
  var base = sanitize(desiredName);
  if (!usedNames[base]) {
    usedNames[base] = true;
    return base;
  }
  return base + " [" + String(id || "").slice(0, 8) + "]";
}

function collectCatalog(root, cb) {
  var items = [];
  var seen = {};
  var page = 1;
  var emptyPages = 0;
  var noNewPages = 0;
  function next(err) {
    if (err || page > 100) return cb(err, items);
    callApi("home", { root: root, pageNum: page }, function (e, data) {
      if (e) return cb(e, items);
      var batch = (data && data.items) || [];
      if (!batch.length) emptyPages++;
      else emptyPages = 0;
      var newCount = 0;
      for (var i = 0; i < batch.length; i++) {
        var it = batch[i];
        if (!it || !it.id || seen[it.id]) continue;
        seen[it.id] = true;
        items.push(it);
        newCount++;
      }
      if (!newCount) noNewPages++;
      else noNewPages = 0;
      if (emptyPages >= 2 || noNewPages >= 3) return cb(null, items);
      page++;
      setTimeout(next, 25);
    });
  }
  next();
}

function buildMetaTags(it) {
  var lines = [];
  var genres = splitList(it.genres);
  for (var g = 0; g < genres.length; g++) {
    lines.push("  <genre>" + escapeXml(genres[g]) + "</genre>");
  }
  var directors = splitList(it.director);
  for (var d = 0; d < directors.length; d++) {
    lines.push("  <director>" + escapeXml(directors[d]) + "</director>");
  }
  var actors = splitList(it.actors);
  for (var a = 0; a < actors.length; a++) {
    lines.push("  <actor><name>" + escapeXml(actors[a]) + "</name></actor>");
  }
  if (it.country) {
    lines.push("  <country>" + escapeXml(it.country) + "</country>");
  }
  var rt = durationMinutes(it.duration);
  if (rt) {
    lines.push("  <runtime>" + escapeXml(rt) + "</runtime>");
  }
  if (it.poster) {
    lines.push('  <thumb aspect="poster">' + escapeXml(it.poster) + "</thumb>");
  }
  var fanart = it.backdrop || it.landscape;
  if (fanart) {
    lines.push("  <fanart><thumb>" + escapeXml(fanart) + "</thumb></fanart>");
  }
  return lines.join("\n");
}

function collectMultipleRoots(roots, cb) {
  var allItems = [];
  var seen = {};
  var rIdx = 0;
  function nextRoot() {
    if (rIdx >= roots.length) return cb(null, allItems);
    var root = roots[rIdx++];
    collectCatalog(root, function (err, items) {
      if (!err && Array.isArray(items)) {
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (!it || !it.id || seen[it.id]) continue;
          seen[it.id] = true;
          allItems.push(it);
        }
      }
      nextRoot();
    });
  }
  nextRoot();
}

function exportMovies(cb) {
  var moviesDir = path.join(OUT_DIR, "Movies");
  ensureDir(moviesDir);
  callApi("prewarm", {}, function () {
    collectMultipleRoots(["movies", "featured", "kids", "anime", "free"], function (err, items) {
      if (err) return cb(err);
      var count = 0;
      var usedNames = {};
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || !it.id || it.kind === "serie" || it.type === "teleplay" || it.volumeCount > 1) continue;
        var parsedTitle = parseSeriesTitleAndSeason(it.title);
        var yearVal = (it.year && /^\d{4}$/.test(it.year)) ? it.year : parsedTitle.yearInTitle;
        var yearSuffix = yearVal ? " (" + yearVal + ")" : "";
        var folderName = uniqueFolderName((parsedTitle.cleanTitle || "Sin titulo") + yearSuffix, it.id, usedNames);
        var itemDir = path.join(moviesDir, folderName);
        ensureDir(itemDir);

        var strmPath = path.join(itemDir, folderName + ".strm");
        var streamUrl = BASE_URL + "/vod/" + encodeURIComponent(it.id) + "/stream.mp4";
        fs.writeFileSync(strmPath, streamUrl + "\n", "utf8");

        var nfoPath = path.join(itemDir, "movie.nfo");
        var extraXml = buildMetaTags(it);
        var origParsed = parseSeriesTitleAndSeason(it.alias || it.title);
        var nfoLines = [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>',
          "<movie>",
          "  <title>" + escapeXml(parsedTitle.cleanTitle) + "</title>",
          "  <originaltitle>" + escapeXml(origParsed.cleanTitle) + "</originaltitle>",
          "  <rating>" + escapeXml(it.score && it.score !== "—" ? it.score : "") + "</rating>",
          yearVal ? "  <year>" + escapeXml(yearVal) + "</year>" : "",
          it.releaseDate ? "  <premiered>" + escapeXml(it.releaseDate) + "</premiered>" : "",
          "  <plot>" + escapeXml(it.synopsis || "") + "</plot>",
          extraXml,
          "  <lockdata>false</lockdata>",
          "</movie>",
        ].filter(Boolean);
        fs.writeFileSync(nfoPath, nfoLines.join("\n") + "\n", "utf8");
        if (it.poster) enqueueImageDownload(it.poster, path.join(itemDir, "poster.jpg"));
        var movieFanart = it.backdrop || it.landscape;
        if (movieFanart) enqueueImageDownload(movieFanart, path.join(itemDir, "backdrop.jpg"));
        count++;
      }
      cb(null, count);
    });
  });
}

function exportSeries(cb) {
  var showsDir = path.join(OUT_DIR, "Shows");
  ensureDir(showsDir);
  collectMultipleRoots(["series", "anime", "kids", "featured", "free"], function (err, items) {
    if (err) return cb(err);
    var seriesList = items.filter(function (x) {
      return x && x.id && (x.kind === "serie" || x.type === "teleplay" || x.volumeCount > 1);
    });
    if (!seriesList.length) return cb(null, 0);

    var count = 0;
    var idx = 0;
    var showFoldersByCleanKey = {};

    function processNext() {
      if (idx >= seriesList.length) {
        return cb(null, count);
      }
      var s = seriesList[idx++];
      callApi("detail", { contentId: s.id }, function (dErr, det) {
        var richItem = (det && det.item) || s;
        var merged = {
          id: s.id,
          title: richItem.title || s.title,
          alias: richItem.alias || s.alias,
          score: (richItem.score && richItem.score !== "—") ? richItem.score : s.score,
          year: (richItem.year && richItem.year !== "—") ? richItem.year : s.year,
          releaseDate: richItem.releaseDate || s.releaseDate,
          synopsis: richItem.synopsis || s.synopsis,
          genres: (richItem.genres && richItem.genres.length) ? richItem.genres : s.genres,
          director: richItem.director || s.director,
          actors: richItem.actors || s.actors,
          country: richItem.country || s.country,
          duration: richItem.duration || s.duration,
          poster: richItem.poster || s.poster,
          landscape: richItem.landscape || s.landscape,
          backdrop: richItem.backdrop || s.backdrop,
        };

        var parsed = parseSeriesTitleAndSeason(merged.title);
        var origParsed = parseSeriesTitleAndSeason(merged.alias || merged.title);
        var yearVal = (merged.year && /^\d{4}$/.test(merged.year)) ? merged.year : parsed.yearInTitle;
        var yearSuffix = yearVal ? " (" + yearVal + ")" : "";
        var cleanKey = sanitize(parsed.cleanTitle).toLowerCase();
        var folderBaseName = showFoldersByCleanKey[cleanKey];
        if (!folderBaseName) {
          folderBaseName = sanitize(parsed.cleanTitle + yearSuffix);
          showFoldersByCleanKey[cleanKey] = folderBaseName;
        }
        var showFolder = path.join(showsDir, folderBaseName);
        ensureDir(showFolder);

        var nfoPath = path.join(showFolder, "tvshow.nfo");
        var extraXml = buildMetaTags(merged);
        var nfoLines = [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>',
          "<tvshow>",
          "  <title>" + escapeXml(parsed.cleanTitle) + "</title>",
          "  <originaltitle>" + escapeXml(origParsed.cleanTitle) + "</originaltitle>",
          "  <rating>" + escapeXml(merged.score && merged.score !== "—" ? merged.score : "") + "</rating>",
          yearVal ? "  <year>" + escapeXml(yearVal) + "</year>" : "",
          merged.releaseDate ? "  <premiered>" + escapeXml(merged.releaseDate) + "</premiered>" : "",
          "  <plot>" + escapeXml(merged.synopsis || "") + "</plot>",
          extraXml,
          "  <lockdata>false</lockdata>",
          "</tvshow>",
        ].filter(Boolean);
        fs.writeFileSync(nfoPath, nfoLines.join("\n") + "\n", "utf8");
        if (merged.poster) enqueueImageDownload(merged.poster, path.join(showFolder, "poster.jpg"));
        var showFanart = merged.backdrop || merged.landscape;
        if (showFanart) enqueueImageDownload(showFanart, path.join(showFolder, "backdrop.jpg"));

        var seasonNum = parsed.seasonNum || 1;
        var seasonStr = seasonNum < 10 ? "0" + seasonNum : String(seasonNum);
        var seasonFolder = path.join(showFolder, "Season " + seasonStr);
        ensureDir(seasonFolder);

        var eps = (det && det.episodes) || [];
        for (var e = 0; e < eps.length; e++) {
          var ep = eps[e];
          if (!ep || !ep.id) continue;
          var epNum = parseInt(ep.number, 10) || (e + 1);
          var epStr = epNum < 10 ? "0" + epNum : String(epNum);
          var baseEpName = sanitize(parsed.cleanTitle) + " - S" + seasonStr + "E" + epStr;
          var strmUrl = BASE_URL + "/vod/" + encodeURIComponent(ep.id) + "/stream.mp4?seriesId=" + encodeURIComponent(s.id);
          fs.writeFileSync(path.join(seasonFolder, baseEpName + ".strm"), strmUrl + "\n", "utf8");

          var epDisplayTitle = String(ep.title || ("Episodio " + epNum))
            .replace(/^.*_[0-9]+$/, "Episodio " + epNum);
          var epNfo = [
            '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>',
            "<episodedetails>",
            "  <title>" + escapeXml(epDisplayTitle) + "</title>",
            "  <season>" + seasonNum + "</season>",
            "  <episode>" + epNum + "</episode>",
            ep.description ? "  <plot>" + escapeXml(ep.description) + "</plot>" : "",
            ep.picture ? "  <thumb>" + escapeXml(ep.picture) + "</thumb>" : "",
            "  <lockdata>false</lockdata>",
            "</episodedetails>",
          ].filter(Boolean);
          fs.writeFileSync(path.join(seasonFolder, baseEpName + ".nfo"), epNfo.join("\n") + "\n", "utf8");
          count++;
        }
        setTimeout(processNext, 35);
      });
    }
    processNext();
  });
}

console.log("[*] Exportando catálogo VOD (Películas y Series) a archivos .strm para Jellyfin...");
exportMovies(function (mErr, mTotal) {
  if (mErr) console.log("[!] Aviso en películas:", mErr.message);
  else console.log("[✓] Exportadas " + mTotal + " películas en: " + path.join(OUT_DIR, "Movies"));

  exportSeries(function (sErr, sTotal) {
    if (sErr) console.log("[!] Aviso en series:", sErr.message);
    else console.log("[✓] Exportados " + sTotal + " episodios de series en: " + path.join(OUT_DIR, "Shows"));
    console.log("[*] Descargando portadas locales (poster.jpg y backdrop.jpg)...");
    drainImageQueue(function () {
      console.log("[✓] Descargadas " + downloadedImages + " imágenes de portadas/fondos.");
      console.log("=================================================================");
      console.log("  Pasos en Jellyfin:");
      console.log("  1. Biblioteca 'Películas' -> Ruta: " + path.join(OUT_DIR, "Movies"));
      console.log("  2. Biblioteca 'Series'    -> Ruta: " + path.join(OUT_DIR, "Shows"));
      console.log("=================================================================");
    });
  });
});
