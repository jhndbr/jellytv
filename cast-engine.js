"use strict";

/**
 * Motor unificado de envío a TV para JellyTV (100% descubrimiento automático):
 *  - Google Cast v2 (TLS :8009, Default Media Receiver CC1AD845) -> Google TV / Chromecast
 *  - DLNA / UPnP (AVTransport:1 + RenderingControl:1) -> Samsung Smart TV
 *  - Roku ECP (HTTP :8060, Media Assistant 782875 / PlayOnRoku 15985) -> Roku TV / Stick
 * Sin dependencias externas ni configuración manual.
 */

var net = require("net");
var tls = require("tls");
var http = require("http");
var dgram = require("dgram");
var os = require("os");
var urlmod = require("url");

var CAST_APP_ID = "CC1AD845";
var DEFAULT_PORTS = {
  chromecast: 8009,
  dlna: 9197,
  roku: 8060,
};
var VALID_TYPES = Object.keys(DEFAULT_PORTS);

var lastDiscovery = { at: 0, devices: [] };
var discoveryInFlight = null;

function normalizeType(t) {
  var s = String(t || "").toLowerCase().trim();
  if (s === "chromecast" || s === "google" || s === "googletv") return "chromecast";
  if (s === "dlna" || s === "samsung") return "dlna";
  if (s === "roku") return "roku";
  return "";
}

function classifyDeviceProfile(type, model, name) {
  var t = normalizeType(type);
  var text = (String(model || "") + " " + String(name || "")).toLowerCase();
  if (t === "chromecast") {
    if (/chromecast\s*(1|2|3|gen|hd\b)?$/i.test(text.trim()) && !/ultra|google\s*tv|android|sabrina|boreal|shield|bravia|tcl|hisense|xiaomi|mi\s*box|onn/i.test(text)) {
      return { profileId: "chromecast_legacy", profileLabel: "Chromecast HD (H.264)" };
    }
    return { profileId: "googletv", profileLabel: "Google TV / Android TV (H.264 · AAC 5.1)" };
  }
  if (t === "dlna") {
    if (/samsung|tizen|qled|crystal|oled|the\s*frame|au\d|bu\d|cu\d|du\d|tu\d|ru\d|nu\d/i.test(text)) {
      return { profileId: "samsung_dlna", profileLabel: "Samsung DLNA (MPEG-TS · 5.1)" };
    }
    return { profileId: "dlna_generic", profileLabel: "Smart TV DLNA (H.264)" };
  }
  if (t === "roku") {
    if (/4k|ultra|premiere|streambar|stick\+|plus|pro|os\s*(1[1-9]|[2-9]\d)/i.test(text)) {
      return { profileId: "roku_4k", profileLabel: "Roku 4K (HEVC · 5.1)" };
    }
    return { profileId: "roku_legacy", profileLabel: "Roku HD (H.264)" };
  }
  return { profileId: "web", profileLabel: "Genérico" };
}

function isValidHost(host) {
  var h = String(host || "").trim();
  if (!h || h.length > 253) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    return h.split(".").every(function (oct) {
      var n = Number(oct);
      return n >= 0 && n <= 255;
    });
  }
  return /^[a-zA-Z0-9.-]+$/.test(h);
}

function getLocalSubnets(primaryLanIp) {
  var seen = {};
  var prefixes = [];
  function addIp(ip) {
    var m = /^(\d+\.\d+\.\d+)\.\d+$/.exec(String(ip || ""));
    if (m && !seen[m[1]]) {
      seen[m[1]] = true;
      prefixes.push(m[1] + ".");
    }
  }
  addIp(primaryLanIp);
  var ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach(function (name) {
    if (/^(lo|docker|br-|veth|virbr|tun|tap|wg)/i.test(name)) return;
    (ifaces[name] || []).forEach(function (addr) {
      if (addr && addr.family === "IPv4" && !addr.internal) addIp(addr.address);
    });
  });
  return prefixes.length ? prefixes : ["192.168.0."];
}

// ============================================================================
// 1. DESCUBRIMIENTO AUTOMÁTICO MULTI-PROTOCOLO (SSDP + mDNS + TCP /24)
// ============================================================================
function fetchChromecastName(ip, cb) {
  var done = false;
  function fin(name, model) {
    if (!done) {
      done = true;
      cb(name || ("Google TV (" + ip + ")"), model || "Google Cast");
    }
  }
  var req = http.get({ host: ip, port: 8008, path: "/ssdp/device-desc.xml", timeout: 900 }, function (res) {
    var body = "";
    res.on("data", function (c) { body += c; });
    res.on("end", function () {
      var fn = /<friendlyName>([^<]+)<\/friendlyName>/i.exec(body);
      var mn = /<modelName>([^<]+)<\/modelName>/i.exec(body);
      if (fn && fn[1]) return fin(fn[1].trim(), mn && mn[1] ? mn[1].trim() : "Google Cast");
      var req2 = http.get({ host: ip, port: 8008, path: "/setup/eureka_info", timeout: 900 }, function (r2) {
        var b2 = "";
        r2.on("data", function (c) { b2 += c; });
        r2.on("end", function () {
          try {
            var j = JSON.parse(b2);
            return fin(j.name || ("Google TV (" + ip + ")"), "Google Cast");
          } catch (e) {
            fin(null, null);
          }
        });
      });
      req2.on("error", function () { fin(null, null); });
      req2.on("timeout", function () { try { req2.destroy(); } catch (e) {} fin(null, null); });
    });
  });
  req.on("error", function () { fin(null, null); });
  req.on("timeout", function () { try { req.destroy(); } catch (e) {} fin(null, null); });
}

function fetchDlnaInfo(ip, port, dmrPath, cb) {
  var done = false;
  var paths = dmrPath ? [dmrPath] : ["/dmr", "/smp_2_", "/MediaRenderer/desc.xml"];
  function fin(info) {
    if (!done) {
      done = true;
      cb(info);
    }
  }
  function tryIdx(idx) {
    if (done || idx >= paths.length) return fin(null);
    var pTry = paths[idx];
    var req = http.get({ host: ip, port: port || 9197, path: pTry, timeout: 950 }, function (res) {
      var body = "";
      res.on("data", function (c) { body += c; });
      res.on("end", function () {
        if (body.indexOf("AVTransport") === -1) return tryIdx(idx + 1);
        var fn = /<friendlyName>([^<]+)<\/friendlyName>/i.exec(body);
        var mn = /<modelName>([^<]+)<\/modelName>/i.exec(body);
        var mf = /<manufacturer>([^<]+)<\/manufacturer>/i.exec(body);
        var manuf = mf && mf[1] ? mf[1].trim() : "";
        var defName = /samsung/i.test(manuf) ? "Samsung TV (" + ip + ")" : "Smart TV DLNA (" + ip + ")";
        fin({
          name: fn && fn[1] ? fn[1].replace(/\s+/g, " ").trim() : defName,
          model: (mn && mn[1] ? mn[1].trim() : manuf || "DLNA TV"),
          dmrPath: pTry,
        });
      });
    });
    req.on("error", function () { tryIdx(idx + 1); });
    req.on("timeout", function () { try { req.destroy(); } catch (e) {} tryIdx(idx + 1); });
  }
  tryIdx(0);
}

function fetchRokuInfo(ip, port, cb) {
  var done = false;
  function fin(info) {
    if (!done) {
      done = true;
      cb(info);
    }
  }
  var p = port || 8060;
  var req = http.get({ host: ip, port: p, path: "/query/device-info", timeout: 1000 }, function (res) {
    var body = "";
    res.on("data", function (c) { body += c; });
    res.on("end", function () {
      if (body.indexOf("<device-info") === -1) return fin(null);
      var udn = /<user-device-name>([^<]+)<\/user-device-name>/i.exec(body);
      var fdn = /<friendly-device-name>([^<]+)<\/friendly-device-name>/i.exec(body);
      var fmn = /<friendly-model-name>([^<]+)<\/friendly-model-name>/i.exec(body);
      var mn = /<model-name>([^<]+)<\/model-name>/i.exec(body);
      var sv = /<software-version>([^<]+)<\/software-version>/i.exec(body);
      var name = (udn && udn[1] && udn[1].trim()) ||
        (fdn && fdn[1] && fdn[1].trim()) ||
        (fmn && fmn[1] && fmn[1].trim()) ||
        ("Roku (" + ip + ")");
      var osVer = sv && sv[1] ? sv[1].trim() : "";
      var model = ((fmn && fmn[1] && fmn[1].trim()) || (mn && mn[1] && mn[1].trim()) || "Roku") + (osVer ? " · OS " + osVer : "");

      // Verificar si Media Assistant ya está instalado para guiar al usuario si hace falta
      var appReq = http.get({ host: ip, port: p, path: "/query/apps", timeout: 1000 }, function (aRes) {
        var aBody = "";
        aRes.on("data", function (c) { aBody += c; });
        aRes.on("end", function () {
          var hasMA = /id="(?:782875|63218)"/i.test(aBody);
          var osMajor = parseInt(osVer.split(".")[0], 10) || 0;
          fin({
            name: name,
            model: model,
            hasMediaAssistant: hasMA,
            needsMediaAssistant: !hasMA && osMajor >= 11,
          });
        });
      });
      appReq.on("error", function () { fin({ name: name, model: model, hasMediaAssistant: false, needsMediaAssistant: false }); });
      appReq.on("timeout", function () { try { appReq.destroy(); } catch (e) {} fin({ name: name, model: model, hasMediaAssistant: false, needsMediaAssistant: false }); });
    });
  });
  req.on("error", function () { fin(null); });
  req.on("timeout", function () { try { req.destroy(); } catch (e) {} fin(null); });
}

function probePort(host, port, timeoutMs, cb) {
  var finished = false;
  var sock = net.connect({ host: host, port: port });
  function done(ok) {
    if (finished) return;
    finished = true;
    try { sock.destroy(); } catch (e) {}
    cb(ok);
  }
  sock.setTimeout(timeoutMs);
  sock.on("connect", function () { done(true); });
  sock.on("timeout", function () { done(false); });
  sock.on("error", function () { done(false); });
}

function runSsdpDiscovery(timeoutMs, cb) {
  var found = [];
  var finished = false;
  var sock = null;
  function done() {
    if (finished) return;
    finished = true;
    if (sock) { try { sock.close(); } catch (e) {} sock = null; }
    cb(found);
  }
  try {
    sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    sock.on("error", function () { done(); });
    sock.on("message", function (msg, rinfo) {
      var text = msg.toString("utf8");
      var locM = /^LOCATION:\s*(.+)$/im.exec(text);
      var stM = /^ST:\s*(.+)$/im.exec(text);
      var usnM = /^USN:\s*(.+)$/im.exec(text);
      var srvM = /^SERVER:\s*(.+)$/im.exec(text);
      if (!locM || !locM[1]) return;
      var parsed;
      try { parsed = urlmod.parse(locM[1].trim()); } catch (e) { return; }
      var host = (parsed && parsed.hostname) || (rinfo && rinfo.address) || "";
      if (!host) return;
      var combined = ((stM && stM[1]) || "") + " " + ((usnM && usnM[1]) || "") + " " + ((srvM && srvM[1]) || "");
      if (/roku/i.test(combined)) {
        found.push({ host: host, port: parseInt(parsed.port, 10) || 8060, type: "roku" });
      } else if (/MediaRenderer|AVTransport/i.test(combined)) {
        found.push({ host: host, port: parseInt(parsed.port, 10) || 9197, type: "dlna", dmrPath: parsed.path || "/dmr" });
      } else if (/dial-multiscreen/i.test(combined) && parseInt(parsed.port, 10) === 8008) {
        found.push({ host: host, port: 8009, type: "chromecast" });
      }
    });
    sock.bind(0, function () {
      var targets = [
        "roku:ecp",
        "urn:schemas-upnp-org:device:MediaRenderer:1",
        "urn:dial-multiscreen-org:service:dial:1",
      ];
      targets.forEach(function (st) {
        var packet = Buffer.from(
          "M-SEARCH * HTTP/1.1\r\n" +
          "HOST: 239.255.255.250:1900\r\n" +
          'MAN: "ssdp:discover"\r\n' +
          "MX: 1\r\n" +
          "ST: " + st + "\r\n\r\n",
          "utf8"
        );
        try { sock.send(packet, 0, packet.length, 1900, "239.255.255.250"); } catch (e) {}
      });
      setTimeout(done, timeoutMs || 1100);
    });
  } catch (e) {
    done();
  }
}

function runMdnsChromecastDiscovery(timeoutMs, cb) {
  var found = [];
  var finished = false;
  var sock = null;
  function done() {
    if (finished) return;
    finished = true;
    if (sock) { try { sock.close(); } catch (e) {} sock = null; }
    cb(found);
  }
  try {
    sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    sock.on("error", function () { done(); });
    sock.on("message", function (msg, rinfo) {
      if (!rinfo || !rinfo.address) return;
      var ascii = msg.toString("latin1");
      if (ascii.indexOf("googlecast") !== -1) {
        found.push({ host: rinfo.address, port: 8009, type: "chromecast" });
      }
    });
    sock.bind(0, function () {
      var parts = "_googlecast._tcp.local".split(".").map(function (p) {
        return Buffer.concat([Buffer.from([p.length]), Buffer.from(p)]);
      });
      var query = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0])].concat(parts, [Buffer.from([0, 0, 12, 0x80, 0x01])]));
      try { sock.send(query, 0, query.length, 5353, "224.0.0.251"); } catch (e) {}
      setTimeout(done, timeoutMs || 950);
    });
  } catch (e) {
    done();
  }
}

function discoverDevices(lanIp, optsOrCb, maybeCb) {
  var opts = typeof optsOrCb === "function" ? {} : (optsOrCb || {});
  var cb = typeof optsOrCb === "function" ? optsOrCb : (maybeCb || function () {});
  if (discoveryInFlight) {
    discoveryInFlight.push(cb);
    return;
  }
  discoveryInFlight = [cb];

  var subnets = getLocalSubnets(lanIp);
  var skipTcpScan = !!opts.skipTcpScan;
  var pending = 2 + (skipTcpScan ? 0 : 1); // SSDP + mDNS (+ optional batched TCP /24)
  var rawMap = {};

  function addRaw(item) {
    var key = item.type + ":" + item.host + ":" + item.port;
    if (!rawMap[key] || (item.dmrPath && !rawMap[key].dmrPath)) {
      rawMap[key] = item;
    }
  }

  function finishAll(list) {
    lastDiscovery = { at: Date.now(), devices: list };
    var waiters = discoveryInFlight || [];
    discoveryInFlight = null;
    waiters.forEach(function (fn) { fn(null, list); });
  }

  function checkDone() {
    if (pending > 0) return;
    var rawFound = Object.keys(rawMap).map(function (k) { return rawMap[k]; });
    var enrichPending = rawFound.length;
    if (enrichPending === 0) return finishAll([]);

    var byHostType = {};
    rawFound.forEach(function (item) {
      var dedupeKey = item.type + ":" + item.host;
      var id = item.type + ":" + item.host + ":" + item.port;
      if (item.type === "chromecast") {
        fetchChromecastName(item.host, function (friendlyName, model) {
          var prof = classifyDeviceProfile("chromecast", model, friendlyName);
          byHostType[dedupeKey] = {
            id: id,
            name: friendlyName,
            model: model,
            host: item.host,
            port: item.port,
            type: "chromecast",
            profileId: prof.profileId,
            profileLabel: prof.profileLabel,
            online: true,
          };
          if (--enrichPending === 0) finalizeList();
        });
      } else if (item.type === "dlna") {
        fetchDlnaInfo(item.host, item.port, item.dmrPath, function (info) {
          if (info && !byHostType[dedupeKey]) {
            var prof = classifyDeviceProfile("dlna", info.model, info.name);
            byHostType[dedupeKey] = {
              id: id,
              name: info.name,
              model: info.model,
              host: item.host,
              port: item.port,
              dmrPath: info.dmrPath,
              type: "dlna",
              profileId: prof.profileId,
              profileLabel: prof.profileLabel,
              online: true,
            };
          }
          if (--enrichPending === 0) finalizeList();
        });
      } else if (item.type === "roku") {
        fetchRokuInfo(item.host, item.port, function (info) {
          if (info) {
            var prof = classifyDeviceProfile("roku", info.model, info.name);
            byHostType[dedupeKey] = {
              id: id,
              name: info.name,
              model: info.model,
              host: item.host,
              port: item.port,
              type: "roku",
              profileId: prof.profileId,
              profileLabel: prof.profileLabel,
              hasMediaAssistant: !!info.hasMediaAssistant,
              needsMediaAssistant: !!info.needsMediaAssistant,
              online: true,
            };
          }
          if (--enrichPending === 0) finalizeList();
        });
      } else {
        if (--enrichPending === 0) finalizeList();
      }
    });

    function finalizeList() {
      // Si un mismo host (IP) anuncia múltiples protocolos (ej. Android TV con Chromecast + DLNA),
      // priorizar el protocolo nativo superior (chromecast > roku > dlna) para no duplicar la misma TV.
      var prio = { chromecast: 3, roku: 2, dlna: 1 };
      var byHost = {};
      Object.keys(byHostType).forEach(function (k) {
        var dev = byHostType[k];
        if (!dev || !dev.host) return;
        var existing = byHost[dev.host];
        if (!existing || (prio[dev.type] || 0) > (prio[existing.type] || 0)) {
          byHost[dev.host] = dev;
        }
      });
      var list = Object.keys(byHost).map(function (h) { return byHost[h]; });
      list.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      finishAll(list);
    }
  }

  runSsdpDiscovery(1100, function (items) {
    items.forEach(addRaw);
    pending--;
    checkDone();
  });

  runMdnsChromecastDiscovery(950, function (items) {
    items.forEach(addRaw);
    pending--;
    checkDone();
  });

  // Escaneo TCP /24 en lotes pequeños (evita saturar Wi-Fi/router y cortar streams en TV)
  if (!skipTcpScan) {
    var ips = [];
    subnets.forEach(function (prefix) {
      for (var i = 1; i <= 254; i++) ips.push(prefix + i);
    });
    var cursor = 0;
    var BATCH_SIZE = 24;
    function runNextBatch() {
      if (cursor >= ips.length) {
        pending--;
        checkDone();
        return;
      }
      var slice = ips.slice(cursor, cursor + BATCH_SIZE);
      cursor += slice.length;
      var left = slice.length * 4;
      function oneDone() {
        if (--left === 0) runNextBatch();
      }
      slice.forEach(function (ip) {
        probePort(ip, 8009, 320, function (ok) {
          if (ok) addRaw({ host: ip, port: 8009, type: "chromecast" });
          oneDone();
        });
        probePort(ip, 9197, 320, function (ok) {
          if (ok) addRaw({ host: ip, port: 9197, type: "dlna", dmrPath: "/dmr" });
          oneDone();
        });
        probePort(ip, 7676, 320, function (ok) {
          if (ok) addRaw({ host: ip, port: 7676, type: "dlna" });
          oneDone();
        });
        probePort(ip, 8060, 320, function (ok) {
          if (ok) addRaw({ host: ip, port: 8060, type: "roku" });
          oneDone();
        });
      });
    }
    runNextBatch();
  }
}

function getCachedDevices() {
  return lastDiscovery;
}

function installRokuMediaAssistant(host, port, cb) {
  if (!isValidHost(host)) return cb(new Error("Host de Roku inválido"));
  var req = http.request({
    host: host,
    port: port || 8060,
    path: "/install/782875",
    method: "POST",
    timeout: 5000,
    headers: { "Content-Length": 0, Connection: "close" },
  }, function (res) {
    res.resume();
    if (res.statusCode >= 200 && res.statusCode < 300) return cb(null);
    cb(new Error("Roku devolvió HTTP " + res.statusCode));
  });
  req.on("timeout", function () { try { req.destroy(); } catch (e) {} cb(new Error("Tiempo agotado comunicando con Roku")); });
  req.on("error", cb);
  req.end();
}

// ============================================================================
// 2. CLIENTE GOOGLE CAST V2 (TLS :8009 + Protobuf CastMessage)
// ============================================================================
function encodeVarint(val) {
  var bytes = [];
  var n = val >>> 0;
  while (n > 0x7f) {
    bytes.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  bytes.push(n & 0x7f);
  return Buffer.from(bytes);
}

function encodePbString(fieldNum, str) {
  var buf = Buffer.from(String(str || ""), "utf8");
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(buf.length), buf]);
}

function encodePbVarint(fieldNum, val) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(val)]);
}

function encodeCastMessage(msg) {
  var body = Buffer.concat([
    encodePbVarint(1, 0),
    encodePbString(2, msg.sourceId || "sender-0"),
    encodePbString(3, msg.destinationId || "receiver-0"),
    encodePbString(4, msg.namespace),
    encodePbVarint(5, 0),
    encodePbString(6, typeof msg.payload === "string" ? msg.payload : JSON.stringify(msg.payload)),
  ]);
  var lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(body.length, 0);
  return Buffer.concat([lenBuf, body]);
}

function decodeCastMessage(buf) {
  var idx = 0;
  var out = {};
  function readVarint() {
    var result = 0;
    var shift = 0;
    while (idx < buf.length) {
      var b = buf[idx++];
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7;
    }
    return result;
  }
  while (idx < buf.length) {
    var tag = readVarint();
    var field = tag >>> 3;
    var wire = tag & 7;
    if (wire === 0) {
      var v = readVarint();
      if (field === 1) out.protocolVersion = v;
      else if (field === 5) out.payloadType = v;
    } else if (wire === 2) {
      var len = readVarint();
      var slice = buf.slice(idx, idx + len);
      idx += len;
      if (field === 2) out.sourceId = slice.toString("utf8");
      else if (field === 3) out.destinationId = slice.toString("utf8");
      else if (field === 4) out.namespace = slice.toString("utf8");
      else if (field === 6) out.payloadUtf8 = slice.toString("utf8");
    } else {
      break;
    }
  }
  return out;
}

function createChromecastClient(host, port, onUpdate, onClose) {
  var sock = null;
  var rxBuf = Buffer.alloc(0);
  var hbTimer = null;
  var statusTimer = null;
  var reqId = 1;
  var senderId = "jellytv-" + Math.random().toString(36).slice(2, 8);
  var transportId = "";
  var connectedTransportId = "";
  var sessionId = "";
  var mediaSessionId = null;
  var activeLoadReqId = 0;
  var destroyed = false;
  var lastRxAt = Date.now();
  var waiters = [];

  function sendCast(destId, ns, payloadObj) {
    if (!sock || sock.destroyed || !sock.writable) return false;
    try {
      sock.write(encodeCastMessage({
        sourceId: senderId,
        destinationId: destId,
        namespace: ns,
        payload: payloadObj,
      }));
      return true;
    } catch (e) {
      return false;
    }
  }

  function rejectAllWaiters(err) {
    var list = waiters.slice();
    waiters = [];
    list.forEach(function (w) {
      try { clearTimeout(w.timer); } catch (e) {}
      if (w.reject) w.reject(err);
    });
  }

  function waitFor(predicate, timeoutMs, cb) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      waiters = waiters.filter(function (w) { return w !== entry; });
      cb(new Error("Tiempo agotado esperando respuesta de Google TV"));
    }, timeoutMs);
    var entry = {
      timer: timer,
      predicate: predicate,
      resolve: function (msg) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        cb(null, msg);
      },
      reject: function (err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        cb(err || new Error("Conexión cerrada con Google TV"));
      },
    };
    waiters.push(entry);
  }

  function handleMessage(msg) {
    if (!msg || !msg.payloadUtf8) return;
    var data;
    try { data = JSON.parse(msg.payloadUtf8); } catch (e) { return; }

    if (msg.namespace === "urn:x-cast:com.google.cast.tp.heartbeat" && data.type === "PING") {
      sendCast(msg.sourceId || "receiver-0", msg.namespace, { type: "PONG" });
      return;
    }
    if (msg.namespace === "urn:x-cast:com.google.cast.tp.connection" && data.type === "CLOSE") {
      if (msg.sourceId === transportId) {
        transportId = "";
        connectedTransportId = "";
        sessionId = "";
        mediaSessionId = null;
      }
      return;
    }
    if (msg.namespace === "urn:x-cast:com.google.cast.receiver" && data.type === "RECEIVER_STATUS") {
      var apps = (data.status && data.status.applications) || [];
      var foundApp = null;
      for (var i = 0; i < apps.length; i++) {
        if (apps[i] && apps[i].appId === CAST_APP_ID && apps[i].transportId) {
          foundApp = apps[i];
          break;
        }
      }
      if (foundApp) {
        if (transportId !== foundApp.transportId) {
          connectedTransportId = "";
          mediaSessionId = null;
        }
        transportId = foundApp.transportId;
        sessionId = foundApp.sessionId || "";
      } else if (transportId || sessionId) {
        transportId = "";
        connectedTransportId = "";
        sessionId = "";
        mediaSessionId = null;
      }
      if (data.status && data.status.volume && onUpdate) {
        var vObj = data.status.volume;
        var vLvl = vObj.muted ? 0 : Number(vObj.level);
        if (!isNaN(vLvl)) onUpdate({ volume: vLvl, muted: !!vObj.muted });
      }
    }
    if (msg.namespace === "urn:x-cast:com.google.cast.media" && data.type === "MEDIA_STATUS") {
      var st = data.status && data.status[0];
      var isStaleWhileLoading = activeLoadReqId > 0 && data.requestId !== activeLoadReqId;
      if (st && !isStaleWhileLoading) {
        if (st.mediaSessionId != null) mediaSessionId = st.mediaSessionId;
        if (onUpdate) {
          onUpdate({
            playerState: st.playerState || "IDLE",
            currentTime: Number(st.currentTime) || 0,
            duration: (st.media && Number(st.media.duration)) || 0,
            idleReason: st.idleReason || "",
          });
        }
      }
    }
    if (data.type === "LOAD_FAILED" && onUpdate && activeLoadReqId === 0) {
      onUpdate({ error: "Google TV no pudo cargar el video (" + (data.detailedErrorCode || "LOAD_FAILED") + ")" });
    }
    for (var w = waiters.length - 1; w >= 0; w--) {
      if (waiters[w].predicate(msg, data)) {
        var matched = waiters.splice(w, 1)[0];
        matched.resolve(data);
      }
    }
  }

  function processBuffer() {
    while (rxBuf.length >= 4) {
      var len = rxBuf.readUInt32BE(0);
      if (len < 1 || len > 1048576) { rxBuf = Buffer.alloc(0); return; }
      if (rxBuf.length < 4 + len) return;
      var packet = rxBuf.slice(4, 4 + len);
      rxBuf = rxBuf.slice(4 + len);
      handleMessage(decodeCastMessage(packet));
    }
  }

  function connect(cb) {
    var settled = false;
    function fin(err) {
      if (settled) return;
      settled = true;
      cb(err);
    }
    sock = tls.connect({ host: host, port: port || 8009, rejectUnauthorized: false });
    sock.setTimeout(7000);
    sock.on("secureConnect", function () {
      sock.setTimeout(0);
      try { sock.setNoDelay(true); } catch (e) {}
      try { sock.setKeepAlive(true, 10000); } catch (e) {}
      lastRxAt = Date.now();
      sendCast("receiver-0", "urn:x-cast:com.google.cast.tp.connection", { type: "CONNECT" });
      hbTimer = setInterval(function () {
        if (destroyed || !sock || sock.destroyed) return;
        // Watchdog: si la TV se apagó sin cerrar TCP, cortar y liberar recursos tras >25s sin tráfico
        if (Date.now() - lastRxAt > 25000) {
          console.log("[cast] Google TV sin respuesta de heartbeat (" + host + "), cerrando sesión");
          try { sock.destroy(); } catch (e) {}
          return;
        }
        sendCast("receiver-0", "urn:x-cast:com.google.cast.tp.heartbeat", { type: "PING" });
      }, 5000);
      fin(null);
    });
    sock.on("data", function (chunk) {
      lastRxAt = Date.now();
      rxBuf = Buffer.concat([rxBuf, chunk]);
      processBuffer();
    });
    sock.on("timeout", function () {
      fin(new Error("Tiempo agotado conectando con Google TV (" + host + ")"));
      destroy();
    });
    sock.on("error", function (err) {
      fin(new Error("No se pudo conectar con Google TV (" + host + "): " + err.message));
      destroy();
    });
    sock.on("close", function () {
      if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
      if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
      rejectAllWaiters(new Error("Se cerró la conexión con Google TV"));
      if (onClose && !destroyed) onClose();
    });
  }

  function connectTransport(tId, cb) {
    if (!tId) return cb(new Error("Google TV no devolvió sesión de receptor"));
    if (connectedTransportId === tId) {
      return cb(null, tId);
    }
    if (!sendCast(tId, "urn:x-cast:com.google.cast.tp.connection", { type: "CONNECT" })) {
      return cb(new Error("No se pudo conectar con el receptor de Google TV"));
    }
    connectedTransportId = tId;
    setTimeout(function () {
      if (destroyed || !sock || sock.destroyed) return cb(new Error("Conexión cerrada con Google TV"));
      cb(null, tId);
    }, 60);
  }

  function launchReceiver(allowRetry, cb) {
    if (destroyed || !sock || sock.destroyed) return cb(new Error("Conexión cerrada con Google TV"));
    var rId = reqId++;
    waitFor(function (msg, data) {
      if (msg.namespace !== "urn:x-cast:com.google.cast.receiver") return false;
      if (data.type === "LAUNCH_ERROR" && data.requestId === rId) return true;
      if (data.type !== "RECEIVER_STATUS") return false;
      var apps = (data.status && data.status.applications) || [];
      return apps.some(function (a) { return a && a.appId === CAST_APP_ID && a.transportId; });
    }, 14000, function (err, data) {
      if (err) return cb(err);
      if (data && data.type === "LAUNCH_ERROR") {
        if (allowRetry && !destroyed && sock && !sock.destroyed) {
          return setTimeout(function () { launchReceiver(false, cb); }, 650);
        }
        return cb(new Error("Google TV no pudo abrir el reproductor (" + (data.reason || "LAUNCH_ERROR") + ")"));
      }
      connectTransport(transportId, cb);
    });
    if (!sendCast("receiver-0", "urn:x-cast:com.google.cast.receiver", {
      type: "LAUNCH",
      appId: CAST_APP_ID,
      requestId: rId,
    })) {
      rejectAllWaiters(new Error("Error enviando LAUNCH a Google TV"));
    }
  }

  function ensureMediaReceiver(forceRelaunch, cb) {
    if (destroyed || !sock || sock.destroyed) return cb(new Error("Conexión cerrada con Google TV"));
    if (!forceRelaunch && transportId) {
      return connectTransport(transportId, cb);
    }
    if (forceRelaunch) {
      transportId = "";
      connectedTransportId = "";
      sessionId = "";
      mediaSessionId = null;
      return launchReceiver(true, cb);
    }

    // Consultar estado actual: si Default Media Receiver ya está abierto, reutilizarlo sin reiniciar la app
    var stReqId = reqId++;
    waitFor(function (msg, data) {
      return msg.namespace === "urn:x-cast:com.google.cast.receiver" &&
        data.type === "RECEIVER_STATUS" &&
        (!data.requestId || data.requestId === stReqId);
    }, 2500, function (stErr) {
      if (destroyed || !sock || sock.destroyed) return cb(new Error("Conexión cerrada con Google TV"));
      if (!stErr && transportId) {
        return connectTransport(transportId, cb);
      }
      launchReceiver(true, cb);
    });
    if (!sendCast("receiver-0", "urn:x-cast:com.google.cast.receiver", {
      type: "GET_STATUS",
      requestId: stReqId,
    })) {
      rejectAllWaiters(new Error("Error consultando estado de Google TV"));
    }
  }

  function destroy() {
    destroyed = true;
    activeLoadReqId = 0;
    if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
    if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
    rejectAllWaiters(new Error("Sesión de Google TV cerrada"));
    if (sock) { try { sock.destroy(); } catch (e) {} sock = null; }
  }

  return {
    type: "chromecast",
    supportsNativeSeek: true,
    isAlive: function () { return !destroyed && !!sock && !sock.destroyed && sock.writable; },
    connect: connect,
    ensureReady: function (cb) { ensureMediaReceiver(false, cb); },
    play: function (opts, cb) {
      if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
      mediaSessionId = null;

      function attemptPlay(forceRelaunch, allowRetry) {
        if (destroyed || !sock || sock.destroyed) {
          return cb(new Error("Conexión cerrada con Google TV"));
        }
        ensureMediaReceiver(forceRelaunch, function (err, tId) {
          if (err) return cb(err);
          var tracks = (opts.subtitles || []).map(function (s, idx) {
            return {
              trackId: idx + 1,
              type: "TEXT",
              subtype: "SUBTITLES",
              trackContentId: s.url,
              trackContentType: "text/vtt",
              name: s.label || s.lang || ("Sub " + (idx + 1)),
              language: s.lang || "es",
            };
          });
          var activeTracks = opts.activeSubTrackId > 0 ? [opts.activeSubTrackId] : [];
          var contentType = opts.contentType || "application/vnd.apple.mpegurl";
          var isLive = !!opts.isLive;
          var media = {
            contentId: opts.url,
            contentType: contentType,
            streamType: isLive ? "LIVE" : "BUFFERED",
            metadata: {
              metadataType: 0,
              title: opts.title || "JellyTV",
              subtitle: opts.subtitle || (isLive ? "TV en Vivo" : ""),
              images: opts.poster ? [{ url: opts.poster }] : [],
            },
            tracks: isLive ? [] : tracks,
            textTrackStyle: {
              foregroundColor: "#FFFFFFFF",
              backgroundColor: "#00000099",
              edgeType: "DROP_SHADOW",
              fontScale: 1.1,
            },
          };
          if (/mpegurl/i.test(contentType)) {
            if (opts.isFmp4) {
              media.hlsSegmentFormat = "FMP4";
              media.hlsVideoSegmentFormat = "FMP4";
            } else {
              media.hlsSegmentFormat = "TS";
              media.hlsVideoSegmentFormat = "MPEG2_TS";
            }
          }
          var rId = reqId++;
          activeLoadReqId = rId;
          waitFor(function (msg, data) {
            if (msg.namespace !== "urn:x-cast:com.google.cast.media") return false;
            if (data.requestId === rId && (data.type === "MEDIA_STATUS" || data.type === "LOAD_FAILED" || data.type === "INVALID_REQUEST")) {
              return true;
            }
            if (data.type === "MEDIA_STATUS" && data.status && data.status[0] && data.status[0].media && data.status[0].media.contentId === opts.url) {
              return true;
            }
            return false;
          }, 18000, function (loadErr, loadData) {
            if (activeLoadReqId === rId) activeLoadReqId = 0;
            var isReject = loadData && (loadData.type === "LOAD_FAILED" || loadData.type === "INVALID_REQUEST");
            if (loadErr || isReject) {
              var skipRelaunch = !!(opts.skipRelaunchOnLoadFailed && loadData && loadData.type === "LOAD_FAILED");
              if (allowRetry && !skipRelaunch && !destroyed && sock && !sock.destroyed) {
                var reason = loadErr ? loadErr.message : (loadData.type + (loadData.detailedErrorCode ? " " + loadData.detailedErrorCode : ""));
                console.log("[cast] reintentando LOAD en Google TV tras fallo inicial:", reason);
                return setTimeout(function () { attemptPlay(true, false); }, 350);
              }
              if (loadErr) return cb(loadErr);
              var rejErr = new Error("Google TV rechazó el stream (" + loadData.type + (loadData.detailedErrorCode ? " · " + loadData.detailedErrorCode : "") + ")");
              rejErr.isLoadFailed = true;
              rejErr.detailedErrorCode = loadData.detailedErrorCode || 0;
              return cb(rejErr);
            }
            if (statusTimer) clearInterval(statusTimer);
            statusTimer = setInterval(function () {
              if (transportId && activeLoadReqId === 0 && !destroyed) {
                sendCast(transportId, "urn:x-cast:com.google.cast.media", { type: "GET_STATUS", requestId: reqId++ });
              }
            }, 2000);
            cb(null);
          });
          var loadPayload = {
            type: "LOAD",
            requestId: rId,
            autoplay: true,
            activeTrackIds: isLive ? [] : activeTracks,
            media: media,
          };
          if (!isLive) loadPayload.currentTime = 0;
          if (!sendCast(tId, "urn:x-cast:com.google.cast.media", loadPayload)) {
            activeLoadReqId = 0;
            rejectAllWaiters(new Error("No se pudo enviar el video a Google TV"));
          }
        });
      }

      attemptPlay(false, true);
    },
    pause: function (cb) {
      if (!transportId || mediaSessionId == null) return cb(null);
      sendCast(transportId, "urn:x-cast:com.google.cast.media", { type: "PAUSE", mediaSessionId: mediaSessionId, requestId: reqId++ });
      cb(null);
    },
    resume: function (cb) {
      if (!transportId || mediaSessionId == null) return cb(null);
      sendCast(transportId, "urn:x-cast:com.google.cast.media", { type: "PLAY", mediaSessionId: mediaSessionId, requestId: reqId++ });
      cb(null);
    },
    stop: function (cb) {
      if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
      activeLoadReqId = 0;
      if (destroyed || !sock || sock.destroyed) {
        transportId = "";
        connectedTransportId = "";
        sessionId = "";
        mediaSessionId = null;
        return cb(null);
      }
      var stopSent = false;
      if (transportId && mediaSessionId != null) {
        sendCast(transportId, "urn:x-cast:com.google.cast.media", { type: "STOP", mediaSessionId: mediaSessionId, requestId: reqId++ });
        stopSent = true;
      }
      var stopPayload = { type: "STOP", requestId: reqId++ };
      if (sessionId) stopPayload.sessionId = sessionId;
      if (sendCast("receiver-0", "urn:x-cast:com.google.cast.receiver", stopPayload)) {
        stopSent = true;
      }
      var finished = false;
      function finishStop() {
        if (finished) return;
        finished = true;
        transportId = "";
        connectedTransportId = "";
        sessionId = "";
        mediaSessionId = null;
        cb(null);
      }
      if (!stopSent) return finishStop();
      // Esperar brevemente confirmación de Google TV para que el frame TLS salga limpio antes de cerrar el socket
      var stopReqId = stopPayload.requestId;
      waitFor(function (msg, data) {
        if (msg.namespace !== "urn:x-cast:com.google.cast.receiver" || data.type !== "RECEIVER_STATUS") return false;
        if (data.requestId === stopReqId) return true;
        var apps = (data.status && data.status.applications) || [];
        return !apps.some(function (a) { return a && a.appId === CAST_APP_ID; });
      }, 500, function () {
        setTimeout(finishStop, 120);
      });
    },
    seek: function (relSec, cb) {
      if (!transportId || mediaSessionId == null) return cb(new Error("Sin sesión media activa"));
      sendCast(transportId, "urn:x-cast:com.google.cast.media", {
        type: "SEEK",
        mediaSessionId: mediaSessionId,
        currentTime: Math.max(0, Number(relSec) || 0),
        requestId: reqId++,
      });
      cb(null);
    },
    setVolume: function (vol, cb) {
      var lvl = Math.max(0, Math.min(1, Number(vol)));
      sendCast("receiver-0", "urn:x-cast:com.google.cast.receiver", {
        type: "SET_VOLUME",
        volume: { level: lvl, muted: lvl === 0 },
        requestId: reqId++,
      });
      cb(null);
    },
    setSubtitle: function (trackId, cb) {
      if (!transportId || mediaSessionId == null) return cb(null);
      sendCast(transportId, "urn:x-cast:com.google.cast.media", {
        type: "EDIT_TRACKS_INFO",
        mediaSessionId: mediaSessionId,
        activeTrackIds: trackId > 0 ? [trackId] : [],
        requestId: reqId++,
      });
      cb(null);
    },
    destroy: destroy,
  };
}

// ============================================================================
// 3. CLIENTE SAMSUNG / DLNA UPnP (AVTransport:1 + RenderingControl:1)
// ============================================================================
function xmlEsc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseHmsToSec(str) {
  var m = /^(\d+):(\d{2}):(\d{2})/.exec(String(str || "").trim());
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function formatHms(sec) {
  var s = Math.max(0, Math.floor(Number(sec) || 0));
  var hh = Math.floor(s / 3600);
  var mm = Math.floor((s % 3600) / 60);
  var ss = s % 60;
  return (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm + ":" + (ss < 10 ? "0" : "") + ss;
}

function resolveControlPath(basePath, controlUrl) {
  var raw = String(controlUrl || "").trim();
  if (!raw) return basePath;
  if (/^https?:\/\//i.test(raw)) {
    try { return urlmod.parse(raw).path || basePath; } catch (e) { return basePath; }
  }
  if (raw.charAt(0) === "/") return raw;
  return urlmod.resolve(basePath || "/", raw);
}

function createDlnaClient(host, port, onUpdate, onClose, optsExtra) {
  var p = port || 9197;
  var dmrPath = (optsExtra && optsExtra.dmrPath) || "/dmr";
  var avControlPath = "/upnp/control/AVTransport1";
  var rcControlPath = "/upnp/control/RenderingControl1";
  var pollTimer = null;
  var destroyed = false;
  var wasPlaying = false;
  var manualStop = false;
  var playStartedAt = 0;
  var consecutivePollFails = 0;

  function soapCall(controlPath, serviceType, action, innerXml, cb) {
    var envelope =
      '<?xml version="1.0" encoding="utf-8"?>' +
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
      "<s:Body>" +
      "<u:" + action + ' xmlns:u="' + serviceType + '">' +
      innerXml +
      "</u:" + action + ">" +
      "</s:Body>" +
      "</s:Envelope>";
    var bodyBuf = Buffer.from(envelope, "utf8");
    var req = http.request({
      host: host,
      port: p,
      path: controlPath,
      method: "POST",
      timeout: 8000,
      headers: {
        "Content-Type": 'text/xml; charset="utf-8"',
        "Content-Length": bodyBuf.length,
        SOAPACTION: '"' + serviceType + "#" + action + '"',
        Connection: "close",
      },
    }, function (res) {
      var chunks = [];
      res.on("data", function (c) { chunks.push(c); });
      res.on("end", function () {
        var text = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode >= 200 && res.statusCode < 300) return cb(null, text);
        var desc = /<errorDescription>([^<]+)<\/errorDescription>/i.exec(text);
        cb(new Error("DLNA " + action + " HTTP " + res.statusCode + (desc ? " (" + desc[1] + ")" : "")));
      });
    });
    req.on("timeout", function () {
      try { req.destroy(); } catch (e) {}
      cb(new Error("Tiempo agotado comunicando con la TV Samsung (" + host + ")"));
    });
    req.on("error", function (err) {
      cb(new Error("Error DLNA (" + host + "): " + err.message));
    });
    req.write(bodyBuf);
    req.end();
  }

  function connect(cb) {
    var req = http.get({ host: host, port: p, path: dmrPath, timeout: 4500 }, function (res) {
      var body = "";
      res.on("data", function (c) { body += c; });
      res.on("end", function () {
        var avBlock = /AVTransport:1[\s\S]*?<controlURL>([^<]+)<\/controlURL>/i.exec(body);
        if (avBlock && avBlock[1]) avControlPath = resolveControlPath(dmrPath, avBlock[1]);
        var rcBlock = /RenderingControl:1[\s\S]*?<controlURL>([^<]+)<\/controlURL>/i.exec(body);
        if (rcBlock && rcBlock[1]) rcControlPath = resolveControlPath(dmrPath, rcBlock[1]);
        // Leer volumen inicial si está disponible
        soapCall(rcControlPath, "urn:schemas-upnp-org:service:RenderingControl:1", "GetVolume", "<InstanceID>0</InstanceID><Channel>Master</Channel>", function (vErr, vXml) {
          if (!vErr && vXml && onUpdate) {
            var vm = /<CurrentVolume>(\d+)<\/CurrentVolume>/i.exec(vXml);
            if (vm) onUpdate({ volume: Math.max(0, Math.min(1, Number(vm[1]) / 100)) });
          }
          cb(null);
        });
      });
    });
    req.on("timeout", function () {
      try { req.destroy(); } catch (e) {}
      cb(new Error("No respondió la TV Samsung en " + host + ". Verificá que esté encendida."));
    });
    req.on("error", function (err) {
      cb(new Error("No se pudo conectar por DLNA con " + host + ": " + err.message));
    });
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    consecutivePollFails = 0;
    pollTimer = setInterval(function () {
      if (destroyed) return;
      soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "GetTransportInfo", "<InstanceID>0</InstanceID>", function (err, xml) {
        if (destroyed) return;
        if (err) {
          consecutivePollFails += 1;
          if (consecutivePollFails >= 4) {
            console.log("[cast/dlna] TV Samsung no responde tras 4 sondeos (" + host + "), cerrando sesión");
            destroy();
            if (onClose) onClose();
          }
          return;
        }
        consecutivePollFails = 0;
        var stMatch = /<CurrentTransportState>([^<]+)<\/CurrentTransportState>/i.exec(xml);
        var tState = stMatch ? stMatch[1].trim() : "";
        var mapped = tState === "PLAYING" ? "PLAYING" : tState === "PAUSED_PLAYBACK" ? "PAUSED" : tState === "TRANSITIONING" ? "BUFFERING" : "IDLE";
        if (mapped === "PLAYING") wasPlaying = true;
        var idleReason = "";
        if (mapped === "IDLE" && wasPlaying && !manualStop && Date.now() - playStartedAt > 12000) {
          wasPlaying = false;
          idleReason = "STOPPED";
        }
        soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "GetPositionInfo", "<InstanceID>0</InstanceID>", function (pErr, pXml) {
          var rel = !pErr && pXml ? /<RelTime>([^<]+)<\/RelTime>/i.exec(pXml) : null;
          var dur = !pErr && pXml ? /<TrackDuration>([^<]+)<\/TrackDuration>/i.exec(pXml) : null;
          if (onUpdate && !destroyed) {
            onUpdate({
              playerState: mapped,
              currentTime: rel ? parseHmsToSec(rel[1]) : undefined,
              duration: dur ? parseHmsToSec(dur[1]) : undefined,
              idleReason: idleReason,
            });
          }
        });
      });
    }, 2800);
  }

  function destroy() {
    destroyed = true;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  return {
    type: "dlna",
    supportsNativeSeek: false,
    isAlive: function () { return !destroyed; },
    connect: connect,
    play: function (opts, cb) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      manualStop = false;
      wasPlaying = false;
      playStartedAt = Date.now();
      var title = opts.title || "JellyTV";
      var isLive = !!opts.isLive;
      var dlnaFlags = isLive
        ? "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01500000000000000000000000000000"
        : "DLNA.ORG_PN=AVC_TS_HD_EU_ISO;DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000";
      var proto = "http-get:*:" + (opts.contentType || "video/mpeg") + ":" + dlnaFlags;
      var durAttr = !isLive && opts.duration > 0 ? ' duration="' + formatHms(opts.duration) + '"' : "";
      var upnpClass = isLive ? "object.item.videoItem.videoBroadcast" : "object.item.videoItem.movie";
      var artTag = opts.poster ? "<upnp:albumArtURI>" + xmlEsc(opts.poster) + "</upnp:albumArtURI>" : "";
      var captionTag = !isLive && opts.subtitleUrl
        ? '<sec:CaptionInfoEx sec:type="srt">' + xmlEsc(opts.subtitleUrl) + "</sec:CaptionInfoEx>"
        : "";
      var didl =
        '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
        'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" ' +
        'xmlns:sec="http://www.sec.co.kr/">' +
        '<item id="0" parentID="-1" restricted="1">' +
        "<dc:title>" + xmlEsc(title) + "</dc:title>" +
        "<upnp:class>" + upnpClass + "</upnp:class>" +
        artTag +
        '<res protocolInfo="' + xmlEsc(proto) + '"' + durAttr + ">" + xmlEsc(opts.url) + "</res>" +
        captionTag +
        "</item></DIDL-Lite>";

      soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "Stop", "<InstanceID>0</InstanceID>", function () {
        setTimeout(function () {
          if (destroyed) return cb(new Error("Sesión DLNA cerrada"));
          var setXml =
            "<InstanceID>0</InstanceID>" +
            "<CurrentURI>" + xmlEsc(opts.url) + "</CurrentURI>" +
            "<CurrentURIMetaData>" + xmlEsc(didl) + "</CurrentURIMetaData>";
          soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "SetAVTransportURI", setXml, function (sErr) {
            if (sErr) return cb(sErr);
            soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>", function (pErr) {
              if (pErr) return cb(pErr);
              startPolling();
              cb(null);
            });
          });
        }, 320);
      });
    },
    pause: function (cb) {
      soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "Pause", "<InstanceID>0</InstanceID>", function (err) { cb(err); });
    },
    resume: function (cb) {
      soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>", function (err) { cb(err); });
    },
    stop: function (cb) {
      manualStop = true;
      wasPlaying = false;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      soapCall(avControlPath, "urn:schemas-upnp-org:service:AVTransport:1", "Stop", "<InstanceID>0</InstanceID>", function () { cb(null); });
    },
    seek: function (sec, cb) { cb(null); },
    setVolume: function (vol, cb) {
      var lvl = Math.max(0, Math.min(100, Math.round(Number(vol) * 100)));
      soapCall(
        rcControlPath,
        "urn:schemas-upnp-org:service:RenderingControl:1",
        "SetVolume",
        "<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>" + lvl + "</DesiredVolume>",
        function () { cb(null); }
      );
    },
    setSubtitle: function (trackId, cb) { cb(null); },
    destroy: destroy,
  };
}

// ============================================================================
// 4. CLIENTE ROKU (ECP HTTP :8060 — Media Assistant 782875 / PlayOnRoku 15985)
// ============================================================================
function createRokuClient(host, port, onUpdate, onClose) {
  var p = port || 8060;
  var pollTimer = null;
  var destroyed = false;
  var mediaAssistantId = "";
  var lastState = "IDLE";
  var lastVol = 1;
  var wasPlaying = false;
  var manualStop = false;
  var playStartedAt = 0;
  var consecutivePollFails = 0;

  function ecpRequest(method, reqPath, timeoutMs, cb) {
    var req = http.request({
      host: host,
      port: p,
      path: reqPath,
      method: method,
      timeout: timeoutMs || 6000,
      headers: { "Content-Length": 0, Connection: "close" },
    }, function (res) {
      var chunks = [];
      res.on("data", function (c) { chunks.push(c); });
      res.on("end", function () {
        cb(null, res.statusCode || 0, Buffer.concat(chunks).toString("utf8"));
      });
    });
    req.on("timeout", function () {
      try { req.destroy(); } catch (e) {}
      cb(new Error("Tiempo agotado comunicando con Roku (" + host + ")"));
    });
    req.on("error", function (err) {
      cb(new Error("No se pudo conectar con Roku (" + host + "): " + err.message));
    });
    req.end();
  }

  function parseRokuMs(xml, tag) {
    var m = new RegExp("<" + tag + ">\\s*(\\d+)(?:\\s*ms)?\\s*</" + tag + ">", "i").exec(xml || "");
    return m ? Math.floor(Number(m[1]) / 1000) : 0;
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    consecutivePollFails = 0;
    pollTimer = setInterval(function () {
      if (destroyed) return;
      ecpRequest("GET", "/query/media-player", 4000, function (err, code, xml) {
        if (destroyed) return;
        if (err || code !== 200) {
          consecutivePollFails += 1;
          if (consecutivePollFails >= 4) {
            console.log("[cast/roku] Roku no responde tras 4 sondeos (" + host + "), cerrando sesión");
            destroy();
            if (onClose) onClose();
          }
          return;
        }
        consecutivePollFails = 0;
        var stM = /<player[^>]*\bstate="([^"]+)"/i.exec(xml);
        var rawState = stM ? stM[1].toLowerCase().trim() : "";
        var mapped = "IDLE";
        if (rawState === "play") mapped = "PLAYING";
        else if (rawState === "pause") mapped = "PAUSED";
        else if (rawState === "buffer" || rawState === "startup" || rawState === "open") mapped = "BUFFERING";

        if (mapped === "PLAYING") wasPlaying = true;
        var idleReason = "";
        if ((rawState === "close" || rawState === "stop" || mapped === "IDLE") && wasPlaying && !manualStop && Date.now() - playStartedAt > 12000) {
          wasPlaying = false;
          idleReason = "STOPPED";
        }
        lastState = mapped;

        var pos = parseRokuMs(xml, "position");
        var dur = parseRokuMs(xml, "duration");
        if (onUpdate && !destroyed) {
          onUpdate({
            playerState: mapped,
            currentTime: pos > 0 ? pos : undefined,
            duration: dur > 0 ? dur : undefined,
            idleReason: idleReason,
          });
        }
      });
    }, 2800);
  }

  function connect(cb) {
    ecpRequest("GET", "/query/device-info", 4500, function (err, code, xml) {
      if (err) return cb(err);
      if (code !== 200 || xml.indexOf("<device-info") === -1) {
        return cb(new Error("El dispositivo en " + host + " no respondió como Roku ECP."));
      }
      ecpRequest("GET", "/query/apps", 4000, function (aErr, aCode, aXml) {
        if (!aErr && aCode === 200 && aXml) {
          if (/id="782875"/i.test(aXml)) mediaAssistantId = "782875";
          else if (/id="63218"/i.test(aXml)) mediaAssistantId = "63218";
        }
        cb(null);
      });
    });
  }

  function destroy() {
    destroyed = true;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  return {
    type: "roku",
    supportsNativeSeek: false,
    isAlive: function () { return !destroyed; },
    connect: connect,
    play: function (opts, cb) {
      manualStop = false;
      wasPlaying = false;
      playStartedAt = Date.now();

      var params = [
        "t=v",
        "u=" + encodeURIComponent(opts.url),
        "videoFormat=hls",
        "videoName=" + encodeURIComponent(opts.title || "JellyTV"),
      ];
      if (opts.subtitleUrl) params.push("srt=" + encodeURIComponent(opts.subtitleUrl));
      var qs = params.join("&");

      function finishOk() {
        lastState = "PLAYING";
        startPolling();
        cb(null);
      }

      if (mediaAssistantId) {
        return ecpRequest("POST", "/launch/" + mediaAssistantId + "?" + qs, 7000, function (err, code) {
          if (err) return cb(err);
          if (code >= 200 && code < 300) return finishOk();
          cb(new Error("Roku rechazó Media Assistant (HTTP " + code + ")"));
        });
      }

      // Intentar PlayOnRoku (15985) en Roku OS antiguos
      ecpRequest("POST", "/input/15985?" + qs + "&k=(null)", 7000, function (err, code) {
        if (!err && code >= 200 && code < 300) return finishOk();
        ecpRequest("POST", "/launch/15985?" + qs, 7000, function (err2, code2) {
          if (!err2 && code2 >= 200 && code2 < 300) return finishOk();
          ecpRequest("POST", "/install/782875", 4000, function () {});
          cb(new Error(
            "Tu Roku necesita la app gratuita 'Media Assistant' (Roku OS 11.5+ bloquea PlayOnRoku). " +
            "Ya abrimos la pantalla de instalación en tu Roku: instalala y volvé a tocar Enviar."
          ));
        });
      });
    },
    pause: function (cb) {
      if (lastState === "PAUSED") return cb(null);
      ecpRequest("POST", "/keypress/Play", 4000, function () { lastState = "PAUSED"; cb(null); });
    },
    resume: function (cb) {
      if (lastState === "PLAYING") return cb(null);
      ecpRequest("POST", "/keypress/Play", 4000, function () { lastState = "PLAYING"; cb(null); });
    },
    stop: function (cb) {
      manualStop = true;
      wasPlaying = false;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      ecpRequest("POST", "/keypress/Home", 4000, function () { lastState = "IDLE"; cb(null); });
    },
    seek: function (sec, cb) { cb(null); },
    setVolume: function (vol, cb) {
      var v = Math.max(0, Math.min(1, Number(vol)));
      if (v === 0) {
        lastVol = 0;
        return ecpRequest("POST", "/keypress/VolumeMute", 3000, function () { cb(null); });
      }
      var key = v >= lastVol ? "VolumeUp" : "VolumeDown";
      lastVol = v;
      ecpRequest("POST", "/keypress/" + key, 3000, function () { cb(null); });
    },
    setSubtitle: function (trackId, cb) { cb(null); },
    destroy: destroy,
  };
}

module.exports = {
  VALID_TYPES: VALID_TYPES,
  DEFAULT_PORTS: DEFAULT_PORTS,
  normalizeType: normalizeType,
  classifyDeviceProfile: classifyDeviceProfile,
  isValidHost: isValidHost,
  discoverDevices: discoverDevices,
  getCachedDevices: getCachedDevices,
  installRokuMediaAssistant: installRokuMediaAssistant,
  createChromecastClient: createChromecastClient,
  createDlnaClient: createDlnaClient,
  createRokuClient: createRokuClient,
  encodeCastMessage: encodeCastMessage,
  decodeCastMessage: decodeCastMessage,
};
