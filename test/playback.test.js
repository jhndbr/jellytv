"use strict";

var assert = require("assert");
var http = require("http");
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var execFileSync = require("child_process").execFileSync;

var streamEngine = require("../stream-engine");
var proxy = require("../proxy");
var readAhead = require("../read-ahead");

function runUnitTests() {
  var hevc1080 = {
    videoCodec: "hevc",
    isHevc: true,
    height: 1080,
    is10Bit: false,
    isHdr: false,
    audioTracks: [
      { codec: "aac", channels: 2, sampleRate: 48000 },
      { codec: "ac3", channels: 6, sampleRate: 48000 },
    ],
  };
  var h264_720 = {
    videoCodec: "h264",
    isHevc: false,
    height: 720,
    is10Bit: false,
    isHdr: false,
    audioTracks: [{ codec: "aac", channels: 2, sampleRate: 48000 }],
  };
  var unknownHevc = {
    videoCodec: "hevc",
    isHevc: true,
    height: 0,
    is10Bit: false,
    isHdr: false,
    audioTracks: [],
  };

  // 1. Matriz de perfiles: Roku 4K y Samsung conservan Direct Copy HEVC + AC3 5.1
  assert.strictEqual(streamEngine.canDirectCopy(hevc1080, 0, "roku_4k"), true, "roku_4k debe copiar HEVC");
  assert.strictEqual(streamEngine.canDirectCopyAudio(hevc1080, 1, "roku_4k"), true, "roku_4k debe copiar AC3 5.1");
  assert.strictEqual(streamEngine.canDirectCopy(hevc1080, 0, "samsung_dlna"), true, "samsung_dlna debe copiar HEVC");
  assert.strictEqual(streamEngine.canDirectCopyAudio(hevc1080, 1, "samsung_dlna"), true, "samsung_dlna debe copiar AC3 5.1");

  // Google TV (modo seguro TS por defecto): copia H.264 + AAC, transcodifica HEVC y AC3
  assert.strictEqual(streamEngine.canDirectCopy(h264_720, 0, "googletv"), true, "googletv debe copiar H.264");
  assert.strictEqual(streamEngine.canDirectCopyAudio(hevc1080, 0, "googletv"), true, "googletv debe copiar AAC");
  if (process.env.GOOGLETV_HEVC_FMP4 !== "1") {
    assert.strictEqual(streamEngine.canDirectCopy(hevc1080, 0, "googletv"), false, "googletv TS debe transcodificar HEVC");
  }
  assert.strictEqual(streamEngine.canDirectCopyAudio(hevc1080, 1, "googletv"), false, "googletv debe recodificar AC3 a AAC");

  // Legacy: nunca copia HEVC ni 5.1
  assert.strictEqual(streamEngine.canDirectCopy(hevc1080, 0, "chromecast_legacy"), false);
  assert.strictEqual(streamEngine.canDirectCopy(hevc1080, 0, "roku_legacy"), false);
  assert.strictEqual(streamEngine.canDirectCopyAudio(hevc1080, 1, "roku_legacy"), false);

  // 2. Guardia anti-upscaling (bug 2160p): height=0 en perfiles 4K nunca debe escalar a 2160p
  ["googletv", "roku_4k", "samsung_dlna", "web"].forEach(function (prof) {
    var plan = streamEngine.buildPlans(unknownHevc, { deviceProfile: prof, maxHeight: 0 })[0];
    assert.strictEqual(plan.maxHeight, 0, prof + " no debe hacer upscaling cuando height=0");
  });
  // Si el video es 720p y se pide 1080p, no debe escalar hacia arriba
  var noUpscale = streamEngine.buildPlans(h264_720, { deviceProfile: "googletv", maxHeight: 1080, forceTranscode: true })[0];
  assert.strictEqual(noUpscale.maxHeight, 0, "720p con maxHeight=1080 no debe escalar hacia arriba");
  // Si el video es 1080p y se pide 720p, sí debe bajar a 720
  var downscale = streamEngine.buildPlans(hevc1080, { deviceProfile: "googletv", maxHeight: 720 })[0];
  assert.strictEqual(downscale.maxHeight, 720, "1080p con maxHeight=720 debe bajar a 720p");

  // 3. Proxy hostPrefs: recordar degradación HTTPS -> HTTP por hostname
  var learned = { url: "http://cdn-test.example.invalid/video.ts", _retriedProtocol: true };
  proxy.rememberHostPref(learned);
  var fresh = { url: "https://cdn-test.example.invalid/other.ts" };
  proxy.applyHostPref(fresh);
  assert.strictEqual(fresh.url, "http://cdn-test.example.invalid/other.ts", "proxy debe aplicar forceHttp recordado");
  assert.strictEqual(fresh._triedMaskSni, true, "proxy no debe reintentar maskSni tras forceHttp");

  console.log("[test] Unit tests OK");
}

function runReadAheadTest(cb) {
  var totalBytes = 1536 * 1024; // 1.5 MB
  var payload = crypto.randomBytes(totalBytes);
  var originServer = http.createServer(function (req, res) {
    var m = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ""));
    if (!m) {
      res.writeHead(200, { "Content-Length": totalBytes, "Accept-Ranges": "bytes", "Content-Type": "video/mp2t" });
      return res.end(payload);
    }
    var start = parseInt(m[1], 10);
    var end = m[2] ? Math.min(totalBytes - 1, parseInt(m[2], 10)) : totalBytes - 1;
    res.writeHead(206, {
      "Content-Type": "video/mp2t",
      "Accept-Ranges": "bytes",
      "Content-Range": "bytes " + start + "-" + end + "/" + totalBytes,
      "Content-Length": end - start + 1,
    });
    res.end(payload.subarray(start, end + 1));
  });

  originServer.listen(0, "127.0.0.1", function () {
    var p = originServer.address().port;
    var srcUrl = "http://127.0.0.1:" + p + "/movie.ts";
    readAhead.ensureBuffer(srcUrl, { isLive: false }, function (err, info) {
      assert.ifError(err);
      assert.strictEqual(info.buffered, true, "read-ahead debe activarse con soporte Range");
      var reqStart = 524288;
      var reqEnd = 786431;
      http.get(info.url, { headers: { Range: "bytes=" + reqStart + "-" + reqEnd } }, function (res) {
        assert.strictEqual(res.statusCode, 206);
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          var got = Buffer.concat(chunks);
          var expected = payload.subarray(reqStart, reqEnd + 1);
          assert.strictEqual(got.length, expected.length, "longitud Range debe coincidir");
          assert.strictEqual(Buffer.compare(got, expected), 0, "bytes Range deben coincidir exactamente");
          readAhead.stopBuffer(info.id);
          originServer.close(function () {
            console.log("[test] Read-ahead Range test OK");
            cb();
          });
        });
      }).on("error", cb);
    });
  });
}

function runHlsIntegrationTest(cb) {
  var tmpSrc = path.join("/tmp", "jellytv_test_hevc_" + process.pid + ".ts");
  try {
    execFileSync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=24:duration=6",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
      "-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-ar", "48000", "-ac", "2",
      "-f", "mpegts", tmpSrc,
    ], { stdio: "ignore", timeout: 15000 });
  } catch (e) {
    console.log("[test] Saltando test de integración FFmpeg:", e.message);
    return cb();
  }

  streamEngine.probeStream(tmpSrc, function (pErr, info) {
    assert.ifError(pErr);
    assert(info && info.videoCodec === "hevc", "ffprobe debe detectar HEVC");
    assert.strictEqual(info.height, 720, "ffprobe debe detectar 720p");
    assert(info.audioTracks.length >= 1 && info.audioTracks[0].codec === "aac", "ffprobe debe detectar AAC");

    var entry = {
      proxyPath: tmpSrc,
      videoCodec: info.videoCodec,
      isHevc: true,
      height: info.height,
      width: info.width,
      is10Bit: info.is10Bit,
      isHdr: info.isHdr,
      duration: info.duration || 6,
      probeOk: true,
      audioTracks: info.audioTracks,
      subtitles: [],
    };

    streamEngine.startHlsSession(entry, {
      ownerKey: "test:integration",
      deviceProfile: "googletv",
      audio: 0,
      maxHeight: 0,
      skipReadAhead: true,
    }, function (hErr, sess) {
      assert.ifError(hErr);
      assert(sess && sess.hlsId, "debe devolver hlsId");
      assert(/AAC Copy/i.test(sess.modeLabel), "debe copiar AAC sin recodificar: " + sess.modeLabel);
      assert(!/2160p/i.test(sess.modeLabel), "no debe escalar a 2160p: " + sess.modeLabel);

      var m3u8 = fs.readFileSync(path.join(sess.hlsDir, "index.m3u8"), "utf8");
      assert(m3u8.indexOf("#EXT-X-DISCONTINUITY") === -1, "no debe tener discontinuidades");
      assert(/seg_00000\.(?:ts|m4s)/.test(m3u8), "debe publicar seg_00000.(ts|m4s)");
      if (sess.isFmp4) {
        assert(fs.existsSync(path.join(sess.hlsDir, "init.mp4")), "fMP4 debe publicar init.mp4");
      }

      var stats = streamEngine.getStats();
      assert(Array.isArray(stats.sessions) && stats.sessions.length >= 1, "debe exponer telemetría de sesiones");

      streamEngine.stopHlsSession(sess.hlsId);
      try { fs.unlinkSync(tmpSrc); } catch (e) {}
      console.log("[test] HLS integration test OK (" + sess.modeLabel + ")");
      cb();
    });
  });
}

runUnitTests();
runReadAheadTest(function (err) {
  if (err) { console.error(err); process.exit(1); }
  runHlsIntegrationTest(function (err2) {
    streamEngine.shutdownAll();
    if (err2) { console.error(err2); process.exit(1); }
    console.log("[test] TODOS LOS TESTS PASARON");
    process.exit(0);
  });
});
