"use strict";

/**
 * Motor profesional de Streaming y Transcodificación para JellyTV:
 *  - Inspección rápida con ffprobe (códec real, 10-bit, resolución, duración, pistas de audio)
 *  - Motor HLS unificado (Direct Copy H.264 / VA-API HW H.264 / CPU libx264) con escritura atómica
 *    (+temp_file), Content-Length exacto, HTTP Range y HEAD para Web (hls.js), Google TV y Roku
 *  - Motor MPEG-TS optimizado para Samsung Smart TV / DLNA
 *  - Fallback fMP4 progresivo para navegadores sin MSE
 */

var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var spawn = require("child_process").spawn;

var FFMPEG_BIN = fs.existsSync(path.join(__dirname, "ffmpeg"))
  ? path.join(__dirname, "ffmpeg")
  : "/usr/bin/ffmpeg";
var FFPROBE_BIN = fs.existsSync("/usr/bin/ffprobe") ? "/usr/bin/ffprobe" : "ffprobe";
var HAS_VAAPI = fs.existsSync("/dev/dri/renderD128");
var HAS_FFPROBE = fs.existsSync("/usr/bin/ffprobe") || fs.existsSync("/usr/local/bin/ffprobe");

var HLS_ROOT = "/tmp/jellytv-hls";
var DLNA_FEATURES = "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000";

var probeCache = {};
var PROBE_TTL = 20 * 60 * 1000;

var hlsSessions = {}; // hlsId -> session
var ownerToHls = {};  // ownerKey ("web:<sid>" | "cast") -> hlsId
var pendingOwnerHls = {}; // ownerKey -> { abort: fn }
var activeWebMp4 = {}; // sid -> ChildProcess
var activeDlnaFf = null;

function rmDirSafe(dirPath) {
  try {
    if (dirPath && fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch (e) {}
}

// Limpiar restos HLS al iniciar
rmDirSafe(HLS_ROOT);

function langLabel(code) {
  var c = String(code || "").toLowerCase().trim();
  if (/^(es|spa|esp)(?:[-_ ]?(419|lat|latam|la|mx))?$/.test(c)) return "Español (" + code + ")";
  if (/^(es|spa|esp)[-_ ]?(es|cast)/.test(c)) return "Español España (" + code + ")";
  if (/^(en|eng|ing)/.test(c)) return "Inglés (" + code + ")";
  if (/^(pt|por|bra)/.test(c)) return "Portugués (" + code + ")";
  if (/^(fr|fre|fra)/.test(c)) return "Francés (" + code + ")";
  if (/^(ja|jpn)/.test(c)) return "Japonés (" + code + ")";
  if (/^(ko|kor)/.test(c)) return "Coreano (" + code + ")";
  if (/^(it|ita)/.test(c)) return "Italiano (" + code + ")";
  if (/^(de|ger|deu)/.test(c)) return "Alemán (" + code + ")";
  if (!c || c === "und") return "Audio Principal";
  return String(code).toUpperCase();
}

function langFamily(code) {
  var c = String(code || "").toLowerCase().trim();
  if (/^(es|spa|esp)/.test(c)) return "es";
  if (/^(en|eng|ing)/.test(c)) return "en";
  if (/^(pt|por|bra)/.test(c)) return "pt";
  return c.slice(0, 2);
}

function parseAudioTracksString(audioStr) {
  var parts = String(audioStr || "").split(/[,\/]/).map(function (x) { return x.trim(); }).filter(Boolean);
  if (!parts.length) return [{ index: 0, code: "default", label: "Audio Principal" }];
  return parts.map(function (code, idx) {
    return { index: idx, code: code, label: langLabel(code) };
  });
}

function pickPreferredAudio(tracks, preferredCode) {
  if (!Array.isArray(tracks) || !tracks.length) return 0;
  if (preferredCode) {
    var fam = langFamily(preferredCode);
    for (var p = 0; p < tracks.length; p++) {
      if (langFamily(tracks[p].code) === fam) return p;
    }
  }
  for (var i = 0; i < tracks.length; i++) {
    if (/^(es|spa|esp)/i.test(tracks[i].code) || /espa[ñn]ol|latino/i.test(tracks[i].label || "")) return i;
  }
  return 0;
}

function pickMatchingSubtitle(subs, preferredLang) {
  if (!preferredLang || !subs || !subs.length) return -1;
  var fam = langFamily(preferredLang);
  for (var i = 0; i < subs.length; i++) {
    if (langFamily(subs[i].lang) === fam) return i;
  }
  return 0;
}

// ============================================================================
// 1. FFPROBE RÁPIDO (detecta códecs reales, 10-bit, resolución y pistas audio)
// ============================================================================
function probeStream(inputUrl, cb) {
  if (!HAS_FFPROBE || !inputUrl) return cb(null, null);
  var cached = probeCache[inputUrl];
  if (cached && Date.now() - cached.at < PROBE_TTL) {
    return process.nextTick(function () { cb(null, cached.info); });
  }

  var args = [
    "-v", "quiet",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    "-probesize", "1500K",
    "-analyzeduration", "1500000",
  ];
  if (/^https?:\/\//i.test(inputUrl)) {
    args.push("-rw_timeout", "6000000");
    if (/^https:/i.test(inputUrl)) args.push("-tls_verify", "0");
  }
  args.push(inputUrl);

  var settled = false;
  var out = "";
  var proc;
  function fin(info) {
    if (settled) return;
    settled = true;
    if (info) probeCache[inputUrl] = { at: Date.now(), info: info };
    cb(null, info || null);
  }

  try {
    proc = spawn(FFPROBE_BIN, args, { stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    return fin(null);
  }

  var timer = setTimeout(function () {
    try { proc.kill("SIGKILL"); } catch (e) {}
    fin(null);
  }, 4800);

  proc.stdout.on("data", function (c) {
    if (out.length < 262144) out += c.toString("utf8");
  });
  proc.on("error", function () { clearTimeout(timer); fin(null); });
  proc.on("close", function () {
    clearTimeout(timer);
    if (!out) return fin(null);
    try {
      var parsed = JSON.parse(out);
      var streams = Array.isArray(parsed.streams) ? parsed.streams : [];
      var v = streams.find(function (s) { return s.codec_type === "video"; }) || null;
      var audios = streams
        .filter(function (s) { return s.codec_type === "audio"; })
        .map(function (a, idx) {
          var tags = a.tags || {};
          var lang = tags.language || tags.LANGUAGE || "";
          var title = tags.title || tags.handler_name || "";
          var ch = a.channels >= 6 ? " 5.1" : a.channels === 2 ? " 2.0" : "";
          var baseLabel = title && !/^soundhandler$/i.test(title)
            ? title
            : langLabel(lang || ("Pista " + (idx + 1)));
          return {
            index: idx,
            code: lang || ("a" + idx),
            codec: a.codec_name || "",
            channels: a.channels || 2,
            label: baseLabel + ch,
          };
        });
      var fmtDur = parsed.format && Number(parsed.format.duration);
      var vDur = v && Number(v.duration);
      var duration = fmtDur > 0 && isFinite(fmtDur) ? Math.floor(fmtDur) : (vDur > 0 && isFinite(vDur) ? Math.floor(vDur) : 0);
      var pixFmt = String((v && v.pix_fmt) || "");
      var info = {
        videoCodec: String((v && v.codec_name) || "").toLowerCase(),
        pixFmt: pixFmt,
        is10Bit: /10le|10be|p010|12le/i.test(pixFmt),
        width: (v && Number(v.width)) || 0,
        height: (v && Number(v.height)) || 0,
        duration: duration,
        audioTracks: audios,
      };
      fin(info);
    } catch (e) {
      fin(null);
    }
  });
}

function canDirectCopy(entry, maxHeight) {
  if (maxHeight && Number(maxHeight) > 0) {
    if (!entry.height || entry.height > Number(maxHeight)) return false;
  }
  if (entry.is10Bit) return false;
  if (entry.videoCodec) {
    return entry.videoCodec === "h264";
  }
  return !entry.isHevc;
}

function buildPlans(entry, opts) {
  var maxHeight = Number(opts && opts.maxHeight) || 0;
  var forceTranscode = !!(opts && opts.forceTranscode);
  var allowCopy = !forceTranscode && canDirectCopy(entry, maxHeight);
  var plans = [];
  if (allowCopy) plans.push({ transcode: false, useVaapi: false, maxHeight: 0 });
  if (HAS_VAAPI) plans.push({ transcode: true, useVaapi: true, maxHeight: maxHeight });
  plans.push({ transcode: true, useVaapi: false, maxHeight: maxHeight });
  return plans;
}

function pushCommonInputArgs(args, inputUrl, opts) {
  args.push(
    "-hide_banner",
    "-loglevel", "warning",
    "-nostdin",
    "-fflags", "+genpts+discardcorrupt",
    "-probesize", "1500K",
    "-analyzeduration", "1500000"
  );
  if (/^https?:\/\//i.test(inputUrl)) {
    args.push("-rw_timeout", "15000000");
    args.push("-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "4");
    if (/^https:/i.test(inputUrl)) args.push("-tls_verify", "0");
  }
  if (opts.useVaapi) {
    args.push("-vaapi_device", "/dev/dri/renderD128");
  }
  if (opts.start > 0) {
    args.push("-ss", String(opts.start));
  }
  args.push("-i", inputUrl);
  args.push("-map", "0:v:0", "-map", "0:a:" + Math.max(0, opts.audio || 0) + "?");
}

var HLS_SEGMENT_SECONDS = 4;

function resolveVideoBitrate(effectiveHeight) {
  var h = Number(effectiveHeight) || 0;
  if (h > 0 && h <= 480) return { bitrate: "1200k", maxrate: "1800k", bufsize: "3600k" };
  if (h > 0 && h <= 720) return { bitrate: "2600k", maxrate: "3800k", bufsize: "7600k" };
  return { bitrate: "4500k", maxrate: "6500k", bufsize: "13000k" };
}

function pushVideoEncodeArgs(args, plan, forTsOrHls, entry) {
  if (!plan.transcode) {
    args.push("-c:v", "copy");
    if (forTsOrHls) {
      // Asegura Annex-B limpio cuando el origen viene en MP4/MKV AVCC
      args.push("-bsf:v", "h264_mp4toannexb");
    }
    return;
  }
  var maxH = Number(plan.maxHeight) || 0;
  var effectiveH = maxH > 0 ? maxH : (entry && Number(entry.height)) || 0;
  var br = resolveVideoBitrate(effectiveH);
  var keyframeExpr = "expr:gte(t,n_forced*" + HLS_SEGMENT_SECONDS + ")";
  if (plan.useVaapi) {
    var vf = maxH > 0
      ? "format=nv12,hwupload,scale_vaapi=w=-2:h=" + maxH
      : "format=nv12,hwupload";
    args.push(
      "-vf", vf,
      "-c:v", "h264_vaapi",
      "-profile:v", "main",
      "-level", "41",
      "-rc_mode", "VBR",
      "-b:v", br.bitrate,
      "-maxrate", br.maxrate,
      "-bufsize", br.bufsize,
      "-bf", "0",
      "-g", "240",
      "-idr_interval", "0"
    );
    if (forTsOrHls) args.push("-force_key_frames", keyframeExpr);
  } else {
    if (maxH > 0) {
      args.push("-vf", "scale=-2:" + maxH + ",format=yuv420p");
    } else {
      args.push("-pix_fmt", "yuv420p");
    }
    args.push(
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-crf", "22",
      "-maxrate", br.maxrate,
      "-bufsize", br.bufsize,
      "-profile:v", "high",
      "-level", "4.1",
      "-g", "240",
      "-keyint_min", "48",
      "-sc_threshold", "0"
    );
    if (forTsOrHls) args.push("-force_key_frames", keyframeExpr);
  }
}

function pushAudioEncodeArgs(args) {
  args.push(
    "-af", "aresample=async=1:min_hard_comp=0.100000:first_pts=0",
    "-c:a", "aac",
    "-ac", "2",
    "-b:a", "192k",
    "-ar", "48000",
    "-max_muxing_queue_size", "2048"
  );
}

// ============================================================================
// 2. MOTOR HLS UNIFICADO (Web hls.js + Google TV + Roku)
// ============================================================================
function stopHlsSession(hlsId) {
  var sess = hlsSessions[hlsId];
  if (!sess) return;
  delete hlsSessions[hlsId];
  if (sess.ownerKey && ownerToHls[sess.ownerKey] === hlsId) {
    delete ownerToHls[sess.ownerKey];
  }
  if (sess.ff) {
    try { sess.ff.kill("SIGKILL"); } catch (e) {}
    sess.ff = null;
  }
  rmDirSafe(sess.hlsDir);
}

function stopOwnerHls(ownerKey) {
  if (!ownerKey) return;
  var pending = pendingOwnerHls[ownerKey];
  if (pending) {
    delete pendingOwnerHls[ownerKey];
    try { pending.abort(); } catch (e) {}
  }
  var existingId = ownerToHls[ownerKey];
  if (existingId) stopHlsSession(existingId);
}

function getTranscodedDuration(hlsId) {
  var sess = hlsSessions[hlsId];
  if (!sess || !sess.hlsDir) return 0;
  try {
    var txt = fs.readFileSync(path.join(sess.hlsDir, "index.m3u8"), "utf8");
    var total = 0;
    var re = /#EXTINF:([0-9.]+)/g;
    var m;
    while ((m = re.exec(txt)) !== null) {
      total += parseFloat(m[1]) || 0;
    }
    return Math.floor(total);
  } catch (e) {
    return 0;
  }
}

function startHlsSession(entry, opts, cb) {
  var ownerKey = opts.ownerKey || "";
  if (ownerKey) stopOwnerHls(ownerKey);

  var hlsId = crypto.randomBytes(8).toString("hex");
  var outDir = path.join(HLS_ROOT, hlsId);
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch (e) {
    return cb(e);
  }

  var plans = buildPlans(entry, opts);
  var aborted = false;
  var cbCalled = false;
  var activeFf = null;
  var activePollTimer = null;

  function finishCb(err, sess) {
    if (cbCalled) return;
    cbCalled = true;
    if (ownerKey && pendingOwnerHls[ownerKey] === pendingHandle) {
      delete pendingOwnerHls[ownerKey];
    }
    cb(err, sess);
  }

  var pendingHandle = {
    abort: function () {
      if (aborted) return;
      aborted = true;
      if (activePollTimer) { clearInterval(activePollTimer); activePollTimer = null; }
      if (activeFf) { try { activeFf.kill("SIGKILL"); } catch (e) {} activeFf = null; }
      rmDirSafe(outDir);
      finishCb(new Error("Sesión cancelada"));
    },
  };
  if (ownerKey) pendingOwnerHls[ownerKey] = pendingHandle;

  function tryPlan(idx) {
    if (aborted) {
      rmDirSafe(outDir);
      return finishCb(new Error("Sesión cancelada"));
    }
    if (idx >= plans.length) {
      rmDirSafe(outDir);
      return finishCb(new Error("No se pudo iniciar la transmisión HLS"));
    }
    var plan = plans[idx];
    var m3u8Path = path.join(outDir, "index.m3u8");
    var args = [];
    pushCommonInputArgs(args, entry.proxyPath, {
      useVaapi: plan.useVaapi,
      start: opts.start || 0,
      audio: opts.audio || 0,
    });
    pushVideoEncodeArgs(args, plan, true, entry);
    pushAudioEncodeArgs(args);
    args.push(
      "-f", "hls",
      "-hls_time", String(HLS_SEGMENT_SECONDS),
      "-hls_list_size", "0",
      "-hls_playlist_type", "event",
      "-hls_flags", "independent_segments+temp_file",
      "-muxdelay", "0",
      "-muxpreload", "0",
      "-hls_segment_filename", path.join(outDir, "seg_%05d.ts"),
      m3u8Path
    );

    var modeLabel = plan.transcode
      ? (plan.useVaapi ? "VA-API H.264" : "CPU H.264") + (plan.maxHeight ? " " + plan.maxHeight + "p" : "")
      : "Direct Copy";
    console.log("[hls] " + modeLabel + " id=" + hlsId + " owner=" + (ownerKey || "anon") +
      " audio=" + (opts.audio || 0) + (opts.start > 0 ? " start=" + opts.start + "s" : ""));

    var ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "ignore", "pipe"] });
    activeFf = ff;
    var settled = false;
    var firstSegAt = 0;
    var deadline = Date.now() + 22000;

    function resolveReadySession(endedCleanly) {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      if (activePollTimer === pollTimer) activePollTimer = null;
      if (aborted) {
        try { ff.kill("SIGKILL"); } catch (e) {}
        rmDirSafe(outDir);
        return finishCb(new Error("Sesión cancelada"));
      }
      var sess = {
        hlsId: hlsId,
        ownerKey: ownerKey,
        hlsDir: outDir,
        ff: endedCleanly ? null : ff,
        modeLabel: modeLabel,
        startOffset: opts.start || 0,
        createdAt: Date.now(),
        lastAccessAt: Date.now(),
        endedCleanly: !!endedCleanly,
      };
      hlsSessions[hlsId] = sess;
      if (ownerKey) ownerToHls[ownerKey] = hlsId;
      if (endedCleanly && typeof opts.onEndedCleanly === "function") opts.onEndedCleanly(hlsId);
      return finishCb(null, sess);
    }

    ff.stderr.on("data", function (c) {
      var line = String(c || "").trim();
      if (line && !/deprecated pixel format|Skipping NAL unit/i.test(line)) {
        console.log("[hls/ff]", line.slice(0, 200));
      }
    });

    var pollTimer = setInterval(function () {
      if (settled || aborted) return;
      try {
        if (fs.existsSync(m3u8Path)) {
          var content = fs.readFileSync(m3u8Path, "utf8");
          if (/seg_00000\.ts/.test(content)) {
            if (!firstSegAt) firstSegAt = Date.now();
            // Esperar 2 segmentos (~8s) para que Google TV no arranque seco; tope 2.5s extra si el origen va lento
            if (/seg_00001\.ts/.test(content) || /#EXT-X-ENDLIST/.test(content) || Date.now() - firstSegAt > 2500) {
              return resolveReadySession(/#EXT-X-ENDLIST/.test(content));
            }
          }
        }
      } catch (e) {}
      if (Date.now() > deadline) {
        settled = true;
        clearInterval(pollTimer);
        if (activePollTimer === pollTimer) activePollTimer = null;
        try { ff.kill("SIGKILL"); } catch (e) {}
        if (activeFf === ff) activeFf = null;
        if (aborted) {
          rmDirSafe(outDir);
          return finishCb(new Error("Sesión cancelada"));
        }
        // Limpiar cualquier segmento parcial antes del siguiente plan
        rmDirSafe(outDir);
        try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
        tryPlan(idx + 1);
      }
    }, 180);
    activePollTimer = pollTimer;

    ff.on("error", function () {
      if (!settled) {
        settled = true;
        clearInterval(pollTimer);
        if (activePollTimer === pollTimer) activePollTimer = null;
        if (activeFf === ff) activeFf = null;
        if (aborted) return finishCb(new Error("Sesión cancelada"));
        tryPlan(idx + 1);
      }
    });

    ff.on("close", function (code) {
      if (activeFf === ff) activeFf = null;
      if (settled) {
        if (hlsSessions[hlsId]) {
          hlsSessions[hlsId].ff = null;
          if (code === 0) {
            hlsSessions[hlsId].endedCleanly = true;
            if (typeof opts.onEndedCleanly === "function") opts.onEndedCleanly(hlsId);
          }
        }
        return;
      }
      if (code === 0 && !aborted && firstSegAt > 0) {
        return resolveReadySession(true);
      }
      settled = true;
      clearInterval(pollTimer);
      if (activePollTimer === pollTimer) activePollTimer = null;
      if (aborted) {
        rmDirSafe(outDir);
        return finishCb(new Error("Sesión cancelada"));
      }
      rmDirSafe(outDir);
      try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
      tryPlan(idx + 1);
    });
  }

  tryPlan(0);
}

function serveHlsFile(hlsId, filename, req, res) {
  var hRootResolved = path.resolve(HLS_ROOT);
  var hFile = path.resolve(hRootResolved, hlsId, filename);
  if (hFile.indexOf(hRootResolved + path.sep) !== 0) {
    res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
    return res.end("Not found");
  }
  if (hlsSessions[hlsId]) {
    hlsSessions[hlsId].lastAccessAt = Date.now();
  }

  var isM3u8 = /\.m3u8$/i.test(filename);
  var contentType = isM3u8 ? "application/vnd.apple.mpegurl; charset=utf-8" : "video/mp2t";
  var cacheControl = isM3u8 ? "no-cache, no-store" : "public, max-age=3600";

  fs.stat(hFile, function (err, stat) {
    if (err || !stat || !stat.isFile()) {
      res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
      return res.end("Segment not found");
    }

    var baseHeaders = {
      "Content-Type": contentType,
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "*",
      "Accept-Ranges": "bytes",
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    };

    if (req.method === "HEAD") {
      baseHeaders["Content-Length"] = stat.size;
      res.writeHead(200, baseHeaders);
      return res.end();
    }

    // Soporte HTTP Range para Roku, Chromecast y hls.js
    var rangeHeader = req.headers && req.headers.range;
    if (rangeHeader && !isM3u8) {
      var m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      if (m) {
        var start = m[1] ? parseInt(m[1], 10) : 0;
        var end = m[2] ? Math.min(stat.size - 1, parseInt(m[2], 10)) : stat.size - 1;
        if (start >= 0 && start <= end && end < stat.size) {
          baseHeaders["Content-Range"] = "bytes " + start + "-" + end + "/" + stat.size;
          baseHeaders["Content-Length"] = end - start + 1;
          res.writeHead(206, baseHeaders);
          return fs.createReadStream(hFile, { start: start, end: end }).pipe(res);
        }
      }
    }

    if (isM3u8) {
      // Leer playlist completo en memoria para Content-Length exacto y entrega atómica
      return fs.readFile(hFile, function (rErr, buf) {
        if (rErr) {
          res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
          return res.end("Playlist not found");
        }
        baseHeaders["Content-Length"] = buf.length;
        res.writeHead(200, baseHeaders);
        res.end(buf);
      });
    }

    baseHeaders["Content-Length"] = stat.size;
    res.writeHead(200, baseHeaders);
    fs.createReadStream(hFile).pipe(res);
  });
}

// ============================================================================
// 3. MOTOR SAMSUNG DLNA MPEG-TS
// ============================================================================
function killActiveDlnaFf() {
  if (activeDlnaFf) {
    try { activeDlnaFf.kill("SIGKILL"); } catch (e) {}
    activeDlnaFf = null;
  }
}

function streamDlnaTs(entry, req, res, callbacks) {
  callbacks = callbacks || {};
  var headers = {
    "Content-Type": "video/mpeg",
    "Accept-Ranges": "none",
    "Cache-Control": "no-cache, no-store",
    "Access-Control-Allow-Origin": "*",
    "transferMode.dlna.org": "Streaming",
    "contentFeatures.dlna.org": DLNA_FEATURES,
    Connection: "close",
  };
  if (entry.subtitleUrl) {
    headers["CaptionInfo.sec"] = entry.subtitleUrl;
  }
  if (req.method === "HEAD") {
    res.writeHead(200, headers);
    return res.end();
  }

  killActiveDlnaFf();
  var plans = buildPlans(entry, { maxHeight: entry.maxHeight || 0 });
  var closed = false;
  var currentFf = null;
  function killOwnDlna() {
    if (currentFf) {
      try { currentFf.kill("SIGKILL"); } catch (e) {}
      if (activeDlnaFf === currentFf) activeDlnaFf = null;
      currentFf = null;
    }
  }
  res.on("close", function () {
    if (!res.writableFinished) {
      closed = true;
      killOwnDlna();
    }
  });

  function tryPlan(idx) {
    if (closed || res.writableEnded) return;
    if (idx >= plans.length) {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      return res.end("Error streaming DLNA");
    }
    var plan = plans[idx];
    var modeLabel = plan.transcode ? (plan.useVaapi ? "VA-API H.264" : "CPU H.264") : "Direct Copy";
    console.log("[dlna-ts] " + modeLabel + " audio=" + (entry.audio || 0) + (entry.start > 0 ? " start=" + entry.start + "s" : ""));
    if (callbacks.onMode) callbacks.onMode(modeLabel);

    var args = [];
    pushCommonInputArgs(args, entry.proxyPath, {
      useVaapi: plan.useVaapi,
      start: entry.start || 0,
      audio: entry.audio || 0,
    });
    pushVideoEncodeArgs(args, plan, true, entry);
    pushAudioEncodeArgs(args);
    args.push("-flush_packets", "1", "-mpegts_flags", "+resend_headers", "-f", "mpegts", "pipe:1");

    var ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });
    currentFf = ff;
    activeDlnaFf = ff;

    var sentBytes = false;
    var retried = false;
    var startTimer = setTimeout(function () {
      if (!sentBytes && !closed) {
        try { ff.kill("SIGKILL"); } catch (e) {}
      }
    }, 18000);

    ff.stderr.on("data", function (c) {
      var line = String(c || "").trim();
      if (line && !/deprecated pixel format|Skipping NAL unit/i.test(line)) {
        console.log("[dlna-ts/ff]", line.slice(0, 200));
      }
    });

    ff.stdout.on("data", function (chunk) {
      if (closed) return;
      if (!sentBytes) {
        sentBytes = true;
        clearTimeout(startTimer);
        res.writeHead(200, headers);
      }
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once("drain", function () { try { ff.stdout.resume(); } catch (e) {} });
      }
    });

    ff.on("error", function () {
      clearTimeout(startTimer);
      if (activeDlnaFf === ff) activeDlnaFf = null;
      if (!sentBytes && !retried && !closed) { retried = true; return tryPlan(idx + 1); }
      if (!res.writableEnded) res.end();
    });

    ff.on("close", function (code) {
      clearTimeout(startTimer);
      if (activeDlnaFf === ff) activeDlnaFf = null;
      if (code === 0 && sentBytes && callbacks.onEndedCleanly) callbacks.onEndedCleanly();
      if (!sentBytes && !retried && !closed && idx + 1 < plans.length) { retried = true; return tryPlan(idx + 1); }
      if (!sentBytes && !res.headersSent && !closed) res.writeHead(502, { "Content-Type": "text/plain" });
      if (!res.writableEnded) res.end();
    });
  }

  tryPlan(0);
}

// ============================================================================
// 4. FALLBACK WEB fMP4 (para navegadores sin MSE / hls.js)
// ============================================================================
function killWebMp4(sid) {
  var key = String(sid || "default");
  var old = activeWebMp4[key];
  if (old) {
    try { old.kill("SIGKILL"); } catch (e) {}
    delete activeWebMp4[key];
  }
}

function streamWebMp4(entry, opts, req, res) {
  var sid = opts.sid || "default";
  killWebMp4(sid);
  var plans = buildPlans(entry, {
    maxHeight: opts.maxHeight || 0,
    forceTranscode: !!opts.forceTranscode,
  });

  var closed = false;
  var currentFf = null;
  function killOwnMp4() {
    if (currentFf) {
      try { currentFf.kill("SIGKILL"); } catch (e) {}
      if (activeWebMp4[sid] === currentFf) delete activeWebMp4[sid];
      currentFf = null;
    }
  }
  res.on("close", function () {
    if (!res.writableFinished) {
      closed = true;
      killOwnMp4();
    }
  });

  function tryPlan(idx) {
    if (closed || res.writableEnded) return;
    if (idx >= plans.length) {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" });
      return res.end("No se pudo iniciar la reproducción de video.");
    }
    var plan = plans[idx];
    var args = [];
    pushCommonInputArgs(args, entry.proxyPath, {
      useVaapi: plan.useVaapi,
      start: opts.start || 0,
      audio: opts.audio || 0,
    });
    pushVideoEncodeArgs(args, plan, false, entry);
    pushAudioEncodeArgs(args);
    args.push(
      "-avoid_negative_ts", "make_zero",
      "-flush_packets", "1",
      "-movflags", "frag_keyframe+empty_moov+default_base_moof",
      "-f", "mp4",
      "pipe:1"
    );

    var ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });
    currentFf = ff;
    activeWebMp4[sid] = ff;
    var sentBytes = false;
    var retried = false;
    var startTimer = setTimeout(function () {
      if (!sentBytes && !closed) { try { ff.kill("SIGKILL"); } catch (e) {} }
    }, 18000);

    ff.stdout.on("data", function (chunk) {
      if (closed) return;
      if (!sentBytes) {
        sentBytes = true;
        clearTimeout(startTimer);
        res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Cache-Control": "no-cache, no-store",
          "Accept-Ranges": "none",
          "Access-Control-Allow-Origin": "*",
          Connection: "close",
        });
      }
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once("drain", function () { try { ff.stdout.resume(); } catch (e) {} });
      }
    });

    ff.on("error", function () {
      clearTimeout(startTimer);
      if (activeWebMp4[sid] === ff) delete activeWebMp4[sid];
      if (!sentBytes && !retried && !closed) { retried = true; return tryPlan(idx + 1); }
      if (!res.writableEnded) res.end();
    });

    ff.on("close", function () {
      clearTimeout(startTimer);
      if (activeWebMp4[sid] === ff) delete activeWebMp4[sid];
      if (!sentBytes && !retried && !closed && idx + 1 < plans.length) { retried = true; return tryPlan(idx + 1); }
      if (!sentBytes && !res.headersSent && !closed) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" });
      if (!res.writableEnded) res.end();
    });
  }

  tryPlan(0);
}

// ============================================================================
// 5. SUBTÍTULOS (SRT <-> WebVTT con desplazamiento exacto)
// ============================================================================
function parseSrtTime(ts) {
  var m = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(String(ts || "").trim());
  if (!m) return null;
  var ms = m[4].length === 1 ? Number(m[4]) * 100 : m[4].length === 2 ? Number(m[4]) * 10 : Number(m[4]);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + ms / 1000;
}

function formatVttTime(sec) {
  var s = Math.max(0, sec);
  var hh = Math.floor(s / 3600);
  var mm = Math.floor((s % 3600) / 60);
  var ss = Math.floor(s % 60);
  var ms = Math.round((s - Math.floor(s)) * 1000);
  if (ms >= 1000) { ms = 0; ss++; }
  return (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm + ":" + (ss < 10 ? "0" : "") + ss + "." + String(ms).padStart(3, "0");
}

function convertToWebVtt(rawText, offsetSec) {
  var text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  var offset = Math.max(0, Number(offsetSec) || 0);
  var blocks = text.replace(/^WEBVTT[^\n]*\n*/i, "").split(/\n{2,}/);
  var out = ["WEBVTT", ""];
  for (var i = 0; i < blocks.length; i++) {
    var lines = blocks[i].split("\n").map(function (l) { return l.trimRight(); }).filter(function (l) { return l !== ""; });
    if (!lines.length) continue;
    var timeLineIdx = -1;
    for (var j = 0; j < Math.min(2, lines.length); j++) {
      if (lines[j].indexOf("-->") !== -1) { timeLineIdx = j; break; }
    }
    if (timeLineIdx === -1) continue;
    var parts = lines[timeLineIdx].split(/\s*-->\s*/);
    if (parts.length < 2) continue;
    var startT = parseSrtTime(parts[0]);
    var endT = parseSrtTime(parts[1].split(/\s+/)[0]);
    if (startT === null || endT === null || endT <= offset) continue;
    var adjStart = Math.max(0, startT - offset);
    var adjEnd = Math.max(adjStart + 0.2, endT - offset);
    var cueLines = lines.slice(timeLineIdx + 1);
    if (!cueLines.length) continue;
    out.push(formatVttTime(adjStart) + " --> " + formatVttTime(adjEnd));
    out.push(cueLines.join("\n"));
    out.push("");
  }
  return out.join("\n");
}

function convertToShiftedSrt(rawText, offsetSec) {
  var text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  var offset = Math.max(0, Number(offsetSec) || 0);
  var blocks = text.replace(/^WEBVTT[^\n]*\n*/i, "").split(/\n{2,}/);
  var out = [];
  var seq = 1;
  for (var i = 0; i < blocks.length; i++) {
    var lines = blocks[i].split("\n").map(function (l) { return l.trimRight(); }).filter(function (l) { return l !== ""; });
    if (!lines.length) continue;
    var timeLineIdx = -1;
    for (var j = 0; j < Math.min(2, lines.length); j++) {
      if (lines[j].indexOf("-->") !== -1) { timeLineIdx = j; break; }
    }
    if (timeLineIdx === -1) continue;
    var parts = lines[timeLineIdx].split(/\s*-->\s*/);
    if (parts.length < 2) continue;
    var startT = parseSrtTime(parts[0]);
    var endT = parseSrtTime(parts[1].split(/\s+/)[0]);
    if (startT === null || endT === null || endT <= offset) continue;
    var adjStart = Math.max(0, startT - offset);
    var adjEnd = Math.max(adjStart + 0.2, endT - offset);
    var cueLines = lines.slice(timeLineIdx + 1);
    if (!cueLines.length) continue;
    out.push(String(seq++));
    out.push(formatVttTime(adjStart).replace(".", ",") + " --> " + formatVttTime(adjEnd).replace(".", ","));
    out.push(cueLines.join("\n"));
    out.push("");
  }
  return out.join("\r\n");
}

// ============================================================================
// 6. LIMPIEZA Y APAGADO SEGURO
// ============================================================================
function pruneIdleSessions() {
  var now = Date.now();
  // Limpiar sesiones HLS web inactivas (> 3.5 min sin peticiones de segmentos)
  Object.keys(hlsSessions).forEach(function (id) {
    var s = hlsSessions[id];
    if (!s) return;
    if (s.ownerKey && s.ownerKey.indexOf("web:") === 0 && now - s.lastAccessAt > 210000) {
      console.log("[hls] liberando sesión web inactiva:", id);
      stopHlsSession(id);
    }
  });
  Object.keys(probeCache).forEach(function (k) {
    if (now - probeCache[k].at > PROBE_TTL) delete probeCache[k];
  });
}

function shutdownAll() {
  Object.keys(pendingOwnerHls).forEach(function (k) {
    var p = pendingOwnerHls[k];
    delete pendingOwnerHls[k];
    try { p.abort(); } catch (e) {}
  });
  Object.keys(hlsSessions).forEach(stopHlsSession);
  Object.keys(activeWebMp4).forEach(killWebMp4);
  killActiveDlnaFf();
  rmDirSafe(HLS_ROOT);
}

module.exports = {
  HAS_VAAPI: HAS_VAAPI,
  HAS_FFPROBE: HAS_FFPROBE,
  langLabel: langLabel,
  langFamily: langFamily,
  parseAudioTracksString: parseAudioTracksString,
  pickPreferredAudio: pickPreferredAudio,
  pickMatchingSubtitle: pickMatchingSubtitle,
  probeStream: probeStream,
  canDirectCopy: canDirectCopy,
  startHlsSession: startHlsSession,
  stopHlsSession: stopHlsSession,
  stopOwnerHls: stopOwnerHls,
  getTranscodedDuration: getTranscodedDuration,
  serveHlsFile: serveHlsFile,
  streamDlnaTs: streamDlnaTs,
  killActiveDlnaFf: killActiveDlnaFf,
  streamWebMp4: streamWebMp4,
  killWebMp4: killWebMp4,
  convertToWebVtt: convertToWebVtt,
  convertToShiftedSrt: convertToShiftedSrt,
  pruneIdleSessions: pruneIdleSessions,
  shutdownAll: shutdownAll,
  getStats: function () {
    return {
      activeHls: Object.keys(hlsSessions).length,
      activeMp4: Object.keys(activeWebMp4).length,
      activeDlna: activeDlnaFf ? 1 : 0,
      cachedProbes: Object.keys(probeCache).length,
    };
  },
};
