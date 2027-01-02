"use strict";

/**
 * Motor profesional de Streaming y Transcodificación para JellyTV:
 *  - Inspección completa con ffprobe (códec, perfil, 10-bit, HDR, resolución, pistas de audio)
 *  - Decisiones independientes de Video y Audio (Direct Copy por pista cuando es compatible)
 *  - Pipeline VA-API completo en GPU (decode + scale/tonemap + encode) con fallbacks seguros
 *  - Scheduler HLS Just-in-Time (generación por ventanas bajo demanda, cero transcodificación ociosa)
 *  - Motor MPEG-TS optimizado para Samsung Smart TV / DLNA
 *  - Fallback fMP4 progresivo para navegadores sin MSE
 */

var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var spawn = require("child_process").spawn;
var readAhead = require("./read-ahead");

var FFMPEG_BIN = fs.existsSync(path.join(__dirname, "ffmpeg"))
  ? path.join(__dirname, "ffmpeg")
  : "/usr/bin/ffmpeg";
var FFPROBE_BIN = fs.existsSync("/usr/bin/ffprobe") ? "/usr/bin/ffprobe" : "ffprobe";
var HAS_VAAPI = fs.existsSync("/dev/dri/renderD128");
var HAS_FFPROBE = fs.existsSync("/usr/bin/ffprobe") || fs.existsSync("/usr/local/bin/ffprobe");
var GOOGLETV_HEVC_FMP4 = process.env.GOOGLETV_HEVC_FMP4 === "1";

// Almacenar segmentos HLS en disco (.cache/hls) en vez de tmpfs (RAM)
var HLS_ROOT = path.join(__dirname, ".cache", "hls");
var DLNA_FEATURES = "DLNA.ORG_PN=AVC_TS_HD_EU_ISO;DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000";
var DLNA_LIVE_FEATURES = "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01500000000000000000000000000000";

// Parámetros del motor HLS continuo con backpressure (segmentos de 3s, arranque rápido, cero discontinuidades)
var HLS_SEGMENT_SECONDS = 3;
var HLS_PAUSE_AHEAD_SEC = 300;     // Pausar FFmpeg (SIGSTOP) recién con 5 min de colchón en web
var HLS_RESUME_AHEAD_SEC = 180;    // Reanudar FFmpeg (SIGCONT) al bajar de 3 min

// Perfiles de capacidad por dispositivo (evita transcodificar innecesariamente y protege TVs antiguas)
var DEVICE_PROFILES = {
  googletv: {
    id: "googletv",
    label: "Google TV / Android TV",
    // Native fMP4 (.m4s + init.mp4) evita transmuxing JS mux.js en CC1AD845 y elimina pausas de GC/MSE.
    videoCodecs: GOOGLETV_HEVC_FMP4 ? { h264: true, hevc: true } : { h264: true },
    audioCodecs: { aac: true, mp3: true },
    maxAudioChannels: 6,
    supports10Bit: GOOGLETV_HEVC_FMP4,
    supportsHdr: GOOGLETV_HEVC_FMP4,
    preferFmp4: true,
    maxHeight: 2160,
    h264Level: "4.2",
    vaapiLevel: "42",
    h264Profile: "high",
  },
  chromecast_legacy: {
    id: "chromecast_legacy",
    label: "Chromecast Clásico",
    videoCodecs: { h264: true },
    audioCodecs: { aac: true, mp3: true },
    maxAudioChannels: 2,
    supports10Bit: false,
    supportsHdr: false,
    maxHeight: 1080,
    h264Level: "4.1",
    vaapiLevel: "41",
    h264Profile: "high",
  },
  samsung_dlna: {
    id: "samsung_dlna",
    label: "Samsung Smart TV (DLNA)",
    videoCodecs: { h264: true, hevc: true },
    audioCodecs: { aac: true, ac3: true, eac3: true, mp3: true },
    maxAudioChannels: 6,
    supports10Bit: true,
    supportsHdr: true,
    maxHeight: 2160,
    h264Level: "4.2",
    vaapiLevel: "42",
    h264Profile: "high",
  },
  dlna_generic: {
    id: "dlna_generic",
    label: "Smart TV DLNA",
    videoCodecs: { h264: true },
    audioCodecs: { aac: true, ac3: true, mp3: true },
    maxAudioChannels: 6,
    supports10Bit: false,
    supportsHdr: false,
    maxHeight: 1080,
    h264Level: "4.1",
    vaapiLevel: "41",
    h264Profile: "high",
  },
  roku_4k: {
    id: "roku_4k",
    label: "Roku 4K / Moderno",
    videoCodecs: { h264: true, hevc: true },
    audioCodecs: { aac: true, ac3: true, eac3: true },
    maxAudioChannels: 6,
    supports10Bit: true,
    supportsHdr: true,
    maxHeight: 2160,
    h264Level: "4.2",
    vaapiLevel: "42",
    h264Profile: "high",
  },
  roku_legacy: {
    id: "roku_legacy",
    label: "Roku HD",
    videoCodecs: { h264: true },
    audioCodecs: { aac: true },
    maxAudioChannels: 2,
    supports10Bit: false,
    supportsHdr: false,
    maxHeight: 1080,
    h264Level: "4.1",
    vaapiLevel: "41",
    h264Profile: "high",
  },
  web: {
    id: "web",
    label: "Navegador Web",
    videoCodecs: { h264: true },
    audioCodecs: { aac: true },
    maxAudioChannels: 2,
    supports10Bit: false,
    supportsHdr: false,
    maxHeight: 0,
    h264Level: "4.1",
    vaapiLevel: "41",
    h264Profile: "high",
  },
};

function resolveDeviceProfile(deviceOrId) {
  if (!deviceOrId) return DEVICE_PROFILES.web;
  if (typeof deviceOrId === "string") {
    return DEVICE_PROFILES[deviceOrId] || DEVICE_PROFILES.web;
  }
  if (deviceOrId.id && DEVICE_PROFILES[deviceOrId.id]) {
    return DEVICE_PROFILES[deviceOrId.id];
  }
  if (deviceOrId.profileId && DEVICE_PROFILES[deviceOrId.profileId]) {
    return DEVICE_PROFILES[deviceOrId.profileId];
  }
  var type = String(deviceOrId.type || "").toLowerCase();
  var text = (String(deviceOrId.model || "") + " " + String(deviceOrId.name || "")).toLowerCase();
  if (type === "chromecast") {
    // Chromecast 1/2/3 sin Google TV ni Ultra
    if (/chromecast\s*(1|2|3|gen|hd\b)?$/i.test(text.trim()) && !/ultra|google\s*tv|android|sabrina|boreal|shield|bravia|tcl|hisense|xiaomi|mi\s*box|onn/i.test(text)) {
      return DEVICE_PROFILES.chromecast_legacy;
    }
    return DEVICE_PROFILES.googletv;
  }
  if (type === "dlna") {
    if (/samsung|tizen|qled|crystal|oled|the\s*frame|au\d|bu\d|cu\d|du\d|tu\d|ru\d|nu\d/i.test(text)) {
      return DEVICE_PROFILES.samsung_dlna;
    }
    return DEVICE_PROFILES.dlna_generic;
  }
  if (type === "roku") {
    if (/4k|ultra|premiere|streambar|stick\+|plus|pro|os\s*(1[1-9]|[2-9]\d)/i.test(text)) {
      return DEVICE_PROFILES.roku_4k;
    }
    return DEVICE_PROFILES.roku_legacy;
  }
  return DEVICE_PROFILES.web;
}

// Observabilidad: ring buffer de sesiones y eventos de reproducción/transcodificación
var playbackLogs = [];
var MAX_PLAYBACK_LOGS = 50;

function logPlaybackEvent(evt) {
  if (!evt || typeof evt !== "object") return;
  playbackLogs.unshift(Object.assign({ at: new Date().toISOString() }, evt));
  if (playbackLogs.length > MAX_PLAYBACK_LOGS) playbackLogs.length = MAX_PLAYBACK_LOGS;
}

function getPlaybackLogs() {
  return playbackLogs.slice();
}

var VAAPI_HW_DECODE_CODECS = {
  h264: true,
  hevc: true,
  vp9: true,
  av1: true,
  mpeg2video: true,
  vc1: true,
  vp8: true,
};

var probeCache = {};
var PROBE_TTL = 20 * 60 * 1000;

var hlsSessions = {};     // hlsId -> session
var ownerToHls = {};      // ownerKey ("web:<sid>" | "cast") -> hlsId
var pendingOwnerHls = {}; // ownerKey -> { abort: fn }
var activeWebMp4 = {};    // sid -> ChildProcess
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
// 1. FFPROBE CONFIABLE (con reintento profundo + caché por contentId/URL)
// ============================================================================
function runSingleProbe(inputUrl, deep, cb) {
  var args = [
    "-v", "quiet",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    "-probesize", deep ? "2M" : "512K",
    "-analyzeduration", deep ? "2500000" : "500000",
  ];
  if (/^https?:\/\//i.test(inputUrl)) {
    args.push("-rw_timeout", deep ? "6000000" : "4500000");
    if (/^https:/i.test(inputUrl)) args.push("-tls_verify", "0");
  }
  args.push(inputUrl);

  var settled = false;
  var out = "";
  var proc;
  function fin(info) {
    if (settled) return;
    settled = true;
    cb(info || null);
  }

  try {
    proc = spawn(FFPROBE_BIN, args, { stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    return fin(null);
  }

  var timer = setTimeout(function () {
    try { proc.kill("SIGKILL"); } catch (e) {}
    fin(null);
  }, deep ? 6500 : 4800);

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
          var chNum = Number(a.channels) || 2;
          var ch = chNum >= 6 ? " 5.1" : chNum === 2 ? " 2.0" : "";
          var baseLabel = title && !/^soundhandler$/i.test(title)
            ? title
            : langLabel(lang || ("Pista " + (idx + 1)));
          return {
            index: idx,
            code: lang || ("a" + idx),
            codec: String(a.codec_name || "").toLowerCase(),
            profile: String(a.profile || ""),
            channels: chNum,
            sampleRate: Number(a.sample_rate) || 0,
            label: baseLabel + ch,
          };
        });
      var fmtDur = parsed.format && Number(parsed.format.duration);
      var vDur = v && Number(v.duration);
      var duration = fmtDur > 0 && isFinite(fmtDur) ? Math.floor(fmtDur) : (vDur > 0 && isFinite(vDur) ? Math.floor(vDur) : 0);
      var pixFmt = String((v && v.pix_fmt) || "");
      var colorTransfer = String((v && v.color_transfer) || "").toLowerCase();
      var colorPrimaries = String((v && v.color_primaries) || "").toLowerCase();
      var isHdr = colorTransfer === "smpte2084" || colorTransfer === "arib-std-b67" || colorPrimaries === "bt2020";
      fin({
        videoCodec: String((v && v.codec_name) || "").toLowerCase(),
        videoProfile: String((v && v.profile) || ""),
        pixFmt: pixFmt,
        is10Bit: /10le|10be|p010|12le/i.test(pixFmt),
        isHdr: isHdr,
        colorTransfer: colorTransfer,
        colorPrimaries: colorPrimaries,
        width: (v && Number(v.width)) || 0,
        height: (v && Number(v.height)) || 0,
        duration: duration,
        audioTracks: audios,
      });
    } catch (e) {
      fin(null);
    }
  });
}

function probeStream(inputUrl, cb, opts) {
  if (!HAS_FFPROBE || !inputUrl) return cb(null, null);
  var cacheKey = (opts && opts.cacheKey) || "";
  var now = Date.now();
  var cached = (cacheKey && probeCache[cacheKey]) || probeCache[inputUrl];
  if (cached && now - cached.at < PROBE_TTL) {
    return process.nextTick(function () { cb(null, cached.info); });
  }

  function storeAndReturn(info) {
    if (info) {
      var rec = { at: Date.now(), info: info };
      probeCache[inputUrl] = rec;
      if (cacheKey) probeCache[cacheKey] = rec;
    }
    cb(null, info || null);
  }

  runSingleProbe(inputUrl, false, function (info) {
    var incomplete = !info || !info.height || !info.videoCodec || !(info.audioTracks && info.audioTracks.length);
    if (!incomplete || (opts && opts.noRetry)) {
      return storeAndReturn(info);
    }
    runSingleProbe(inputUrl, true, function (deepInfo) {
      storeAndReturn(deepInfo || info);
    });
  });
}

// ============================================================================
// 2. DECISIONES INDEPENDIENTES DE VIDEO Y AUDIO + PLANES VA-API / CPU
// ============================================================================
function explainTranscodeReason(entry, maxHeight, profile) {
  var prof = resolveDeviceProfile(profile);
  var effMaxH = Number(maxHeight) || 0;
  if (prof.maxHeight > 0 && (!effMaxH || prof.maxHeight < effMaxH)) {
    effMaxH = prof.maxHeight;
  }
  if (effMaxH > 0 && entry && entry.height && entry.height > effMaxH) {
    return "resolución " + entry.height + "p > " + effMaxH + "p";
  }
  if (entry && entry.isHdr && !prof.supportsHdr) return "HDR->SDR";
  if (entry && entry.is10Bit && !prof.supports10Bit) return "10-bit->8-bit";
  var codec = String((entry && entry.videoCodec) || (entry && entry.isHevc ? "hevc" : "h264")).toLowerCase();
  if (codec && !(prof.videoCodecs && prof.videoCodecs[codec])) {
    return "códec " + codec + " no soportado por " + prof.label;
  }
  return "";
}

function canDirectCopy(entry, maxHeight, profile) {
  var prof = resolveDeviceProfile(profile);
  var effMaxH = Number(maxHeight) || 0;
  if (prof.maxHeight > 0 && (!effMaxH || prof.maxHeight < effMaxH)) {
    effMaxH = prof.maxHeight;
  }
  if (effMaxH > 0) {
    if (!entry.height || entry.height > effMaxH) return false;
  }
  if (entry.isHdr && !prof.supportsHdr) return false;
  if (entry.is10Bit && !prof.supports10Bit) return false;
  if (entry.videoCodec) {
    return !!(prof.videoCodecs && prof.videoCodecs[entry.videoCodec]);
  }
  if (entry.isHevc) {
    return !!(prof.videoCodecs && prof.videoCodecs.hevc);
  }
  return true;
}

function canDirectCopyAudio(entry, audioIdx, profile) {
  var prof = resolveDeviceProfile(profile);
  var tracks = entry && Array.isArray(entry.audioTracks) ? entry.audioTracks : [];
  var track = tracks[Math.max(0, Number(audioIdx) || 0)];
  if (!track || !track.codec) return false;
  if (!(prof.audioCodecs && prof.audioCodecs[track.codec])) return false;
  var maxCh = prof.maxAudioChannels || 2;
  if (!track.channels || track.channels > maxCh) return false;
  if (track.sampleRate && (track.sampleRate < 22050 || track.sampleRate > 48000)) return false;
  return true;
}

function buildPlans(entry, opts) {
  var profile = resolveDeviceProfile(opts && opts.deviceProfile);
  var requestedMaxH = Number(opts && opts.maxHeight) || 0;
  var effectiveMaxH = requestedMaxH;
  // Nunca hacer upscaling si el video ya es menor o igual a la resolución solicitada
  if (effectiveMaxH > 0 && entry && entry.height > 0 && entry.height <= effectiveMaxH) {
    effectiveMaxH = 0;
  }
  if (profile.maxHeight > 0 && (!effectiveMaxH || profile.maxHeight < effectiveMaxH)) {
    // Solo capar si el video excede el límite del perfil (o en dispositivos legacy <=1080p sin altura conocida).
    // Nunca escalar a 2160p si ffprobe no devolvió altura (evita upscaling 720p -> 4K!).
    if ((entry && entry.height > profile.maxHeight) || ((!entry || !entry.height) && profile.maxHeight <= 1080)) {
      effectiveMaxH = profile.maxHeight;
    }
  }
  var forceTranscode = !!(opts && opts.forceTranscode);
  var allowCopy = !forceTranscode && canDirectCopy(entry, requestedMaxH, profile);
  var codec = String((entry && entry.videoCodec) || "").toLowerCase();
  var canHwDecode = HAS_VAAPI && (!codec || !!VAAPI_HW_DECODE_CODECS[codec]);
  var needTonemap = !!(entry && entry.isHdr && !profile.supportsHdr);
  var plans = [];

  if (allowCopy) {
    plans.push({ transcode: false, useVaapi: false, hwDecode: false, tonemap: false, maxHeight: 0, profile: profile });
  }
  if (HAS_VAAPI) {
    if (canHwDecode) {
      if (needTonemap) {
        plans.push({ transcode: true, useVaapi: true, hwDecode: true, tonemap: true, maxHeight: effectiveMaxH, profile: profile });
      }
      plans.push({ transcode: true, useVaapi: true, hwDecode: true, tonemap: false, maxHeight: effectiveMaxH, profile: profile });
    }
    plans.push({ transcode: true, useVaapi: true, hwDecode: false, tonemap: false, maxHeight: effectiveMaxH, profile: profile });
  }
  plans.push({ transcode: true, useVaapi: false, hwDecode: false, tonemap: false, maxHeight: effectiveMaxH, profile: profile });
  return plans;
}

function pushCommonInputArgs(args, inputUrl, opts) {
  args.push(
    "-hide_banner",
    "-loglevel", "warning",
    "-nostdin",
    "-fflags", "+genpts+discardcorrupt",
    "-probesize", "512K",
    "-analyzeduration", "500000"
  );
  if (/^https?:\/\//i.test(inputUrl)) {
    args.push("-rw_timeout", "15000000");
    args.push("-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "4");
    if (/^https:/i.test(inputUrl)) args.push("-tls_verify", "0");
  }
  if (opts.useVaapi) {
    args.push("-init_hw_device", "vaapi=va:/dev/dri/renderD128", "-filter_hw_device", "va");
    if (opts.hwDecode) {
      args.push("-hwaccel", "vaapi", "-hwaccel_device", "va", "-hwaccel_output_format", "vaapi");
    }
  }
  if (opts.start > 0) {
    args.push("-ss", String(opts.start));
  }
  args.push("-i", inputUrl);
  if (opts.duration > 0) {
    args.push("-t", String(opts.duration));
  }
  args.push("-map", "0:v:0", "-map", "0:a:" + Math.max(0, opts.audio || 0) + "?");
}

function resolveVideoBitrate(effectiveHeight) {
  var h = Number(effectiveHeight) || 0;
  if (h > 0 && h <= 480) return { bitrate: "1200k", maxrate: "1800k", bufsize: "3600k" };
  if (h > 0 && h <= 720) return { bitrate: "2600k", maxrate: "3800k", bufsize: "7600k" };
  return { bitrate: "4500k", maxrate: "6500k", bufsize: "13000k" };
}

function pushVideoEncodeArgs(args, plan, forTsOrHls, entry, forFmp4) {
  var prof = resolveDeviceProfile(plan && plan.profile);
  if (!plan.transcode) {
    args.push("-c:v", "copy");
    if (forTsOrHls && !forFmp4) {
      var vCodec = String((entry && entry.videoCodec) || (entry && entry.isHevc ? "hevc" : "h264")).toLowerCase();
      if (vCodec === "hevc" || vCodec === "h265") {
        args.push("-bsf:v", "hevc_mp4toannexb");
      } else if (!vCodec || vCodec === "h264") {
        args.push("-bsf:v", "h264_mp4toannexb");
      }
    }
    return;
  }
  var maxH = Number(plan.maxHeight) || 0;
  var effectiveH = maxH > 0 ? maxH : (entry && Number(entry.height)) || 0;
  var br = resolveVideoBitrate(effectiveH);
  var keyframeExpr = "expr:gte(t,n_forced*" + HLS_SEGMENT_SECONDS + ")";

  if (plan.useVaapi) {
    var vfParts = [];
    if (plan.hwDecode) {
      // format=...|vaapi,hwupload mantiene zero-copy si hwdecode entrega frames VA-API
      // y sube limpiamente a GPU si FFmpeg hace fallback a decodificación por software.
      if (plan.tonemap) {
        vfParts.push("format=p010|nv12|vaapi", "hwupload");
        if (maxH > 0) vfParts.push("scale_vaapi=w=-2:h=" + maxH);
        vfParts.push("tonemap_vaapi=format=nv12");
      } else if (maxH > 0) {
        vfParts.push("format=nv12|vaapi", "hwupload", "scale_vaapi=w=-2:h=" + maxH + ":format=nv12");
      } else if (entry && (entry.is10Bit || entry.isHdr)) {
        vfParts.push("format=p010|nv12|vaapi", "hwupload", "scale_vaapi=format=nv12");
      } else {
        vfParts.push("format=nv12|vaapi", "hwupload");
      }
    } else {
      var uploadFmt = entry && entry.is10Bit ? "p010" : "nv12";
      vfParts.push("format=" + uploadFmt, "hwupload");
      if (maxH > 0) {
        vfParts.push("scale_vaapi=w=-2:h=" + maxH + ":format=nv12");
      } else if (uploadFmt !== "nv12") {
        vfParts.push("scale_vaapi=format=nv12");
      }
    }
    if (vfParts.length) args.push("-vf", vfParts.join(","));
    args.push(
      "-c:v", "h264_vaapi",
      "-profile:v", "main",
      "-level", prof.vaapiLevel || "41",
      "-rc_mode", "VBR",
      "-b:v", br.bitrate,
      "-maxrate", br.maxrate,
      "-bufsize", br.bufsize,
      "-bf", "0",
      "-g", "72",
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
      "-threads", "0",
      "-c:v", "libx264",
      "-preset", "superfast",
      "-crf", "23",
      "-maxrate", br.maxrate,
      "-bufsize", br.bufsize,
      "-profile:v", prof.h264Profile || "high",
      "-level", prof.h264Level || "4.1",
      "-g", "72",
      "-keyint_min", "48",
      "-sc_threshold", "0"
    );
    if (forTsOrHls) args.push("-force_key_frames", keyframeExpr);
  }
}

function pushAudioEncodeArgs(args, entry, audioIdx, videoCopied, profile, forFmp4) {
  if (canDirectCopyAudio(entry, audioIdx, profile)) {
    args.push("-c:a", "copy");
    if (forFmp4) {
      var tracks = entry && Array.isArray(entry.audioTracks) ? entry.audioTracks : [];
      var tr = tracks[Math.max(0, Number(audioIdx) || 0)];
      if (!tr || !tr.codec || tr.codec === "aac") {
        args.push("-bsf:a", "aac_adtstoasc");
      }
    }
    args.push("-max_muxing_queue_size", "2048");
    return false;
  }
  // Evitar first_pts=0 que puede desfasar el audio respecto al primer keyframe de video tras -ss
  var aresample = "aresample=async=1000:min_hard_comp=0.100000";
  args.push(
    "-af", aresample,
    "-c:a", "aac",
    "-ac", "2",
    "-b:a", "192k",
    "-ar", "48000",
    "-max_muxing_queue_size", "2048"
  );
  return true;
}

function formatPlanLabel(plan, audioCopied, entry, audioIdx) {
  var vCodec = String((entry && entry.videoCodec) || (entry && entry.isHevc ? "hevc" : "h264")).toUpperCase();
  var videoLabel = plan.transcode
    ? (plan.useVaapi ? (plan.hwDecode ? "VA-API HW" : "VA-API") : "CPU H.264") +
      (plan.tonemap ? " HDR→SDR" : "") +
      (plan.maxHeight ? " " + plan.maxHeight + "p" : "")
    : "Direct Copy" + (vCodec === "HEVC" ? " HEVC" : "");
  if (!audioCopied) return videoLabel;
  var tracks = entry && Array.isArray(entry.audioTracks) ? entry.audioTracks : [];
  var tr = tracks[Math.max(0, Number(audioIdx) || 0)];
  var aTag = tr && tr.codec ? tr.codec.toUpperCase() + (tr.channels >= 6 ? " 5.1" : "") : "Audio";
  return videoLabel + " + " + aTag + " Copy";
}

// ============================================================================
// 3. MOTOR HLS CON SCHEDULER JUST-IN-TIME (VENTANAS BAJO DEMANDA)
// ============================================================================
function writeFileAtomic(targetPath, content) {
  var tmpPath = targetPath + ".tmp";
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, targetPath);
}

function parseMiniPlaylist(m3u8Text) {
  var lines = String(m3u8Text || "").split(/\r?\n/);
  var out = [];
  var pendingDur = 0;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    if (line.indexOf("#EXTINF:") === 0) {
      pendingDur = parseFloat(line.slice(8)) || HLS_SEGMENT_SECONDS;
    } else if (line.charAt(0) !== "#") {
      if (pendingDur > 0) {
        out.push({ filename: line, duration: pendingDur });
        pendingDur = 0;
      }
    }
  }
  return {
    segments: out,
    ended: /#EXT-X-ENDLIST/.test(m3u8Text),
  };
}

function writeMasterSessionPlaylist(sess) {
  if (!sess || sess.closed) return;
  var maxDur = HLS_SEGMENT_SECONDS;
  for (var i = 0; i < sess.segments.length; i++) {
    if (sess.segments[i].duration > maxDur) maxDur = sess.segments[i].duration;
  }
  var lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:" + (sess.isFmp4 ? "7" : "3"),
    "#EXT-X-TARGETDURATION:" + Math.max(1, Math.ceil(maxDur)),
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:EVENT",
  ];
  if (sess.isFmp4) {
    lines.push('#EXT-X-MAP:URI="init.mp4"');
  }
  for (var j = 0; j < sess.segments.length; j++) {
    var seg = sess.segments[j];
    if (seg.discontinuity) lines.push("#EXT-X-DISCONTINUITY");
    lines.push("#EXTINF:" + seg.duration.toFixed(6) + ",");
    lines.push(seg.filename);
  }
  if (sess.endedCleanly) lines.push("#EXT-X-ENDLIST");
  try {
    writeFileAtomic(path.join(sess.hlsDir, "index.m3u8"), lines.join("\n") + "\n");
  } catch (e) {}
}

function abortChunk(chunk) {
  if (!chunk || chunk.aborted) return;
  chunk.aborted = true;
  if (chunk.pollTimer) { clearInterval(chunk.pollTimer); chunk.pollTimer = null; }
  if (chunk.ff) {
    if (chunk.paused) {
      try { chunk.ff.kill("SIGCONT"); } catch (e) {}
      chunk.paused = false;
    }
    try { chunk.ff.kill("SIGKILL"); } catch (e) {}
    chunk.ff = null;
  }
  rmDirSafe(chunk.chunkDir);
}

function updateChunkThrottle(sess) {
  if (!sess || sess.closed || sess.isLive || !sess.chunkInFlight) return;
  var chunk = sess.chunkInFlight;
  if (!chunk.ff || chunk.aborted || !chunk.transcode) return;
  // En Cast a TV NO pausar FFmpeg: termina en pocos minutos en disco SSD y escribe #EXT-X-ENDLIST,
  // evitando que Google TV siga recargando el manifiesto EVENT cada 3s.
  if (sess.ownerKey === "cast") return;
  var pauseAt = HLS_PAUSE_AHEAD_SEC;
  var resumeAt = HLS_RESUME_AHEAD_SEC;
  var playbackSec = Math.max(0, sess.lastRequestedSegIdx * HLS_SEGMENT_SECONDS);
  var aheadSec = sess.generatedDuration - playbackSec;
  if (!chunk.paused && aheadSec >= pauseAt) {
    try {
      chunk.ff.kill("SIGSTOP");
      chunk.paused = true;
      chunk.pausedAt = Date.now();
    } catch (e) {}
  } else if (chunk.paused && aheadSec <= resumeAt) {
    try {
      chunk.ff.kill("SIGCONT");
      chunk.paused = false;
      chunk.pausedAt = 0;
    } catch (e) {}
  }
}

function stopHlsSession(hlsId) {
  var sess = hlsSessions[hlsId];
  if (!sess) return;
  sess.closed = true;
  delete hlsSessions[hlsId];
  if (sess.ownerKey && ownerToHls[sess.ownerKey] === hlsId) {
    delete ownerToHls[sess.ownerKey];
  }
  if (sess.chunkInFlight) {
    abortChunk(sess.chunkInFlight);
    sess.chunkInFlight = null;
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
  if (!sess) return 0;
  return Math.floor(sess.generatedDuration || 0);
}

function ingestChunkSegments(sess, chunk) {
  var m3u8Path = path.join(chunk.chunkDir, "chunk.m3u8");
  if (!fs.existsSync(m3u8Path)) return { added: 0, ended: false };
  if (sess.isFmp4 && !sess.initCopied) {
    var srcInit = path.join(chunk.chunkDir, "init.mp4");
    var dstInit = path.join(sess.hlsDir, "init.mp4");
    if (fs.existsSync(srcInit)) {
      try {
        fs.copyFileSync(srcInit, dstInit);
        sess.initCopied = true;
      } catch (e) {}
    }
  }
  var parsed;
  try {
    parsed = parseMiniPlaylist(fs.readFileSync(m3u8Path, "utf8"));
  } catch (e) {
    return { added: 0, ended: false };
  }
  var segExt = sess.isFmp4 ? ".m4s" : ".ts";
  var added = 0;
  while (chunk.publishedCount < parsed.segments.length) {
    var segInfo = parsed.segments[chunk.publishedCount];
    var srcSeg = path.join(chunk.chunkDir, segInfo.filename);
    if (!fs.existsSync(srcSeg)) break;
    var globalName = "seg_" + String(sess.nextSegIndex).padStart(5, "0") + segExt;
    var dstSeg = path.join(sess.hlsDir, globalName);
    try {
      fs.renameSync(srcSeg, dstSeg);
    } catch (e) {
      break;
    }
    var isChunkBoundary = sess.nextSegIndex > 0 && chunk.publishedCount === 0;
    sess.segments.push({
      index: sess.nextSegIndex,
      filename: globalName,
      duration: segInfo.duration,
      discontinuity: isChunkBoundary,
    });
    sess.nextSegIndex += 1;
    sess.generatedDuration += segInfo.duration;
    chunk.publishedCount += 1;
    chunk.chunkPublishedDur += segInfo.duration;
    added += 1;
  }
  if (added > 0) writeMasterSessionPlaylist(sess);
  return { added: added, ended: parsed.ended };
}

function scheduleNextChunk(sess, onReady) {
  if (!sess || sess.closed || sess.endedCleanly || sess.chunkInFlight) return;
  var chunkStart = sess.startOffset + sess.generatedDuration;
  if (sess.entry.duration > 0 && chunkStart >= sess.entry.duration - 0.5) {
    sess.endedCleanly = true;
    writeMasterSessionPlaylist(sess);
    if (typeof sess.onEndedCleanly === "function") sess.onEndedCleanly(sess.hlsId);
    if (onReady) onReady(null, true);
    return;
  }

  var plan = sess.plans[sess.planIdx];
  var isInitial = sess.nextSegIndex === 0;
  var prof = resolveDeviceProfile(plan.profile);
  var vCodecLower = String((sess.entry && sess.entry.videoCodec) || (sess.entry && sess.entry.isHevc ? "hevc" : "h264")).toLowerCase();
  var useFmp4 = !!prof.preferFmp4 && !(sess.opts && sess.opts.forceTs);
  sess.isFmp4 = useFmp4;

  // Un único proceso FFmpeg continuo (sin reinicios ni #EXT-X-DISCONTINUITY)
  var chunkDur = 0;
  var chunkSeq = sess.chunkSeq++;
  var chunkDir = path.join(sess.hlsDir, "chunk_" + chunkSeq);
  try {
    fs.mkdirSync(chunkDir, { recursive: true });
  } catch (e) {
    if (onReady) onReady(e);
    return;
  }

  var inputSource = sess.bufferedUrl || sess.entry.proxyPath;
  var args = [];
  pushCommonInputArgs(args, inputSource, {
    useVaapi: plan.useVaapi,
    hwDecode: plan.hwDecode,
    start: chunkStart,
    duration: chunkDur,
    audio: sess.opts.audio || 0,
  });
  pushVideoEncodeArgs(args, plan, true, sess.entry, useFmp4);
  if (useFmp4 && !plan.transcode && (vCodecLower === "hevc" || vCodecLower === "h265")) {
    args.push("-tag:v", "hvc1");
  }
  var reencodedAudio = pushAudioEncodeArgs(args, sess.entry, sess.opts.audio || 0, !plan.transcode, plan.profile, useFmp4);
  args.push(
    "-progress", "pipe:3",
    "-stats_period", "2",
    "-avoid_negative_ts", "make_zero",
    "-f", "hls",
    "-hls_time", String(HLS_SEGMENT_SECONDS),
    "-hls_list_size", "0",
    "-hls_playlist_type", "event",
    "-hls_flags", "independent_segments+temp_file",
    "-muxdelay", "0",
    "-muxpreload", "0"
  );
  if (useFmp4) {
    args.push(
      "-hls_segment_type", "fmp4",
      "-hls_fmp4_init_filename", "init.mp4",
      "-hls_segment_filename", path.join(chunkDir, "c_%05d.m4s"),
      path.join(chunkDir, "chunk.m3u8")
    );
  } else {
    args.push(
      "-hls_segment_filename", path.join(chunkDir, "c_%05d.ts"),
      path.join(chunkDir, "chunk.m3u8")
    );
  }

  sess.modeLabel = formatPlanLabel(plan, !reencodedAudio, sess.entry, sess.opts.audio || 0) + (useFmp4 ? " fMP4" : "");
  if (isInitial) {
    var reason = plan.transcode ? (explainTranscodeReason(sess.entry, sess.opts.maxHeight, prof) || (sess.opts.forceTranscode ? "fallback transcode" : "transcode")) : "direct";
    var probeStatus = sess.entry && sess.entry.probeOk ? "ok" : "fallback";
    console.log("[hls] " + sess.modeLabel + " [" + prof.id + "]" +
      (sess.bufferedUrl ? " [read-ahead]" : "") +
      " id=" + sess.hlsId + " owner=" + (sess.ownerKey || "anon") +
      " audio=" + (sess.opts.audio || 0) + (chunkStart > 0 ? " start=" + Math.floor(chunkStart) + "s" : "") +
      " probe=" + probeStatus + " reason=" + reason);
    logPlaybackEvent({
      kind: "hls",
      owner: sess.ownerKey || "anon",
      profile: prof.id,
      mode: sess.modeLabel,
      reason: reason,
      probe: probeStatus,
      buffered: !!sess.bufferedUrl,
      videoCodec: (sess.entry && sess.entry.videoCodec) || "",
      height: (sess.entry && sess.entry.height) || 0,
      isHdr: !!(sess.entry && sess.entry.isHdr),
      is10Bit: !!(sess.entry && sess.entry.is10Bit),
    });
  }

  var ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "ignore", "pipe", "pipe"] });
  var chunk = {
    ff: ff,
    chunkDir: chunkDir,
    publishedCount: 0,
    chunkPublishedDur: 0,
    transcode: !!plan.transcode,
    paused: false,
    pausedAt: 0,
    aborted: false,
    pollTimer: null,
  };
  sess.chunkInFlight = chunk;
  sess.telemetry = {
    speed: 0,
    fps: 0,
    outTimeSec: 0,
    reconnects: (sess.telemetry && sess.telemetry.reconnects) || 0,
    slowSince: 0,
    slowWarned: false,
  };

  var readyNotified = !onReady;
  var startedAt = Date.now();
  var firstSegAt = 0;
  var deadline = startedAt + 15000;
  var minInitialSegs = sess.opts && sess.opts.ownerKey === "cast" ? 2 : 1;

  function notifyReady(err, ended) {
    if (readyNotified) return;
    readyNotified = true;
    if (onReady) onReady(err, ended);
  }

  // Telemetría de velocidad de codificación desde pipe:3 (-progress)
  if (ff.stdio && ff.stdio[3]) {
    var progBuf = "";
    ff.stdio[3].on("data", function (c) {
      progBuf += c.toString("utf8");
      var lines = progBuf.split(/\r?\n/);
      progBuf = lines.pop() || "";
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i].trim();
        if (!ln) continue;
        if (ln.indexOf("fps=") === 0) {
          var fpsVal = parseFloat(ln.slice(4));
          if (isFinite(fpsVal)) sess.telemetry.fps = Math.round(fpsVal * 10) / 10;
        } else if (ln.indexOf("speed=") === 0) {
          var spVal = parseFloat(ln.slice(6).replace(/x$/i, ""));
          if (isFinite(spVal) && spVal > 0) {
            sess.telemetry.speed = Math.round(spVal * 100) / 100;
            if (!chunk.paused && spVal < 1.1) {
              if (!sess.telemetry.slowSince) sess.telemetry.slowSince = Date.now();
              else if (!sess.telemetry.slowWarned && Date.now() - sess.telemetry.slowSince > 20000) {
                sess.telemetry.slowWarned = true;
                console.log("[hls] WARN velocidad baja (" + sess.telemetry.speed + "x, " + sess.telemetry.fps + " fps) en id=" + sess.hlsId + " mode=" + sess.modeLabel);
                logPlaybackEvent({
                  kind: "hls-slow",
                  owner: sess.ownerKey || "anon",
                  mode: sess.modeLabel,
                  speed: sess.telemetry.speed,
                  fps: sess.telemetry.fps,
                });
              }
            } else {
              sess.telemetry.slowSince = 0;
            }
          }
        } else if (ln.indexOf("out_time_us=") === 0) {
          var us = parseInt(ln.slice(12), 10);
          if (isFinite(us) && us > 0) sess.telemetry.outTimeSec = Math.floor(us / 1000000);
        }
      }
    });
  }

  ff.stderr.on("data", function (c) {
    var line = String(c || "").trim();
    if (!line) return;
    if (/Will reconnect/i.test(line)) {
      sess.telemetry.reconnects += 1;
    }
    if (!/deprecated pixel format|Skipping NAL unit|Could not find ref with POC|Error constructing the frame RPS|Skipping invalid undecodable NALU|Last message repeated/i.test(line)) {
      console.log("[hls/ff]", line.slice(0, 200));
    }
  });

  chunk.pollTimer = setInterval(function () {
    if (chunk.aborted || sess.closed) return;
    ingestChunkSegments(sess, chunk);
    if (sess.segments.length >= 1 && !firstSegAt) firstSegAt = Date.now();
    if (isInitial && (sess.segments.length >= minInitialSegs || (firstSegAt > 0 && Date.now() - firstSegAt > 1500))) {
      notifyReady(null, false);
    }
    if (readyNotified) updateChunkThrottle(sess);
    if (!readyNotified && Date.now() > deadline) {
      abortChunk(chunk);
      if (sess.chunkInFlight === chunk) sess.chunkInFlight = null;
      notifyReady(new Error("Timeout iniciando stream HLS"));
    }
  }, 70);

  ff.on("error", function (err) {
    if (chunk.aborted) return;
    if (chunk.pollTimer) { clearInterval(chunk.pollTimer); chunk.pollTimer = null; }
    if (sess.chunkInFlight === chunk) sess.chunkInFlight = null;
    rmDirSafe(chunk.chunkDir);
    notifyReady(err || new Error("Error ejecutando ffmpeg"));
  });

  ff.on("close", function (code) {
    if (chunk.aborted) return;
    if (chunk.pollTimer) { clearInterval(chunk.pollTimer); chunk.pollTimer = null; }
    ingestChunkSegments(sess, chunk);
    if (sess.chunkInFlight === chunk) sess.chunkInFlight = null;
    rmDirSafe(chunk.chunkDir);

    if (sess.closed) return;
    var nearEof = sess.entry.duration > 0 && (sess.startOffset + sess.generatedDuration >= sess.entry.duration - 4);
    if (code === 0 || (nearEof && sess.segments.length > 0)) {
      sess.endedCleanly = true;
      writeMasterSessionPlaylist(sess);
      if (typeof sess.onEndedCleanly === "function") sess.onEndedCleanly(sess.hlsId);
      notifyReady(null, true);
      return;
    }

    if (!readyNotified) {
      return notifyReady(new Error("ffmpeg finalizó con código " + code));
    }
    // Recuperación automática si el CDN cortó una conexión pausada o hubo un fallo a mitad del video
    if (chunk.publishedCount > 0 && (sess.continuationRetries || 0) < 3) {
      sess.continuationRetries = (sess.continuationRetries || 0) + 1;
      console.log("[hls] recuperando stream continuo en " + Math.floor(sess.startOffset + sess.generatedDuration) + "s (intento " + sess.continuationRetries + "/3)");
      return scheduleNextChunk(sess);
    }
    if (sess.planIdx + 1 < sess.plans.length) {
      sess.planIdx += 1;
      scheduleNextChunk(sess);
    }
  });
}

function maybeScheduleMore(sess) {
  if (!sess || sess.closed || sess.endedCleanly) return;
  if (sess.chunkInFlight) {
    updateChunkThrottle(sess);
    return;
  }
  var playbackSec = Math.max(0, sess.lastRequestedSegIdx * HLS_SEGMENT_SECONDS);
  var aheadSec = sess.generatedDuration - playbackSec;
  if (aheadSec < HLS_RESUME_AHEAD_SEC && (sess.continuationRetries || 0) < 3) {
    scheduleNextChunk(sess);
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

  var sess = {
    hlsId: hlsId,
    ownerKey: ownerKey,
    hlsDir: outDir,
    entry: entry,
    opts: opts || {},
    plans: plans,
    planIdx: 0,
    modeLabel: "",
    isFmp4: false,
    initCopied: false,
    bufferedUrl: "",
    telemetry: { speed: 0, fps: 0, outTimeSec: 0, reconnects: 0, slowSince: 0, slowWarned: false },
    startOffset: Math.max(0, Number(opts && opts.start) || 0),
    segments: [],
    nextSegIndex: 0,
    generatedDuration: 0,
    lastRequestedSegIdx: 0,
    chunkSeq: 0,
    chunkInFlight: null,
    createdAt: Date.now(),
    lastAccessAt: Date.now(),
    endedCleanly: false,
    closed: false,
    onEndedCleanly: opts && opts.onEndedCleanly,
  };

  function finishCb(err, readySess) {
    if (cbCalled) return;
    cbCalled = true;
    if (ownerKey && pendingOwnerHls[ownerKey] === pendingHandle) {
      delete pendingOwnerHls[ownerKey];
    }
    cb(err, readySess);
  }

  var pendingHandle = {
    abort: function () {
      if (aborted) return;
      aborted = true;
      sess.closed = true;
      if (sess.chunkInFlight) {
        abortChunk(sess.chunkInFlight);
        sess.chunkInFlight = null;
      }
      rmDirSafe(outDir);
      finishCb(new Error("Sesión cancelada"));
    },
  };
  if (ownerKey) pendingOwnerHls[ownerKey] = pendingHandle;

  function tryPlan(idx) {
    if (aborted || sess.closed) {
      rmDirSafe(outDir);
      return finishCb(new Error("Sesión cancelada"));
    }
    if (idx >= plans.length) {
      rmDirSafe(outDir);
      return finishCb(new Error("No se pudo iniciar la transmisión HLS"));
    }
    sess.planIdx = idx;
    sess.segments = [];
    sess.nextSegIndex = 0;
    sess.generatedDuration = 0;
    sess.endedCleanly = false;

    scheduleNextChunk(sess, function (err) {
      if (aborted || sess.closed) {
        rmDirSafe(outDir);
        return finishCb(new Error("Sesión cancelada"));
      }
      if (err || sess.segments.length === 0) {
        if (sess.chunkInFlight) {
          abortChunk(sess.chunkInFlight);
          sess.chunkInFlight = null;
        }
        rmDirSafe(outDir);
        try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
        return tryPlan(idx + 1);
      }
      hlsSessions[hlsId] = sess;
      if (ownerKey) ownerToHls[ownerKey] = hlsId;
      if (sess.endedCleanly && typeof sess.onEndedCleanly === "function") {
        sess.onEndedCleanly(hlsId);
      }
      return finishCb(null, sess);
    });
  }

  if (opts && opts.skipReadAhead) {
    tryPlan(0);
  } else {
    readAhead.ensureBuffer(entry.proxyPath, { isLive: false }, function (_, bufInfo) {
      if (aborted || sess.closed) {
        rmDirSafe(outDir);
        return finishCb(new Error("Sesión cancelada"));
      }
      if (bufInfo && bufInfo.buffered && bufInfo.url) {
        sess.bufferedUrl = bufInfo.url;
      }
      tryPlan(0);
    });
  }
}

function serveHlsFile(hlsId, filename, req, res) {
  var hRootResolved = path.resolve(HLS_ROOT);
  var hFile = path.resolve(hRootResolved, hlsId, filename);
  if (hFile.indexOf(hRootResolved + path.sep) !== 0) {
    res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
    return res.end("Not found");
  }
  var sess = hlsSessions[hlsId];
  if (sess) {
    sess.lastAccessAt = Date.now();
    if (!sess.isLive) {
      var segMatch = /^seg_(\d+)\.(?:ts|m4s)$/i.exec(filename);
      if (segMatch) {
        var segIdx = parseInt(segMatch[1], 10);
        if (segIdx > sess.lastRequestedSegIdx) sess.lastRequestedSegIdx = segIdx;
        maybeScheduleMore(sess);
      } else if (/\.m3u8$/i.test(filename)) {
        maybeScheduleMore(sess);
      }
    }
  }

  var isM3u8 = /\.m3u8$/i.test(filename);
  var contentType = isM3u8
    ? "application/vnd.apple.mpegurl; charset=utf-8"
    : /\.m4s$/i.test(filename)
      ? "video/iso.segment"
      : /\.mp4$/i.test(filename)
        ? "video/mp4"
        : "video/mp2t";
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
// 4. MOTOR SAMSUNG DLNA MPEG-TS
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
  var plans = buildPlans(entry, {
    maxHeight: entry.maxHeight || 0,
    deviceProfile: entry.deviceProfile || "samsung_dlna",
    forceTranscode: !!entry.forceTranscode,
  });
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

  function startDlnaWithSource(srcPath) {
    function tryPlan(idx) {
      if (closed || res.writableEnded) return;
      if (idx >= plans.length) {
        if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
        return res.end("Error streaming DLNA");
      }
      var plan = plans[idx];
      var args = [];
      pushCommonInputArgs(args, srcPath, {
        useVaapi: plan.useVaapi,
        hwDecode: plan.hwDecode,
        start: entry.start || 0,
        audio: entry.audio || 0,
      });
    pushVideoEncodeArgs(args, plan, true, entry);
    var reencodedAudio = pushAudioEncodeArgs(args, entry, entry.audio || 0, !plan.transcode, plan.profile);
    var modeLabel = formatPlanLabel(plan, !reencodedAudio, entry, entry.audio || 0);
    var prof = resolveDeviceProfile(plan.profile);
    console.log("[dlna-ts] " + modeLabel + " [" + prof.id + "] audio=" + (entry.audio || 0) + (entry.start > 0 ? " start=" + entry.start + "s" : ""));
    logPlaybackEvent({
      kind: "dlna-ts",
      owner: "cast",
      profile: prof.id,
      mode: modeLabel,
      reason: plan.transcode ? explainTranscodeReason(entry, entry.maxHeight, prof) : "direct",
      videoCodec: entry.videoCodec || "",
      height: entry.height || 0,
    });
    if (callbacks.onMode) callbacks.onMode(modeLabel);
    args.push("-avoid_negative_ts", "make_zero", "-flush_packets", "1", "-mpegts_flags", "+resend_headers", "-f", "mpegts", "pipe:1");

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

  readAhead.ensureBuffer(entry.proxyPath, { isLive: false }, function (_, bufInfo) {
    if (closed || res.writableEnded) return;
    startDlnaWithSource((bufInfo && bufInfo.buffered && bufInfo.url) || entry.proxyPath);
  });
}

// ============================================================================
// 5. FALLBACK WEB fMP4 (para navegadores sin MSE / hls.js)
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
      hwDecode: plan.hwDecode,
      start: opts.start || 0,
      audio: opts.audio || 0,
    });
    pushVideoEncodeArgs(args, plan, false, entry);
    pushAudioEncodeArgs(args, entry, opts.audio || 0, !plan.transcode);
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
// 5B. MOTOR DE TV EN VIVO (HLS VENTANA DESLIZANTE + DLNA LIVE TS)
// ============================================================================
function startLiveHlsSession(inputUrl, opts, cb) {
  opts = opts || {};
  var ownerKey = opts.ownerKey || "";
  if (ownerKey) stopOwnerHls(ownerKey);

  var hlsId = crypto.randomBytes(8).toString("hex");
  var outDir = path.join(HLS_ROOT, hlsId);
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch (e) {
    return cb(e);
  }

  var profile = resolveDeviceProfile(opts.deviceProfile);
  var forceTranscode = !!opts.forceTranscode;
  var maxHeight = Number(opts.maxHeight) || 0;
  if (profile.maxHeight > 0 && (!maxHeight || profile.maxHeight < maxHeight)) {
    maxHeight = profile.maxHeight;
  }

  var livePlans = [];
  if (!forceTranscode && (!maxHeight || maxHeight >= 1080)) {
    livePlans.push({ transcode: false, useVaapi: false, hwDecode: false, maxHeight: 0, profile: profile });
  }
  if (HAS_VAAPI) {
    // En TV en Vivo priorizamos decodificación SW + codificación VA-API para evitar fallos VLD ante inicios mid-GOP
    livePlans.push({ transcode: true, useVaapi: true, hwDecode: false, maxHeight: maxHeight, profile: profile });
    livePlans.push({ transcode: true, useVaapi: true, hwDecode: true, maxHeight: maxHeight, profile: profile });
  }
  livePlans.push({ transcode: true, useVaapi: false, hwDecode: false, maxHeight: maxHeight, profile: profile });

  var aborted = false;
  var cbCalled = false;
  var sess = {
    hlsId: hlsId,
    ownerKey: ownerKey,
    hlsDir: outDir,
    isLive: true,
    modeLabel: "",
    segments: [],
    generatedDuration: 0,
    lastRequestedSegIdx: 0,
    chunkInFlight: null,
    createdAt: Date.now(),
    lastAccessAt: Date.now(),
    endedCleanly: false,
    closed: false,
  };

  function finishCb(err, readySess) {
    if (cbCalled) return;
    cbCalled = true;
    if (ownerKey && pendingOwnerHls[ownerKey] === pendingHandle) {
      delete pendingOwnerHls[ownerKey];
    }
    cb(err, readySess);
  }

  var pendingHandle = {
    abort: function () {
      if (aborted) return;
      aborted = true;
      sess.closed = true;
      if (sess.chunkInFlight) {
        abortChunk(sess.chunkInFlight);
        sess.chunkInFlight = null;
      }
      rmDirSafe(outDir);
      finishCb(new Error("Sesión en vivo cancelada"));
    },
  };
  if (ownerKey) pendingOwnerHls[ownerKey] = pendingHandle;

  function tryPlan(idx) {
    if (aborted || sess.closed) {
      rmDirSafe(outDir);
      return finishCb(new Error("Sesión en vivo cancelada"));
    }
    if (idx >= livePlans.length) {
      rmDirSafe(outDir);
      return finishCb(new Error("No se pudo iniciar la transmisión en vivo"));
    }
    var plan = livePlans[idx];
    var args = [
      "-hide_banner",
      "-loglevel", "warning",
      "-nostdin",
      "-fflags", "+genpts+discardcorrupt+nobuffer",
      "-probesize", "512K",
      "-analyzeduration", "500000",
    ];
    if (/^https?:\/\//i.test(inputUrl)) {
      args.push("-rw_timeout", "15000000", "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "4");
      if (/^https:/i.test(inputUrl)) args.push("-tls_verify", "0");
    }
    if (plan.useVaapi) {
      args.push("-init_hw_device", "vaapi=va:/dev/dri/renderD128", "-filter_hw_device", "va");
      if (plan.hwDecode) {
        args.push("-hwaccel", "vaapi", "-hwaccel_device", "va", "-hwaccel_output_format", "vaapi");
      }
    }
    args.push("-i", inputUrl, "-map", "0:v:0", "-map", "0:a:0?");
    if (!plan.transcode) {
      args.push("-c:v", "copy", "-c:a", "copy", "-max_muxing_queue_size", "2048");
    } else {
      pushVideoEncodeArgs(args, plan, true, { height: 0 });
      args.push("-af", "aresample=async=1:min_hard_comp=0.100000", "-c:a", "aac", "-ac", "2", "-b:a", "160k", "-ar", "48000", "-max_muxing_queue_size", "2048");
    }
    args.push(
      "-f", "hls",
      "-hls_time", "3",
      "-hls_list_size", "6",
      "-hls_flags", "delete_segments+independent_segments+temp_file",
      "-hls_delete_threshold", "3",
      "-hls_segment_filename", path.join(outDir, "live_%05d.ts"),
      path.join(outDir, "index.m3u8")
    );

    sess.modeLabel = plan.transcode
      ? (plan.useVaapi ? "LIVE VA-API" : "LIVE CPU") + (plan.maxHeight ? " " + plan.maxHeight + "p" : "")
      : "LIVE Direct Copy";
    console.log("[hls-live] " + sess.modeLabel + " [" + profile.id + "] id=" + hlsId + " owner=" + (ownerKey || "anon"));
    logPlaybackEvent({
      kind: "hls-live",
      owner: ownerKey || "anon",
      profile: profile.id,
      mode: sess.modeLabel,
      reason: plan.transcode ? (forceTranscode ? "fallback transcode" : "transcode") : "direct",
    });

    var ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "ignore", "pipe"] });
    var chunk = { ff: ff, chunkDir: null, aborted: false, pollTimer: null };
    sess.chunkInFlight = chunk;

    var ready = false;
    var deadline = Date.now() + 14000;
    var m3u8Path = path.join(outDir, "index.m3u8");

    ff.stderr.on("data", function (c) {
      var line = String(c || "").trim();
      if (line && !/deprecated pixel format|Skipping NAL unit/i.test(line)) {
        console.log("[hls-live/ff]", line.slice(0, 200));
      }
    });

    chunk.pollTimer = setInterval(function () {
      if (chunk.aborted || sess.closed) return;
      if (fs.existsSync(m3u8Path)) {
        try {
          var txt = fs.readFileSync(m3u8Path, "utf8");
          var segs = (txt.match(/live_\d+\.ts/g) || []).length;
          if (segs >= 1) {
            ready = true;
            clearInterval(chunk.pollTimer);
            chunk.pollTimer = null;
            hlsSessions[hlsId] = sess;
            if (ownerKey) ownerToHls[ownerKey] = hlsId;
            return finishCb(null, sess);
          }
        } catch (e) {}
      }
      if (!ready && Date.now() > deadline) {
        abortChunk(chunk);
        if (sess.chunkInFlight === chunk) sess.chunkInFlight = null;
        rmDirSafe(outDir);
        try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
        tryPlan(idx + 1);
      }
    }, 120);

    ff.on("error", function () {
      if (chunk.aborted) return;
      if (chunk.pollTimer) { clearInterval(chunk.pollTimer); chunk.pollTimer = null; }
      if (sess.chunkInFlight === chunk) sess.chunkInFlight = null;
      if (!ready && !sess.closed) {
        rmDirSafe(outDir);
        try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
        return tryPlan(idx + 1);
      }
    });

    ff.on("close", function () {
      if (chunk.aborted) return;
      if (chunk.pollTimer) { clearInterval(chunk.pollTimer); chunk.pollTimer = null; }
      if (sess.chunkInFlight === chunk) sess.chunkInFlight = null;
      if (!ready && !sess.closed) {
        rmDirSafe(outDir);
        try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
        return tryPlan(idx + 1);
      }
    });
  }

  tryPlan(0);
}

function streamDlnaLiveTs(entry, req, res, callbacks) {
  callbacks = callbacks || {};
  var headers = {
    "Content-Type": "video/mpeg",
    "Accept-Ranges": "none",
    "Cache-Control": "no-cache, no-store",
    "Access-Control-Allow-Origin": "*",
    "transferMode.dlna.org": "Streaming",
    "contentFeatures.dlna.org": DLNA_LIVE_FEATURES,
    Connection: "close",
  };
  if (req.method === "HEAD") {
    res.writeHead(200, headers);
    return res.end();
  }

  killActiveDlnaFf();
  var profile = resolveDeviceProfile(entry.deviceProfile || "samsung_dlna");
  var plans = [];
  if (!entry.forceTranscode) {
    plans.push({ transcode: false, useVaapi: false, hwDecode: false, maxHeight: 0, profile: profile });
  }
  if (HAS_VAAPI) {
    plans.push({ transcode: true, useVaapi: true, hwDecode: false, maxHeight: entry.maxHeight || 0, profile: profile });
    plans.push({ transcode: true, useVaapi: true, hwDecode: true, maxHeight: entry.maxHeight || 0, profile: profile });
  }
  plans.push({ transcode: true, useVaapi: false, hwDecode: false, maxHeight: entry.maxHeight || 0, profile: profile });

  var closed = false;
  var currentFf = null;
  function killOwn() {
    if (currentFf) {
      try { currentFf.kill("SIGKILL"); } catch (e) {}
      if (activeDlnaFf === currentFf) activeDlnaFf = null;
      currentFf = null;
    }
  }
  res.on("close", function () {
    if (!res.writableFinished) {
      closed = true;
      killOwn();
    }
  });

  function tryPlan(idx) {
    if (closed || res.writableEnded) return;
    if (idx >= plans.length) {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      return res.end("Error streaming DLNA Live");
    }
    var plan = plans[idx];
    var args = [
      "-hide_banner", "-loglevel", "warning", "-nostdin",
      "-fflags", "+genpts+discardcorrupt+nobuffer",
      "-probesize", "512K", "-analyzeduration", "500000",
    ];
    if (/^https?:\/\//i.test(entry.proxyPath)) {
      args.push("-rw_timeout", "15000000", "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "4");
      if (/^https:/i.test(entry.proxyPath)) args.push("-tls_verify", "0");
    }
    if (plan.useVaapi) {
      args.push("-init_hw_device", "vaapi=va:/dev/dri/renderD128", "-filter_hw_device", "va");
      if (plan.hwDecode) args.push("-hwaccel", "vaapi", "-hwaccel_device", "va", "-hwaccel_output_format", "vaapi");
    }
    args.push("-i", entry.proxyPath, "-map", "0:v:0", "-map", "0:a:0?");
    if (!plan.transcode) {
      args.push("-c:v", "copy", "-c:a", "copy", "-max_muxing_queue_size", "2048");
    } else {
      pushVideoEncodeArgs(args, plan, true, { height: 0 });
      args.push("-af", "aresample=async=1:min_hard_comp=0.100000", "-c:a", "aac", "-ac", "2", "-b:a", "160k", "-ar", "48000", "-max_muxing_queue_size", "2048");
    }
    args.push("-flush_packets", "1", "-mpegts_flags", "+resend_headers", "-f", "mpegts", "pipe:1");

    var modeLabel = plan.transcode ? (plan.useVaapi ? "LIVE VA-API" : "LIVE CPU") : "LIVE Direct Copy";
    if (callbacks.onMode) callbacks.onMode(modeLabel);
    var ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });
    currentFf = ff;
    activeDlnaFf = ff;

    var sentBytes = false;
    var retried = false;
    var startTimer = setTimeout(function () {
      if (!sentBytes && !closed) { try { ff.kill("SIGKILL"); } catch (e) {} }
    }, 16000);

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
    ff.on("close", function () {
      clearTimeout(startTimer);
      if (activeDlnaFf === ff) activeDlnaFf = null;
      if (!sentBytes && !retried && !closed && idx + 1 < plans.length) { retried = true; return tryPlan(idx + 1); }
      if (!sentBytes && !res.headersSent && !closed) res.writeHead(502, { "Content-Type": "text/plain" });
      if (!res.writableEnded) res.end();
    });
  }
  tryPlan(0);
}

// ============================================================================
// 6. SUBTÍTULOS (SRT <-> WebVTT con desplazamiento exacto)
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
// 7. LIMPIEZA Y APAGADO SEGURO
// ============================================================================
function pruneIdleSessions() {
  var now = Date.now();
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
  readAhead.pruneIdle();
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
  readAhead.shutdownAll();
  rmDirSafe(HLS_ROOT);
}

function getSessionTelemetry() {
  return Object.keys(hlsSessions).map(function (id) {
    var s = hlsSessions[id];
    var playbackSec = Math.max(0, (s.lastRequestedSegIdx || 0) * HLS_SEGMENT_SECONDS);
    var t = s.telemetry || {};
    return {
      hlsId: id,
      owner: s.ownerKey || "anon",
      isLive: !!s.isLive,
      mode: s.modeLabel || "",
      buffered: !!s.bufferedUrl,
      speed: t.speed || 0,
      fps: t.fps || 0,
      generatedSec: Math.floor(s.generatedDuration || 0),
      aheadSec: Math.max(0, Math.floor((s.generatedDuration || 0) - playbackSec)),
      paused: !!(s.chunkInFlight && s.chunkInFlight.paused),
      reconnects: t.reconnects || 0,
      ended: !!s.endedCleanly,
    };
  });
}

module.exports = {
  HAS_VAAPI: HAS_VAAPI,
  HAS_FFPROBE: HAS_FFPROBE,
  DEVICE_PROFILES: DEVICE_PROFILES,
  resolveDeviceProfile: resolveDeviceProfile,
  explainTranscodeReason: explainTranscodeReason,
  buildPlans: buildPlans,
  logPlaybackEvent: logPlaybackEvent,
  getPlaybackLogs: getPlaybackLogs,
  langLabel: langLabel,
  langFamily: langFamily,
  parseAudioTracksString: parseAudioTracksString,
  pickPreferredAudio: pickPreferredAudio,
  pickMatchingSubtitle: pickMatchingSubtitle,
  probeStream: probeStream,
  canDirectCopy: canDirectCopy,
  canDirectCopyAudio: canDirectCopyAudio,
  startHlsSession: startHlsSession,
  startLiveHlsSession: startLiveHlsSession,
  stopHlsSession: stopHlsSession,
  stopOwnerHls: stopOwnerHls,
  getTranscodedDuration: getTranscodedDuration,
  serveHlsFile: serveHlsFile,
  streamDlnaTs: streamDlnaTs,
  streamDlnaLiveTs: streamDlnaLiveTs,
  killActiveDlnaFf: killActiveDlnaFf,
  streamWebMp4: streamWebMp4,
  killWebMp4: killWebMp4,
  convertToWebVtt: convertToWebVtt,
  convertToShiftedSrt: convertToShiftedSrt,
  pruneIdleSessions: pruneIdleSessions,
  shutdownAll: shutdownAll,
  getSessionTelemetry: getSessionTelemetry,
  getStats: function () {
    var activeFf = 0;
    Object.keys(hlsSessions).forEach(function (id) {
      if (hlsSessions[id] && hlsSessions[id].chunkInFlight) activeFf += 1;
    });
    return {
      activeHls: Object.keys(hlsSessions).length,
      activeHlsFfmpeg: activeFf,
      activeMp4: Object.keys(activeWebMp4).length,
      activeDlna: activeDlnaFf ? 1 : 0,
      cachedProbes: Object.keys(probeCache).length,
      readAhead: readAhead.getStats(),
      sessions: getSessionTelemetry(),
    };
  },
};
