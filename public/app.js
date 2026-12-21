"use strict";

(() => {
  const LS_MYLIST = "jellytv_mylist_v1";
  const LS_PROGRESS = "jellytv_progress_v1";
  const LS_CAST_DEVICE = "jellytv_cast_device_v3";
  const LS_RECENT_SEARCH = "jellytv_recent_search_v1";
  const LS_RAIL_EXPANDED = "jellytv_rail_expanded_v1";
  const LS_THEME = "jellytv_theme_v1";
  const SS_CAST_MINIMIZED = "jellytv_cast_minimized_v1";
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
    },
    cast: {
      devices: [],
      selectedDevice: null,
      pendingPayload: null,
      status: { active: false },
      lastContentId: "",
      minimized: sessionStorage.getItem(SS_CAST_MINIMIZED) === "1",
      seekingDrag: false,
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

  async function api(cmd, payload = {}) {
    const q = encodeURIComponent(JSON.stringify(payload));
    const r = await fetch(`/api/${cmd}?q=${q}`);
    return r.json();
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

  function navigateToView(v) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (v === "catalogs") loadCatalogsView();
    else if (v === "explore") loadExploreView();
    else if (v === "mylist") loadMyListView();
    else loadRootView(v);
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

  // Rail expand/collapse + Surface theme (Dark / OLED) + Scroll elevation
  if (localStorage.getItem(LS_RAIL_EXPANDED) === "1") {
    appShell.classList.add("rail-expanded");
  }
  if (railToggleBtn) {
    railToggleBtn.onclick = () => {
      const expanded = appShell.classList.toggle("rail-expanded");
      try { localStorage.setItem(LS_RAIL_EXPANDED, expanded ? "1" : "0"); } catch {}
    };
  }

  function applySurfaceTheme(mode) {
    const isOled = mode === "oled";
    document.documentElement.setAttribute("data-theme", isOled ? "oled" : "dark");
    if (themeToggleIcon) themeToggleIcon.textContent = isOled ? "dark_mode" : "contrast";
    if (themeToggleLabel) themeToggleLabel.textContent = isOled ? "Oscuro" : "OLED";
    try { localStorage.setItem(LS_THEME, isOled ? "oled" : "dark"); } catch {}
  }
  applySurfaceTheme(localStorage.getItem(LS_THEME) || "dark");
  if (themeToggleBtn) {
    themeToggleBtn.onclick = () => {
      const cur = document.documentElement.getAttribute("data-theme") === "oled" ? "oled" : "dark";
      applySurfaceTheme(cur === "oled" ? "dark" : "oled");
      showToast(cur === "oled" ? "Superficie Material Oscuro activada" : "Superficie OLED Negro Puro activada");
    };
  }

  window.addEventListener("scroll", () => {
    const y = window.scrollY || 0;
    if (topbarEl) topbarEl.classList.toggle("scrolled", y > 10);
    if (scrollTopBtn) scrollTopBtn.classList.toggle("hidden", y < 520);
  }, { passive: true });
  if (scrollTopBtn) {
    scrollTopBtn.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Recent searches popover
  function getRecentSearches() { return loadJson(LS_RECENT_SEARCH, []); }
  function pushRecentSearch(q) {
    const clean = String(q || "").trim();
    if (!clean || clean.length < 2) return;
    const list = [clean, ...getRecentSearches().filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
    saveJson(LS_RECENT_SEARCH, list);
  }
  function renderSearchPopover() {
    if (!searchPopover) return;
    const recents = getRecentSearches();
    if (!recents.length || (searchInput && searchInput.value.trim().length > 0)) {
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
        runSearch(q, 1, true);
      };
    });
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
      renderSearchPopover();
    });
  }
  if (searchClearBtn) {
    searchClearBtn.onclick = () => {
      searchInput.value = "";
      syncSearchClearBtn();
      searchInput.focus();
      renderSearchPopover();
    };
  }
  document.addEventListener("click", (e) => {
    if (searchPopover && !e.target.closest("#search-wrap")) {
      searchPopover.classList.add("hidden");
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
    detailModal.classList.remove("hidden");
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
      closeDetail();
      $("search-input").value = entry.name;
      runSearch(entry.name, 1, true);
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
      tile.onclick = () => loadCatalogsView(c.id, "movie");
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
    loadMoreWrapEl.classList.add("hidden");
  }

  async function loadRootView(view) {
    state.view = view;
    state.activeCategory = "all";
    setActiveNav(view);
    resetSectionBars();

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
        const cw = renderContinueWatchingRow();
        if (cw) contentRootEl.appendChild(cw);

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

      const groups = groupItemsByRow(items);
      const groupNames = Array.from(groups.keys());
      renderCategoryFilterBar(groupNames, (cat) => {
        state.activeCategory = cat;
        renderCategorizedContent(groups, items, cat);
      });
      renderCategorizedContent(groups, items, "all");
      setStatusBar("");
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

  async function loadCatalogsView(catId, type) {
    state.view = "catalogs";
    setActiveNav("catalogs");
    resetSectionBars();
    heroEl.classList.add("hidden");

    const cats = await ensureCatalogsMeta();
    if (catId) state.catalog.id = catId;
    if (type) state.catalog.type = type;

    renderCatalogControlBar(cats);
    openCatalogOrUseCache(false);
  }

  function openCatalogOrUseCache(forceRefresh) {
    const entry = getActiveCatalogEntry();
    if (!forceRefresh && entry && entry.items.length > 0) {
      // Cero recarga: mostrar al instante desde caché en memoria
      state.catalog.sort = entry.sort || state.catalog.sort;
      state.catalog.availFilter = entry.availFilter || state.catalog.availFilter;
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
        syncCatalogControlChips();
        openCatalogOrUseCache(false);
      };
    });

    catalogBarEl.querySelectorAll("#cat-type-toggle button").forEach((btn) => {
      btn.onclick = () => {
        state.catalog.type = btn.dataset.type;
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

    contentRootEl.innerHTML = "";
    if (!filtered.length) {
      contentRootEl.innerHTML = '<div class="empty-state">No hay títulos en este lote. Probá cargar más o actualizar.</div>';
    } else {
      const grid = document.createElement("div");
      grid.className = "grid";
      filtered.forEach((it) => grid.appendChild(makeStremioCatalogCard(it)));
      contentRootEl.appendChild(grid);
    }
    setStatusBar("");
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

  function loadExploreView(initialKey) {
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
      b.onclick = () => fetchExplore(ch.toLowerCase(), 1, true);
      row1.appendChild(b);
    });

    const row2 = document.createElement("div");
    row2.className = "catalog-group";
    row2.innerHTML = '<span class="md-section-label">Colecciones:</span>';
    EXPLORE_TOPICS.forEach((topic) => {
      const b = document.createElement("button");
      b.className = "md-filter-chip" + (state.exploreKey.toLowerCase() === topic.toLowerCase() ? " active" : "");
      b.textContent = topic;
      b.onclick = () => fetchExplore(topic, 1, true);
      row2.appendChild(b);
    });

    exploreBarEl.appendChild(row1);
    exploreBarEl.appendChild(row2);
    exploreBarEl.classList.remove("hidden");

    renderTypeFilterBar((f) => { state.exploreFilter = f; renderExploreGrid(); });
    fetchExplore(state.exploreKey, 1, true);
  }

  function renderTypeFilterBar(onChange) {
    filterBarEl.innerHTML = "";
    [["all", "Todos"], ["movie", "Solo Películas"], ["serie", "Solo Series"]].forEach(([val, label], idx) => {
      const b = document.createElement("button");
      b.className = "md-filter-chip" + (idx === 0 ? " active" : "");
      b.textContent = label;
      b.onclick = () => {
        filterBarEl.querySelectorAll(".md-filter-chip").forEach((c) => c.classList.remove("active"));
        b.classList.add("active");
        onChange(val);
      };
      filterBarEl.appendChild(b);
    });
    filterBarEl.classList.remove("hidden");
  }

  async function fetchExplore(key, page, reset) {
    state.exploreKey = key;
    state.explorePage = page;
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
      const batch = cleanNativeItems(data && data.items);
      const seen = new Set(state.exploreItems.map((x) => x.id));
      batch.forEach((it) => { if (!seen.has(it.id)) { seen.add(it.id); state.exploreItems.push(it); } });
      state.exploreTotal = Number(data && data.total) || state.exploreItems.length;
      renderExploreGrid();
      const hasMore = batch.length >= 40 || state.exploreItems.length < state.exploreTotal;
      loadMoreWrapEl.classList.toggle("hidden", !hasMore || !batch.length);
    } catch (e) {
      setStatusBar("Error al explorar: " + e.message);
    } finally {
      loadMoreBtn.disabled = false;
      loadMoreBtn.querySelector("span:last-child").textContent = "Cargar más títulos";
    }
  }

  function renderExploreGrid() {
    const filtered = applyTypeFilter(state.exploreItems, state.exploreFilter);
    contentRootEl.innerHTML = "";
    if (!filtered.length) contentRootEl.innerHTML = '<div class="empty-state">No hay títulos con este filtro.</div>';
    else contentRootEl.appendChild(renderGrid(filtered, getProgressMap()));
    setStatusBar("");
  }

  function applyTypeFilter(items, filter) {
    if (filter === "movie") return items.filter((x) => !isSeriesItem(x));
    if (filter === "serie") return items.filter((x) => isSeriesItem(x));
    return items;
  }

  async function runSearch(query, page = 1, reset = true) {
    const q = String(query || "").trim();
    if (!q) return;
    if (reset) {
      pushRecentSearch(q);
      if (searchPopover) searchPopover.classList.add("hidden");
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
      state.searchFilter = "all";
      contentRootEl.innerHTML = "";
      contentRootEl.appendChild(renderSkeletonGrid(10));
      renderTypeFilterBar((f) => { state.searchFilter = f; renderSearchGrid(); });
      setStatusBar(`Buscando "${q}"...`);
    } else {
      loadMoreBtn.disabled = true;
      loadMoreBtn.querySelector("span:last-child").textContent = "Cargando más...";
    }

    try {
      const data = await api("search", { value: q, pageNum: page });
      const batch = cleanNativeItems(data && data.items);
      const seen = new Set(state.searchItems.map((x) => x.id));
      batch.forEach((it) => { if (!seen.has(it.id)) { seen.add(it.id); state.searchItems.push(it); } });
      state.searchTotal = Number(data && data.total) || state.searchItems.length;
      renderSearchGrid();
      const hasMore = batch.length >= 40 && state.searchItems.length < state.searchTotal;
      loadMoreWrapEl.classList.toggle("hidden", !hasMore);
    } catch (e) {
      setStatusBar("Error buscando: " + e.message);
    } finally {
      loadMoreBtn.disabled = false;
      loadMoreBtn.querySelector("span:last-child").textContent = "Cargar más resultados";
    }
  }

  function renderSearchGrid() {
    const filtered = applyTypeFilter(state.searchItems, state.searchFilter);
    contentRootEl.innerHTML = "";
    if (!filtered.length) contentRootEl.innerHTML = `<div class="empty-state">No se encontraron resultados para "${esc(state.searchQuery)}".</div>`;
    else contentRootEl.appendChild(renderGrid(filtered, getProgressMap()));
    setStatusBar(`Resultados para "${state.searchQuery}" (${filtered.length})`);
  }

  function loadMyListView() {
    state.view = "mylist";
    setActiveNav("mylist");
    resetSectionBars();
    heroEl.classList.add("hidden");
    contentRootEl.innerHTML = "";

    const cw = renderContinueWatchingRow();
    if (cw) contentRootEl.appendChild(cw);

    const list = getMyList();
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
      contentRootEl.appendChild(renderGrid(list, getProgressMap()));
    }
  }

  // ==================== MODAL DE DETALLES (CON CACHÉ) ====================
  async function fetchDetailCached(contentId) {
    if (state.detailCache[contentId]) return state.detailCache[contentId];
    const det = await api("detail", { contentId });
    if (det && det.returnValue !== false) state.detailCache[contentId] = det;
    return det;
  }

  async function openDetail(baseItem) {
    detailModal.classList.remove("hidden");
    if (state.detailCache[baseItem.id]) {
      return renderDetailModal(baseItem, state.detailCache[baseItem.id]);
    }
    detailBody.innerHTML = `<div style="padding:56px;text-align:center;color:var(--md-on-surface-variant);"><div class="md-spinner" style="margin:0 auto 14px;"></div>Cargando ficha de ${esc(baseItem.title)}...</div>`;
    try {
      const det = await fetchDetailCached(baseItem.id);
      renderDetailModal(baseItem, det);
    } catch (e) {
      renderDetailModal(baseItem, { item: baseItem, episodes: [], seasons: [] });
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
    const rich = Object.assign({}, baseItem, (det && det.item) || {});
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
      closeDetail();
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
      closeDetail();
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
            epsEl.innerHTML = '<div style="color:var(--md-on-surface-variant);padding:10px;">Cargando temporada...</div>';
            const sDet = await fetchDetailCached(s.id);
            renderEpisodesList(epsEl, Object.assign({}, rich, (sDet && sDet.item) || { id: s.id }), (sDet && sDet.episodes) || [], seasons);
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
      container.innerHTML = '<div style="color:var(--md-on-surface-variant);padding:10px;">No se encontraron episodios para esta temporada.</div>';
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
        closeDetail();
        startEpisodePlayback(showItem, episodes, idx, isCurrentEp ? (prog.position || 0) : 0, seasons);
      };
      const castBtn = document.createElement("button");
      castBtn.type = "button";
      castBtn.className = "ep-cast-btn";
      castBtn.title = "Enviar este episodio a la TV (con auto-siguiente)";
      castBtn.innerHTML = '<span class="ms">cast</span><span>TV</span>';
      castBtn.onclick = (e) => {
        e.stopPropagation();
        closeDetail();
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

  function closeDetail() { detailModal.classList.add("hidden"); }

  async function quickPlayItem(item) {
    const prog = getItemProgress(item.id);
    if (isSeriesItem(item)) {
      const det = await fetchDetailCached(item.id);
      const eps = (det && det.episodes) || [];
      const seasons = cleanSeasonsList(det && det.seasons);
      if (eps.length) {
        let epIdx = 0;
        let startSec = 0;
        if (prog && prog.epId) {
          const found = eps.findIndex((e) => e.id === prog.epId);
          if (found >= 0) { epIdx = found; startSec = prog.position || 0; }
        }
        return startEpisodePlayback(Object.assign({}, item, det.item || {}), eps, epIdx, startSec, seasons);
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

  function startMoviePlayback(item, startSec) {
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
    playerOverlay.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    state.player.active = true;
    state.player.contentId = contentId;
    state.player.seriesId = seriesId || "";
    state.player.duration = hintDuration || 0;
    state.player.seekOffset = Math.max(0, Math.floor(startSec || 0));
    state.player.maxHeight = 0;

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
      resSelect.value = String(state.player.maxHeight || 0);
      resWrap.classList.remove("hidden");
    } else {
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

    // Audio
    const audios = res.audioTracks || [];
    if (audios.length > 1) {
      audioSelect.innerHTML = "";
      audios.forEach((a) => {
        const opt = document.createElement("option");
        opt.value = String(a.index);
        opt.textContent = a.label;
        if (a.index === (res.defaultAudio || 0)) opt.selected = true;
        audioSelect.appendChild(opt);
      });
      audioWrap.classList.remove("hidden");
    } else {
      audioWrap.classList.add("hidden");
    }

    // Subtítulos
    subSelect.innerHTML = '<option value="-1">Sin subtítulos</option>';
    (res.subtitles || []).forEach((s, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = s.label || s.lang;
      subSelect.appendChild(opt);
    });
    state.player.subIndex = -1;
    subSelect.value = "-1";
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
        const hData = await fetch(hlsStart).then((r) => r.json());
        if (nonce !== state.player.playNonce || !state.player.active) return;
        if (!hData || !hData.ok || !hData.hlsUrl) throw new Error((hData && hData.error) || "Fallo HLS");

        state.player.usingHls = true;
        state.player.hlsModeLabel = hData.modeLabel || "HLS";
        playerCodecEl.textContent = `${res.height ? res.height + "p" : (res.quality || "HD")} · ${hData.modeLabel} · HLS`;

        if (window.Hls && Hls.isSupported()) {
          state.hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            maxBufferLength: 45,
            maxMaxBufferLength: 90,
            manifestLoadingMaxRetry: 6,
            levelLoadingMaxRetry: 6,
            fragLoadingMaxRetry: 6,
            fragLoadingRetryDelay: 600,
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

  function seekTo(targetSec) {
    const clamped = Math.max(0, Math.min(getRealDuration() - 2, Math.floor(targetSec)));
    // Seek instantáneo 0ms si el punto ya existe dentro del búfer HLS generado
    if (state.player.usingHls && isFinite(videoEl.duration) && videoEl.duration > 2) {
      const winStart = state.player.seekOffset;
      const winEnd = winStart + videoEl.duration - 2;
      if (clamped >= winStart && clamped <= winEnd) {
        videoEl.currentTime = clamped - winStart;
        updateSeekUI();
        return;
      }
    }
    startStreamPlayback(clamped);
  }

  function persistProgress() {
    const p = state.player;
    if (!p.active || !p.item) return;
    const now = Date.now();
    if (now - p.lastSavedAt < 5000) return;
    p.lastSavedAt = now;
    const cur = getRealCurrentTime();
    if (cur < 5) return;
    const ep = p.epIndex >= 0 ? p.episodes[p.epIndex] : null;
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
    });
  }

  function closePlayer() {
    persistProgress();
    state.player.active = false;
    state.player.playNonce++;
    destroyMediaSource();
    fetch(`/api/stream-stop?sid=${encodeURIComponent(CLIENT_SID)}`).catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    playerOverlay.classList.add("hidden");
    playerEpsDrawer.classList.add("hidden");
    document.body.style.overflow = "";
  }

  let playerIdleTimer = null;
  function pokePlayerControls() {
    playerOverlay.classList.remove("controls-idle");
    if (playerIdleTimer) clearTimeout(playerIdleTimer);
    if (!state.player.active || videoEl.paused || !playerEpsDrawer.classList.contains("hidden")) return;
    playerIdleTimer = setTimeout(() => {
      if (state.player.active && !videoEl.paused && playerEpsDrawer.classList.contains("hidden")) {
        playerOverlay.classList.add("controls-idle");
      }
    }, 3200);
  }
  playerOverlay.addEventListener("mousemove", pokePlayerControls);
  playerOverlay.addEventListener("pointerdown", pokePlayerControls);
  videoEl.addEventListener("click", () => {
    if (videoEl.paused) videoEl.play().catch(() => {});
    else videoEl.pause();
    pokePlayerControls();
  });
  videoEl.addEventListener("dblclick", () => {
    $("btn-fullscreen").click();
  });

  videoEl.addEventListener("playing", () => { hidePlayerLoading(); btnPlayPauseIcon.textContent = "pause"; pokePlayerControls(); });
  videoEl.addEventListener("pause", () => { btnPlayPauseIcon.textContent = "play_arrow"; playerOverlay.classList.remove("controls-idle"); persistProgress(); });
  videoEl.addEventListener("waiting", () => { if (state.player.active) showPlayerLoading("Almacenando en búfer..."); });
  videoEl.addEventListener("canplay", hidePlayerLoading);
  videoEl.addEventListener("timeupdate", () => { updateSeekUI(); persistProgress(); });
  videoEl.addEventListener("ended", () => {
    if (state.player.epIndex >= 0 && state.player.epIndex < state.player.episodes.length - 1) {
      startEpisodePlayback(state.player.item, state.player.episodes, state.player.epIndex + 1, 0, state.player.seasons);
    }
  });
  videoEl.addEventListener("error", () => {
    if (!state.player.active || state.player.usingHls) return;
    showPlayerError("No se pudo reproducir el video en este navegador. Probá otra resolución o calidad.");
  });

  // UI Listeners
  $("brand-btn").onclick = () => navigateToView("home");
  if ($("brand-btn-mobile")) $("brand-btn-mobile").onclick = () => navigateToView("home");
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.onclick = () => navigateToView(btn.dataset.view);
  });

  $("search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    runSearch($("search-input").value, 1, true);
  });

  loadMoreBtn.onclick = () => {
    if (state.view === "search") runSearch(state.searchQuery, state.searchPage + 1, false);
    else if (state.view === "explore") fetchExplore(state.exploreKey, state.explorePage + 1, false);
    else if (state.view === "catalogs") {
      const entry = getActiveCatalogEntry();
      fetchCatalogPage((entry ? entry.page : 1) + 1, false);
    }
  };

  $("detail-backdrop").onclick = closeDetail;
  $("detail-close").onclick = closeDetail;
  $("player-close").onclick = closePlayer;

  playerEpsToggle.onclick = () => playerEpsDrawer.classList.toggle("hidden");
  $("player-eps-close").onclick = () => playerEpsDrawer.classList.add("hidden");

  btnPlayPause.onclick = () => {
    if (videoEl.paused) videoEl.play().catch(() => {});
    else videoEl.pause();
  };
  $("btn-back-15").onclick = () => seekTo(getRealCurrentTime() - 15);
  $("btn-fwd-15").onclick = () => seekTo(getRealCurrentTime() + 15);
  btnNextEp.onclick = () => {
    if (state.player.epIndex >= 0 && state.player.epIndex < state.player.episodes.length - 1) {
      startEpisodePlayback(state.player.item, state.player.episodes, state.player.epIndex + 1, 0, state.player.seasons);
    }
  };

  btnMute.onclick = () => {
    videoEl.muted = !videoEl.muted;
    btnMuteIcon.textContent = videoEl.muted ? "volume_off" : "volume_up";
  };
  volSlider.addEventListener("input", () => {
    videoEl.volume = Number(volSlider.value);
    videoEl.muted = videoEl.volume === 0;
    btnMuteIcon.textContent = videoEl.muted ? "volume_off" : "volume_up";
    syncSliderFill(volSlider);
  });
  syncSliderFill(volSlider);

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
    startStreamPlayback(getRealCurrentTime());
  });
  audioSelect.addEventListener("change", () => {
    state.player.audioIndex = parseInt(audioSelect.value, 10) || 0;
    startStreamPlayback(getRealCurrentTime());
  });
  qualitySelect.addEventListener("change", () => {
    const tIdx = parseInt(qualitySelect.value, 10) || 0;
    openAndResolve(state.player.contentId, state.player.seriesId, playerTitleEl.textContent, playerSubEl.textContent, state.player.duration, getRealCurrentTime(), tIdx);
  });
  subSelect.addEventListener("change", () => {
    state.player.subIndex = parseInt(subSelect.value, 10);
    attachSubtitles(state.player.seekOffset);
  });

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
      if (state.player.active) closePlayer();
      else if (!castModal.classList.contains("hidden")) closeCastModal();
      else if (!detailModal.classList.contains("hidden")) closeDetail();
    } else if (state.player.active) {
      pokePlayerControls();
      if (e.key === " ") { e.preventDefault(); btnPlayPause.click(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); seekTo(getRealCurrentTime() + 15); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); seekTo(getRealCurrentTime() - 15); }
      else if (e.key === "f" || e.key === "F") { $("btn-fullscreen").click(); }
      else if (e.key === "m" || e.key === "M") { btnMute.click(); }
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

  async function quickCastItem(item) {
    const prog = getItemProgress(item.id);
    if (isSeriesItem(item)) {
      const det = await fetchDetailCached(item.id);
      const eps = (det && det.episodes) || [];
      const seasons = cleanSeasonsList(det && det.seasons);
      if (eps.length) {
        let epIdx = 0;
        let startSec = 0;
        if (prog && prog.epId) {
          const found = eps.findIndex((e) => e.id === prog.epId);
          if (found >= 0) { epIdx = found; startSec = prog.position || 0; }
        }
        const ep = eps[epIdx];
        const rich = Object.assign({}, item, det.item || {});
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
        });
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
    });
  }

  function requestCastPayload(payload) {
    state.cast.pendingPayload = payload;
    openCastModal(`Elegí en qué TV reproducir "${payload.title}"`);
  }

  function closeCastModal() {
    castModal.classList.add("hidden");
    state.cast.pendingPayload = null;
  }

  async function openCastModal(subtitleText) {
    castModalSub.textContent = subtitleText || "Detección automática en tu red Wi-Fi (Google TV, Samsung y Roku)";
    castModal.classList.remove("hidden");
    await scanCastDevices(false);
  }

  async function scanCastDevices(forceRefresh = true) {
    castScanBtn.disabled = true;
    castScanProgress.classList.remove("hidden");
    if (!state.cast.devices.length) {
      castDevicesList.innerHTML = '<div style="padding:20px;text-align:center;color:var(--md-on-surface-variant);">Buscando televisores Google TV, Samsung y Roku en tu red...</div>';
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
      castDevicesList.innerHTML = `<div style="padding:16px;color:var(--md-error);">Error buscando TVs: ${esc(e.message)}</div>`;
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
        <div class="empty-state" style="padding:28px 20px;">
          <span class="ms" style="font-size:36px;margin-bottom:8px;opacity:0.7;">tv_off</span>
          <div>No se encontraron TVs encendidas en tu Wi-Fi.</div>
          <div style="font-size:0.8rem;margin-top:6px;">Encendé tu Google TV, Samsung Smart TV o Roku en la misma red y tocá <strong>Buscar</strong>.</div>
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
            ? ' · <span style="color:var(--md-success);font-weight:600;">Media Assistant listo</span>'
            : dev.needsMediaAssistant
              ? ' · <span style="color:var(--md-gold);">Requiere app Media Assistant</span>'
              : "")
        : "";

      row.innerHTML = `
        <div class="cast-device-main">
          <div class="cast-device-top">
            <span class="cast-device-name">${esc(dev.name)}</span>
            <span class="md-tv-chip ${esc(dev.type)}"><span class="ms">${iconName}</span>${typeLabel}</span>
          </div>
          <div class="cast-device-meta">${esc(dev.model || typeLabel)} · ${esc(dev.host)}${rokuExtra}</div>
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
    showToast(`Preparando transmisión para ${device.name}...`);
    try {
      const r = await fetch("/api/cast/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: device.host,
          port: device.port,
          type: device.type,
          dmrPath: device.dmrPath || "",
          deviceName: device.name,
          contentId: payload.contentId,
          seriesId: payload.seriesId || "",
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
        }),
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
    const isReload = isStop || action === "nextEpisode" || action === "prevEpisode" || action === "audio" || action === "quality";
    const nonce = isReload ? ++state.cast.opNonce : state.cast.opNonce;
    if (isStop) {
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
      if (r && r.cancelled) return;
      if (r && r.status) updateCastDock(r.status);
      else if (r && !r.ok) showToast(r.error || "Error controlando TV");
    } catch (e) {
      if (nonce !== state.cast.opNonce) return;
      showToast("Error controlando TV: " + e.message);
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

    dockDeviceText.textContent = `${brand} · ${dev.name || dev.host}`;
    dockTitle.textContent = status.title || "Reproduciendo en TV";
    dockSub.textContent = [status.subtitle, status.upNextStatus || stateTxt, status.modeLabel, status.error].filter(Boolean).join(" · ");

    miniTitle.textContent = status.title || "Reproduciendo";
    miniSub.textContent = [status.subtitle, dev.name || brand].filter(Boolean).join(" · ");

    const paused = status.playerState === "PAUSED";
    dockPlayIcon.textContent = paused ? "play_arrow" : "pause";
    miniPlayIcon.textContent = paused ? "play_arrow" : "pause";
    if (miniEq) miniEq.classList.toggle("paused", paused || status.playerState === "BUFFERING");

    const isSeries = !!status.isSeries;
    dockPrevEp.classList.toggle("hidden", !status.hasPrevEpisode);
    dockNextEp.classList.toggle("hidden", !status.hasNextEpisode);
    miniNextEp.classList.toggle("hidden", !status.hasNextEpisode);
    if (status.nextEpisodeTitle) {
      dockNextEp.title = `Siguiente: ${status.nextEpisodeTitle}`;
      miniNextEp.title = `Siguiente: ${status.nextEpisodeTitle}`;
      dockUpNextBadge.textContent = `Siguiente: ${status.nextEpisodeTitle}`;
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
    dockTimeCur.textContent = formatTime(cur);
    dockTimeTot.textContent = status.duration > 0 ? formatTime(status.duration) : "--:--";
    if (!state.cast.seekingDrag) {
      dockSeek.max = String(Math.max(1, tot));
      dockSeek.value = String(Math.min(tot, cur));
      syncSliderFill(dockSeek);
    }
    if (miniProgressFill) {
      const pct = status.duration > 0 ? Math.min(100, Math.round((cur / status.duration) * 100)) : 0;
      miniProgressFill.style.width = pct + "%";
    }
    if (typeof status.volume === "number" && !isNaN(status.volume)) {
      dockVol.value = String(status.volume);
      syncSliderFill(dockVol);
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
    }, 2800);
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
    const payload = {
      contentId: p.contentId,
      seriesId: p.seriesId || "",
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
    closePlayer();
    requestCastPayload(payload);
  };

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

  $("dock-back-15").onclick = () => {
    const cur = (state.cast.status && state.cast.status.currentTime) || 0;
    sendCastControl("seek", Math.max(0, cur - 15));
  };
  $("dock-fwd-15").onclick = () => {
    const cur = (state.cast.status && state.cast.status.currentTime) || 0;
    sendCastControl("seek", cur + 15);
  };
  $("dock-stop").onclick = () => sendCastControl("stop");

  dockSeek.addEventListener("input", () => {
    state.cast.seekingDrag = true;
    dockTimeCur.textContent = formatTime(Number(dockSeek.value));
    syncSliderFill(dockSeek);
  });
  dockSeek.addEventListener("change", () => {
    state.cast.seekingDrag = false;
    sendCastControl("seek", Number(dockSeek.value));
  });
  dockVol.addEventListener("input", () => syncSliderFill(dockVol));
  dockVol.addEventListener("change", () => sendCastControl("volume", Number(dockVol.value)));
  syncSliderFill(dockVol);
  syncSliderFill(dockSeek);
  dockResSelect.addEventListener("change", () => sendCastControl("quality", parseInt(dockResSelect.value, 10) || 0));
  dockAudioSelect.addEventListener("change", () => sendCastControl("audio", parseInt(dockAudioSelect.value, 10)));
  dockSubSelect.addEventListener("change", () => sendCastControl("subtitle", parseInt(dockSubSelect.value, 10)));

  // Inicio: sincronizar estado LAN y cargar portada
  hydrateUserStateFromServer().finally(() => loadRootView("home"));
})();
