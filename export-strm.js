"use strict";

/**
 * Exportador de Biblioteca .strm + .nfo para Jellyfin, Kodi y Emby.
 * Crea carpetas en ./media-library/Movies
 * apuntando al servidor local XuperTV.
 */

var http = require("http");
var fs = require("fs");
var path = require("path");
var os = require("os");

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

function exportMovies(cb) {
  var moviesDir = path.join(OUT_DIR, "Movies");
  ensureDir(moviesDir);
  callApi("prewarm", {}, function () {
    callApi("home", { root: "movies", pageNum: 1 }, function (err, data) {
      if (err || !data || !data.items) {
        return cb(err || new Error((data && data.errorText) || "Sin datos de películas"));
      }
      var count = 0;
      for (var i = 0; i < data.items.length; i++) {
        var it = data.items[i];
        if (!it || !it.id || it.kind === "serie") continue;
        var yearSuffix = it.year && /^\d{4}$/.test(it.year) ? " (" + it.year + ")" : "";
        var folderName = sanitize(it.title) + yearSuffix;
        var itemDir = path.join(moviesDir, folderName);
        ensureDir(itemDir);

        var strmPath = path.join(itemDir, folderName + ".strm");
        var streamUrl = BASE_URL + "/vod/" + encodeURIComponent(it.id) + "/stream.mp4";
        fs.writeFileSync(strmPath, streamUrl + "\n", "utf8");

        var nfoPath = path.join(itemDir, "movie.nfo");
        var genresXml = (it.genres || [])
          .map(function (g) {
            return "  <genre>" + escapeXml(g) + "</genre>";
          })
          .join("\n");
        var nfo = [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>',
          "<movie>",
          "  <title>" + escapeXml(it.title) + "</title>",
          "  <originaltitle>" + escapeXml(it.alias || it.title) + "</originaltitle>",
          "  <rating>" + escapeXml(it.score !== "—" ? it.score : "") + "</rating>",
          "  <year>" + escapeXml(it.year !== "—" ? it.year : "") + "</year>",
          "  <plot>" + escapeXml(it.synopsis || "") + "</plot>",
          genresXml,
          it.poster ? '  <thumb aspect="poster">' + escapeXml(it.poster) + "</thumb>" : "",
          "</movie>",
        ].join("\n");
        fs.writeFileSync(nfoPath, nfo + "\n", "utf8");
        count++;
      }
      cb(null, count);
    });
  });
}

function exportSeries(cb) {
  var showsDir = path.join(OUT_DIR, "Shows");
  ensureDir(showsDir);
  callApi("home", { root: "series", pageNum: 1 }, function (err, data) {
    if (err || !data || !data.items) {
      return cb(err || new Error((data && data.errorText) || "Sin datos de series"));
    }
    var seriesList = (data.items || []).filter(function (x) {
      return x && x.id && (x.kind === "serie" || x.type === "teleplay" || x.volumeCount > 1);
    });
    if (!seriesList.length) return cb(null, 0);

    var count = 0;
    var idx = 0;
    function processNext() {
      if (idx >= seriesList.length) {
        return cb(null, count);
      }
      var s = seriesList[idx++];
      var yearSuffix = s.year && /^\d{4}$/.test(s.year) ? " (" + s.year + ")" : "";
      var showFolder = path.join(showsDir, sanitize(s.title) + yearSuffix);
      ensureDir(showFolder);

      // tvshow.nfo
      var nfoPath = path.join(showFolder, "tvshow.nfo");
      var nfo = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>',
        "<tvshow>",
        "  <title>" + escapeXml(s.title) + "</title>",
        "  <plot>" + escapeXml(s.synopsis || "") + "</plot>",
        s.poster ? '  <thumb aspect="poster">' + escapeXml(s.poster) + "</thumb>" : "",
        "</tvshow>",
      ].join("\n");
      fs.writeFileSync(nfoPath, nfo + "\n", "utf8");

      // Consultar detalle para obtener episodios
      callApi("detail", { contentId: s.id }, function (dErr, det) {
        var eps = (det && det.episodes) || [];
        for (var e = 0; e < eps.length; e++) {
          var ep = eps[e];
          var epNum = ep.number || (e + 1);
          var seasonFolder = path.join(showFolder, "Season 01");
          ensureDir(seasonFolder);
          var epStr = epNum < 10 ? "0" + epNum : String(epNum);
          var epFileName = sanitize(s.title) + " - S01E" + epStr + ".strm";
          var strmUrl = BASE_URL + "/vod/" + encodeURIComponent(ep.id) + "/stream.mp4?seriesId=" + encodeURIComponent(s.id);
          fs.writeFileSync(path.join(seasonFolder, epFileName), strmUrl + "\n", "utf8");
          count++;
        }
        setTimeout(processNext, 50);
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
    console.log("=================================================================");
    console.log("  Pasos en Jellyfin:");
    console.log("  1. Biblioteca 'Películas' -> Ruta: " + path.join(OUT_DIR, "Movies"));
    console.log("  2. Biblioteca 'Series'    -> Ruta: " + path.join(OUT_DIR, "Shows"));
    console.log("=================================================================");
  });
});
