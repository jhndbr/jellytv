"use strict";

(() => {
  const LS_MYLIST = "jellytv_mylist_v1";
  const LS_PROGRESS = "jellytv_progress_v1";
  const LS_CAST_DEVICE = "jellytv_cast_device_v3";
  const LS_RECENT_SEARCH = "jellytv_recent_search_v1";
  const LS_RAIL_EXPANDED = "jellytv_rail_expanded_v1";
  const LS_THEME = "jellytv_theme_v1";
  const LS_PREFS = "jellytv_prefs_v1";
  const SS_CAST_MINIMIZED = "jellytv_cast_minimized_v1";
  const SEEK_STEP = 10;
  const CLIENT_SID = "w" + Math.random().toString(36).slice(2, 10);

  const $ = (id) => document.getElementById(id);
  const appShell = $("app-shell");
  const topbarEl = $("md-topbar");
  const railToggleBtn = $("rail-toggle-btn");
  const themeToggleBtn = $("theme-toggle-btn");
  const themeToggleIcon = $("theme-toggle-icon");
  const themeToggleLabel = $("theme-toggle-label");
  const scrollTopBtn = $("scroll-top-btn");
  const searchInput = $("search-input");
  const searchClearBtn = $("search-clear-btn");
  const searchPopover = $("search-popover");
  const castCountBadge = $("cast-count-badge");
  const miniEq = $("mini-eq");
  const miniProgressFill = $("mini-progress-fill");
  const heroEl = $("hero");
  const platformStripEl = $("platform-strip");
  const catalogBarEl = $("catalog-bar");
  const exploreBarEl = $("explore-bar");
  const filterBarEl = $("filter-bar");
  const statusBarEl = $("status-bar");
  const contentRootEl = $("content-root");
  const loadMoreWrapEl = $("load-more-wrap");
  const loadMoreBtn = $("load-more-btn");
  const resumeStripEl = $("resume-strip");
  const mobileNavEl = $("mobile-nav");
  const mobileSubnavEl = $("mobile-subnav");

  const detailModal = $("detail-modal");
  const detailBody = $("detail-body");

  const playerOverlay = $("player-overlay");
  const videoEl = $("video");
  const playerTitleEl = $("player-title");
  const playerSubEl = $("player-subtitle");
  const playerCodecEl = $("player-codec-badge");
  const playerLoadingEl = $("player-loading");
  const playerLoadingTextEl = $("player-loading-text");
  const playerErrorEl = $("player-error");
  const playerEpsToggle = $("player-eps-toggle");
  const playerEpsDrawer = $("player-eps-drawer");
  const playerEpsList = $("player-eps-list");
  const seekSlider = $("seek-slider");
  const timeCurrentEl = $("time-current");
  const timeTotalEl = $("time-total");
  const btnPlayPause = $("btn-play-pause");
  const btnPlayPauseIcon = $("btn-play-pause-icon");
  const btnNextEp = $("btn-next-ep");
  const btnMute = $("btn-mute");
  const btnMuteIcon = $("btn-mute-icon");
  const volSlider = $("volume-slider");
  const resWrap = $("res-wrap");
  const resSelect = $("res-select");
  const qualityWrap = $("quality-wrap");
  const qualitySelect = $("quality-select");
  const audioWrap = $("audio-wrap");
  const audioSelect = $("audio-select");
  const subSelect = $("sub-select");
  const btnPip = $("btn-pip");
  const playerAutoNextEl = $("player-autonext");
  const playerAutoNextTitle = $("player-autonext-title");
  const playerAutoNextSub = $("player-autonext-sub");
  const playerGestureToast = $("player-gesture-toast");

  const openCastBtn = $("open-cast-btn");
  const castNavIcon = $("cast-nav-icon");
  const castNavLabel = $("cast-nav-label");
  const castModal = $("cast-modal");
  const castDevicesList = $("cast-devices-list");
  const castModalSub = $("cast-modal-sub");
  const castScanBtn = $("cast-scan-btn");
  const castScanProgress = $("cast-scan-progress");

  const castDock = $("cast-dock");
  const dockPoster = $("dock-poster");
  const dockDeviceText = $("dock-device-text");
  const dockUpNextBadge = $("dock-upnext-badge");
  const dockTitle = $("dock-title");
  const dockSub = $("dock-sub");
  const dockPlayPause = $("dock-play-pause");
  const dockPlayIcon = $("dock-play-icon");
  const dockPrevEp = $("dock-prev-ep");
  const dockNextEp = $("dock-next-ep");
  const dockAutoNextBtn = $("dock-autonext-btn");
  const dockAutoNextLabel = $("dock-autonext-label");
  const dockMinimizeBtn = $("dock-minimize-btn");
  const dockExpandBtn = $("dock-expand-btn");
  const castExpandTrigger = $("cast-expand-trigger");
  const miniPoster = $("mini-poster");
  const miniTitle = $("mini-title");
  const miniSub = $("mini-sub");
  const miniPlayPause = $("mini-play-pause");
  const miniPlayIcon = $("mini-play-icon");
  const miniNextEp = $("mini-next-ep");
  const dockSeek = $("dock-seek");
  const dockTimeCur = $("dock-time-cur");
  const dockTimeTot = $("dock-time-tot");
  const dockResSelect = $("dock-res-select");
  const dockAudioWrap = $("dock-audio-wrap");
  const dockAudioSelect = $("dock-audio-select");
  const dockSubWrap = $("dock-sub-wrap");
  const dockSubSelect = $("dock-sub-select");
  const dockMuteBtn = $("dock-mute-btn");
  const dockVolIcon = $("dock-vol-icon");
  const dockVol = $("dock-vol");
  const toastEl = $("toast");

  const state = {
    view: "home",
    heroTimer: null,
    heroSlides: [],
    heroIndex: 0,
    searchQuery: "",
    searchPage: 1,
    searchTotal: 0,
    searchItems: [],
    searchFilter: "all",
    exploreKey: "a",
    explorePage: 1,
    exploreTotal: 0,
    exploreItems: [],
    exploreFilter: "all",
    catalogsMeta: [],
    catalogCache: {}, // "<id>:<type>" -> { items, page, hasMore, totalCatalogItems, sort, availFilter }
    catalog: {
      id: "netflix",
      type: "movie",
      sort: "available_first",
      availFilter: "available",
      loading: false,
      reqToken: 0,
    },
    liveImageHost: "",
    homeCache: {},
    detailCache: {},
    activeCategory: "all",
    filters: { genre: "all", year: "all", sort: "relevance" },
    filtersOpen: false,
    baseRoute: { view: "home", params: {} },
    openDetailId: "",
    searchAbort: null,
    searchReqToken: 0,
    suggestAbort: null,
    suggestTimer: null,
    wakeLock: null,
    prefs: Object.assign({ audioLang: "", subLang: "", volume: 1, muted: false, maxHeight: 0 }, loadJson(LS_PREFS, {})),
    hls: null,
    player: {
      active: false,
      item: null,
      contentId: "",
      seriesId: "",
      episodes: [],
      seasons: [],
      epIndex: -1,
      resolved: null,
      usingHls: false,
      hlsModeLabel: "",
      seekOffset: 0,
      duration: 0,
      audioIndex: 0,
      trackIndex: 0,
      maxHeight: 0,
      subIndex: -1,
      seekingDrag: false,
      lastSavedAt: 0,
      playNonce: 0,
      autoNextTimer: null,
      lastSubIndex: -1,
      pendingSeekTarget: null,
      seekTimer: null,
    },
    cast: {
      devices: [],
      selectedDevice: null,
      pendingPayload: null,
      status: { active: false },
      lastContentId: "",
      minimized: sessionStorage.getItem(SS_CAST_MINIMIZED) === "1",
      seekingDrag: false,
      pendingSeekTarget: null,
      seekTimer: null,
      seekingInFlight: false,
      volDragging: false,
      volLockUntil: 0,
      volTimer: null,
      volPendingVal: null,
      volLastSent: null,
      volLastSentAt: 0,
      volSeq: 0,
      preMuteVol: 0.7,
      pollTimer: null,
      opNonce: 0,
    },
  };

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 4200);
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isSeriesItem(item) {
    return !!(item && (item.kind === "serie" || item.type === "teleplay" || item.type === "series" || Number(item.volumeCount) > 1));
  }

  function parseDurationSec(dur) {
    if (!dur) return 0;
    if (typeof dur === "number" && dur > 0) return Math.floor(dur);
    const s = String(dur).trim();
    const hms = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(s);
    if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
    const ms = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (ms) return Number(ms[1]) * 60 + Number(ms[2]);
    const n = Number(s);
    if (!isNaN(n) && n > 0) return n > 300 ? Math.floor(n) : Math.floor(n * 60);
    return 0;
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (x) => (x < 10 ? "0" : "") + x;
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  function syncUserStateToServer(payload) {
    fetch("/api/user-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  function healClientImageUrl(rawUrl) {
    const u = String(rawUrl || "").trim();
    if (!u || /ratingposterdb\.com/i.test(u) || /[\x00-\x1f\x7f]/.test(u)) return "";
    const m = /^https?:\/\/([^\/]+)(\/public\/images\/.+)$/i.exec(u);
    if (m && state.liveImageHost) {
      return `https://${state.liveImageHost}${m[2]}`;
    }
    return u;
  }

  function buildImageCandidates(urls, imdbId) {
    const seen = new Set();
    const out = [];
    const add = (raw) => {
      const u = healClientImageUrl(raw);
      if (!u || seen.has(u)) return;
      seen.add(u);
      out.push(u);
      // Respaldo vía proxy local HTTP/1.1 si el navegador falla por QUIC/TLS con el CDN
      if (/^https:\/\/[^\/]+\/public\/images\//i.test(u) || /^https:\/\/images\.metahub\.space\//i.test(u)) {
        const proxied = "/api/img?u=" + encodeURIComponent(u);
        if (!seen.has(proxied)) { seen.add(proxied); out.push(proxied); }
      }
    };
    (urls || []).forEach(add);
    if (imdbId && /^tt\d+$/i.test(String(imdbId).trim())) {
      add(`https://images.metahub.space/poster/medium/${String(imdbId).trim()}/img`);
    }
    return out;
  }

  function createPosterFallback(title, isSeries) {
    const div = document.createElement("div");
    div.className = "poster-fallback";
    div.innerHTML = `<span class="ms">${isSeries ? "live_tv" : "movie"}</span><span>${esc(title || "Sin título")}</span>`;
    return div;
  }

  function mountPosterImage(container, urls, title, isSeries, imdbId) {
    const candidates = buildImageCandidates(urls, imdbId);
    if (!candidates.length) {
      container.prepend(createPosterFallback(title, isSeries));
      return;
    }
    let idx = 0;
    const img = document.createElement("img");
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.alt = title || "";
    img.onerror = () => {
      idx++;
      if (idx < candidates.length) {
        img.src = candidates[idx];
      } else {
        img.replaceWith(createPosterFallback(title, isSeries));
      }
    };
    img.src = candidates[0];
    container.prepend(img);
  }

  function setStatusBar(text) {
    if (!statusBarEl) return;
    const clean = String(text || "").trim();
    statusBarEl.textContent = clean;
    statusBarEl.classList.toggle("hidden", !clean);
  }

  function formatCacheAge(ts) {
    if (!ts) return "Caché semanal";
    const diffH = Math.max(0, Math.floor((Date.now() - ts) / 3600000));
    if (diffH < 1) return "Actualizado hoy";
    if (diffH < 24) return `Hace ${diffH}h`;
    const days = Math.floor(diffH / 24);
    return days === 1 ? "Hace 1 día" : `Hace ${days} días`;
  }

  async function hydrateUserStateFromServer() {
    try {
      const data = await fetch("/api/user-state").then((r) => r.json());
      if (!data || !data.ok) return;
      if (data.liveImageHost) state.liveImageHost = data.liveImageHost;
      if (data.progress && typeof data.progress === "object") {
        const local = getProgressMap();
        const merged = Object.assign({}, local);
        Object.keys(data.progress).forEach((k) => {
          const srv = data.progress[k];
          if (!merged[k] || ((srv && srv.updatedAt) || 0) > ((merged[k] && merged[k].updatedAt) || 0)) {
            merged[k] = srv;
          }
        });
        if (state.liveImageHost) {
          Object.values(merged).forEach((p) => {
            if (p && p.item) {
              if (p.item.poster) p.item.poster = healClientImageUrl(p.item.poster);
              if (p.item.backdrop) p.item.backdrop = healClientImageUrl(p.item.backdrop);
            }
          });
        }
        saveJson(LS_PROGRESS, merged);
      }
      if (Array.isArray(data.myList) && data.myList.length) {
        const localList = getMyList();
        const seen = new Set(localList.map((x) => x.id));
        const mergedList = localList.slice();
        data.myList.forEach((it) => {
          if (it && it.id && !seen.has(it.id)) {
            seen.add(it.id);
            mergedList.push(it);
          }
        });
        if (state.liveImageHost) {
          mergedList.forEach((it) => {
            if (it && it.poster) it.poster = healClientImageUrl(it.poster);
            if (it && it.backdrop) it.backdrop = healClientImageUrl(it.backdrop);
          });
        }
        saveJson(LS_MYLIST, mergedList.slice(0, 200));
      }
    } catch {}
  }

  function getMyList() { return loadJson(LS_MYLIST, []); }
  function isInMyList(id) { return getMyList().some((x) => x.id === id); }
  function toggleMyList(item) {
    if (!item || !item.id) return false;
    let list = getMyList();
    let added = false;
    if (list.some((x) => x.id === item.id)) {
      list = list.filter((x) => x.id !== item.id);
    } else {
      added = true;
      list.unshift({
        id: item.id,
        title: item.title,
        poster: item.poster || "",
        backdrop: item.backdrop || item.landscape || "",
        year: item.year || "",
        score: item.score || "",
        kind: item.kind || "",
        type: item.type || "",
        volumeCount: item.volumeCount || 0,
        duration: item.duration || "",
        synopsis: item.synopsis || "",
      });
      list = list.slice(0, 200);
    }
    saveJson(LS_MYLIST, list);
    syncUserStateToServer({ myList: list });
    return added;
  }

  function getProgressMap() { return loadJson(LS_PROGRESS, {}); }
  function getItemProgress(id) { return getProgressMap()[id] || null; }
  function saveItemProgress(keyId, meta) {
    if (!keyId) return;
    const map = getProgressMap();
    const entry = Object.assign({}, map[keyId] || {}, meta, { updatedAt: Date.now() });
    map[keyId] = entry;
    const entries = Object.entries(map).sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).slice(0, 80);
    saveJson(LS_PROGRESS, Object.fromEntries(entries));
    syncUserStateToServer({ progressKey: keyId, progressEntry: entry });
  }

  async function api(cmd, payload = {}, opts = {}) {
    const q = encodeURIComponent(JSON.stringify(payload));
    const r = await fetch(`/api/${cmd}?q=${q}`, opts.signal ? { signal: opts.signal } : undefined);
    let data;
    try {
      data = await r.json();
    } catch (e) {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      throw e;
    }
    if (data && data.returnValue === false) {
      throw new Error(data.errorText || `HTTP ${r.status}`);
    }
    if (!r.ok) {
      throw new Error((data && (data.errorText || data.error)) || `HTTP ${r.status}`);
    }
    return data;
  }

  function syncSliderFill(el) {
    if (!el) return;
    const min = Number(el.min) || 0;
    const max = Number(el.max) || 100;
    const val = Number(el.value) || 0;
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    el.style.setProperty("--slider-pct", pct.toFixed(2) + "%");
  }

  function setActiveNav(view) {
    document.querySelectorAll("[data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
    });
  }

  // ==================== PREFERENCIAS PERSISTENTES ====================
  function savePrefs(patch) {
    state.prefs = Object.assign({}, state.prefs || {}, patch || {});
    saveJson(LS_PREFS, state.prefs);
  }
  function langFamily(v) {
    const c = String(v || "").toLowerCase().trim();
    if (/^(es|spa|esp|spanish)/.test(c) || /espa[ñn]ol|latino/.test(c)) return "es";
    if (/^(en|eng|ing|english)/.test(c) || /ingl[eé]s|english/.test(c)) return "en";
    if (/^(pt|por|bra|portuguese)/.test(c) || /portugu[eé]s/.test(c)) return "pt";
    if (/^(fr|fre|fra|french)/.test(c) || /franc[eé]s/.test(c)) return "fr";
    if (/^(ja|jpn|japanese)/.test(c)) return "ja";
    if (/^(ko|kor|korean)/.test(c)) return "ko";
    if (/^(it|ita|italian)/.test(c)) return "it";
    if (/^(de|ger|deu|german)/.test(c)) return "de";
    return c.slice(0, 2);
  }
  function pickPreferredAudioIndex(audios, defaultIdx, prefCode) {
    if (!Array.isArray(audios) || !audios.length) return Number(defaultIdx) || 0;
    if (prefCode) {
      const fam = langFamily(prefCode);
      const found = audios.find((a) => langFamily(a.code || a.label) === fam);
      if (found && found.index !== undefined) return Number(found.index);
      const foundIdx = audios.findIndex((a) => langFamily(a.code || a.label) === fam);
      if (foundIdx >= 0) return Number(audios[foundIdx].index !== undefined ? audios[foundIdx].index : foundIdx);
    }
    return Number(defaultIdx) || 0;
  }
  function findPreferredSubtitleIndex(subs, prefLang) {
    if (!Array.isArray(subs) || !subs.length || !prefLang) return -1;
    const fam = langFamily(prefLang);
    let idx = subs.findIndex((s) => langFamily(s.lang || s.label) === fam);
    if (idx < 0) idx = subs.findIndex((s) => String(s.label || "").toLowerCase().includes(String(prefLang).toLowerCase()));
    return idx;
  }

  // ==================== FOCUS TRAP PARA MODALES / REPRODUCTOR ====================
  const FOCUSABLE_SEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const focusTraps = { detail: null, cast: null, player: null };

  function getFocusableElements(container) {
    return Array.from(container.querySelectorAll(FOCUSABLE_SEL)).filter((el) => {
      if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") return false;
      return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    });
  }
  function anyOverlayOpen() {
    return !detailModal.classList.contains("hidden") || !playerOverlay.classList.contains("hidden") || !castModal.classList.contains("hidden");
  }
  function updateAppInert() {
    const inert = anyOverlayOpen();
    [appShell, mobileNavEl, scrollTopBtn].forEach((el) => {
      if (!el) return;
      if (inert) {
        el.setAttribute("inert", "");
        el.setAttribute("aria-hidden", "true");
      } else {
        el.removeAttribute("inert");
        el.removeAttribute("aria-hidden");
      }
    });
  }
  function activateFocusTrap(name, container, initialFocus) {
    if (!container || focusTraps[name]) return;
    const opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    const keyHandler = (e) => {
      if (e.key !== "Tab") return;
      const items = getFocusableElements(container);
      if (!items.length) {
        e.preventDefault();
        if (typeof container.focus === "function") container.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    container.addEventListener("keydown", keyHandler);
    focusTraps[name] = { opener, keyHandler, container };
    updateAppInert();
    requestAnimationFrame(() => {
      if (container.classList.contains("hidden")) return;
      const target = initialFocus || getFocusableElements(container)[0] || container;
      try { target.focus({ preventScroll: true }); } catch { try { target.focus(); } catch {} }
    });
  }
  function deactivateFocusTrap(name, restore = true) {
    const trap = focusTraps[name];
    if (!trap) { updateAppInert(); return; }
    trap.container.removeEventListener("keydown", trap.keyHandler);
    focusTraps[name] = null;
    updateAppInert();
    if (restore && trap.opener && trap.opener.isConnected) {
      requestAnimationFrame(() => {
        try { trap.opener.focus({ preventScroll: true }); } catch { try { trap.opener.focus(); } catch {} }
      });
    }
  }

  // ==================== FILTROS COMBINABLES (GÉNERO / AÑO / ORDEN) ====================
  function getItemGenres(item) {
    const out = [];
    const add = (v) => {
      if (!v) return;
      String(v).split(/[,/|]/).forEach((part) => {
        const t = part.trim();
        if (t && t !== "—" && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
      });
    };
    if ( item ) {
      if (Array.isArray(item.genres)) item.genres.forEach(add);
      if (Array.isArray(item.genre)) item.genre.forEach(add);
      if (typeof item.genres === "string") add(item.genres);
      if (typeof item.genre === "string") add(item.genre);
    }
    return out;
  }
  function getItemYear(item) {
    if (!item) return "";
    const raw = item.year || item.releaseInfo || "";
    const m = String(raw).match(/(?:19|20)\d{2}/);
    return m ? m[0] : "";
  }
  function getItemRating(item) {
    const raw = String((item && (item.imdbRating || item.score)) || "").replace(",", ".");
    const n = parseFloat(raw);
    return isFinite(n) ? n : 0;
  }
  function applyItemFilters(items, filters) {
    const f = filters || state.filters || { genre: "all", year: "all", sort: "relevance" };
    let out = (items || []).slice();
    if (f.genre && f.genre !== "all") {
      const target = String(f.genre).toLowerCase();
      out = out.filter((it) => getItemGenres(it).some((g) => g.toLowerCase() === target));
    }
    if (f.year && f.year !== "all") {
      out = out.filter((it) => getItemYear(it) === String(f.year));
    }
    if (f.sort === "rating") {
      out.sort((a, b) => getItemRating(b) - getItemRating(a));
    } else if (f.sort === "newest") {
      out.sort((a, b) => (parseInt(getItemYear(b), 10) || 0) - (parseInt(getItemYear(a), 10) || 0));
    } else if (f.sort === "az") {
      out.sort((a, b) => String(a.title || a.name || "").localeCompare(String(b.title || b.name || ""), "es", { sensitivity: "base" }));
    }
    return out;
  }
  function hasActiveFilters() {
    const f = state.filters || {};
    return (f.genre && f.genre !== "all") || (f.year && f.year !== "all") || (f.sort && f.sort !== "relevance");
  }
  function countActiveFilters(activeCategory) {
    const f = state.filters;
    let n = 0;
    if (f.genre && f.genre !== "all") n++;
    if (f.year && f.year !== "all") n++;
    if (f.sort && f.sort !== "relevance") n++;
    if (activeCategory && activeCategory !== "all") n++;
    return n;
  }
  function renderCombinedFilterBar(opts) {
    if (!filterBarEl) return;
    const items = opts.items || [];
    const f = state.filters;
    const genreMap = new Map();
    const yearSet = new Set();
    items.forEach((it) => {
      getItemGenres(it).forEach((g) => {
        const k = g.toLowerCase();
        if (!genreMap.has(k)) genreMap.set(k, g);
      });
      const y = getItemYear(it);
      if (y) yearSet.add(y);
    });
    const genres = Array.from(genreMap.values()).sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));
    const years = Array.from(yearSet).sort((a, b) => b.localeCompare(a));
    if (f.genre !== "all" && !genreMap.has(String(f.genre).toLowerCase())) f.genre = "all";
    if (f.year !== "all" && !yearSet.has(String(f.year))) f.year = "all";

    const sortOptions = [
      ["relevance", "Relevancia"],
      ["rating", "Mejor puntuados"],
      ["newest", "Más recientes"],
      ["az", "A–Z"],
    ];
    const activeCat = opts.activeCategory && opts.activeCategory !== "all" ? opts.activeCategory : "";
    const activeCount = countActiveFilters(activeCat);

    filterBarEl.classList.add("has-controls", "is-collapsible");
    filterBarEl.innerHTML = "";

    // Barra compacta siempre visible (1 sola fila limpia)
    const compactRow = document.createElement("div");
    compactRow.className = "filter-compact-row";

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "md-filter-chip filter-toggle-btn" + (state.filtersOpen ? " open" : "") + (activeCount > 0 ? " active" : "");
    toggleBtn.setAttribute("aria-expanded", String(!!state.filtersOpen));
    toggleBtn.innerHTML = `
      <span class="ms" aria-hidden="true">tune</span>
      <span>Filtros</span>
      ${activeCount > 0 ? `<span class="filter-count-badge">${activeCount}</span>` : ""}
      <span class="ms filter-chevron" aria-hidden="true">${state.filtersOpen ? "expand_less" : "expand_more"}</span>
    `;
    compactRow.appendChild(toggleBtn);

    if (opts.typeOptions && opts.typeOptions.length) {
      const typeWrap = document.createElement("div");
      typeWrap.className = "filter-inline-group";
      opts.typeOptions.forEach(([val, label]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "md-filter-chip" + (opts.typeValue === val ? " active" : "");
        b.textContent = label;
        b.onclick = () => {
          if (typeof opts.onTypeChange === "function") opts.onTypeChange(val);
        };
        typeWrap.appendChild(b);
      });
      compactRow.appendChild(typeWrap);
    }

    // Chips removibles de filtros activos visibles incluso con el desplegable cerrado
    if (activeCount > 0) {
      const addChip = (labelTxt, onRemove) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "filter-active-chip";
        chip.innerHTML = `<span>${esc(labelTxt)}</span><span class="ms" aria-hidden="true">close</span>`;
        chip.onclick = onRemove;
        compactRow.appendChild(chip);
      };
      if (f.genre !== "all") addChip(`Género: ${f.genre}`, () => { state.filters.genre = "all"; if (opts.onChange) opts.onChange(); });
      if (f.year !== "all") addChip(`Año: ${f.year}`, () => { state.filters.year = "all"; if (opts.onChange) opts.onChange(); });
      if (f.sort !== "relevance") {
        const lbl = (sortOptions.find(([v]) => v === f.sort) || [f.sort, f.sort])[1];
        addChip(`Orden: ${lbl}`, () => { state.filters.sort = "relevance"; if (opts.onChange) opts.onChange(); });
      }
      if (activeCat) {
        addChip(`Fila: ${activeCat}`, () => { if (typeof opts.onCategorySelect === "function") opts.onCategorySelect("all"); });
      }
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "md-filter-chip filter-clear-all";
      clearBtn.innerHTML = '<span class="ms" aria-hidden="true">filter_alt_off</span><span>Limpiar</span>';
      clearBtn.onclick = () => {
        state.filters = { genre: "all", year: "all", sort: "relevance" };
        if (activeCat && typeof opts.onCategorySelect === "function") opts.onCategorySelect("all");
        else if (typeof opts.onChange === "function") opts.onChange();
      };
      compactRow.appendChild(clearBtn);
    }

    filterBarEl.appendChild(compactRow);

    // Panel desplegable con los selectores (Género, Año, Orden, Fila)
    const panel = document.createElement("div");
    panel.className = "filter-drawer-panel" + (state.filtersOpen ? "" : " hidden");

    const controls = document.createElement("div");
    controls.className = "filter-controls-row";
    const selectsHtml = [];
    if (genres.length) {
      selectsHtml.push(`
        <label class="filter-select-field ${f.genre !== "all" ? "active" : ""}" title="Filtrar por género">
          <span class="ms" aria-hidden="true">category</span>
          <select data-filter="genre" aria-label="Filtrar por género">
            <option value="all">Género: Todos</option>
            ${genres.map((g) => `<option value="${esc(g)}" ${f.genre.toLowerCase() === g.toLowerCase() ? "selected" : ""}>${esc(g)}</option>`).join("")}
          </select>
        </label>
      `);
    }
    if (years.length > 1) {
      selectsHtml.push(`
        <label class="filter-select-field ${f.year !== "all" ? "active" : ""}" title="Filtrar por año">
          <span class="ms" aria-hidden="true">calendar_month</span>
          <select data-filter="year" aria-label="Filtrar por año">
            <option value="all">Año: Todos</option>
            ${years.map((y) => `<option value="${esc(y)}" ${String(f.year) === y ? "selected" : ""}>${esc(y)}</option>`).join("")}
          </select>
        </label>
      `);
    }
    selectsHtml.push(`
      <label class="filter-select-field ${f.sort !== "relevance" ? "active" : ""}" title="Ordenar resultados">
        <span class="ms" aria-hidden="true">sort</span>
        <select data-filter="sort" aria-label="Ordenar resultados">
          ${sortOptions.map(([val, label]) => `<option value="${val}" ${f.sort === val ? "selected" : ""}>Orden: ${label}</option>`).join("")}
        </select>
      </label>
    `);
    if (opts.categoryNames && opts.categoryNames.length) {
      selectsHtml.push(`
        <label class="filter-select-field ${activeCat ? "active" : ""}" title="Filtrar por fila">
          <span class="ms" aria-hidden="true">view_agenda</span>
          <select data-filter-row="1" aria-label="Filtrar por fila">
            <option value="all">Fila: Todas (${opts.categoryNames.length})</option>
            ${opts.categoryNames.map((name) => `<option value="${esc(name)}" ${opts.activeCategory === name ? "selected" : ""}>${esc(name)}</option>`).join("")}
          </select>
        </label>
      `);
    }
    controls.innerHTML = selectsHtml.join("");

    controls.querySelectorAll("select[data-filter]").forEach((sel) => {
      sel.onchange = () => {
        state.filters[sel.dataset.filter] = sel.value;
        if (typeof opts.onChange === "function") opts.onChange();
      };
    });
    const rowSel = controls.querySelector("select[data-filter-row]");
    if (rowSel) {
      rowSel.onchange = () => {
        if (typeof opts.onCategorySelect === "function") opts.onCategorySelect(rowSel.value || "all");
      };
    }

    panel.appendChild(controls);
    filterBarEl.appendChild(panel);

    toggleBtn.onclick = () => {
      state.filtersOpen = !state.filtersOpen;
      panel.classList.toggle("hidden", !state.filtersOpen);
      toggleBtn.classList.toggle("open", state.filtersOpen);
      toggleBtn.setAttribute("aria-expanded", String(state.filtersOpen));
      const chev = toggleBtn.querySelector(".filter-chevron");
      if (chev) chev.textContent = state.filtersOpen ? "expand_less" : "expand_more";
    };

    filterBarEl.classList.remove("hidden");
  }

  // ==================== RUTAS / HISTORIAL / MEMORIA DE SCROLL ====================
  function buildRouteUrl(route) {
    const r = route || { view: "home", params: {} };
    const p = r.params || {};
    if (r.view === "home" || !r.view) return "/";
    if (["movies", "series", "livetv", "anime", "kids", "mylist"].includes(r.view)) return "/" + r.view;
    if (r.view === "explore") {
      const k = p.exploreKey ? String(p.exploreKey) : "";
      return "/explore" + (k ? "/" + encodeURIComponent(k) : "");
    }
    if (r.view === "catalogs") {
      const id = p.catalogId || state.catalog.id || "netflix";
      const type = p.catalogType || state.catalog.type || "movie";
      let url = "/catalogs/" + encodeURIComponent(id) + "/" + encodeURIComponent(type);
      const qs = [];
      if (p.sort) qs.push("sort=" + encodeURIComponent(p.sort));
      if (p.avail === "all") qs.push("all=1");
      return url + (qs.length ? "?" + qs.join("&") : "");
    }
    if (r.view === "search") {
      let url = "/search?q=" + encodeURIComponent(p.q || "");
      if (p.type && p.type !== "all") url += "&type=" + encodeURIComponent(p.type);
      return url;
    }
    return "/";
  }
  function routeIdKey(route) {
    return buildRouteUrl(route || { view: "home", params: {} });
  }
  function parseLocationRoute() {
    const path = (location.pathname || "/").replace(/\/+$/, "") || "/";
    const q = new URLSearchParams(location.search || "");
    if (path === "/") return { view: "home", params: {} };
    const segs = path.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
    const first = segs[0];
    if (["movies", "series", "livetv", "anime", "kids", "mylist"].includes(first)) return { view: first, params: {} };
    if (first === "explore") return { view: "explore", params: { exploreKey: segs[1] || "" } };
    if (first === "catalogs") {
      return {
        view: "catalogs",
        params: {
          catalogId: segs[1] || "",
          catalogType: segs[2] || "",
          sort: q.get("sort") || "",
          avail: q.get("all") === "1" ? "all" : "",
        },
      };
    }
    if (first === "search") {
      return { view: "search", params: { q: q.get("q") || "", type: q.get("type") || "all" } };
    }
    if (first === "title" && segs[1]) {
      return { view: "home", params: {}, detailId: segs[1] };
    }
    return { view: "home", params: {} };
  }
  const scrollPositions = new Map();
  let scrollSaveTimer = null;
  function saveCurrentScroll() {
    try { scrollPositions.set(routeIdKey(state.baseRoute), window.scrollY || 0); } catch {}
  }
  function scheduleScrollSave() {
    if (scrollSaveTimer) return;
    scrollSaveTimer = setTimeout(() => {
      scrollSaveTimer = null;
      if (!state.player.active) saveCurrentScroll();
    }, 140);
  }
  function restoreScrollForRoute(route) {
    const key = routeIdKey(route);
    if (!scrollPositions.has(key)) return false;
    const y = scrollPositions.get(key) || 0;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "auto" }));
    });
    return true;
  }
  function syncBaseRouteUrl(route, replace = true) {
    if (route) state.baseRoute = route;
    const hs = history.state || {};
    const next = Object.assign({}, hs, { base: state.baseRoute });
    if (replace) history.replaceState(next, "", buildRouteUrl(state.baseRoute));
  }
  function syncOverlayHistory(overlay) {
    const hs = history.state || { base: state.baseRoute };
    const base = hs.base || state.baseRoute;
    if (!overlay) return;
    if (hs.detailId || hs.overlay) {
      history.replaceState({ base, overlay }, "", buildRouteUrl(base));
    } else {
      history.pushState({ base, overlay }, "", location.pathname + location.search);
    }
  }

  function abortSearchSuggestions() {
    if (state.suggestTimer) { clearTimeout(state.suggestTimer); state.suggestTimer = null; }
    if (state.suggestAbort) { try { state.suggestAbort.abort(); } catch {} state.suggestAbort = null; }
  }
  function abortSearchRequest() {
    if (state.searchAbort) { try { state.searchAbort.abort(); } catch {} state.searchAbort = null; }
  }

  async function applyBaseRoute(route, opts = {}) {
    const target = { view: route.view || "home", params: route.params || {} };
    const prevView = state.baseRoute && state.baseRoute.view;
    abortSearchSuggestions();
    abortSearchRequest();
    state.baseRoute = target;
    state.view = target.view;
    if (prevView === "search" && target.view !== "search" && searchInput) {
      searchInput.value = "";
      syncSearchClearBtn();
    }
    state.filters = { genre: "all", year: "all", sort: "relevance" };
    state.filtersOpen = false;
    state.activeCategory = "all";
    if (searchPopover) searchPopover.classList.add("hidden");
    const labels = { home: "Inicio", movies: "Películas", series: "Series", livetv: "TV en Vivo", anime: "Anime", kids: "Infantil", explore: "Explorar", mylist: "Mi Lista", catalogs: "Plataformas", search: "Búsqueda" };
    setActiveNav(target.view === "search" ? "" : target.view);
    if (target.view === "catalogs") {
      const id = target.params.catalogId || state.catalog.id || "netflix";
      const type = target.params.catalogType || state.catalog.type || "movie";
      state.catalog.sort = (target.params.sort === "rating" || target.params.sort === "available_first") ? target.params.sort : "available_first";
      state.catalog.availFilter = target.params.avail === "all" ? "all" : "available";
      await loadCatalogsView(id, type, { fromRoute: true });
    } else if (target.view === "livetv") {
      await loadLiveTvView({ fromRoute: true });
    } else if (target.view === "explore") {
      state.exploreKey = target.params.exploreKey || "a";
      loadExploreView(state.exploreKey, { fromRoute: true });
    } else if (target.view === "mylist") {
      loadMyListView({ fromRoute: true });
    } else if (target.view === "search") {
      state.searchFilter = target.params.type || "all";
      if (target.params.q) {
        if (searchInput) searchInput.value = target.params.q;
        syncSearchClearBtn();
        await runSearch(target.params.q, 1, true, { fromRoute: true });
      } else {
        state.baseRoute = { view: "home", params: {} };
        history.replaceState({ base: state.baseRoute }, "", "/");
        await applyBaseRoute(state.baseRoute, opts);
        return;
      }
    } else {
      await loadRootView(target.view, { fromRoute: true });
    }
    updateResumeStripForView(target.view);
    if (opts.restoreScroll !== false) {
      if (!restoreScrollForRoute(target)) window.scrollTo({ top: 0, behavior: "auto" });
    }
  }

  function navigateRoute(route, opts = {}) {
    const normalized = { view: (route && route.view) || "home", params: (route && route.params) || {} };
    const curHs = history.state || {};
    const replacing = opts.replace === true || !!state.openDetailId || state.player.active || !castModal.classList.contains("hidden") || !!curHs.detailId || !!curHs.overlay;
    if (state.openDetailId) closeDetail({ history: false, restoreFocus: false });
    if (state.player.active) closePlayer({ history: false, restoreFocus: false });
    if (!castModal.classList.contains("hidden")) closeCastModal({ history: false, restoreFocus: false });
    if (opts.rememberScroll !== false) saveCurrentScroll();
    state.baseRoute = normalized;
    const hs = { base: normalized };
    if (replacing) history.replaceState(hs, "", buildRouteUrl(normalized));
    else history.pushState(hs, "", buildRouteUrl(normalized));
    applyBaseRoute(normalized, { restoreScroll: opts.restoreScroll });
  }

  function navigateToView(v) {
    navigateRoute({ view: v, params: {} });
  }

  // Material Ripple micro-interaction
  document.addEventListener("pointerdown", (e) => {
    const target = e.target.closest(".md-filled-btn, .md-tonal-btn, .md-outlined-btn, .md-danger-btn, .md-icon-btn, .md-rail-item, .md-filter-chip, .md-platform-chip, .platform-tile, .card-fab, .cast-device-row");
    if (!target || target.disabled) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const wave = document.createElement("span");
    wave.className = "md-ripple-wave";
    wave.style.width = wave.style.height = size + "px";
    wave.style.left = (e.clientX - rect.left - size / 2) + "px";
    wave.style.top = (e.clientY - rect.top - size / 2) + "px";
    target.appendChild(wave);
    setTimeout(() => wave.remove(), 560);
  });

  // Rail expand/collapse + Scroll elevation (tema OLED/Claro automático según el sistema)
  if (localStorage.getItem(LS_RAIL_EXPANDED) === "1") {
    appShell.classList.add("rail-expanded");
  }
  if (railToggleBtn) {
    railToggleBtn.onclick = () => {
      const expanded = appShell.classList.toggle("rail-expanded");
      try { localStorage.setItem(LS_RAIL_EXPANDED, expanded ? "1" : "0"); } catch {}
    };
  }
  document.documentElement.removeAttribute("data-theme");
  try { localStorage.removeItem(LS_THEME); } catch {}

  window.addEventListener("scroll", () => {
    const y = window.scrollY || 0;
    if (topbarEl) topbarEl.classList.toggle("scrolled", y > 10);
    if (scrollTopBtn) scrollTopBtn.classList.toggle("hidden", y < 520);
    scheduleScrollSave();
  }, { passive: true });
  if (scrollTopBtn) {
    scrollTopBtn.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Recent searches + live search suggestions popover
  function getRecentSearches() { return loadJson(LS_RECENT_SEARCH, []); }
  function pushRecentSearch(q) {
    const clean = String(q || "").trim();
    if (!clean || clean.length < 2) return;
    const list = [clean, ...getRecentSearches().filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
    saveJson(LS_RECENT_SEARCH, list);
  }
  function renderRecentSearchesPopover() {
    if (!searchPopover) return;
    const recents = getRecentSearches();
    if (!recents.length) {
      searchPopover.classList.add("hidden");
      return;
    }
    searchPopover.innerHTML = `
      <div class="search-pop-head">
        <span>Búsquedas recientes</span>
        <button type="button" class="search-pop-clear" id="clear-recents-btn">Limpiar</button>
      </div>
      <div class="search-pop-chips">
        ${recents.map((q) => `<button type="button" class="md-filter-chip recent-search-chip" data-q="${esc(q)}"><span class="ms">history</span>${esc(q)}</button>`).join("")}
      </div>
    `;
    searchPopover.classList.remove("hidden");
    const clr = $("clear-recents-btn");
    if (clr) {
      clr.onclick = () => {
        saveJson(LS_RECENT_SEARCH, []);
        searchPopover.classList.add("hidden");
      };
    }
    searchPopover.querySelectorAll(".recent-search-chip").forEach((b) => {
      b.onclick = () => {
        const q = b.dataset.q || "";
        if (searchInput) searchInput.value = q;
        syncSearchClearBtn();
        searchPopover.classList.add("hidden");
        navigateRoute({ view: "search", params: { q } });
      };
    });
  }
  function renderSearchPopoverMessage(head, message) {
    if (!searchPopover) return;
    searchPopover.innerHTML = `
      <div class="search-pop-head"><span>${esc(head)}</span></div>
      <div class="md-inline-state">${esc(message)}</div>
    `;
    searchPopover.classList.remove("hidden");
  }
  function renderSearchLiveResults(q, items) {
    if (!searchPopover) return;
    if (!items.length) {
      renderSearchPopoverMessage(`Coincidencias para "${q}"`, "No se encontraron títulos. Probá con otro nombre.");
      return;
    }
    searchPopover.innerHTML = `
      <div class="search-pop-head">
        <span>Coincidencias para "${esc(q)}"</span>
        <button type="button" class="search-pop-clear" id="search-view-all-btn"><span class="ms md-ms-sm">search</span> Ver todos</button>
      </div>
      <div class="search-live-list" id="search-live-list" role="listbox" aria-label="Sugerencias de búsqueda"></div>
      <button type="button" class="search-live-more" id="search-live-more-btn"><span class="ms md-ms-md">arrow_forward</span> Ver todos los resultados</button>
    `;
    searchPopover.classList.remove("hidden");
    const listEl = $("search-live-list");
    items.slice(0, 8).forEach((it) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "search-live-item";
      btn.setAttribute("role", "option");
      const candidates = buildImageCandidates([it.poster, it.backdrop], it.id);
      const poster = candidates[0] ? `<img class="search-live-thumb" loading="lazy" referrerpolicy="no-referrer" src="${esc(candidates[0])}" alt="">` : '<span class="search-live-thumb-fallback"><span class="ms">movie</span></span>';
      const meta = [it.year && it.year !== "—" ? it.year : "", isSeriesItem(it) ? "Serie" : "Película", it.score && it.score !== "—" ? "★ " + it.score : ""].filter(Boolean).join(" · ");
      btn.innerHTML = `${poster}<span class="search-live-text"><span class="search-live-title">${esc(it.title)}</span><span class="search-live-meta">${esc(meta)}</span></span><span class="ms md-search-chevron">chevron_right</span>`;
      btn.onclick = () => {
        abortSearchSuggestions();
        searchPopover.classList.add("hidden");
        openDetail(it);
      };
      listEl.appendChild(btn);
    });
    const goAll = () => {
      abortSearchSuggestions();
      searchPopover.classList.add("hidden");
      if (searchInput) searchInput.value = q;
      syncSearchClearBtn();
      navigateRoute({ view: "search", params: { q } });
    };
    const viewAllBtn = $("search-view-all-btn");
    if (viewAllBtn) viewAllBtn.onclick = goAll;
    const moreBtn = $("search-live-more-btn");
    if (moreBtn) moreBtn.onclick = goAll;
  }
  async function fetchSearchSuggestions(q) {
    state.suggestTimer = null;
    if (state.suggestAbort) { try { state.suggestAbort.abort(); } catch {} }
    const ctrl = new AbortController();
    state.suggestAbort = ctrl;
    try {
      const data = await api("search", { value: q, pageNum: 1 }, { signal: ctrl.signal });
      if (ctrl.signal.aborted || state.suggestAbort !== ctrl) return;
      if (!searchInput || searchInput.value.trim() !== q) return;
      const items = cleanNativeItems(data && data.items);
      renderSearchLiveResults(q, items);
    } catch (e) {
      if (e && e.name === "AbortError") return;
      if (state.suggestAbort !== ctrl) return;
      if (searchInput && searchInput.value.trim() === q) {
        renderSearchPopoverMessage(`Coincidencias para "${q}"`, "No se pudo buscar en este momento.");
      }
    } finally {
      if (state.suggestAbort === ctrl) state.suggestAbort = null;
    }
  }
  function scheduleSearchSuggestions() {
    const q = searchInput ? searchInput.value.trim() : "";
    abortSearchSuggestions();
    if (!q) {
      renderRecentSearchesPopover();
      return;
    }
    if (q.length < 2) {
      renderSearchPopoverMessage("Búsqueda", "Escribí al menos 2 letras para ver coincidencias en vivo.");
      return;
    }
    renderSearchPopoverMessage(`Coincidencias para "${q}"`, "Buscando...");
    state.suggestTimer = setTimeout(() => fetchSearchSuggestions(q), 280);
  }
  function renderSearchPopover() {
    if (!searchPopover) return;
    const q = searchInput ? searchInput.value.trim() : "";
    if (!q) renderRecentSearchesPopover();
    else scheduleSearchSuggestions();
  }
  function syncSearchClearBtn() {
    if (searchClearBtn && searchInput) {
      searchClearBtn.classList.toggle("hidden", !searchInput.value.length);
    }
  }
  if (searchInput) {
    searchInput.addEventListener("focus", renderSearchPopover);
    searchInput.addEventListener("input", () => {
      syncSearchClearBtn();
      scheduleSearchSuggestions();
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        searchPopover.classList.add("hidden");
        abortSearchSuggestions();
      }
    });
  }
  if (searchClearBtn) {
    searchClearBtn.onclick = () => {
      searchInput.value = "";
      syncSearchClearBtn();
      abortSearchSuggestions();
      searchInput.focus();
      renderRecentSearchesPopover();
    };
  }
  document.addEventListener("click", (e) => {
    if (searchPopover && !e.target.closest("#search-wrap")) {
      searchPopover.classList.add("hidden");
      abortSearchSuggestions();
    }
  });

  function clearHeroRotation() {
    if (state.heroTimer) { clearInterval(state.heroTimer); state.heroTimer = null; }
  }

  function renderSkeletonGrid(count = 12) {
    const grid = document.createElement("div");
    grid.className = "grid";
    for (let i = 0; i < count; i++) {
      const sk = document.createElement("div");
      sk.className = "skeleton-card";
      sk.innerHTML = '<div class="skeleton-poster"></div><div class="skeleton-line"></div><div class="skeleton-line short"></div>';
      grid.appendChild(sk);
    }
    return grid;
  }

  function cleanNativeItems(items) {
    const seen = new Set();
    return (items || []).filter((it) => {
      if (!it || !it.id || /^mz_/i.test(String(it.id))) return false;
      if (seen.has(it.id)) return false;
      seen.add(it.id);
      return true;
    });
  }

  function makeCard(item, progressObj) {
    const card = document.createElement("article");
    card.className = "md-card";
    card.tabIndex = 0;
    const serie = isSeriesItem(item);
    const score = item.score && item.score !== "—" ? `★ ${esc(item.score)}` : "";
    const year = item.year && item.year !== "—" ? esc(item.year) : "";
    const pct = progressObj && progressObj.duration > 60
      ? Math.min(100, Math.round((progressObj.position / progressObj.duration) * 100))
      : 0;
    const isMixedView = state.view === "home" || state.view === "search" || state.view === "explore" || state.view === "mylist";

    const saved = isInMyList(item.id);
    card.innerHTML = `
      <div class="poster-wrap">
        ${isMixedView && serie ? '<span class="badge-kind serie">Serie</span>' : ""}
        ${score ? `<span class="badge-score">${score}</span>` : ""}
        <div class="card-hover-actions">
          <button type="button" class="card-fab primary quick-play-btn" title="Reproducir"><span class="ms filled">play_arrow</span></button>
          <button type="button" class="card-fab quick-cast-btn" title="Enviar a TV"><span class="ms">cast</span></button>
          <button type="button" class="card-fab quick-list-btn ${saved ? "saved" : ""}" title="${saved ? "Quitar de Mi Lista" : "Guardar en Mi Lista"}"><span class="ms ${saved ? "filled" : ""}">${saved ? "bookmark" : "bookmark_border"}</span></button>
        </div>
        ${pct > 1 ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ""}
      </div>
      <div class="card-body">
        <div class="card-title">${esc(item.title)}</div>
        ${(progressObj && progressObj.epLabel) || year || isMixedView ? `<div class="card-meta">${progressObj && progressObj.epLabel ? esc(progressObj.epLabel) + (year ? " · " : "") : ""}${year || (isMixedView ? (serie ? "Serie" : "Película") : "")}</div>` : ""}
      </div>
    `;
    mountPosterImage(card.querySelector(".poster-wrap"), [item.poster, item.backdrop, item.landscape], item.title, serie);
    const open = () => openDetail(item);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    card.querySelector(".quick-play-btn").addEventListener("click", (e) => { e.stopPropagation(); quickPlayItem(item); });
    card.querySelector(".quick-cast-btn").addEventListener("click", (e) => { e.stopPropagation(); quickCastItem(item); });
    const listBtn = card.querySelector(".quick-list-btn");
    listBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const added = toggleMyList(item);
      listBtn.classList.toggle("saved", added);
      listBtn.title = added ? "Quitar de Mi Lista" : "Guardar en Mi Lista";
      listBtn.innerHTML = `<span class="ms ${added ? "filled" : ""}">${added ? "bookmark" : "bookmark_border"}</span>`;
      showToast(added ? `"${item.title}" guardado en Mi Lista` : `"${item.title}" quitado de Mi Lista`);
      if (state.view === "mylist") loadMyListView();
    });
    return card;
  }

  function makeStremioCatalogCard(entry) {
    const card = document.createElement("article");
    card.className = "md-card" + (entry.available ? "" : " card-unavailable");
    card.tabIndex = 0;

    const bItem = entry.backendItem;
    const displayTitle = (bItem && bItem.title) || entry.name;
    const rating = entry.imdbRating || (bItem && bItem.score && bItem.score !== "—" ? bItem.score : "");
    const year = entry.year || (bItem && bItem.year && bItem.year !== "—" ? bItem.year : "");
    const prog = bItem ? getItemProgress(bItem.id) : null;
    const pct = prog && prog.duration > 60 ? Math.min(100, Math.round((prog.position / prog.duration) * 100)) : 0;
    const saved = bItem ? isInMyList(bItem.id) : false;

    card.innerHTML = `
      <div class="poster-wrap">
        ${!entry.available ? '<span class="badge-avail no">Solo info</span>' : ""}
        ${rating ? `<span class="badge-score">★ ${esc(rating)}</span>` : ""}
        ${entry.available ? `
          <div class="card-hover-actions">
            <button type="button" class="card-fab primary quick-play-btn" title="Reproducir"><span class="ms filled">play_arrow</span></button>
            <button type="button" class="card-fab quick-cast-btn" title="Enviar a TV"><span class="ms">cast</span></button>
            <button type="button" class="card-fab quick-list-btn ${saved ? "saved" : ""}" title="${saved ? "Quitar de Mi Lista" : "Guardar en Mi Lista"}"><span class="ms ${saved ? "filled" : ""}">${saved ? "bookmark" : "bookmark_border"}</span></button>
          </div>
        ` : ""}
        ${pct > 1 ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ""}
      </div>
      <div class="card-body">
        <div class="card-title">${esc(displayTitle)}</div>
        <div class="card-meta">${year ? esc(year) : (entry.type === "series" ? "Serie" : "Película")}${!entry.available ? " · No en servidor" : ""}</div>
      </div>
    `;

    const posterUrls = bItem
      ? [entry.poster, bItem.poster, entry.background, bItem.backdrop]
      : [entry.poster, entry.background];
    mountPosterImage(card.querySelector(".poster-wrap"), posterUrls, displayTitle, entry.type === "series", entry.imdbId);

    const open = () => {
      if (entry.available && bItem) {
        openDetail(Object.assign({}, bItem, {
          poster: healClientImageUrl(bItem.poster) || entry.poster,
          backdrop: healClientImageUrl(bItem.backdrop) || entry.background,
          score: entry.imdbRating || bItem.score,
        }));
      } else {
        openStremioPreviewModal(entry);
      }
    };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    if (entry.available && bItem) {
      card.querySelector(".quick-play-btn").addEventListener("click", (e) => { e.stopPropagation(); quickPlayItem(bItem); });
      card.querySelector(".quick-cast-btn").addEventListener("click", (e) => { e.stopPropagation(); quickCastItem(bItem); });
      const listBtn = card.querySelector(".quick-list-btn");
      listBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const added = toggleMyList(bItem);
        listBtn.classList.toggle("saved", added);
        listBtn.innerHTML = `<span class="ms ${added ? "filled" : ""}">${added ? "bookmark" : "bookmark_border"}</span>`;
        showToast(added ? `"${displayTitle}" guardado en Mi Lista` : `"${displayTitle}" quitado de Mi Lista`);
      });
    }
    return card;
  }

  function openStremioPreviewModal(entry) {
    const previewId = entry.imdbId || entry.name || "";
    state.openDetailId = previewId;
    saveCurrentScroll();
    const hs = history.state || { base: state.baseRoute };
    if (previewId && hs.detailId !== previewId) {
      const nextState = { base: hs.base || state.baseRoute, detailId: previewId };
      const url = "/title/" + encodeURIComponent(previewId);
      if (hs.detailId) {
        if (hs.detailPushed) nextState.detailPushed = true;
        history.replaceState(nextState, "", url);
      } else {
        nextState.detailPushed = true;
        history.pushState(nextState, "", url);
      }
    }
    detailModal.classList.remove("hidden");
    activateFocusTrap("detail", detailModal, $("detail-close"));
    const bg = healClientImageUrl(entry.background) || healClientImageUrl(entry.poster) || "";
    const posterSrc = buildImageCandidates([entry.poster, entry.background], entry.imdbId)[0] || "";
    const genres = Array.isArray(entry.genres) ? entry.genres.join(" · ") : "";
    detailBody.innerHTML = `
      <div class="detail-banner" style="background-image:url('${esc(bg)}')">
        ${posterSrc ? `<img class="detail-poster" referrerpolicy="no-referrer" src="${esc(posterSrc)}" alt="${esc(entry.name)}" onerror="this.style.display='none'">` : ""}
        <div class="detail-head">
          <h2 class="detail-title">${esc(entry.name)}</h2>
          <div class="detail-meta">
            ${entry.imdbRating ? `<span class="score">★ ${esc(entry.imdbRating)} IMDb</span>` : ""}
            ${entry.year ? `<span>${esc(entry.year)}</span>` : ""}
            ${entry.runtime ? `<span>${esc(entry.runtime)}</span>` : ""}
            ${genres ? `<span>${esc(genres)}</span>` : ""}
          </div>
          <div class="hero-actions">
            <button class="md-filled-btn" id="stremio-manual-search">
              <span class="ms">search</span><span>Buscar en JellyTV</span>
            </button>
          </div>
        </div>
      </div>
      <div class="detail-body">
        <div class="unavailable-notice">
          Este título figura en el catálogo externo pero no coincidió automáticamente con tu servidor.
          Podés buscarlo manualmente en caso de que esté cargado con otro título en español.
        </div>
        ${entry.description ? `<p class="detail-plot">${esc(entry.description)}</p>` : ""}
        <div class="detail-credits">
          ${entry.director ? `<div><strong>Dirección:</strong> ${esc(entry.director)}</div>` : ""}
          ${entry.cast && entry.cast.length ? `<div><strong>Reparto:</strong> ${esc(entry.cast.join(", "))}</div>` : ""}
        </div>
      </div>
    `;
    $("stremio-manual-search").onclick = () => {
      closeDetail({ history: false, restoreFocus: false });
      $("search-input").value = entry.name;
      syncSearchClearBtn();
      navigateRoute({ view: "search", params: { q: entry.name } }, { replace: true });
    };
  }

  function renderHeroSlides(items, tagText) {
    clearHeroRotation();
    const slides = (items || []).filter((x) => x && (x.backdrop || x.landscape || x.poster)).slice(0, 6);
    if (!slides.length) { heroEl.classList.add("hidden"); return; }
    state.heroSlides = slides;
    state.heroIndex = 0;

    function drawSlide(idx) {
      const item = slides[idx];
      if (!item) return;
      const bg = item.backdrop || item.landscape || item.poster || "";
      const inList = isInMyList(item.id);
      const prog = getItemProgress(item.id);
      const playLabel = prog && prog.position > 30 ? `Continuar (${formatTime(prog.position)})` : "Reproducir ahora";

      heroEl.innerHTML = `
        <div class="hero-bg" style="background-image:url('${esc(bg)}')"></div>
        <div class="hero-grad"></div>
        <div class="hero-content">
          <span class="hero-tag">${esc(tagText || (isSeriesItem(item) ? "Serie Destacada" : "Película Destacada"))}</span>
          <h1 class="hero-title">${esc(item.title)}</h1>
          <div class="hero-meta">
            ${item.score && item.score !== "—" ? `<span class="hero-meta-chip score">★ ${esc(item.score)}</span>` : ""}
            ${item.year && item.year !== "—" ? `<span class="hero-meta-chip">${esc(item.year)}</span>` : ""}
            ${item.duration ? `<span class="hero-meta-chip">${esc(item.duration)}</span>` : ""}
            ${Array.isArray(item.genres) && item.genres.length ? `<span class="hero-meta-chip">${esc(item.genres.slice(0, 3).join(" · "))}</span>` : ""}
          </div>
          ${item.synopsis ? `<p class="hero-plot">${esc(item.synopsis)}</p>` : ""}
          <div class="hero-actions">
            <button class="md-filled-btn md-btn-lg" id="hero-play"><span class="ms filled">play_arrow</span><span>${playLabel}</span></button>
            <button class="md-tonal-btn md-btn-lg" id="hero-cast"><span class="ms">cast</span><span>Enviar a TV</span></button>
            <button class="md-outlined-btn md-btn-lg" id="hero-detail"><span class="ms">info</span><span>Detalles</span></button>
            <button class="md-outlined-btn md-btn-lg" id="hero-list"><span class="ms">${inList ? "bookmark" : "bookmark_border"}</span><span>${inList ? "Guardado" : "Mi Lista"}</span></button>
          </div>
        </div>
        ${slides.length > 1 ? `
          <button type="button" class="hero-nav-arrow prev" id="hero-prev" aria-label="Destacado anterior"><span class="ms">chevron_left</span></button>
          <button type="button" class="hero-nav-arrow next" id="hero-next" aria-label="Siguiente destacado"><span class="ms">chevron_right</span></button>
          <div class="hero-dots">
            ${slides.map((_, i) => `<button type="button" class="hero-dot ${i === idx ? "active" : ""}" data-idx="${i}" aria-label="Destacado ${i + 1}"></button>`).join("")}
          </div>
        ` : ""}
      `;
      heroEl.classList.remove("hidden");
      $("hero-play").onclick = () => quickPlayItem(item);
      $("hero-cast").onclick = () => quickCastItem(item);
      $("hero-detail").onclick = () => openDetail(item);
      $("hero-list").onclick = () => {
        const added = toggleMyList(item);
        $("hero-list").innerHTML = `<span class="ms ${added ? "filled" : ""}">${added ? "bookmark" : "bookmark_border"}</span><span>${added ? "Guardado" : "Mi Lista"}</span>`;
        showToast(added ? `"${item.title}" guardado en Mi Lista` : `"${item.title}" quitado de Mi Lista`);
      };
      const prevBtn = $("hero-prev");
      const nextBtn = $("hero-next");
      if (prevBtn) prevBtn.onclick = () => { state.heroIndex = (state.heroIndex - 1 + slides.length) % slides.length; drawSlide(state.heroIndex); };
      if (nextBtn) nextBtn.onclick = () => { state.heroIndex = (state.heroIndex + 1) % slides.length; drawSlide(state.heroIndex); };
      heroEl.querySelectorAll(".hero-dot").forEach((dot) => {
        dot.onclick = () => { state.heroIndex = Number(dot.dataset.idx); drawSlide(state.heroIndex); };
      });
    }

    drawSlide(0);
    if (slides.length > 1) {
      state.heroTimer = setInterval(() => {
        if (state.player.active || !detailModal.classList.contains("hidden")) return;
        state.heroIndex = (state.heroIndex + 1) % slides.length;
        drawSlide(state.heroIndex);
      }, 9000);
    }
  }

  function renderCarouselRow(title, items, progressMap) {
    if (!items || !items.length) return null;
    const sec = document.createElement("section");
    sec.className = "row-section";

    const head = document.createElement("div");
    head.className = "row-header";
    head.innerHTML = `
      <div class="row-header-left">
        <span class="row-title">${esc(title)}</span>
        <span class="row-count">${items.length}</span>
      </div>
      <div class="row-arrows">
        <button type="button" class="md-icon-btn" data-dir="-1" aria-label="Anterior"><span class="ms">chevron_left</span></button>
        <button type="button" class="md-icon-btn" data-dir="1" aria-label="Siguiente"><span class="ms">chevron_right</span></button>
      </div>
    `;

    const track = document.createElement("div");
    track.className = "carousel";
    items.forEach((it) => track.appendChild(makeCard(it, progressMap ? progressMap[it.id] : null)));

    head.querySelectorAll("[data-dir]").forEach((b) => {
      b.onclick = () => {
        const dir = Number(b.dataset.dir);
        track.scrollBy({ left: dir * Math.max(440, track.clientWidth * 0.8), behavior: "smooth" });
      };
    });

    sec.appendChild(head);
    sec.appendChild(track);
    return sec;
  }

  function renderGrid(items, progressMap) {
    const grid = document.createElement("div");
    grid.className = "grid";
    items.forEach((it) => grid.appendChild(makeCard(it, progressMap ? progressMap[it.id] : null)));
    return grid;
  }

  async function ensureCatalogsMeta() {
    if (state.catalogsMeta.length) return state.catalogsMeta;
    try {
      const r = await fetch("/api/catalogs").then((x) => x.json());
      if (r && r.ok && Array.isArray(r.catalogs)) state.catalogsMeta = r.catalogs;
    } catch {}
    return state.catalogsMeta;
  }

  async function renderHomePlatformStrip() {
    const cats = await ensureCatalogsMeta();
    if (!cats.length) { platformStripEl.classList.add("hidden"); return; }
    // Priorizar plataformas conocidas en una sola fila limpia y desplazable
    const ordered = [
      ...cats.filter((c) => c.group === "platforms"),
      ...cats.filter((c) => c.group === "featured"),
    ];
    platformStripEl.innerHTML = `<div class="platform-cards" id="platform-cards-wrap"></div>`;
    const wrap = $("platform-cards-wrap");
    ordered.forEach((c) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "platform-tile" + (c.id === "appletv" || c.id === "peacock" || c.id === "imdb" ? " light-badge" : "");
      tile.style.setProperty("--tile-accent", c.accent);
      tile.innerHTML = `<span class="platform-badge">${esc(c.badge)}</span><span class="platform-tile-name">${esc(c.name)}</span>`;
      tile.onclick = () => navigateRoute({ view: "catalogs", params: { catalogId: c.id, catalogType: "movie" } });
      wrap.appendChild(tile);
    });
    platformStripEl.classList.remove("hidden");
  }

  async function fetchRoot(root) {
    if (state.homeCache[root]) return state.homeCache[root];
    const data = await api("home", { root, pageNum: 1 });
    const items = cleanNativeItems(data && data.items);
    if (items.length && !state.liveImageHost) {
      const first = items.find((x) => x.poster && /^https?:\/\/[^\/]+\/public\/images\//i.test(x.poster));
      if (first) {
        const m = /^https?:\/\/([^\/]+)\/public\/images\//i.exec(first.poster);
        if (m && m[1]) state.liveImageHost = m[1];
      }
    }
    if (items.length) state.homeCache[root] = items;
    return items;
  }

  function renderContinueWatchingRow() {
    const progMap = getProgressMap();
    const list = Object.values(progMap)
      .filter((p) => p && p.item && p.position > 15 && (!p.duration || p.position / p.duration < 0.96))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 16);
    if (!list.length) return null;
    return renderCarouselRow("Seguir viendo", list.map((p) => p.item), progMap);
  }

  function cleanEpisodeTitle(ep, fallbackIdx) {
    const num = (ep && ep.number) || (fallbackIdx + 1);
    return String((ep && ep.title) || `Episodio ${num}`).replace(/^.*_[0-9]+$/, `Episodio ${num}`);
  }

  async function playNextFromResume(item, nextEpId) {
    try {
      const det = await fetchDetailCached(item.id);
      const eps = (det && det.episodes) || [];
      const seasons = cleanSeasonsList(det && det.seasons);
      const idx = eps.findIndex((e) => e.id === nextEpId);
      if (idx >= 0) {
        startEpisodePlayback(mergeDefinedDetail(item, (det && det.item) || {}), eps, idx, 0, seasons);
      } else {
        quickPlayItem(item);
      }
    } catch {
      quickPlayItem(item);
    }
  }

  function renderResumeStrip() {
    if (!resumeStripEl) return;
    const progMap = getProgressMap();
    const list = Object.values(progMap)
      .filter((p) => p && p.item && p.item.id && p.position > 10 && (!p.duration || p.position / p.duration < 0.97))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 10);
    if (!list.length) {
      resumeStripEl.innerHTML = "";
      resumeStripEl.classList.add("hidden");
      return;
    }
    resumeStripEl.innerHTML = `
      <div class="resume-head">
        <div class="resume-head-title"><span class="ms" aria-hidden="true">play_circle</span>Continuar viendo</div>
      </div>
      <div class="resume-rail" id="resume-rail"></div>
    `;
    const rail = $("resume-rail");
    list.forEach((p) => {
      const item = p.item;
      const card = document.createElement("article");
      card.className = "resume-card";
      card.tabIndex = 0;
      const poster = buildImageCandidates([item.poster, item.backdrop, item.landscape], item.id)[0] || "";
      const pct = p.duration > 60 ? Math.min(100, Math.round((p.position / p.duration) * 100)) : 0;
      const subParts = [];
      if (p.epLabel) subParts.push(p.epLabel);
      if (p.duration > 60) subParts.push(`${formatTime(p.position)} / ${formatTime(p.duration)}`);
      const nextEp = p.nextEp && p.nextEp.id ? p.nextEp : null;
      card.innerHTML = `
        ${poster ? `<img class="resume-poster" loading="lazy" referrerpolicy="no-referrer" src="${esc(poster)}" alt="">` : '<span class="resume-poster" aria-hidden="true"></span>'}
        <div class="resume-info">
          <div class="resume-title">${esc(item.title || "Sin título")}</div>
          ${subParts.length ? `<div class="resume-sub">${esc(subParts.join(" · "))}</div>` : ""}
          <div class="resume-progress" aria-hidden="true"><i style="width:${pct}%"></i></div>
          <div class="resume-actions">
            <button type="button" class="md-filled-btn resume-play-btn"><span class="ms filled">play_arrow</span><span>Continuar</span></button>
            ${nextEp ? '<button type="button" class="md-tonal-btn resume-next-btn"><span class="ms">skip_next</span><span>Siguiente</span></button>' : ""}
          </div>
        </div>
      `;
      card.onclick = (e) => {
        if (e.target.closest("button")) return;
        quickPlayItem(item);
      };
      card.querySelector(".resume-play-btn").onclick = () => quickPlayItem(item);
      const nextBtn = card.querySelector(".resume-next-btn");
      if (nextBtn) nextBtn.onclick = () => playNextFromResume(item, nextEp.id);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && e.target === card) quickPlayItem(item);
      });
      rail.appendChild(card);
    });
    resumeStripEl.classList.remove("hidden");
  }

  function updateResumeStripForView(view) {
    if (!resumeStripEl) return;
    if (view === "home" || view === "mylist") renderResumeStrip();
    else {
      resumeStripEl.innerHTML = "";
      resumeStripEl.classList.add("hidden");
    }
  }
  let resumeRefreshTimer = null;
  function scheduleResumeStripRefresh() {
    if (resumeRefreshTimer) return;
    resumeRefreshTimer = setTimeout(() => {
      resumeRefreshTimer = null;
      if (state.view === "home" || state.view === "mylist") renderResumeStrip();
    }, 250);
  }

  function renderRootFilteredContent(items) {
    const filtered = applyItemFilters(items, state.filters);
    const groups = groupItemsByRow(filtered);
    if (state.activeCategory !== "all" && !groups.has(state.activeCategory)) state.activeCategory = "all";
    const groupNames = Array.from(groups.keys());
    renderCombinedFilterBar({
      items,
      onChange: () => { state.activeCategory = "all"; renderRootFilteredContent(items); },
      categoryNames: groupNames,
      activeCategory: state.activeCategory,
      onCategorySelect: (cat) => { state.activeCategory = cat; renderRootFilteredContent(items); },
    });
    renderCategorizedContent(groups, filtered, state.activeCategory);
    if (hasActiveFilters()) setStatusBar(`Mostrando ${filtered.length} de ${items.length} títulos`);
    else setStatusBar("");
  }

  function groupItemsByRow(items) {
    const groups = new Map();
    items.forEach((it) => {
      const name = (it.row && it.row.trim()) || "Destacados";
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(it);
    });
    return groups;
  }

  function resetSectionBars() {
    clearHeroRotation();
    platformStripEl.classList.add("hidden");
    catalogBarEl.classList.add("hidden");
    exploreBarEl.classList.add("hidden");
    filterBarEl.classList.add("hidden");
    filterBarEl.classList.remove("has-controls", "is-collapsible");
    filterBarEl.innerHTML = "";
    loadMoreWrapEl.classList.add("hidden");
  }

  async function loadRootView(view, opts = {}) {
    state.view = view;
    state.activeCategory = "all";
    setActiveNav(view);
    resetSectionBars();
    updateResumeStripForView(view);

    const alreadyCached = view === "home"
      ? !!(state.homeCache.featured && state.homeCache.movies && state.homeCache.series)
      : !!state.homeCache[view];
    if (!alreadyCached) {
      contentRootEl.innerHTML = "";
      contentRootEl.appendChild(renderSkeletonGrid(10));
      setStatusBar("Cargando...");
    } else {
      setStatusBar("");
    }

    try {
      if (view === "home") {
        const [featured, movies, series] = await Promise.all([
          fetchRoot("featured"),
          fetchRoot("movies"),
          fetchRoot("series"),
        ]);
        const heroPool = featured.filter((x) => x.backdrop || x.landscape);
        renderHeroSlides(heroPool.length ? heroPool : movies, "Destacado");
        renderHomePlatformStrip();

        contentRootEl.innerHTML = "";

        const sections = [
          ["Novedades", featured.slice(0, 28)],
          ["Películas Populares", movies.slice(0, 36)],
          ["Series Populares", series.slice(0, 36)],
        ];
        const movieGroups = groupItemsByRow(movies);
        ["2026", "Acción", "Horror", "Comedia", "Ciencia ficción"].forEach((g) => {
          if (movieGroups.has(g)) sections.push([g, movieGroups.get(g)]);
        });

        sections.forEach(([title, list]) => {
          const row = renderCarouselRow(title, list, getProgressMap());
          if (row) contentRootEl.appendChild(row);
        });
        setStatusBar("");
        return;
      }

      const items = await fetchRoot(view);
      const heroPool = items.filter((x) => x.backdrop || x.landscape);
      const labels = { movies: "Películas", series: "Series", anime: "Anime", kids: "Infantil" };
      renderHeroSlides(heroPool.length ? heroPool : items, labels[view] || view);

      renderRootFilteredContent(items);
    } catch (e) {
      contentRootEl.innerHTML = `<div class="empty-state">Error cargando catálogo: ${esc(e.message)}</div>`;
      setStatusBar("No se pudo cargar el catálogo.");
    }
  }

  // ==================== CATÁLOGOS STREMIO CON CACHÉ INSTANTÁNEA (0ms) ====================
  function getCatalogCacheKey(id, type) {
    return `${id || state.catalog.id}:${type || state.catalog.type}`;
  }

  function getActiveCatalogEntry() {
    return state.catalogCache[getCatalogCacheKey()] || null;
  }

  function buildCatalogRoute() {
    const p = { catalogId: state.catalog.id, catalogType: state.catalog.type };
    if (state.catalog.sort === "rating") p.sort = "rating";
    if (state.catalog.availFilter === "all") p.avail = "all";
    return { view: "catalogs", params: p };
  }
  function updateCatalogRoute() {
    state.baseRoute = buildCatalogRoute();
    syncBaseRouteUrl(state.baseRoute);
  }

  async function loadCatalogsView(catId, type, opts = {}) {
    state.view = "catalogs";
    setActiveNav("catalogs");
    resetSectionBars();
    heroEl.classList.add("hidden");

    const cats = await ensureCatalogsMeta();
    if (catId) state.catalog.id = catId;
    if (type) state.catalog.type = type;
    if (!opts.fromRoute) updateCatalogRoute();

    renderCatalogControlBar(cats);
    openCatalogOrUseCache(false);
  }

  function openCatalogOrUseCache(forceRefresh) {
    const entry = getActiveCatalogEntry();
    if (!forceRefresh && entry && entry.items.length > 0) {
      // Cero recarga: mostrar al instante desde caché en memoria
      if (entry.sort !== state.catalog.sort) {
        entry.sort = state.catalog.sort;
        sortCatalogItems(entry.items, entry.sort);
      }
      entry.availFilter = state.catalog.availFilter;
      syncCatalogControlChips();
      renderCatalogGrid();
      loadMoreWrapEl.classList.toggle("hidden", !entry.hasMore);
      return;
    }
    fetchCatalogPage(1, true, forceRefresh);
  }

  function syncCatalogControlChips() {
    catalogBarEl.querySelectorAll(".md-platform-chip").forEach((b) => {
      b.classList.toggle("active", b.dataset.cat === state.catalog.id);
    });
    catalogBarEl.querySelectorAll("#cat-type-toggle button").forEach((b) => {
      b.classList.toggle("active", b.dataset.type === state.catalog.type);
    });
    const unavailBtn = $("cat-toggle-unavail");
    if (unavailBtn) unavailBtn.classList.toggle("active", state.catalog.availFilter === "all");
    const sortBtn = $("cat-sort-rating");
    if (sortBtn) sortBtn.classList.toggle("active", state.catalog.sort === "rating");
  }

  function renderCatalogControlBar(cats) {
    const platforms = cats.filter((c) => c.group === "platforms");
    const featured = cats.filter((c) => c.group === "featured");

    catalogBarEl.innerHTML = `
      <div class="catalog-tabs-scroll" role="tablist" aria-label="Plataformas">
        ${platforms.map((c) => `
          <button type="button" role="tab" class="md-platform-chip ${c.id === state.catalog.id ? "active" : ""}" data-cat="${c.id}" style="--pill-accent:${c.accent}">
            <span class="md-platform-dot"></span><span>${esc(c.name)}</span>
          </button>
        `).join("")}
        <span class="catalog-tab-sep" aria-hidden="true"></span>
        ${featured.map((c) => `
          <button type="button" role="tab" class="md-platform-chip ${c.id === state.catalog.id ? "active" : ""}" data-cat="${c.id}" style="--pill-accent:${c.accent}">
            <span class="md-platform-dot"></span><span>${esc(c.name)}</span>
          </button>
        `).join("")}
      </div>

      <div class="catalog-toolbar">
        <div class="catalog-toolbar-left">
          <div class="md-segmented" id="cat-type-toggle">
            <button type="button" data-type="movie" class="${state.catalog.type === "movie" ? "active" : ""}">
              <span class="ms">movie</span><span>Películas</span>
            </button>
            <button type="button" data-type="series" class="${state.catalog.type === "series" ? "active" : ""}">
              <span class="ms">live_tv</span><span>Series</span>
            </button>
          </div>
          <button type="button" class="md-filter-chip ${state.catalog.sort === "rating" ? "active" : ""}" id="cat-sort-rating">
            <span class="ms">star</span><span>Mejor IMDb</span>
          </button>
          <button type="button" class="md-filter-chip ${state.catalog.availFilter === "all" ? "active" : ""}" id="cat-toggle-unavail" title="Incluir títulos que no están en el servidor">
            <span class="ms">visibility</span><span>Ver todos</span>
          </button>
        </div>

        <div class="catalog-toolbar-right">
          <span class="catalog-cache-pill hidden" id="catalog-cache-pill">
            <span class="ms">bolt</span><span id="catalog-cache-text">Caché semanal</span>
          </span>
          <button type="button" class="md-icon-btn" id="cat-refresh-btn" title="Forzar actualización desde internet">
            <span class="ms">refresh</span>
          </button>
        </div>
      </div>
    `;
    catalogBarEl.classList.remove("hidden");

    catalogBarEl.querySelectorAll(".md-platform-chip").forEach((btn) => {
      btn.onclick = () => {
        state.catalog.id = btn.dataset.cat;
        state.filters = { genre: "all", year: "all", sort: "relevance" };
        state.activeCategory = "all";
        updateCatalogRoute();
        syncCatalogControlChips();
        openCatalogOrUseCache(false);
      };
    });

    catalogBarEl.querySelectorAll("#cat-type-toggle button").forEach((btn) => {
      btn.onclick = () => {
        state.catalog.type = btn.dataset.type;
        state.filters = { genre: "all", year: "all", sort: "relevance" };
        state.activeCategory = "all";
        updateCatalogRoute();
        syncCatalogControlChips();
        openCatalogOrUseCache(false);
      };
    });

    $("cat-refresh-btn").onclick = () => {
      showToast("Actualizando catálogo desde la plataforma...");
      openCatalogOrUseCache(true);
    };

    $("cat-toggle-unavail").onclick = () => {
      state.catalog.availFilter = state.catalog.availFilter === "available" ? "all" : "available";
      const entry = getActiveCatalogEntry();
      if (entry) entry.availFilter = state.catalog.availFilter;
      updateCatalogRoute();
      syncCatalogControlChips();
      renderCatalogGrid();
    };

    $("cat-sort-rating").onclick = () => {
      state.catalog.sort = state.catalog.sort === "rating" ? "available_first" : "rating";
      const entry = getActiveCatalogEntry();
      if (entry) {
        entry.sort = state.catalog.sort;
        sortCatalogItems(entry.items, entry.sort);
      }
      updateCatalogRoute();
      syncCatalogControlChips();
      renderCatalogGrid();
    };
  }

  function sortCatalogItems(items, sortMode) {
    items.sort((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      if (sortMode === "rating") return (Number(b.imdbRating) || 0) - (Number(a.imdbRating) || 0);
      return a.rank - b.rank;
    });
  }

  async function fetchCatalogPage(page, reset, forceRefresh = false) {
    const reqToken = ++state.catalog.reqToken;
    const catId = state.catalog.id;
    const catType = state.catalog.type;
    const key = getCatalogCacheKey(catId, catType);
    state.catalog.loading = true;

    if (reset) {
      contentRootEl.innerHTML = "";
      contentRootEl.appendChild(renderSkeletonGrid(12));
      loadMoreWrapEl.classList.add("hidden");
      setStatusBar(forceRefresh ? "Actualizando catálogo..." : "");
    } else {
      loadMoreBtn.disabled = true;
      loadMoreBtn.querySelector("span:last-child").textContent = "Cargando más títulos...";
    }

    try {
      let url = `/api/catalog?id=${encodeURIComponent(catId)}&type=${encodeURIComponent(catType)}&page=${page}&limit=24&sort=${encodeURIComponent(state.catalog.sort)}`;
      if (forceRefresh) url += "&refresh=1";
      const data = await fetch(url).then((r) => r.json());
      if (reqToken !== state.catalog.reqToken || state.view !== "catalogs") return;
      if (!data || !data.ok) throw new Error((data && data.error) || "Error cargando catálogo");

      let entry = reset || !state.catalogCache[key]
        ? { items: [], page: 1, hasMore: false, totalCatalogItems: 0, sort: state.catalog.sort, availFilter: state.catalog.availFilter, cachedAt: data.cachedAt || Date.now() }
        : state.catalogCache[key];

      const seen = new Set(entry.items.map((x) => x.imdbId || x.name));
      (data.items || []).forEach((it) => {
        const k = it.imdbId || it.name;
        if (!seen.has(k)) { seen.add(k); entry.items.push(it); }
      });
      entry.page = page;
      entry.hasMore = !!data.hasMore;
      entry.totalCatalogItems = data.totalCatalogItems || entry.items.length;
      entry.sort = state.catalog.sort;
      entry.availFilter = state.catalog.availFilter;
      entry.cachedAt = data.cachedAt || Date.now();
      sortCatalogItems(entry.items, entry.sort);
      state.catalogCache[key] = entry;

      renderCatalogGrid();
      loadMoreWrapEl.classList.toggle("hidden", !entry.hasMore);
    } catch (e) {
      if (reqToken !== state.catalog.reqToken) return;
      if (reset) contentRootEl.innerHTML = `<div class="empty-state">No se pudo cargar este catálogo: ${esc(e.message)}</div>`;
      else showToast("Error cargando más títulos: " + e.message);
      setStatusBar("");
    } finally {
      if (reqToken === state.catalog.reqToken) {
        state.catalog.loading = false;
        loadMoreBtn.disabled = false;
        loadMoreBtn.querySelector("span:last-child").textContent = "Cargar más títulos";
      }
    }
  }

  function renderCatalogGrid() {
    const entry = getActiveCatalogEntry();
    const all = (entry && entry.items) || [];
    const availList = all.filter((x) => x.available);

    const cachePill = $("catalog-cache-pill");
    const cacheText = $("catalog-cache-text");
    if (cachePill && cacheText && entry) {
      cacheText.textContent = `${availList.length} listos · ${formatCacheAge(entry.cachedAt)}`;
      cachePill.classList.remove("hidden");
    }

    let filtered = state.catalog.availFilter === "available"
      ? (availList.length ? availList : all)
      : all;
    filtered = applyItemFilters(filtered, state.filters);

    if (all.length) {
      renderCombinedFilterBar({
        items: all,
        onChange: renderCatalogGrid,
      });
    } else {
      filterBarEl.classList.add("hidden");
      filterBarEl.innerHTML = "";
    }

    contentRootEl.innerHTML = "";
    if (!filtered.length) {
      contentRootEl.innerHTML = '<div class="empty-state">No hay títulos con estos filtros en el lote actual. Probá cargar más o actualizar.</div>';
    } else {
      const grid = document.createElement("div");
      grid.className = "grid";
      filtered.forEach((it) => grid.appendChild(makeStremioCatalogCard(it)));
      contentRootEl.appendChild(grid);
    }
    setStatusBar(all.length ? `Mostrando ${filtered.length} de ${all.length} títulos cargados` : "");
  }

  function renderCategoryFilterBar(names, onSelect) {
    filterBarEl.innerHTML = "";
    if (!names.length) { filterBarEl.classList.add("hidden"); return; }
    const allChip = document.createElement("button");
    allChip.className = "md-filter-chip active";
    allChip.textContent = "Todas las filas";
    allChip.onclick = () => {
      filterBarEl.querySelectorAll(".md-filter-chip").forEach((c) => c.classList.remove("active"));
      allChip.classList.add("active");
      onSelect("all");
    };
    filterBarEl.appendChild(allChip);

    names.forEach((name) => {
      const chip = document.createElement("button");
      chip.className = "md-filter-chip";
      chip.textContent = name;
      chip.onclick = () => {
        filterBarEl.querySelectorAll(".md-filter-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        onSelect(name);
      };
      filterBarEl.appendChild(chip);
    });
    filterBarEl.classList.remove("hidden");
  }

  function renderCategorizedContent(groups, allItems, selectedCat) {
    contentRootEl.innerHTML = "";
    const progMap = getProgressMap();
    if (selectedCat === "all") {
      groups.forEach((list, name) => {
        const row = renderCarouselRow(name, list, progMap);
        if (row) contentRootEl.appendChild(row);
      });
    } else {
      contentRootEl.appendChild(renderGrid(groups.get(selectedCat) || [], progMap));
    }
  }

  // Explorar A-Z + Colecciones
  const EXPLORE_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
  const EXPLORE_TOPICS = ["2026", "2025", "2024", "Marvel", "Disney", "Netflix", "HBO", "Anime", "Terror", "Acción", "Comedia", "Drama"];

  function loadExploreView(initialKey, opts = {}) {
    state.view = "explore";
    setActiveNav("explore");
    resetSectionBars();
    heroEl.classList.add("hidden");
    state.exploreKey = initialKey || state.exploreKey || "A";
    state.exploreFilter = "all";

    exploreBarEl.innerHTML = "";
    const row1 = document.createElement("div");
    row1.className = "catalog-group";
    row1.innerHTML = '<span class="md-section-label">A–Z:</span>';
    EXPLORE_LETTERS.forEach((ch) => {
      const b = document.createElement("button");
      b.className = "md-filter-chip letter-chip" + (state.exploreKey.toUpperCase() === ch ? " active" : "");
      b.textContent = ch;
      b.onclick = () => navigateRoute({ view: "explore", params: { exploreKey: ch.toLowerCase() } });
      row1.appendChild(b);
    });

    const row2 = document.createElement("div");
    row2.className = "catalog-group";
    row2.innerHTML = '<span class="md-section-label">Colecciones:</span>';
    EXPLORE_TOPICS.forEach((topic) => {
      const b = document.createElement("button");
      b.className = "md-filter-chip" + (state.exploreKey.toLowerCase() === topic.toLowerCase() ? " active" : "");
      b.textContent = topic;
      b.onclick = () => navigateRoute({ view: "explore", params: { exploreKey: topic } });
      row2.appendChild(b);
    });

    exploreBarEl.appendChild(row1);
    exploreBarEl.appendChild(row2);
    exploreBarEl.classList.remove("hidden");

    fetchExplore(state.exploreKey, 1, true);
  }

  async function fetchExplore(key, page, reset) {
    state.exploreKey = key;
    state.explorePage = page;
    state.exploreToken = (state.exploreToken || 0) + 1;
    const token = state.exploreToken;
    exploreBarEl.querySelectorAll(".md-filter-chip").forEach((c) => {
      c.classList.toggle("active", c.textContent.toLowerCase() === String(key).toLowerCase());
    });
    if (reset) {
      state.exploreItems = [];
      contentRootEl.innerHTML = "";
      contentRootEl.appendChild(renderSkeletonGrid(12));
      setStatusBar(`Explorando "${key.toUpperCase()}"...`);
    } else {
      loadMoreBtn.disabled = true;
      loadMoreBtn.querySelector("span:last-child").textContent = "Cargando...";
    }
    try {
      const data = await api("search", { value: key, pageNum: page });
      if (token !== state.exploreToken || state.view !== "explore") return;
      const batch = cleanNativeItems(data && data.items);
      const seen = new Set(state.exploreItems.map((x) => x.id));
      batch.forEach((it) => { if (!seen.has(it.id)) { seen.add(it.id); state.exploreItems.push(it); } });
      state.exploreTotal = Number(data && data.total) || state.exploreItems.length;
      renderExploreGrid();
      const hasMore = batch.length >= 40 || state.exploreItems.length < state.exploreTotal;
      loadMoreWrapEl.classList.toggle("hidden", !hasMore || !batch.length);
    } catch (e) {
      if (e && e.name === "AbortError") return;
      if (token !== state.exploreToken) return;
      if (reset || !state.exploreItems.length) {
        contentRootEl.innerHTML = `<div class="empty-state">No se pudo explorar "${esc(key)}": ${esc(e.message)}</div>`;
        filterBarEl.classList.add("hidden");
        filterBarEl.innerHTML = "";
        loadMoreWrapEl.classList.add("hidden");
      }
      setStatusBar("Error al explorar: " + e.message);
    } finally {
      if (token === state.exploreToken) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.querySelector("span:last-child").textContent = "Cargar más títulos";
      }
    }
  }

  function renderExploreGrid() {
    let filtered = applyItemFilters(applyTypeFilter(state.exploreItems, state.exploreFilter), state.filters);
    if (state.exploreItems.length) {
      renderCombinedFilterBar({
        items: state.exploreItems,
        onChange: renderExploreGrid,
        typeOptions: [["all", "Todos"], ["movie", "Películas"], ["serie", "Series"]],
        typeValue: state.exploreFilter,
        onTypeChange: (f) => { state.exploreFilter = f; renderExploreGrid(); },
      });
    } else {
      filterBarEl.classList.add("hidden");
      filterBarEl.innerHTML = "";
    }
    contentRootEl.innerHTML = "";
    if (!filtered.length) contentRootEl.innerHTML = '<div class="empty-state">No hay títulos con este filtro.</div>';
    else contentRootEl.appendChild(renderGrid(filtered, getProgressMap()));
    setStatusBar(hasActiveFilters() ? `Mostrando ${filtered.length} de ${state.exploreItems.length} títulos` : "");
  }

  function applyTypeFilter(items, filter) {
    if (filter === "movie") return items.filter((x) => !isSeriesItem(x));
    if (filter === "serie") return items.filter((x) => isSeriesItem(x));
    return items;
  }

  async function runSearch(query, page = 1, reset = true, opts = {}) {
    const q = String(query || "").trim();
    if (!q) return;
    state.searchToken = (state.searchToken || 0) + 1;
    const token = state.searchToken;
    abortSearchRequest();
    const ctrl = new AbortController();
    state.searchAbort = ctrl;
    if (reset) {
      pushRecentSearch(q);
      if (searchPopover) searchPopover.classList.add("hidden");
      if (searchInput && searchInput.value.trim() !== q) searchInput.value = q;
      syncSearchClearBtn();
    }
    state.view = "search";
    setActiveNav("");
    resetSectionBars();
    heroEl.classList.add("hidden");
    state.searchQuery = q;
    state.searchPage = page;

    if (reset) {
      state.searchItems = [];
      contentRootEl.innerHTML = "";
      contentRootEl.appendChild(renderSkeletonGrid(10));
      setStatusBar(`Buscando "${q}"...`);
    } else {
      loadMoreBtn.disabled = true;
      loadMoreBtn.querySelector("span:last-child").textContent = "Cargando más...";
    }

    try {
      const data = await api("search", { value: q, pageNum: page }, { signal: ctrl.signal });
      if (token !== state.searchToken || state.view !== "search") return;
      const batch = cleanNativeItems(data && data.items);
      const seen = new Set(state.searchItems.map((x) => x.id));
      batch.forEach((it) => { if (!seen.has(it.id)) { seen.add(it.id); state.searchItems.push(it); } });
      state.searchTotal = Number(data && data.total) || state.searchItems.length;
      renderSearchGrid();
      const hasMore = batch.length >= 40 && state.searchItems.length < state.searchTotal;
      loadMoreWrapEl.classList.toggle("hidden", !hasMore);
    } catch (e) {
      if (e && e.name === "AbortError") return;
      if (token !== state.searchToken) return;
      if (reset || !state.searchItems.length) {
        contentRootEl.innerHTML = `<div class="empty-state">No se pudo completar la búsqueda: ${esc(e.message)}</div>`;
        filterBarEl.classList.add("hidden");
        filterBarEl.innerHTML = "";
        loadMoreWrapEl.classList.add("hidden");
      }
      setStatusBar("Error buscando: " + e.message);
    } finally {
      if (state.searchAbort === ctrl) state.searchAbort = null;
      if (token === state.searchToken) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.querySelector("span:last-child").textContent = "Cargar más resultados";
      }
    }
  }

  function renderSearchGrid() {
    const filtered = applyItemFilters(applyTypeFilter(state.searchItems, state.searchFilter), state.filters);
    if (state.searchItems.length) {
      renderCombinedFilterBar({
        items: state.searchItems,
        onChange: renderSearchGrid,
        typeOptions: [["all", "Todos"], ["movie", "Películas"], ["serie", "Series"]],
        typeValue: state.searchFilter,
        onTypeChange: (f) => {
          state.searchFilter = f;
          const params = { q: state.searchQuery };
          if (f && f !== "all") params.type = f;
          state.baseRoute = { view: "search", params };
          syncBaseRouteUrl(state.baseRoute);
          renderSearchGrid();
        },
      });
    } else {
      filterBarEl.classList.add("hidden");
      filterBarEl.innerHTML = "";
    }
    contentRootEl.innerHTML = "";
    if (!filtered.length) contentRootEl.innerHTML = `<div class="empty-state">No se encontraron resultados para "${esc(state.searchQuery)}".</div>`;
    else contentRootEl.appendChild(renderGrid(filtered, getProgressMap()));
    setStatusBar(`Resultados para "${state.searchQuery}" (${filtered.length})`);
  }

  function loadMyListView(opts = {}) {
    state.view = "mylist";
    setActiveNav("mylist");
    resetSectionBars();
    heroEl.classList.add("hidden");
    contentRootEl.innerHTML = "";

    const list = getMyList();
    const filtered = applyItemFilters(list, state.filters);
    if (list.length) {
      renderCombinedFilterBar({ items: list, onChange: () => loadMyListView(opts) });
    }
    setStatusBar("");
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "Todavía no agregaste títulos a Mi Lista. Abrí cualquier película o serie y tocá \"Mi Lista\".";
      contentRootEl.appendChild(empty);
    } else {
      const h = document.createElement("h2");
      h.className = "row-title";
      h.style.marginBottom = "14px";
      h.textContent = "Guardados en Mi Lista";
      contentRootEl.appendChild(h);
      if (!filtered.length) {
        const none = document.createElement("div");
        none.className = "empty-state";
        none.textContent = "Ningún título guardado coincide con estos filtros.";
        contentRootEl.appendChild(none);
      } else {
        contentRootEl.appendChild(renderGrid(filtered, getProgressMap()));
      }
    }
  }

  // ==================== TV EN VIVO (CANALES + STREAM WEB + CAST A TV) ====================
  const liveTvState = {
    categories: [],
    activeColumnId: "",
    channels: [],
    filterQuery: "",
  };

  function castLiveChannel(channel, channelList) {
    if (!channel || !channel.channelCode) return;
    const list = Array.isArray(channelList) && channelList.length ? channelList : (liveTvState.channels.length ? liveTvState.channels : [channel]);
    const idx = list.findIndex((c) => c && c.channelCode === channel.channelCode);
    const payload = {
      isLive: true,
      channelCode: channel.channelCode,
      title: channel.name || channel.channelCode,
      subtitle: "TV en Vivo",
      poster: channel.logo || "",
      channels: list.slice(0, 120).map((c) => ({
        channelCode: c.channelCode,
        name: c.name || c.channelCode,
        logo: c.logo || "",
      })),
      channelIndex: idx >= 0 ? idx : 0,
      maxHeight: (state.prefs && state.prefs.maxHeight) || 0,
    };
    requestCastPayload(payload, { direct: true });
  }

  async function openLivePlayer(channel, channelList, forceTranscode = false) {
    if (!channel || !channel.channelCode) return;
    const list = Array.isArray(channelList) && channelList.length
      ? channelList
      : (state.player.liveChannels && state.player.liveChannels.length ? state.player.liveChannels : (liveTvState.channels.length ? liveTvState.channels : [channel]));
    const chIdx = list.findIndex((c) => c && c.channelCode === channel.channelCode);

    const wasActive = state.player.active;
    if (!wasActive) {
      const hs = history.state || { base: state.baseRoute };
      const base = hs.base || state.baseRoute;
      const nextState = { base, overlay: { type: "player" }, overlayPushed: true };
      history.pushState(nextState, "", location.pathname + location.search);
    }
    playerOverlay.classList.remove("hidden");
    playerOverlay.classList.add("is-live");
    document.body.style.overflow = "hidden";
    state.player.active = true;
    state.player.isLive = true;
    state.player.item = null;
    state.player.liveChannel = channel;
    state.player.liveChannels = list;
    state.player.liveIndex = chIdx >= 0 ? chIdx : 0;
    state.player.contentId = "live:" + channel.channelCode;
    state.player.seriesId = "";
    state.player.duration = 0;
    state.player.seekOffset = 0;
    state.player.playNonce = (state.player.playNonce || 0) + 1;
    const nonce = state.player.playNonce;
    preparePrefsForPlayback();
    activateFocusTrap("player", playerOverlay, btnPlayPause || $("player-close"));

    playerTitleEl.textContent = channel.name || channel.channelCode;
    playerSubEl.textContent = "TV en Vivo" + (channel.index ? ` · Canal #${channel.index}` : "");
    playerCodecEl.textContent = forceTranscode ? "Modo compatibilidad VA-API..." : "Sintonizando canal...";
    timeCurrentEl.textContent = "EN VIVO";
    timeTotalEl.textContent = "LIVE";

    // Habilitar selector de resolución también en TV en Vivo
    if (resSelect && resWrap) {
      resSelect.innerHTML = [
        { label: "Auto / Original", value: 0 },
        { label: "1080p HD", value: 1080 },
        { label: "720p Fluido", value: 720 },
        { label: "480p Ahorro", value: 480 },
      ].map((p) => `<option value="${p.value}">${p.label}</option>`).join("");
      state.player.maxHeight = Number(state.prefs && state.prefs.maxHeight) || 0;
      resSelect.value = String(state.player.maxHeight);
      resWrap.classList.remove("hidden");
    }
    if (qualityWrap) qualityWrap.classList.add("hidden");
    if (audioWrap) audioWrap.classList.add("hidden");
    if (playerEpsToggle) playerEpsToggle.classList.add("hidden");
    if (btnNextEp) {
      const hasZap = list.length > 1;
      btnNextEp.classList.toggle("hidden", !hasZap);
      btnNextEp.title = "Siguiente canal";
      const lbl = btnNextEp.querySelector("span:last-child");
      if (lbl) lbl.textContent = "Sig. canal";
    }

    destroyMediaSource();
    showPlayerLoading(forceTranscode ? "Activando modo compatible VA-API..." : `Conectando con ${channel.name || "canal en vivo"}...`);

    try {
      const maxH = state.player.maxHeight || 0;
      const ft = forceTranscode ? "&forceTranscode=1" : "";
      const r = await fetch(`/api/live/resolve?channelCode=${encodeURIComponent(channel.channelCode)}&maxHeight=${maxH}${ft}&sid=${encodeURIComponent(CLIENT_SID)}`).then((x) => x.json());
      if (nonce !== state.player.playNonce || !state.player.active) return;
      if (!r || !r.ok || !r.hlsUrl) {
        return showPlayerError((r && r.error) || "No se pudo sintonizar el canal en vivo.");
      }
      state.player.usingHls = true;
      playerCodecEl.textContent = `${r.modeLabel || "LIVE"} · EN VIVO`;
      if (window.Hls && Hls.isSupported()) {
        let mediaErrCount = 0;
        state.hls = new Hls({
          enableWorker: true,
          liveSyncDurationCount: 2,
          liveMaxLatencyDurationCount: 6,
          manifestLoadingMaxRetry: 8,
          manifestLoadingRetryDelay: 350,
          fragLoadingMaxRetry: 8,
          fragLoadingRetryDelay: 350,
        });
        state.hls.loadSource(r.hlsUrl);
        state.hls.attachMedia(videoEl);
        state.hls.on(Hls.Events.MANIFEST_PARSED, () => {
          videoEl.play().catch(() => {});
        });
        state.hls.on(Hls.Events.ERROR, (_, data) => {
          if (!data || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            state.hls.startLoad();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            mediaErrCount++;
            if (mediaErrCount <= 1) {
              state.hls.recoverMediaError();
              return;
            }
            if (!forceTranscode) {
              return openLivePlayer(channel, list, true);
            }
          }
          showPlayerError("Se perdió la señal del canal en vivo.");
        });
      } else {
        videoEl.src = r.hlsUrl;
        videoEl.load();
        videoEl.play().catch(() => {});
      }
    } catch (e) {
      if (nonce !== state.player.playNonce || !state.player.active) return;
      showPlayerError("Error conectando al canal: " + e.message);
    }
  }

  function renderLiveChannelCards(gridWrap, countBadge) {
    const q = (liveTvState.filterQuery || "").trim().toLowerCase();
    const visible = q
      ? liveTvState.channels.filter((c) => String(c.name || "").toLowerCase().includes(q) || String(c.index || "").includes(q))
      : liveTvState.channels;

    if (countBadge) countBadge.textContent = `${visible.length} ${visible.length === 1 ? "canal" : "canales"}`;
    gridWrap.innerHTML = "";

    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `
        <span class="ms" style="font-size:40px;opacity:0.55;display:block;margin-bottom:8px;">live_tv</span>
        <div>${q ? "No hay canales que coincidan con tu búsqueda." : "No se encontraron canales disponibles en esta categoría."}</div>
      `;
      gridWrap.appendChild(empty);
      return;
    }

    const grid = document.createElement("div");
    grid.className = "live-grid";
    visible.forEach((ch) => {
      const card = document.createElement("article");
      card.className = "live-card";
      const chNumHtml = ch.index ? `<span class="live-ch-num">#${esc(ch.index)}</span>` : "";
      const uhdHtml = ch.uhd ? '<span class="live-uhd-badge">FHD</span>' : "";
      card.innerHTML = `
        <div class="live-card-top" role="button" tabindex="0" title="Reproducir ${esc(ch.name)}">
          <div class="live-logo-box">
            <div class="live-logo-fallback"><span class="ms">live_tv</span></div>
            ${ch.logo ? `<img class="live-logo" loading="lazy" referrerpolicy="no-referrer" src="${esc(ch.logo)}" alt="${esc(ch.name)}">` : ""}
          </div>
          <div class="live-card-info">
            <div class="live-card-name" title="${esc(ch.name)}">${esc(ch.name)}</div>
            <div class="live-card-meta">
              <span class="live-badge"><span class="live-badge-dot"></span>EN VIVO</span>
              ${uhdHtml}
              ${chNumHtml}
            </div>
          </div>
        </div>
        <div class="live-card-actions">
          <button type="button" class="md-filled-btn md-btn-sm live-watch-btn"><span class="ms">play_arrow</span><span>Ver</span></button>
          <button type="button" class="md-tonal-btn md-btn-sm live-cast-btn" title="Enviar canal a Google TV, Samsung o Roku"><span class="ms">cast</span><span>Enviar a TV</span></button>
        </div>
      `;

      const img = card.querySelector(".live-logo");
      if (img) {
        img.addEventListener("load", () => {
          img.classList.add("loaded");
        });
        img.addEventListener("error", () => {
          if (!img.dataset.retried && ch.logo && /^https?:\/\//i.test(ch.logo)) {
            img.dataset.retried = "1";
            img.src = `/api/img?u=${encodeURIComponent(ch.logo)}`;
          } else {
            img.remove();
          }
        });
      }

      const openCh = () => openLivePlayer(ch, visible);
      const topEl = card.querySelector(".live-card-top");
      topEl.onclick = openCh;
      topEl.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openCh(); }
      };
      card.querySelector(".live-watch-btn").onclick = openCh;
      card.querySelector(".live-cast-btn").onclick = () => castLiveChannel(ch, visible);
      grid.appendChild(card);
    });
    gridWrap.appendChild(grid);
  }

  function renderLiveChannelsGrid() {
    contentRootEl.innerHTML = "";
    const toolbar = document.createElement("div");
    toolbar.className = "live-toolbar";
    const catSelectHtml = liveTvState.categories.length
      ? `<label class="filter-select-field live-cat-select-wrap" title="Elegir categoría de canales">
           <span class="ms" aria-hidden="true">category</span>
           <select id="live-cat-select" aria-label="Categoría de TV en Vivo">
             ${liveTvState.categories.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === String(liveTvState.activeColumnId) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
           </select>
         </label>`
      : "";
    toolbar.innerHTML = `
      <div class="live-toolbar-title">
        <span class="live-title-dot"></span>
        <h2 class="row-title" style="margin:0;">TV en Vivo</h2>
        <span class="live-count-pill" id="live-count-pill">${liveTvState.channels.length} canales</span>
      </div>
      <div class="live-toolbar-controls">
        ${catSelectHtml}
        <div class="live-search-wrap">
          <span class="ms live-search-icon" aria-hidden="true">search</span>
          <input type="search" class="live-search-input" id="live-filter-input" placeholder="Buscar canal..." value="${esc(liveTvState.filterQuery)}" autocomplete="off">
          <button type="button" class="live-search-clear ${liveTvState.filterQuery ? "" : "hidden"}" id="live-filter-clear" aria-label="Limpiar filtro">
            <span class="ms">close</span>
          </button>
        </div>
      </div>
    `;
    const gridWrap = document.createElement("div");
    gridWrap.id = "live-grid-wrap";
    contentRootEl.appendChild(toolbar);
    contentRootEl.appendChild(gridWrap);

    const catSel = toolbar.querySelector("#live-cat-select");
    if (catSel) {
      catSel.onchange = () => loadLiveCategoryChannels(catSel.value);
    }
    const inp = toolbar.querySelector("#live-filter-input");
    const clr = toolbar.querySelector("#live-filter-clear");
    const countPill = toolbar.querySelector("#live-count-pill");

    const applyFilter = () => {
      liveTvState.filterQuery = inp.value;
      if (clr) clr.classList.toggle("hidden", !inp.value);
      renderLiveChannelCards(gridWrap, countPill);
    };
    inp.addEventListener("input", applyFilter);
    if (clr) {
      clr.onclick = () => {
        inp.value = "";
        applyFilter();
        inp.focus();
      };
    }

    renderLiveChannelCards(gridWrap, countPill);
  }

  async function loadLiveCategoryChannels(columnId) {
    liveTvState.activeColumnId = String(columnId || "");
    setStatusBar("Cargando canales en vivo...");
    contentRootEl.innerHTML = '<div class="md-inline-loading"><div class="md-spinner"></div>Cargando canales en vivo...</div>';
    try {
      const url = `/api/live/channels?columnId=${encodeURIComponent(liveTvState.activeColumnId || "76182")}&all=1`;
      const data = await fetch(url).then((r) => r.json());
      if (state.view !== "livetv") return;
      if (!data || !data.ok) {
        setStatusBar("");
        contentRootEl.innerHTML = `<div class="empty-state">No se pudieron cargar los canales: ${esc((data && data.error) || "error de conexión")}</div>`;
        return;
      }
      liveTvState.channels = Array.isArray(data.channels) ? data.channels : [];
      setStatusBar("");
      renderLiveChannelsGrid();
    } catch (e) {
      if (state.view !== "livetv") return;
      setStatusBar("");
      contentRootEl.innerHTML = `<div class="empty-state">Error cargando canales en vivo: ${esc(e.message)}</div>`;
    }
  }

  async function loadLiveTvView() {
    state.view = "livetv";
    setActiveNav("livetv");
    resetSectionBars();
    heroEl.classList.add("hidden");
    updateResumeStripForView("livetv");
    contentRootEl.innerHTML = '<div class="md-inline-loading"><div class="md-spinner"></div>Cargando categorías de TV en Vivo...</div>';

    try {
      if (!liveTvState.categories.length) {
        const cData = await fetch("/api/live/categories").then((r) => r.json());
        if (state.view !== "livetv") return;
        if (cData && cData.ok && Array.isArray(cData.categories)) {
          liveTvState.categories = cData.categories;
        }
      }
      if (liveTvState.categories.length) {
        const initialId = liveTvState.activeColumnId || liveTvState.categories[0].id;
        await loadLiveCategoryChannels(initialId);
      } else {
        await loadLiveCategoryChannels(76182);
      }
    } catch (e) {
      if (state.view !== "livetv") return;
      await loadLiveCategoryChannels(76182);
    }
  }

  // ==================== MODAL DE DETALLES (CON CACHÉ) ====================
  function mergeDefinedDetail(base, patch) {
    const out = Object.assign({}, base || {});
    if (!patch || typeof patch !== "object") return out;
    Object.keys(patch).forEach((key) => {
      const val = patch[key];
      if (val === undefined || val === null || val === "") return;
      if (Array.isArray(val) && val.length === 0) return;
      out[key] = val;
    });
    return out;
  }

  async function fetchDetailCached(contentId) {
    if (state.detailCache[contentId]) return state.detailCache[contentId];
    const det = await api("detail", { contentId });
    if (det && det.returnValue !== false) state.detailCache[contentId] = det;
    return det;
  }

  async function openDetail(baseItem, opts = {}) {
    if (!baseItem || !baseItem.id) return;
    let item = Object.assign({}, baseItem);
    if (state.detailCache[item.id] && state.detailCache[item.id].item) {
      item = mergeDefinedDetail(item, state.detailCache[item.id].item);
    }
    state.openDetailId = item.id;
    saveCurrentScroll();
    if (opts.history !== false) {
      const hs = history.state || { base: state.baseRoute };
      const nextState = { base: hs.base || state.baseRoute, detailId: item.id };
      const url = "/title/" + encodeURIComponent(item.id);
      if (opts.replaceHistory || hs.detailId) {
        if (hs.detailPushed) nextState.detailPushed = true;
        history.replaceState(nextState, "", url);
      } else {
        nextState.detailPushed = true;
        history.pushState(nextState, "", url);
      }
    }
    detailModal.classList.remove("hidden");
    activateFocusTrap("detail", detailModal, $("detail-close"));
    if (state.detailCache[item.id]) {
      return renderDetailModal(item, state.detailCache[item.id]);
    }
    detailBody.innerHTML = `<div class="md-inline-loading"><div class="md-spinner"></div>Cargando ficha de ${esc(item.title || "título")}...</div>`;
    try {
      const det = await fetchDetailCached(item.id);
      if (state.openDetailId !== item.id || detailModal.classList.contains("hidden")) return;
      renderDetailModal(item, det);
      const cacheItem = (det && det.item) || {};
      if (!opts.history && false) {}
    } catch (e) {
      if (state.openDetailId === item.id) renderDetailModal(item, { item, episodes: [], seasons: [] });
    }
  }

  async function openDetailById(id, opts = {}) {
    const cleanId = String(id || "").trim();
    if (!cleanId) return;
    const cached = state.detailCache[cleanId];
    if (cached && cached.item) {
      return openDetail(cached.item, opts);
    }
    if (detailModal.classList.contains("hidden")) {
      detailModal.classList.remove("hidden");
      activateFocusTrap("detail", detailModal, $("detail-close"));
      detailBody.innerHTML = '<div class="md-inline-loading"><div class="md-spinner"></div>Cargando ficha...</div>';
    }
    state.openDetailId = cleanId;
    if (opts.history !== false && !(history.state && history.state.detailId === cleanId)) {
      const hs = history.state || { base: state.baseRoute };
      history.replaceState({ base: hs.base || state.baseRoute, detailId: cleanId }, "", "/title/" + encodeURIComponent(cleanId));
    }
    try {
      const det = await fetchDetailCached(cleanId);
      if (state.openDetailId !== cleanId) return;
      const baseItem = mergeDefinedDetail({ id: cleanId, title: "Detalles" }, (det && det.item) || {});
      await openDetail(baseItem, Object.assign({}, opts, { history: false }));
    } catch (e) {
      if (state.openDetailId === cleanId) {
        renderDetailModal({ id: cleanId, title: "No se pudo cargar la ficha" }, { item: { id: cleanId, title: "No se pudo cargar la ficha" }, episodes: [], seasons: [] });
      }
    }
  }

  function cleanSeasonsList(rawSeasons) {
    const seen = new Set();
    return (rawSeasons || []).filter((s) => {
      if (!s || !s.id || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }

  function renderDetailModal(baseItem, det) {
    const rich = mergeDefinedDetail(baseItem, (det && det.item) || {});
    const episodes = (det && det.episodes) || [];
    const seasons = cleanSeasonsList(det && det.seasons);

    const serie = isSeriesItem(rich) || episodes.length > 0;
    const bg = healClientImageUrl(rich.backdrop) || healClientImageUrl(rich.landscape) || healClientImageUrl(rich.poster) || "";
    const detailPoster = buildImageCandidates([rich.poster, rich.backdrop, rich.landscape])[0] || "";
    const inList = isInMyList(rich.id);
    const prog = getItemProgress(rich.id);
    const genres = Array.isArray(rich.genres) ? rich.genres.join(" · ") : (rich.genres || "");

    const playBtnText = serie
      ? (prog && prog.epId ? `Continuar ${prog.epLabel || "Episodio"}` : "Ver Episodio 1")
      : (prog && prog.position > 30 ? `Continuar (${formatTime(prog.position)})` : "Reproducir");

    detailBody.innerHTML = `
      <div class="detail-banner" style="background-image:url('${esc(bg)}')">
        ${detailPoster ? `<img class="detail-poster" referrerpolicy="no-referrer" src="${esc(detailPoster)}" alt="${esc(rich.title)}" onerror="this.style.display='none'">` : ""}
        <div class="detail-head">
          <h2 class="detail-title">${esc(rich.title)}</h2>
          ${rich.alias && rich.alias !== rich.title ? `<div class="detail-alias">${esc(rich.alias)}</div>` : ""}
          <div class="detail-meta">
            ${rich.score && rich.score !== "—" ? `<span class="score">★ ${esc(rich.score)}</span>` : ""}
            ${rich.year && rich.year !== "—" ? `<span>${esc(rich.year)}</span>` : ""}
            ${rich.duration ? `<span>${esc(rich.duration)}</span>` : ""}
            ${rich.country ? `<span>${esc(rich.country)}</span>` : ""}
            ${genres ? `<span>${esc(genres)}</span>` : ""}
          </div>
          <div class="hero-actions">
            <button class="md-filled-btn" id="det-play"><span class="ms filled">play_arrow</span><span>${playBtnText}</span></button>
            <button class="md-tonal-btn" id="det-cast"><span class="ms">cast</span><span>Enviar a TV</span></button>
            <button class="md-outlined-btn" id="det-list"><span class="ms">${inList ? "bookmark" : "bookmark_border"}</span><span>${inList ? "Guardado" : "Mi Lista"}</span></button>
          </div>
        </div>
      </div>
      <div class="detail-body">
        ${rich.synopsis ? `<p class="detail-plot">${esc(rich.synopsis)}</p>` : ""}
        <div class="detail-credits">
          ${rich.director ? `<div><strong>Dirección:</strong> ${esc(String(rich.director).replace(/,(?=\S)/g, ", "))}</div>` : ""}
          ${rich.actors ? `<div><strong>Reparto:</strong> ${esc(String(rich.actors).replace(/,(?=\S)/g, ", "))}</div>` : ""}
        </div>
        ${serie ? `<div class="seasons-bar" id="det-seasons"></div><div class="episodes-grid" id="det-episodes"></div>` : ""}
      </div>
    `;

    $("det-list").onclick = () => {
      const added = toggleMyList(rich);
      $("det-list").innerHTML = `<span class="ms">${added ? "bookmark" : "bookmark_border"}</span><span>${added ? "Guardado" : "Mi Lista"}</span>`;
      if (state.view === "mylist") loadMyListView();
    };

    $("det-play").onclick = () => {
      closeDetail({ history: false, restoreFocus: false });
      if (serie && episodes.length) {
        let epIdx = 0;
        let startSec = 0;
        if (prog && prog.epId) {
          const found = episodes.findIndex((e) => e.id === prog.epId);
          if (found >= 0) { epIdx = found; startSec = prog.position || 0; }
        }
        startEpisodePlayback(rich, episodes, epIdx, startSec, seasons);
      } else {
        startMoviePlayback(rich, prog && prog.position > 20 ? prog.position : 0);
      }
    };

    $("det-cast").onclick = () => {
      closeDetail({ history: "replace", restoreFocus: false });
      if (serie && episodes.length) {
        let epIdx = 0;
        let startSec = 0;
        if (prog && prog.epId) {
          const found = episodes.findIndex((e) => e.id === prog.epId);
          if (found >= 0) { epIdx = found; startSec = prog.position || 0; }
        }
        const ep = episodes[epIdx];
        const num = ep.number || (epIdx + 1);
        const cleanName = String(ep.title || `Episodio ${num}`).replace(/^.*_[0-9]+$/, `Episodio ${num}`);
        requestCastPayload({
          contentId: ep.id,
          seriesId: rich.id,
          episodes,
          seasons,
          epIndex: epIdx,
          autoNext: true,
          title: rich.title,
          subtitle: `Episodio ${num}${cleanName !== "Episodio " + num ? " · " + cleanName : ""}`,
          poster: rich.poster || "",
          duration: parseDurationSec(ep.duration || rich.duration),
          start: startSec,
        });
      } else {
        requestCastPayload({
          contentId: rich.id,
          seriesId: "",
          title: rich.title,
          subtitle: rich.year && rich.year !== "—" ? rich.year : "",
          poster: rich.poster || "",
          duration: parseDurationSec(rich.duration),
          start: prog && prog.position > 20 ? prog.position : 0,
        });
      }
    };

    if (serie) {
      const seasonsEl = $("det-seasons");
      const epsEl = $("det-episodes");

      if (seasons.length > 1) {
        seasons.forEach((s, idx) => {
          const b = document.createElement("button");
          b.className = "md-filter-chip" + (s.id === rich.id ? " active" : "");
          b.textContent = `Temporada ${s.number || (idx + 1)}`;
          b.onclick = async () => {
            seasonsEl.querySelectorAll(".md-filter-chip").forEach((c) => c.classList.remove("active"));
            b.classList.add("active");
            epsEl.innerHTML = '<div class="md-inline-state">Cargando temporada...</div>';
            try {
              const sDet = await fetchDetailCached(s.id);
              renderEpisodesList(epsEl, Object.assign({}, rich, (sDet && sDet.item) || { id: s.id }), (sDet && sDet.episodes) || [], seasons);
            } catch (e) {
              epsEl.innerHTML = `<div class="md-inline-state md-inline-state--error">No se pudo cargar la temporada: ${esc(e.message)}</div>`;
            }
          };
          seasonsEl.appendChild(b);
        });
      }
      renderEpisodesList(epsEl, rich, episodes, seasons);
    }
  }

  function renderEpisodesList(container, showItem, episodes, seasons) {
    container.innerHTML = "";
    if (!episodes.length) {
      container.innerHTML = '<div class="md-inline-state">No se encontraron episodios para esta temporada.</div>';
      return;
    }
    const prog = getItemProgress(showItem.id);
    episodes.forEach((ep, idx) => {
      const isCurrentEp = !!(prog && prog.epId && prog.epId === ep.id);
      const wrap = document.createElement("div");
      wrap.className = "ep-card-wrap" + (isCurrentEp ? " ep-current" : "");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ep-card";
      const num = ep.number || (idx + 1);
      const cleanName = String(ep.title || `Episodio ${num}`).replace(/^.*_[0-9]+$/, `Episodio ${num}`);
      btn.innerHTML = `
        <span class="ep-num"><span>Episodio ${num}${ep.duration ? " · " + esc(ep.duration) : ""}</span>${isCurrentEp ? '<span class="ep-progress-pill">En progreso</span>' : ""}</span>
        <span class="ep-name">${esc(cleanName)}</span>
        ${ep.description ? `<span class="ep-desc">${esc(ep.description)}</span>` : ""}
      `;
      btn.onclick = () => {
        closeDetail({ history: false, restoreFocus: false });
        startEpisodePlayback(showItem, episodes, idx, isCurrentEp ? (prog.position || 0) : 0, seasons);
      };
      const castBtn = document.createElement("button");
      castBtn.type = "button";
      castBtn.className = "ep-cast-btn";
      castBtn.title = "Enviar este episodio a la TV (con auto-siguiente)";
      castBtn.innerHTML = '<span class="ms">cast</span><span>TV</span>';
      castBtn.onclick = (e) => {
        e.stopPropagation();
        closeDetail({ history: "replace", restoreFocus: false });
        requestCastPayload({
          contentId: ep.id,
          seriesId: showItem.id,
          episodes,
          seasons: seasons || [],
          epIndex: idx,
          autoNext: true,
          title: showItem.title,
          subtitle: `Episodio ${num}${cleanName !== "Episodio " + num ? " · " + cleanName : ""}`,
          poster: showItem.poster || "",
          duration: parseDurationSec(ep.duration || showItem.duration),
          start: 0,
        });
      };
      wrap.appendChild(btn);
      wrap.appendChild(castBtn);
      container.appendChild(wrap);
    });
  }

  function closeDetail(opts = {}) {
    const wasOpen = !detailModal.classList.contains("hidden");
    const historyMode = opts.history === undefined ? true : opts.history;
    detailModal.classList.add("hidden");
    deactivateFocusTrap("detail", opts.restoreFocus !== false);
    state.openDetailId = "";
    const hs = history.state || {};
    if (historyMode === true && hs.detailId) {
      if (hs.detailPushed) history.back();
      else {
        const base = hs.base || state.baseRoute;
        history.replaceState({ base }, "", buildRouteUrl(base));
      }
    } else if (historyMode === "replace" && hs.detailId) {
      const base = hs.base || state.baseRoute;
      history.replaceState({ base }, "", buildRouteUrl(base));
    }
    if (wasOpen) scheduleResumeStripRefresh();
  }

  async function quickPlayItem(item) {
    const prog = getItemProgress(item.id);
    if (isSeriesItem(item)) {
      let det;
      try {
        det = await fetchDetailCached(item.id);
      } catch (e) {
        showToast("No se pudo iniciar la serie: " + (e.message || "error de red"));
        return;
      }
      const eps = (det && det.episodes) || [];
      const seasons = cleanSeasonsList(det && det.seasons);
      if (eps.length) {
        let epIdx = 0;
        let startSec = 0;
        if (prog && prog.epId) {
          const found = eps.findIndex((e) => e.id === prog.epId);
          if (found >= 0) { epIdx = found; startSec = prog.position || 0; }
        } else if (prog && prog.position > 20) {
          startSec = prog.position;
        }
        return startEpisodePlayback(mergeDefinedDetail(item, det.item || {}), eps, epIdx, startSec, seasons);
      }
    }
    startMoviePlayback(item, prog && prog.position > 20 ? prog.position : 0);
  }

  // ==================== REPRODUCTOR WEB PRO (HLS + VA-API + SEEK INSTANTÁNEO) ====================
  function destroyMediaSource() {
    if (state.hls) {
      try { state.hls.destroy(); } catch {}
      state.hls = null;
    }
    state.player.usingHls = false;
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.querySelectorAll("track").forEach((t) => t.remove());
    videoEl.load();
  }

  function showPlayerLoading(text) {
    playerErrorEl.classList.add("hidden");
    playerLoadingTextEl.textContent = text || "Preparando transmisión...";
    playerLoadingEl.classList.remove("hidden");
  }
  function hidePlayerLoading() { playerLoadingEl.classList.add("hidden"); }
  function showPlayerError(msg) {
    hidePlayerLoading();
    playerErrorEl.textContent = msg;
    playerErrorEl.classList.remove("hidden");
  }

  // ==================== WAKE LOCK, AUTONEXT, GESTOS Y PIP ====================
  function clampVolume(v) {
    const n = Number(v);
    return isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
  }
  function applyStoredVolume() {
    const prefs = state.prefs || {};
    videoEl.volume = clampVolume(prefs.volume !== undefined ? prefs.volume : 1);
    videoEl.muted = !!prefs.muted || videoEl.volume === 0;
    if (volSlider) volSlider.value = String(videoEl.volume);
    if (btnMuteIcon) btnMuteIcon.textContent = videoEl.muted ? "volume_off" : "volume_up";
    if (volSlider) syncSliderFill(volSlider);
    if (btnMute) btnMute.title = videoEl.muted ? "Activar sonido (M)" : "Silenciar (M)";
  }

  async function requestWakeLock() {
    if (!("wakeLock" in navigator) || state.wakeLock || document.visibilityState !== "visible") return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      state.wakeLock = lock;
      if (lock && typeof lock.addEventListener === "function") {
        lock.addEventListener("release", () => {
          if (state.wakeLock === lock) state.wakeLock = null;
        });
      }
    } catch {}
  }
  function releaseWakeLock() {
    if (state.wakeLock) {
      try { state.wakeLock.release(); } catch {}
      state.wakeLock = null;
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (state.player.active && state.player.playing) requestWakeLock();
    } else {
      releaseWakeLock();
    }
  });

  let gestureToastTimer = null;
  function showGestureToast(text) {
    if (!playerGestureToast) return;
    playerGestureToast.textContent = text;
    playerGestureToast.classList.remove("hidden");
    if (gestureToastTimer) clearTimeout(gestureToastTimer);
    gestureToastTimer = setTimeout(() => playerGestureToast.classList.add("hidden"), 900);
  }

  function clearAutoNext() {
    if (state.player.autoNextTimer) {
      clearTimeout(state.player.autoNextTimer);
      state.player.autoNextTimer = null;
    }
    state.player.autoNextPending = null;
    if (playerAutoNextEl) playerAutoNextEl.classList.add("hidden");
  }
  function nextEpisodeIndex() {
    const p = state.player;
    if (p.epIndex >= 0 && p.episodes && p.epIndex < p.episodes.length - 1) return p.epIndex + 1;
    return -1;
  }
  function goToNextEpisode() {
    const idx = nextEpisodeIndex();
    if (idx < 0) return false;
    clearAutoNext();
    startEpisodePlayback(state.player.item, state.player.episodes, idx, 0, state.player.seasons);
    return true;
  }
  function scheduleAutoNext() {
    const idx = nextEpisodeIndex();
    if (idx < 0) return;
    const nextEp = state.player.episodes[idx];
    const num = nextEp.number || (idx + 1);
    const cleanName = String(nextEp.title || `Episodio ${num}`).replace(/^.*_[0-9]+$/, `Episodio ${num}`);
    clearAutoNext();
    state.player.autoNextPending = idx;
    if (playerAutoNextTitle) playerAutoNextTitle.textContent = "Siguiente episodio en 5s";
    if (playerAutoNextSub) playerAutoNextSub.textContent = `Ep ${num}${cleanName !== "Episodio " + num ? " · " + cleanName : ""}`;
    if (playerAutoNextEl) playerAutoNextEl.classList.remove("hidden");
    if (typeof playerAutoNextEl.focus === "function") {
      try { playerAutoNextEl.focus({ preventScroll: true }); } catch {}
    }
    state.player.autoNextTimer = setTimeout(() => {
      state.player.autoNextTimer = null;
      if (!state.player.active) return;
      if (nextEpisodeIndex() >= 0) goToNextEpisode();
    }, 5000);
  }

  async function togglePip() {
    if (!document.pictureInPictureEnabled || typeof videoEl.requestPictureInPicture !== "function") {
      showToast("Picture-in-Picture no está disponible en este navegador");
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await videoEl.requestPictureInPicture();
      }
    } catch (e) {
      showToast("No se pudo activar Picture-in-Picture");
    }
  }
  if (btnPip) {
    if (!document.pictureInPictureEnabled || typeof videoEl.requestPictureInPicture !== "function") {
      btnPip.style.display = "none";
    }
    btnPip.onclick = togglePip;
  }
  videoEl.addEventListener("enterpictureinpicture", () => {
    if (btnPip) {
      const icon = btnPip.querySelector(".ms");
      if (icon) icon.textContent = "picture_in_picture";
    }
  });
  videoEl.addEventListener("leavepictureinpicture", () => {
    if (btnPip) {
      const icon = btnPip.querySelector(".ms");
      if (icon) icon.textContent = "picture_in_picture_alt";
    }
  });

  function preparePrefsForPlayback() {
    state.player.maxHeight = Number(state.prefs && state.prefs.maxHeight) || 0;
    state.player.lastSubIndex = -1;
    applyStoredVolume();
  }

  function startMoviePlayback(item, startSec) {
    clearAutoNext();
    state.player.item = item;
    state.player.episodes = [];
    state.player.seasons = [];
    state.player.epIndex = -1;
    playerEpsToggle.classList.add("hidden");
    btnNextEp.classList.add("hidden");
    playerEpsDrawer.classList.add("hidden");
    openAndResolve(item.id, "", item.title, item.year && item.year !== "—" ? item.year : "", parseDurationSec(item.duration), startSec || 0);
  }

  function startEpisodePlayback(showItem, episodes, epIndex, startSec, seasons) {
    clearAutoNext();
    const ep = episodes[epIndex];
    if (!ep) return;
    state.player.item = showItem;
    state.player.episodes = episodes;
    state.player.seasons = seasons || state.player.seasons || [];
    state.player.epIndex = epIndex;
    const epNum = ep.number || (epIndex + 1);
    const epClean = String(ep.title || `Episodio ${epNum}`).replace(/^.*_[0-9]+$/, `Episodio ${epNum}`);
    playerEpsToggle.classList.remove("hidden");
    btnNextEp.classList.toggle("hidden", epIndex >= episodes.length - 1);
    renderPlayerEpisodesDrawer();
    openAndResolve(ep.id, showItem.id, showItem.title, `Episodio ${epNum} · ${epClean}`, parseDurationSec(ep.duration || showItem.duration), startSec || 0);
  }

  function renderPlayerEpisodesDrawer() {
    playerEpsList.innerHTML = "";
    state.player.episodes.forEach((ep, idx) => {
      const b = document.createElement("button");
      b.className = "eps-drawer-item" + (idx === state.player.epIndex ? " active" : "");
      const num = ep.number || (idx + 1);
      const name = String(ep.title || `Episodio ${num}`).replace(/^.*_[0-9]+$/, `Episodio ${num}`);
      b.textContent = `Ep ${num}: ${name}`;
      b.onclick = () => {
        playerEpsDrawer.classList.add("hidden");
        startEpisodePlayback(state.player.item, state.player.episodes, idx, 0, state.player.seasons);
      };
      playerEpsList.appendChild(b);
    });
  }

  async function openAndResolve(contentId, seriesId, title, subtitle, hintDuration, startSec, trackIndex) {
    const wasActive = state.player.active;
    if (!wasActive) {
      const hs = history.state || { base: state.baseRoute };
      const base = hs.base || state.baseRoute;
      const nextState = { base, overlay: { type: "player" } };
      const url = buildRouteUrl(base);
      if (hs.detailId) {
        history.replaceState(nextState, "", url);
      } else if (!hs.overlay || hs.overlay.type !== "player") {
        nextState.overlayPushed = true;
        history.pushState(nextState, "", url);
      }
    }
    playerOverlay.classList.remove("hidden");
    playerOverlay.classList.remove("is-live");
    document.body.style.overflow = "hidden";
    state.player.active = true;
    state.player.isLive = false;
    state.player.liveChannel = null;
    if (btnNextEp) {
      btnNextEp.title = "Siguiente episodio";
      const lbl = btnNextEp.querySelector("span:last-child");
      if (lbl) lbl.textContent = "Siguiente";
    }
    state.player.contentId = contentId;
    state.player.seriesId = seriesId || "";
    state.player.duration = hintDuration || 0;
    state.player.seekOffset = Math.max(0, Math.floor(startSec || 0));
    preparePrefsForPlayback();
    activateFocusTrap("player", playerOverlay, btnPlayPause || $("player-close"));

    playerTitleEl.textContent = title || "Reproduciendo";
    playerSubEl.textContent = subtitle || "";
    playerCodecEl.textContent = "Analizando stream...";
    destroyMediaSource();
    showPlayerLoading("Resolviendo stream y pistas de audio...");

    try {
      let url = `/api/web-resolve?contentId=${encodeURIComponent(contentId)}`;
      if (seriesId) url += `&seriesId=${encodeURIComponent(seriesId)}`;
      if (trackIndex !== undefined) url += `&track=${encodeURIComponent(trackIndex)}`;
      const res = await fetch(url).then((r) => r.json());
      if (!state.player.active) return;
      if (!res || !res.returnValue) {
        return showPlayerError((res && res.errorText) || "No se pudo resolver el video.");
      }
      state.player.resolved = res;
      state.player.audioTracks = res.audioTracks || [];
      state.player.subtitles = res.subtitles || [];
      state.player.audioIndex = res.defaultAudio || 0;
      state.player.trackIndex = res.selectedTrackIndex || 0;
      if (res.duration > 0) state.player.duration = res.duration;

      populatePlayerSelectors(res);
      startStreamPlayback(state.player.seekOffset);
    } catch (e) {
      showPlayerError("Error de conexión: " + e.message);
    }
  }

  function populatePlayerSelectors(res) {
    // Resolución de salida (VA-API scaling)
    const presets = res.resolutionPresets || [];
    if (presets.length > 1) {
      resSelect.innerHTML = "";
      presets.forEach((p) => {
        const opt = document.createElement("option");
        opt.value = String(p.value);
        opt.textContent = p.label;
        resSelect.appendChild(opt);
      });
      const prefH = Number(state.prefs && state.prefs.maxHeight) || 0;
      const hasPref = presets.some((p) => Number(p.value) === prefH);
      state.player.maxHeight = hasPref ? prefH : 0;
      resSelect.value = String(state.player.maxHeight);
      resWrap.classList.remove("hidden");
    } else {
      state.player.maxHeight = 0;
      resWrap.classList.add("hidden");
    }

    // Fuente / Calidad upstream
    const tracks = res.availableTracks || [];
    if (tracks.length > 1) {
      qualitySelect.innerHTML = "";
      tracks.forEach((t, idx) => {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = `${t.quality || ("Pista " + (idx + 1))} (${t.codec || ""})`;
        if (idx === (res.selectedTrackIndex || 0)) opt.selected = true;
        qualitySelect.appendChild(opt);
      });
      qualityWrap.classList.remove("hidden");
    } else {
      qualityWrap.classList.add("hidden");
    }

    // Audio (con preferencia persistente)
    const audios = res.audioTracks || [];
    state.player.audioTracks = audios;
    if (audios.length > 1) {
      audioSelect.innerHTML = "";
      audios.forEach((a) => {
        const opt = document.createElement("option");
        opt.value = String(a.index);
        opt.dataset.lang = a.code || a.label || "";
        opt.textContent = a.label || a.code || `Audio ${a.index + 1}`;
        audioSelect.appendChild(opt);
      });
      const preferredAudio = pickPreferredAudioIndex(audios, res.defaultAudio || 0, state.prefs && state.prefs.audioLang);
      state.player.audioIndex = preferredAudio;
      audioSelect.value = String(preferredAudio);
      audioWrap.classList.remove("hidden");
    } else {
      state.player.audioIndex = res.defaultAudio || 0;
      audioWrap.classList.add("hidden");
    }

    // Subtítulos (con preferencia persistente)
    const subs = res.subtitles || [];
    state.player.subtitles = subs;
    subSelect.innerHTML = '<option value="-1">Sin subtítulos</option>';
    subs.forEach((s, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.dataset.lang = s.lang || s.label || "";
      opt.textContent = s.label || s.lang;
      subSelect.appendChild(opt);
    });
    let preferredSub = -1;
    if (state.prefs && state.prefs.subLang === "off") {
      preferredSub = -1;
    } else if (state.prefs && state.prefs.subLang) {
      preferredSub = findPreferredSubtitleIndex(subs, state.prefs.subLang);
    }
    state.player.subIndex = preferredSub;
    state.player.lastSubIndex = preferredSub;
    subSelect.value = String(preferredSub);
  }

  function attachSubtitles(offsetSec) {
    videoEl.querySelectorAll("track").forEach((t) => t.remove());
    const res = state.player.resolved;
    const idx = state.player.subIndex;
    if (!res || idx < 0 || !res.subtitles || !res.subtitles[idx]) return;
    const sub = res.subtitles[idx];
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = sub.label || sub.lang;
    track.srclang = sub.lang || "es";
    track.src = `${sub.url}&offset=${Math.max(0, Math.floor(offsetSec || 0))}`;
    track.default = true;
    videoEl.appendChild(track);
    setTimeout(() => {
      for (let i = 0; i < videoEl.textTracks.length; i++) {
        videoEl.textTracks[i].mode = "showing";
      }
    }, 100);
  }

  async function startStreamPlayback(startSec, forceMp4Fallback = false) {
    const res = state.player.resolved;
    if (!res || !state.player.active) return;
    const nonce = ++state.player.playNonce;
    const offset = Math.max(0, Math.floor(startSec || 0));
    state.player.seekOffset = offset;
    destroyMediaSource();

    showPlayerLoading(offset > 0 ? `Saltando a ${formatTime(offset)}...` : "Iniciando transmisión HLS...");

    const canUseHls = !forceMp4Fallback && res.hlsStartUrl && (window.Hls && Hls.isSupported() || videoEl.canPlayType("application/vnd.apple.mpegurl"));

    if (canUseHls) {
      try {
        const hlsStart = `${res.hlsStartUrl}&start=${offset}&audio=${state.player.audioIndex}&maxHeight=${state.player.maxHeight}&sid=${encodeURIComponent(CLIENT_SID)}`;
        const hRes = await fetch(hlsStart);
        const hData = await hRes.json().catch(() => null);
        if (nonce !== state.player.playNonce || !state.player.active) return;
        if (hRes.status === 404 && !state.player._reResolvedOnce) {
          state.player._reResolvedOnce = true;
          const p = state.player;
          return openAndResolve(p.contentId, p.seriesId, playerTitleEl.textContent, playerSubEl.textContent, p.duration, offset, p.selectedTrackIndex);
        }
        state.player._reResolvedOnce = false;
        if (!hData || !hData.ok || !hData.hlsUrl) throw new Error((hData && hData.error) || "Fallo HLS");

        state.player.usingHls = true;
        state.player.hlsModeLabel = hData.modeLabel || "HLS";
        playerCodecEl.textContent = `${res.height ? res.height + "p" : (res.quality || "HD")} · ${hData.modeLabel} · HLS`;

        if (window.Hls && Hls.isSupported()) {
          state.hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            startFragPrefetch: true,
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            backBufferLength: 30,
            nudgeMaxRetry: 6,
            manifestLoadingMaxRetry: 6,
            manifestLoadingRetryDelay: 300,
            levelLoadingMaxRetry: 6,
            levelLoadingRetryDelay: 300,
            fragLoadingMaxRetry: 6,
            fragLoadingRetryDelay: 300,
          });
          state.hls.loadSource(hData.hlsUrl);
          state.hls.attachMedia(videoEl);
          state.hls.on(Hls.Events.MANIFEST_PARSED, () => {
            videoEl.play().catch(() => {});
          });
          let mediaRecoverTries = 0;
          state.hls.on(Hls.Events.ERROR, (_, data) => {
            if (!data || !data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverTries < 2) {
              mediaRecoverTries++;
              state.hls.recoverMediaError();
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && mediaRecoverTries < 2) {
              mediaRecoverTries++;
              state.hls.startLoad();
              return;
            }
            // Fallback automático transparente a fMP4
            startStreamPlayback(getRealCurrentTime(), true);
          });
        } else {
          // Safari HLS nativo
          videoEl.src = hData.hlsUrl;
          videoEl.load();
          videoEl.play().catch(() => {});
        }

        attachSubtitles(offset);
        updateSeekUI();
        return;
      } catch (e) {
        if (nonce !== state.player.playNonce || !state.player.active) return;
        // Fallback automático a fMP4 si HLS falló
      }
    }

    const modeBadge = res.isHevc || state.player.maxHeight > 0 ? (res.vaapi ? "VA-API H.264" : "CPU H.264") : "Direct Copy";
    playerCodecEl.textContent = `${res.quality || "HD"} · ${modeBadge}`;
    const streamUrl = `${res.playUrl}?start=${offset}&audio=${state.player.audioIndex}&maxHeight=${state.player.maxHeight}&sid=${encodeURIComponent(CLIENT_SID)}&_t=${Date.now()}`;
    videoEl.src = streamUrl;
    videoEl.load();
    videoEl.play().catch(() => {});
    attachSubtitles(offset);
    updateSeekUI();
  }

  function getRealCurrentTime() {
    if (state.player.pendingSeekTarget != null) return state.player.pendingSeekTarget;
    return state.player.seekOffset + (videoEl.currentTime || 0);
  }

  function getRealDuration() {
    if (state.player.duration > 0) return state.player.duration;
    if (isFinite(videoEl.duration) && videoEl.duration > 0) return state.player.seekOffset + videoEl.duration;
    return Math.max(getRealCurrentTime() + 60, 3600);
  }

  function updateSeekUI() {
    const cur = getRealCurrentTime();
    const total = getRealDuration();
    timeCurrentEl.textContent = formatTime(cur);
    timeTotalEl.textContent = state.player.duration > 0 || (isFinite(videoEl.duration) && videoEl.duration > 0)
      ? formatTime(total)
      : "--:--";
    if (!state.player.seekingDrag) {
      seekSlider.max = String(Math.max(1, Math.floor(total)));
      seekSlider.value = String(Math.min(Math.floor(total), Math.floor(cur)));
      syncSliderFill(seekSlider);
    }
  }

  function seekTo(targetSec, debounceMs = 0) {
    const clamped = Math.max(0, Math.min(getRealDuration() - 2, Math.floor(targetSec)));
    // Seek instantáneo 0ms si el punto ya existe dentro del búfer HLS generado
    if (state.player.usingHls && isFinite(videoEl.duration) && videoEl.duration > 2) {
      const winStart = state.player.seekOffset;
      const winEnd = winStart + videoEl.duration - 2;
      if (clamped >= winStart && clamped <= winEnd) {
        if (state.player.seekTimer) { clearTimeout(state.player.seekTimer); state.player.seekTimer = null; }
        state.player.pendingSeekTarget = null;
        videoEl.currentTime = clamped - winStart;
        updateSeekUI();
        return;
      }
    }
    state.player.pendingSeekTarget = clamped;
    updateSeekUI();
    showPlayerLoading(`Saltando a ${formatTime(clamped)}...`);
    if (state.player.seekTimer) clearTimeout(state.player.seekTimer);
    const runSeek = () => {
      state.player.seekTimer = null;
      const dest = state.player.pendingSeekTarget;
      state.player.pendingSeekTarget = null;
      if (dest != null && state.player.active) startStreamPlayback(dest);
    };
    if (debounceMs > 0) {
      state.player.seekTimer = setTimeout(runSeek, debounceMs);
    } else {
      runSeek();
    }
  }

  function persistProgress(force = false) {
    const p = state.player;
    if (!p.active || !p.item) return;
    const now = Date.now();
    if (!force && now - p.lastSavedAt < 5000) return;
    p.lastSavedAt = now;
    const cur = getRealCurrentTime();
    if (cur < 5) return;
    const ep = p.epIndex >= 0 ? p.episodes[p.epIndex] : null;
    const next = (p.epIndex >= 0 && p.episodes && p.epIndex < p.episodes.length - 1) ? p.episodes[p.epIndex + 1] : null;
    saveItemProgress(p.item.id, {
      item: {
        id: p.item.id,
        title: p.item.title,
        poster: p.item.poster || "",
        backdrop: p.item.backdrop || p.item.landscape || "",
        year: p.item.year || "",
        score: p.item.score || "",
        kind: p.item.kind || "",
        type: p.item.type || "",
        volumeCount: p.item.volumeCount || 0,
        duration: p.item.duration || "",
        synopsis: p.item.synopsis || "",
      },
      position: Math.floor(cur),
      duration: Math.floor(getRealDuration()),
      epId: ep ? ep.id : "",
      epLabel: ep ? `Ep ${ep.number || (p.epIndex + 1)}` : "",
      nextEp: next ? { id: next.id, number: next.number || (p.epIndex + 2), title: next.title || "" } : null,
    });
  }

  function closePlayer(opts = {}) {
    const wasActive = state.player.active;
    persistProgress(true);
    clearAutoNext();
    releaseWakeLock();
    state.player.active = false;
    state.player.isLive = false;
    state.player.liveChannel = null;
    state.player.playing = false;
    state.player.playNonce++;
    if (state.player.seekTimer) { clearTimeout(state.player.seekTimer); state.player.seekTimer = null; }
    state.player.pendingSeekTarget = null;
    destroyMediaSource();
    fetch(`/api/stream-stop?sid=${encodeURIComponent(CLIENT_SID)}`).catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    playerOverlay.classList.add("hidden");
    playerOverlay.classList.remove("is-live");
    playerEpsDrawer.classList.add("hidden");
    const playerOptsMenu = $("player-options-menu");
    if (playerOptsMenu && playerOptsMenu.matches && playerOptsMenu.matches(":popover-open")) {
      try { playerOptsMenu.hidePopover(); } catch {}
    }
    document.body.style.overflow = "";
    deactivateFocusTrap("player", opts.restoreFocus !== false);
    const historyMode = opts.history === undefined ? true : opts.history;
    const hs = history.state || {};
    if (historyMode === true && hs.overlay && hs.overlay.type === "player") {
      if (hs.overlayPushed) history.back();
      else {
        const base = hs.base || state.baseRoute;
        history.replaceState({ base }, "", buildRouteUrl(base));
      }
    } else if (historyMode === "replace" && hs.overlay) {
      const base = hs.base || state.baseRoute;
      history.replaceState({ base }, "", buildRouteUrl(base));
    }
    if (wasActive) scheduleResumeStripRefresh();
  }

  let playerIdleTimer = null;
  function isPopoverOpen(el) {
    if (!el) return false;
    try { return el.matches(":popover-open"); } catch { return !el.classList.contains("hidden") && el.style.display === "block"; }
  }
  function pokePlayerControls() {
    playerOverlay.classList.remove("controls-idle");
    if (playerIdleTimer) clearTimeout(playerIdleTimer);
    if (!state.player.active || videoEl.paused || !playerEpsDrawer.classList.contains("hidden") || isPopoverOpen($("player-options-menu"))) return;
    playerIdleTimer = setTimeout(() => {
      if (state.player.active && !videoEl.paused && playerEpsDrawer.classList.contains("hidden") && !isPopoverOpen($("player-options-menu"))) {
        playerOverlay.classList.add("controls-idle");
      }
    }, 3200);
  }
  playerOverlay.addEventListener("mousemove", pokePlayerControls);
  playerOverlay.addEventListener("pointerdown", pokePlayerControls);

  let videoTapTimer = null;
  let lastTouchTap = { t: 0, x: 0, y: 0, side: "" };
  let touchSuppressClickUntil = 0;
  function togglePlayPauseSafe() {
    if (videoEl.paused) videoEl.play().catch(() => {});
    else videoEl.pause();
    pokePlayerControls();
  }
  videoEl.addEventListener("click", () => {
    if (Date.now() < touchSuppressClickUntil) return;
    togglePlayPauseSafe();
  });
  videoEl.addEventListener("dblclick", () => {
    $("btn-fullscreen").click();
  });

  // Gestos táctiles en el video: doble tap ±SEEK_STEP y swipe para cerrar
  videoEl.addEventListener("touchstart", (e) => {
    if (!state.player.active) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    const rect = videoEl.getBoundingClientRect();
    const relX = (t.clientX - rect.left) / Math.max(1, rect.width);
    const side = relX < 0.38 ? "left" : relX > 0.62 ? "right" : "center";
    videoEl._touchInfo = { x: t.clientX, y: t.clientY, time: Date.now(), side };
  }, { passive: true });

  videoEl.addEventListener("touchend", (e) => {
    if (!state.player.active) return;
    const info = videoEl._touchInfo;
    videoEl._touchInfo = null;
    const t = e.changedTouches && e.changedTouches[0];
    if (!info || !t) return;
    const dx = t.clientX - info.x;
    const dy = t.clientY - info.y;
    const dt = Date.now() - info.time;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    // Swipe vertical hacia abajo: cerrar reproductor
    if (dy > 90 && absY > absX * 1.4) {
      e.preventDefault();
      touchSuppressClickUntil = Date.now() + 500;
      closePlayer({ history: true });
      return;
    }
    // Tap simple / doble tap
    if (absX < 16 && absY < 16 && dt < 320) {
      e.preventDefault();
      touchSuppressClickUntil = Date.now() + 450;
      const now = Date.now();
      const isDouble = now - lastTouchTap.t < 320 && lastTouchTap.side === info.side && info.side !== "center" && Math.abs(info.x - lastTouchTap.x) < 60;
      if (isDouble) {
        if (videoTapTimer) { clearTimeout(videoTapTimer); videoTapTimer = null; }
        lastTouchTap = { t: 0, x: 0, y: 0, side: "" };
        const delta = info.side === "left" ? -SEEK_STEP : SEEK_STEP;
        seekTo(getRealCurrentTime() + delta);
        showGestureToast(`${delta > 0 ? "+" : "−"}${SEEK_STEP}s`);
      } else {
        lastTouchTap = { t: now, x: info.x, y: info.y, side: info.side };
        if (videoTapTimer) clearTimeout(videoTapTimer);
        videoTapTimer = setTimeout(() => {
          videoTapTimer = null;
          togglePlayPauseSafe();
        }, 280);
      }
    }
  }, { passive: false });

  // Swipe derecha sobre el drawer de episodios para cerrarlo
  let drawerTouchX = null;
  playerEpsDrawer.addEventListener("touchstart", (e) => {
    const t = e.changedTouches && e.changedTouches[0];
    drawerTouchX = t ? t.clientX : null;
  }, { passive: true });
  playerEpsDrawer.addEventListener("touchend", (e) => {
    const t = e.changedTouches && e.changedTouches[0];
    if (!t || drawerTouchX === null) return;
    if (t.clientX - drawerTouchX > 70) playerEpsDrawer.classList.add("hidden");
    drawerTouchX = null;
  }, { passive: true });

  const stagePlayPauseIcon = $("stage-play-pause-icon");
  videoEl.addEventListener("playing", () => {
    hidePlayerLoading();
    state.player.playing = true;
    btnPlayPauseIcon.textContent = "pause";
    if (stagePlayPauseIcon) stagePlayPauseIcon.textContent = "pause";
    requestWakeLock();
    pokePlayerControls();
  });
  videoEl.addEventListener("pause", () => {
    state.player.playing = false;
    btnPlayPauseIcon.textContent = "play_arrow";
    if (stagePlayPauseIcon) stagePlayPauseIcon.textContent = "play_arrow";
    playerOverlay.classList.remove("controls-idle");
    releaseWakeLock();
    persistProgress();
  });
  videoEl.addEventListener("waiting", () => { if (state.player.active) showPlayerLoading("Almacenando en búfer..."); });
  videoEl.addEventListener("canplay", hidePlayerLoading);
  videoEl.addEventListener("timeupdate", () => { updateSeekUI(); persistProgress(); });
  videoEl.addEventListener("ended", () => {
    state.player.playing = false;
    releaseWakeLock();
    if (nextEpisodeIndex() >= 0) scheduleAutoNext();
  });
  videoEl.addEventListener("error", () => {
    if (!state.player.active || state.player.usingHls) return;
    showPlayerError("No se pudo reproducir el video en este navegador. Probá otra resolución o calidad.");
  });
  if (playerAutoNextEl) {
    playerAutoNextEl.setAttribute("tabindex", "-1");
    const nowBtn = $("player-autonext-now");
    if (nowBtn) nowBtn.onclick = () => { if (nextEpisodeIndex() >= 0) goToNextEpisode(); };
    const cancelBtn = $("player-autonext-cancel");
    if (cancelBtn) cancelBtn.onclick = () => {
      clearAutoNext();
      showToast("Auto-siguiente cancelado");
    };
  }

  // UI Listeners
  $("brand-btn").onclick = () => navigateToView("home");
  if ($("brand-btn-mobile")) $("brand-btn-mobile").onclick = () => navigateToView("home");
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.onclick = () => navigateToView(btn.dataset.view);
  });

  $("search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = ($("search-input").value || "").trim();
    if (!q) return;
    abortSearchSuggestions();
    if (searchPopover) searchPopover.classList.add("hidden");
    navigateRoute({ view: "search", params: { q } });
  });

  loadMoreBtn.onclick = () => {
    if (state.view === "search") runSearch(state.searchQuery, state.searchPage + 1, false);
    else if (state.view === "explore") fetchExplore(state.exploreKey, state.explorePage + 1, false);
    else if (state.view === "catalogs") {
      const entry = getActiveCatalogEntry();
      fetchCatalogPage((entry ? entry.page : 1) + 1, false);
    }
  };

  $("detail-backdrop").onclick = () => closeDetail();
  $("detail-close").onclick = () => closeDetail();
  $("player-close").onclick = () => closePlayer({ history: true });

  playerEpsToggle.onclick = () => playerEpsDrawer.classList.toggle("hidden");
  $("player-eps-close").onclick = () => playerEpsDrawer.classList.add("hidden");

  btnPlayPause.onclick = () => {
    if (videoEl.paused) videoEl.play().catch(() => {});
    else videoEl.pause();
  };
  const btnBack10 = $("btn-back-10");
  const btnFwd10 = $("btn-fwd-10");
  if (btnBack10) btnBack10.onclick = () => seekTo(getRealCurrentTime() - SEEK_STEP, 320);
  if (btnFwd10) btnFwd10.onclick = () => seekTo(getRealCurrentTime() + SEEK_STEP, 320);
  const stagePlayPause = $("stage-play-pause");
  const stageBack10 = $("stage-back-10");
  const stageFwd10 = $("stage-fwd-10");
  if (stagePlayPause) {
    stagePlayPause.onclick = (e) => {
      e.stopPropagation();
      if (videoEl.paused) videoEl.play().catch(() => {});
      else videoEl.pause();
      pokePlayerControls();
    };
  }
  if (stageBack10) {
    stageBack10.onclick = (e) => {
      e.stopPropagation();
      if (state.player.isLive) return;
      seekTo(getRealCurrentTime() - SEEK_STEP, 320);
      pokePlayerControls();
    };
  }
  if (stageFwd10) {
    stageFwd10.onclick = (e) => {
      e.stopPropagation();
      if (state.player.isLive) return;
      seekTo(getRealCurrentTime() + SEEK_STEP, 320);
      pokePlayerControls();
    };
  }
  btnNextEp.onclick = () => {
    if (state.player.isLive && state.player.liveChannels && state.player.liveChannels.length > 1) {
      const list = state.player.liveChannels;
      const nextIdx = ((state.player.liveIndex || 0) + 1) % list.length;
      return openLivePlayer(list[nextIdx], list);
    }
    goToNextEpisode();
  };

  btnMute.onclick = () => {
    videoEl.muted = !videoEl.muted;
    btnMuteIcon.textContent = videoEl.muted ? "volume_off" : "volume_up";
    btnMute.title = videoEl.muted ? "Activar sonido (M)" : "Silenciar (M)";
    savePrefs({ muted: videoEl.muted, volume: videoEl.volume });
  };
  volSlider.addEventListener("input", () => {
    videoEl.volume = clampVolume(volSlider.value);
    videoEl.muted = videoEl.volume === 0;
    btnMuteIcon.textContent = videoEl.muted ? "volume_off" : "volume_up";
    syncSliderFill(volSlider);
    savePrefs({ volume: videoEl.volume, muted: videoEl.muted });
  });
  applyStoredVolume();

  seekSlider.addEventListener("input", () => {
    state.player.seekingDrag = true;
    timeCurrentEl.textContent = formatTime(Number(seekSlider.value));
    syncSliderFill(seekSlider);
  });
  seekSlider.addEventListener("change", () => {
    state.player.seekingDrag = false;
    seekTo(Number(seekSlider.value));
  });

  resSelect.addEventListener("change", () => {
    state.player.maxHeight = parseInt(resSelect.value, 10) || 0;
    savePrefs({ maxHeight: state.player.maxHeight });
    if (state.player.isLive && state.player.liveChannel) {
      return openLivePlayer(state.player.liveChannel, state.player.liveChannels, state.player.maxHeight > 0);
    }
    startStreamPlayback(getRealCurrentTime());
  });
  audioSelect.addEventListener("change", () => {
    state.player.audioIndex = parseInt(audioSelect.value, 10) || 0;
    const opt = audioSelect.options[audioSelect.selectedIndex];
    savePrefs({ audioLang: (opt && (opt.dataset.lang || opt.textContent)) || "" });
    startStreamPlayback(getRealCurrentTime());
  });
  qualitySelect.addEventListener("change", () => {
    const tIdx = parseInt(qualitySelect.value, 10) || 0;
    openAndResolve(state.player.contentId, state.player.seriesId, playerTitleEl.textContent, playerSubEl.textContent, state.player.duration, getRealCurrentTime(), tIdx);
  });
  subSelect.addEventListener("change", () => {
    state.player.subIndex = parseInt(subSelect.value, 10);
    state.player.lastSubIndex = state.player.subIndex;
    const opt = subSelect.options[subSelect.selectedIndex];
    savePrefs({ subLang: state.player.subIndex < 0 ? "off" : ((opt && (opt.dataset.lang || opt.textContent)) || "") });
    attachSubtitles(state.player.seekOffset);
  });
  function toggleSubtitles() {
    const subs = state.player.subtitles || [];
    if (!subs.length) {
      showToast("Este título no tiene subtítulos disponibles");
      return;
    }
    if (state.player.subIndex >= 0) {
      state.player.lastSubIndex = state.player.subIndex;
      state.player.subIndex = -1;
      savePrefs({ subLang: "off" });
    } else {
      const idx = (state.player.lastSubIndex >= 0 && state.player.lastSubIndex < subs.length) ? state.player.lastSubIndex : 0;
      state.player.subIndex = idx;
      const s = subs[idx];
      savePrefs({ subLang: (s && (s.lang || s.label)) || "" });
    }
    subSelect.value = String(state.player.subIndex);
    attachSubtitles(state.player.seekOffset);
    showGestureToast(state.player.subIndex >= 0 ? "Subtítulos activados" : "Subtítulos desactivados");
  }

  $("btn-fullscreen").onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else playerOverlay.requestFullscreen().catch(() => {});
  };

  document.addEventListener("keydown", (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      if (e.key === "Escape") {
        e.target.blur();
        if (searchPopover) searchPopover.classList.add("hidden");
      }
      return;
    }
    if (e.key === "/" && !state.player.active && searchInput) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    if (e.key === "Escape") {
      if (state.player.active) closePlayer({ history: true });
      else if (!castModal.classList.contains("hidden")) closeCastModal();
      else if (!detailModal.classList.contains("hidden")) closeDetail();
    } else if (state.player.active) {
      pokePlayerControls();
      if (e.key === " ") { e.preventDefault(); btnPlayPause.click(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); seekTo(getRealCurrentTime() + SEEK_STEP, 320); showGestureToast(`+${SEEK_STEP}s`); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); seekTo(getRealCurrentTime() - SEEK_STEP, 320); showGestureToast(`−${SEEK_STEP}s`); }
      else if (e.key === "ArrowUp") {
        e.preventDefault();
        videoEl.volume = clampVolume(videoEl.volume + 0.05);
        videoEl.muted = videoEl.volume === 0;
        volSlider.value = String(videoEl.volume);
        syncSliderFill(volSlider);
        btnMuteIcon.textContent = videoEl.muted ? "volume_off" : "volume_up";
        savePrefs({ volume: videoEl.volume, muted: videoEl.muted });
        showGestureToast(`Volumen ${Math.round(videoEl.volume * 100)}%`);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        videoEl.volume = clampVolume(videoEl.volume - 0.05);
        videoEl.muted = videoEl.volume === 0;
        volSlider.value = String(videoEl.volume);
        syncSliderFill(volSlider);
        btnMuteIcon.textContent = videoEl.muted ? "volume_off" : "volume_up";
        savePrefs({ volume: videoEl.volume, muted: videoEl.muted });
        showGestureToast(`Volumen ${Math.round(videoEl.volume * 100)}%`);
      } else if (e.key === "f" || e.key === "F") { $("btn-fullscreen").click(); }
      else if (e.key === "m" || e.key === "M") { btnMute.click(); }
      else if (e.key === "p" || e.key === "P") { e.preventDefault(); togglePip(); }
      else if (e.key === "c" || e.key === "C") { e.preventDefault(); toggleSubtitles(); }
      else if (e.key === "n" || e.key === "N") { e.preventDefault(); if (!goToNextEpisode()) showToast("No hay siguiente episodio"); }
    }
  });

  window.addEventListener("beforeunload", () => {
    if (state.player.active) {
      navigator.sendBeacon(`/api/stream-stop?sid=${encodeURIComponent(CLIENT_SID)}`);
    }
  });

  // ==================== CAST AUTOMÁTICO (GOOGLE TV + SAMSUNG + ROKU) ====================
  state.cast.selectedDevice = loadJson(LS_CAST_DEVICE, null);

  function setDockMinimized(min) {
    state.cast.minimized = !!min;
    try { sessionStorage.setItem(SS_CAST_MINIMIZED, state.cast.minimized ? "1" : "0"); } catch {}
    castDock.classList.toggle("minimized", state.cast.minimized);
  }

  function tvBrandLabel(type) {
    if (type === "chromecast") return "Google TV";
    if (type === "dlna") return "Samsung TV";
    if (type === "roku") return "Roku";
    return "TV";
  }

  async function quickCastItem(item, opts = {}) {
    const prog = getItemProgress(item.id);
    if (isSeriesItem(item)) {
      let det;
      try {
        det = await fetchDetailCached(item.id);
      } catch (e) {
        showToast("No se pudo preparar el cast: " + (e.message || "error de red"));
        return;
      }
      const eps = (det && det.episodes) || [];
      const seasons = cleanSeasonsList(det && det.seasons);
      if (eps.length) {
        let epIdx = 0;
        let startSec = 0;
        if (prog && prog.epId) {
          const found = eps.findIndex((e) => e.id === prog.epId);
          if (found >= 0) { epIdx = found; startSec = prog.position || 0; }
        } else if (prog && prog.position > 20) {
          startSec = prog.position;
        }
        const ep = eps[epIdx];
        const rich = mergeDefinedDetail(item, det.item || {});
        const num = ep.number || (epIdx + 1);
        const cleanName = String(ep.title || `Episodio ${num}`).replace(/^.*_[0-9]+$/, `Episodio ${num}`);
        return requestCastPayload({
          contentId: ep.id,
          seriesId: rich.id,
          episodes: eps,
          seasons,
          epIndex: epIdx,
          autoNext: true,
          title: rich.title,
          subtitle: `Episodio ${num}${cleanName !== "Episodio " + num ? " · " + cleanName : ""}`,
          poster: rich.poster || "",
          duration: parseDurationSec(ep.duration || rich.duration),
          start: startSec,
        }, opts);
      }
    }
    requestCastPayload({
      contentId: item.id,
      seriesId: "",
      title: item.title,
      subtitle: item.year && item.year !== "—" ? item.year : "",
      poster: item.poster || "",
      duration: parseDurationSec(item.duration),
      start: prog && prog.position > 20 ? prog.position : 0,
    }, opts);
  }

  function requestCastPayload(payload, opts = {}) {
    const device = state.cast.selectedDevice;
    if (opts.direct && device && device.host) {
      return sendToTv(device, payload);
    }
    state.cast.pendingPayload = payload;
    openCastModal(`Elegí en qué TV reproducir "${payload.title}"${opts.direct && !device ? " (no hay TV seleccionada todavía)" : ""}`);
  }

  function closeCastModal(opts = {}) {
    const wasOpen = !castModal.classList.contains("hidden");
    castModal.classList.add("hidden");
    deactivateFocusTrap("cast", opts.restoreFocus !== false);
    state.cast.pendingPayload = null;
    if (wasOpen) scheduleResumeStripRefresh();
  }

  async function openCastModal(subtitleText) {
    castModalSub.textContent = subtitleText || "Elegí un televisor en tu red";
    castModal.classList.remove("hidden");
    activateFocusTrap("cast", castModal, castScanBtn || $("cast-close"));
    await scanCastDevices(false);
  }

  async function scanCastDevices(forceRefresh = true) {
    castScanBtn.disabled = true;
    castScanProgress.classList.remove("hidden");
    if (!state.cast.devices.length) {
      castDevicesList.innerHTML = '<div class="md-inline-state md-inline-state--center">Buscando televisores Google TV, Samsung y Roku en tu red...</div>';
    }
    try {
      const scanNonce = state.cast.opNonce;
      const url = forceRefresh ? "/api/cast/devices?refresh=1" : "/api/cast/devices";
      const data = await fetch(url).then((r) => r.json());
      state.cast.devices = (data && data.devices) || [];
      updateCastNavIndicator();
      if (data && data.active && scanNonce === state.cast.opNonce) updateCastDock(data.active);
      renderCastDevicesList();
      // Si vino de caché y estaba vacío, disparar escaneo en vivo automáticamente
      if (!forceRefresh && data && data.cached && !state.cast.devices.length) {
        return scanCastDevices(true);
      }
    } catch (e) {
      castDevicesList.innerHTML = `<div class="md-inline-state md-inline-state--error">Error buscando TVs: ${esc(e.message)}</div>`;
    } finally {
      castScanBtn.disabled = false;
      castScanProgress.classList.add("hidden");
    }
  }

  function renderCastDevicesList() {
    castDevicesList.innerHTML = "";
    const list = state.cast.devices;
    if (!list.length) {
      castDevicesList.innerHTML = `
        <div class="empty-state md-inline-empty">
          <span class="ms md-inline-empty-icon">tv_off</span>
          <div>No se encontraron TVs encendidas en tu Wi-Fi.</div>
          <div class="md-inline-hint">Encendé tu Google TV, Samsung Smart TV o Roku en la misma red y tocá <strong>Buscar</strong>.</div>
        </div>
      `;
      return;
    }
    list.forEach((dev) => {
      const row = document.createElement("div");
      const isSelected = state.cast.selectedDevice && state.cast.selectedDevice.id === dev.id;
      row.className = "cast-device-row" + (isSelected ? " selected" : "");
      const typeLabel = dev.type === "chromecast" ? "Google TV" : dev.type === "dlna" ? "Samsung TV" : "Roku";
      const iconName = dev.type === "chromecast" ? "cast" : dev.type === "dlna" ? "tv" : "connected_tv";
      const rokuExtra = dev.type === "roku"
        ? (dev.hasMediaAssistant
            ? ' · <span class="md-cast-status-ok">Media Assistant listo</span>'
            : dev.needsMediaAssistant
              ? ' · <span class="md-cast-status-warn">Requiere app Media Assistant</span>'
              : "")
        : "";

      row.innerHTML = `
        <div class="cast-device-main">
          <div class="cast-device-top">
            <span class="cast-device-name">${esc(dev.name)}</span>
            <span class="md-tv-chip ${esc(dev.type)}"><span class="ms">${iconName}</span>${typeLabel}</span>
          </div>
          <div class="cast-device-meta">${esc(dev.profileLabel || dev.model || typeLabel)} · ${esc(dev.host)}${rokuExtra}</div>
        </div>
        <div class="cast-device-actions">
          ${dev.type === "roku" && dev.needsMediaAssistant ? '<button type="button" class="md-tonal-btn md-btn-sm roku-install-btn" title="Abre Media Assistant en tu Roku para instalarla en 1 clic"><span class="ms">download</span>Instalar App</button>' : ""}
          <button type="button" class="md-filled-btn md-btn-sm cast-pick-btn">
            <span class="ms">${state.cast.pendingPayload ? "cast" : "check"}</span>
            <span>${state.cast.pendingPayload ? "Enviar" : "Elegir"}</span>
          </button>
        </div>
      `;
      const pick = () => {
        state.cast.selectedDevice = dev;
        saveJson(LS_CAST_DEVICE, dev);
        if (state.cast.pendingPayload) {
          const payload = state.cast.pendingPayload;
          closeCastModal();
          sendToTv(dev, payload);
        } else {
          showToast(`TV seleccionada: ${dev.name}`);
          renderCastDevicesList();
          updateCastNavIndicator();
        }
      };
      row.querySelector(".cast-device-main").onclick = pick;
      row.querySelector(".cast-pick-btn").onclick = pick;
      const instBtn = row.querySelector(".roku-install-btn");
      if (instBtn) {
        instBtn.onclick = async (e) => {
          e.stopPropagation();
          instBtn.disabled = true;
          try {
            const r = await fetch("/api/cast/roku-install", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ host: dev.host, port: dev.port }),
            }).then((x) => x.json());
            showToast(r && r.ok ? "Se abrió Media Assistant en tu Roku. Instalala y volvé a tocar Buscar." : (r && r.error) || "No se pudo abrir en Roku");
          } catch (err) {
            showToast("Error comunicando con Roku: " + err.message);
          } finally {
            instBtn.disabled = false;
          }
        };
      }
      castDevicesList.appendChild(row);
    });
  }

  async function sendToTv(device, payload) {
    const nonce = ++state.cast.opNonce;
    const isLive = !!(payload && payload.isLive);
    showToast(isLive ? `Sintonizando ${payload.title || "canal"} en ${device.name}...` : `Preparando transmisión para ${device.name}...`);
    try {
      const endpoint = isLive ? "/api/cast/play-live" : "/api/cast/play";
      const reqBody = isLive
        ? {
            host: device.host,
            port: device.port,
            type: device.type,
            dmrPath: device.dmrPath || "",
            deviceName: device.name,
            model: device.model || "",
            profileId: device.profileId || "",
            channelCode: payload.channelCode,
            channels: payload.channels || [],
            channelIndex: payload.channelIndex,
            title: payload.title || "TV en Vivo",
            poster: payload.poster || "",
            maxHeight: payload.maxHeight || 0,
          }
        : {
            host: device.host,
            port: device.port,
            type: device.type,
            dmrPath: device.dmrPath || "",
            deviceName: device.name,
            model: device.model || "",
            profileId: device.profileId || "",
            contentId: payload.contentId,
            seriesId: payload.seriesId || "",
            webToken: payload.webToken || "",
            episodes: payload.episodes || [],
            seasons: payload.seasons || [],
            epIndex: payload.epIndex,
            autoNext: payload.autoNext !== false,
            title: payload.title || "JellyTV",
            subtitle: payload.subtitle || "",
            poster: payload.poster || "",
            duration: payload.duration || 0,
            start: Math.floor(payload.start || 0),
            audio: payload.audio !== undefined ? payload.audio : "",
            subIndex: payload.subIndex !== undefined ? payload.subIndex : -1,
            maxHeight: payload.maxHeight || 0,
          };
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reqBody),
      }).then((x) => x.json());
      if (nonce !== state.cast.opNonce) return;
      if (r && r.cancelled) return;
      if (!r || !r.ok) {
        return showToast(`Error enviando a ${device.name}: ${(r && r.error) || "Fallo de conexión"}`);
      }
      showToast(`Reproduciendo en ${device.name}`);
      state.cast.lastContentId = r.status && r.status.contentId ? r.status.contentId : "";
      updateCastDock(r.status);
      ensureCastPolling();
    } catch (e) {
      if (nonce !== state.cast.opNonce) return;
      showToast("Error enviando a TV: " + e.message);
    }
  }

  async function sendCastControl(action, value) {
    const isStop = action === "stop";
    const isReload = isStop || action === "seek" || action === "nextEpisode" || action === "prevEpisode" || action === "audio" || action === "quality";
    const nonce = isReload ? ++state.cast.opNonce : state.cast.opNonce;
    if (isStop) {
      if (state.cast.seekTimer) { clearTimeout(state.cast.seekTimer); state.cast.seekTimer = null; }
      if (state.cast.volTimer) { clearTimeout(state.cast.volTimer); state.cast.volTimer = null; }
      state.cast.pendingSeekTarget = null;
      state.cast.seekingInFlight = false;
      state.cast.volDragging = false;
      state.cast.volLockUntil = 0;
      state.cast.volPendingVal = null;
      state.cast.volLastSent = null;
      if (state.cast.pollTimer) {
        clearInterval(state.cast.pollTimer);
        state.cast.pollTimer = null;
      }
      updateCastDock({ active: false });
      showToast("Deteniendo transmisión en TV...");
    }
    try {
      const r = await fetch("/api/cast/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, value }),
      }).then((x) => x.json());
      if (nonce !== state.cast.opNonce) return;
      if (action === "seek") state.cast.seekingInFlight = false;
      if (r && r.cancelled) return;
      if (r && r.status) updateCastDock(r.status);
      else if (r && !r.ok) showToast(r.error || "Error controlando TV");
    } catch (e) {
      if (nonce !== state.cast.opNonce) return;
      if (action === "seek") state.cast.seekingInFlight = false;
      showToast("Error controlando TV: " + e.message);
    }
  }

  function queueCastSeek(targetOrDelta, isRelative) {
    const st = state.cast.status;
    if (!st || !st.active) return;
    const base = state.cast.pendingSeekTarget != null ? state.cast.pendingSeekTarget : (st.currentTime || 0);
    const dur = Math.floor(st.duration || 0);
    let target = Math.floor(isRelative ? base + targetOrDelta : targetOrDelta);
    if (dur > 2) target = Math.min(dur - 2, target);
    target = Math.max(0, target);

    state.cast.pendingSeekTarget = target;
    dockTimeCur.textContent = formatTime(target);
    dockSeek.value = String(target);
    syncSliderFill(dockSeek);
    dockSub.textContent = `Saltando a ${formatTime(target)}...`;

    if (state.cast.seekTimer) clearTimeout(state.cast.seekTimer);
    const commit = () => {
      state.cast.seekTimer = null;
      const dest = state.cast.pendingSeekTarget;
      state.cast.pendingSeekTarget = null;
      if (dest == null) return;
      state.cast.seekingInFlight = true;
      sendCastControl("seek", dest);
    };
    if (isRelative) {
      state.cast.seekTimer = setTimeout(commit, 420);
    } else {
      commit();
    }
  }

  function updateCastNavIndicator() {
    const active = state.cast.status && state.cast.status.active;
    openCastBtn.classList.toggle("casting", !!active);
    castNavIcon.textContent = active ? "cast_connected" : "cast";
    castNavLabel.textContent = active && state.cast.status.device ? state.cast.status.device.name : "TVs";
    if (castCountBadge) {
      const count = (state.cast.devices || []).length;
      castCountBadge.textContent = String(count);
      castCountBadge.classList.toggle("hidden", !!active || count === 0);
    }
  }

  function updateCastDock(status) {
    const prevContentId = state.cast.lastContentId;
    state.cast.status = status || { active: false };
    updateCastNavIndicator();

    if (!status || !status.active) {
      castDock.classList.add("hidden");
      state.cast.lastContentId = "";
      return;
    }

    if (prevContentId && status.contentId && prevContentId !== status.contentId) {
      showToast(`Siguiente en TV: ${status.title}${status.subtitle ? " · " + status.subtitle : ""}`);
    }
    state.cast.lastContentId = status.contentId || "";

    castDock.classList.remove("hidden");
    castDock.classList.toggle("minimized", state.cast.minimized);

    const dev = status.device || {};
    const brand = tvBrandLabel(dev.type);
    const stateTxt = status.playerState === "PAUSED" ? "Pausado" : status.playerState === "BUFFERING" ? "Cargando..." : "Reproduciendo";

    if (status.poster) {
      dockPoster.src = status.poster;
      dockPoster.classList.remove("hidden");
      miniPoster.src = status.poster;
      miniPoster.classList.remove("hidden");
    } else {
      dockPoster.classList.add("hidden");
      miniPoster.classList.add("hidden");
    }

    const seekBusy = state.cast.seekingDrag || state.cast.pendingSeekTarget != null || state.cast.seekingInFlight;
    dockDeviceText.textContent = `${brand} · ${dev.name || dev.host}`;
    dockTitle.textContent = status.title || "Reproduciendo en TV";
    if (!seekBusy) {
      dockSub.textContent = [status.subtitle, status.upNextStatus || stateTxt, status.modeLabel, status.error].filter(Boolean).join(" · ");
    }

    miniTitle.textContent = status.title || "Reproduciendo";
    miniSub.textContent = [status.subtitle, dev.name || brand].filter(Boolean).join(" · ");

    const paused = status.playerState === "PAUSED";
    dockPlayIcon.textContent = paused ? "play_arrow" : "pause";
    miniPlayIcon.textContent = paused ? "play_arrow" : "pause";
    if (miniEq) miniEq.classList.toggle("paused", paused || status.playerState === "BUFFERING");

    const isLive = !!status.isLive;
    const isSeries = !!status.isSeries;
    dockPrevEp.classList.toggle("hidden", !status.hasPrevEpisode);
    dockNextEp.classList.toggle("hidden", !status.hasNextEpisode);
    miniNextEp.classList.toggle("hidden", !status.hasNextEpisode);
    if (status.nextEpisodeTitle) {
      const nextPrefix = isLive ? "Siguiente canal: " : "Siguiente: ";
      dockNextEp.title = `${nextPrefix}${status.nextEpisodeTitle}`;
      miniNextEp.title = `${nextPrefix}${status.nextEpisodeTitle}`;
      dockUpNextBadge.textContent = isLive ? `EN VIVO · Sig: ${status.nextEpisodeTitle}` : `Siguiente: ${status.nextEpisodeTitle}`;
      dockUpNextBadge.classList.remove("hidden");
    } else if (isLive) {
      dockUpNextBadge.textContent = "EN VIVO";
      dockUpNextBadge.classList.remove("hidden");
    } else {
      dockUpNextBadge.classList.add("hidden");
    }

    if (isSeries) {
      dockAutoNextBtn.classList.remove("hidden");
      dockAutoNextBtn.classList.toggle("autonext-on", !!status.autoNextEnabled);
      dockAutoNextLabel.textContent = status.autoNextEnabled ? "Auto-sig. ON" : "Auto-sig. OFF";
    } else {
      dockAutoNextBtn.classList.add("hidden");
    }

    const cur = Math.max(0, Math.floor(status.currentTime || 0));
    const tot = Math.max(cur + 60, Math.floor(status.duration || 0));
    if (isLive) {
      dockTimeCur.textContent = "EN VIVO";
      dockTimeTot.textContent = "LIVE";
      dockSeek.disabled = true;
      dockSeek.max = "1";
      dockSeek.value = "1";
      syncSliderFill(dockSeek);
    } else {
      dockSeek.disabled = false;
      if (!seekBusy) {
        dockTimeCur.textContent = formatTime(cur);
        dockSeek.max = String(Math.max(1, tot));
        dockSeek.value = String(Math.min(tot, cur));
        syncSliderFill(dockSeek);
      }
      dockTimeTot.textContent = status.duration > 0 ? formatTime(status.duration) : "--:--";
    }
    if (miniProgressFill) {
      const pct = status.duration > 0 ? Math.min(100, Math.round((cur / status.duration) * 100)) : 0;
      miniProgressFill.style.width = pct + "%";
    }
    const volLocked = state.cast.volDragging || Date.now() < (state.cast.volLockUntil || 0);
    if (!volLocked && typeof status.volume === "number" && !isNaN(status.volume)) {
      dockVol.value = String(status.volume);
      syncSliderFill(dockVol);
      updateDockVolIcon(status.volume);
    }
    dockResSelect.value = String(status.maxHeight || 0);

    const audios = status.audioTracks || [];
    if (audios.length > 1) {
      const sig = audios.map((a) => a.label).join("|");
      if (dockAudioSelect.dataset.sig !== sig) {
        dockAudioSelect.dataset.sig = sig;
        dockAudioSelect.innerHTML = "";
        audios.forEach((a) => {
          const opt = document.createElement("option");
          opt.value = String(a.index);
          opt.textContent = a.label;
          dockAudioSelect.appendChild(opt);
        });
      }
      dockAudioSelect.value = String(status.audioIndex || 0);
      dockAudioWrap.classList.remove("hidden");
    } else {
      dockAudioWrap.classList.add("hidden");
    }

    const subs = status.subtitles || [];
    if (subs.length > 0) {
      const sSig = subs.map((s) => s.label).join("|");
      if (dockSubSelect.dataset.sig !== sSig) {
        dockSubSelect.dataset.sig = sSig;
        dockSubSelect.innerHTML = '<option value="-1">Off</option>';
        subs.forEach((s, idx) => {
          const opt = document.createElement("option");
          opt.value = String(idx);
          opt.textContent = s.label || s.lang;
          dockSubSelect.appendChild(opt);
        });
      }
      dockSubSelect.value = String(status.subIndex != null ? status.subIndex : -1);
      dockSubWrap.classList.remove("hidden");
    } else {
      dockSubWrap.classList.add("hidden");
    }
  }

  function ensureCastPolling() {
    if (state.cast.pollTimer) return;
    state.cast.pollTimer = setInterval(async () => {
      const pollNonce = state.cast.opNonce;
      try {
        const st = await fetch("/api/cast/status").then((r) => r.json());
        if (pollNonce !== state.cast.opNonce) return;
        updateCastDock(st);
        if (!st || !st.active) {
          clearInterval(state.cast.pollTimer);
          state.cast.pollTimer = null;
        }
      } catch {}
    }, 2200);
  }

  // Verificar sesión de Cast activa y cantidad de TVs disponibles en la red
  fetch("/api/cast/devices").then((r) => r.json()).then((d) => {
    if (d && Array.isArray(d.devices)) {
      state.cast.devices = d.devices;
      updateCastNavIndicator();
    }
    if (d && d.active && d.active.active) {
      state.cast.lastContentId = d.active.contentId || "";
      updateCastDock(d.active);
      ensureCastPolling();
    }
  }).catch(() => {});

  openCastBtn.onclick = () => { state.cast.pendingPayload = null; openCastModal(); };
  $("cast-backdrop").onclick = closeCastModal;
  $("cast-close").onclick = closeCastModal;
  castScanBtn.onclick = () => scanCastDevices(true);

  $("player-cast-btn").onclick = () => {
    const p = state.player;
    if (!p.active || !p.contentId) return;
    if (p.isLive && p.liveChannel) {
      const ch = p.liveChannel;
      const chList = p.liveChannels || [];
      closePlayer({ history: "replace", restoreFocus: false });
      return castLiveChannel(ch, chList);
    }
    const payload = {
      contentId: p.contentId,
      seriesId: p.seriesId || "",
      webToken: (p.resolved && p.resolved.token) || "",
      episodes: p.episodes || [],
      seasons: p.seasons || [],
      epIndex: p.epIndex,
      autoNext: !!p.seriesId,
      title: playerTitleEl.textContent,
      subtitle: playerSubEl.textContent,
      poster: (p.item && p.item.poster) || "",
      duration: Math.floor(getRealDuration()),
      start: Math.floor(getRealCurrentTime()),
      audio: p.audioIndex,
      subIndex: p.subIndex,
      maxHeight: p.maxHeight || 0,
    };
    closePlayer({ history: "replace", restoreFocus: false });
    requestCastPayload(payload);
  };

  function setupOptionsPopover(triggerBtn, menuEl, onToggle) {
    if (!triggerBtn || !menuEl) return;
    const supportsAnchor = typeof CSS !== "undefined" && CSS.supports && CSS.supports("position-area", "block-end");
    const positionFallback = () => {
      if (supportsAnchor) return;
      const tr = triggerBtn.getBoundingClientRect();
      const mr = menuEl.getBoundingClientRect();
      const pad = 8;
      let left = tr.right - mr.width;
      left = Math.max(pad, Math.min(left, window.innerWidth - mr.width - pad));
      let top = tr.top - mr.height - pad;
      if (top < pad) top = Math.min(window.innerHeight - mr.height - pad, tr.bottom + pad);
      menuEl.style.left = `${Math.round(left)}px`;
      menuEl.style.top = `${Math.round(top)}px`;
    };
    triggerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof menuEl.togglePopover === "function") {
        try { menuEl.togglePopover({ source: triggerBtn }); } catch { menuEl.togglePopover(); }
      } else {
        const open = menuEl.style.display === "block";
        menuEl.style.display = open ? "none" : "block";
        triggerBtn.setAttribute("aria-expanded", String(!open));
        if (!open) positionFallback();
      }
    });
    menuEl.addEventListener("toggle", (e) => {
      const open = e.newState === "open";
      triggerBtn.setAttribute("aria-expanded", String(open));
      if (open) positionFallback();
      if (onToggle) onToggle(open);
    });
  }

  setupOptionsPopover($("player-options-btn"), $("player-options-menu"), (open) => {
    if (open) {
      if (playerIdleTimer) clearTimeout(playerIdleTimer);
      playerOverlay.classList.remove("controls-idle");
    } else {
      pokePlayerControls();
    }
  });
  setupOptionsPopover($("dock-options-btn"), $("dock-options-menu"));

  // Controles del dock (expandido + minimizado)
  dockMinimizeBtn.onclick = () => setDockMinimized(true);
  dockExpandBtn.onclick = () => setDockMinimized(false);
  castExpandTrigger.onclick = () => setDockMinimized(false);

  const toggleCastPlayPause = () => {
    const paused = state.cast.status && state.cast.status.playerState === "PAUSED";
    sendCastControl(paused ? "resume" : "pause");
  };
  dockPlayPause.onclick = toggleCastPlayPause;
  miniPlayPause.onclick = toggleCastPlayPause;

  dockPrevEp.onclick = () => { showToast("Cargando episodio anterior en TV..."); sendCastControl("prevEpisode"); };
  dockNextEp.onclick = () => { showToast("Cargando siguiente episodio en TV..."); sendCastControl("nextEpisode"); };
  miniNextEp.onclick = () => { showToast("Cargando siguiente episodio en TV..."); sendCastControl("nextEpisode"); };
  dockAutoNextBtn.onclick = () => {
    const nextVal = !(state.cast.status && state.cast.status.autoNextEnabled);
    sendCastControl("toggleAutoNext", nextVal);
    showToast(nextVal ? "Auto-siguiente episodio activado" : "Auto-siguiente episodio desactivado");
  };

  const dockBack10 = $("dock-back-10");
  const dockFwd10 = $("dock-fwd-10");
  if (dockBack10) dockBack10.onclick = () => queueCastSeek(-SEEK_STEP, true);
  if (dockFwd10) dockFwd10.onclick = () => queueCastSeek(SEEK_STEP, true);
  $("dock-stop").onclick = () => sendCastControl("stop");

  dockSeek.addEventListener("input", () => {
    state.cast.seekingDrag = true;
    dockTimeCur.textContent = formatTime(Number(dockSeek.value));
    syncSliderFill(dockSeek);
  });
  dockSeek.addEventListener("change", () => {
    state.cast.seekingDrag = false;
    queueCastSeek(Number(dockSeek.value), false);
  });
  function updateDockVolIcon(vol) {
    if (!dockVolIcon) return;
    const v = Number(vol) || 0;
    dockVolIcon.textContent = v <= 0.001 ? "volume_off" : v < 0.5 ? "volume_down" : "volume_up";
    if (dockMuteBtn) dockMuteBtn.title = v <= 0.001 ? "Activar sonido TV" : "Silenciar TV";
  }

  function postCastVolumeNow(val) {
    const clamped = Math.round(Math.max(0, Math.min(1, Number(val) || 0)) * 100) / 100;
    state.cast.volLastSent = clamped;
    state.cast.volLastSentAt = Date.now();
    state.cast.volLockUntil = Date.now() + 1800;
    const seq = ++state.cast.volSeq;
    fetch("/api/cast/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "volume", value: clamped }),
    })
      .then((r) => r.json())
      .then((r) => {
        if (seq !== state.cast.volSeq) return;
        if (r && r.status && state.cast.status) {
          state.cast.status.volume = clamped;
        }
      })
      .catch(() => {});
  }

  function queueCastVolume(val, immediate) {
    const clamped = Math.round(Math.max(0, Math.min(1, Number(val) || 0)) * 100) / 100;
    if (clamped > 0.02) state.cast.preMuteVol = clamped;
    state.cast.volLockUntil = Date.now() + 1800;
    updateDockVolIcon(clamped);
    const devType = state.cast.status && state.cast.status.device && state.cast.status.device.type;
    // Roku usa teclas relativas ECP (VolumeUp/Down): enviar solo al soltar o silenciar para no saturar
    if (devType === "roku") {
      if (immediate) postCastVolumeNow(clamped);
      return;
    }
    if (immediate) {
      if (state.cast.volTimer) { clearTimeout(state.cast.volTimer); state.cast.volTimer = null; }
      state.cast.volPendingVal = null;
      if (state.cast.volLastSent !== clamped || Date.now() - state.cast.volLastSentAt > 250) {
        postCastVolumeNow(clamped);
      }
      return;
    }
    const elapsed = Date.now() - (state.cast.volLastSentAt || 0);
    if (elapsed >= 95 && !state.cast.volTimer) {
      postCastVolumeNow(clamped);
      return;
    }
    state.cast.volPendingVal = clamped;
    if (!state.cast.volTimer) {
      state.cast.volTimer = setTimeout(() => {
        state.cast.volTimer = null;
        const pending = state.cast.volPendingVal;
        state.cast.volPendingVal = null;
        if (pending != null) postCastVolumeNow(pending);
      }, Math.max(20, 95 - elapsed));
    }
  }

  dockVol.addEventListener("pointerdown", () => { state.cast.volDragging = true; });
  dockVol.addEventListener("pointerup", () => { state.cast.volDragging = false; });
  dockVol.addEventListener("pointercancel", () => { state.cast.volDragging = false; });
  dockVol.addEventListener("input", () => {
    state.cast.volDragging = true;
    syncSliderFill(dockVol);
    queueCastVolume(Number(dockVol.value), false);
  });
  dockVol.addEventListener("change", () => {
    state.cast.volDragging = false;
    syncSliderFill(dockVol);
    queueCastVolume(Number(dockVol.value), true);
  });
  if (dockMuteBtn) {
    dockMuteBtn.onclick = () => {
      const cur = Number(dockVol.value) || 0;
      const next = cur > 0.001 ? 0 : (state.cast.preMuteVol > 0.05 ? state.cast.preMuteVol : 0.6);
      dockVol.value = String(next);
      syncSliderFill(dockVol);
      queueCastVolume(next, true);
    };
  }
  syncSliderFill(dockVol);
  syncSliderFill(dockSeek);
  dockResSelect.addEventListener("change", () => sendCastControl("quality", parseInt(dockResSelect.value, 10) || 0));
  dockAudioSelect.addEventListener("change", () => sendCastControl("audio", parseInt(dockAudioSelect.value, 10)));
  dockSubSelect.addEventListener("change", () => sendCastControl("subtitle", parseInt(dockSubSelect.value, 10)));

  // ==================== INFINITE SCROLL ====================
  if (loadMoreWrapEl && "IntersectionObserver" in window) {
    const loadMoreObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        if (state.player.active || !detailModal.classList.contains("hidden") || !castModal.classList.contains("hidden")) return;
        if (loadMoreWrapEl.classList.contains("hidden") || loadMoreBtn.disabled) return;
        if (state.view === "catalogs" && state.catalog.loading) return;
        loadMoreBtn.click();
      });
    }, { rootMargin: "500px 0px" });
    loadMoreObserver.observe(loadMoreWrapEl);
  }

  // Chip "Filtros" del subnav móvil
  if (mobileSubnavEl) {
    mobileSubnavEl.addEventListener("click", (e) => {
      const btn = e.target.closest('[data-action="filters"]');
      if (!btn) return;
      if (filterBarEl.classList.contains("hidden") || !filterBarEl.children.length) {
        showToast("Esta sección no tiene filtros disponibles");
        return;
      }
      const toggleBtn = filterBarEl.querySelector(".filter-toggle-btn");
      if (toggleBtn && !state.filtersOpen) toggleBtn.click();
      filterBarEl.scrollIntoView({ behavior: "smooth", block: "start" });
      filterBarEl.classList.remove("filter-pulse");
      void filterBarEl.offsetWidth;
      filterBarEl.classList.add("filter-pulse");
      setTimeout(() => filterBarEl.classList.remove("filter-pulse"), 900);
      const first = filterBarEl.querySelector("select, button");
      if (first) { try { first.focus({ preventScroll: true }); } catch {} }
    });
  }

  // ==================== HISTORY / POPSTATE ====================
  function handlePopState() {
    const parsed = parseLocationRoute();
    const hs = history.state || {};
    const base = hs.base || { view: parsed.view, params: parsed.params };
    const detailId = hs.detailId || parsed.detailId || "";
    const hasPlayerState = !!(hs.overlay && hs.overlay.type === "player");

    if (!castModal.classList.contains("hidden")) {
      closeCastModal({ restoreFocus: false });
    }
    if (state.player.active && !hasPlayerState) {
      closePlayer({ history: false, restoreFocus: false });
    }
    if (!detailId && !detailModal.classList.contains("hidden")) {
      closeDetail({ history: false, restoreFocus: true });
    }
    if (detailId) {
      if (state.openDetailId !== detailId || detailModal.classList.contains("hidden")) {
        openDetailById(detailId, { history: false });
      }
      return;
    }
    if (state.player.active && hasPlayerState) return;
    const sameRoute = routeIdKey(base) === routeIdKey(state.baseRoute);
    if (sameRoute) {
      if (!restoreScrollForRoute(base)) window.scrollTo({ top: 0, behavior: "auto" });
    } else {
      applyBaseRoute(base, { restoreScroll: true });
    }
  }
  window.addEventListener("popstate", handlePopState);

  async function bootstrapApp() {
    const parsed = parseLocationRoute();
    if (parsed.detailId) {
      const base = { view: "home", params: {} };
      state.baseRoute = base;
      history.replaceState({ base, detailId: parsed.detailId }, "", "/title/" + encodeURIComponent(parsed.detailId));
      openDetailById(parsed.detailId, { history: false });
      applyBaseRoute(base, { restoreScroll: false }).catch(() => {});
      return;
    }
    if (parsed.view === "search" && !parsed.params.q) {
      const base = { view: "home", params: {} };
      state.baseRoute = base;
      history.replaceState({ base }, "", "/");
      await applyBaseRoute(base, { restoreScroll: false });
      return;
    }
    state.baseRoute = parsed;
    history.replaceState({ base: parsed }, "", buildRouteUrl(parsed));
    await applyBaseRoute(parsed, { restoreScroll: false });
  }

  // ==================== SERVICE WORKER (PWA) ====================
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }

  // Inicio: sincronizar estado LAN y cargar portada / ruta inicial
  hydrateUserStateFromServer().finally(() => bootstrapApp());
})();
