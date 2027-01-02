"use strict";

/**
 * Gestor de sesiones de Cast a TV para JellyTV (Google TV, Samsung DLNA y Roku):
 *  - Ciclo de vida unificado para VOD y TV en Vivo
 *  - Pre-lanzamiento en paralelo de Google Cast (CC1AD845) + FFmpeg
 *  - Auto-siguiente episodio con precarga anticipada (~90s antes del final: resolve + ffprobe + read-ahead)
 *  - Control de volumen sin rebote, seek instantáneo en búfer y cambio de canal/episodio
 */

var crypto = require("crypto");

function createCastSessionManager(deps) {
  var castEngine = deps.castEngine;
  var streamEngine = deps.streamEngine;
  var readAhead = deps.readAhead;
  var callVod = deps.callVod;
  var callVodRaw = deps.callVodRaw;
  var resolveLiveChannelDirect = deps.resolveLiveChannelDirect;
  var buildResolvedStreamEntry = deps.buildResolvedStreamEntry;
  var updateServerProgress = deps.updateServerProgress;
  var parseDurationSec = deps.parseDurationSec;
  var webStreamCache = deps.webStreamCache;
  var dlnaStreams = deps.dlnaStreams;
  var getCachedResolvedEntry = deps.getCachedResolvedEntry;
  var setCachedResolvedEntry = deps.setCachedResolvedEntry;
  var resolveCacheKey = deps.resolveCacheKey;
  var getBaseLanUrl = deps.getBaseLanUrl;

  var activeCast = null;
  var castOpSeq = 0;
  var lastCastStopAt = 0;
  var lastStoppedDeviceId = "";

  function buildDeviceInfo(type, host, port, body) {
    var defaultDevName = type === "chromecast" ? "Google TV" : type === "dlna" ? "Samsung TV" : "Roku TV";
    var cachedDevs = (castEngine.getCachedDevices() && castEngine.getCachedDevices().devices) || [];
    var matchedDev = cachedDevs.find(function (d) { return d && d.host === host && d.type === type; }) || null;
    var devModel = String(body.model || (matchedDev && matchedDev.model) || "");
    var devName = String(body.deviceName || (matchedDev && matchedDev.name) || defaultDevName);
    var prof = castEngine.classifyDeviceProfile(type, devModel, devName);
    return {
      id: type + ":" + host + ":" + port,
      name: devName,
      model: devModel,
      host: host,
      port: port,
      dmrPath: body.dmrPath || (matchedDev && matchedDev.dmrPath) || undefined,
      type: type,
      profileId: body.profileId || prof.profileId,
      profileLabel: prof.profileLabel,
    };
  }

  function createDeviceClient(type, host, port, dmrPath, onUpdate, onClose) {
    if (type === "chromecast") return castEngine.createChromecastClient(host, port, onUpdate, onClose);
    if (type === "dlna") return castEngine.createDlnaClient(host, port, onUpdate, onClose, { dmrPath: dmrPath });
    return castEngine.createRokuClient(host, port, onUpdate, onClose);
  }

  function teardown(sendStopToTv, cb) {
    cb = typeof cb === "function" ? cb : function () {};
    streamEngine.killActiveDlnaFf();
    streamEngine.stopOwnerHls("cast");
    if (!activeCast) return cb();
    var prev = activeCast;
    activeCast = null;
    if (prev.nextTimer) { clearTimeout(prev.nextTimer); prev.nextTimer = null; }
    if (prev.client) {
      if (sendStopToTv) {
        lastCastStopAt = Date.now();
        lastStoppedDeviceId = (prev.device && prev.device.id) || "";
        var done = false;
        var finish = function () {
          if (done) return;
          done = true;
          try { prev.client.destroy(); } catch (e) {}
          cb();
        };
        var guard = setTimeout(finish, 1100);
        try {
          prev.client.stop(function () {
            clearTimeout(guard);
            finish();
          });
        } catch (e) {
          clearTimeout(guard);
          finish();
        }
        return;
      }
      try { prev.client.destroy(); } catch (e) {}
    }
    cb();
  }

  function getNextSeasonObj(cast) {
    if (!cast || !Array.isArray(cast.seasons) || cast.seasons.length < 2) return null;
    var curIdx = cast.seasons.findIndex(function (s) { return s && s.id === cast.seriesId; });
    if (curIdx >= 0 && curIdx < cast.seasons.length - 1) return cast.seasons[curIdx + 1];
    return null;
  }

  function hasNextCastEpisode(cast) {
    if (!cast || !cast.seriesId) return false;
    var eps = cast.episodes || [];
    if (cast.epIndex >= 0 && cast.epIndex < eps.length - 1) return true;
    if (cast.epIndex >= 0 && cast.epIndex === eps.length - 1 && getNextSeasonObj(cast)) return true;
    return false;
  }

  function hasPrevCastEpisode(cast) {
    return !!(cast && cast.seriesId && Array.isArray(cast.episodes) && cast.epIndex > 0);
  }

  function getNextEpisodePreview(cast) {
    if (!cast || !cast.seriesId) return "";
    var eps = cast.episodes || [];
    if (cast.epIndex >= 0 && cast.epIndex < eps.length - 1) {
      var nxt = eps[cast.epIndex + 1];
      var num = nxt.number || (cast.epIndex + 2);
      var nm = String(nxt.title || ("Episodio " + num)).replace(/^.*_[0-9]+$/, "Episodio " + num);
      return "Ep " + num + (nm && nm !== "Episodio " + num ? " · " + nm : "");
    }
    var nextSeason = getNextSeasonObj(cast);
    if (nextSeason) return "Temporada " + (nextSeason.number || "siguiente") + " · Ep 1";
    return "";
  }

  function hydrateCastEpisodeQueue(cast) {
    if (!cast || !cast.seriesId) return;
    var sid = cast.seriesId;
    var cid = cast.contentId;
    callVod("detail", { contentId: sid }, function (err, det) {
      if (err || !det || !activeCast || activeCast.seriesId !== sid) return;
      var eps = Array.isArray(det.episodes) ? det.episodes : [];
      var rawSeasons = Array.isArray(det.seasons) ? det.seasons : [];
      var seen = {};
      var seasons = rawSeasons.filter(function (s) {
        if (!s || !s.id || seen[s.id]) return false;
        seen[s.id] = true;
        return true;
      });
      if (eps.length && (!activeCast.episodes || !activeCast.episodes.length)) {
        activeCast.episodes = eps.map(function (e, i) {
          return { id: e.id, number: e.number || (i + 1), title: e.title || ("Episodio " + (e.number || (i + 1))), duration: e.duration || "" };
        });
      }
      if (seasons.length) activeCast.seasons = seasons;
      var foundIdx = (activeCast.episodes || []).findIndex(function (e) { return e.id === cid; });
      if (foundIdx >= 0) activeCast.epIndex = foundIdx;
    });
  }

  // Precarga anticipada del siguiente episodio (~90s antes del final: resolve + ffprobe + read-ahead)
  function preloadNextEpisodeIfNeeded(cast, realPos) {
    if (!cast || !cast.seriesId || !cast.autoNextEnabled || cast.preloadingNext) return;
    if (!cast.duration || cast.duration < 180 || cast.duration - realPos > 95) return;
    var eps = cast.episodes || [];
    if (cast.epIndex < 0 || cast.epIndex >= eps.length - 1) return;
    var nextEp = eps[cast.epIndex + 1];
    if (!nextEp || !nextEp.id || cast.preloadedNextId === nextEp.id) return;

    var key = resolveCacheKey(nextEp.id, cast.seriesId, undefined);
    if (getCachedResolvedEntry(key)) {
      cast.preloadedNextId = nextEp.id;
      return;
    }

    cast.preloadingNext = true;
    cast.preloadedNextId = nextEp.id;
    var sid = cast.seriesId;
    console.log("[cast-preload] Precargando siguiente episodio en segundo plano: Ep " + (nextEp.number || (cast.epIndex + 2)));
    callVodRaw("resolve", { contentId: nextEp.id, seriesContentId: sid }, function (rErr, data) {
      if (rErr || !data || !data.returnValue || !data.proxyPath) {
        if (activeCast === cast) cast.preloadingNext = false;
        return;
      }
      buildResolvedStreamEntry(data, function (entry) {
        setCachedResolvedEntry(key, entry, { name: data.name || "" });
        if (readAhead && entry && entry.proxyPath) {
          readAhead.ensureBuffer(entry.proxyPath, { isLive: false }, function () {});
        }
        if (activeCast === cast) cast.preloadingNext = false;
      }, key);
    });
  }

  function getStatusSnapshot() {
    if (!activeCast) return { active: false };
    var isLive = !!activeCast.isLive;
    var realPos = isLive ? 0 : Math.max(0, Math.floor((activeCast.seekOffset || 0) + (activeCast.currentTime || 0)));
    var channels = activeCast.channels || [];
    var chIdx = typeof activeCast.channelIndex === "number" ? activeCast.channelIndex : -1;
    var hasNextCh = isLive && channels.length > 1 && chIdx >= 0;
    var hasPrevCh = isLive && channels.length > 1 && chIdx >= 0;
    var nextChName = hasNextCh ? (channels[(chIdx + 1) % channels.length].name || "") : "";
    return {
      active: true,
      isLive: isLive,
      device: activeCast.device,
      contentId: activeCast.contentId,
      seriesId: activeCast.seriesId,
      channelCode: activeCast.channelCode || "",
      title: activeCast.title,
      subtitle: activeCast.subtitle,
      poster: activeCast.poster,
      playerState: activeCast.playerState || "BUFFERING",
      currentTime: realPos,
      duration: isLive ? 0 : (activeCast.duration || 0),
      volume: activeCast.volume,
      audioIndex: activeCast.audioIndex,
      audioTracks: isLive ? [] : (activeCast.audioTracks || []),
      subtitles: isLive ? [] : (activeCast.subtitles || []),
      subIndex: isLive ? -1 : activeCast.subIndex,
      maxHeight: activeCast.maxHeight || 0,
      modeLabel: activeCast.modeLabel || "",
      profileLabel: (activeCast.device && activeCast.device.profileLabel) || "",
      error: activeCast.error || "",
      isSeries: !isLive && !!activeCast.seriesId,
      epIndex: activeCast.epIndex,
      totalEpisodes: (activeCast.episodes || []).length,
      hasNextEpisode: isLive ? hasNextCh : hasNextCastEpisode(activeCast),
      hasPrevEpisode: isLive ? hasPrevCh : hasPrevCastEpisode(activeCast),
      nextEpisodeTitle: isLive ? nextChName : getNextEpisodePreview(activeCast),
      hasNextChannel: hasNextCh,
      hasPrevChannel: hasPrevCh,
      channelIndex: chIdx,
      totalChannels: channels.length,
      autoNextEnabled: !isLive && !!activeCast.autoNextEnabled,
      upNextStatus: activeCast.upNextStatus || "",
    };
  }

  function launchVodOnCurrentSession(startSec, audioIdx, subIdx, cb, forceTranscode) {
    var cast = activeCast;
    if (!cast || !cast.streamEntry) return cb(new Error("Sin sesión de Cast activa"));
    streamEngine.stopOwnerHls("cast");
    if (cast.nextTimer) { clearTimeout(cast.nextTimer); cast.nextTimer = null; }

    var offset = Math.max(0, Math.floor(Number(startSec) || 0));
    var aIdx = Math.max(0, parseInt(audioIdx, 10) || 0);
    var sIdx = subIdx !== undefined && subIdx !== null ? parseInt(subIdx, 10) : cast.subIndex;
    var sessionNonce = crypto.randomBytes(6).toString("hex");

    cast.sessionNonce = sessionNonce;
    cast.loadingMedia = true;
    cast.ffEndedCleanly = false;
    cast.hlsId = "";
    cast.seekOffset = offset;
    cast.currentTime = 0;
    cast.audioIndex = aIdx;
    cast.subIndex = isNaN(sIdx) ? -1 : sIdx;
    cast.playerState = "BUFFERING";
    cast.error = "";

    var isStillValid = function () {
      return activeCast === cast && cast.sessionNonce === sessionNonce;
    };

    var baseLan = getBaseLanUrl();
    var selSub = cast.subIndex >= 0 && cast.subtitles && cast.subtitles[cast.subIndex]
      ? cast.subtitles[cast.subIndex]
      : null;
    var srtUrl = selSub ? (baseLan + selSub.url.replace(/^\/sub\?/, "/sub-srt?") + "&offset=" + offset) : "";

    // 1) Samsung Smart TV / DLNA -> MPEG-TS
    if (cast.device && cast.device.type === "dlna") {
      streamEngine.killActiveDlnaFf();
      var dlnaToken = crypto.randomBytes(8).toString("hex");
      dlnaStreams[dlnaToken] = Object.assign({}, cast.streamEntry, {
        at: Date.now(),
        sessionNonce: sessionNonce,
        start: offset,
        audio: aIdx,
        maxHeight: cast.maxHeight || 0,
        deviceProfile: cast.device,
        forceTranscode: !!forceTranscode,
        subtitleUrl: srtUrl,
      });
      cast.modeLabel = !forceTranscode && streamEngine.canDirectCopy(cast.streamEntry, cast.maxHeight, cast.device)
        ? "Direct Copy"
        : (streamEngine.HAS_VAAPI ? "VA-API H.264" : "CPU H.264");
      var dlnaUrl = baseLan + "/dlna-stream/" + dlnaToken + ".ts";
      return cast.client.play({
        url: dlnaUrl,
        contentType: "video/mpeg",
        title: cast.title + (cast.subtitle ? " · " + cast.subtitle : ""),
        subtitle: cast.subtitle,
        poster: cast.poster,
        duration: Math.max(0, (cast.duration || 0) - offset),
        subtitleUrl: srtUrl,
      }, function (playErr) {
        if (!isStillValid()) return cb(new Error("Sesión cancelada"));
        cast.loadingMedia = false;
        if (playErr) {
          cast.error = playErr.message;
          return cb(playErr);
        }
        cast.playerState = "PLAYING";
        cb(null, getStatusSnapshot());
      });
    }

    // 2) Google TV / Chromecast y Roku -> HLS unificado con pre-lanzamiento en paralelo
    var hlsDone = false;
    var tvReadyDone = !(cast.client && typeof cast.client.ensureReady === "function");
    var readySess = null;
    var hlsStartErr = null;
    var playTriggered = false;

    function maybeStartPlayback() {
      if (playTriggered || !hlsDone || !tvReadyDone) return;
      playTriggered = true;
      if (!isStillValid()) {
        if (readySess && readySess.hlsId) streamEngine.stopHlsSession(readySess.hlsId);
        return cb(new Error("Sesión cancelada"));
      }
      if (hlsStartErr || !readySess) {
        cast.loadingMedia = false;
        cast.error = (hlsStartErr && hlsStartErr.message) || "No se pudo iniciar la transmisión HLS";
        return cb(hlsStartErr || new Error(cast.error));
      }
      var sess = readySess;
      cast.hlsId = sess.hlsId;
      cast.modeLabel = sess.modeLabel;

      var hlsUrl = baseLan + "/hls/" + sess.hlsId + "/index.m3u8";
      var absSubs = (cast.subtitles || []).map(function (s) {
        return { lang: s.lang, label: s.label, url: baseLan + s.url + "&offset=" + offset };
      });

      cast.client.play({
        url: hlsUrl,
        contentType: "application/vnd.apple.mpegurl",
        title: cast.title,
        subtitle: cast.subtitle,
        poster: cast.poster,
        subtitles: absSubs,
        subtitleUrl: srtUrl,
        activeSubTrackId: cast.subIndex >= 0 ? cast.subIndex + 1 : 0,
        isFmp4: !!sess.isFmp4,
        skipRelaunchOnLoadFailed: !forceTranscode && /^Direct Copy/i.test(cast.modeLabel || ""),
      }, function (playErr) {
        if (!isStillValid()) {
          streamEngine.stopHlsSession(sess.hlsId);
          return cb(new Error("Sesión cancelada"));
        }
        if (playErr && playErr.isLoadFailed && !forceTranscode && /^Direct Copy/i.test(cast.modeLabel || "")) {
          console.log("[cast] TV rechazó Direct Copy (" + playErr.message + "), cambiando automáticamente a transcodificación...");
          streamEngine.logPlaybackEvent({
            kind: "cast-fallback",
            device: (cast.device && cast.device.name) || "",
            profile: (cast.device && cast.device.profileId) || "",
            error: playErr.message,
          });
          return launchVodOnCurrentSession(offset, aIdx, sIdx, cb, true);
        }
        cast.loadingMedia = false;
        if (playErr) {
          cast.error = playErr.message;
          streamEngine.logPlaybackEvent({
            kind: "cast-error",
            device: (cast.device && cast.device.name) || "",
            profile: (cast.device && cast.device.profileId) || "",
            error: playErr.message,
          });
          return cb(playErr);
        }
        cast.playerState = "PLAYING";
        cb(null, getStatusSnapshot());
      });
    }

    if (!tvReadyDone) {
      cast.client.ensureReady(function () {
        tvReadyDone = true;
        maybeStartPlayback();
      });
    }

    streamEngine.startHlsSession(cast.streamEntry, {
      ownerKey: "cast",
      start: offset,
      audio: aIdx,
      maxHeight: cast.maxHeight || 0,
      deviceProfile: cast.device,
      forceTranscode: !!forceTranscode,
      onEndedCleanly: function () {
        if (isStillValid()) cast.ffEndedCleanly = true;
      },
    }, function (hlsErr, sess) {
      hlsDone = true;
      hlsStartErr = hlsErr || null;
      readySess = sess || null;
      maybeStartPlayback();
    });
  }

  function launchLiveOnCurrentSession(cb, forceTranscode) {
    var cast = activeCast;
    if (!cast || !cast.liveStream) return cb(new Error("Sin canal en vivo activo"));
    streamEngine.stopOwnerHls("cast");
    if (cast.nextTimer) { clearTimeout(cast.nextTimer); cast.nextTimer = null; }

    var sessionNonce = crypto.randomBytes(6).toString("hex");
    cast.sessionNonce = sessionNonce;
    cast.loadingMedia = true;
    cast.hlsId = "";
    cast.playerState = "BUFFERING";
    cast.error = "";

    var isStillValid = function () {
      return activeCast === cast && cast.sessionNonce === sessionNonce;
    };
    var baseLan = getBaseLanUrl();

    if (cast.device && cast.device.type === "dlna") {
      streamEngine.killActiveDlnaFf();
      var dlnaToken = crypto.randomBytes(8).toString("hex");
      dlnaStreams[dlnaToken] = {
        at: Date.now(),
        sessionNonce: sessionNonce,
        proxyPath: cast.liveStream.localProxyPath,
        isLive: true,
        maxHeight: cast.maxHeight || 0,
        deviceProfile: cast.device,
        forceTranscode: !!forceTranscode,
      };
      cast.modeLabel = forceTranscode ? (streamEngine.HAS_VAAPI ? "LIVE VA-API" : "LIVE CPU") : "LIVE Direct Copy";
      var dlnaUrl = baseLan + "/dlna-stream/" + dlnaToken + ".ts";
      return cast.client.play({
        url: dlnaUrl,
        contentType: "video/mpeg",
        title: cast.title,
        subtitle: "TV en Vivo",
        poster: cast.poster,
        isLive: true,
      }, function (playErr) {
        if (!isStillValid()) return cb(new Error("Sesión cancelada"));
        cast.loadingMedia = false;
        if (playErr) {
          cast.error = playErr.message;
          return cb(playErr);
        }
        cast.playerState = "PLAYING";
        cb(null, getStatusSnapshot());
      });
    }

    var liveHlsDone = false;
    var liveTvReady = !(cast.client && typeof cast.client.ensureReady === "function");
    var liveSess = null;
    var liveHlsErr = null;
    var livePlayTriggered = false;

    function maybeStartLivePlayback() {
      if (livePlayTriggered || !liveHlsDone || !liveTvReady) return;
      livePlayTriggered = true;
      if (!isStillValid()) {
        if (liveSess && liveSess.hlsId) streamEngine.stopHlsSession(liveSess.hlsId);
        return cb(new Error("Sesión cancelada"));
      }
      if (liveHlsErr || !liveSess) {
        cast.loadingMedia = false;
        cast.error = (liveHlsErr && liveHlsErr.message) || "No se pudo iniciar la transmisión en vivo";
        return cb(liveHlsErr || new Error(cast.error));
      }
      var sess = liveSess;
      cast.hlsId = sess.hlsId;
      cast.modeLabel = sess.modeLabel;
      var hlsUrl = baseLan + "/hls/" + sess.hlsId + "/index.m3u8";
      cast.client.play({
        url: hlsUrl,
        contentType: "application/vnd.apple.mpegurl",
        title: cast.title,
        subtitle: "TV en Vivo",
        poster: cast.poster,
        isLive: true,
        skipRelaunchOnLoadFailed: !forceTranscode && /^LIVE Direct Copy/i.test(cast.modeLabel || ""),
      }, function (playErr) {
        if (!isStillValid()) {
          streamEngine.stopHlsSession(sess.hlsId);
          return cb(new Error("Sesión cancelada"));
        }
        if (playErr && playErr.isLoadFailed && !forceTranscode && /^LIVE Direct Copy/i.test(cast.modeLabel || "")) {
          console.log("[cast-live] TV rechazó LIVE Direct Copy, cambiando a transcodificación...");
          return launchLiveOnCurrentSession(cb, true);
        }
        cast.loadingMedia = false;
        if (playErr) {
          cast.error = playErr.message;
          return cb(playErr);
        }
        cast.playerState = "PLAYING";
        cb(null, getStatusSnapshot());
      });
    }

    if (!liveTvReady) {
      cast.client.ensureReady(function () {
        liveTvReady = true;
        maybeStartLivePlayback();
      });
    }

    streamEngine.startLiveHlsSession(cast.liveStream.localProxyPath, {
      ownerKey: "cast",
      maxHeight: cast.maxHeight || 0,
      deviceProfile: cast.device,
      forceTranscode: !!forceTranscode,
    }, function (hlsErr, sess) {
      liveHlsDone = true;
      liveHlsErr = hlsErr || null;
      liveSess = sess || null;
      maybeStartLivePlayback();
    });
  }

  function switchLiveChannel(delta, cb) {
    cb = cb || function () {};
    if (!activeCast || !activeCast.isLive) return cb(new Error("No hay canal en vivo activo en TV"));
    var cast = activeCast;
    var channels = cast.channels || [];
    if (channels.length < 2) return cb(new Error("No hay otros canales en la lista"));
    var nextIdx = (cast.channelIndex + delta + channels.length) % channels.length;
    var ch = channels[nextIdx];
    if (!ch || !ch.channelCode) return cb(new Error("Canal inválido"));

    cast.upNextStatus = "Sintonizando " + (ch.name || ch.channelCode) + "...";
    cast.playerState = "BUFFERING";
    resolveLiveChannelDirect(ch.channelCode, false, function (rErr, liveStream) {
      if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
      if (rErr || !liveStream) {
        cast.upNextStatus = "";
        cast.error = (rErr && rErr.message) || "No se pudo sintonizar el canal";
        return cb(new Error(cast.error));
      }
      cast.channelIndex = nextIdx;
      cast.channelCode = ch.channelCode;
      cast.contentId = "live:" + ch.channelCode;
      cast.title = ch.name || liveStream.name || ch.channelCode;
      cast.subtitle = "TV en Vivo";
      cast.poster = ch.logo || "";
      cast.liveStream = liveStream;
      cast.upNextStatus = "";
      launchLiveOnCurrentSession(cb);
    });
  }

  function advanceEpisode(delta, isAuto, cb) {
    cb = cb || function () {};
    if (!activeCast || !activeCast.seriesId) return cb(new Error("No hay serie activa en TV"));
    if (activeCast.advancingNext) return cb(null, getStatusSnapshot());

    var cast = activeCast;
    var eps = cast.episodes || [];
    var targetIdx = cast.epIndex + delta;

    function launchResolvedEp(targetSeriesId, targetEpisodes, epIdx, showTitleOverride) {
      var ep = targetEpisodes[epIdx];
      if (!ep || !ep.id) {
        cast.advancingNext = false;
        cast.upNextStatus = "";
        return cb(new Error("No hay más episodios disponibles"));
      }
      var epNum = ep.number || (epIdx + 1);
      var cleanName = String(ep.title || ("Episodio " + epNum)).replace(/^.*_[0-9]+$/, "Episodio " + epNum);
      var epSubLabel = "Episodio " + epNum + (cleanName !== "Episodio " + epNum ? " · " + cleanName : "");

      var prevAudioCode = cast.audioTracks && cast.audioTracks[cast.audioIndex] ? cast.audioTracks[cast.audioIndex].code : "";
      var prevSubLang = cast.subIndex >= 0 && cast.subtitles && cast.subtitles[cast.subIndex] ? cast.subtitles[cast.subIndex].lang : "";

      console.log("[cast-autonext] " + (isAuto ? "Auto-avanzando" : "Cambiando") + " a " + cast.title + " - " + epSubLabel);
      cast.upNextStatus = "Cargando " + epSubLabel + "...";
      cast.playerState = "BUFFERING";

      function startWithEntry(entry) {
        if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
        var nextAudioIdx = streamEngine.pickPreferredAudio(entry.audioTracks, prevAudioCode);
        var nextSubIdx = prevSubLang ? streamEngine.pickMatchingSubtitle(entry.subtitles, prevSubLang) : -1;

        cast.seriesId = targetSeriesId;
        cast.episodes = targetEpisodes;
        cast.epIndex = epIdx;
        cast.contentId = ep.id;
        if (showTitleOverride) cast.title = showTitleOverride;
        cast.subtitle = epSubLabel;
        cast.duration = entry.duration || parseDurationSec(ep.duration) || 0;
        cast.streamEntry = entry;
        cast.audioTracks = entry.audioTracks;
        cast.subtitles = entry.subtitles;
        cast.ffEndedCleanly = false;
        cast.preloadingNext = false;
        cast.preloadedNextId = "";
        cast.upNextStatus = "";

        updateServerProgress(targetSeriesId, {
          item: { id: targetSeriesId, title: cast.title, poster: cast.poster || "", kind: "serie", type: "teleplay" },
          position: 1,
          duration: cast.duration || 0,
          epId: ep.id,
          epLabel: "Ep " + epNum,
        });

        launchVodOnCurrentSession(0, nextAudioIdx, nextSubIdx, function (lErr, snap) {
          cast.advancingNext = false;
          if (lErr) return cb(lErr);
          cb(null, snap);
        });
      }

      // Usar episodio precargado si ya está en caché (0ms resolve + 0ms ffprobe + ya en búfer)
      var cacheKey = resolveCacheKey(ep.id, targetSeriesId, undefined);
      var preloaded = getCachedResolvedEntry(cacheKey);
      if (preloaded && preloaded.entry) {
        console.log("[cast-autonext] Usando episodio precargado al instante");
        return startWithEntry(preloaded.entry);
      }

      callVodRaw("resolve", { contentId: ep.id, seriesContentId: targetSeriesId }, function (rErr, data) {
        if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
        if (rErr || !data || !data.returnValue || !data.proxyPath) {
          cast.advancingNext = false;
          cast.upNextStatus = "";
          cast.error = (rErr && rErr.message) || "Error cargando siguiente episodio";
          return cb(new Error(cast.error));
        }
        buildResolvedStreamEntry(data, function (entry) {
          setCachedResolvedEntry(cacheKey, entry, { name: data.name || "" });
          startWithEntry(entry);
        }, cacheKey);
      });
    }

    cast.advancingNext = true;
    if (targetIdx >= 0 && targetIdx < eps.length) {
      return launchResolvedEp(cast.seriesId, eps, targetIdx);
    }

    if (delta > 0 && targetIdx >= eps.length) {
      var nextSeason = getNextSeasonObj(cast);
      if (nextSeason && nextSeason.id) {
        cast.upNextStatus = "Cargando siguiente temporada...";
        return callVod("detail", { contentId: nextSeason.id }, function (sErr, sDet) {
          if (!activeCast || activeCast !== cast) return cb(new Error("Sesión cancelada"));
          var sEps = !sErr && sDet && Array.isArray(sDet.episodes) ? sDet.episodes : [];
          if (!sEps.length) {
            cast.advancingNext = false;
            cast.upNextStatus = "";
            return cb(new Error("No hay episodios en la siguiente temporada"));
          }
          var mapped = sEps.map(function (e, i) {
            return { id: e.id, number: e.number || (i + 1), title: e.title || ("Episodio " + (e.number || (i + 1))), duration: e.duration || "" };
          });
          launchResolvedEp(nextSeason.id, mapped, 0, (sDet.item && sDet.item.title) || cast.title);
        });
      }
    }

    cast.advancingNext = false;
    cb(new Error("No hay otro episodio disponible"));
  }

  function playVod(body, cb) {
    var host = String(body.host || "").trim();
    var type = castEngine.normalizeType(body.type);
    if (!type) return cb({ statusCode: 400, message: "Tipo de TV no soportado. Usá Google TV, Samsung o Roku." });
    if (!castEngine.isValidHost(host)) return cb({ statusCode: 400, message: "Host del televisor inválido" });
    var rawPort = parseInt(body.port, 10);
    var port = rawPort >= 1 && rawPort <= 65535 ? rawPort : castEngine.DEFAULT_PORTS[type];
    var contentId = String(body.contentId || "").trim();
    var seriesId = String(body.seriesId || "").trim();
    if (!contentId) return cb({ statusCode: 400, message: "Falta contentId del video" });

    var myOpSeq = ++castOpSeq;
    var isStale = function () { return myOpSeq !== castOpSeq; };

    var resolvePayload = { contentId: contentId, seriesContentId: seriesId };
    var trackVal;
    if (body.track !== undefined && body.track !== "" && !isNaN(parseInt(body.track, 10))) {
      trackVal = parseInt(body.track, 10);
      resolvePayload.trackIndex = trackVal;
    }

    function proceedWithEntry(entry, resolvedName) {
      if (isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
      var defaultAudio = body.audio !== undefined && body.audio !== ""
        ? parseInt(body.audio, 10)
        : streamEngine.pickPreferredAudio(entry.audioTracks);

      var deviceInfo = buildDeviceInfo(type, host, port, body);
      var inputEpisodes = Array.isArray(body.episodes) ? body.episodes.map(function (e, idx) {
        return { id: e.id, number: e.number || (idx + 1), title: e.title || "", duration: e.duration || "" };
      }) : [];
      var inputEpIndex = typeof body.epIndex === "number" ? body.epIndex : inputEpisodes.findIndex(function (e) { return e.id === contentId; });

      function buildSessionObj(clientObj, prevVol) {
        return {
          device: deviceInfo,
          client: clientObj,
          streamEntry: entry,
          contentId: contentId,
          seriesId: seriesId,
          episodes: inputEpisodes,
          seasons: Array.isArray(body.seasons) ? body.seasons : [],
          epIndex: inputEpIndex,
          autoNextEnabled: body.autoNext !== false && !!seriesId,
          advancingNext: false,
          preloadingNext: false,
          preloadedNextId: "",
          loadingMedia: false,
          nextTimer: null,
          upNextStatus: "",
          ffEndedCleanly: false,
          sessionNonce: "",
          hlsId: "",
          maxHeight: parseInt(body.maxHeight, 10) || 0,
          title: String(body.title || resolvedName || "JellyTV"),
          subtitle: String(body.subtitle || ""),
          poster: String(body.poster || ""),
          duration: Number(body.duration) || entry.duration || 0,
          audioTracks: entry.audioTracks,
          audioIndex: isNaN(defaultAudio) ? 0 : defaultAudio,
          subtitles: entry.subtitles,
          subIndex: body.subIndex !== undefined ? parseInt(body.subIndex, 10) : -1,
          seekOffset: Math.max(0, Math.floor(Number(body.start) || 0)),
          currentTime: 0,
          playerState: "BUFFERING",
          volume: typeof prevVol === "number" && !isNaN(prevVol) ? prevVol : 1,
          lastVolSetAt: 0,
          modeLabel: "",
          error: "",
        };
      }

      function createAndLaunchFresh() {
        if (isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
        var switchingDifferentTv = !!(activeCast && activeCast.device && activeCast.device.id !== deviceInfo.id);
        teardown(switchingDifferentTv, function () {
          if (isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
          var stopElapsed = Date.now() - lastCastStopAt;
          var cooldownMs = type === "chromecast" && lastStoppedDeviceId === deviceInfo.id && stopElapsed < 650
            ? (650 - stopElapsed)
            : 0;

          setTimeout(function () {
            if (isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
            var boundClient = null;
            var lastProgSavedAt = 0;

            var onUpdate = function (upd) {
              if (!activeCast || activeCast.client !== boundClient) return;
              if (typeof upd.volume === "number" && !isNaN(upd.volume)) {
                if (!activeCast.lastVolSetAt || Date.now() - activeCast.lastVolSetAt > 1200) {
                  activeCast.volume = upd.volume;
                }
              }
              if (activeCast.loadingMedia) return;

              if (upd.playerState) activeCast.playerState = upd.playerState;
              if (typeof upd.currentTime === "number" && !isNaN(upd.currentTime)) activeCast.currentTime = upd.currentTime;
              if (typeof upd.duration === "number" && upd.duration > 30 && activeCast.duration <= 0) {
                activeCast.duration = Math.floor(upd.duration);
              }
              if (upd.error) activeCast.error = upd.error;

              var realPos = Math.max(0, Math.floor((activeCast.seekOffset || 0) + (activeCast.currentTime || 0)));
              var now = Date.now();
              if (realPos > 15 && now - lastProgSavedAt > 15000) {
                lastProgSavedAt = now;
                var pKey = activeCast.seriesId || activeCast.contentId;
                updateServerProgress(pKey, {
                  item: {
                    id: pKey,
                    title: activeCast.title,
                    poster: activeCast.poster || "",
                    kind: activeCast.seriesId ? "serie" : "película",
                    type: activeCast.seriesId ? "teleplay" : "movie",
                  },
                  position: realPos,
                  duration: activeCast.duration || 0,
                  epId: activeCast.seriesId ? activeCast.contentId : "",
                  epLabel: activeCast.seriesId && activeCast.epIndex >= 0
                    ? "Ep " + ((activeCast.episodes && activeCast.episodes[activeCast.epIndex] && activeCast.episodes[activeCast.epIndex].number) || (activeCast.epIndex + 1))
                    : "",
                });
              }

              // Precargar siguiente episodio ~90s antes del final
              preloadNextEpisodeIfNeeded(activeCast, realPos);

              if (activeCast.seriesId && activeCast.autoNextEnabled && !activeCast.advancingNext && hasNextCastEpisode(activeCast)) {
                var finishedChromecast = upd.playerState === "IDLE" && upd.idleReason === "FINISHED";
                var nearEnd = activeCast.duration > 60 && realPos >= activeCast.duration - 35;
                var finishedDlnaOrRoku = upd.idleReason === "STOPPED" && (activeCast.ffEndedCleanly || nearEnd);
                if (finishedChromecast || finishedDlnaOrRoku) {
                  var snapNonce = activeCast.sessionNonce;
                  activeCast.upNextStatus = "Pasando al siguiente episodio...";
                  if (activeCast.nextTimer) clearTimeout(activeCast.nextTimer);
                  activeCast.nextTimer = setTimeout(function () {
                    if (activeCast && activeCast.sessionNonce === snapNonce && !activeCast.advancingNext) {
                      advanceEpisode(1, true);
                    }
                  }, 1600);
                }
              }
            };

            var onClose = function () {
              if (activeCast && activeCast.client === boundClient) {
                streamEngine.stopOwnerHls("cast");
                activeCast = null;
              }
            };

            var client = createDeviceClient(type, host, port, deviceInfo.dmrPath, onUpdate, onClose);
            boundClient = client;

            client.connect(function (cErr) {
              if (isStale()) {
                try { client.destroy(); } catch (e) {}
                return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
              }
              if (cErr) {
                try { client.destroy(); } catch (e) {}
                return cb({ statusCode: 502, message: cErr.message });
              }

              var sessionObj = buildSessionObj(client, 1);
              activeCast = sessionObj;
              if (seriesId) hydrateCastEpisodeQueue(activeCast);

              launchVodOnCurrentSession(sessionObj.seekOffset, sessionObj.audioIndex, sessionObj.subIndex, function (lErr, snap) {
                if (isStale() || activeCast !== sessionObj) {
                  return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
                }
                if (lErr) {
                  if (activeCast === sessionObj) teardown(false);
                  return cb({ statusCode: 502, message: lErr.message });
                }
                cb(null, { ok: true, status: snap });
              });
            });
          }, cooldownMs);
        });
      }

      var canReuseChromecast = type === "chromecast" &&
        activeCast &&
        activeCast.device &&
        activeCast.device.id === deviceInfo.id &&
        activeCast.client &&
        typeof activeCast.client.isAlive === "function" &&
        activeCast.client.isAlive();

      if (canReuseChromecast) {
        var reusedClient = activeCast.client;
        var prevVol = activeCast.volume;
        if (activeCast.nextTimer) { clearTimeout(activeCast.nextTimer); activeCast.nextTimer = null; }
        var reusedSession = buildSessionObj(reusedClient, prevVol);
        activeCast = reusedSession;
        if (seriesId) hydrateCastEpisodeQueue(activeCast);

        return launchVodOnCurrentSession(reusedSession.seekOffset, reusedSession.audioIndex, reusedSession.subIndex, function (lErr, snap) {
          if (isStale() || activeCast !== reusedSession) {
            return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
          }
          if (lErr) {
            console.log("[cast] fallo al reutilizar sesión de Google TV, reconectando limpio:", lErr.message);
            return createAndLaunchFresh();
          }
          cb(null, { ok: true, status: snap });
        });
      }

      createAndLaunchFresh();
    }

    var webTok = String(body.webToken || "").trim();
    var reusedWebEntry = webTok && webStreamCache[webTok] && (Date.now() - webStreamCache[webTok].at < 30 * 60 * 1000)
      ? webStreamCache[webTok]
      : null;
    if (reusedWebEntry) return proceedWithEntry(reusedWebEntry, body.title || "");

    var rCacheKey = resolveCacheKey(contentId, seriesId, trackVal);
    var cachedResolved = getCachedResolvedEntry(rCacheKey);
    if (cachedResolved && cachedResolved.entry) {
      return proceedWithEntry(cachedResolved.entry, (cachedResolved.meta && cachedResolved.meta.name) || "");
    }

    function resolveWithRetry(attempt, done) {
      callVodRaw("resolve", resolvePayload, function (rErr, data) {
        if (isStale()) return done(null, null, true);
        if (!rErr && data && data.returnValue && data.proxyPath) return done(null, data, false);
        if (attempt < 1) {
          console.log("[cast] resolve falló (" + ((rErr && rErr.message) || "sin proxyPath") + "), reintentando...");
          return setTimeout(function () {
            if (isStale()) return done(null, null, true);
            resolveWithRetry(attempt + 1, done);
          }, 600);
        }
        done(rErr || new Error("No se pudo resolver el video para TV"), null, false);
      });
    }

    resolveWithRetry(0, function (rErr, data, cancelled) {
      if (cancelled || isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
      if (rErr || !data) return cb({ statusCode: 502, message: (rErr && rErr.message) || "No se pudo resolver el video para TV" });
      buildResolvedStreamEntry(data, function (entry) {
        setCachedResolvedEntry(rCacheKey, entry, { name: data.name || "" });
        proceedWithEntry(entry, data.name || "");
      }, rCacheKey);
    });
  }

  function playLive(body, cb) {
    var host = String(body.host || "").trim();
    var type = castEngine.normalizeType(body.type);
    if (!type) return cb({ statusCode: 400, message: "Tipo de TV no soportado. Usá Google TV, Samsung o Roku." });
    if (!castEngine.isValidHost(host)) return cb({ statusCode: 400, message: "Host del televisor inválido" });
    var rawPort = parseInt(body.port, 10);
    var port = rawPort >= 1 && rawPort <= 65535 ? rawPort : castEngine.DEFAULT_PORTS[type];
    var channelCode = String(body.channelCode || "").trim();
    if (!channelCode) return cb({ statusCode: 400, message: "Falta channelCode del canal en vivo" });

    var myOpSeq = ++castOpSeq;
    var isStale = function () { return myOpSeq !== castOpSeq; };

    resolveLiveChannelDirect(channelCode, !!body.force, function (rErr, liveStream) {
      if (isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
      if (rErr || !liveStream) {
        return cb({ statusCode: 502, message: (rErr && rErr.message) || "No se pudo resolver el canal en vivo" });
      }

      var deviceInfo = buildDeviceInfo(type, host, port, body);
      var inputChannels = Array.isArray(body.channels) ? body.channels.map(function (c) {
        return { channelCode: c.channelCode, name: c.name || c.channelCode, logo: c.logo || "" };
      }) : [];
      var chIdx = typeof body.channelIndex === "number"
        ? body.channelIndex
        : inputChannels.findIndex(function (c) { return c.channelCode === channelCode; });

      function buildLiveSessionObj(clientObj, prevVol) {
        return {
          isLive: true,
          device: deviceInfo,
          client: clientObj,
          liveStream: liveStream,
          channelCode: channelCode,
          channels: inputChannels,
          channelIndex: chIdx,
          contentId: "live:" + channelCode,
          seriesId: "",
          episodes: [],
          seasons: [],
          epIndex: -1,
          autoNextEnabled: false,
          advancingNext: false,
          loadingMedia: false,
          nextTimer: null,
          upNextStatus: "",
          ffEndedCleanly: false,
          sessionNonce: "",
          hlsId: "",
          maxHeight: parseInt(body.maxHeight, 10) || 0,
          title: String(body.title || liveStream.name || channelCode),
          subtitle: "TV en Vivo",
          poster: String(body.poster || ""),
          duration: 0,
          audioTracks: [],
          audioIndex: 0,
          subtitles: [],
          subIndex: -1,
          seekOffset: 0,
          currentTime: 0,
          playerState: "BUFFERING",
          volume: typeof prevVol === "number" && !isNaN(prevVol) ? prevVol : 1,
          lastVolSetAt: 0,
          modeLabel: "",
          error: "",
        };
      }

      function createAndLaunchLive() {
        if (isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
        var switchingDifferentTv = !!(activeCast && activeCast.device && activeCast.device.id !== deviceInfo.id);
        teardown(switchingDifferentTv, function () {
          if (isStale()) return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
          var boundClient = null;
          var onUpdate = function (upd) {
            if (!activeCast || activeCast.client !== boundClient) return;
            if (typeof upd.volume === "number" && !isNaN(upd.volume)) {
              if (!activeCast.lastVolSetAt || Date.now() - activeCast.lastVolSetAt > 1200) {
                activeCast.volume = upd.volume;
              }
            }
            if (activeCast.loadingMedia) return;
            if (upd.playerState) activeCast.playerState = upd.playerState;
            if (upd.error) activeCast.error = upd.error;
          };
          var onClose = function () {
            if (activeCast && activeCast.client === boundClient) {
              streamEngine.stopOwnerHls("cast");
              streamEngine.killActiveDlnaFf();
              activeCast = null;
            }
          };
          var client = createDeviceClient(type, host, port, deviceInfo.dmrPath, onUpdate, onClose);
          boundClient = client;

          client.connect(function (cErr) {
            if (isStale()) {
              try { client.destroy(); } catch (e) {}
              return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
            }
            if (cErr) {
              try { client.destroy(); } catch (e) {}
              return cb({ statusCode: 502, message: cErr.message });
            }
            var sessionObj = buildLiveSessionObj(client, 1);
            activeCast = sessionObj;
            launchLiveOnCurrentSession(function (lErr, snap) {
              if (isStale() || activeCast !== sessionObj) {
                return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
              }
              if (lErr) {
                if (activeCast === sessionObj) teardown(false);
                return cb({ statusCode: 502, message: lErr.message });
              }
              cb(null, { ok: true, status: snap });
            });
          });
        });
      }

      var canReuseChromecast = type === "chromecast" &&
        activeCast &&
        activeCast.device &&
        activeCast.device.id === deviceInfo.id &&
        activeCast.client &&
        typeof activeCast.client.isAlive === "function" &&
        activeCast.client.isAlive();

      if (canReuseChromecast) {
        var reusedClient = activeCast.client;
        var prevVol = activeCast.volume;
        if (activeCast.nextTimer) { clearTimeout(activeCast.nextTimer); activeCast.nextTimer = null; }
        var reusedSession = buildLiveSessionObj(reusedClient, prevVol);
        activeCast = reusedSession;
        return launchLiveOnCurrentSession(function (lErr, snap) {
          if (isStale() || activeCast !== reusedSession) {
            return cb(null, { ok: false, cancelled: true, error: "Transmisión cancelada" });
          }
          if (lErr) {
            console.log("[cast-live] fallo al reutilizar sesión de Google TV, reconectando:", lErr.message);
            return createAndLaunchLive();
          }
          cb(null, { ok: true, status: snap });
        });
      }

      createAndLaunchLive();
    });
  }

  function control(body, cb) {
    var action = String(body.action || "");
    if (action === "stop") {
      castOpSeq++;
      return teardown(true, function () {
        cb(null, { ok: true, status: { active: false } });
      });
    }
    if (!activeCast) return cb(null, { ok: true, status: { active: false } });
    var cast = activeCast;

    if (action === "pause") {
      return cast.client.pause(function () {
        if (activeCast === cast) cast.playerState = "PAUSED";
        cb(null, { ok: true, status: getStatusSnapshot() });
      });
    }
    if (action === "resume") {
      return cast.client.resume(function () {
        if (activeCast === cast) cast.playerState = "PLAYING";
        cb(null, { ok: true, status: getStatusSnapshot() });
      });
    }
    if (action === "volume") {
      var vol = Math.max(0, Math.min(1, Number(body.value)));
      cast.volume = vol;
      cast.lastVolSetAt = Date.now();
      return cast.client.setVolume(vol, function () {
        cb(null, { ok: true, status: getStatusSnapshot() });
      });
    }
    if (action === "subtitle") {
      var sIdx = parseInt(body.value, 10);
      cast.subIndex = isNaN(sIdx) ? -1 : sIdx;
      if (cast.device && (cast.device.type === "dlna" || cast.device.type === "roku")) {
        var curPosS = Math.floor((cast.seekOffset || 0) + (cast.currentTime || 0));
        return launchVodOnCurrentSession(curPosS, cast.audioIndex, cast.subIndex, function (sErr, snap) {
          if (sErr) return cb({ statusCode: 502, message: sErr.message });
          cb(null, { ok: true, status: snap });
        });
      }
      return cast.client.setSubtitle(cast.subIndex >= 0 ? cast.subIndex + 1 : 0, function () {
        cb(null, { ok: true, status: getStatusSnapshot() });
      });
    }
    if (action === "seek") {
      if (cast.isLive) return cb(null, { ok: true, status: getStatusSnapshot() });
      var target = Math.max(0, Math.floor(Number(body.value) || 0));
      if (cast.client && cast.client.supportsNativeSeek && cast.hlsId) {
        var transcodedSec = streamEngine.getTranscodedDuration(cast.hlsId);
        var winStart = cast.seekOffset || 0;
        var winEnd = winStart + transcodedSec - 3;
        if (target >= winStart && target <= winEnd) {
          var rel = target - winStart;
          return cast.client.seek(rel, function (skErr) {
            if (!skErr && activeCast === cast) {
              cast.currentTime = rel;
              return cb(null, { ok: true, instantSeek: true, status: getStatusSnapshot() });
            }
            if (activeCast !== cast) return cb(null, { ok: true, status: getStatusSnapshot() });
            launchVodOnCurrentSession(target, cast.audioIndex, cast.subIndex, function (sErr, snap) {
              if (sErr && sErr.message === "Sesión cancelada") return cb(null, { ok: false, cancelled: true });
              if (sErr) return cb({ statusCode: 502, message: sErr.message });
              cb(null, { ok: true, status: snap });
            });
          });
        }
      }
      return launchVodOnCurrentSession(target, cast.audioIndex, cast.subIndex, function (sErr, snap) {
        if (sErr && sErr.message === "Sesión cancelada") return cb(null, { ok: false, cancelled: true });
        if (sErr) return cb({ statusCode: 502, message: sErr.message });
        cb(null, { ok: true, status: snap });
      });
    }
    if (action === "audio") {
      var newAudio = Math.max(0, parseInt(body.value, 10) || 0);
      var curPos = Math.floor((cast.seekOffset || 0) + (cast.currentTime || 0));
      return launchVodOnCurrentSession(curPos, newAudio, cast.subIndex, function (aErr, snap) {
        if (aErr) return cb({ statusCode: 502, message: aErr.message });
        cb(null, { ok: true, status: snap });
      });
    }
    if (action === "quality") {
      cast.maxHeight = Math.max(0, parseInt(body.value, 10) || 0);
      if (cast.isLive) {
        return launchLiveOnCurrentSession(function (qErr, snap) {
          if (qErr) return cb({ statusCode: 502, message: qErr.message });
          cb(null, { ok: true, status: snap });
        }, cast.maxHeight > 0);
      }
      var curPosQ = Math.floor((cast.seekOffset || 0) + (cast.currentTime || 0));
      return launchVodOnCurrentSession(curPosQ, cast.audioIndex, cast.subIndex, function (qErr, snap) {
        if (qErr) return cb({ statusCode: 502, message: qErr.message });
        cb(null, { ok: true, status: snap });
      });
    }
    if (action === "nextChannel" || (action === "nextEpisode" && cast.isLive)) {
      return switchLiveChannel(1, function (nErr, snap) {
        if (nErr) return cb({ statusCode: 400, message: nErr.message });
        cb(null, { ok: true, status: snap });
      });
    }
    if (action === "prevChannel" || (action === "prevEpisode" && cast.isLive)) {
      return switchLiveChannel(-1, function (pErr, snap) {
        if (pErr) return cb({ statusCode: 400, message: pErr.message });
        cb(null, { ok: true, status: snap });
      });
    }
    if (action === "nextEpisode") {
      return advanceEpisode(1, false, function (nErr, snap) {
        if (nErr) return cb({ statusCode: 400, message: nErr.message });
        cb(null, { ok: true, status: snap });
      });
    }
    if (action === "prevEpisode") {
      return advanceEpisode(-1, false, function (pErr, snap) {
        if (pErr) return cb({ statusCode: 400, message: pErr.message });
        cb(null, { ok: true, status: snap });
      });
    }
    if (action === "toggleAutoNext") {
      cast.autoNextEnabled = body.value !== undefined ? !!body.value : !cast.autoNextEnabled;
      return cb(null, { ok: true, status: getStatusSnapshot() });
    }
    cb({ statusCode: 400, message: "Acción desconocida: " + action });
  }

  return {
    getActive: function () { return activeCast; },
    getStatusSnapshot: getStatusSnapshot,
    teardown: teardown,
    playVod: playVod,
    playLive: playLive,
    control: control,
    onDlnaMode: function (nonce, modeLabel) {
      if (activeCast && activeCast.sessionNonce === nonce) activeCast.modeLabel = modeLabel;
    },
    onDlnaEnded: function (nonce) {
      if (activeCast && activeCast.sessionNonce === nonce) activeCast.ffEndedCleanly = true;
    },
  };
}

module.exports = {
  createCastSessionManager: createCastSessionManager,
};
