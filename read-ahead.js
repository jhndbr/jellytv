"use strict";

/**
 * Búfer de lectura anticipada (Read-Ahead) en disco para JellyTV:
 *  - Desacopla el CDN upstream de FFmpeg descargando bloques Range de 4 MB en paralelo (2 workers)
 *  - Guarda el archivo temporal en .cache/stream-buf (SSD/disco, sin consumir RAM tmpfs)
 *  - Prioriza automáticamente el rango que FFmpeg solicita (seeks instantáneos) y reintenta cada bloque con backoff
 *  - Si el origen es HLS (.m3u8), en vivo o no soporta Range, hace passthrough transparente
 */

var http = require("http");
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

var BUF_ROOT = path.join(__dirname, ".cache", "stream-buf");
var CHUNK_SIZE = 1 * 1024 * 1024; // 1 MB por bloque (arranque <2s incluso con moov al final del MP4)
var WORKER_CONCURRENCY = 3;
var MAX_CHUNK_RETRIES = 4;
var CHUNK_TIMEOUT_MS = 18000;
var MAX_FILE_BYTES = 8 * 1024 * 1024 * 1024; // 8 GB
var MIN_FILE_BYTES = 1024 * 1024;            // 1 MB
var IDLE_TTL_MS = 8 * 60 * 1000;

var server = null;
var port = 0;
var startingCallbacks = null;
var buffers = {};     // id -> buf
var urlToId = {};     // sourceUrl -> id

function rmDirSafe(p) {
  try {
    if (p && fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
  } catch (e) {}
}

rmDirSafe(BUF_ROOT);

function ensureServer(cb) {
  if (server && port) return cb(null, port);
  if (startingCallbacks) {
    startingCallbacks.push(cb);
    return;
  }
  startingCallbacks = [cb];
  server = http.createServer(handleRequest);
  server.timeout = 0;
  if (typeof server.setTimeout === "function") server.setTimeout(0);
  server.on("error", function (err) {
    var waiters = startingCallbacks || [];
    startingCallbacks = null;
    waiters.forEach(function (fn) { fn(err); });
  });
  server.listen(0, "127.0.0.1", function () {
    port = server.address().port;
    var waiters = startingCallbacks || [];
    startingCallbacks = null;
    waiters.forEach(function (fn) { fn(null, port); });
  });
}

function wakeWaiters(buf, chunkIdx) {
  if (!buf || !buf.waiters || !buf.waiters.length) return;
  var remaining = [];
  for (var i = 0; i < buf.waiters.length; i++) {
    var w = buf.waiters[i];
    if (w.chunkIdx === chunkIdx || buf.closed) {
      try { clearTimeout(w.timer); } catch (e) {}
      w.cb(buf.closed ? new Error("Búfer cerrado") : null);
    } else {
      remaining.push(w);
    }
  }
  buf.waiters = remaining;
}

function waitForChunk(buf, chunkIdx, cb) {
  if (buf.closed) return cb(new Error("Búfer cerrado"));
  if (buf.states[chunkIdx] === 2) return cb(null);
  if (buf.states[chunkIdx] === 3) return cb(new Error("Bloque fallido " + chunkIdx));
  buf.priorityChunk = chunkIdx;
  pumpWorkers(buf);

  var entry = { chunkIdx: chunkIdx, cb: cb, timer: null };
  entry.timer = setTimeout(function () {
    var idx = buf.waiters.indexOf(entry);
    if (idx !== -1) buf.waiters.splice(idx, 1);
    cb(new Error("Timeout esperando bloque " + chunkIdx));
  }, 25000);
  buf.waiters.push(entry);
  return function cancel() {
    try { clearTimeout(entry.timer); } catch (e) {}
    var idx = buf.waiters.indexOf(entry);
    if (idx !== -1) buf.waiters.splice(idx, 1);
  };
}

function pickNextChunk(buf) {
  var total = buf.chunkCount;
  var start = Math.max(0, Math.min(total - 1, buf.priorityChunk || 0));
  for (var i = start; i < total; i++) {
    if (buf.states[i] === 0) return i;
  }
  for (var j = 0; j < start; j++) {
    if (buf.states[j] === 0) return j;
  }
  return -1;
}

function downloadChunk(buf, chunkIdx, attempt) {
  if (buf.closed) return;
  var byteStart = chunkIdx * CHUNK_SIZE;
  var byteEnd = Math.min(buf.totalSize - 1, byteStart + CHUNK_SIZE - 1);
  var expectedLen = byteEnd - byteStart + 1;

  var req = http.get(buf.sourceUrl, {
    headers: { Range: "bytes=" + byteStart + "-" + byteEnd, Connection: "close" },
  }, function (res) {
    if (buf.closed) { res.resume(); return; }
    if (res.statusCode !== 206 && res.statusCode !== 200) {
      res.resume();
      return handleFail(new Error("HTTP " + res.statusCode));
    }
    var writePos = byteStart;
    var received = 0;
    var failed = false;

    res.on("data", function (data) {
      if (buf.closed || failed) { try { res.destroy(); } catch (e) {} return; }
      var toWrite = data;
      if (received + toWrite.length > expectedLen) {
        toWrite = toWrite.subarray(0, expectedLen - received);
      }
      if (!toWrite.length) return;
      try {
        fs.writeSync(buf.fd, toWrite, 0, toWrite.length, writePos);
        writePos += toWrite.length;
        received += toWrite.length;
      } catch (wErr) {
        failed = true;
        try { res.destroy(); } catch (e) {}
        handleFail(wErr);
      }
    });

    res.on("end", function () {
      if (buf.closed || failed) return;
      var idx = buf.activeReqs.indexOf(req);
      if (idx !== -1) buf.activeReqs.splice(idx, 1);
      if (received >= expectedLen) {
        buf.states[chunkIdx] = 2;
        buf.downloadedChunks += 1;
        buf.downloadedBytes += received;
        buf.activeWorkers = Math.max(0, buf.activeWorkers - 1);
        wakeWaiters(buf, chunkIdx);
        pumpWorkers(buf);
      } else {
        handleFail(new Error("Bloque incompleto (" + received + "/" + expectedLen + ")"));
      }
    });

    res.on("error", function (err) {
      if (!failed) { failed = true; handleFail(err); }
    });
  });

  buf.activeReqs.push(req);
  var settled = false;
  function handleFail(err) {
    if (settled) return;
    settled = true;
    var idx = buf.activeReqs.indexOf(req);
    if (idx !== -1) buf.activeReqs.splice(idx, 1);
    try { req.destroy(); } catch (e) {}
    if (buf.closed) return;
    buf.retries += 1;
    if (attempt < MAX_CHUNK_RETRIES) {
      var delay = Math.min(2500, 300 * Math.pow(2, attempt));
      setTimeout(function () {
        if (!buf.closed) downloadChunk(buf, chunkIdx, attempt + 1);
      }, delay);
      return;
    }
    buf.states[chunkIdx] = 3;
    buf.activeWorkers = Math.max(0, buf.activeWorkers - 1);
    wakeWaiters(buf, chunkIdx);
    pumpWorkers(buf);
  }

  req.setTimeout(CHUNK_TIMEOUT_MS, function () {
    handleFail(new Error("Timeout bloque " + chunkIdx));
  });
  req.on("error", handleFail);
}

function pumpWorkers(buf) {
  if (!buf || buf.closed) return;
  while (buf.activeWorkers < WORKER_CONCURRENCY) {
    var nextIdx = pickNextChunk(buf);
    if (nextIdx === -1) break;
    buf.states[nextIdx] = 1;
    buf.activeWorkers += 1;
    downloadChunk(buf, nextIdx, 0);
  }
}

function handleRequest(req, res) {
  var m = /^\/buf\/([0-9a-f]+)(?:\/.*)?$/.exec((req.url || "").split("?")[0]);
  if (!m) {
    res.writeHead(404);
    return res.end("Not found");
  }
  var buf = buffers[m[1]];
  if (!buf || buf.closed) {
    res.writeHead(410);
    return res.end("Buffer expired");
  }
  buf.lastAccessAt = Date.now();
  var total = buf.totalSize;
  var start = 0;
  var end = total - 1;
  var isPartial = false;

  if (req.headers.range) {
    var rm = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range).trim());
    if (rm) {
      if (rm[1]) start = parseInt(rm[1], 10);
      if (rm[2]) end = Math.min(total - 1, parseInt(rm[2], 10));
      if (start < 0 || start > end || start >= total) {
        res.writeHead(416, { "Content-Range": "bytes */" + total });
        return res.end();
      }
      isPartial = true;
    }
  }

  var length = end - start + 1;
  var headers = {
    "Content-Type": buf.contentType || "video/mp2t",
    "Accept-Ranges": "bytes",
    "Content-Length": length,
    Connection: "close",
  };
  if (isPartial) {
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + total;
  }

  if (req.method === "HEAD") {
    res.writeHead(isPartial ? 206 : 200, headers);
    return res.end();
  }

  res.writeHead(isPartial ? 206 : 200, headers);
  if (res.socket) {
    try { res.socket.setNoDelay(true); } catch (e) {}
  }

  var pos = start;
  var aborted = false;
  var cancelWait = null;

  function onClose() {
    aborted = true;
    if (cancelWait) { try { cancelWait(); } catch (e) {} cancelWait = null; }
  }
  req.on("close", onClose);
  res.on("close", onClose);
  res.on("error", onClose);

  var readBuf = Buffer.allocUnsafe(256 * 1024);

  function pumpOut() {
    if (aborted || buf.closed || res.writableEnded) return;
    if (pos > end) {
      try { res.end(); } catch (e) {}
      return;
    }
    var chunkIdx = Math.floor(pos / CHUNK_SIZE);
    if (buf.states[chunkIdx] !== 2) {
      cancelWait = waitForChunk(buf, chunkIdx, function (err) {
        cancelWait = null;
        if (aborted || buf.closed) return;
        if (err) {
          try { res.destroy(); } catch (e) {}
          return;
        }
        pumpOut();
      });
      return;
    }

    // Priorizar el siguiente bloque para mantener flujo continuo
    if (chunkIdx + 1 < buf.chunkCount) {
      buf.priorityChunk = chunkIdx + 1;
      pumpWorkers(buf);
    }

    var chunkEndByte = Math.min(end, (chunkIdx + 1) * CHUNK_SIZE - 1);
    var toRead = Math.min(readBuf.length, chunkEndByte - pos + 1);
    var bytesRead = 0;
    try {
      bytesRead = fs.readSync(buf.fd, readBuf, 0, toRead, pos);
    } catch (rErr) {
      try { res.destroy(); } catch (e) {}
      return;
    }
    if (bytesRead <= 0) {
      try { res.end(); } catch (e) {}
      return;
    }
    pos += bytesRead;
    buf.lastAccessAt = Date.now();
    var slice = Buffer.from(readBuf.subarray(0, bytesRead));
    if (!res.write(slice)) {
      res.once("drain", pumpOut);
    } else {
      setImmediate(pumpOut);
    }
  }

  pumpOut();
}

function probeRangeSupport(sourceUrl, cb) {
  var settled = false;
  function fin(info) {
    if (settled) return;
    settled = true;
    cb(info);
  }
  var req = http.get(sourceUrl, {
    headers: { Range: "bytes=0-0", Connection: "close" },
  }, function (res) {
    var cr = String(res.headers["content-range"] || "");
    var m = /\/(\d+)$/.exec(cr);
    var total = m ? parseInt(m[1], 10) : 0;
    var ct = String(res.headers["content-type"] || "video/mp2t");
    res.resume();
    if (res.statusCode === 206 && total >= MIN_FILE_BYTES && total <= MAX_FILE_BYTES) {
      return fin({ totalSize: total, contentType: ct });
    }
    fin(null);
  });
  req.setTimeout(4500, function () {
    try { req.destroy(); } catch (e) {}
    fin(null);
  });
  req.on("error", function () { fin(null); });
}

function ensureBuffer(sourceUrl, opts, cb) {
  if (typeof opts === "function") { cb = opts; opts = {}; }
  opts = opts || {};
  if (!sourceUrl || !/^http:\/\/127\.0\.0\.1:/i.test(sourceUrl) || /\.m3u8($|\?)/i.test(sourceUrl) || opts.isLive) {
    return cb(null, { buffered: false, url: sourceUrl, id: "" });
  }
  var existingId = urlToId[sourceUrl];
  if (existingId && buffers[existingId] && !buffers[existingId].closed) {
    buffers[existingId].lastAccessAt = Date.now();
    return cb(null, {
      buffered: true,
      id: existingId,
      url: "http://127.0.0.1:" + port + "/buf/" + existingId + "/stream.bin",
      totalSize: buffers[existingId].totalSize,
    });
  }

  probeRangeSupport(sourceUrl, function (info) {
    if (!info) return cb(null, { buffered: false, url: sourceUrl, id: "" });
    ensureServer(function (sErr, srvPort) {
      if (sErr) return cb(null, { buffered: false, url: sourceUrl, id: "" });
      try {
        fs.mkdirSync(BUF_ROOT, { recursive: true });
      } catch (e) {
        return cb(null, { buffered: false, url: sourceUrl, id: "" });
      }
      var id = crypto.randomBytes(8).toString("hex");
      var filePath = path.join(BUF_ROOT, id + ".bin");
      var fd;
      try {
        fd = fs.openSync(filePath, "w+");
      } catch (e) {
        return cb(null, { buffered: false, url: sourceUrl, id: "" });
      }
      var chunkCount = Math.ceil(info.totalSize / CHUNK_SIZE);
      var buf = {
        id: id,
        sourceUrl: sourceUrl,
        filePath: filePath,
        fd: fd,
        totalSize: info.totalSize,
        contentType: info.contentType,
        chunkCount: chunkCount,
        states: new Uint8Array(chunkCount),
        priorityChunk: 0,
        activeWorkers: 0,
        activeReqs: [],
        waiters: [],
        downloadedChunks: 0,
        downloadedBytes: 0,
        retries: 0,
        createdAt: Date.now(),
        lastAccessAt: Date.now(),
        closed: false,
      };
      buffers[id] = buf;
      urlToId[sourceUrl] = id;
      pumpWorkers(buf);

      // Mantener como máximo 3 búferes simultáneos (activo + precarga siguiente episodio + margen)
      var allIds = Object.keys(buffers);
      if (allIds.length > 3) {
        allIds.sort(function (a, b) { return buffers[a].lastAccessAt - buffers[b].lastAccessAt; });
        stopBuffer(allIds[0]);
      }

      cb(null, {
        buffered: true,
        id: id,
        url: "http://127.0.0.1:" + srvPort + "/buf/" + id + "/stream.bin",
        totalSize: info.totalSize,
      });
    });
  });
}

function stopBuffer(id) {
  var buf = buffers[id];
  if (!buf) return;
  buf.closed = true;
  delete buffers[id];
  if (urlToId[buf.sourceUrl] === id) delete urlToId[buf.sourceUrl];
  buf.activeReqs.slice().forEach(function (r) {
    try { r.destroy(); } catch (e) {}
  });
  buf.activeReqs = [];
  wakeWaiters(buf, -1);
  try { fs.closeSync(buf.fd); } catch (e) {}
  try { if (fs.existsSync(buf.filePath)) fs.unlinkSync(buf.filePath); } catch (e) {}
}

function pruneIdle() {
  var now = Date.now();
  Object.keys(buffers).forEach(function (id) {
    var b = buffers[id];
    if (b && now - b.lastAccessAt > IDLE_TTL_MS) {
      stopBuffer(id);
    }
  });
}

function shutdownAll() {
  Object.keys(buffers).forEach(stopBuffer);
  rmDirSafe(BUF_ROOT);
  if (server) {
    try { server.close(); } catch (e) {}
    server = null;
    port = 0;
  }
}

function getStats() {
  return Object.keys(buffers).map(function (id) {
    var b = buffers[id];
    return {
      id: id,
      totalMB: Math.round((b.totalSize / 1048576) * 10) / 10,
      downloadedMB: Math.round((b.downloadedBytes / 1048576) * 10) / 10,
      pct: b.chunkCount > 0 ? Math.round((b.downloadedChunks / b.chunkCount) * 100) : 0,
      activeWorkers: b.activeWorkers,
      retries: b.retries,
      complete: b.downloadedChunks >= b.chunkCount,
    };
  });
}

module.exports = {
  ensureBuffer: ensureBuffer,
  stopBuffer: stopBuffer,
  pruneIdle: pruneIdle,
  shutdownAll: shutdownAll,
  getStats: getStats,
};
