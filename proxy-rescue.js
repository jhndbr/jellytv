"use strict";

var fs = require("fs");
var https = require("https");
var path = require("path");
var upstream = require("./upstream");

var CACHE_FILE = path.join(__dirname, ".cache", "xuper-auth-proxy.json");
var DEFAULT_COUNTRIES = ["mx", "co", "pe", "cl", "ec"];
var PROBE_CONCURRENCY = 10;
var PROBE_TIMEOUT_MS = 4500;
var FETCH_TIMEOUT_MS = 8000;
var MAX_TOTAL_MS = 45000;
var MAX_ACTIVATION_ATTEMPTS = 8;

function getCountries() {
  var env = String(process.env.JELLYTV_PROXY_COUNTRIES || "").trim();
  if (!env) return DEFAULT_COUNTRIES.slice();
  var list = env
    .split(/[,\s]+/)
    .map(function (c) {
      return c.trim().toLowerCase();
    })
    .filter(Boolean);
  return list.length ? list : DEFAULT_COUNTRIES.slice();
}

function isEnabled() {
  var v = String(process.env.JELLYTV_AUTO_PROXY || "").trim().toLowerCase();
  return v !== "0" && v !== "false" && v !== "off" && v !== "no";
}

function loadCachedProxy() {
  try {
    var raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    if (raw && typeof raw.proxy === "string" && raw.proxy.trim()) {
      return raw.proxy.trim();
    }
  } catch (e) {}
  return "";
}

function saveCachedProxy(proxyUrl) {
  if (!proxyUrl) return;
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({ proxy: proxyUrl, savedAt: Date.now() }),
      "utf8"
    );
  } catch (e) {}
}

function fetchProxyScrape(country, cb) {
  var done = false;
  function finish(err, list) {
    if (done) return;
    done = true;
    cb(err, list || []);
  }
  var urlPath =
    "/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=text&country=" +
    encodeURIComponent(country);
  var req = https.request(
    {
      hostname: "api.proxyscrape.com",
      port: 443,
      path: urlPath,
      method: "GET",
      headers: {
        "User-Agent": "JellyTV/1.0",
        Accept: "text/plain",
      },
      timeout: FETCH_TIMEOUT_MS,
    },
    function (res) {
      var chunks = [];
      res.on("data", function (c) {
        chunks.push(c);
      });
      res.on("error", function (err) {
        finish(err);
      });
      res.on("end", function () {
        if (res.statusCode !== 200) {
          return finish(new Error("ProxyScrape HTTP " + res.statusCode));
        }
        var text = Buffer.concat(chunks).toString("utf8");
        var lines = text.split(/\r?\n/);
        var seen = {};
        var httpList = [];
        var socksList = [];
        for (var i = 0; i < lines.length; i++) {
          var line = lines[i].trim();
          if (!line || seen[line]) continue;
          if (!/^(http|socks4|socks5):\/\/[^\s:]+:\d+$/i.test(line)) continue;
          seen[line] = true;
          if (/^http:\/\//i.test(line)) httpList.push(line);
          else socksList.push(line);
        }
        // Priorizar HTTP (más rápidos para CONNECT) y luego SOCKS5/SOCKS4
        finish(null, httpList.concat(socksList));
      });
    }
  );
  req.on("timeout", function () {
    try {
      req.destroy();
    } catch (e) {}
    finish(new Error("ProxyScrape timeout"));
  });
  req.on("error", function (err) {
    finish(err);
  });
  req.end();
}

function tryCountryProxies(proxies, targetHost, targetPort, deadline, tryActivate, cb) {
  if (!proxies.length) return cb(new Error("lista de proxies vacía"));

  var idx = 0;
  var activeProbes = 0;
  var readyQueue = [];
  var activating = false;
  var activationAttempts = 0;
  var finished = false;
  var lastErr = null;

  function finish(err, result, proxyUrl) {
    if (finished) return;
    finished = true;
    cb(err, result, proxyUrl);
  }

  function checkDone() {
    if (finished) return;
    if (Date.now() >= deadline) {
      return finish(lastErr || new Error("tiempo agotado buscando proxy"));
    }
    if (
      !activating &&
      readyQueue.length === 0 &&
      activeProbes === 0 &&
      (idx >= proxies.length || activationAttempts >= MAX_ACTIVATION_ATTEMPTS)
    ) {
      return finish(lastErr || new Error("ningún proxy de la lista pudo activar sesión"));
    }
  }

  function pumpActivate() {
    if (finished || activating || !readyQueue.length) {
      checkDone();
      return;
    }
    if (Date.now() >= deadline || activationAttempts >= MAX_ACTIVATION_ATTEMPTS) {
      readyQueue = [];
      checkDone();
      return;
    }
    activating = true;
    activationAttempts++;
    var proxyUrl = readyQueue.shift();
    console.log(
      "[proxy-rescue] probando activación vía " +
        proxyUrl +
        " (intento " +
        activationAttempts +
        "/" +
        MAX_ACTIVATION_ATTEMPTS +
        ")..."
    );
    tryActivate(proxyUrl, function (err, result) {
      activating = false;
      if (finished) return;
      if (!err && result) {
        saveCachedProxy(proxyUrl);
        return finish(null, result, proxyUrl);
      }
      lastErr = err || new Error("activación fallida vía " + proxyUrl);
      console.log(
        "[proxy-rescue] " + proxyUrl + " no activó: " + (lastErr.message || lastErr)
      );
      pumpActivate();
      pumpProbes();
    });
  }

  function pumpProbes() {
    if (finished) return;
    if (Date.now() >= deadline || activationAttempts >= MAX_ACTIVATION_ATTEMPTS) {
      checkDone();
      return;
    }
    while (
      activeProbes < PROBE_CONCURRENCY &&
      idx < proxies.length &&
      readyQueue.length < 4
    ) {
      var candidate = proxies[idx++];
      activeProbes++;
      (function (pUrl) {
        var remaining = Math.max(1000, Math.min(PROBE_TIMEOUT_MS, deadline - Date.now()));
        upstream.probeProxy(pUrl, targetHost, targetPort, remaining, function (err) {
          activeProbes--;
          if (finished) return;
          if (!err) {
            readyQueue.push(pUrl);
            pumpActivate();
          }
          pumpProbes();
          checkDone();
        });
      })(candidate);
    }
    checkDone();
  }

  pumpProbes();
}

/**
 * Busca automáticamente un proxy LATAM vivo en ProxyScrape v4 y ejecuta
 * `tryActivate(proxyUrl, cb)` hasta obtener una sesión real.
 */
function rescueActivation(opts, tryActivate, cb) {
  if (!isEnabled()) {
    return cb(new Error("auto-proxy deshabilitado (JELLYTV_AUTO_PROXY=0)"));
  }
  var targetHost = (opts && opts.targetHost) || "mptec.dhkrxuzcy.com";
  var targetPort = (opts && opts.targetPort) || 443;
  var deadline = Date.now() + ((opts && opts.maxTotalMs) || MAX_TOTAL_MS);
  var countries = getCountries();
  var cached = loadCachedProxy();
  var seenGlobal = {};

  function nextCountry(ci, lastErr) {
    if (Date.now() >= deadline) {
      return cb(lastErr || new Error("tiempo agotado en proxy-rescue"));
    }
    if (ci >= countries.length) {
      return cb(lastErr || new Error("no se encontró proxy LATAM funcional"));
    }
    var country = countries[ci];
    console.log("[proxy-rescue] descargando proxies de ProxyScrape (" + country.toUpperCase() + ")...");
    fetchProxyScrape(country, function (fErr, list) {
      if (fErr || !list.length) {
        console.log(
          "[proxy-rescue] sin proxies en " +
            country.toUpperCase() +
            (fErr ? " (" + fErr.message + ")" : "")
        );
        return nextCountry(ci + 1, fErr || lastErr);
      }
      var fresh = [];
      for (var i = 0; i < list.length; i++) {
        if (!seenGlobal[list[i]]) {
          seenGlobal[list[i]] = true;
          fresh.push(list[i]);
        }
      }
      console.log(
        "[proxy-rescue] " +
          country.toUpperCase() +
          ": " +
          fresh.length +
          " candidatos, sondeando en paralelo..."
      );
      tryCountryProxies(fresh, targetHost, targetPort, deadline, tryActivate, function (
        err,
        res,
        proxyUrl
      ) {
        if (!err && res) return cb(null, res, proxyUrl);
        nextCountry(ci + 1, err || lastErr);
      });
    });
  }

  if (cached) {
    seenGlobal[cached] = true;
    console.log("[proxy-rescue] probando último proxy funcional en caché: " + cached);
    upstream.probeProxy(cached, targetHost, targetPort, PROBE_TIMEOUT_MS, function (pErr) {
      if (!pErr) {
        return tryActivate(cached, function (aErr, res) {
          if (!aErr && res) {
            saveCachedProxy(cached);
            return cb(null, res, cached);
          }
          console.log(
            "[proxy-rescue] proxy en caché falló al activar (" +
              ((aErr && aErr.message) || "error") +
              "), buscando nuevos..."
          );
          nextCountry(0, aErr);
        });
      }
      console.log("[proxy-rescue] proxy en caché caído, buscando nuevos...");
      nextCountry(0, pErr);
    });
    return;
  }

  nextCountry(0, null);
}

module.exports = {
  rescueActivation: rescueActivation,
  fetchProxyScrape: fetchProxyScrape,
  isEnabled: isEnabled,
};
