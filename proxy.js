"use strict";

/**
 * Proxy HTTP/HLS/TS interno para JellyTV:
 *  - Reenvío Range/HEAD con caché de transporte por host (HTTPS -> HTTP / SNI CacheFly / DoH / backup CDNs)
 *  - Reescritura de manifiestos HLS con preservación de extensiones (.ts / .m3u8) y secuencia estable
 *  - Soporte de túnel upstream (UPSTREAM_PROXY) y subtítulos con limpieza segura de sockets
 */

var http = require("http");
var https = require("https");
var crypto = require("crypto");
var urlmod = require("url");
var tsIndexer = require("./ts-indexer");
var dnsx = require("./dnsx");
var upstream = require("./upstream");

var MAX_TOKENS = 2000;
var MAX_SUBTITLES = 32;
var HOST_PREF_TTL = 15 * 60 * 1000;
var INITIAL_TIMEOUT_MS = 3000;
var HLS_SEGMENT_SECONDS = 10;

var tokens = {};
var order = [];
var subtitleTokens = {};
var subtitleOrder = [];
var server = null;
var port = 0;
var bindHost = "127.0.0.1";
var publicHost = "127.0.0.1";

var httpAgent = new http.Agent({ keepAlive: true, maxSockets: 48, keepAliveMsecs: 15000 });
var httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 48, keepAliveMsecs: 15000, rejectUnauthorized: false });

var activeToken = null;
var activeUpstreams = [];
var hostPrefs = {}; // hostname -> { forceHttp?: true, maskSni?: true, at: number }

var stats = {
  reqs: 0,
  errors: 0,
  timeouts: 0,
  badStatus: 0,
  lastError: "",
  lastStatus: 0,
  lastAt: 0,
  hls: [],
  seg: [],
};

function setHost(host) {
  if (host && typeof host === "string") {
    publicHost = host.trim() || "127.0.0.1";
  }
}

function applyHostPref(entry) {
  if (!entry || !entry.url || entry._prefApplied) return;
  entry._prefApplied = true;
  var hostname = urlmod.parse(entry.url).hostname;
  if (!hostname) return;
  var pref = hostPrefs[hostname];
  if (!pref) return;
  if (Date.now() - pref.at > HOST_PREF_TTL) {
    delete hostPrefs[hostname];
    return;
  }
  if (pref.forceHttp && /^https:\/\//i.test(entry.url)) {
    entry.url = entry.url.replace(/^https:\/\//i, "http://");
    entry._retriedProtocol = true;
    entry._triedMaskSni = true;
    entry._maskSni = false;
  } else if (pref.maskSni && /^https:\/\//i.test(entry.url) && !entry._triedMaskSni) {
    entry._maskSni = true;
    entry._triedMaskSni = true;
  }
}

function rememberHostPref(entry) {
  if (!entry || !entry.url) return;
  var hostname = urlmod.parse(entry.url).hostname;
  if (!hostname) return;
  if (entry._retriedProtocol && /^http:\/\//i.test(entry.url)) {
    hostPrefs[hostname] = { forceHttp: true, at: Date.now() };
  } else if (entry._maskSni) {
    hostPrefs[hostname] = { maskSni: true, at: Date.now() };
  }
  var keys = Object.keys(hostPrefs);
  if (keys.length > 200) delete hostPrefs[keys[0]];
}

function destroyConnection(conn) {
  if (!conn) return;
  if (conn.up) {
    try { conn.up.unpipe(); } catch (e) {}
    try { if (typeof conn.up.destroy === "function") conn.up.destroy(); } catch (e) {}
    try { if (conn.up.socket) conn.up.socket.destroy(); } catch (e) {}
    conn.up = null;
  }
  try { if (conn.upstream) conn.upstream.abort(); } catch (e) {}
  try { if (conn.upstream && conn.upstream.socket) conn.upstream.socket.destroy(); } catch (e) {}
  try { if (conn.res && !conn.res.finished) conn.res.destroy(); } catch (e) {}
  conn.upstream = null;
  conn.res = null;
  conn.req = null;
}

function killActiveStreams() {
  while (activeUpstreams.length > 0) {
    destroyConnection(activeUpstreams.shift());
  }
}

function remember(tok, entry) {
  tokens[tok] = entry;
  order.push(tok);
  while (order.length > MAX_TOKENS) {
    var old = order.shift();
    if (old) delete tokens[old];
  }
}

function isCacheFlyIp(ip) {
  return !!ip && (/^66\.225\./.test(ip) || /^205\.234\./.test(ip) || /^167\.99\./.test(ip));
}

function isCacheFlyHost(host, ip) {
  return !!isCacheFlyIp(ip) || /swzablvpm|kyalbhxgw|m3x8o50te|qnrgmzpcw|faolmbghu/i.test(String(host || ""));
}

function resolveHostIp(entry, cb) {
  if (!entry) return cb("");
  if (entry.resolvedIp && dnsx.isIpv4(entry.resolvedIp)) return cb(entry.resolvedIp);
  var host = urlmod.parse(entry.url || "").hostname;
  if (!host || dnsx.isIpv4(host)) {
    entry.resolvedIp = host || "";
    return cb(entry.resolvedIp);
  }
  var cached = dnsx.cached(host);
  if (cached && cached.ips && cached.ips.length) {
    entry.resolvedIp = dnsx.dial(host, cached.ips);
    return cb(entry.resolvedIp);
  }
  dnsx.resolve(host, function (err, res) {
    entry.resolvedIp = !err && res && res.ips && res.ips.length ? dnsx.dial(host, res.ips) : host;
    cb(entry.resolvedIp);
  });
}

function normalizeBackups(list) {
  var out = [];
  if (!Array.isArray(list)) return out;
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    if (!item) continue;
    if (typeof item === "string") out.push({ url: item, headers: null });
    else if (item.url) out.push({ url: item.url, headers: item.headers || null });
  }
  return out;
}

function add(url, headers, duration, resolvedIp, backupUrls, isLive, is247) {
  var tok = crypto.randomBytes(12).toString("hex");
  var entry = {
    url: url,
    backupUrls: normalizeBackups(backupUrls),
    backupIndex: 0,
    headers: headers || {},
    duration: Number(duration) || 0,
    contentLength: 0,
    lengthWaiters: null,
    resolvedIp: resolvedIp || "",
    isLive: !!isLive,
    is247: !!is247,
    manifestCount: 0,
    at: Date.now(),
  };
  remember(tok, entry);
  var parsed = urlmod.parse(url || "");
  if (parsed.hostname && !dnsx.isIpv4(parsed.hostname) && !entry.resolvedIp) {
    var cached = dnsx.cached(parsed.hostname);
    if (cached && cached.ips && cached.ips.length) {
      entry.resolvedIp = dnsx.dial(parsed.hostname, cached.ips);
    }
    dnsx.resolve(parsed.hostname, function (err, res) {
      if (!err && res && res.ips && res.ips.length) {
        entry.resolvedIp = dnsx.dial(parsed.hostname, res.ips);
      }
    });
  }
  return tok;
}

function addSubtitle(url) {
  var tok = crypto.randomBytes(12).toString("hex");
  subtitleTokens[tok] = { url: url, at: Date.now() };
  subtitleOrder.push(tok);
  while (subtitleOrder.length > MAX_SUBTITLES) {
    var old = subtitleOrder.shift();
    if (old) delete subtitleTokens[old];
  }
  return baseUrl() + "/sub/" + tok + ".srt";
}

function sendSubtitle(req, res, entry) {
  resolveHostIp(entry, function (ip) {
    var parsed = urlmod.parse(entry.url || "");
    var secure = parsed.protocol === "https:";
    var host = parsed.hostname;
    var targetIp = ip || host;
    var defPort = secure ? 443 : 80;
    var p = parsed.port || defPort;
    var opts = {
      hostname: targetIp,
      host: targetIp,
      servername: host,
      rejectUnauthorized: false,
      port: p,
      path: parsed.path,
      method: "GET",
      headers: {
        "User-Agent": "Ranger/4.9.4-17294ac0",
        Accept: "*/*",
        Host: parsed.host || host + (p !== defPort ? ":" + p : ""),
      },
      agent: upstream.agentFor(secure, targetIp, p) || (secure ? httpsAgent : httpAgent),
    };
    var failed = false;
    var uReq = (secure ? https : http).request(opts, function (uRes) {
      var chunks = [];
      uRes.on("data", function (c) { chunks.push(c); });
      uRes.on("end", function () {
        if (failed) return;
        var body = Buffer.concat(chunks);
        var ok = uRes.statusCode >= 200 && uRes.statusCode < 300;
        if (!res.headersSent && !res.finished) {
          res.writeHead(ok ? 200 : 502, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Length": body.length,
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "private, max-age=300",
          });
          res.end(body);
        }
      });
    });
    uReq.setTimeout(20000, function () {
      try { uReq.abort(); } catch (e) {}
    });
    uReq.on("error", function () {
      if (failed) return;
      failed = true;
      try {
        if (!res.headersSent && !res.finished) {
          res.writeHead(502, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
          res.end("subtitle upstream error");
        }
      } catch (e) {}
    });
    uReq.end();
  });
}

function mediaRequest(entry, method, extraHeaders, ip) {
  var parsed = urlmod.parse(entry.url || "");
  var host = parsed.hostname;
  var targetIp = ip || entry.resolvedIp;
  if (!targetIp && host) {
    var cached = dnsx.cached(host);
    if (cached && cached.ips && cached.ips.length) {
      targetIp = dnsx.dial(host, cached.ips);
      entry.resolvedIp = targetIp;
    }
  }
  if (!targetIp) targetIp = host;
  var secure = parsed.protocol === "https:";
  var maskSni = !!(entry._maskSni && isCacheFlyHost(host, targetIp));
  if (maskSni) secure = true;

  var hdrs = {};
  for (var k in entry.headers) {
    if (Object.prototype.hasOwnProperty.call(entry.headers, k)) hdrs[k] = entry.headers[k];
  }
  for (var ek in extraHeaders || {}) {
    if (Object.prototype.hasOwnProperty.call(extraHeaders, ek)) hdrs[ek] = extraHeaders[ek];
  }
  var defPort = secure ? 443 : 80;
  var p = maskSni && parsed.port === "80" ? 443 : (parsed.port || defPort);
  hdrs.Host = parsed.host || host + (p !== defPort ? ":" + p : "");
  var ag = upstream.agentFor(secure, targetIp, p) || (secure ? httpsAgent : httpAgent);
  return {
    secure: secure,
    options: {
      hostname: targetIp,
      host: targetIp,
      servername: maskSni ? "cachefly.net" : host,
      rejectUnauthorized: false,
      port: p,
      path: parsed.path,
      method: method,
      headers: hdrs,
      agent: ag,
    },
  };
}

function sourceLength(entry, cb) {
  if (entry.contentLength > 0) return cb(null, entry.contentLength);
  if (entry.lengthWaiters) {
    entry.lengthWaiters.push(cb);
    return;
  }
  entry.lengthWaiters = [cb];
  resolveHostIp(entry, function (ip) {
    var reqInfo = mediaRequest(entry, "GET", { Range: "bytes=0-0" }, ip);
    var uReq = (reqInfo.secure ? https : http).request(reqInfo.options, function (uRes) {
      var m = /\/(\d+)$/.exec(String(uRes.headers["content-range"] || ""));
      var len = m ? parseInt(m[1], 10) : parseInt(uRes.headers["content-length"], 10);
      uRes.resume();
      var waiters = entry.lengthWaiters || [];
      entry.lengthWaiters = null;
      if (len > 0) entry.contentLength = len;
      for (var i = 0; i < waiters.length; i++) {
        waiters[i](len > 0 ? null : new Error("el CDN no informó el tamaño"), len);
      }
    });
    uReq.setTimeout(15000, function () { try { uReq.abort(); } catch (e) {} });
    uReq.on("error", function (err) {
      var waiters = entry.lengthWaiters || [];
      entry.lengthWaiters = null;
      for (var i = 0; i < waiters.length; i++) waiters[i](err);
    });
    uReq.end();
  });
}

function readRange(entry, start, end, cb) {
  resolveHostIp(entry, function (ip) {
    var reqInfo = mediaRequest(entry, "GET", { Range: "bytes=" + start + "-" + end }, ip);
    var uReq = (reqInfo.secure ? https : http).request(reqInfo.options, function (uRes) {
      var chunks = [];
      uRes.on("data", function (c) { chunks.push(c); });
      uRes.on("end", function () {
        cb(uRes.statusCode >= 200 && uRes.statusCode < 300 ? null : new Error("rango rechazado"), Buffer.concat(chunks));
      });
    });
    uReq.setTimeout(25000, function () { try { uReq.abort(); } catch (e) {} });
    uReq.on("error", function (err) { cb(err); });
    uReq.end();
  });
}

function sendVirtualHls(req, res, tok, entry) {
  sourceLength(entry, function (err, len) {
    if (err) {
      res.writeHead(502, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      return res.end("no se pudo crear el manifiesto HLS");
    }
    if (!entry.indexer) {
      entry.indexer = tsIndexer.create(len, function (s, e, cb) { readRange(entry, s, e, cb); });
      entry.indexer.start();
    }
    var idx = entry.indexer;
    if (idx.segments.length || idx.complete) {
      var lines = [
        "#EXTM3U",
        "#EXT-X-VERSION:4",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXT-X-TARGETDURATION:" + HLS_SEGMENT_SECONDS,
        "#EXT-X-MEDIA-SEQUENCE:0",
      ];
      for (var i = 0; i < idx.segments.length; i++) {
        var seg = idx.segments[i];
        lines.push("#EXTINF:" + seg.duration.toFixed(3) + ",");
        lines.push("#EXT-X-BYTERANGE:" + (seg.end - seg.start + 1) + "@" + seg.start);
        lines.push("stream.ts");
      }
      if (idx.complete) lines.push("#EXT-X-ENDLIST");
      var body = lines.join("\n") + "\n";
      res.writeHead(200, {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Content-Length": Buffer.byteLength(body),
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } else {
      idx.when(function () { sendVirtualHls(req, res, tok, entry); });
    }
  });
}

function base64Url(str) {
  return Buffer.from(String(str), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  var s = String(str).replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Buffer.from(s, "base64").toString("utf8");
}

function hlsChildUrl(tok, parentUrl, childRef) {
  if (!childRef || childRef.indexOf("data:") === 0) return childRef;
  var ext = /\.ts(\?|$)/i.test(childRef) ? ".ts" : /\.m3u8(\?|$)/i.test(childRef) ? ".m3u8" : "";
  return baseUrl() + "/hls/" + tok + "/" + base64Url(urlmod.resolve(parentUrl, childRef)) + ext;
}

function noteHls(inLines, is247, outText) {
  var segs = 0, type = "LIVE", tgt = 0, ms = "", ended = 0, startTag = "";
  for (var i = 0; i < inLines.length; i++) {
    var line = inLines[i] || "";
    if (line && line.charAt(0) !== "#") segs++;
    else if (line.indexOf("#EXT-X-PLAYLIST-TYPE:") === 0) type = line.slice(22).trim();
    else if (line.indexOf("#EXT-X-ENDLIST") === 0) ended = 1;
    else if (line.indexOf("#EXT-X-MEDIA-SEQUENCE:") === 0) ms = line.slice(22).trim();
    else if (line.indexOf("#EXT-X-START:") === 0) startTag = line.slice(13).trim();
    else {
      var tm = /^#EXT-X-TARGETDURATION:\s*([\d.]+)/.exec(line);
      if (tm) tgt = parseFloat(tm[1]) || 0;
    }
  }
  var outSegs = segs, outMs = ms;
  if (outText) {
    var oLines = String(outText).split(/\r?\n/);
    outSegs = 0;
    for (var j = 0; j < oLines.length; j++) {
      if (oLines[j] && oLines[j].charAt(0) !== "#") outSegs++;
      if ((oLines[j] || "").indexOf("#EXT-X-MEDIA-SEQUENCE:") === 0) outMs = oLines[j].slice(22).trim();
    }
  }
  stats.hls.push({
    at: Date.now(),
    segs: segs,
    out: outSegs,
    type: String(type || "LIVE").slice(0, 8),
    end: ended,
    tgt: tgt,
    ms: String(ms || "").slice(0, 14),
    oms: String(outMs || "").slice(0, 14),
    st: String(startTag || "").slice(0, 22),
    l247: is247 ? 1 : 0,
  });
  while (stats.hls.length > 6) stats.hls.shift();
}

function rewriteHlsManifest(raw, tok, parentUrl, is247, isFirst, stateObj) {
  var lines = String(raw || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (!line) continue;
    if (line.charAt(0) !== "#") {
      lines[i] = hlsChildUrl(tok, parentUrl, line);
    } else if (line.indexOf("URI=") !== -1) {
      lines[i] = line.replace(/URI=("|')([^"']+)\1/g, function (_, q, uri) {
        return "URI=" + q + hlsChildUrl(tok, parentUrl, uri) + q;
      });
    }
  }

  var isVod = false, tgt = 0, extinfIdxs = [], isMaster = false;
  for (var c = 0; c < lines.length; c++) {
    var l = lines[c] || "";
    if (l.indexOf("#EXT-X-PLAYLIST-TYPE:VOD") === 0 || l.indexOf("#EXT-X-ENDLIST") === 0) isVod = true;
    if (l.indexOf("-STREAM-INF") !== -1 || l.indexOf("#EXT-X-MEDIA:") === 0) isMaster = true;
    var m = /^#EXT-X-TARGETDURATION:\s*([\d.]+)/.exec(l);
    if (m) tgt = parseFloat(m[1]) || 0;
    if (l.indexOf("#EXTINF") === 0) extinfIdxs.push(c);
  }

  if (is247 && !isVod) {
    if (extinfIdxs.length >= 5) {
      var drop = Math.ceil(10 / (tgt || 5));
      if (drop < 1) drop = 1;
      if (drop > 3) drop = 3;
      if (drop > extinfIdxs.length - 3) drop = extinfIdxs.length - 3;
      if (drop > 0) {
        var cutAt = extinfIdxs[drop];
        var head = lines.slice(0, extinfIdxs[0]);
        var lastKey = "", lastMap = "", discCount = 0;
        for (c = extinfIdxs[0]; c < cutAt; c++) {
          l = lines[c] || "";
          if (l.indexOf("#EXT-X-KEY:") === 0) lastKey = l;
          if (l.indexOf("#EXT-X-MAP:") === 0) lastMap = l;
          if (l.indexOf("#EXT-X-DISCONTINUITY") === 0) discCount++;
        }
        for (c = 0; c < head.length; c++) {
          l = head[c] || "";
          if (l.indexOf("#EXT-X-MEDIA-SEQUENCE:") === 0) {
            head[c] = "#EXT-X-MEDIA-SEQUENCE:" + ((parseInt(l.slice(22), 10) || 0) + drop);
          }
          if (l.indexOf("#EXT-X-DISCONTINUITY-SEQUENCE:") === 0) {
            head[c] = "#EXT-X-DISCONTINUITY-SEQUENCE:" + ((parseInt(l.slice(30), 10) || 0) + discCount);
          }
        }
        if (lastKey) head.push(lastKey);
        if (lastMap) head.push(lastMap);
        lines = head.concat(lines.slice(cutAt));
      }
    }
    var existingStart = -1, insertAfter = 0;
    for (c = 0; c < lines.length; c++) {
      l = lines[c] || "";
      if (l.indexOf("#EXT-X-START:") === 0) existingStart = c;
      if (
        l.indexOf("#EXT-X-VERSION:") === 0 ||
        l.indexOf("#EXT-X-TARGETDURATION:") === 0 ||
        l.indexOf("#EXT-X-MEDIA-SEQUENCE:") === 0 ||
        l.indexOf("#EXT-X-PLAYLIST-TYPE:") === 0
      ) {
        insertAfter = c;
      }
    }
    if (existingStart >= 0) {
      lines.splice(existingStart, 1);
      if (existingStart < insertAfter) insertAfter--;
    }
    lines.splice(insertAfter + 1, 0, "#EXT-X-START:TIME-OFFSET=-15");
  }

  if (!isVod && !isMaster && stateObj && stateObj.isLive) {
    var segUrls = [], msIdx = -1, seen = {};
    for (c = 0; c < lines.length; c++) {
      l = lines[c] || "";
      if (l && l.charAt(0) !== "#") {
        if (!Object.prototype.hasOwnProperty.call(seen, l)) seen[l] = 0;
        seen[l]++;
        segUrls.push(seen[l] > 1 ? l + "#" + seen[l] : l);
      }
      if (l.indexOf("#EXT-X-MEDIA-SEQUENCE:") === 0) msIdx = c;
    }
    if (segUrls.length) {
      if (!stateObj.hlsSeqMap) {
        stateObj.hlsSeqMap = {};
        stateObj.hlsSeqNext = (msIdx >= 0 && parseInt(lines[msIdx].slice(22), 10)) || 0;
      }
      for (var x = 0; x < segUrls.length; x++) {
        var su = segUrls[x];
        if (!Object.prototype.hasOwnProperty.call(stateObj.hlsSeqMap, su)) {
          stateObj.hlsSeqMap[su] = stateObj.hlsSeqNext++;
        }
      }
      var firstSeq = stateObj.hlsSeqMap[segUrls[0]];
      if (msIdx >= 0) lines[msIdx] = "#EXT-X-MEDIA-SEQUENCE:" + firstSeq;
      else lines.splice(1, 0, "#EXT-X-MEDIA-SEQUENCE:" + firstSeq);
      for (var k in stateObj.hlsSeqMap) {
        if (Object.prototype.hasOwnProperty.call(stateObj.hlsSeqMap, k) && stateObj.hlsSeqMap[k] < firstSeq - 60) {
          delete stateObj.hlsSeqMap[k];
        }
      }
    }
  }
  return lines.join("\n");
}

function forward(req, res, entry, tok) {
  activeToken = tok;
  applyHostPref(entry);

  var extraHeaders = {};
  if (req.headers.range) extraHeaders.Range = req.headers.range;
  if (req.headers["if-range"]) extraHeaders["If-Range"] = req.headers["if-range"];

  resolveHostIp(entry, function (ip) {
    if (res.finished) return;
    var reqInfo = mediaRequest(entry, req.method === "HEAD" ? "HEAD" : "GET", extraHeaders, ip);
    if (res.socket) {
      try { res.socket.setNoDelay(true); } catch (e) {}
    }

    var conn = { upstream: null, res: res, req: req, up: null };
    activeUpstreams.push(conn);

    function cleanup() {
      var idx = activeUpstreams.indexOf(conn);
      if (idx !== -1) activeUpstreams.splice(idx, 1);
      if (conn.up) {
        try { conn.up.unpipe(); } catch (e) {}
        try { if (typeof conn.up.destroy === "function") conn.up.destroy(); } catch (e) {}
        try { if (conn.up.socket) conn.up.socket.destroy(); } catch (e) {}
        conn.up = null;
      }
      try { if (conn.upstream) conn.upstream.abort(); } catch (e) {}
      try { if (conn.upstream && conn.upstream.socket) conn.upstream.socket.destroy(); } catch (e) {}
      conn.upstream = null;
      conn.res = null;
      conn.req = null;
    }

    req.on("close", cleanup);
    req.on("aborted", cleanup);
    res.on("close", cleanup);
    res.on("finish", cleanup);
    res.on("error", cleanup);

    var errDone = false;
    var onUpstreamError = null;
    var uReq = (reqInfo.secure ? https : http).request(reqInfo.options, function (uRes) {
      conn.up = uRes;
      if (uRes.socket) {
        try { uRes.socket.setNoDelay(true); } catch (e) {}
      }
      stats.reqs++;
      stats.lastStatus = uRes.statusCode || 0;
      stats.lastAt = Date.now();
      if (uRes.statusCode >= 400) stats.badStatus++;
      uReq.setTimeout(0);
      if (uReq.socket) {
        try { uReq.socket.setTimeout(0); } catch (e) {}
      }
      if (uRes.statusCode >= 200 && uRes.statusCode < 400) {
        rememberHostPref(entry);
      }

      if (
        !entry._triedMaskSni &&
        !entry._maskSni &&
        /^https:\/\//i.test(entry.url || "") &&
        isCacheFlyHost(urlmod.parse(entry.url || "").hostname, ip) &&
        (uRes.statusCode === 403 || uRes.statusCode === 451)
      ) {
        errDone = true;
        uRes.resume();
        console.log("[proxy] CDN CacheFly respondió " + uRes.statusCode + ", reintentando con SNI camuflado...");
        entry._triedMaskSni = true;
        entry._maskSni = true;
        entry.resolvedIp = "";
        cleanup();
        return forward(req, res, entry, tok);
      }

      var ct = (uRes.headers["content-type"] || "").toLowerCase();
      var outCt = "video/mp2t";
      if (ct.indexOf("mp4") !== -1) outCt = "video/mp4";
      else if (ct.indexOf("mpegurl") !== -1 || (entry.url && entry.url.indexOf(".m3u8") !== -1)) {
        outCt = "application/vnd.apple.mpegurl";
      }
      var isM3u8 = outCt === "application/vnd.apple.mpegurl";
      var outHeaders = {
        "Content-Type": outCt,
        "Accept-Ranges": uRes.headers["accept-ranges"] || "bytes",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": isM3u8 ? "no-cache, no-store" : "private, max-age=120",
        Connection: "close",
      };
      if (uRes.headers["content-length"]) outHeaders["Content-Length"] = uRes.headers["content-length"];
      if (uRes.headers["content-range"]) outHeaders["Content-Range"] = uRes.headers["content-range"];

      if (req.method === "HEAD") {
        if (!res.headersSent && !res.finished) {
          res.writeHead(uRes.statusCode || 200, outHeaders);
          res.end();
        }
        return uRes.resume();
      }

      if (isM3u8) {
        var chunks = [];
        uRes.on("data", function (c) { chunks.push(c); });
        uRes.on("error", function () { cleanup(); });
        uRes.on("end", function () {
          var isFirst = !entry.manifestCount;
          entry.manifestCount = (entry.manifestCount || 0) + 1;
          var rawText = Buffer.concat(chunks).toString("utf8");
          var rewritten = rewriteHlsManifest(rawText, tok, entry.url, entry.isLive && entry.is247, isFirst, entry.hlsState || entry);
          noteHls(String(rawText || "").replace(/^\uFEFF/, "").split(/\r?\n/), entry.isLive && entry.is247, rewritten);
          delete outHeaders["Content-Length"];
          delete outHeaders["Content-Range"];
          outHeaders["Content-Length"] = Buffer.byteLength(rewritten);
          try {
            if (!res.headersSent && !res.finished) {
              res.writeHead(uRes.statusCode || 200, outHeaders);
              res.end(rewritten);
            }
          } catch (e) {
            cleanup();
          }
        });
        return;
      }

      if (res.headersSent || res.finished) {
        try { uRes.resume(); } catch (e) {}
        return;
      }
      res.writeHead(uRes.statusCode || 200, outHeaders);
      uRes.on("error", function () { cleanup(); });
      uRes.pipe(res);
    });

    conn.upstream = uReq;
    if (uReq.socket) {
      try { uReq.socket.setNoDelay(true); } catch (e) {}
    }

    uReq.setTimeout(INITIAL_TIMEOUT_MS, function () {
      if (errDone) return;
      stats.timeouts++;
      stats.lastError = "tiempo agotado";
      if (onUpstreamError) return onUpstreamError(new Error("tiempo agotado"));
      try { uReq.abort(); } catch (e) {}
      cleanup();
    });

    onUpstreamError = function (err) {
      if (errDone) return;
      errDone = true;
      stats.errors++;
      stats.lastError = String((err && (err.code || err.message)) || "error");
      stats.lastAt = Date.now();

      if (entry && entry.url) {
        var host = urlmod.parse(entry.url).hostname;
        var cached = dnsx.cached(host);
        if (cached && cached.ips && cached.ips.length > 1) {
          entry.resolvedIp = dnsx.dial(host, cached.ips);
        }
      }

      if (!res.headersSent && entry && !entry._retriedProtocol && /^https?:\/\//i.test(entry.url || "")) {
        entry._retriedProtocol = true;
        entry._dnsRetry = false;
        if (/^https:\/\//i.test(entry.url)) {
          console.log("[proxy] upstream HTTPS falló (" + (err && (err.code || err.message)) + "), reintentando con HTTP compatible...");
          entry.url = entry.url.replace(/^https:\/\//i, "http://");
          entry._maskSni = false;
          entry.resolvedIp = "";
          cleanup();
          return forward(req, res, entry, tok);
        }
        console.log("[proxy] upstream HTTP falló (" + (err && (err.code || err.message)) + "), reintentando con HTTPS por posible bloqueo DPI...");
        entry.url = entry.url.replace(/^http:\/\//i, "https://");
        entry.resolvedIp = "";
        cleanup();
        return forward(req, res, entry, tok);
      }

      if (
        !res.headersSent &&
        entry &&
        !entry._triedMaskSni &&
        !entry._maskSni &&
        isCacheFlyHost(urlmod.parse(entry.url || "").hostname, entry.resolvedIp)
      ) {
        console.log("[proxy] upstream CacheFly falló (" + (err && (err.code || err.message)) + "), reintentando con SNI camuflado cachefly.net...");
        entry._triedMaskSni = true;
        entry._maskSni = true;
        entry.url = entry.url.replace(/^http:\/\//i, "https://");
        entry.resolvedIp = "";
        cleanup();
        return forward(req, res, entry, tok);
      }

      if (!res.headersSent && entry && !entry._dnsRetry && entry.url && /^https?:\/\//i.test(entry.url)) {
        var h2 = urlmod.parse(entry.url).hostname;
        if (h2 && !dnsx.isIpv4(h2)) {
          entry._dnsRetry = true;
          dnsx.clearCache(h2);
          entry.resolvedIp = "";
          console.log("[proxy] upstream falló en " + h2 + " (" + (err && (err.code || err.message)) + "), renovando DNS por DoH...");
          cleanup();
          return forward(req, res, entry, tok);
        }
      }

      if (!res.headersSent && entry && entry.backupUrls && entry.backupIndex < entry.backupUrls.length) {
        var nextBackup = entry.backupUrls[entry.backupIndex++];
        var nextUrl = nextBackup && typeof nextBackup === "string" ? nextBackup : (nextBackup && nextBackup.url);
        if (nextUrl) {
          console.log("[proxy] upstream falló (" + (err && (err.code || err.message)) + "), reintentando con CDN alternativa: " + nextUrl);
          entry.url = nextUrl;
          if (nextBackup && nextBackup.headers) entry.headers = nextBackup.headers;
          entry.resolvedIp = "";
          entry._retriedProtocol = false;
          entry._triedMaskSni = false;
          entry._maskSni = false;
          entry._prefApplied = false;
          entry._dnsRetry = false;
          cleanup();
          return forward(req, res, entry, tok);
        }
      }

      if (res.headersSent) {
        try { res.destroy(); } catch (e) {}
      } else {
        try {
          res.writeHead(502, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
          res.end("upstream error");
        } catch (e) {}
      }
      cleanup();
    };

    uReq.on("error", onUpstreamError);
    uReq.end();
  });
}

function noteSegBegin(segUrl, res) {
  var bw0 = 0;
  try { bw0 = (res && res.socket && res.socket.bytesWritten) || 0; } catch (e) {}
  var rec = { at: Date.now(), p: String(segUrl || "").slice(-26), code: 0, len: 0, ms: 0, err: "" };
  stats.seg.push(rec);
  while (stats.seg.length > 12) stats.seg.shift();
  return { rec: rec, t0: rec.at, bw0: bw0, res: res };
}

function noteSegEnd(ctx, res, errTxt) {
  if (!ctx || !ctx.rec) return;
  ctx.rec.ms = Date.now() - ctx.t0;
  ctx.rec.code = (res && res.statusCode) || ctx.rec.code || 0;
  try {
    var cl = res && res.getHeader ? res.getHeader("content-length") : 0;
    ctx.rec.len = parseInt(cl, 10) || 0;
  } catch (e) {}
  if (!ctx.rec.len) {
    try {
      var bw = (res && res.socket && res.socket.bytesWritten) || 0;
      ctx.rec.len = bw > ctx.bw0 ? bw - ctx.bw0 : 0;
    } catch (e) {}
  }
  ctx.rec.err = errTxt ? String(errTxt).slice(0, 24) : "";
}

function handler(req, res) {
  try { req.setTimeout(0); } catch (e) {}
  try { res.setTimeout(0); } catch (e) {}

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Range",
    });
    return res.end();
  }

  if (req.url === "/media/abort") {
    killActiveStreams();
    activeToken = null;
    res.writeHead(200, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
    return res.end("aborted");
  }

  var subM = /^\/sub\/([a-f0-9]{24})\.srt$/.exec(req.url || "");
  if (subM) {
    var subEntry = subtitleTokens[subM[1]];
    if (!subEntry) {
      res.writeHead(410, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      return res.end("expired");
    }
    return sendSubtitle(req, res, subEntry);
  }

  var hlsM = /^\/hls\/([a-f0-9]{24})\/([A-Za-z0-9_-]+?)(?:\.(?:ts|m3u8))?$/.exec((req.url || "").split("?")[0]);
  if (hlsM) {
    var parent = tokens[hlsM[1]];
    if (!parent) {
      res.writeHead(410, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      return res.end("expired");
    }
    var childUrl = fromBase64Url(hlsM[2]);
    if (!/^https?:\/\//i.test(childUrl)) {
      res.writeHead(400, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      return res.end("invalid hls child");
    }
    var childHost = urlmod.parse(childUrl).hostname;
    var childIp = "";
    if (!parent.childIps) parent.childIps = {};
    if (parent.childIps[childHost]) {
      childIp = parent.childIps[childHost];
    } else {
      var cached = dnsx.cached(childHost);
      if (cached && cached.ips && cached.ips.length) {
        childIp = cached.ips[0];
        parent.childIps[childHost] = childIp;
      }
    }
    var segCtx = noteSegBegin(childUrl, res);
    res.on("finish", function () { noteSegEnd(segCtx, res, ""); });
    res.on("close", function () { if (!res.writableFinished) noteSegEnd(segCtx, res, "cortado"); });
    return forward(req, res, {
      url: childUrl,
      headers: parent.headers,
      duration: 0,
      resolvedIp: childIp,
      backupUrls: parent.backupUrls,
      backupIndex: parent.backupIndex,
      isLive: parent.isLive,
      is247: parent.is247,
      hlsState: parent,
    }, hlsM[1]);
  }

  var medM = /^\/media\/([a-f0-9]{24})(?:\/([^\?#]*))?(?:[?#].*)?$/.exec(req.url || "");
  if (!medM) {
    res.writeHead(404, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
    return res.end("not found");
  }
  var tok = medM[1];
  var suffix = medM[2] || "";
  var entry = tokens[tok];
  if (!entry) {
    res.writeHead(410, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
    return res.end("expired");
  }
  if (entry.url.indexOf(".m3u8") !== -1 || suffix.indexOf(".m3u8") === -1) {
    return forward(req, res, entry, tok);
  }
  return sendVirtualHls(req, res, tok, entry);
}

function start(cb) {
  if (server && port) return cb(null, port);
  server = http.createServer(handler);
  server.timeout = 0;
  if (typeof server.setTimeout === "function") server.setTimeout(0);
  server.on("error", function (err) { cb(err); });
  server.listen(0, bindHost, function () {
    port = server.address().port;
    cb(null, port);
  });
}

function baseUrl() {
  return port ? "http://" + publicHost + ":" + port : "";
}

module.exports = {
  start: start,
  setHost: setHost,
  add: add,
  addSubtitle: addSubtitle,
  baseUrl: baseUrl,
  port: function () { return port; },
  killActiveStreams: killActiveStreams,
  applyHostPref: applyHostPref,
  rememberHostPref: rememberHostPref,
  stats: function () {
    return {
      reqs: stats.reqs,
      errors: stats.errors,
      timeouts: stats.timeouts,
      badStatus: stats.badStatus,
      lastError: stats.lastError,
      lastStatus: stats.lastStatus,
      lastAt: stats.lastAt,
      hls: stats.hls.slice(),
      seg: stats.seg.slice(),
    };
  },
};
