/* ==========================================================================
   VOICE OF CORUSCANT — ГОЛОС КОРУСАНТА (v4 Live HoloNet Engine)
   Реалтайм-синхронизация (WebSocket + WSS MQTT + BroadcastChannel),
   8 эталонных выпусков, История изменений в стиле Google Docs с Diff,
   Регистрация пользователей, Живой чат, Обсуждения, Ctrl+V фото и Видео.
   ========================================================================== */
(function () {
  "use strict";

  const APP_BUILD = "20261231-contested-121";
  window.VocBuildGuard?.loaded(APP_BUILD);
  if (window.VocBuildGuard && window.VocBuildGuard.build !== APP_BUILD) return;
  const Portal = window.VocPortal;
  const Profile = window.VocProfile;
  function access() {
    if (CLOUD_ENABLED) return window.VocAccess ? window.VocAccess.permissions(currentUser) : {edit:Boolean(currentUser?.isAdmin),settings:Boolean(currentUser?.isAdmin),moderate:Boolean(currentUser?.isAdmin)};
    return {edit:isAdminUnlocked,settings:isAdminUnlocked,moderate:isAdminUnlocked,manageRoles:false};
  }
  function canChangeSettings() { return isEditing && access().settings; }
  function openStaffManager() {
    if(!CLOUD_ENABLED||!window.VocStaffManager||!cloudClient)return;
    window.VocStaffManager({client:()=>cloudClient,user:()=>currentUser,openModal:openUtilityModal})();
  }


  const CHANNEL_NS = "voc_holonet_v4_republic_2026_12";
  const ADMIN_SALT = "voc_var_holonet_2026::";
  const USER_SALT = "voc_usr_2026::";
  const DEFAULT_PIN_HASH = "sha256:8933892abf5d025b3b24fc71c36a0a11f1ed8d67658bfbd14675cd791ddefe4d";

  const LS_KEYS = {
    STATE: "voc_state_v4_2026",
    ACCOUNTS: "voc_accounts_v4_2026",
    CURRENT_USER: "voc_current_user_v4_2026",
    CHAT: "voc_chat_v4_2026",
    CHAT_DEL: "voc_chat_del_v4_2026",
    DISCUSSIONS: "voc_disc_v4_2026",
    DISC_DEL: "voc_disc_del_v4_2026",
    VISITS: "voc_visits_v4_2026",
    REVISIONS: "voc_revisions_v4_2026",
    VOTES: "voc_votes_v4_2026",
    VISITOR_ID: "voc_visitor_uid_v4",
    ADMIN_UNLOCKED: "voc_admin_session_v4"
  };

  const MQTT_BROKERS = [
    "wss://broker.emqx.io:8084/mqtt",
    "wss://broker.hivemq.com:8884/mqtt",
    "wss://test.mosquitto.org:8081"
  ];

  // Постоянный сервер задаётся в sync-config.js; адреса временных preview здесь недопустимы.
  const RELAY_WS_URL = (window.VOC_SYNC_CONFIG || {}).relayUrl || "";
  const CLOUD_CONFIG = (window.VOC_SYNC_CONFIG || {}).supabase || {};
  const CLOUD_ENABLED = Boolean(CLOUD_CONFIG.url || CLOUD_CONFIG.publishableKey);
  const AUTHORITATIVE_SYNC = Boolean(CLOUD_ENABLED || RELAY_WS_URL || (window.VOC_SYNC_CONFIG || {}).authoritative);

  const MQTT_SAFE_CHUNK_CHARS = 5500;
  const MQTT_SAFE_PACKET_CHARS = 7000;

  const ARCHIVE_PAGE_SIZE = 5;
  const PRESENCE_TTL_MS = 38000;
  const HEARTBEAT_MS = 12000;

  /* ------------------------------------------------------------------------
     ЧИСТЫЙ JS SHA-256 (РАБОТАЕТ ВЕЗДЕ, ВКЛЮЧАЯ HTTP И HTTPS)
     ------------------------------------------------------------------------ */
  function sha256Hex(asciiInput) {
    const utf8 = unescape(encodeURIComponent(String(asciiInput)));
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    const H = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];

    const l = utf8.length;
    const bitLenHi = Math.floor((l * 8) / 0x100000000);
    const bitLenLo = (l * 8) >>> 0;
    const totalWords = (((l + 9 + 63) >> 6) << 4);
    const words = new Int32Array(totalWords);

    for (let i = 0; i < l; i++) {
      words[i >> 2] |= (utf8.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
    }
    words[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
    words[totalWords - 2] = bitLenHi;
    words[totalWords - 1] = bitLenLo;

    const W = new Int32Array(64);
    const rotr = (n, x) => (x >>> n) | (x << (32 - n));

    for (let offset = 0; offset < totalWords; offset += 16) {
      for (let i = 0; i < 16; i++) W[i] = words[offset + i];
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(7, W[i - 15]) ^ rotr(18, W[i - 15]) ^ (W[i - 15] >>> 3);
        const s1 = rotr(17, W[i - 2]) ^ rotr(19, W[i - 2]) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }

      let a = H[0], b = H[1], c = H[2], d = H[3];
      let e = H[4], f = H[5], g = H[6], h = H[7];

      for (let i = 0; i < 64; i++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + W[i]) | 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;

        h = g; g = f; f = e;
        e = (d + temp1) | 0;
        d = c; c = b; b = a;
        a = (temp1 + temp2) | 0;
      }

      H[0] = (H[0] + a) | 0;
      H[1] = (H[1] + b) | 0;
      H[2] = (H[2] + c) | 0;
      H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0;
      H[5] = (H[5] + f) | 0;
      H[6] = (H[6] + g) | 0;
      H[7] = (H[7] + h) | 0;
    }

    return Array.from(H)
      .map((v) => (v >>> 0).toString(16).padStart(8, "0"))
      .join("");
  }

  function hashAdminKey(raw) {
    return "sha256:" + sha256Hex(ADMIN_SALT + String(raw || "").trim());
  }

  function hashUserPassword(raw) {
    return "sha256:" + sha256Hex(USER_SALT + String(raw || ""));
  }

  /* ------------------------------------------------------------------------
     УТИЛИТЫ И ФОРМАТИРОВАНИЕ КОРУСАНТСКОГО ВРЕМЕНИ (CRS)
     ------------------------------------------------------------------------ */
  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function uid(prefix) {
    return (prefix || "id") + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function stripHtml(html) {
    const tmp = document.createElement("template");
    tmp.innerHTML = String(html || "");
    return (tmp.content.textContent || "").trim();
  }

  function sanitizeRichParagraph(html) {
    const wrap = document.createElement("template");
    wrap.innerHTML = String(html || "");
    const allowedClasses = new Set(["hl-prefix", "hl-gold", "hl-green", "hl-red", "hl-cyan", "hl-orange", "hl-purple", "hl-pink", "hl-white", "hl-silver", "hl-lime", "hl-teal", "hl-default", "text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl"]);

    function cleanNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return escapeHtml(node.nodeValue);
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      const tag = node.tagName.toLowerCase();
      let inner = "";
      node.childNodes.forEach((ch) => {
        inner += cleanNode(ch);
      });
      if (tag === "a") {
        try {
          const source = new URL(node.getAttribute("href"));
          if (source.protocol === "https:" && !source.username && !source.password && !source.port &&
              ((["starwars.fandom.com", "commons.wikimedia.org"].includes(source.hostname) &&
                /^\/wiki\/File(?::|%3a).+/i.test(source.pathname)) ||
               (source.hostname === "www.starwars.com" && !source.search && !source.hash &&
                (/^\/databank\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source.pathname) ||
                 ["/series/clone-wars/evil-plans-episode-gallery", "/series/clone-wars/heroes-on-both-sides-concept-art-gallery", "/series/clone-wars/evil-plans-concept-art-gallery", "/series/clone-wars/the-mandalore-plot-episode-gallery", "/series/clone-wars/sphere-of-influence-episode-gallery", "/series/clone-wars/heroes-on-both-sides-episode-gallery", "/series/clone-wars/bounty-hunters-episode-gallery", "/series/clone-wars/innocents-of-ryloth-episode-gallery", "/series/clone-wars/bombad-jedi-episode-gallery", "/series/clone-wars/bounty-hunters-concept-art-gallery", "/series/clone-wars/the-mandalore-plot-concept-art-gallery", "/series/clone-wars/assassin-concept-art-gallery", "/series/clone-wars/senate-murders-episode-gallery", "/series/clone-wars/corruption-concept-art-gallery", "/series/clone-wars/jedi-crash-concept-art-gallery", "/series/clone-wars/blue-shadow-virus-episode-gallery", "/series/clone-wars/corruption-episode-gallery", "/series/clone-wars/the-academy-episode-gallery", "/series/clone-wars/trespass-episode-gallery", "/series/clone-wars/pursuit-of-peace-episode-gallery", "/series/clone-wars/senate-spy-episode-gallery", "/series/clone-wars/senate-spy-concept-art-gallery", "/series/clone-wars/water-war-episode-gallery", "/series/clone-wars/liberty-on-ryloth-episode-gallery", "/series/clone-wars/water-war-concept-art-gallery", "/series/clone-wars/landing-at-point-rain-concept-art-gallery", "/series/clone-wars/supply-lines-episode-gallery", "/series/clone-wars/duchess-of-mandalore-episode-gallery", "/series/clone-wars/supply-lines-concept-art-gallery", "/series/clone-wars/liberty-on-ryloth-concept-art-gallery", "/series/clone-wars/blue-shadow-virus-concept-art-gallery", "/series/clone-wars/bombad-jedi-concept-art-gallery", "/series/clone-wars/defenders-of-peace-concept-art-gallery", "/series/clone-wars/children-of-the-force-concept-art-gallery", "/series/clone-wars/hostage-crisis-concept-art-gallery", "/series/clone-wars/innocents-of-ryloth-concept-art-gallery"].includes(source.pathname))))) {
            return `<a href="${escapeHtml(source.href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
          }
        } catch (_) {}
        return inner;
      }
      if (tag === "br") return "<br>";
      if (tag === "b" || tag === "strong") return `<strong>${inner}</strong>`;
      if (tag === "i" || tag === "em") return `<em>${inner}</em>`;
      if (tag === "span") {
        const cls = Array.from(node.classList).filter((c) => allowedClasses.has(c)).join(" ");
        return cls ? `<span class="${cls}">${inner}</span>` : inner;
      }
      return inner;
    }

    let out = "";
    wrap.content.childNodes.forEach((n) => {
      out += cleanNode(n);
    });
    return out.trim();
  }

  const mskFullFormatter = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });

  const mskDateFormatter = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });

  const mskShortFormatter = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });

  function getMskParts(ts) {
    const d = new Date(ts || Date.now());
    const parts = {};
    mskFullFormatter.formatToParts(d).forEach((p) => {
      parts[p.type] = p.value;
    });
    return parts;
  }

  function formatMskClockHeader(ts) {
    const p = getMskParts(ts);
    return `${p.day}.${p.month}.${p.year} | ${p.hour}:${p.minute}:${p.second} CRS`;
  }

  function formatMskDateTime(ts) {
    if (!ts) return "—";
    const p = getMskParts(ts);
    return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}:${p.second} CRS`;
  }

  function formatMskDateOnly(ts) {
    if (!ts) return "";
    return mskDateFormatter.format(new Date(ts)) + " · CRS";
  }

  function formatMskShort(ts) {
    if (!ts) return "";
    return mskShortFormatter.format(new Date(ts)).replace(",", "") + " CRS";
  }

  function detectDeviceInfo() {
    const ua = navigator.userAgent || "";
    let browser = "Браузер";
    if (/Edg\//i.test(ua)) browser = "Edge";
    else if (/OPR\//i.test(ua)) browser = "Opera";
    else if (/YaBrowser/i.test(ua)) browser = "Яндекс";
    else if (/Chrome\//i.test(ua)) browser = "Chrome";
    else if (/Firefox\//i.test(ua)) browser = "Firefox";
    else if (/Safari\//i.test(ua)) browser = "Safari";

    let os = "Устройство";
    if (/Windows/i.test(ua)) os = "Windows";
    else if (/Android/i.test(ua)) os = "Android";
    else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
    else if (/Mac OS/i.test(ua)) os = "macOS";
    else if (/Linux/i.test(ua)) os = "Linux";
    return `${browser} · ${os}`;
  }

  function readLsJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeLsJson(key, val) {
    if (key === LS_KEYS.REVISIONS) { saveLocalRevisions(val); return; }
    // Cloud mode: the site copy lives in IndexedDB (instant next visit); localStorage stays free for
    // the outbox. The durable copy of unsent edits is the outbox itself, not this cache.
    if (key === LS_KEYS.STATE && CLOUD_ENABLED && window.VocStateCache) {
      window.VocStateCache.put(val);
      if (!lsStateCleared) { lsStateCleared = true; try { localStorage.removeItem(LS_KEYS.STATE); } catch (_) {} }
      return;
    }
    const text = JSON.stringify(val);
    try { localStorage.setItem(key, text); return; } catch (_) {}
    // Storage full: the local edit history is the big, optional part — drop its stored copy and retry.
    freeLocalStorage();
    try { localStorage.setItem(key, text); } catch (_) {}
  }
  // Local «История» keeps full snapshots; storing 40 of them filled the browser storage and then
  // blocked publications. Keep the newest snapshots that fit a modest budget; memory keeps all 40.
  const LOCAL_REVISIONS_BUDGET = 1200000;
  function saveLocalRevisions(list) {
    let keep = Array.isArray(list) ? list : [];
    while (keep.length) {
      const text = JSON.stringify(keep);
      if (text.length <= LOCAL_REVISIONS_BUDGET || keep.length === 1) {
        if (text.length > LOCAL_REVISIONS_BUDGET * 2) break;
        try { localStorage.setItem(LS_KEYS.REVISIONS, text); return; } catch (_) {}
      }
      keep = keep.slice(0, Math.floor(keep.length / 2));
    }
    try { localStorage.removeItem(LS_KEYS.REVISIONS); } catch (_) {}
  }
  let lsStateCleared = false;
  function freeLocalStorage() {
    try { localStorage.removeItem(LS_KEYS.REVISIONS); } catch (_) {}
  }

  function mergeById(existingArr, incomingArr, maxItems, sortAsc) {
    const map = new Map();
    (existingArr || []).forEach((item) => {
      if (item && item.id) map.set(item.id, item);
    });
    (incomingArr || []).forEach((item) => {
      if (item && item.id) {
        const prev = map.get(item.id);
        map.set(item.id, prev ? Object.assign({}, prev, item) : item);
      }
    });
    const list = Array.from(map.values()).sort((a, b) =>
      sortAsc ? (a.ts || 0) - (b.ts || 0) : (b.ts || 0) - (a.ts || 0)
    );
    return sortAsc ? list.slice(-maxItems) : list.slice(0, maxItems);
  }

  /* ------------------------------------------------------------------------
     СОСТОЯНИЕ ПРИЛОЖЕНИЯ
     ------------------------------------------------------------------------ */
  let canonicalDefaultState = null;
  let state = null;

  let visitorId = localStorage.getItem(LS_KEYS.VISITOR_ID);
  if (!visitorId) {
    visitorId = "u_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
    try { localStorage.setItem(LS_KEYS.VISITOR_ID, visitorId); } catch (_) {}
  }
  const sessionId = uid("sess");
  const visitId = uid("vis");
  const sessionStartedAt = Date.now();
  const deviceLabel = detectDeviceInfo();

  let accounts = readLsJson(LS_KEYS.ACCOUNTS, {});
  let currentUser = readLsJson(LS_KEYS.CURRENT_USER, null);
  let chatMessages = readLsJson(LS_KEYS.CHAT, []);
  let deletedChatIds = readLsJson(LS_KEYS.CHAT_DEL, {});
  let discussionComments = readLsJson(LS_KEYS.DISCUSSIONS, []);
  let deletedDiscIds = readLsJson(LS_KEYS.DISC_DEL, {});
  let visitLog = readLsJson(LS_KEYS.VISITS, []);
  let revisions = readLsJson(LS_KEYS.REVISIONS, []);
  // Give back space taken by an oversized history from older builds before anything is published.
  try { if ((localStorage.getItem(LS_KEYS.REVISIONS) || '').length > LOCAL_REVISIONS_BUDGET) saveLocalRevisions(revisions); } catch (_) {}
  let pollVotes = CLOUD_ENABLED ? {} : readLsJson(LS_KEYS.VOTES, {});
  let pendingPollVotes = {};
  const publicProfiles = Object.create(null);
  let profileDirectoryVersion=0, lastProfilesRevision=-1, profileRetryAt=0;
  let profileRefreshRunning=false, profileRefreshAgain=false;
  let achievementsOwnTask=0,achievementsPublicTask=0;
  let characterRows=[],characterBusy=false,characterUiTask=0;
  let profileDraftAvatar='', profileAvatarTask=0, profileSaving=false, profilePreparing=false, profileSaveTask=0;
  let lastCloudRevision = null;
  let legacyPollCleanupNeeded = false;
  let legacyPollCleanupAttempted = false;

  let isAdminUnlocked = !CLOUD_ENABLED && sessionStorage.getItem(LS_KEYS.ADMIN_UNLOCKED) === "1";
  let isEditing = false;

  let viewMode = "home"; // home | section | article | archive
  let currentNavId = "main";
  const expandedSectionIds = new Set();
  let lastNavRevealPath = "";
  let currentArticleId = "post-1";
  let lastLeadPostId = null;
  let lastBroadcastSeq = 0;
  let hasReceivedLiveState = false;
  let archivePage = 1;
  let sectionPage = 1;
  const summaryScrollPositions = {bulletin:0,normal:0};
  let summaryCarouselCleanup = () => {};
  let currentTopicId = "topic-main";
  let discussionDeleteBusy=false,discussionDeleteTask=0;
  let selectedRevisionId = null;
  let savedSelectionRange = null;

  const undoStack = [];
  const redoStack = [];
  let undoCaptureBase = null;
  let commitDebounceTimer = null;
  let liveDebounceTimer = null;

  const presenceMap = new Map();
  const seenMsgIds = new Set();

  let wsClient = null;
  let wsConnected = false;
  let apiSupported = Boolean(getRelayWsUrl()) || !window.location.hostname.endsWith(".github.io");
  const syncApiUrl = getRelayWsUrl() ? new URL("/api/sync", getRelayWsUrl().replace(/^wss:/, "https:")).href : "/api/sync";
  let apiConnected = false;
  let apiFailStreak = 0;
  let apiSyncInFlight = false;
  let apiFlushTimer = null;
  const pendingApiEvents = readLsJson("voc_outbox_v1", []);
  const wireReceiver = window.VocSyncWire.receiver();
  const apiSyncMeta = {
    stateTs: 0,
    accTs: 0,
    chatTs: 0,
    discTs: 0,
    revTs: 0,
    visitTs: 0,
    voteTs: 0
  };
  const mqttClients = [];
  const stateChunkBuffers = {};
  let lastPublishedStateChunks = 0;
  let peerHelloReplyTimer = null;
  let bcChannel = null;

  let cloudClient = null;
  let workflowUI = null,socialUI=null,goloUI=null,readerUI=null,readerRefreshAt=0;
  let cloudLive = null;
  let cloudPresenceReady = false;
  let cloudStateSignature = "";

  let activePasteHandler = null;
  let pendingFileCallback = null;
  let pendingVideoFileCallback = null;

  /* ------------------------------------------------------------------------
     НОРМАЛИЗАЦИЯ STATE И ПРОВЕРКА ДОСТУПА / БЛОКИРОВОК
     ------------------------------------------------------------------------ */
  function normalizeState(raw) {
    const s = deepClone(raw || canonicalDefaultState || {});
    s.version = Math.max(4, Number(s.version) || 4);
    s.pinHash = s.pinHash || DEFAULT_PIN_HASH;
    s.siteTitle = s.siteTitle || "VOICE OF CORUSCANT";
    s.siteSubtitle = s.siteSubtitle || "ГОЛОС КОРУСАНТА | ОФИЦИАЛЬНЫЙ КАНАЛ ПРЕСС-СЛУЖБЫ РЕСПУБЛИКИ";
    s.articles = s.articles || {};
    if (!Array.isArray(s.postOrder) || !s.postOrder.length) {
      s.postOrder = Object.keys(s.articles).sort(
        (a, b) => ((s.articles[b] && s.articles[b].createdAt) || 0) - ((s.articles[a] && s.articles[a].createdAt) || 0)
      );
    }
    s.postOrder = s.postOrder.filter((id) => Boolean(s.articles[id]));
    Object.keys(s.articles).forEach((id) => {
      if (!s.postOrder.includes(id)) s.postOrder.push(id);
      const art = s.articles[id];
      art.paragraphs = Array.isArray(art.paragraphs) ? art.paragraphs : [];
      art.inlineImages = Array.isArray(art.inlineImages) ? art.inlineImages : [];
      art.videos = Array.isArray(art.videos) ? art.videos : [];
      art.docs = Array.isArray(art.docs) ? art.docs : [];
      art.bannerStyle = Object.assign(
        { saturate: 45, brightness: 94, contrast: 104, posY: 36 },
        art.bannerStyle || {}
      );
    });
    if (!s.activeArticleId || !s.articles[s.activeArticleId]) {
      s.activeArticleId = s.postOrder[0] || "post-1";
    }
    s.navItems = [
      {id: "main", label: "ГЛАВНАЯ", mode: "featured"},
      ...Portal.sections(s).map(({depth, ...item}) => ({...item, mode: "section"})),
      {id: "archive", label: "АРХИВ", mode: "archive"}
    ];
    s.sectionsVersion = 1;
    if (s.poll) s.poll.baseLeft = s.poll.baseRight = 0;
    const usedPollIds = new Set();
    Object.entries(s.articles).forEach(([id, art]) => {
      art.id = id;
      art.sectionId = Portal.sectionOf(s, art);
      if(art.pollDisabled){art.issuePoll=null;return;}
      if (!art.issuePoll) art.issuePoll = Portal.poll(s, art);
      // Old fallback polls sometimes reused the global id across unrelated articles.
      if (!art.issuePoll.id || usedPollIds.has(art.issuePoll.id)) {
        art.issuePoll.id = "poll-article-" + id;
      }
      usedPollIds.add(art.issuePoll.id);
      art.issuePoll.baseLeft = art.issuePoll.baseRight = 0;
    });
    s.bannedUsers = s.bannedUsers || {};
    if (!Array.isArray(s.discussionTopics) || !s.discussionTopics.length) {
      if(CLOUD_ENABLED){s.discussionTopics=[];return s;}
      s.discussionTopics = [
        {
          id: "topic-main",
          title: "Обсуждение событий на Корусанте и заявлений «Ген'Дай»",
          author: "Пресс-служба Республики",
          isEditor: true,
          createdAt: 1764850000000
        }
      ];
    }
    return s;
  }

  function isCurrentUserBanned() {
    if (!state || !state.bannedUsers) return false;
    if (CLOUD_ENABLED ? access().settings : isAdminUnlocked) return false;
    if (state.bannedUsers[visitorId]) return true;
    if (currentUser && currentUser.key && state.bannedUsers["acc:" + currentUser.key.toLowerCase()]) {
      return true;
    }
    return false;
  }

  function isSenderBanned(senderId, accountKey) {
    if (!state || !state.bannedUsers) return false;
    if (senderId && state.bannedUsers[senderId]) return true;
    if (accountKey && state.bannedUsers["acc:" + String(accountKey).toLowerCase()]) return true;
    return false;
  }

  function canEditWithoutPin() {
    if (CLOUD_ENABLED) return false;
    return Boolean(state && state.allowGuestEdit && currentUser && !isCurrentUserBanned());
  }

  function getActorDisplayName() {
    if (currentUser && currentUser.username) return currentUser.username;
    if (isAdminUnlocked) return "Пресс-служба Республики";
    return "Гость-" + visitorId.slice(-4).toUpperCase();
  }

  function getActorRoleLabel() {
    if (isAdminUnlocked) return "Администратор";
    if (currentUser && currentUser.role) return currentUser.role;
    return "Читатель";
  }

  function getCurrentArticle() {
    if (!state || !state.articles) return null;
    if (!state.articles[currentArticleId]) {
      currentArticleId = state.postOrder[0] || Object.keys(state.articles)[0];
    }
    return state.articles[currentArticleId] || null;
  }

  /* ------------------------------------------------------------------------
     ЧАСЫ CRS В ШАПКЕ
     ------------------------------------------------------------------------ */
  function startMoscowClock() {
    const el = document.getElementById("mskClock");
    const tick = () => {
      if (el) el.textContent = formatMskClockHeader(Date.now());
      if (state && tickerRenderedDay && tickerRenderedDay !== formatMskDateOnly(Date.now())) {
        renderTicker();
        if(viewMode==='home'){renderPortal();renderSidebar(true);}
      }
    };
    tick();
    setInterval(tick, 1000);
  }

  /* ------------------------------------------------------------------------
     УВЕДОМЛЕНИЯ (TOAST)
     ------------------------------------------------------------------------ */
  let toastTimer = null;
  function showToast(text) {
    const box = document.getElementById("liveBroadcastToast");
    const lbl = document.getElementById("liveBroadcastText");
    if (!box || !lbl) return;
    lbl.textContent = text;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      box.hidden = true;
    }, 2800);
  }

  /* ------------------------------------------------------------------------
     СЕТЕВАЯ СИНХРОНИЗАЦИЯ (WEBSOCKET + WSS MQTT + BROADCASTCHANNEL)
     ------------------------------------------------------------------------ */
  function markPacketSeen(msgId) {
    if (!msgId) return false;
    if (seenMsgIds.has(msgId)) return true;
    seenMsgIds.add(msgId);
    if (seenMsgIds.size > 600) {
      const first = seenMsgIds.values().next().value;
      seenMsgIds.delete(first);
    }
    return false;
  }

  function filterOutTombstones(arr, tombstones) {
    const dead = tombstones || {};
    return (arr || []).filter((it) => it && it.id && !dead[it.id]);
  }

  function applyIncomingLiveState(nextRawState, showCommitToast, authoritative) {
    if (!nextRawState || !nextRawState.articles || Number(nextRawState.version || 0) < 4) return false;
    const prevUpdatedAt = (state && Number(state.updatedAt)) || 0;
    const incomingUpdatedAt = Number(nextRawState.updatedAt) || 0;
    if (!authoritative && state && incomingUpdatedAt > 0 && incomingUpdatedAt < prevUpdatedAt) {
      return false;
    }

    const previousBroadcastRequest = state?.broadcastRequestId;
    const canInterruptForBroadcast = hasReceivedLiveState;
    hasReceivedLiveState = true;
    const nextNormalized = normalizeState(nextRawState);
    const newLeadId = nextNormalized.postOrder[0] || "post-1";
    const newBcastSeq = Number(nextNormalized.broadcastSeq) || 0;

    state = nextNormalized;
    writeLsJson(LS_KEYS.STATE, state);

    // Update the front page without taking readers away from an article or section.
    if (!isEditing && canInterruptForBroadcast && nextNormalized.broadcastRequestId && nextNormalized.broadcastRequestId !== previousBroadcastRequest && state.articles[state.activeArticleId]) {
      currentArticleId = state.activeArticleId;
      currentNavId = "";
      viewMode = "article";
      showToast("Редакция включила специальный выпуск");
    } else if (!isEditing && viewMode === "home") {
      currentArticleId = Portal.latest(state)[0] || newLeadId;
      if (lastLeadPostId && newLeadId !== lastLeadPostId) showToast("Опубликована новая новость");
    } else if (showCommitToast && incomingUpdatedAt > prevUpdatedAt) {
      showToast("Новости обновлены");
    }

    lastLeadPostId = newLeadId;
    lastBroadcastSeq = Math.max(lastBroadcastSeq, newBcastSeq);
    renderAll(true);
    return true;
  }

  function publishRawToMqtt(subtopic, rawStr, retain, skipClient) {
    const topic = `${CHANNEL_NS}/${subtopic}`;
    mqttClients.forEach((cli) => {
      if (cli && cli.connected && cli !== skipClient) {
        try {
          cli.publish(topic, rawStr, { qos: 1, retain: Boolean(retain) });
        } catch (_) {}
      }
    });
  }

  function publishMqttSafe(subtopic, packetObj, retain, skipClient) {
    if (!packetObj) return;
    const frames = window.VocSyncWire.frame(packetObj);
    // QoS 1: a transient disconnect must not silently drop a chat message or a photo chunk.
    frames.forEach((raw, idx) => publishRawToMqtt(`${subtopic || "events"}/${idx}`, raw, retain, skipClient));
  }

  function publishChunkedStateMqtt(stateObj, isCommit) {
    if (!stateObj || !stateObj.articles) return;
    publishMqttSafe(isCommit ? "state_wire" : "live_wire", {
      type: isCommit ? "state_commit" : "state_live",
      msgId: "state_" + window.VocSyncWire.digest(JSON.stringify(stateObj)) + (isCommit ? "c" : "l"),
      senderSession: sessionId,
      state: stateObj
    }, Boolean(isCommit));
  }

  function publishChatSnapshotMqtt() {
    publishMqttSafe("chat_wire", { type: "chat_snapshot", msgId: uid("sn"), senderSession: sessionId,
      chat: chatMessages, deletedChatIds }, true);
  }

  function publishDiscSnapshotMqtt() {
    publishMqttSafe("disc_wire", { type: "disc_snapshot", msgId: uid("sn"), senderSession: sessionId,
      discussions: discussionComments, deletedDiscIds }, true);
  }

  function publishAccountsSnapshotMqtt() {
    publishMqttSafe("accounts_wire", { type: "accounts_sync", msgId: uid("sn"), senderSession: sessionId, accounts }, true);
  }

  function requestPeerSync() {
    if (AUTHORITATIVE_SYNC) return;
    publishMqttSafe("hello", {
      type: "peer_hello", msgId: uid("ph"), senderSession: sessionId,
      stateTs: (state && Number(state.updatedAt)) || 0,
      chatDigest: window.VocSyncWire.digest(JSON.stringify([chatMessages, deletedChatIds])),
      discDigest: window.VocSyncWire.digest(JSON.stringify([discussionComments, deletedDiscIds])),
      accDigest: window.VocSyncWire.digest(JSON.stringify(accounts))
    }, false);
  }

  function queueApiEvent(pkt) {
    if (!apiSupported) return;
    if (!pkt || pkt.type === "presence" || pkt.type === "peer_hello") return;
    if (pkt.type === "state_live" || pkt.type === "state_commit") {
      for (let i = pendingApiEvents.length - 1; i >= 0; i--) {
        if (pendingApiEvents[i].type === "state_live") {
          pendingApiEvents.splice(i, 1);
        }
      }
    }
    pendingApiEvents.push(deepClone(pkt));
    writeLsJson("voc_outbox_v1", pendingApiEvents);
    clearTimeout(apiFlushTimer);
    apiFlushTimer = setTimeout(() => {
      syncWithApiHub(false);
    }, 60);
  }

  function sendPacket(pkt, mqttSubtopic, retainMqtt) {
    if (CLOUD_ENABLED) {
      if (cloudClient) cloudClient.send(Object.assign({msgId: uid("cloud")}, pkt));
      return;
    }
    const packet = Object.assign({ msgId: uid("m"), senderSession: sessionId }, pkt);
    seenMsgIds.add(packet.msgId);

    // 1. HTTPS /api/sync (если поддерживается сервером — localhost / Node / Vercel)
    queueApiEvent(packet);

    // 2. Прямой WebSocket (если запущен Node server.js)
    if (wsClient && wsClient.readyState === WebSocket.OPEN) {
      try {
        wsClient.send(JSON.stringify(packet));
      } catch (_) {}
    }

    // 3. Соседние вкладки браузера
    if (bcChannel && !AUTHORITATIVE_SYNC) {
      try {
        bcChannel.postMessage(packet);
      } catch (_) {}
    }

    // 4. Best-effort MQTT резерв. Доступность публичных брокеров не гарантируется.
    if (!AUTHORITATIVE_SYNC) publishMqttSafe(mqttSubtopic || "events", packet, retainMqtt);

    if (AUTHORITATIVE_SYNC) return;
    if (pkt.type === "chat_msg" || pkt.type === "chat_delete") {
      publishChatSnapshotMqtt();
    } else if (pkt.type === "disc_msg" || pkt.type === "disc_delete") {
      publishDiscSnapshotMqtt();
    } else if (pkt.type === "account_register") {
      publishAccountsSnapshotMqtt();
    }
  }

  async function syncWithApiHub(forceSendHydrate, singleUrgentEvent) {
    if (CLOUD_ENABLED || !apiSupported) return null;
    if (location.protocol !== "http:" && location.protocol !== "https:") return null;
    if (apiSyncInFlight) return null;

    const batch = singleUrgentEvent ? [singleUrgentEvent] : pendingApiEvents.slice();
    if (forceSendHydrate && state) {
      batch.push({
        type: "hydrate",
        state,
        accounts,
        chat: chatMessages.slice(-90),
        deletedChatIds,
        discussions: discussionComments.slice(-120),
        deletedDiscIds,
        revisions: revisions.slice(0, 20)
      });
    }

    apiSyncInFlight = true;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const abortTimer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;

    try {
      const resp = await fetch(syncApiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          presence: buildMyPresenceObject(),
          since: Object.assign({}, apiSyncMeta),
          known: {
            stateTs: (state && Number(state.updatedAt)) || 0,
            accCount: Object.keys(accounts || {}).length,
            chatCount: chatMessages.length + Object.keys(deletedChatIds || {}).length,
            discCount: discussionComments.length + Object.keys(deletedDiscIds || {}).length
          },
          events: batch
        })
      });

      if (resp.status === 404 || resp.status === 405) {
        // Статический хостинг (например GitHub Pages) — отключаем опросы /api/sync, работает WSS-меш
        apiSupported = false;
        apiConnected = false;
        updateSyncIndicator();
        return null;
      }

      if (!resp.ok) {
        apiFailStreak += 1;
        apiConnected = false;
        updateSyncIndicator();
        return null;
      }

      const data = await resp.json();
      if (!data.ok) throw new Error("Sync was not acknowledged");
      const acknowledged = new Set(batch.map((event) => event.msgId).filter(Boolean));
      for (let i = pendingApiEvents.length - 1; i >= 0; i--) {
        if (acknowledged.has(pendingApiEvents[i].msgId)) pendingApiEvents.splice(i, 1);
      }
      writeLsJson("voc_outbox_v1", pendingApiEvents);
      apiFailStreak = 0;
      apiConnected = true;
      updateSyncIndicator();

      if (data.deletedChatIds && typeof data.deletedChatIds === "object") {
        Object.assign(deletedChatIds, data.deletedChatIds);
        writeLsJson(LS_KEYS.CHAT_DEL, deletedChatIds);
      }
      if (data.deletedDiscIds && typeof data.deletedDiscIds === "object") {
        Object.assign(deletedDiscIds, data.deletedDiscIds);
        writeLsJson(LS_KEYS.DISC_DEL, deletedDiscIds);
      }

      if (data.accounts && typeof data.accounts === "object") {
        accounts = Object.assign({}, accounts, data.accounts);
        writeLsJson(LS_KEYS.ACCOUNTS, accounts);
      }

      if (Array.isArray(data.chat)) {
        const merged = filterOutTombstones(mergeById(chatMessages, data.chat, 120, true), deletedChatIds);
        if (JSON.stringify(merged) !== JSON.stringify(chatMessages)) {
          chatMessages = merged;
          writeLsJson(LS_KEYS.CHAT, chatMessages);
          renderChat();
        }
      } else if (Object.keys(deletedChatIds).length) {
        const cleaned = filterOutTombstones(chatMessages, deletedChatIds);
        if (cleaned.length !== chatMessages.length) {
          chatMessages = cleaned;
          writeLsJson(LS_KEYS.CHAT, chatMessages);
          renderChat();
        }
      }

      if (Array.isArray(data.discussions)) {
        const mergedD = filterOutTombstones(mergeById(discussionComments, data.discussions, 160, true), deletedDiscIds);
        if (JSON.stringify(mergedD) !== JSON.stringify(discussionComments)) {
          discussionComments = mergedD;
          writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
          renderDiscussions();
        }
      }

      if (data.state && data.state.articles) {
        const hadPrevMeta = apiSyncMeta.stateTs > 0;
        applyIncomingLiveState(data.state, hadPrevMeta);
      }

      if (Array.isArray(data.revisions) && data.revisions.length) {
        revisions = mergeById(revisions, data.revisions, 40, false);
        writeLsJson(LS_KEYS.REVISIONS, revisions);
        if (!document.getElementById("historyModal").hidden) {
          renderHistoryModal();
        }
      }

      if (Array.isArray(data.visits)) {
        if (data.visitsClearedAt && data.visits.length === 0) {
          visitLog = [];
        } else {
          visitLog = mergeById(visitLog, data.visits, 120, false);
        }
        writeLsJson(LS_KEYS.VISITS, visitLog);
        renderAnalyticsModalIfOpen();
      }

      if (data.votes && typeof data.votes === "object") {
        Object.keys(data.votes).forEach((pid) => {
          pollVotes[pid] = Object.assign({}, pollVotes[pid] || {}, data.votes[pid]);
        });
        writeLsJson(LS_KEYS.VOTES, pollVotes);
        renderPoll(true);
      }

      if (Array.isArray(data.presence)) {
        const now = Date.now();
        data.presence.forEach((u) => {
          if (u && u.id) {
            presenceMap.set(u.id, Object.assign({}, u, { lastSeen: now }));
          }
        });
        renderPresenceUI();
      }

      if (data.meta && typeof data.meta === "object") {
        Object.keys(apiSyncMeta).forEach((k) => {
          if (data.meta[k]) apiSyncMeta[k] = Math.max(apiSyncMeta[k] || 0, Number(data.meta[k]));
        });
      }

      if (data.requestHydrate && !forceSendHydrate) {
        setTimeout(() => syncWithApiHub(true), 120);
      }

      return data;
    } catch (_) {
      apiFailStreak += 1;
      apiConnected = false;
      updateSyncIndicator();
      return null;
    } finally {
      if (abortTimer) clearTimeout(abortTimer);
      apiSyncInFlight = false;
    }
  }

  function updateSyncIndicator() {
    const dot = document.getElementById("syncDot");
    const connectedMqtt = mqttClients.filter((c) => c && c.connected);
    const anyMqtt = connectedMqtt.length > 0;
    const synced = Boolean(apiConnected || wsConnected || anyMqtt);
    const label = document.getElementById("syncStatusLabel");
    if (label) label.textContent = AUTHORITATIVE_SYNC
      ? (synced ? "Общий сервер подключён" : "Нет связи · изменения в очереди")
      : "Резервная сеть · доставка не гарантирована";
    if (dot) {
      dot.classList.toggle("is-synced", synced);
      const parts = [];
      if (wsConnected) parts.push("WebSocket-релей");
      if (apiConnected) parts.push("HTTPS /api/sync");
      if (anyMqtt) parts.push("MQTT×" + connectedMqtt.length);
      dot.title = synced
        ? "Синхронизация: " + (parts.join(" + ") || "активна")
        : "НЕТ связи с сетью синхронизации (проверьте релей/MQTT)";
    }
  }

  function handleIncomingStateChunk(pkt) {
    if (!pkt || !pkt.transferId || typeof pkt.chunk !== "string") return;
    if (pkt.senderSession === sessionId) return;
    const total = Number(pkt.total) || 0;
    const idx = Number(pkt.idx);
    if (total <= 0 || total > 140 || idx < 0 || idx >= total) return;

    const myUpdatedAt = (state && Number(state.updatedAt)) || 0;
    const incomingUpdatedAt = Number(pkt.updatedAt) || 0;
    const incomingBcast = Number(pkt.broadcastSeq) || 0;
    if (state && incomingUpdatedAt > 0 && incomingUpdatedAt < myUpdatedAt) return;
    if (state && incomingUpdatedAt === myUpdatedAt && incomingBcast <= lastBroadcastSeq) return;

    let entry = stateChunkBuffers[pkt.transferId];
    if (!entry) {
      // Очищаем устаревшие буферы старше 25 секунд
      const now = Date.now();
      Object.keys(stateChunkBuffers).forEach((k) => {
        if (now - stateChunkBuffers[k].createdAt > 25000) delete stateChunkBuffers[k];
      });
      entry = {
        total,
        received: 0,
        parts: new Array(total),
        createdAt: now
      };
      stateChunkBuffers[pkt.transferId] = entry;
    }

    if (typeof entry.parts[idx] !== "string") {
      entry.parts[idx] = pkt.chunk;
      entry.received += 1;
    }

    if (entry.received === entry.total) {
      delete stateChunkBuffers[pkt.transferId];
      try {
        const parsedState = JSON.parse(entry.parts.join(""));
        applyIncomingLiveState(parsedState, Boolean(pkt.isCommit));
      } catch (_) {}
    }
  }

  function handleIncomingPacket(pkt, sourceBrokerClient) {
    if (!pkt || typeof pkt !== "object") return;
    if (pkt.type === "wire_chunk") {
      const complete = wireReceiver.push(pkt);
      if (complete) handleIncomingPacket(complete, sourceBrokerClient);
      return;
    }
    if (pkt.type === "sync_ack" && pkt.ok) {
      const idx = pendingApiEvents.findIndex((event) => event.msgId === pkt.msgId);
      if (idx >= 0) pendingApiEvents.splice(idx, 1);
      writeLsJson("voc_outbox_v1", pendingApiEvents);
      const status = document.getElementById("editorSyncStatus");
      if (status) status.textContent = pendingApiEvents.length ? "Есть неотправленные изменения" : "Сервер подтвердил сохранение";
      return;
    }
    if (pkt.type === "state_chunk") {
      handleIncomingStateChunk(pkt);
      return;
    }
    if (pkt.senderSession === sessionId && pkt.type !== "accounts_sync") return;
    if (pkt.msgId && markPacketSeen(pkt.msgId)) return;

    // Reassemble first, then bridge a complete packet once (never mix chunks from different revisions).
    if (sourceBrokerClient && !pkt.bridged && pkt.msgId && pkt.type !== "presence") {
      publishMqttSafe("bridge", Object.assign({}, pkt, { bridged: true }), false, sourceBrokerClient);
    }

    if (pkt.type === "peer_hello") {
      clearTimeout(peerHelloReplyTimer);
      peerHelloReplyTimer = setTimeout(() => {
        const myStateTs = (state && Number(state.updatedAt)) || 0;
        if (state && myStateTs > (Number(pkt.stateTs) || 0)) {
          publishChunkedStateMqtt(state, true);
        }
        if (pkt.chatDigest !== window.VocSyncWire.digest(JSON.stringify([chatMessages, deletedChatIds]))) {
          publishChatSnapshotMqtt();
        }
        if (pkt.accDigest !== window.VocSyncWire.digest(JSON.stringify(accounts))) {
          publishAccountsSnapshotMqtt();
        }
        if (pkt.discDigest !== window.VocSyncWire.digest(JSON.stringify([discussionComments, deletedDiscIds]))) {
          publishDiscSnapshotMqtt();
        }
      }, 250 + Math.floor(Math.random() * 450));
      return;
    }

    if (pkt.type === "sync_poke") {
      syncWithApiHub(false);
      return;
    }

    if (pkt.type === "init") {
      Object.assign(deletedChatIds, pkt.deletedChatIds || {});
      Object.assign(deletedDiscIds, pkt.deletedDiscIds || {});
      writeLsJson(LS_KEYS.CHAT_DEL, deletedChatIds);
      writeLsJson(LS_KEYS.DISC_DEL, deletedDiscIds);
      if (pkt.state && pkt.state.articles && Number(pkt.state.version || 0) >= 4 &&
          JSON.stringify(pkt.state) !== JSON.stringify(state)) {
        applyIncomingLiveState(pkt.state, false);
      }
      if (pkt.accounts && typeof pkt.accounts === "object") {
        accounts = Object.assign({}, accounts, pkt.accounts);
        writeLsJson(LS_KEYS.ACCOUNTS, accounts);
      }
      if (Array.isArray(pkt.chat)) {
        chatMessages = filterOutTombstones(mergeById(chatMessages, pkt.chat, 120, true), deletedChatIds);
        writeLsJson(LS_KEYS.CHAT, chatMessages);
      }
      if (Array.isArray(pkt.discussions)) {
        discussionComments = filterOutTombstones(mergeById(discussionComments, pkt.discussions, 160, true), deletedDiscIds);
        writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
      }
      if (Array.isArray(pkt.visits)) {
        visitLog = mergeById(visitLog, pkt.visits, 120, false);
        writeLsJson(LS_KEYS.VISITS, visitLog);
      }
      if (Array.isArray(pkt.revisions) && pkt.revisions.length) {
        revisions = mergeById(revisions, pkt.revisions, 40, false);
        writeLsJson(LS_KEYS.REVISIONS, revisions);
      }
      if (pkt.votes && typeof pkt.votes === "object") {
        Object.keys(pkt.votes).forEach((pid) => {
          pollVotes[pid] = Object.assign({}, pollVotes[pid] || {}, pkt.votes[pid]);
        });
        writeLsJson(LS_KEYS.VOTES, pollVotes);
      }
      if (Array.isArray(pkt.presence)) {
        pkt.presence.forEach((u) => {
          if (u && u.id) presenceMap.set(u.id, Object.assign({}, u, { lastSeen: Date.now() }));
        });
      }
      ensureInitialRevision();
      renderChat();
      renderDiscussions();
      renderPresenceUI();
      return;
    }

    if (pkt.type === "presence" && pkt.user && pkt.user.id) {
      if (pkt.offline) {
        presenceMap.delete(pkt.user.id);
      } else {
        presenceMap.set(pkt.user.id, Object.assign({}, pkt.user, { lastSeen: Date.now() }));
      }
      renderPresenceUI();
      return;
    }

    if (pkt.type === "visit_entry" && pkt.entry && pkt.entry.id) {
      visitLog = mergeById(visitLog, [pkt.entry], 120, false);
      writeLsJson(LS_KEYS.VISITS, visitLog);
      renderAnalyticsModalIfOpen();
      return;
    }

    if (pkt.type === "visits_clear") {
      visitLog = [];
      writeLsJson(LS_KEYS.VISITS, visitLog);
      renderAnalyticsModalIfOpen();
      return;
    }

    if (pkt.type === "account_register" && pkt.account && pkt.account.key) {
      const k = String(pkt.account.key).toLowerCase();
      if (!accounts[k]) {
        accounts[k] = pkt.account;
        writeLsJson(LS_KEYS.ACCOUNTS, accounts);
      }
      return;
    }

    if (pkt.type === "accounts_sync" && pkt.accounts) {
      accounts = Object.assign({}, accounts, pkt.accounts);
      writeLsJson(LS_KEYS.ACCOUNTS, accounts);
      return;
    }

    if (pkt.type === "chat_snapshot" && Array.isArray(pkt.chat)) {
      if (pkt.deletedChatIds) {
        Object.assign(deletedChatIds, pkt.deletedChatIds);
        writeLsJson(LS_KEYS.CHAT_DEL, deletedChatIds);
      }
      chatMessages = filterOutTombstones(mergeById(chatMessages, pkt.chat, 120, true), deletedChatIds);
      writeLsJson(LS_KEYS.CHAT, chatMessages);
      renderChat();
      return;
    }

    if (pkt.type === "chat_msg" && pkt.message && pkt.message.id) {
      if (deletedChatIds[pkt.message.id]) return;
      if (isSenderBanned(pkt.message.senderId, pkt.message.accountKey)) return;
      chatMessages = filterOutTombstones(mergeById(chatMessages, [pkt.message], 120, true), deletedChatIds);
      writeLsJson(LS_KEYS.CHAT, chatMessages);
      renderChat();
      return;
    }

    if (pkt.type === "chat_delete" && pkt.id) {
      deletedChatIds[pkt.id] = Date.now();
      writeLsJson(LS_KEYS.CHAT_DEL, deletedChatIds);
      chatMessages = chatMessages.filter((m) => m.id !== pkt.id);
      writeLsJson(LS_KEYS.CHAT, chatMessages);
      renderChat();
      return;
    }

    if (pkt.type === "disc_snapshot" && Array.isArray(pkt.discussions)) {
      if (pkt.deletedDiscIds) {
        Object.assign(deletedDiscIds, pkt.deletedDiscIds);
        writeLsJson(LS_KEYS.DISC_DEL, deletedDiscIds);
      }
      discussionComments = filterOutTombstones(mergeById(discussionComments, pkt.discussions, 160, true), deletedDiscIds);
      writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
      renderDiscussions();
      return;
    }

    if (pkt.type === "disc_msg" && pkt.comment && pkt.comment.id) {
      if (deletedDiscIds[pkt.comment.id]) return;
      if (isSenderBanned(pkt.comment.senderId, pkt.comment.accountKey)) return;
      discussionComments = filterOutTombstones(mergeById(discussionComments, [pkt.comment], 160, true), deletedDiscIds);
      writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
      renderDiscussions();
      return;
    }

    if (pkt.type === "disc_delete" && pkt.id) {
      deletedDiscIds[pkt.id] = Date.now();
      writeLsJson(LS_KEYS.DISC_DEL, deletedDiscIds);
      discussionComments = discussionComments.filter((c) => c.id !== pkt.id);
      writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
      renderDiscussions();
      return;
    }

    if (pkt.type === "revision_add" && pkt.revision && pkt.revision.id) {
      revisions = mergeById(revisions, [pkt.revision], 40, false);
      writeLsJson(LS_KEYS.REVISIONS, revisions);
      if (!document.getElementById("historyModal").hidden) {
        renderHistoryModal();
      }
      return;
    }

    if ((pkt.type === "state_live" || pkt.type === "state_commit") && pkt.state && pkt.state.articles) {
      applyIncomingLiveState(pkt.state, pkt.type === "state_commit");
      return;
    }

    if (pkt.type === "vote" && pkt.pollId && pkt.voterId) {
      if (!pollVotes[pkt.pollId]) pollVotes[pkt.pollId] = {};
      if (typeof pkt.choice=== "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(pkt.choice)) {
        pollVotes[pkt.pollId][pkt.voterId] = pkt.choice;
      } else {
        delete pollVotes[pkt.pollId][pkt.voterId];
      }
      writeLsJson(LS_KEYS.VOTES, pollVotes);
      renderPoll(true);
      return;
    }

    if (pkt.type === "votes_reset" && pkt.pollId) {
      pollVotes[pkt.pollId] = {};
      writeLsJson(LS_KEYS.VOTES, pollVotes);
      renderPoll(true);
    }
  }

  function getRelayWsUrl() {
    if (!RELAY_WS_URL) return "";
    try {
      const url = new URL(RELAY_WS_URL);
      if (!["https:", "wss:"].includes(url.protocol)) return "";
      url.protocol = "wss:";
      url.pathname = "/ws";
      url.search = "";
      return url.href;
    } catch (_) { return ""; }
  }

  function migrateLegacyPollBases() {
    if (!legacyPollCleanupNeeded || legacyPollCleanupAttempted || !currentUser?.isAdmin || !cloudClient?.ready || cloudClient.pendingCount !== 0 || isEditing || !cloudStateSignature) return;
    legacyPollCleanupAttempted = true;
    // normalizeState has already removed demo counts. Save that exact loaded room
    // only when no user drafts/outbox entries exist, using the normal revision check.
    commitStateImmediate("Убраны демонстрационные стартовые голоса опросов");
  }

  // Photos go to the public photo bucket; only links are kept in posts (small, fast site data).
  let photoMedia = null;
  function configurePhotoStorage() {
    if (!window.VocImageTools?.configure || !window.VocMediaStorage || !cloudClient) return;
    try {
      photoMedia = window.VocMediaStorage(CLOUD_CONFIG, { user: () => currentUser, token: () => cloudClient.accessToken() });
      window.VocImageTools.configure({
        upload: blob => photoMedia.uploadPhoto(blob),
        fallback: error => showToast("Фото сохранено внутри публикации (хранилище недоступно: " + error.message + ")")
      });
    } catch (_) { photoMedia = null; }
  }
  // Older posts carry photos embedded in the site data (that made every page load download all of
  // them and hit the 2.5 MB save limit). The owner's/deputy's browser moves them to the photo bucket
  // once, in the background, only while nothing is being edited or waiting to be sent.
  let photoMigrationRunning = false, photoMigrationStoppedAt = 0;
  function collectEmbeddedPhotos(value, found, depth = 0) {
    if (depth > 12 || !value) return found;
    if (typeof value === "string") { if (window.VocImageTools?.isEmbedded(value) && value.length > 2000) found.add(value); return found; }
    if (Array.isArray(value)) { value.forEach(item => collectEmbeddedPhotos(item, found, depth + 1)); return found; }
    if (typeof value === "object") Object.values(value).forEach(item => collectEmbeddedPhotos(item, found, depth + 1));
    return found;
  }
  function replaceEmbeddedPhotos(value, links, depth = 0) {
    if (depth > 12 || !value) return value;
    if (typeof value === "string") return links.get(value) || value;
    if (Array.isArray(value)) return value.map(item => replaceEmbeddedPhotos(item, links, depth + 1));
    if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceEmbeddedPhotos(item, links, depth + 1)]));
    return value;
  }
  const photoMigrationIdle = () => photoMedia && ["owner", "deputy"].includes(currentUser?.accessRole) && cloudClient?.ready &&
    cloudClient.pendingCount === 0 && !isEditing && cloudStateSignature && !(window.VocBuildGuard?.outdated);
  async function migrateEmbeddedPhotos() {
    if (photoMigrationRunning || !photoMigrationIdle() || Date.now() - photoMigrationStoppedAt < 10 * 60000) return;
    const photos = [...collectEmbeddedPhotos(state, new Set())].slice(0, 40);
    if (!photos.length) return;
    photoMigrationRunning = true;
    const links = new Map();
    try {
      for (const photo of photos) {
        if (!photoMigrationIdle()) break;
        const blob = window.VocImageTools.dataUrlToBlob(photo);
        if (!blob) continue;
        links.set(photo, await photoMedia.uploadPhoto(blob));
      }
    } catch (_) { photoMigrationStoppedAt = Date.now(); }
    finally { photoMigrationRunning = false; }
    // Exact string replacement on the CURRENT state, saved through the normal revision-checked commit.
    if (!links.size || !photoMigrationIdle()) return;
    state = replaceEmbeddedPhotos(state, links);
    commitStateImmediate("Фото публикаций перенесены в хранилище");
    showToast("Фото публикаций перенесены в хранилище: " + links.size);
  }

  function renderCloudPending(){
    const box=document.getElementById('cloudPendingList');if(!box)return;
    const entries=currentUser?(cloudClient?.pendingIssues||[]):[];
    const signature=JSON.stringify(entries)+'|'+JSON.stringify(cloudClient?.discussionTopics||[]);
    if(box.dataset.signature===signature)return;box.dataset.signature=signature;box.replaceChildren();
    entries.forEach(entry=>{
      const card=document.createElement('div');card.className='cloud-pending-item';
      const title=document.createElement('strong');title.textContent=entry.error==='TOPIC_NOT_FOUND'?'Комментарий к отсутствующей теме':entry.packet.type.startsWith('state_')?'Несохранённая правка сайта':'Неподтверждённое действие: '+entry.packet.type;
      const text=document.createElement('p');text.textContent=entry.packet.comment?.text||entry.packet.message?.text||entry.error;card.append(title,text);
      if(entry.packet.type==='disc_msg'&&entry.error==='TOPIC_NOT_FOUND'){
        const select=document.createElement('select');select.setAttribute('aria-label','Куда отправить сохранённый комментарий');
        (cloudClient.discussionTopics||[]).forEach(topic=>{const option=document.createElement('option');option.value=topic.id;option.textContent=topic.title;select.append(option);});
        const button=document.createElement('button');button.type='button';button.className='ed-btn';button.textContent='Отправить в выбранную тему';button.disabled=!select.options.length;
        button.onclick=()=>{if(!confirm('Отправить сохранённый комментарий в выбранную тему?'))return;button.disabled=true;try{Promise.resolve(cloudClient.recoverDiscussion(entry.packet.msgId,select.value)).catch(error=>showToast(error.message)).finally(()=>{button.disabled=false;renderCloudPending();});}catch(error){showToast(error.message);button.disabled=false;}};
        card.append(select,button);
      }
      box.append(card);
    });
    if(entries.length)document.getElementById('cloudHelpLink').open=true;
  }

  function connectNetworking() {
    if (CLOUD_ENABLED) {
      currentUser = null;
      isAdminUnlocked = false;
      isEditing = false;
      renderAll();
      const status = (text, ok) => {
        const label = document.getElementById("syncStatusLabel");
        if (label) label.textContent = text;
        renderCloudPending();
        const dot = document.getElementById("syncDot");
        if (dot) { dot.classList.toggle("is-synced", ok); dot.title = text; }
        const editor = document.getElementById("editorSyncStatus");
        if (editor) editor.textContent = text;
        // Explicit retry for queued changes after a failure; no new autosave behaviour.
        let retry=document.getElementById('syncRetryBtn');
        if(!retry&&label){retry=document.createElement('button');retry.type='button';retry.id='syncRetryBtn';retry.className='ed-btn sync-retry-btn';retry.textContent='Повторить отправку';retry.hidden=true;
          retry.onclick=()=>{retry.disabled=true;Promise.resolve(cloudClient?.sync()).catch(error=>showToast(error.message)).finally(()=>{retry.disabled=false;});};label.after(retry);}
        if(retry)retry.hidden=ok||!(cloudClient?.pendingCount>0);
      };
      try {
        cloudClient = window.VocCloudSync(CLOUD_CONFIG, {
          status,
          committed() { if (cloudLive) cloudLive.committed(); },
          authChanged() { if (cloudLive) cloudLive.authChanged(); },
          storageFull(){freeLocalStorage();},
          applied(packet){if(packet.type==='chat_delete'||packet.type==='disc_delete')showToast('Удаление подтверждено облаком');},
          rejected(packet,code){if(packet.type==='vote'){delete pendingPollVotes[packet.pollId];showToast(code==='POLL_NOT_FOUND'?'Этот опрос изменён или удалён. Откройте актуальную статью.':'Голос не принят: обновите опрос и выберите доступный ответ.');renderPoll();}if(packet.type==='chat_delete'||packet.type==='disc_delete')showToast(code==='FORBIDDEN'?'Нет права удалять чужое сообщение.':'Удаление пока не подтверждено. Проверьте раздел облачной синхронизации.');},
          settled() {
            renderCloudPending();
            const queued = new Set((cloudClient?.pendingVotes || []).map(packet => packet.msgId));
            Object.entries(pendingPollVotes).forEach(([id, packet]) => { if (!queued.has(packet.msgId)) delete pendingPollVotes[id]; });
            renderPoll(true);
            migrateLegacyPollBases();
            void migrateEmbeddedPhotos();
          },
          user(user) {
            const identityChanged = currentUser?.key !== user?.key;
            const characterChanged = (currentUser?.characterId||currentUser?.key)!==(user?.characterId||user?.key);
            if(identityChanged){const login=document.getElementById('accountLoginLabel');if(login){login.textContent='';login.hidden=true;}achievementsOwnTask++;achievementsPublicTask++;document.getElementById('profileAchievementsList').replaceChildren();document.getElementById('profileAchievementCount').textContent='';characterUiTask++;characterRows=[];characterBusy=false;discussionDeleteTask++;discussionDeleteBusy=false;}
            if (identityChanged) { pendingPollVotes = {}; fillProfileEditor(null); }
            if(user) cachePublicProfile(user);
            const previousAccess = access();
            currentUser = user;
            if(characterChanged && !identityChanged){
              fillProfileEditor(user);
              document.getElementById('loggedUsernameDisplay').textContent=user?.username||'';
              document.getElementById('loggedRoleDisplay').textContent='Статус: '+(user?.role||'Гражданин');
            }
            renderCharacterList();
            if (cloudLive) cloudLive.identity(user);
            isAdminUnlocked = window.VocAccess ? window.VocAccess.permissions(user).edit : Boolean(user?.isAdmin);
            if (!isAdminUnlocked) isEditing = false;
            if(identityChanged || previousAccess.role !== access().role) {
              ['utilityModal','accessSettingsModal','historyModal'].forEach(closeModal);
            }
            if(identityChanged)readerUI?.identityChanged();
            renderAll();
            renderPublicProfileCard();renderCloudPending();
            if(identityChanged && !document.getElementById('userAuthModal').hidden) syncUserAuthModalView();
          },
          snapshot(packet) {
            if (packet.state) document.body?.classList.remove("voc-first-load");
            if(Date.now()-readerRefreshAt>60000){readerRefreshAt=Date.now();setTimeout(()=>void readerUI?.refresh(),0);}
            lastCloudRevision = packet.cloudRevision ?? null;
            if (packet.state) legacyPollCleanupNeeded = [packet.state.poll, ...Object.values(packet.state.articles || {}).map(art => art.issuePoll)].some(poll => poll && (Number(poll.baseLeft) > 0 || Number(poll.baseRight) > 0));
            // Re-render only changed sections. Rebuilding the whole page on every chat packet
            // was also reloading document iframes and making the site feel slow.
            const chatChanged = JSON.stringify(chatMessages) !== JSON.stringify(packet.chat || []);
            const discChanged = JSON.stringify(discussionComments) !== JSON.stringify(packet.discussions || []);
            chatMessages = packet.chat || [];
            discussionComments = packet.discussions || [];
            deletedChatIds = packet.deletedChatIds || {};
            deletedDiscIds = packet.deletedDiscIds || {};
            pollVotes = packet.votes || {};
            const nextStateSignature = packet.state ? JSON.stringify(packet.state) : "";
            const stateChanged = Boolean(nextStateSignature && nextStateSignature !== cloudStateSignature);
            const deferState = stateChanged && isEditing && cloudClient && cloudClient.ready;
            if (stateChanged && !deferState) {
              applyIncomingLiveState(packet.state, false, true);
              cloudStateSignature = nextStateSignature;
            } else {
              if (chatChanged) renderChat();
              if (discChanged) renderDiscussions();
              renderPoll(true);
            }
            if (chatChanged) writeLsJson(LS_KEYS.CHAT, chatMessages);
            if (discChanged) writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
            const profilesChanged = typeof packet.profilesRevision === 'number' && packet.profilesRevision !== lastProfilesRevision;
            lastProfilesRevision = packet.profilesRevision ?? lastProfilesRevision;
            void refreshVisibleProfiles(profilesChanged);
            if(profilesChanged){
              if(!document.getElementById('userAuthModal').hidden)void loadOwnAchievements();
              const profileModal=document.getElementById('memberProfileModal');
              if(!profileModal.hidden&&profileModal.dataset.profileKey)void loadPublicAchievements(profileModal.dataset.profileKey);
            }
            return !deferState;
          }
        });
        configurePhotoStorage();
        if (window.VocCloudLive && window.VocRealtime) {
          cloudLive = window.VocCloudLive({ ...CLOUD_CONFIG, sessionId, visitorId, identity: currentUser || {}, guestName: "Гость-" + visitorId.slice(-4) }, {
            token: () => cloudClient.accessToken(),
            refresh: () => void cloudClient.sync(),
            presence(users, ready) {
              cloudPresenceReady = ready;
              presenceMap.clear();
              users.forEach((user) => presenceMap.set(user.id, user));
              renderPresenceUI();
            }
          });
        }
        void cloudClient.start().then(() => {
          const postId = new URLSearchParams(location.search).get("post");
          if (postId && state.articles[postId]) openPortalArticle(postId);
          if (cloudLive) cloudLive.start();
          if (new URLSearchParams(location.search).get("join") === "1" && !currentUser) openUserAuthModal("register");
        });
        // Realtime wakes readers after a durable commit. HTTPS remains a recovery path.
        let lastFallback = 0;
        setInterval(() => {
          if (document.visibilityState === "hidden") return;
          const interval = cloudLive && cloudLive.connected ? 15000 : 1500;
          if (Date.now() - lastFallback < interval) return;
          lastFallback = Date.now();
          void cloudClient.sync();
        }, 500);
        window.addEventListener("pagehide", (event) => { if (!event.persisted && cloudLive) cloudLive.stop(); });
        window.addEventListener("online", () => void cloudClient.sync());
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void cloudClient.sync(); });
      } catch (err) { status("Облако не настроено: " + err.message, false); }
      return; // No MQTT/Node/BroadcastChannel writers in cloud mode.
    }
    // HTTPS к тому же постоянному серверу, что и WebSocket. На статическом сайте без сервера недоступен.
    if (apiSupported) {
      syncWithApiHub(false);
      setInterval(() => {
        if (!apiSupported) return;
        if (document.visibilityState === "hidden") return;
        if (apiFailStreak >= 2) return; // При недоступности не спамим частыми запросами
        syncWithApiHub(false);
      }, 7500);
      setInterval(() => {
        if (!apiSupported) return;
        if (document.visibilityState === "hidden" || apiFailStreak >= 2) {
          syncWithApiHub(false);
        }
      }, 28000);
      document.addEventListener("visibilitychange", () => {
        if (apiSupported && document.visibilityState === "visible") syncWithApiHub(false);
      });
    }

    updateSyncIndicator();
    // 2. BroadcastChannel для мгновенной синхронизации соседних вкладок
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bcChannel = new BroadcastChannel(CHANNEL_NS);
        bcChannel.onmessage = (ev) => handleIncomingPacket(ev.data, null);
      } catch (_) {}
    }

    // 3. ПРИОРИТЕТНЫЙ канал — WebSocket-релей (Node server.js). Работает и на GitHub Pages,
    //    если задан постоянный RELAY_WS_URL в sync-config.js.
    let relayFailCount = 0;
    function connectRelayWs(rawUrl) {
      if (!rawUrl) return;
      if (location.protocol !== "http:" && location.protocol !== "https:") return;
      const wsUrl = rawUrl + (rawUrl.indexOf("?") >= 0 ? "&" : "?") + "channel=" + encodeURIComponent(CHANNEL_NS);
      try {
        const ws = new WebSocket(wsUrl);
        wsClient = ws;
        ws.onopen = () => {
          relayFailCount = 0;
          wsConnected = true;
          if (AUTHORITATIVE_SYNC) pendingApiEvents.forEach((event) => ws.send(JSON.stringify(event)));
          updateSyncIndicator();
          broadcastMyPresence(false);
          broadcastMyVisitEntry();
          Object.values(accounts).forEach((acc) => {
            if (acc && acc.key) {
              try {
                ws.send(JSON.stringify({ type: "account_register", account: acc, msgId: uid("acc") }));
              } catch (_) {}
            }
          });
        };
        ws.onmessage = (ev) => {
          try {
            handleIncomingPacket(JSON.parse(ev.data), null);
          } catch (_) {}
        };
        ws.onclose = () => {
          wsConnected = false;
          relayFailCount += 1;
          updateSyncIndicator();
          setTimeout(() => connectRelayWs(rawUrl), Math.min(30000, 1000 * Math.pow(2, Math.min(relayFailCount, 5))));
        };
        ws.onerror = () => {};
      } catch (_) {}
    }
    if (getRelayWsUrl()) {
      connectRelayWs(getRelayWsUrl());
    } else if (apiSupported) {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      connectRelayWs(`${proto}//${location.host}/ws`);
    } else {
      connectRelayWs(getRelayWsUrl());
    }

    // 4. Резервная публичная MQTT-сеть, без гарантий доступности и долговременного хранения.
    //    Каждый брокер шлёт peer_hello при подключении, чтобы подтянуть свежие новости/чат у соседей на ЛЮБОМ брокере.
    if (!AUTHORITATIVE_SYNC && typeof window.mqtt !== "undefined") {
      MQTT_BROKERS.forEach((brokerUrl) => {
        try {
          const cli = window.mqtt.connect(brokerUrl, {
            clientId: "voc_" + sessionId + "_" + Math.random().toString(36).slice(2, 6),
            clean: true,
            connectTimeout: 9000,
            reconnectPeriod: 8000
          });
          cli.on("connect", () => {
            updateSyncIndicator();
            cli.subscribe(`${CHANNEL_NS}/#`, { qos: 1 }, (err) => { if (!err) requestPeerSync(); });
            broadcastMyPresence(false);

          });
          cli.on("close", updateSyncIndicator);
          cli.on("message", (_topic, payload) => {
            try {
              const str = payload ? payload.toString() : "";
              if (!str) return;
              const pkt = JSON.parse(str);
              handleIncomingPacket(pkt, cli);
            } catch (_) {}
          });
          mqttClients.push(cli);
        } catch (_) {}
      });
    }

    setInterval(() => { if (document.visibilityState !== "hidden") requestPeerSync(); }, 20000);
    window.addEventListener("online", () => { requestPeerSync(); syncWithApiHub(false); });

    // Пульс онлайна и очистка неактивных сессий
    setInterval(() => {
      broadcastMyPresence(false);
      const now = Date.now();
      let changed = false;
      for (const [id, meta] of presenceMap.entries()) {
        if (id !== sessionId && now - (meta.lastSeen || 0) > PRESENCE_TTL_MS) {
          presenceMap.delete(id);
          changed = true;
        }
      }
      if (changed) renderPresenceUI();
    }, HEARTBEAT_MS);

    window.addEventListener("beforeunload", () => {
      const myVisit = visitLog.find((v) => v.id === visitId);
      if (myVisit && !myVisit.leftAt) {
        myVisit.leftAt = Date.now();
        writeLsJson(LS_KEYS.VISITS, visitLog);
        sendPacket({ type: "visit_entry", entry: myVisit }, "events", false);
      }
      broadcastMyPresence(true);
    });
  }

  function buildMyPresenceObject() {
    return {
      id: sessionId,
      visitorId,
      visitId,
      name: getActorDisplayName(),
      role: getActorRoleLabel(),
      isEditor: Boolean(isAdminUnlocked || isEditing),
      isRegistered: Boolean(currentUser),
      device: deviceLabel,
      enteredAt: sessionStartedAt,
      lastSeen: Date.now()
    };
  }

  function broadcastMyPresence(offline) {
    if (CLOUD_ENABLED) { if (cloudLive) cloudLive.identity(currentUser); return; }
    const me = buildMyPresenceObject();
    if (offline) {
      presenceMap.delete(sessionId);
    } else {
      presenceMap.set(sessionId, me);
    }
    renderPresenceUI();
    sendPacket({ type: "presence", user: me, offline: Boolean(offline) }, "presence", false);
  }

  function broadcastMyVisitEntry() {
    let entry = visitLog.find((v) => v.id === visitId);
    if (!entry) {
      entry = {
        id: visitId,
        visitorId,
        sessionId,
        name: getActorDisplayName(),
        role: getActorRoleLabel(),
        device: deviceLabel,
        ts: sessionStartedAt,
        enteredAt: sessionStartedAt,
        leftAt: null
      };
    } else {
      entry.name = getActorDisplayName();
      entry.role = getActorRoleLabel();
    }
    visitLog = mergeById(visitLog, [entry], 120, false);
    writeLsJson(LS_KEYS.VISITS, visitLog);
    sendPacket({ type: "visit_entry", entry }, "events", false);
  }

  /* ------------------------------------------------------------------------
     ИСТОРИЯ ИЗМЕНЕНИЙ В СТИЛЕ GOOGLE ДОКУМЕНТОВ + UNDO / REDO
     ------------------------------------------------------------------------ */
  function createCompactStateSnapshot(srcState) {
    const snap = deepClone(srcState || state);
    return snap;
  }

  function ensureInitialRevision() {
    if (!state) return;
    if (!revisions.length) {
      const baseRev = {
        id: "rev_initial_v4",
        ts: state.updatedAt || 1764852000000,
        author: "Пресс-служба Республики",
        role: "Система",
        action: "Исходная точка (все 8 эталонных выпусков)",
        activeArticleId: state.activeArticleId || "post-1",
        stateSnap: createCompactStateSnapshot(canonicalDefaultState || state)
      };
      revisions = [baseRev];
      writeLsJson(LS_KEYS.REVISIONS, revisions);
    }
  }

  function recordRevision(actionLabel, targetState) {
    const snapState = createCompactStateSnapshot(targetState || state);
    if (revisions.length > 0) {
      const latest = revisions[0];
      // Не создаём дубль, если содержимое идентично последней ревизии
      if (
        latest &&
        latest.stateSnap &&
        JSON.stringify(latest.stateSnap.articles) === JSON.stringify(snapState.articles) &&
        latest.stateSnap.siteTitle === snapState.siteTitle &&
        latest.stateSnap.siteSubtitle === snapState.siteSubtitle &&
        !String(actionLabel || "").startsWith("📌")
      ) {
        return;
      }
    }
    const rev = {
      id: uid("rev"),
      ts: Date.now(),
      author: getActorDisplayName(),
      role: getActorRoleLabel(),
      action: actionLabel || "Редактирование страницы",
      activeArticleId: currentArticleId,
      stateSnap: snapState
    };
    revisions = mergeById(revisions, [rev], 40, false);
    writeLsJson(LS_KEYS.REVISIONS, revisions);
    sendPacket({ type: "revision_add", revision: rev }, "events", false);
    updateUndoRedoButtons();
  }

  // Two-way links: the picker shows links set here and links that point here.
  function openArticleLinks(id){
    const Model=window.VocReaderModel;if(!Model||!window.VocLinkPicker||!state.articles[id])return;
    const before=Model.links(state,id);
    window.VocLinkPicker.open({getState:()=>state,selected:before,exclude:id,title:'Связать с публикациями',onSave:ids=>{
      if(!isEditing||!state.articles[id])return;
      if(JSON.stringify(Model.cleanLinks(ids,state,id).slice().sort())===JSON.stringify(Model.links(state,id).sort()))return;
      pushUndoBeforeMutation();
      const next=Model.applyLinks(state,id,ids);
      commitStateImmediate('Изменены связи публикации');renderAll();showToast(next.length?`Связей: ${next.length}. Сюжет выстроен по дате выпуска.`:'Связи публикации сняты.');
    }});
  }

  function pushUndoBeforeMutation() {
    if (!state) return;
    const snap = deepClone(state);
    if (undoStack.length > 0) {
      const top = undoStack[undoStack.length - 1];
      if (JSON.stringify(top) === JSON.stringify(snap)) return;
    }
    undoStack.push(snap);
    if (undoStack.length > 30) undoStack.shift();
    redoStack.length = 0;
    updateUndoRedoButtons();
  }

  function updateUndoRedoButtons() {
    const u = document.getElementById("btnUndo");
    const r = document.getElementById("btnRedo");
    if (u) u.disabled = undoStack.length === 0;
    if (r) r.disabled = redoStack.length === 0;
  }

  function performUndo() {
    if (!isEditing || !undoStack.length) return;
    redoStack.push(deepClone(state));
    const prev = undoStack.pop();
    state = normalizeState(prev);
    state.updatedAt = Math.max(Date.now(), Number(state.updatedAt || 0) + 1);
    updateUndoRedoButtons();
    commitStateImmediate("Отмена действия (Undo)");
    renderAll();
    showToast("Действие отменено");
  }

  function performRedo() {
    if (!isEditing || !redoStack.length) return;
    undoStack.push(deepClone(state));
    const next = redoStack.pop();
    state = normalizeState(next);
    state.updatedAt = Math.max(Date.now(), Number(state.updatedAt || 0) + 1);
    updateUndoRedoButtons();
    commitStateImmediate("Повтор действия (Redo)");
    renderAll();
    showToast("Действие возвращено");
  }

  function broadcastLiveStateDebounced() {
    state.updatedAt = Math.max(Date.now(), Number(state.updatedAt || 0) + 1);
    clearTimeout(liveDebounceTimer);
    liveDebounceTimer = setTimeout(() => {
      sendPacket({ type: "state_live", state }, "live", false);
    }, CLOUD_ENABLED ? 800 : 110);
  }

  function scheduleStateCommit(actionLabel) {
    state.updatedAt = Math.max(Date.now(), Number(state.updatedAt || 0) + 1);
    broadcastLiveStateDebounced();
    clearTimeout(commitDebounceTimer);
    commitDebounceTimer = setTimeout(() => {
      commitStateImmediate(actionLabel || "Правка текста публикации");
      undoCaptureBase = null;
    }, 1500);
  }

  function commitStateImmediate(actionLabel) {
    clearTimeout(commitDebounceTimer);
    state.updatedAt = Math.max(Date.now(), Number(state.updatedAt || 0) + 1);
    // Синхронизируем глобальные поля главной страницы с первым выпуском
    const leadId = state.postOrder[0];
    const leadArt = leadId && state.articles[leadId];
    if (leadArt) {
      if (leadArt.issueSidebar) state.sidebarItems = deepClone(leadArt.issueSidebar);
      if (leadArt.issueOther) state.otherHeadlines = deepClone(leadArt.issueOther);
      if (leadArt.issueAlso) state.alsoInNews = deepClone(leadArt.issueAlso);
      if (leadArt.issuePoll) state.poll = deepClone(leadArt.issuePoll);
      if (leadArt.issueTicker && state.tickerItems?.mode !== "daily") state.tickerItems = deepClone(leadArt.issueTicker);
    }

    writeLsJson(LS_KEYS.STATE, state);
    // Полный снимок; подтверждение сервера приходит отдельно через sync_ack.
    sendPacket({ type: "state_commit", state }, "state", true);
    if (actionLabel) {
      recordRevision(actionLabel, state);
    }
    const st = document.getElementById("editorSyncStatus");
    if (st) {
      st.textContent = "Сохранено на устройстве · отправляется в сеть…";
    }
  }

  /* ------------------------------------------------------------------------
     ВИЗУАЛЬНОЕ СРАВНЕНИЕ ВЕРСИЙ (WORD-DIFF КАК В GOOGLE DOCS)
     ------------------------------------------------------------------------ */
  function computeWordDiffHtml(oldText, newText) {
    const a = String(oldText || "").trim();
    const b = String(newText || "").trim();
    if (a === b) return `<span>${escapeHtml(b || "—")}</span>`;
    if (!a) return `<ins class="diff-ins">${escapeHtml(b)}</ins>`;
    if (!b) return `<del class="diff-del">${escapeHtml(a)}</del>`;

    const wordsA = a.split(/(\s+)/);
    const wordsB = b.split(/(\s+)/);

    if (wordsA.length * wordsB.length > 32000) {
      return `<del class="diff-del">${escapeHtml(a)}</del> → <ins class="diff-ins">${escapeHtml(b)}</ins>`;
    }

    const m = wordsA.length;
    const n = wordsB.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (wordsA[i] === wordsB[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
        else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }

    let i = 0, j = 0;
    const chunks = [];
    while (i < m && j < n) {
      if (wordsA[i] === wordsB[j]) {
        chunks.push({ type: "eq", val: wordsA[i] });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        chunks.push({ type: "del", val: wordsA[i++] });
      } else {
        chunks.push({ type: "ins", val: wordsB[j++] });
      }
    }
    while (i < m) chunks.push({ type: "del", val: wordsA[i++] });
    while (j < n) chunks.push({ type: "ins", val: wordsB[j++] });

    let html = "";
    let idx = 0;
    while (idx < chunks.length) {
      const t = chunks[idx].type;
      let buf = "";
      while (idx < chunks.length && chunks[idx].type === t) {
        buf += chunks[idx].val;
        idx++;
      }
      if (t === "eq") html += escapeHtml(buf);
      else if (t === "del") html += `<del class="diff-del">${escapeHtml(buf)}</del>`;
      else html += `<ins class="diff-ins">${escapeHtml(buf)}</ins>`;
    }
    return html;
  }

  function buildStateDiffRows(prevSnap, currSnap) {
    const rows = [];
    if (!currSnap) return rows;
    if (!prevSnap) {
      rows.push({
        label: "БАЗОВЫЙ СНИМОК САЙТА",
        html: `Содержит выпусков: <strong>${(currSnap.postOrder || []).length}</strong>. Заголовок канала: <ins class="diff-ins">${escapeHtml(currSnap.siteTitle)}</ins>`
      });
      return rows;
    }

    if (prevSnap.siteTitle !== currSnap.siteTitle) {
      rows.push({
        label: "Название канала",
        html: computeWordDiffHtml(prevSnap.siteTitle, currSnap.siteTitle)
      });
    }
    if (prevSnap.siteSubtitle !== currSnap.siteSubtitle) {
      rows.push({
        label: "Подзаголовок шапки",
        html: computeWordDiffHtml(prevSnap.siteSubtitle, currSnap.siteSubtitle)
      });
    }

    const prevIds = new Set(prevSnap.postOrder || Object.keys(prevSnap.articles || {}));
    const currIds = new Set(currSnap.postOrder || Object.keys(currSnap.articles || {}));

    currIds.forEach((id) => {
      if (!prevIds.has(id) && currSnap.articles[id]) {
        rows.push({
          label: "Добавлена новая публикация",
          html: `<ins class="diff-ins">+ ${escapeHtml(currSnap.articles[id].title)}</ins>`
        });
      }
    });

    prevIds.forEach((id) => {
      if (!currIds.has(id) && prevSnap.articles[id]) {
        rows.push({
          label: "Удалена публикация",
          html: `<del class="diff-del">− ${escapeHtml(prevSnap.articles[id].title)}</del>`
        });
      }
    });

    currIds.forEach((id) => {
      if (!prevIds.has(id)) return;
      const a = prevSnap.articles[id] || {};
      const b = currSnap.articles[id] || {};
      const tag = `Выпуск «${(b.title || a.title || id).slice(0, 46)}»`;

      if (a.title !== b.title) {
        rows.push({ label: `${tag} — Заголовок`, html: computeWordDiffHtml(a.title, b.title) });
      }
      if (a.lead !== b.lead) {
        rows.push({ label: `${tag} — Лид (подзаголовок)`, html: computeWordDiffHtml(a.lead, b.lead) });
      }
      if (a.categoryLine !== b.categoryLine || a.badge !== b.badge) {
        rows.push({
          label: `${tag} — Рубрика / плашка`,
          html: computeWordDiffHtml(`${a.badge} | ${a.categoryLine}`, `${b.badge} | ${b.categoryLine}`)
        });
      }
      if (a.bannerImage !== b.bannerImage) {
        rows.push({
          label: `${tag} — Главное фото в центре`,
          html: `<del class="diff-del">Прежнее фото</del> → <ins class="diff-ins">Новое фото баннера</ins>`
        });
      }

      const oldParas = (a.paragraphs || []).map(stripHtml).join("\n\n");
      const newParas = (b.paragraphs || []).map(stripHtml).join("\n\n");
      if (oldParas !== newParas) {
        rows.push({
          label: `${tag} — Текст статьи`,
          html: computeWordDiffHtml(oldParas, newParas).replace(/\n\n/g, "<br><br>")
        });
      }

      if ((a.inlineImages || []).length !== (b.inlineImages || []).length) {
        rows.push({
          label: `${tag} — Встроенные фотографии`,
          html: `Было фото: <del class="diff-del">${(a.inlineImages || []).length}</del> → Стало: <ins class="diff-ins">${(b.inlineImages || []).length}</ins>`
        });
      }
      if ((a.videos || []).length !== (b.videos || []).length) {
        rows.push({
          label: `${tag} — Видеоролики`,
          html: `Было видео: <del class="diff-del">${(a.videos || []).length}</del> → Стало: <ins class="diff-ins">${(b.videos || []).length}</ins>`
        });
      }
      if ((a.docs || []).length !== (b.docs || []).length) {
        rows.push({
          label: `${tag} — Google Документы`,
          html: `Было документов: <del class="diff-del">${(a.docs || []).length}</del> → Стало: <ins class="diff-ins">${(b.docs || []).length}</ins>`
        });
      }

      const oldTicker = (a.issueTicker || []).join(" • ");
      const newTicker = (b.issueTicker || []).join(" • ");
      if (oldTicker !== newTicker) {
        rows.push({
          label: `${tag} — Бегущая строка`,
          html: computeWordDiffHtml(oldTicker, newTicker)
        });
      }
    });

    if (!rows.length) {
      rows.push({
        label: "Контрольная точка",
        html: "Структура и текст выпусков совпадают с предыдущей точкой сохранения."
      });
    }
    return rows;
  }

  function renderHistoryModal() {
    ensureInitialRevision();
    const timelineEl = document.getElementById("historyTimelineCol");
    const detailEl = document.getElementById("historyDetailCol");
    if (!timelineEl || !detailEl) return;

    if (!selectedRevisionId || !revisions.some((r) => r.id === selectedRevisionId)) {
      selectedRevisionId = revisions[0] ? revisions[0].id : null;
    }

    timelineEl.innerHTML = revisions
      .map((rev, idx) => {
        const isCurrent = idx === 0;
        const activeCls = rev.id === selectedRevisionId ? "active" : "";
        return `
          <button type="button" class="history-rev-item ${activeCls}" data-rev-id="${escapeHtml(rev.id)}">
            <div class="history-rev-time">${escapeHtml(formatMskDateTime(rev.ts))}${isCurrent ? " · ТЕКУЩАЯ" : ""}</div>
            <div class="history-rev-action">${escapeHtml(rev.action || "Изменение")}</div>
            <div class="history-rev-author">👤 ${escapeHtml(rev.author || "Редакция")} (${escapeHtml(rev.role || "Админ")})</div>
          </button>
        `;
      })
      .join("");

    timelineEl.querySelectorAll("[data-rev-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedRevisionId = btn.getAttribute("data-rev-id");
        renderHistoryModal();
      });
    });

    const selIdx = revisions.findIndex((r) => r.id === selectedRevisionId);
    const selRev = selIdx >= 0 ? revisions[selIdx] : revisions[0];
    if (!selRev) {
      detailEl.innerHTML = `<div class="disc-empty">История изменений пока пуста.</div>`;
      return;
    }

    const prevRev = selIdx + 1 < revisions.length ? revisions[selIdx + 1] : null;
    const diffRows = buildStateDiffRows(prevRev ? prevRev.stateSnap : null, selRev.stateSnap);
    const snapOrder = (selRev.stateSnap && selRev.stateSnap.postOrder) || [];

    detailEl.innerHTML = `
      <div class="history-diff-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="font-size:13.5px;font-weight:700;color:#eef5ff;">${escapeHtml(selRev.action)}</div>
          <div style="font-size:11.5px;color:#84a3d6;margin-top:3px;">
            Время: <strong>${escapeHtml(formatMskDateTime(selRev.ts))}</strong> · Автор: <strong>${escapeHtml(selRev.author)}</strong> · Выпусков в снимке: <strong>${snapOrder.length}</strong>
          </div>
        </div>
        <button type="button" id="restoreSelectedRevBtn" class="ed-btn ed-btn-primary" style="padding:7px 14px;">
          ↺ Восстановить эту версию
        </button>
      </div>

      <div class="history-diff-card">
        <div class="modal-label">ЧТО ИЗМЕНИЛОСЬ В ЭТОЙ ВЕРСИИ (ЗЕЛЁНЫМ — ДОБАВЛЕНО, КРАСНЫМ — УДАЛЕНО)</div>
        ${diffRows
          .map(
            (r) => `
            <div class="diff-row">
              <div class="diff-field-title">${escapeHtml(r.label)}</div>
              <div>${r.html}</div>
            </div>
          `
          )
          .join("")}
      </div>

      <div class="history-diff-card">
        <div class="modal-label">ПУБЛИКАЦИИ ВНУТРИ ЭТОГО СНИМКА (${snapOrder.length})</div>
        <div style="display:flex;flex-direction:column;gap:5px;font-size:12px;color:#c7d8f4;">
          ${snapOrder
            .map((pid, i) => {
              const pa = selRev.stateSnap.articles && selRev.stateSnap.articles[pid];
              return pa
                ? `<div>${i + 1}. <strong>${escapeHtml(pa.title)}</strong> <span style="color:#6f88b0;">(${escapeHtml(pa.categoryLine || "")})</span></div>`
                : "";
            })
            .join("")}
        </div>
      </div>
    `;

    const restoreBtn = document.getElementById("restoreSelectedRevBtn");
    if (restoreBtn) {
      restoreBtn.hidden=!access().settings;
      restoreBtn.addEventListener("click", () => {
        if (!selRev.stateSnap || !access().settings) return;
        pushUndoBeforeMutation();
        state = normalizeState(selRev.stateSnap);
        currentArticleId = state.activeArticleId || state.postOrder[0] || "post-1";
        viewMode = "article";
        commitStateImmediate(`Восстановлена версия от ${formatMskShort(selRev.ts)}`);
        renderAll();
        closeModal("historyModal");
        showToast("Выбранная версия успешно восстановлена!");
      });
    }
  }

  /* ------------------------------------------------------------------------
     РЕНДЕРИНГ ВСЕГО ИНТЕРФЕЙСА
     ------------------------------------------------------------------------ */
  function renderAll(preserveActiveFocus) {
    if (!state) return;
    workflowUI?.update();
    socialUI?.update();
    readerUI?.update();
    goloUI?.update();
    document.body.classList.toggle("is-editing", isEditing);

    const toolbar = document.getElementById("editorToolbar");
    if (toolbar) toolbar.hidden = !isEditing;

    const editTrigger = document.getElementById("editorToggleBtn");
    if (editTrigger) editTrigger.classList.toggle("is-active", isEditing);

    // Показываем/скрываем кнопки быстрого редактирования
    [
      "bannerQuickEditBtn",
      "addOtherHeadlineBtn",
      "addAlsoNewsBtn",
      "editPollVotesBtn",
      "addSidebarItemBtn",
      "tickerQuickEditBtn"
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = !isEditing;
    });

    const bannedKeysCount = Object.keys(state.bannedUsers || {}).length;
    const bcEl = document.getElementById("bannedCount");
    if (bcEl) bcEl.textContent = String(bannedKeysCount);

    const permissions=access();
    const aiLink=document.getElementById('aiEditorLink');if(aiLink)aiLink.hidden=!CLOUD_ENABLED||!permissions.edit;
    const staffPanel=document.getElementById('staffPanel');
    if(staffPanel)staffPanel.hidden=!CLOUD_ENABLED||!(permissions.manageRoles||permissions.moderate);
    const profileAccess=document.getElementById('profileAccessLabel');if(profileAccess)profileAccess.textContent=CLOUD_ENABLED&&currentUser?'Роль доступа: '+(permissions.label||'Участник')+' · меняется руководителем редакции':'';
    const roleLabel=document.getElementById('myAccessLabel');
    if(roleLabel)roleLabel.textContent=permissions.label||'';
    ['btnResetDefault'].forEach(id=>{const el=document.getElementById(id);if(el)el.hidden=!permissions.settings;});
    const bansButton=document.getElementById('btnBanManager');if(bansButton)bansButton.hidden=!permissions.moderate;
    const topicButton=document.getElementById('newDiscussionTopicBtn');if(topicButton&&CLOUD_ENABLED)topicButton.hidden=false; // guests see it and are asked to register
    const restore=document.getElementById('restoreSelectedRevBtn');if(restore)restore.hidden=!permissions.settings;
    if(CLOUD_ENABLED)['btnAccessSettings','btnVisitorAnalytics'].forEach(id=>{const el=document.getElementById(id);if(el)el.hidden=true;});
    updateUndoRedoButtons();
    renderHeaderBranding(preserveActiveFocus);
    renderUserAccountBadge();
    renderLeftNav();

    const isPortal = viewMode === "home" || viewMode === "section";
    if (!isPortal) { summaryCarouselCleanup(); summaryCarouselCleanup = () => {}; }
    document.getElementById("portalCard").hidden = !isPortal;
    if (isPortal) {
      document.getElementById("mainArticleCard").hidden = true;
      document.getElementById("archiveCard").hidden = true;
      if (viewMode === "home") currentArticleId = Portal.latest(state)[0] || currentArticleId;
      renderPortal();
    } else if (viewMode === "archive") {
      document.getElementById("mainArticleCard").hidden = true;
      document.getElementById("archiveCard").hidden = false;
      renderArchive();
    } else {
      document.getElementById("mainArticleCard").hidden = false;
      document.getElementById("archiveCard").hidden = true;
      renderMainArticle(preserveActiveFocus);
    }

    renderSidebar(preserveActiveFocus);
    renderBottomCards(preserveActiveFocus);
    renderPoll(preserveActiveFocus);
    renderTicker();
    document.getElementById("discussionsCard").hidden = viewMode !== "article";
    renderDiscussions();
    renderChat();
    renderPresenceUI();
  }

  function setEditableText(el, val, preserveFocus) {
    if (!el) return;
    el.contentEditable = (isEditing && (!el.hasAttribute("data-edit") || access().settings)) ? "true" : "false";
    if (preserveFocus && document.activeElement === el) return;
    el.textContent = val || "";
  }

  function renderHeaderBranding(preserveFocus) {
    setEditableText(document.getElementById("siteTitle"), state.siteTitle, preserveFocus);
    setEditableText(document.getElementById("siteSubtitle"), state.siteSubtitle, preserveFocus);
  }

  function cachePublicProfile(raw) {
    if (!Profile || !/^[0-9a-f-]{36}$/i.test(raw?.key || '')) return false;
    const value = Profile.clean({...raw,key:raw.characterId||raw.key});
    if (publicProfiles[value.key]?.updatedAt > value.updatedAt) return false;
    if (JSON.stringify(publicProfiles[value.key]) === JSON.stringify(value)) return false;
    publicProfiles[value.key] = value;
    profileDirectoryVersion++;
    return true;
  }

  function avatarMarkup(user, large) {
    const initials = Profile ? Profile.initials(user?.username) : String(user?.username || 'У').slice(0,2);
    const avatar = user?.avatarData && Profile?.validAvatar(user.avatarData) ? `<img src="${escapeHtml(user.avatarData)}" alt="" decoding="async" />` : escapeHtml(initials);
    return `<span class="profile-avatar ${large ? 'profile-avatar-large' : ''}" aria-hidden="true">${avatar}</span>`;
  }

  function authorProfileMarkup(key, fallbackName) {
    const user = publicProfiles[key] || {username:fallbackName};
    if (!CLOUD_ENABLED || !/^[0-9a-f-]{36}$/i.test(key || '')) return avatarMarkup(user);
    return `<button type="button" class="profile-avatar-button" data-open-profile="${escapeHtml(key)}" aria-label="Профиль: ${escapeHtml(user.username)}">${avatarMarkup(user)}</button>`;
  }

  async function refreshVisibleProfiles(force) {
    if (!cloudClient?.publicProfiles || Date.now() < profileRetryAt) return;
    if (profileRefreshRunning) { profileRefreshAgain = true; return; }
    const keys = [...new Set([currentUser?.characterId||currentUser?.key, ...Object.values(state?.articles||{}).filter(a=>a.bylineMode==='named').map(a=>a.suggestionAuthorId), ...chatMessages.slice().reverse().map(item => item.characterId||item.accountKey), ...discussionComments.slice().reverse().map(item => item.characterId||item.accountKey)])]
      .filter(key => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key || ''));
    const requested = force ? keys : keys.filter(key => !publicProfiles[key]);
    if (!requested.length) return;
    profileRefreshRunning = true;
    let changed = false;
    try {
      for (let offset=0; offset<requested.length; offset+=50) {
        const ids = requested.slice(offset,offset+50);
        const known = Object.fromEntries(ids.filter(key => publicProfiles[key]).map(key => [key,String(publicProfiles[key].updatedAt)]));
        const profiles = await cloudClient.publicProfiles(ids,known);
        for (const profile of profiles) if (ids.includes(profile.key)) changed = cachePublicProfile(profile) || changed;
      }
      if (changed) {
        const own = publicProfiles[currentUser?.characterId||currentUser?.key];
        if (own && own.updatedAt > (currentUser.updatedAt || 0)) {
          currentUser={...currentUser,...own,key:currentUser.key,characterId:currentUser.characterId};
          renderUserAccountBadge();
          if(cloudLive)cloudLive.identity(currentUser);
        }
        renderChat(); renderDiscussions(); renderPublicProfileCard();
      }
    } catch (_) { profileRetryAt=Date.now()+60000; /* old schema must not break reading/chat */ }
    finally {
      profileRefreshRunning=false;
      if (profileRefreshAgain) { profileRefreshAgain=false; void refreshVisibleProfiles(true); }
    }
  }

  async function loadOwnAchievements() {
    const section=document.getElementById('profileAchievementsSection');
    section.hidden=!CLOUD_ENABLED||!currentUser||!cloudClient?.achievements||!window.VocAchievements;
    if(section.hidden)return;
    const owner=currentUser.key,task=++achievementsOwnTask;
    const host=document.getElementById('profileAchievementsList'),status=document.getElementById('profileAchievementsStatus'),button=document.getElementById('profileAchievementsRefresh');
    status.textContent='Загружаем достижения…';button.disabled=true;
    try{
      const data=await cloudClient.achievements();
      if(task!==achievementsOwnTask||currentUser?.key!==owner)return;
      const count=window.VocAchievements.render(host,data,{own:true});
      document.getElementById('profileAchievementCount').textContent=count+' / '+window.VocAchievements.catalog.length;
      status.textContent='Награды сохраняются после получения. Смена персонажа их не сбрасывает.';
    }catch(error){if(task===achievementsOwnTask&&currentUser?.key===owner){host.replaceChildren();document.getElementById('profileAchievementCount').textContent='';status.textContent=error.message;}}
    finally{if(task===achievementsOwnTask&&currentUser?.key===owner)button.disabled=false;}
  }

  async function loadPublicAchievements(key) {
    const section=document.getElementById('memberAchievementsSection'),host=document.getElementById('memberAchievementsList'),status=document.getElementById('memberAchievementsStatus');
    const task=++achievementsPublicTask;host.replaceChildren();status.textContent='';
    section.hidden=!CLOUD_ENABLED||!cloudClient?.achievements||!window.VocAchievements;
    if(section.hidden)return;
    status.textContent='Загружаем достижения…';
    try{
      const data=await cloudClient.achievements(key);
      if(task!==achievementsPublicTask||document.getElementById('memberProfileModal').dataset.profileKey!==key)return;
      window.VocAchievements.render(host,data);status.textContent='Общие награды игрока для всех его персонажей.';
    }catch(_){if(task===achievementsPublicTask&&document.getElementById('memberProfileModal').dataset.profileKey===key)status.textContent='Достижения пока недоступны.';}
  }

  function characterProfileDirty() {
    if(!currentUser)return false;
    return [['profileUsername','username'],['profileRole','role'],['profileBio','bio'],['profileLocation','location']]
      .some(([id,key])=>document.getElementById(id).value.trim()!==String(currentUser[key]||'').trim()) || profileDraftAvatar!==(currentUser.avatarData||'');
  }

  function renderCharacterList() {
    const section=document.getElementById('charactersSection');
    if(!section)return;
    section.hidden=!currentUser||!CLOUD_ENABLED||!cloudClient?.characters;
    if(section.hidden)return;
    const selected=currentUser.characterId||currentUser.key;
    document.getElementById('characterCount').textContent=characterRows.length+' / 3';
    const list=document.getElementById('characterList');list.replaceChildren();
    for(const character of characterRows){
      const button=document.createElement('button');button.type='button';button.className='character-option';
      button.dataset.characterId=character.key;button.setAttribute('aria-pressed',String(character.key===selected));
      button.disabled=characterBusy||profileSaving||profilePreparing;
      button.innerHTML=avatarMarkup(character)+`<span class="character-option-text"><strong>${escapeHtml(character.username)}</strong><small>${escapeHtml(character.role||'Гражданин')}</small></span><span class="character-selected">${character.key===selected?'Выбран':'Выбрать'}</span>`;
      button.onclick=()=>void changeCharacter(character.key);list.append(button);
    }
    const full=characterRows.length>=3;
    document.getElementById('characterCreateForm').hidden=full;
    document.getElementById('characterCreateBtn').disabled=characterBusy||!characterRows.length;
    document.getElementById('characterNewName').disabled=characterBusy||!characterRows.length;
    document.getElementById('characterRetryBtn').disabled=characterBusy;
  }

  async function loadCharacterList() {
    renderCharacterList();
    if(!currentUser||!cloudClient?.characters||characterBusy)return;
    const owner=currentUser.key,task=++characterUiTask;
    const status=document.getElementById('characterStatus');
    characterBusy=true;renderCharacterList();status.textContent='Загружаем персонажей…';
    document.getElementById('characterRetryBtn').hidden=true;
    try{
      const result=await cloudClient.characters();
      if(task!==characterUiTask||currentUser?.key!==owner)return;
      characterRows=result.characters;status.textContent='Выбрано: '+currentUser.username+'. Настройки персонажа — ниже.';
    }catch(error){
      if(task===characterUiTask&&currentUser?.key===owner){status.textContent=error.message;document.getElementById('characterRetryBtn').hidden=false;}
    }finally{if(task===characterUiTask&&currentUser?.key===owner){characterBusy=false;renderCharacterList();}}
  }

  async function changeCharacter(id,createName) {
    if(!currentUser||characterBusy||profileSaving||profilePreparing)return;
    if(createName===undefined&&id===(currentUser.characterId||currentUser.key))return;
    if(window.VocBuildGuard?.outdated){document.getElementById('characterStatus').textContent='Обновите сайт перед сменой персонажа.';return;}
    if(characterProfileDirty()&&!window.confirm('В профиле есть несохранённые изменения. Переключить персонажа без сохранения?'))return;
    const owner=currentUser.key,task=++characterUiTask,status=document.getElementById('characterStatus');
    characterBusy=true;renderCharacterList();setProfileFormBusy(true);
    status.textContent=createName===undefined?'Переключаем персонажа…':'Создаём персонажа…';
    try{
      const saved=createName===undefined?await cloudClient.selectCharacter(id):await cloudClient.createCharacter(createName);
      if(task!==characterUiTask||currentUser?.key!==owner)return;
      const profile={...saved,key:saved.characterId||saved.key};
      characterRows=characterRows.some(value=>value.key===profile.key)?characterRows.map(value=>value.key===profile.key?profile:value):characterRows.concat(profile);
      fillProfileEditor(saved);
      document.getElementById('characterNewName').value='';
      status.textContent=(createName===undefined?'Выбран: ':'Создан и выбран: ')+saved.username+'. Сообщения будут от его имени.';
      void loadOwnAchievements();
      showToast('Персонаж: '+saved.username);
    }catch(error){if(task===characterUiTask&&currentUser?.key===owner)status.textContent=error.message;}
    finally{if(task===characterUiTask&&currentUser?.key===owner){characterBusy=false;setProfileFormBusy(false);renderCharacterList();}}
  }

  function setProfileFormBusy(value) {
    document.querySelectorAll('#personalProfileForm input, #personalProfileForm textarea, #personalProfileForm button').forEach(element => element.disabled=value);
  }

  function fillProfileEditor(user) {
    profileAvatarTask++;profileSaveTask++;
    profileDraftAvatar = user?.avatarData && Profile?.validAvatar(user.avatarData) ? user.avatarData : '';
    document.getElementById('profileUsername').value = user?.username || '';
    document.getElementById('profileBio').value = user?.bio || '';
    document.getElementById('profileRole').value = user?.role || '';
    document.getElementById('profileLocation').value = user?.location || '';
    document.getElementById('profilePhotoInput').value = '';
    document.getElementById('profileSaveStatus').textContent = '';
    document.getElementById('profileSaveStatus').classList.remove('is-error');
    document.getElementById('profileAvatarPreview').innerHTML = avatarMarkup({...user,avatarData:profileDraftAvatar},true);
    setProfileFormBusy(false);
    profileSaving=false;profilePreparing=false;
  }

  async function selectProfilePhoto(file) {
    if (!currentUser || !file || profileSaving || characterBusy) return;
    const task = ++profileAvatarTask, owner=currentUser.key;
    const status = document.getElementById('profileSaveStatus');
    status.textContent='Подготавливаем фото…'; status.classList.remove('is-error');
    setProfileFormBusy(true);profilePreparing=true;
    try {
      const data = await Profile.prepareAvatar(file);
      if (task !== profileAvatarTask || currentUser?.key !== owner) return;
      profileDraftAvatar=data;
      document.getElementById('profileAvatarPreview').innerHTML=avatarMarkup({username:document.getElementById('profileUsername').value,avatarData:data},true);
      status.textContent='Фото готово. Нажмите «Сохранить профиль».';
    } catch (err) { if(task===profileAvatarTask) { status.textContent=err.message; status.classList.add('is-error'); } }
    finally { if(task===profileAvatarTask) { profilePreparing=false;setProfileFormBusy(false); } }
  }

  async function savePersonalProfile(event) {
    event.preventDefault();
    if (profileSaving || profilePreparing || characterBusy || !currentUser) return;
    const form=document.getElementById('personalProfileForm');
    if (!form.reportValidity()) return;
    const status=document.getElementById('profileSaveStatus');
    if (window.VocBuildGuard?.outdated) { status.textContent='Обновите сайт перед изменением профиля.';return; }
    if (!CLOUD_ENABLED || !cloudClient?.saveProfile) { status.textContent='Профили доступны в облачном режиме.';return; }
    const owner=currentUser.key, task=++profileSaveTask;
    const draft={role:document.getElementById('profileRole').value.trim(),username:document.getElementById('profileUsername').value.trim(),bio:document.getElementById('profileBio').value.trim(),location:document.getElementById('profileLocation').value.trim(),avatarData:profileDraftAvatar};
    profileSaving=true; setProfileFormBusy(true);
    status.textContent='Сохраняем профиль в облаке…'; status.classList.remove('is-error');
    try {
      const saved=await cloudClient.saveProfile(draft);
      if(currentUser?.key!==owner || task!==profileSaveTask)return;
      fillProfileEditor(saved);
      const profileKey=saved.characterId||saved.key;
      characterRows=characterRows.map(value=>value.key===profileKey?{...saved,key:profileKey}:value);renderCharacterList();
      document.getElementById('loggedUsernameDisplay').textContent=saved.username;
      document.getElementById('loggedRoleDisplay').textContent='Статус: '+saved.role;
      void loadOwnAchievements();
      status.textContent='Профиль сохранён в облаке.';
      showToast('Профиль сохранён');
    } catch(err) { if(currentUser?.key===owner && task===profileSaveTask) {status.textContent=err.message;status.classList.add('is-error');} }
    finally { if(currentUser?.key===owner && task===profileSaveTask) {profileSaving=false;setProfileFormBusy(false);} }
  }

  function renderPublicProfileCard() {
    const key = document.getElementById('memberProfileModal').dataset.profileKey;
    const user = publicProfiles[key];
    if (!key || !user) return;
    document.getElementById('memberProfileAvatar').innerHTML=avatarMarkup(user,true);
    document.getElementById('memberProfileName').textContent=user.username;
    document.getElementById('memberProfileRole').textContent=user.role;
    document.getElementById('memberProfileAccess').textContent=window.VocAccess?.labels[user.accessRole]||'';
    document.getElementById('memberProfileBio').textContent=user.bio || 'Участник пока не добавил описание.';
    document.getElementById('memberProfileLocation').textContent=user.location ? 'Местоположение: '+user.location : '';
    document.getElementById('memberProfileEditBtn').hidden=key!==(currentUser?.characterId||currentUser?.key);
    const dmButton=document.getElementById('memberProfileMessageBtn');dmButton.hidden=!CLOUD_ENABLED||!socialUI||key===(currentUser?.characterId||currentUser?.key);dmButton.disabled=false;
    const publications=document.getElementById('memberProfilePublications');
    publications.replaceChildren();
    const authored=Object.entries(state.articles||{}).filter(([,a])=>a.bylineMode==='named'&&a.suggestionAuthorId===key);
    publications.hidden=!authored.length;
    if(authored.length){
      const title=document.createElement('h4');title.textContent='Публикации автора';publications.append(title);
      authored.sort(([,a],[,b])=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0)).forEach(([id,a])=>{
        const link=document.createElement('a');link.textContent=a.title||'Публикация';link.href='index.html?post='+encodeURIComponent(id);
        link.onclick=event=>{event.preventDefault();closeModal('memberProfileModal');openPortalArticle(id);};publications.append(link);
      });
    }
    const participation=document.getElementById('memberProfileParticipation');
    if(participation&&participation.dataset.key!==key){participation.dataset.key=key;participation.replaceChildren();void readerUI?.renderProfile(key,participation);}

  }

  async function openMemberProfile(key) {
    if (!/^[0-9a-f-]{36}$/i.test(key || '')) return;
    const modal=document.getElementById('memberProfileModal');modal.dataset.profileKey=key;
    const participation=document.getElementById('memberProfileParticipation');if(participation){delete participation.dataset.key;participation.replaceChildren();}
    document.getElementById('memberProfileName').textContent='Профиль участника';
    document.getElementById('memberProfileAvatar').innerHTML='';
    document.getElementById('memberProfileRole').textContent='';
    document.getElementById('memberProfileAccess').textContent='';
    document.getElementById('memberProfileBio').textContent='Загрузка…';
    document.getElementById('memberProfileLocation').textContent='';
    document.getElementById('memberProfileStatus').textContent='';
    document.getElementById('memberProfilePublications').replaceChildren();document.getElementById('memberProfilePublications').hidden=true;
    document.getElementById('memberProfileEditBtn').hidden=true;document.getElementById('memberProfileMessageBtn').hidden=true;
    renderPublicProfileCard();openModal('memberProfileModal');
    void loadPublicAchievements(key);
    try {
      const profiles=await cloudClient.publicProfiles([key]);
      for(const value of profiles)if(value.key===key)cachePublicProfile(value);
      if(modal.dataset.profileKey!==key)return;
      if(!publicProfiles[key]) { document.getElementById('memberProfileStatus').textContent='Профиль не найден.';document.getElementById('memberProfileBio').textContent=''; }
      renderPublicProfileCard();
    }catch(err){if(modal.dataset.profileKey===key) { document.getElementById('memberProfileStatus').textContent=err.message;if(!publicProfiles[key])document.getElementById('memberProfileBio').textContent=''; }}
  }

  function renderUserAccountBadge() {
    const hdrLbl = document.getElementById("headerUserLabel");
    const headerAvatar = document.getElementById('headerAvatar');
    if(headerAvatar) headerAvatar.innerHTML = currentUser ? avatarMarkup(currentUser) : '👤';
    const chatNick = document.getElementById("chatCurrentNick");
    const fullChatNick = document.getElementById("fullChatNickLabel");
    if (currentUser && currentUser.username) {
      if (hdrLbl) hdrLbl.textContent = currentUser.username;
      if (chatNick) chatNick.textContent = currentUser.username;
      if (fullChatNick) fullChatNick.textContent = currentUser.username;
    } else if (isAdminUnlocked) {
      if (hdrLbl) hdrLbl.textContent = "Редакция";
      if (chatNick) chatNick.textContent = "Редакция";
      if (fullChatNick) fullChatNick.textContent = "Редакция";
    } else {
      if (hdrLbl) hdrLbl.textContent = "Вход";
      if (chatNick) chatNick.textContent = "Войти";
      if (fullChatNick) fullChatNick.textContent = "Профиль / Вход";
    }
  }

  function revealSectionBranch(id, includeSelf) {
    const sections = new Map(Portal.sections(state).map(item => [item.id,item]));
    let item = sections.get(id);
    if (includeSelf && item) expandedSectionIds.add(item.id);
    const seen = new Set();
    while (item?.parentId && !seen.has(item.parentId)) {
      seen.add(item.parentId);
      expandedSectionIds.add(item.parentId);
      item = sections.get(item.parentId);
    }
  }

  function renderLeftNav() {
    const navEl = document.getElementById("leftNav");
    if (!navEl) return;
    const focusedId = navEl.contains(document.activeElement) ? document.activeElement.dataset.navId : null;
    const sections = Portal.sections(state);
    const byId = new Map(sections.map(item => [item.id,item]));
    const children = new Map();
    sections.forEach(item => {
      if (!children.has(item.parentId)) children.set(item.parentId,[]);
      children.get(item.parentId).push(item);
    });
    for (const id of expandedSectionIds) if (!byId.has(id)) expandedSectionIds.delete(id);
    const activeNav = viewMode === "article" ? Portal.sectionOf(state, getCurrentArticle() || {}) : currentNavId;
    const activePath = [];
    let active = byId.get(activeNav);
    while (active) { activePath.unshift(active.id); active=byId.get(active.parentId); }
    const revealPath = JSON.stringify([viewMode,activeNav,activePath]);
    // Reveal routes reached from articles/home cards or after a remote reparent.
    // Do not reopen a deliberately collapsed branch on ordinary re-renders.
    if (revealPath !== lastNavRevealPath) {
      revealSectionBranch(activeNav,viewMode === "article");
      lastNavRevealPath = revealPath;
    }
    const groupIds = new Map(sections.map((item,index) => [item.id,"section-children-"+index]));
    function itemMarkup(item) {
      const nested = children.get(item.id) || [];
      const expanded = expandedSectionIds.has(item.id);
      const isActive = activeNav === item.id;
      const isAncestor = !isActive && activePath.includes(item.id);
      return `<div class="voc-nav-branch">
        <button type="button" class="voc-nav-item ${isActive ? "active" : ""} ${isAncestor ? "has-active-child" : ""}"
          data-nav-id="${escapeHtml(item.id)}" ${isActive ? 'aria-current="page"' : ''}
          ${nested.length ? `aria-expanded="${expanded}" aria-controls="${groupIds.get(item.id)}" title="Открыть раздел · ${expanded ? 'Свернуть' : 'Раскрыть'} подразделы"` : ''}>
          <span class="voc-nav-name">${escapeHtml(item.label)}</span>
          ${nested.length ? `<span class="voc-nav-chevron" aria-hidden="true">${expanded ? '▾' : '▸'}</span>` : ''}
        </button>
        ${nested.length ? `<div id="${groupIds.get(item.id)}" class="voc-nav-children" role="group" aria-label="${escapeHtml('Подразделы: '+item.label)}" ${expanded ? '' : 'hidden'}>${nested.map(itemMarkup).join('')}</div>` : ''}
      </div>`;
    }
    navEl.innerHTML = (state.navItems || []).filter(item => !byId.get(item.id)?.parentId).map(itemMarkup).join('') +
      (canChangeSettings() ? '<button type="button" id="manageSectionsBtn" class="ed-btn section-manage-button">⚙ Разделы и подразделы</button>' : '');
    document.getElementById('manageSectionsBtn')?.addEventListener('click', () => openSectionManager());
    navEl.querySelectorAll('[data-nav-id]').forEach(button => button.addEventListener('click', () => {
      const id=button.dataset.navId;
      const navObj=(state.navItems || []).find(item=>item.id===id);
      if (!navObj) return;
      if (children.has(id)) {
        if (viewMode==='section' && currentNavId===id) {
          if (expandedSectionIds.has(id)) expandedSectionIds.delete(id);
          else expandedSectionIds.add(id);
          renderLeftNav();
          return;
        }
        expandedSectionIds.add(id);
      }
      revealSectionBranch(id,false);
      currentNavId=id;
      if (id==='archive') { viewMode='archive';archivePage=1; }
      else if (id==='main') viewMode='home';
      else {viewMode='section';sectionPage=1;}
      renderAll();
    }));
    if (focusedId) {
      const target=Array.from(navEl.querySelectorAll('[data-nav-id]')).find(button=>button.dataset.navId===focusedId);
      if (target && !target.closest('[hidden]')) target.focus({preventScroll:true});
    }
  }

  function sectionOptionLabel(item) {
    return "— ".repeat(item.depth || 0) + item.label;
  }

  function openSectionManager(editId, presetParent) {
    if (!canChangeSettings()) return;
    const list = Portal.sections(state);
    const selected = list.find(item => item.id === editId);
    const excluded = selected ? Portal.descendants(state, selected.id) : new Set();
    openUtilityModal("РАЗДЕЛЫ И ПОДРАЗДЕЛЫ", `
      <p class="modal-hint">Разделы и вложенные подразделы имеют свои ленты. Лента родителя включает публикации подразделов. Удаление переносит посты в выбранный раздел, не стирая их.</p>
      <div class="modal-block">
        <label class="modal-label" for="sectionName">${selected ? "РЕДАКТИРОВАНИЕ РАЗДЕЛА" : "НОВЫЙ РАЗДЕЛ"}</label>
        <input id="sectionName" class="voc-input" maxlength="80" value="${escapeHtml(selected?.label || "")}" placeholder="Название раздела" />
        <label class="modal-label" for="sectionParent">РОДИТЕЛЬСКИЙ РАЗДЕЛ</label>
        <select id="sectionParent" class="voc-input"><option value="">Без родителя — основной раздел</option>${list.filter(item => !excluded.has(item.id)).map(item => `<option value="${escapeHtml(item.id)}" ${item.id === (selected?.parentId || presetParent) ? "selected" : ""}>${escapeHtml(sectionOptionLabel(item))}</option>`).join("")}</select>
        <p id="sectionError" class="form-error" role="alert" hidden></p>
        <div class="section-manager-actions"><button type="button" id="saveSectionBtn" class="ed-btn ed-btn-primary">${selected ? "Сохранить изменения" : "Добавить раздел"}</button>${selected ? '<button type="button" id="newSectionBtn" class="ed-btn">＋ Новый раздел</button>' : ""}</div>
      </div>
      <div class="section-manager-list">${list.map(item => `<div class="section-manager-row" style="--section-depth:${item.depth}"><strong>${escapeHtml(sectionOptionLabel(item))}</strong><div class="section-manager-actions"><button type="button" class="ed-btn" data-section-edit="${escapeHtml(item.id)}">Изменить</button><button type="button" class="ed-btn" data-section-child="${escapeHtml(item.id)}">＋ Подраздел</button><button type="button" class="ed-btn" data-section-up="${escapeHtml(item.id)}">↑</button><button type="button" class="ed-btn" data-section-remove="${escapeHtml(item.id)}">Удалить</button></div></div>`).join("")}</div>
    `, body => {
      body.querySelector('#saveSectionBtn').onclick = () => {
        const draft = deepClone(state);
        try {
          Portal.saveSection(draft, {id: selected?.id || uid('section'), label:body.querySelector('#sectionName').value, parentId:body.querySelector('#sectionParent').value});
          pushUndoBeforeMutation(); state = normalizeState(draft);
          commitStateImmediate(selected ? "Изменён раздел" : "Добавлен раздел");
          renderAll(); openSectionManager();
        } catch (err) { const error = body.querySelector('#sectionError'); error.hidden=false; error.textContent=err.message; }
      };
      body.querySelector('#newSectionBtn')?.addEventListener('click', () => openSectionManager());
      body.querySelectorAll('[data-section-edit]').forEach(button => button.onclick = () => openSectionManager(button.dataset.sectionEdit));
      body.querySelectorAll('[data-section-child]').forEach(button => button.onclick = () => openSectionManager(null, button.dataset.sectionChild));
      body.querySelectorAll('[data-section-up]').forEach(button => button.onclick = () => {
        const siblings = list.filter(item => item.parentId === list.find(row => row.id === button.dataset.sectionUp).parentId);
        const position = siblings.findIndex(item => item.id === button.dataset.sectionUp);
        if (position < 1) return;
        pushUndoBeforeMutation();
        const nav = state.navItems;
        const i = nav.findIndex(item => item.id === siblings[position].id), j = nav.findIndex(item => item.id === siblings[position-1].id);
        [nav[i], nav[j]] = [nav[j], nav[i]];
        state = normalizeState(state);
        commitStateImmediate("Изменён порядок разделов"); renderAll(); openSectionManager();
      });
      body.querySelectorAll('[data-section-remove]').forEach(button => button.onclick = () => openRemoveSectionModal(button.dataset.sectionRemove));
    });
  }

  function openRemoveSectionModal(id) {
    if (!canChangeSettings()) return;
    const removed = Portal.descendants(state,id);
    const remaining = Portal.sections(state).filter(item => !removed.has(item.id));
    if (!remaining.length) { showToast("Нельзя удалить все разделы. Создайте другой раздел для переноса публикаций."); return; }
    openUtilityModal("УДАЛЕНИЕ РАЗДЕЛА", `<p class="modal-hint">Будет удалён раздел и его подразделы. Все их публикации будут перенесены — сами посты останутся.</p><label class="modal-label" for="sectionMoveTarget">КУДА ПЕРЕНЕСТИ ПУБЛИКАЦИИ</label><select id="sectionMoveTarget" class="voc-input">${remaining.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(sectionOptionLabel(item))}</option>`).join("")}</select><div class="section-manager-actions"><button type="button" id="confirmRemoveSection" class="ed-btn ed-btn-danger">Удалить раздел и перенести посты</button><button type="button" id="cancelRemoveSection" class="ed-btn">Отмена</button></div>`, body => {
      body.querySelector('#cancelRemoveSection').onclick = () => openSectionManager();
      body.querySelector('#confirmRemoveSection').onclick = () => {
        const target = body.querySelector('#sectionMoveTarget').value;
        const draft = deepClone(state);
        Portal.removeSection(draft,id,target);
        pushUndoBeforeMutation(); state = normalizeState(draft);
        if (removed.has(currentNavId)) { currentNavId=target; viewMode='section'; }
        commitStateImmediate("Удалён раздел, публикации перенесены");
        renderAll(); openSectionManager();
      };
    });
  }

  function applyBannerStyleToElement(el, imgUrl, styleObj) {
    if (!el) return;
    const st = Object.assign({ saturate: 45, brightness: 94, contrast: 104, posY: 36 }, styleObj || {});
    el.style.backgroundImage = imgUrl ? `url("${imgUrl}")` : "none";
    el.style.backgroundPosition = `center ${Number(st.posY) || 36}%`;
    el.style.filter = `saturate(${Number(st.saturate)}%) brightness(${Number(st.brightness)}%) contrast(${Number(st.contrast)}%)`;
  }

  function renderMainArticle(preserveFocus) {
    const art = getCurrentArticle();
    if (!art) return;

    applyBannerStyleToElement(document.getElementById("heroBg"), art.bannerImage, art.bannerStyle);

    document.getElementById('mainArticleCard').classList.toggle('editorial-reading',Boolean(art.aiGenerated));
    const publicArt = isEditing ? art : Portal.displayArticle(art);
    const eventTag = document.getElementById("articleEventTag");
    eventTag.textContent = Portal.priority(art,state).label;
    eventTag.dataset.priority = Portal.priority(art,state).id;
    setEditableText(document.getElementById("articleBadge"), publicArt.badge || "ГОРЯЧИЕ НОВОСТИ", preserveFocus);
    setEditableText(document.getElementById("articleCategory"), publicArt.categoryLine || "КОРУСАНТ", preserveFocus);
    setEditableText(document.getElementById("articleTitle"), art.title || "", preserveFocus);
    setEditableText(document.getElementById("articleLead"), art.lead || "", preserveFocus);
    const byline=document.getElementById('articleAuthorByline');byline.replaceChildren();byline.hidden=!art.bylineMode;
    if(art.bylineMode==='named'&&/^[0-9a-f-]{36}$/i.test(art.suggestionAuthorId||'')){
      byline.append(document.createTextNode('Автор: '));const link=document.createElement('button');link.type='button';link.className='profile-author-link';link.textContent=art.author||'Автор материала';link.dataset.openProfile=art.suggestionAuthorId;link.onclick=()=>void openMemberProfile(art.suggestionAuthorId);byline.append(link);
    }else if(art.bylineMode){byline.textContent='Материал редакции «Голос Корусанта»';}


    const dateStamp = document.getElementById("articleDateStamp");
    if (dateStamp) {
      const stamp=new Date(Number(art.createdAt));
      dateStamp.textContent = art.createdAt&&Number.isFinite(stamp.getTime())?"Опубликовано: "+formatMskDateTime(Number(art.createdAt)):"Дата публикации не указана";
      if(art.createdAt&&Number.isFinite(stamp.getTime()))dateStamp.dateTime=stamp.toISOString();else dateStamp.removeAttribute("datetime");
    }

    // Абзацы текста
    const bodyEl = document.getElementById("articleBody");
    if (bodyEl && !(preserveFocus && bodyEl.contains(document.activeElement))) {
      bodyEl.innerHTML = (art.paragraphs || []).map((html,index)=>({html,index}))
        .filter(p=>isEditing || !Portal.isLegacyAiNotice(art,p.html))
        .map(
          ({html:pHtml,index:idx}) => `
          <div class="voc-paragraph-wrap ${String(pHtml).startsWith('Иллюстрация:') ? 'editorial-credit' : ''}" style="position:relative;">
            <p class="voc-paragraph" data-para-idx="${idx}" contenteditable="${isEditing ? "true" : "false"}">${sanitizeRichParagraph(pHtml)}</p>
            ${isEditing && art.paragraphs.length > 1 ? `<button type="button" class="para-delete-btn" data-del-para="${idx}" title="Удалить абзац">✕</button>` : ""}
          </div>
        `
        )
        .join("");

      bodyEl.querySelectorAll("[data-para-idx]").forEach((pEl) => {
        pEl.addEventListener("focus", () => {
          if (!undoCaptureBase) undoCaptureBase = deepClone(state);
        });
        pEl.addEventListener("mouseup", saveCurrentSelection);
        pEl.addEventListener("keyup", saveCurrentSelection);
        pEl.addEventListener("input", () => {
          const idx = Number(pEl.getAttribute("data-para-idx"));
          if (undoCaptureBase) {
            pushUndoSnapshotDirect(undoCaptureBase);
            undoCaptureBase = null;
          }
          art.paragraphs[idx] = sanitizeRichParagraph(pEl.innerHTML);
          scheduleStateCommit(`Редактирование текста: «${(art.title || "").slice(0, 36)}»`);
        });
      });

      bodyEl.querySelectorAll("[data-del-para]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-del-para"));
          pushUndoBeforeMutation();
          art.paragraphs.splice(idx, 1);
          commitStateImmediate("Удалён абзац публикации");
          renderMainArticle();
        });
      });
    }

    renderInlineImages(art);
    renderArticleVideos(art);
    renderArticleDocs(art);
    const sectionTools = document.getElementById("articleSectionTools");
    sectionTools.hidden = !isEditing;
    const sectionSelect = document.getElementById("articleSectionSelect");
    sectionSelect.innerHTML = Portal.sections(state).map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(sectionOptionLabel(item))}</option>`).join("");
    sectionSelect.value = Portal.sectionOf(state, art);
    sectionSelect.onchange = () => {
      if (!isEditing) return;
      pushUndoBeforeMutation();
      art.sectionId = sectionSelect.value;
      commitStateImmediate("Публикация перенесена в другой раздел");
      renderAll();
    };
    const prioritySelect = document.getElementById('articlePrioritySelect');
    prioritySelect.innerHTML = Portal.eventLabels(state).map(p=>`<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('');
    prioritySelect.value = Portal.priority(art,state).id;
    document.getElementById('manageEventLabelsBtn').hidden=!access().settings;
    const linksButton=document.getElementById('articleLinksBtn');
    if(linksButton&&window.VocReaderModel){
      const linkedId=currentArticleId,linked=window.VocReaderModel.links(state,linkedId);
      linksButton.textContent=linked.length?`🔗 Связано с публикациями: ${linked.length}`:'🔗 Связать с публикациями';
      linksButton.onclick=()=>{if(isEditing)openArticleLinks(linkedId);};
    }
    prioritySelect.onchange = () => {
      if (!isEditing) return;
      pushUndoBeforeMutation();
      art.newsPriority = prioritySelect.value;
      commitStateImmediate('Изменена метка события');
      renderAll();
    };
    renderPostPager();
  }

  function pushUndoSnapshotDirect(snap) {
    undoStack.push(snap);
    if (undoStack.length > 30) undoStack.shift();
    redoStack.length = 0;
    updateUndoRedoButtons();
  }

  function renderInlineImages(art) {
    const box = document.getElementById("articleInlineImages");
    if (!box) return;
    const list = art.inlineImages || [];
    if (!list.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    box.hidden = false;
    box.innerHTML = list
      .map((img, idx) => {
        const controls = isEditing
          ? `
          <div class="media-ctrl-group">
            <button type="button" class="mod-mini-btn" data-img-layout="${idx}" title="Переключить вид (сбоку / по центру)">⇄ Вид</button>
            <button type="button" class="mod-mini-btn" data-img-edit="${idx}" title="Заменить фото или подпись">✎</button>
            <button type="button" class="mod-mini-btn danger" data-img-del="${idx}" title="Удалить фото">✕</button>
          </div>`
          : "";

        if (img.layout === "side") {
          return `
            <div class="inline-side-row">
              ${img.caption ? `<div class="inline-side-caption">${escapeHtml(img.caption)}</div>` : ""}
              <div class="inline-img-card" style="width:${Math.min(100, Math.max(25, Number(img.width) || 52))}%;">
                <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.caption || art.title)}" loading="lazy" />
                ${isEditing ? `<div class="media-caption-bar"><span>Фото #${idx + 1} (сбоку)</span>${controls}</div>` : ""}
              </div>
            </div>
          `;
        }

        return `
          <div class="inline-img-card" style="max-width:${Math.min(100, Math.max(30, Number(img.width) || 92))}%;margin:0 auto;">
            <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.caption || art.title)}" loading="lazy" />
            ${
              img.caption || isEditing
                ? `<div class="media-caption-bar">
                    <span>${escapeHtml(img.caption || "")}</span>
                    ${controls}
                  </div>`
                : ""
            }
          </div>
        `;
      })
      .join("");

    box.querySelectorAll("[data-img-layout]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-img-layout"));
        pushUndoBeforeMutation();
        const item = art.inlineImages[idx];
        item.layout = item.layout === "side" ? "center" : "side";
        item.width = item.layout === "side" ? 52 : 90;
        commitStateImmediate("Изменён макет встроенного фото");
        renderInlineImages(art);
      });
    });

    box.querySelectorAll("[data-img-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-img-edit"));
        openInlineImageModal(idx);
      });
    });

    box.querySelectorAll("[data-img-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-img-del"));
        pushUndoBeforeMutation();
        art.inlineImages.splice(idx, 1);
        commitStateImmediate("Удалено встроенное фото из статьи");
        renderInlineImages(art);
      });
    });
  }

  function safeWebResource(raw) {
    const value=String(raw||'').trim();
    if(!value)return '';
    try {const parsed=new URL(value,document.baseURI);return ['https:','http:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password?value:'';}catch(_){return '';}
  }

  function parseVideoEmbed(rawUrl) {
    const value=String(rawUrl||'').trim();
    const url=/^data:video\/(mp4|webm|ogg);base64,[A-Za-z0-9+/]+=*$/i.test(value)?value:safeWebResource(value);
    if (!url) return null;

    if (/^data:video\//i.test(url) || /\.(mp4|webm|ogg)(\?.*)?$/i.test(url) || url.startsWith("assets/uploads/")) {
      return { kind: "native", src: url };
    }

    // YouTube
    let m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,15})/i);
    if (m) {
      return { kind: "iframe", src: `https://www.youtube.com/embed/${m[1]}?rel=0` };
    }

    // VK Video
    if (/vk\.com\/video_ext\.php/i.test(url)) {
      return { kind: "iframe", src: url };
    }
    m = url.match(/(?:vk\.com|vkvideo\.ru)\/(?:video|clip)(-?\d+)_(\d+)/i);
    if (m) {
      return { kind: "iframe", src: `https://vk.com/video_ext.php?oid=${m[1]}&id=${m[2]}&hd=2` };
    }

    // RuTube
    m = url.match(/rutube\.ru\/(?:video|play\/embed)\/([a-f0-9]{20,40})/i);
    if (m) {
      return { kind: "iframe", src: `https://rutube.ru/play/embed/${m[1]}` };
    }

    return { kind: "iframe", src: url };
  }

  function renderArticleVideos(art) {
    const box = document.getElementById("articleVideos");
    if (!box) return;
    const list = art.videos || [];
    const sig = JSON.stringify({ id: art.id, edit: isEditing, list });
    if (box.dataset.renderSig === sig) return;
    box.dataset.renderSig = sig;

    if (!list.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    box.hidden = false;
    box.innerHTML = list
      .map((vid, idx) => {
        const parsed = parseVideoEmbed(vid.url);
        if (!parsed) return "";
        const playerHtml =
          parsed.kind === "native"
            ? `<video src="${escapeHtml(parsed.src)}" controls preload="metadata"></video>`
            : `<iframe src="${escapeHtml(parsed.src)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen loading="lazy"></iframe>`;

        return `
          <div class="video-card">
            <div class="video-frame-wrap">${playerHtml}</div>
            <div class="media-caption-bar">
              <span>🎬 ${escapeHtml(vid.title || "Видеоматериал выпуска")}</span>
              ${
                isEditing
                  ? `<div class="media-ctrl-group">
                      <button type="button" class="mod-mini-btn danger" data-vid-del="${idx}">✕ Удалить видео</button>
                    </div>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    box.querySelectorAll("[data-vid-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-vid-del"));
        pushUndoBeforeMutation();
        art.videos.splice(idx, 1);
        commitStateImmediate("Удалён видеоролик из выпуска");
        renderArticleVideos(art);
      });
    });
  }

  /* ------------------------------------------------------------------------
     GOOGLE ДОКУМЕНТЫ / ТАБЛИЦЫ / ПРЕЗЕНТАЦИИ / ФОРМЫ / DRIVE (LIVE ПРЕВЬЮ)
     ------------------------------------------------------------------------ */
  function parseGoogleDocLink(rawUrl) {
    const url = String(rawUrl || "").trim();
    if (!url) return null;

    // 1. Опубликованный в веб Google Документ (/document/d/e/.../pub)
    let m = url.match(/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]{15,})/i);
    if (m) {
      const base = `https://docs.google.com/document/d/e/${m[1]}/pub`;
      return {
        icon: "📄",
        kindLabel: "GOOGLE ДОКУМЕНТ",
        defaultTitle: "Официальный документ Голонета",
        embedUrl: `${base}?embedded=true`,
        openUrl: base
      };
    }

    // 2. Обычная ссылка Google Документа (/document/d/<ID>/edit или /view)
    m = url.match(/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/i);
    if (m) {
      return {
        icon: "📄",
        kindLabel: "GOOGLE ДОКУМЕНТ",
        defaultTitle: "Официальный документ Голонета",
        embedUrl: `https://docs.google.com/document/d/${m[1]}/preview`,
        openUrl: `https://docs.google.com/document/d/${m[1]}/edit`
      };
    }

    // 3. Опубликованная Google Таблица (/spreadsheets/d/e/.../pubhtml)
    m = url.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]{15,})/i);
    if (m) {
      const base = `https://docs.google.com/spreadsheets/d/e/${m[1]}/pubhtml`;
      return {
        icon: "📊",
        kindLabel: "GOOGLE ТАБЛИЦА",
        defaultTitle: "Реестр / Таблица Голонета",
        embedUrl: `${base}?widget=true&headers=false`,
        openUrl: base
      };
    }

    // 4. Обычная Google Таблица (/spreadsheets/d/<ID>)
    m = url.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/i);
    if (m) {
      return {
        icon: "📊",
        kindLabel: "GOOGLE ТАБЛИЦА",
        defaultTitle: "Реестр / Таблица Голонета",
        embedUrl: `https://docs.google.com/spreadsheets/d/${m[1]}/preview`,
        openUrl: `https://docs.google.com/spreadsheets/d/${m[1]}/edit`
      };
    }

    // 5. Google Презентация (/presentation/d/e/... или /presentation/d/<ID>)
    m = url.match(/docs\.google\.com\/presentation\/(?:u\/\d+\/)?d\/(e\/[A-Za-z0-9_-]{15,}|[A-Za-z0-9_-]{15,})/i);
    if (m) {
      return {
        icon: "📑",
        kindLabel: "GOOGLE ПРЕЗЕНТАЦИЯ",
        defaultTitle: "Брифинг / Презентация",
        embedUrl: `https://docs.google.com/presentation/d/${m[1]}/embed?start=false&loop=false`,
        openUrl: `https://docs.google.com/presentation/d/${m[1]}/preview`
      };
    }

    // 6. Google Форма (/forms/d/e/... или /forms/d/<ID>)
    m = url.match(/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/(e\/[A-Za-z0-9_-]{15,}|[A-Za-z0-9_-]{15,})/i);
    if (m) {
      return {
        icon: "📝",
        kindLabel: "GOOGLE ФОРМА",
        defaultTitle: "Анкета / Форма Республики",
        embedUrl: `https://docs.google.com/forms/d/${m[1]}/viewform?embedded=true`,
        openUrl: `https://docs.google.com/forms/d/${m[1]}/viewform`
      };
    }

    // 7. Файл или PDF на Google Диске (drive.google.com/file/d/<ID> или drive.google.com/open?id=<ID>)
    m =
      url.match(/drive\.google\.com\/file\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/i) ||
      url.match(/drive\.google\.com\/open\?[^#\s]*id=([A-Za-z0-9_-]{15,})/i);
    if (m) {
      return {
        icon: "📁",
        kindLabel: "ФАЙЛ GOOGLE DRIVE",
        defaultTitle: "Архивный файл Республики",
        embedUrl: `https://drive.google.com/file/d/${m[1]}/preview`,
        openUrl: `https://drive.google.com/file/d/${m[1]}/view`
      };
    }

    return null;
  }

  function openFullscreenDocViewer(embedUrl, openUrl, title) {
    const titleEl = document.getElementById("docViewerTitle");
    const extEl = document.getElementById("docViewerExternalLink");
    const frameEl = document.getElementById("docViewerFrame");
    if (titleEl) titleEl.textContent = "📄 " + (title || "ПРОСМОТР ДОКУМЕНТА ГОЛОНЕТА");
    if (extEl) extEl.href = safeWebResource(openUrl || embedUrl) || "#";
    if (frameEl) frameEl.src = safeWebResource(embedUrl) || "about:blank";
    openModal("docViewerModal");
  }

  function renderArticleDocs(art) {
    const box = document.getElementById("articleDocs");
    if (!box) return;
    const list = art.docs || [];
    const sig = JSON.stringify({ id: art.id, edit: isEditing, list });
    if (box.dataset.renderSig === sig) return;
    box.dataset.renderSig = sig;

    if (!list.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    box.hidden = false;
    box.innerHTML = list
      .map((doc, idx) => {
        const parsed = parseGoogleDocLink(doc.url) || {
          icon: "📄",
          kindLabel: "ДОКУМЕНТ",
          defaultTitle: "Прикреплённый документ",
          embedUrl: safeWebResource(doc.url) || "about:blank",
          openUrl: safeWebResource(doc.url) || "#"
        };
        const title = doc.title || parsed.defaultTitle;
        const tallCls = doc.tall ? "is-tall" : "";

        return `
          <div class="gdoc-card" data-doc-card="${idx}">
            <div class="gdoc-header">
              <div class="gdoc-header-left">
                <span class="gdoc-badge">${parsed.icon} ${escapeHtml(parsed.kindLabel)}</span>
                <span class="gdoc-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
              </div>
              <div class="gdoc-actions">
                <button type="button" class="mod-mini-btn" data-doc-full="${idx}" title="Открыть крупно на весь экран сайта">🔍 На весь экран</button>
                <button type="button" class="mod-mini-btn" data-doc-tall="${idx}" title="Изменить высоту окна документа">${doc.tall ? "⤡ Компактно" : "⤢ Развернуть"}</button>
                <a class="mod-mini-btn gdoc-btn-link" href="${escapeHtml(parsed.openUrl)}" target="_blank" rel="noopener noreferrer" title="Открыть оригинал в Google">↗ Оригинал</a>
                ${
                  isEditing
                    ? `<button type="button" class="mod-mini-btn" data-doc-edit="${idx}" title="Изменить название или ссылку">✎</button>
                       <button type="button" class="mod-mini-btn danger" data-doc-del="${idx}" title="Удалить документ из выпуска">✕</button>`
                    : ""
                }
              </div>
            </div>
            <div class="gdoc-frame-wrap ${tallCls}">
              <iframe src="${escapeHtml(parsed.embedUrl)}" loading="lazy" allowfullscreen></iframe>
            </div>
          </div>
        `;
      })
      .join("");

    box.querySelectorAll("[data-doc-full]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-doc-full"));
        const doc = art.docs[idx];
        if (!doc) return;
        const parsed = parseGoogleDocLink(doc.url) || { embedUrl: safeWebResource(doc.url) || "about:blank", openUrl: safeWebResource(doc.url) || "#", defaultTitle: "Документ" };
        openFullscreenDocViewer(parsed.embedUrl, parsed.openUrl, doc.title || parsed.defaultTitle);
      });
    });

    box.querySelectorAll("[data-doc-tall]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-doc-tall"));
        const doc = art.docs[idx];
        if (!doc) return;
        doc.tall = !doc.tall;
        if (isEditing) {
          scheduleStateCommit("Изменён размер окна Google Документа");
        }
        renderArticleDocs(art);
      });
    });

    box.querySelectorAll("[data-doc-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-doc-edit"));
        openAttachDocModal(idx);
      });
    });

    box.querySelectorAll("[data-doc-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-doc-del"));
        pushUndoBeforeMutation();
        art.docs.splice(idx, 1);
        commitStateImmediate("Удалён Google Документ из выпуска");
        renderArticleDocs(art);
      });
    });
  }

  function renderTextAndGoogleEmbeds(rawText, mode) {
    const str = String(rawText || "");
    const urlRegex = /https?:\/\/[^\s<>"]+/gi;
    let lastIndex = 0;
    let htmlText = "";
    const foundDocs = [];
    const seenEmbeds = new Set();
    let match;

    while ((match = urlRegex.exec(str)) !== null) {
      htmlText += escapeHtml(str.slice(lastIndex, match.index));
      let fullMatch = match[0];
      let trailing = "";
      while (/[.,;:!?)]$/.test(fullMatch)) {
        trailing = fullMatch.slice(-1) + trailing;
        fullMatch = fullMatch.slice(0, -1);
      }
      const parsedDoc = parseGoogleDocLink(fullMatch);
      const linkLabel = parsedDoc ? `${parsedDoc.icon} ${parsedDoc.kindLabel}` : fullMatch;
      htmlText += `<a class="msg-inline-link" href="${escapeHtml(fullMatch)}" target="_blank" rel="noopener noreferrer">${escapeHtml(linkLabel)}</a>${escapeHtml(trailing)}`;

      if (parsedDoc && !seenEmbeds.has(parsedDoc.embedUrl) && foundDocs.length < 3) {
        seenEmbeds.add(parsedDoc.embedUrl);
        foundDocs.push(parsedDoc);
      }
      lastIndex = match.index + match[0].length;
    }
    htmlText += escapeHtml(str.slice(lastIndex));

    if (!foundDocs.length) return htmlText;

    const embedsHtml = foundDocs
      .map((d) => {
        if (mode === "chat") {
          return `
            <div class="gdoc-chat-embed">
              <div class="gdoc-chat-head">
                <span>${d.icon} ${escapeHtml(d.kindLabel)}</span>
              </div>
              <div class="gdoc-chat-frame-wrap">
                <iframe src="${escapeHtml(d.embedUrl)}" loading="lazy"></iframe>
              </div>
              <div class="gdoc-chat-foot">
                <button type="button" class="mod-mini-btn" data-open-docview="${escapeHtml(d.embedUrl)}" data-open-docorig="${escapeHtml(d.openUrl)}" data-open-doctitle="${escapeHtml(d.defaultTitle)}">🔍 На весь экран</button>
                <a class="mod-mini-btn" href="${escapeHtml(d.openUrl)}" target="_blank" rel="noopener noreferrer">↗ Открыть</a>
              </div>
            </div>
          `;
        }

        return `
          <div class="gdoc-inline-embed">
            <div class="gdoc-header" style="padding:7px 10px;">
              <div class="gdoc-header-left">
                <span class="gdoc-badge">${d.icon} ${escapeHtml(d.kindLabel)}</span>
                <span class="gdoc-title" style="font-size:11.5px;">${escapeHtml(d.defaultTitle)}</span>
              </div>
              <div class="gdoc-actions">
                <button type="button" class="mod-mini-btn" data-open-docview="${escapeHtml(d.embedUrl)}" data-open-docorig="${escapeHtml(d.openUrl)}" data-open-doctitle="${escapeHtml(d.defaultTitle)}">🔍 На весь экран</button>
                <button type="button" class="mod-mini-btn" data-toggle-inline-doc="1">⤢ Развернуть</button>
                <a class="mod-mini-btn gdoc-btn-link" href="${escapeHtml(d.openUrl)}" target="_blank" rel="noopener noreferrer">↗ Оригинал</a>
              </div>
            </div>
            <div class="gdoc-frame-wrap">
              <iframe src="${escapeHtml(d.embedUrl)}" loading="lazy" allowfullscreen></iframe>
            </div>
          </div>
        `;
      })
      .join("");

    return `${htmlText}${embedsHtml}`;
  }

  function bindEmbeddedDocActions(containerEl) {
    if (!containerEl) return;
    containerEl.querySelectorAll("[data-open-docview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openFullscreenDocViewer(
          btn.getAttribute("data-open-docview"),
          btn.getAttribute("data-open-docorig"),
          btn.getAttribute("data-open-doctitle")
        );
      });
    });
    containerEl.querySelectorAll("[data-toggle-inline-doc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const card = btn.closest(".gdoc-inline-embed");
        const wrap = card && card.querySelector(".gdoc-frame-wrap");
        if (!wrap) return;
        const isTall = wrap.classList.toggle("is-tall");
        btn.textContent = isTall ? "⤡ Свернуть" : "⤢ Развернуть";
      });
    });
  }

  function openPortalArticle(id) {
    if (!state.articles[id]) return;
    currentArticleId = id;
    currentNavId = "";
    viewMode = "article";
    renderAll();
    window.scrollTo({top: 0, behavior: "smooth"});
  }

  function portalPostCard(id, featured) {
    const art = state.articles[id];
    if (!art) return "";
    const section = Portal.sections(state).find(item => item.id === Portal.sectionOf(state, art));
    return `<button type="button" class="portal-story ${featured ? "portal-featured" : ""}" data-priority="${Portal.priority(art,state).id}" data-portal-post="${escapeHtml(id)}">
      <img src="${escapeHtml(art.bannerImage || "assets/banner-coruscant.jpg")}" alt="" ${featured ? 'fetchpriority="high"' : 'loading="lazy"'} />
      <span class="portal-story-copy">
        <span class="portal-kicker">${escapeHtml(Portal.priority(art,state).label)} · ${escapeHtml(section?.label || "НОВОСТИ")}</span>
        <time>${escapeHtml(formatMskDateTime(art.createdAt))}</time>
        <span class="portal-story-title">${escapeHtml(art.title || "Без заголовка")}</span>
        <span class="portal-story-lead">${escapeHtml(art.lead || "")}</span>
        <span class="portal-read">Читать материал →</span>
      </span>
    </button>`;
  }

  function bindSummaryCarousel(container) {
    const cleanups=[];
    container.querySelectorAll(".portal-summary").forEach(summary=>{
      const key=summary.dataset.newsGroup;
      const viewport = summary.querySelector(".portal-summary-viewport");
      const prev = summary.querySelector('[data-summary-direction="-1"]');
      const next = summary.querySelector('[data-summary-direction="1"]');
      const cards = [...viewport.querySelectorAll(".portal-story")];
      const status = summary.querySelector(".portal-summary-status");
      viewport.scrollLeft = summaryScrollPositions[key]||0;
      const update = () => {
        const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
        summaryScrollPositions[key] = viewport.scrollLeft;
        prev.disabled = viewport.scrollLeft <= 1;
        next.disabled = viewport.scrollLeft >= max - 1;
        const visible = cards.map((card, index) => ({card, index})).filter(({card}) =>
          card.offsetLeft + card.offsetWidth > viewport.scrollLeft + 1 &&
          card.offsetLeft < viewport.scrollLeft + viewport.clientWidth - 1);
        status.textContent = visible.length
          ? `${visible[0].index + 1}–${visible.at(-1).index + 1} из ${cards.length}`
          : `Всего новостей: ${cards.length}`;
      };
      const move = direction => {
        // A complete row per click, aligned with the next card (including the gap).
        const step = cards.length > 1 ? cards[1].offsetLeft - cards[0].offsetLeft : viewport.clientWidth;
        const count = step > 0 ? Math.max(1, Math.round(viewport.clientWidth / step)) : 1;
        const distance = step > 0 ? step * count : viewport.clientWidth;
        const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        viewport.scrollBy({left: direction * distance, behavior: reducedMotion ? "instant" : "smooth"});
      };
      prev.addEventListener("click", () => move(-1));
      next.addEventListener("click", () => move(1));
      viewport.addEventListener("scroll", update, {passive: true});
      viewport.addEventListener("keydown", event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      });
      // ResizeObserver also handles changes of the central column, not only the window.
      if (window.ResizeObserver) {
        const observer = new ResizeObserver(update);
        observer.observe(viewport);
        cleanups.push(() => observer.disconnect());
      } else {
        window.addEventListener("resize", update);
        cleanups.push(() => window.removeEventListener("resize", update));
      }
      update();
    });
    summaryCarouselCleanup=()=>cleanups.forEach(cleanup=>cleanup());
  }

  function renderPortal() {
    summaryCarouselCleanup();
    summaryCarouselCleanup = () => {};
    const container = document.getElementById("portalCard");
    const sections = Portal.sections(state);
    const home = viewMode === "home";
    const section = sections.find(item => item.id === currentNavId);
    const ids = home ? Portal.feed(state) : Portal.sectionFeed(state,currentNavId);
    // One lead; all displaced news share the chronological events carousel.
    // Editorial bulletins retain their separate carousel directly below the lead.
    const homeGroups = ['bulletin','normal'].map(id=>Portal.eventLabels(state).find(priority=>priority.id===id)||Portal.priorities.find(priority=>priority.id===id));
    const chronological=home?Portal.latest(state):ids;
    const pageSize = 9;
    const pages = Math.max(1, Math.ceil(ids.length / pageSize));
    sectionPage = Math.min(Math.max(1, sectionPage), pages);
    const createButton = (id) => isEditing ? `<button class="ed-btn ed-btn-primary" type="button" data-create-section="${escapeHtml(id || "society")}">＋ Написать пост</button>` : "";
    container.innerHTML = `<header class="portal-heading">
      <div><div class="portal-kicker">ПРЕСС-СЛУЖБА РЕСПУБЛИКИ</div><h1>${home ? "ГОЛОС КОРУСАНТА" : escapeHtml(section?.label || "РАЗДЕЛ")}</h1>
      <p class="portal-muted">${home ? "Главное сейчас. Последние новости со всей Галактики." : `Публикаций: ${ids.length} · По дате публикации: новые сверху`}</p></div>
      ${createButton(home ? "society" : currentNavId)}
    </header>
    ${home ? `
      ${ids.length ? portalPostCard(ids[0], true) : '<p class="portal-empty">Новостей пока нет. Добавьте первую публикацию.</p>'}
      ${homeGroups.map(priority=>{
        const posts=chronological.filter(id=>id!==ids[0] && (priority.id==='bulletin'?Portal.priority(state.articles[id],state).id==='bulletin':Portal.priority(state.articles[id],state).id!=='bulletin'));
        if(!posts.length)return '';
          const events=priority.id==='normal',prefix=events?'portalEvents':'portalSummary';
          const label=events?'ленты событий':'сводки';
          return `<section class="portal-latest portal-summary${events?' portal-events':''}" data-news-group="${priority.id}" aria-labelledby="${prefix}Title" aria-roledescription="карусель">
          <h2 id="${prefix}Title" class="portal-block-title">${escapeHtml(priority.heading)}</h2>
          <div class="portal-summary-shell">
            <button type="button" class="portal-summary-arrow" data-summary-direction="-1" aria-label="Предыдущие новости ${label}" aria-controls="${prefix}Viewport" disabled><span aria-hidden="true">‹</span></button>
            <div id="${prefix}Viewport" class="portal-summary-viewport" tabindex="0" role="group" aria-label="${events?'Лента событий':'Новости сводки редакций'}. Используйте стрелки для перелистывания.">${posts.map(id=>portalPostCard(id)).join('')}</div>
            <button type="button" class="portal-summary-arrow" data-summary-direction="1" aria-label="Следующие новости ${label}" aria-controls="${prefix}Viewport"><span aria-hidden="true">›</span></button>
          </div>
          <p class="portal-summary-status" role="status" aria-live="polite" aria-atomic="true"></p>
        </section>`;
      }).join('')}
      <button type="button" class="ed-btn" data-portal-archive>Все публикации →</button>
      <div class="portal-section-grid">${sections.map(item => {
        const posts = Portal.feed(state, item.id);
        return `<section class="portal-section-block"><button type="button" class="portal-section-link" data-portal-section="${escapeHtml(item.id)}">${escapeHtml(sectionOptionLabel(item))} <span>${posts.length} →</span></button>
          ${posts.length ? `<ul>${posts.slice(0, 3).map(id => `<li><button type="button" data-portal-post="${escapeHtml(id)}">${escapeHtml(state.articles[id].title)}</button><time>${escapeHtml(formatMskDateOnly(state.articles[id].createdAt))}</time></li>`).join("")}</ul>` : '<p class="portal-muted">Публикаций пока нет.</p>'}
          ${createButton(item.id)}</section>`;
      }).join("")}</div>` : `
      <div class="portal-story-grid">${ids.slice((sectionPage - 1) * pageSize, sectionPage * pageSize).map(id => portalPostCard(id)).join("") || '<p class="portal-empty">В разделе пока нет публикаций. Редактор может добавить первый пост.</p>'}</div>
      ${pages > 1 ? `<nav class="portal-pagination" aria-label="Страницы раздела"><button type="button" class="ed-btn" data-section-page="${sectionPage - 1}" ${sectionPage === 1 ? "disabled" : ""}>← Назад</button><span>${sectionPage} / ${pages}</span><button type="button" class="ed-btn" data-section-page="${sectionPage + 1}" ${sectionPage === pages ? "disabled" : ""}>Далее →</button></nav>` : ""}`}`;
    bindSummaryCarousel(container);
    container.querySelectorAll("[data-portal-post]").forEach(button => button.addEventListener("click", () => openPortalArticle(button.dataset.portalPost)));
    container.querySelectorAll("[data-portal-section]").forEach(button => button.addEventListener("click", () => {
      currentNavId = button.dataset.portalSection;
      revealSectionBranch(currentNavId,true);
      viewMode = "section";
      sectionPage = 1;
      renderAll();
      window.scrollTo({top: 0, behavior: "smooth"});
    }));
    container.querySelectorAll("[data-create-section]").forEach(button => button.addEventListener("click", () => openNewPostModal(button.dataset.createSection)));
    container.querySelectorAll("[data-section-page]").forEach(button => button.addEventListener("click", () => {
      sectionPage = Number(button.dataset.sectionPage);
      renderPortal();
      window.scrollTo({top: 0, behavior: "smooth"});
    }));
    container.querySelector("[data-portal-archive]")?.addEventListener("click", () => {
      viewMode = "archive"; currentNavId = "archive"; archivePage = 1; renderAll();
    });
  }

  function renderPostPager() {
    const order = state.postOrder || [];
    const idx = order.indexOf(currentArticleId);
    const prevBtn = document.getElementById("prevPostBtn");
    const nextBtn = document.getElementById("nextPostBtn");
    const info = document.getElementById("pagerInfoText");

    if (info) {
      info.textContent = `Выпуск ${idx >= 0 ? idx + 1 : 1} из ${order.length}`;
    }
    if (prevBtn) prevBtn.disabled = idx <= 0;
    if (nextBtn) nextBtn.disabled = idx < 0 || idx >= order.length - 1;
  }

  function renderArchive() {
    const listEl = document.getElementById("archivePostsList");
    const pagEl = document.getElementById("archivePagination");
    if (!listEl || !pagEl) return;

    const order = state.postOrder || [];
    const totalPages = Math.max(1, Math.ceil(order.length / ARCHIVE_PAGE_SIZE));
    if (archivePage > totalPages) archivePage = totalPages;
    if (archivePage < 1) archivePage = 1;

    const start = (archivePage - 1) * ARCHIVE_PAGE_SIZE;
    const slice = order.slice(start, start + ARCHIVE_PAGE_SIZE);

    listEl.innerHTML = slice
      .map((pid, localIdx) => {
        const globalIdx = start + localIdx;
        const art = state.articles[pid];
        if (!art) return "";
        return `
          <div class="archive-item-card" data-open-post="${escapeHtml(pid)}">
            <img class="archive-item-thumb" src="${escapeHtml(art.bannerImage || "assets/banner-coruscant.jpg")}" alt="" loading="lazy" />
            <div style="min-width:0;">
              <div class="archive-item-meta">
                <span class="voc-hot-badge" style="font-size:9px;padding:1px 6px;">#${globalIdx + 1}</span>
                <span>${escapeHtml(Portal.displayArticle(art).categoryLine || "КОРУСАНТ")}</span>
                <span class="portal-event-tag" data-priority="${Portal.priority(art,state).id}">${escapeHtml(Portal.priority(art,state).label)}</span><span>· ${escapeHtml(formatMskDateOnly(art.createdAt))}</span>
              </div>
              <div class="archive-item-title">${escapeHtml(art.title)}</div>
              <div class="archive-item-lead">${escapeHtml(art.lead || "")}</div>
              ${
                isEditing
                  ? `<div style="margin-top:8px;display:flex;gap:6px;" data-stop-prop="1">
                      ${globalIdx > 0 ? `<button type="button" class="mod-mini-btn" data-move-post="${escapeHtml(pid)}" data-dir="-1">↑ Выше</button>` : ""}
                      ${globalIdx < order.length - 1 ? `<button type="button" class="mod-mini-btn" data-move-post="${escapeHtml(pid)}" data-dir="1">↓ Ниже</button>` : ""}
                      ${order.length > 1 ? `<button type="button" class="mod-mini-btn danger" data-del-post="${escapeHtml(pid)}">✕ Удалить выпуск</button>` : ""}
                    </div>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-stop-prop]").forEach((el) => {
      el.addEventListener("click", (e) => e.stopPropagation());
    });

    listEl.querySelectorAll("[data-open-post]").forEach((card) => {
      card.addEventListener("click", () => {
        const pid = card.getAttribute("data-open-post");
        if (state.articles[pid]) {
          currentArticleId = pid;
          viewMode = "article";
          currentNavId = "";
          renderAll();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });
    });

    listEl.querySelectorAll("[data-move-post]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-move-post");
        const dir = Number(btn.getAttribute("data-dir"));
        const i = state.postOrder.indexOf(pid);
        const j = i + dir;
        if (i >= 0 && j >= 0 && j < state.postOrder.length) {
          pushUndoBeforeMutation();
          const tmp = state.postOrder[i];
          state.postOrder[i] = state.postOrder[j];
          state.postOrder[j] = tmp;
          commitStateImmediate("Изменён порядок публикаций в Архиве");
          renderArchive();
        }
      });
    });

    listEl.querySelectorAll("[data-del-post]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-del-post");
        const art = state.articles[pid];
        if (!art || state.postOrder.length <= 1) return;
        pushUndoBeforeMutation();
        const titleRemoved = art.title;
        delete state.articles[pid];
        state.postOrder = state.postOrder.filter((x) => x !== pid);
        if (currentArticleId === pid) currentArticleId = state.postOrder[0];
        state.activeArticleId = state.postOrder[0];
        commitStateImmediate(`Удалён выпуск: «${titleRemoved.slice(0, 40)}»`);
        renderArchive();
        showToast("Выпуск удалён (доступен к возврату в Истории)");
      });
    });

    if (totalPages <= 1) {
      pagEl.innerHTML = "";
    } else {
      let btns = "";
      for (let p = 1; p <= totalPages; p++) {
        btns += `<button type="button" class="page-num-btn ${p === archivePage ? "active" : ""}" data-arch-page="${p}">${p}</button>`;
      }
      pagEl.innerHTML = btns;
      pagEl.querySelectorAll("[data-arch-page]").forEach((b) => {
        b.addEventListener("click", () => {
          archivePage = Number(b.getAttribute("data-arch-page"));
          renderArchive();
        });
      });
    }
  }

  /* ------------------------------------------------------------------------
     ПРАВАЯ КОЛОНКА (ГЛАВНЫЕ ЗАГОЛОВКИ ВЫПУСКА) И НИЖНИЕ БЛОКИ + ОПРОС
     ------------------------------------------------------------------------ */
  function getActiveSidebarList() {
    const art = getCurrentArticle();
    if (art) {
      if (!Array.isArray(art.issueSidebar)) {
        art.issueSidebar = deepClone(state.sidebarItems || []);
      }
      return art.issueSidebar;
    }
    return state.sidebarItems || [];
  }

  function getActiveOtherList() {
    const art = getCurrentArticle();
    if (art) {
      if (!Array.isArray(art.issueOther)) {
        art.issueOther = deepClone(state.otherHeadlines || []);
      }
      return art.issueOther;
    }
    return state.otherHeadlines || [];
  }

  function getActiveAlsoList() {
    const art = getCurrentArticle();
    if (art) {
      if (!Array.isArray(art.issueAlso)) {
        art.issueAlso = deepClone(state.alsoInNews || []);
      }
      return art.issueAlso;
    }
    return state.alsoInNews || [];
  }

  function getActivePoll() {
    const art = getCurrentArticle();
    if (!art || art.pollDisabled) return null;
    if (!art.issuePoll) art.issuePoll = Portal.poll(state, art);
    return art.issuePoll;
  }

  function getActiveTickerList() {
    return Portal.tickerLines(state);
  }

  function openRecommendationsSettings() {
    if (!isEditing) return;
    const id=viewMode==='article'?currentArticleId:Portal.feed(state,viewMode==='section'?currentNavId:null)[0];
    const art=state.articles[id];if(!art)return;
    const config=art.recommendations||{},sections=Portal.sections(state);
    const options=(selected)=>'<option value="">Автоматически</option>'+Portal.latest(state).filter(key=>key!==id).map(key=>`<option value="${escapeHtml(key)}" ${key===selected?'selected':''}>${escapeHtml(state.articles[key].title||'Без заголовка')}</option>`).join('');
    openUtilityModal('РЕКОМЕНДАЦИИ К ЭТОЙ СТАТЬЕ',`
      <p class="portal-muted">Настройки относятся только к «${escapeHtml(art.title)}». Пустой выбор — автоматический подбор, без повторов текущей статьи.</p>
      <label>Главная новость<select id="recommendMain" class="voc-input">${options(config.mainId)}</select></label>
      <fieldset class="recommend-topics"><legend>Темы похожих новостей</legend>${sections.map(section=>`<label><input type="checkbox" name="recommendTopic" value="${escapeHtml(section.id)}" ${(config.sectionIds||[]).includes(section.id)?'checked':''}> ${escapeHtml(sectionOptionLabel(section))}</label>`).join('')}</fieldset>
      <p class="portal-muted">Если темы не выбраны — используется раздел открытой статьи и его подразделы.</p>
      <label>Похожая новость 1<select id="recommendRelated1" class="voc-input">${options(config.relatedIds?.[0])}</select></label>
      <label>Похожая новость 2<select id="recommendRelated2" class="voc-input">${options(config.relatedIds?.[1])}</select></label>
      <label>Сводок редакции<select id="recommendBulletins" class="voc-input">${[0,1,2].map(n=>`<option value="${n}" ${(config.bulletinCount??2)===n?'selected':''}>${n}</option>`).join('')}</select></label>
      <p class="portal-muted">Внутри сводки редакции дополнительные сводки не показываются. Если подходящих статей мало, нерелевантные новости не подставляются.</p>
      <div class="ai-actions"><button id="saveRecommendations" class="ed-btn ed-btn-primary">Сохранить для статьи</button><button id="resetRecommendations" class="ed-btn">Автоматический подбор</button></div>`,body=>{
      body.querySelector('#saveRecommendations').onclick=()=>{
        if(!isEditing||state.articles[id]!==art)return;
        pushUndoBeforeMutation();
        art.recommendations={mainId:body.querySelector('#recommendMain').value,sectionIds:[...body.querySelectorAll('[name="recommendTopic"]:checked')].map(e=>e.value),relatedIds:[body.querySelector('#recommendRelated1').value,body.querySelector('#recommendRelated2').value].filter(Boolean),bulletinCount:Number(body.querySelector('#recommendBulletins').value)};
        commitStateImmediate('Настроены рекомендации к статье');closeModal('utilityModal');renderSidebar();
      };
      body.querySelector('#resetRecommendations').onclick=()=>{
        if(!isEditing||state.articles[id]!==art)return;
        pushUndoBeforeMutation();delete art.recommendations;commitStateImmediate('Включены автоматические рекомендации');closeModal('utilityModal');renderSidebar();
      };
    });
  }

  function renderSidebar(preserveFocus) {
    setEditableText(document.getElementById("sidebarTitle"), state.sidebarTitle || "ГЛАВНЫЕ ЗАГОЛОВКИ", preserveFocus);
    const box = document.getElementById("sidebarList");
    if (!box || (preserveFocus && box.contains(document.activeElement))) return;
    const id=viewMode==='article'?currentArticleId:Portal.feed(state,viewMode==='section'?currentNavId:null)[0];
    const groups=Portal.recommendations(state,id);
    const titles={main:'САМОЕ СВЕЖЕЕ · ГЛАВНОЕ',related:Portal.priority(state.articles[id],state).id==='bulletin'?'СЕГОДНЯ В РАЗДЕЛАХ':'ПО ТЕМЕ СТАТЬИ',bulletins:'СВОДКИ РЕДАКЦИИ'};
    box.innerHTML=(isEditing&&id?'<button type="button" class="ed-btn recommend-settings" data-recommendations-settings>⚙ Настроить рекомендации</button>':'')+Object.entries(groups).map(([group,ids])=>ids.length?`<section class="recommend-group" data-recommend-group="${group}"><h3 class="recommend-heading">${titles[group]}</h3>${ids.map(key=>{
      const art=Portal.displayArticle(state.articles[key]);
      return `<button type="button" class="voc-sidebar-item recommend-item" data-recommend-post="${escapeHtml(key)}"><img class="voc-sidebar-thumb" src="${escapeHtml(art.bannerImage||'assets/banner-coruscant.jpg')}" alt="" loading="lazy"><span class="voc-sidebar-text"><span class="voc-sidebar-item-title">${escapeHtml(art.title||'Без заголовка')}</span><time class="recommend-date">${escapeHtml(formatMskDateTime(art.createdAt))}</time><span class="voc-sidebar-item-desc">${escapeHtml(art.lead||'')}</span></span></button>`;
    }).join('')}</section>`:'').join('');
    if(!Object.values(groups).some(ids=>ids.length))box.insertAdjacentHTML('beforeend','<p class="portal-muted">Других подходящих публикаций пока нет.</p>');
    box.querySelector('[data-recommendations-settings]')?.addEventListener('click',openRecommendationsSettings);
    box.querySelectorAll('[data-recommend-post]').forEach(button=>button.addEventListener('click',()=>openPortalArticle(button.dataset.recommendPost)));
  }

  function renderBottomCards() {
    const groups=Portal.articleCollections(state,getCurrentArticle()?.id);
    document.getElementById('otherHeadlinesTitle').textContent='ГОРЯЧИЕ · В ЦЕНТРЕ ВНИМАНИЯ';
    document.getElementById('alsoInNewsTitle').textContent='СВОДКИ РЕДАКЦИИ';
    for(const id of ['addOtherHeadlineBtn','addAlsoNewsBtn'])document.getElementById(id).hidden=true;
    for(const [id,items,empty] of [['otherHeadlinesList',groups.headlines,'Других горячих или важных новостей за этот день нет.'],['alsoInNewsList',groups.bulletins,'Сводок редакции за этот день нет.']]){
      const box=document.getElementById(id);box.innerHTML=items.length?items.map(key=>{
        const article=state.articles[key];return `<li class="voc-bullet-item"><button type="button" class="article-day-link" data-day-post="${escapeHtml(key)}">${escapeHtml(article.title||'Без заголовка')}<time>${escapeHtml(formatMskDateTime(article.createdAt))} CRS</time></button></li>`;
      }).join(''):`<li class="portal-muted">${empty}</li>`;
      box.setAttribute('aria-label',groups.day?'Публикации за '+groups.day+' CRS':'Нет даты публикации');
      box.querySelectorAll('[data-day-post]').forEach(button=>button.onclick=()=>openPortalArticle(button.dataset.dayPost));
    }
  }

  function renderBulletList(containerId, list, labelForHistory, preserveFocus) {
    const ul = document.getElementById(containerId);
    if (!ul || (preserveFocus && ul.contains(document.activeElement))) return;

    ul.innerHTML = list
      .map(
        (item, idx) => `
        <li class="voc-bullet-item" data-target-post="${escapeHtml(item.articleId || "")}" style="position:relative;">
          <span class="voc-bullet-text" data-b-idx="${idx}" contenteditable="${isEditing ? "true" : "false"}">${escapeHtml(item.text)}</span>
          ${
            isEditing
              ? `<button type="button" class="mod-mini-btn danger" data-b-del="${idx}" style="margin-left:6px;padding:0 4px;">✕</button>`
              : ""
          }
        </li>
      `
      )
      .join("");

    ul.querySelectorAll(".voc-bullet-item").forEach((li) => {
      li.addEventListener("click", (e) => {
        if (isEditing || e.target.closest("button")) return;
        const pid = li.getAttribute("data-target-post");
        if (pid && state.articles[pid]) {
          currentArticleId = pid;
          viewMode = "article";
          currentNavId = "";
          renderAll();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });
    });

    ul.querySelectorAll("[data-b-idx]").forEach((sp) => {
      sp.addEventListener("focus", () => {
        if (!undoCaptureBase) undoCaptureBase = deepClone(state);
      });
      sp.addEventListener("input", () => {
        const idx = Number(sp.getAttribute("data-b-idx"));
        if (undoCaptureBase) {
          pushUndoSnapshotDirect(undoCaptureBase);
          undoCaptureBase = null;
        }
        list[idx].text = sp.textContent.trim();
        scheduleStateCommit(`Правка блока «${labelForHistory}»`);
      });
    });

    ul.querySelectorAll("[data-b-del]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute("data-b-del"));
        pushUndoBeforeMutation();
        list.splice(idx, 1);
        commitStateImmediate(`Удалён пункт в «${labelForHistory}»`);
        renderBottomCards();
      });
    });
  }

  function renderPoll(preserveFocus) {
    const poll = getActivePoll();
    const card = document.getElementById("pollCard");
    card.hidden = !poll || viewMode === "section" || viewMode === "archive";
    if (!poll) return;
    setEditableText(document.getElementById("pollTitle"), poll.title || "ОПРОС", preserveFocus);
    setEditableText(document.getElementById("pollQuestion"), poll.question || "", preserveFocus);
    ["pollTitle", "pollQuestion"].forEach(id=>document.getElementById(id).contentEditable="false");
    const options=Portal.pollOptions(poll);
    const pollArticleLink = document.getElementById("pollArticleLink");
    pollArticleLink.textContent = "К новости: " + (getCurrentArticle()?.title || "");
    pollArticleLink.onclick = () => openPortalArticle(currentArticleId);
    const voter = CLOUD_ENABLED ? currentUser?.key : visitorId;
    const result = Portal.results(pollVotes[poll.id], voter, options);
    const resultsReady = !CLOUD_ENABLED || Boolean(cloudClient?.ready);
    const pending = pendingPollVotes[poll.id] || cloudClient?.pendingVotes?.find(packet => packet.pollId === poll.id);
    document.getElementById("pollSyncInfo").textContent = `Версия: ${APP_BUILD} · Опрос: ${poll.id} · Ревизия облака: ${lastCloudRevision ?? "ожидание"}`;
    const disabled=isEditing||Boolean(pending)||Boolean(window.VocBuildGuard?.outdated)||(CLOUD_ENABLED&&!cloudClient?.ready);
    const container=document.getElementById('pollOptions');
    const signature=JSON.stringify(options);
    if(container.dataset.signature!==signature){
      container.dataset.signature=signature;
      container.innerHTML=options.map((o,i)=>`<button type="button" class="voc-poll-choice" id="${i===0?'pollBtnLeft':i===1?'pollBtnRight':'pollBtn-'+i}" data-poll-choice="${escapeHtml(o.id)}"><span id="${i===0?'pollLeftLabel':i===1?'pollRightLabel':'pollLabel-'+i}">${escapeHtml(o.label)}</span><span id="${i===0?'pollLeftPct':i===1?'pollRightPct':'pollPct-'+i}"></span></button>`).join('');
    }
    container.querySelectorAll('[data-poll-choice]').forEach(button=>{
      const choice=button.dataset.pollChoice,count=result.counts[choice],percent=result.percentages[choice];
      button.lastElementChild.textContent=resultsReady?`${count} · ${percent}%`:'—';
      button.style.setProperty('--vote-pct',resultsReady?percent+'%':'0%');
      button.classList.toggle('voted',result.mine===choice);button.setAttribute('aria-pressed',String(result.mine===choice));button.disabled=disabled;
    });
    document.getElementById('pollBar').hidden=true;
    document.getElementById("pollTotal").textContent = resultsReady ? `Участников: ${result.total}` : "Результаты загружаются…";
    document.getElementById("pollStatus").textContent = !resultsReady ? "Ожидаем подтверждённые данные из облака." : pending ? "Ваш выбор отправляется в облако. Результат изменится после подтверждения сервера; при обрыве сети запрос остаётся в очереди." : isEditing ? "Настройте вопрос и ответы через ⚙. Считаются только голоса читателей." :
      result.mine ? `Ваш ответ: ${options.find(o=>o.id===result.mine)?.label||""}. Можно изменить выбор.` :
      CLOUD_ENABLED && !currentUser ? "Войдите, чтобы проголосовать. Один голос на аккаунт." : "Выберите ответ. Один голос на участника.";
    document.getElementById("pollCancelBtn").hidden = !result.mine || isEditing;
    document.getElementById("pollCancelBtn").disabled = Boolean(pending);
  }

  function handlePollClick(side) {
    if (isEditing || window.VocBuildGuard?.outdated) return;
    const poll = getActivePoll();
    if (!poll || (side!==null&&!Portal.pollOptions(poll).some(o=>o.id===side))) return;
    if (isCurrentUserBanned()) { showToast("Голосование недоступно: аккаунт заблокирован"); return; }
    if (CLOUD_ENABLED && !currentUser) { openUserAuthModal("login"); return; }
    if (CLOUD_ENABLED && (!cloudClient || !cloudClient.ready)) { showToast("Дождитесь подключения к облачной базе"); return; }
    const voter = CLOUD_ENABLED ? currentUser.key : visitorId;
    const pid = poll.id;
    if (pendingPollVotes[pid] || cloudClient?.pendingVotes?.some(packet => packet.pollId === pid)) return;
    if (CLOUD_ENABLED) {
      if ((pollVotes[pid]?.[voter] || null) === side) return;
      const packet = {type:"vote", msgId:uid("vote"), pollId:pid, voterId:voter, choice:side,...(Array.isArray(poll.options)?{pollVersion:2}:{})};
      pendingPollVotes[pid] = packet;
      sendPacket(packet, "events", false);
      renderPoll();
      return;
    }
    if (!pollVotes[pid]) pollVotes[pid] = {};
    if (pollVotes[pid][voter] === side) return;
    if (side) pollVotes[pid][voter] = side;
    else delete pollVotes[pid][voter];
    writeLsJson(LS_KEYS.VOTES, pollVotes);
    renderPoll();
    sendPacket({ type: "vote", pollId: pid, voterId: voter, choice: side }, "events", false);
    showToast(CLOUD_ENABLED ? "Голос в очереди на сохранение. Подтверждение — в статусе облака." : "Выбор обновлён");
  }

  let tickerRenderedDay = "";
  function renderTicker() {
    setEditableText(document.getElementById("tickerLabel"), state.tickerLabel || "ЭКСТРЕННЫЕ НОВОСТИ", false);
    const track = document.getElementById("tickerTrack");
    if (!track) return;
    tickerRenderedDay = formatMskDateOnly(Date.now());
    const items = getActiveTickerList();
    const rowHtml = (items.length ? items : ["Канал Пресс-службы Республики работает в штатном режиме"])
      .map((txt) => `<span class="voc-ticker-segment">${escapeHtml(txt)}<span class="voc-ticker-sep">•</span></span>`)
      .join("");
    // Не перерисовывать без изменений: лента не дёргается, а «новость»-пасхалка (vendor/signal-egg.js) остаётся на месте.
    if (track.dataset.rows === rowHtml && track.children.length === 2) return;
    track.dataset.rows = rowHtml;
    track.innerHTML = `<div>${rowHtml}</div><div>${rowHtml}</div>`;
  }

  /* ------------------------------------------------------------------------
     РЕГИСТРАЦИЯ И АВТОРИЗАЦИЯ ПОЛЬЗОВАТЕЛЕЙ + ЧАТ И ОБСУЖДЕНИЯ
     ------------------------------------------------------------------------ */
  let authViewVersion=0;
  let authTabMode = "register"; // "register" | "login"

  function openUserAuthModal(preferredMode) {
    authTabMode = preferredMode || "register";
    syncUserAuthModalView();
    openModal("userAuthModal");
  }

  function syncUserAuthModalView() {
    const view=++authViewVersion;
    const guestView = document.getElementById("userGuestView");
    const loggedView = document.getElementById("userLoggedView");
    const errEl = document.getElementById("uaErrorMsg");
    if (errEl) errEl.hidden = true;
    const accountLogin=document.getElementById('accountLoginLabel');
    if(accountLogin){const login=CLOUD_ENABLED&&currentUser?cloudClient?.loginIdentifier:'';accountLogin.hidden=!login;accountLogin.textContent=login?'Ваш логин для входа: '+login+'. Он не меняется при смене позывного или персонажа.':'';}
    document.getElementById("uaResendConfirmation").hidden = true;

    const emailRow = document.getElementById("uaEmailRow");
    if (emailRow) emailRow.hidden = !CLOUD_ENABLED;
    const emailInput = document.getElementById("uaEmail");
    if (emailInput) {
      emailInput.required = CLOUD_ENABLED;
      emailInput.type='text';emailInput.autocomplete='username';
      emailInput.maxLength=authTabMode==='register'?24:254;
      emailInput.placeholder=authTabMode==='register'?'Например: CT-7567-Rex':'Логин или email старого аккаунта';
    }
    const loginLabel=document.getElementById('uaLoginLabel');if(loginLabel)loginLabel.textContent=authTabMode==='register'?'ЛОГИН · ЛАТИНСКИЕ БУКВЫ И ЦИФРЫ':'ЛОГИН ИЛИ ПРЕЖНИЙ EMAIL';
    const nicknameRow = document.getElementById("uaUsernameRow");
    if (nicknameRow) nicknameRow.hidden = CLOUD_ENABLED;
    document.getElementById("uaUsername").required = !CLOUD_ENABLED;
    document.getElementById("uaUsername").disabled = CLOUD_ENABLED;
    document.getElementById("uaPassword").autocomplete = authTabMode === "register" ? "new-password" : "current-password";
    const hint = document.getElementById("uaRegistrationHint");
    if (hint) {
      hint.hidden = !CLOUD_ENABLED;
      hint.textContent = authTabMode==='register'?'Только логин и пароль. Логин: 3–24 символа — латинские буквы, цифры, точка, дефис, подчёркивание. Почта не нужна. Сохраните пароль: восстановить его письмом нельзя. Позывной персонажа можно изменить в профиле, логин останется прежним.':'Новый аккаунт: логин и пароль. Старый аккаунт: прежний email и пароль. Персонажи, сообщения и права сохраняются.';
    }
    if (CLOUD_ENABLED && cloudClient && authTabMode === "register") {
      cloudClient.registrationInfo().then((settings) => {
        if(view!==authViewVersion||currentUser)return;
        if(settings.mailer_autoconfirm===false&&hint)hint.textContent='Регистрация по логину пока не включена: владельцу нужно выключить Confirm email в Supabase. Ждать письмо или указывать почту не требуется. Старые аккаунты входят через вкладку «Вход».';
      }).catch(() => {});
    }
    document.getElementById("uaPassword").minLength = CLOUD_ENABLED ? (authTabMode === "register" ? 8 : 1) : 4;
    document.getElementById("uaPassword").placeholder = CLOUD_ENABLED ? (authTabMode === "register" ? "Минимум 8 символов" : "Ваш пароль") : "Минимум 4 символа";
    if (currentUser && currentUser.username) {
      guestView.hidden = true;
      loggedView.hidden = false;
      document.getElementById('personalProfileForm').hidden=!CLOUD_ENABLED;
      fillProfileEditor(currentUser);
      void loadCharacterList();
      void loadOwnAchievements();
      document.getElementById("loggedUsernameDisplay").textContent = currentUser.username;
      document.getElementById("loggedRoleDisplay").textContent = "Статус: " + (currentUser.role || "Гражданин Республики");
    } else {
      guestView.hidden = false;
      loggedView.hidden = true;
      const isReg = authTabMode === "register";
      document.getElementById("tabRegisterBtn").classList.toggle("active", isReg);
      document.getElementById("tabLoginBtn").classList.toggle("active", !isReg);
      document.getElementById("uaRoleRow").hidden = CLOUD_ENABLED || !isReg;
      document.getElementById("uaSubmitBtn").textContent = isReg ? "Зарегистрироваться и войти" : "Войти в аккаунт";
    }
  }

  async function handleUserAuthSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById("uaErrorMsg");
    const submitBtn = document.getElementById("uaSubmitBtn");
    const showErr = (msg) => {
      errEl.textContent = msg;
      errEl.hidden = false;
    };

    if (CLOUD_ENABLED) {
      if (!cloudClient) { showErr("Сначала настройте подключение к облачной базе"); return; }
      if (submitBtn) submitBtn.disabled = true;
      try {
        const result = await cloudClient.auth({
          login: document.getElementById("uaEmail").value.trim(),
          password: document.getElementById("uaPassword").value,
          username: document.getElementById("uaUsername").disabled?undefined:document.getElementById("uaUsername").value.trim(),
          role: "Гражданин",
          register: authTabMode === "register"
        });
        document.getElementById("uaPassword").value = "";
        if (result.confirmationRequired) {
          showErr("Запрос принят, но вход ещё не выполнен. Подтверждение email включено или такой адрес уже зарегистрирован. Если письма нет — попробуйте «Вход»; владельцу нужно проверить Confirm email и отправку почты в Supabase.");
          document.getElementById("uaResendConfirmation").hidden = !document.getElementById("uaEmail").value.includes('@');
          return;
        }
        closeModal("userAuthModal");
        showToast("Вход в облачный аккаунт выполнен");
      } catch (err) {
        showErr(err.message);
        if(err.code==='email_not_confirmed'&&document.getElementById('uaEmail').value.includes('@'))document.getElementById('uaResendConfirmation').hidden=false;
        if (err.needsNickname) {
          showErr('Логин и пароль уже приняты, но позывной персонажа занят. Укажите другой позывной ниже и повторите вход. Логин менять не нужно.');
          document.getElementById("uaUsernameRow").hidden = false;
          const nickname = document.getElementById("uaUsername");
          nickname.disabled = false; nickname.required = true; nickname.focus();
        }
      }
      finally { if (submitBtn) submitBtn.disabled = false; }
      return;
    }

    const rawName = document.getElementById("uaUsername").value.trim().replace(/\s+/g, " ");
    const rawPass = document.getElementById("uaPassword").value;
    const role = document.getElementById("uaRole").value || "Гражданин";

    if (rawName.length < 2 || rawName.length > 24) {
      showErr("Никнейм должен быть от 2 до 24 символов.");
      return;
    }
    if (rawPass.length < 4) {
      showErr("Пароль должен содержать минимум 4 символа.");
      return;
    }

    const key = rawName.toLowerCase();
    const passHash = hashUserPassword(rawPass);

    if (submitBtn) submitBtn.disabled = true;
    try {
      // Подтягиваем актуальную базу аккаунтов с сервера, чтобы вход работал на любом устройстве
      await syncWithApiHub(false);

      if (authTabMode === "register") {
        if (accounts[key]) {
          if (accounts[key].passHash === passHash) {
            currentUser = { key, username: accounts[key].username, role: accounts[key].role };
          } else {
            showErr("Этот позывной уже зарегистрирован другим участником. Переключитесь на «Вход в аккаунт» или выберите другой.");
            return;
          }
        } else {
          const newAcc = {
            key,
            username: rawName,
            passHash,
            role,
            createdAt: Date.now()
          };
          const syncRes = await syncWithApiHub(false, { type: "account_register", account: newAcc });
          if (syncRes && syncRes.accountConflict) {
            showErr("Этот позывной уже занят другим участником. Выберите другой никнейм или войдите в свой аккаунт.");
            return;
          }
          accounts[key] = newAcc;
          writeLsJson(LS_KEYS.ACCOUNTS, accounts);
          sendPacket({ type: "account_register", account: newAcc }, "accounts", true);
          currentUser = { key, username: rawName, role };
        }
      } else {
        const existing = accounts[key];
        if (!existing) {
          showErr("Аккаунт с таким позывным не найден. Зарегистрируйтесь во вкладке «Регистрация» (займёт 5 секунд).");
          return;
        }
        if (existing.passHash !== passHash) {
          showErr("Неверный пароль аккаунта.");
          return;
        }
        currentUser = { key: existing.key, username: existing.username, role: existing.role };
      }

      if (state.bannedUsers && state.bannedUsers["acc:" + currentUser.key]) {
        showErr("Этот аккаунт заблокирован администратором канала.");
        currentUser = null;
        return;
      }

      writeLsJson(LS_KEYS.CURRENT_USER, currentUser);
      document.getElementById("uaPassword").value = "";
      errEl.hidden = true;

      broadcastMyPresence(false);
      broadcastMyVisitEntry();
      syncWithApiHub(false);
      renderAll();
      closeModal("userAuthModal");
      showToast(`Добро пожаловать в Голонет, ${currentUser.username}!`);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function handleUserLogout() {
    if (CLOUD_ENABLED) {
      if (cloudClient) void cloudClient.logout();
      currentUser = null; isAdminUnlocked = false; isEditing = false;
      renderAll(); closeModal("userAuthModal"); return;
    }
    currentUser = null;
    try { localStorage.removeItem(LS_KEYS.CURRENT_USER); } catch (_) {}
    if (!isAdminUnlocked && isEditing) {
      isEditing = false;
    }
    broadcastMyPresence(false);
    syncWithApiHub(false);
    renderAll();
    closeModal("userAuthModal");
    showToast("Вы вышли из аккаунта");
  }

  function canPostInChatAndDiscussions() {
    if (isCurrentUserBanned()) return false;
    return Boolean((currentUser && currentUser.username) || isAdminUnlocked);
  }

  function insertMentionIntoChat(nick, preferFullModal) {
    if (!nick) return;
    if (!canPostInChatAndDiscussions()) {
      openUserAuthModal("register");
      return;
    }
    const fullModal = document.getElementById("fullChatModal");
    const isFullOpen = Boolean((fullModal && !fullModal.hidden) || preferFullModal);
    const input = document.getElementById(isFullOpen ? "fullChatInput" : "chatInput");
    if (!input) return;
    const mention = `@${nick} `;
    if (!input.value.includes(`@${nick}`)) {
      input.value = mention + input.value;
    }
    input.focus();
    try {
      input.setSelectionRange(input.value.length, input.value.length);
    } catch (_) {}
  }

  function submitChatMessageText(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return false;
    if (!canPostInChatAndDiscussions()) {
      openUserAuthModal("register");
      return false;
    }
    const msg = {
      id: uid("chat"),
      senderId: visitorId,
      characterId: currentUser?.characterId || currentUser?.key || "",
      accountKey: currentUser ? currentUser.key : isAdminUnlocked ? "__editor__" : "",
      author: getActorDisplayName(),
      role: getActorRoleLabel(),
      isEditor: Boolean(isAdminUnlocked && !currentUser),
      text: text.slice(0, 800),
      ts: Date.now()
    };
    chatMessages = filterOutTombstones(mergeById(chatMessages, [msg], 120, true), deletedChatIds);
    writeLsJson(LS_KEYS.CHAT, chatMessages);
    renderChat();
    sendPacket({ type: "chat_msg", message: msg }, "events", false);
    return true;
  }

  function renderChatContainer(box, visible, myAccountKey, canMod) {
    if (!box) return;
    const sig = JSON.stringify({
      me: myAccountKey,
      vid: visitorId,
      mod: canMod,
      profiles: profileDirectoryVersion,
      items: visible.map((m) => `${m.id}|${m.author}|${m.ts}|${m.text}`)
    });
    if (box.dataset.renderSig === sig) return;

    const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140 || !box.dataset.renderSig;
    box.dataset.renderSig = sig;

    if (!visible.length) {
      box.innerHTML = `<div class="chat-empty">Канал связи открыт для всех онлайн. Напишите первое сообщение!</div>`;
      return;
    }

    box.innerHTML = visible
      .map((m) => {
        const isMine =
          (myAccountKey && m.accountKey && String(m.accountKey).toLowerCase() === myAccountKey) ||
          (!m.accountKey && m.senderId === visitorId);
        const canDeleteMsg = canMod || isMine;
        const authorDisplay = publicProfiles[m.characterId||m.accountKey]?.username || m.author || "Участник";

        return `
          <div class="chat-msg ${isMine ? "is-mine" : ""}">
            <div class="chat-msg-top">
              <span class="msg-author">
                ${authorProfileMarkup(m.characterId||m.accountKey,authorDisplay)}
                <button type="button" class="msg-author-btn" data-reply-nick="${escapeHtml(authorDisplay)}" title="Ответить @${escapeHtml(authorDisplay)}">${escapeHtml(authorDisplay)}</button>
                ${isMine ? `<span class="role-badge" style="color:#4de2b8;border-color:rgba(77,226,184,0.4);">Вы</span>` : ""}
                ${m.isEditor ? `<span class="badge-editor-tag">РЕДАКЦИЯ</span>` : m.role ? `<span class="role-badge">${escapeHtml(m.role)}</span>` : ""}
              </span>
              <span style="display:inline-flex;align-items:center;gap:5px;">
                <button type="button" class="mod-mini-btn" data-reply-nick="${escapeHtml(authorDisplay)}" title="Ответить пользователю">↩</button>
                <span class="msg-time">${escapeHtml(formatMskShort(m.ts))}</span>
                ${
                  canDeleteMsg
                    ? `<span class="mod-actions">
                        ${canMod && !m.isEditor && !isMine ? `<button type="button" class="mod-mini-btn danger" data-ban-chat="${escapeHtml(m.id)}" title="Заблокировать автора">🚫</button>` : ""}
                        <button type="button" class="mod-mini-btn danger" data-del-chat="${escapeHtml(m.id)}" title="Удалить сообщение">✕</button>
                      </span>`
                    : ""
                }
              </span>
            </div>
            <div class="chat-msg-text">${renderTextAndGoogleEmbeds(m.text, "chat")}</div>
          </div>
        `;
      })
      .join("");

    if (wasNearBottom) {
      box.scrollTop = box.scrollHeight;
    }
    bindEmbeddedDocActions(box);
    box.querySelectorAll('[data-open-profile]').forEach(button=>button.onclick=()=>void openMemberProfile(button.dataset.openProfile));

    box.querySelectorAll("[data-reply-nick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nick = btn.getAttribute("data-reply-nick");
        insertMentionIntoChat(nick, box.id === "fullChatMessagesBox");
      });
    });

    box.querySelectorAll("[data-del-chat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-del-chat");
        deletedChatIds[id] = Date.now();
        writeLsJson(LS_KEYS.CHAT_DEL, deletedChatIds);
        chatMessages = chatMessages.filter((x) => x.id !== id);
        writeLsJson(LS_KEYS.CHAT, chatMessages);
        sendPacket({ type: "chat_delete", id }, "events", false);
        renderChat();
      });
    });

    box.querySelectorAll("[data-ban-chat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-ban-chat");
        const msg = chatMessages.find((x) => x.id === id);
        if (msg) banAuthorRecord(msg.senderId, msg.accountKey, msg.author);
      });
    });
  }

  function renderChat() {
    const box = document.getElementById("chatMessagesBox");
    const fullBox = document.getElementById("fullChatMessagesBox");
    if (!box && !fullBox) return;

    const banned = isCurrentUserBanned();
    const logged = Boolean((currentUser && currentUser.username) || isAdminUnlocked);

    const toggleAuthTriplet = (gateId, formId, banId) => {
      const gate = document.getElementById(gateId);
      const form = document.getElementById(formId);
      const banNotice = document.getElementById(banId);
      if (banned) {
        if (gate) gate.hidden = true;
        if (form) form.hidden = true;
        if (banNotice) banNotice.hidden = false;
      } else if (!logged) {
        if (gate) gate.hidden = false;
        if (form) form.hidden = true;
        if (banNotice) banNotice.hidden = true;
      } else {
        if (gate) gate.hidden = true;
        if (form) form.hidden = false;
        if (banNotice) banNotice.hidden = true;
      }
    };

    toggleAuthTriplet("chatAuthGate", "chatForm", "chatBanNotice");
    toggleAuthTriplet("fullChatAuthGate", "fullChatForm", "fullChatBanNotice");

    const visible = filterOutTombstones(chatMessages, deletedChatIds).filter(
      (m) => !isSenderBanned(m.senderId, m.accountKey)
    );
    const myAccountKey = currentUser && currentUser.key ? String(currentUser.key).toLowerCase() : isAdminUnlocked ? "__editor__" : "";
    const canMod = Boolean(access().moderate);

    renderChatContainer(box, visible, myAccountKey, canMod);
    renderChatContainer(fullBox, visible, myAccountKey, canMod);
  }

  async function deleteSelectedDiscussion() {
    if(discussionDeleteBusy||!CLOUD_ENABLED||!access().settings)return;
    const topic=state.discussionTopics?.find(value=>value.id===currentTopicId);
    if(!topic)return;
    if(isEditing){showToast('Сначала завершите редактирование сайта и дождитесь сохранения.');return;}
    if(window.VocBuildGuard?.outdated){showToast('Обновите сайт перед удалением обсуждения.');return;}
    if(!window.confirm(`Удалить обсуждение «${topic.title}» вместе со всеми его комментариями? Это действие нельзя отменить.`))return;
    if(!access().settings||!cloudClient?.deleteDiscussionTopic)return;
    const owner=currentUser?.key,task=++discussionDeleteTask;
    discussionDeleteBusy=true;renderDiscussions();
    try{
      await cloudClient.deleteDiscussionTopic(topic.id);
      if(task!==discussionDeleteTask||currentUser?.key!==owner)return;
      showToast('Обсуждение удалено.');
    }catch(error){if(task===discussionDeleteTask&&currentUser?.key===owner)showToast(error.message);}
    finally{if(task===discussionDeleteTask&&currentUser?.key===owner){discussionDeleteBusy=false;renderDiscussions();}}
  }

  function renderDiscussions() {
    const select = document.getElementById("discussionTopicSelect");
    const countEl = document.getElementById("discussionCount");
    const listEl = document.getElementById("discussionList");
    const gate = document.getElementById("discussionAuthGate");
    const form = document.getElementById("discussionForm");
    const banNotice = document.getElementById("discussionBanNotice");
    if (!select || !listEl) return;

    const topics = state.discussionTopics || [];
    if (!topics.some((t) => t.id === currentTopicId)) {
      currentTopicId = topics[0] ? topics[0].id : "topic-main";
    }

    const topicSig = JSON.stringify({ cur: currentTopicId, topics });
    if (select.dataset.renderSig !== topicSig) {
      select.dataset.renderSig = topicSig;
      select.innerHTML = topics
        .map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === currentTopicId ? "selected" : ""}>${escapeHtml(t.title)}</option>`)
        .join("");
    }

    const topicNotice=document.getElementById('discussionTopicNotice');
    if(topicNotice){topicNotice.hidden=Boolean(topics.length);topicNotice.textContent=state.discussionTopicsInitialized?'Тем пока нет. Любой зарегистрированный участник может создать новое обсуждение.':'В облаке пока нет тем. Владельцу или помощнику нужно открыть сайт для восстановления общей темы либо создать новую.';}
    const submit=form?.querySelector('button[type="submit"]');if(submit)submit.disabled=!topics.length||discussionDeleteBusy;
    const deleteTopic=document.getElementById('deleteDiscussionTopicBtn');
    if(deleteTopic){deleteTopic.hidden=!CLOUD_ENABLED||!access().settings||!topics.length;deleteTopic.disabled=discussionDeleteBusy;deleteTopic.textContent=discussionDeleteBusy?'Удаляем…':'Удалить обсуждение';}
    select.disabled=discussionDeleteBusy||!topics.length;
    document.getElementById('newDiscussionTopicBtn').disabled=discussionDeleteBusy;
    const banned = isCurrentUserBanned();
    const logged = Boolean((currentUser && currentUser.username) || isAdminUnlocked);

    if (banned) {
      if (gate) gate.hidden = true;
      if (form) form.hidden = true;
      if (banNotice) banNotice.hidden = false;
    } else if (!logged) {
      if (gate) gate.hidden = false;
      if (form) form.hidden = true;
      if (banNotice) banNotice.hidden = true;
    } else {
      if (gate) gate.hidden = true;
      if (form) form.hidden = false;
      if (banNotice) banNotice.hidden = true;
    }

    const items = filterOutTombstones(discussionComments, deletedDiscIds).filter(
      (c) => c.topicId === currentTopicId && !isSenderBanned(c.senderId, c.accountKey)
    );
    if (countEl) countEl.textContent = String(items.length);

    const myAccountKey = currentUser && currentUser.key ? String(currentUser.key).toLowerCase() : isAdminUnlocked ? "__editor__" : "";
    const canMod = Boolean(access().moderate);
    const listSig = JSON.stringify({
      topic: currentTopicId,
      me: myAccountKey,
      vid: visitorId,
      mod: canMod,
      profiles: profileDirectoryVersion,
      items: items.map((c) => `${c.id}|${c.author}|${c.ts}|${c.text}`)
    });
    if (listEl.dataset.renderSig === listSig) return;
    listEl.dataset.renderSig = listSig;

    if (!items.length) {
      listEl.innerHTML = `<div class="disc-empty">Пока нет комментариев в этой теме. Выскажите мнение первым!</div>`;
    } else {
      listEl.innerHTML = items
        .map((c) => {
          const isMine =
            (myAccountKey && c.accountKey && String(c.accountKey).toLowerCase() === myAccountKey) ||
            (!c.accountKey && c.senderId === visitorId);
          const canDelete = canMod || isMine;
          return `
            <div class="disc-item">
              <div class="disc-item-top">
                <span class="msg-author">
                  ${authorProfileMarkup(c.characterId||c.accountKey,publicProfiles[c.characterId||c.accountKey]?.username || c.author || "Гражданин")}
                  ${escapeHtml(publicProfiles[c.characterId||c.accountKey]?.username || c.author || "Гражданин")}
                  ${isMine ? `<span class="role-badge" style="color:#4de2b8;border-color:rgba(77,226,184,0.4);">Вы</span>` : ""}
                  ${c.isEditor ? `<span class="badge-editor-tag">РЕДАКЦИЯ</span>` : c.role ? `<span class="role-badge">${escapeHtml(c.role)}</span>` : ""}
                </span>
                <span style="display:inline-flex;align-items:center;gap:6px;">
                  <span class="msg-time">${escapeHtml(formatMskDateTime(c.ts))}</span>
                  ${
                    canDelete
                      ? `<span class="mod-actions">
                          ${canMod && !c.isEditor && !isMine ? `<button type="button" class="mod-mini-btn danger" data-ban-disc="${escapeHtml(c.id)}" title="Заблокировать пользователя">🚫 Блок</button>` : ""}
                          <button type="button" class="mod-mini-btn danger" data-del-disc="${escapeHtml(c.id)}" title="Удалить комментарий">✕</button>
                        </span>`
                      : ""
                  }
                </span>
              </div>
              <div class="disc-item-text">${renderTextAndGoogleEmbeds(c.text, "disc")}</div>
            </div>
          `;
        })
        .join("");
      listEl.scrollTop = listEl.scrollHeight;
      bindEmbeddedDocActions(listEl);
    }

    listEl.querySelectorAll('[data-open-profile]').forEach(button=>button.onclick=()=>void openMemberProfile(button.dataset.openProfile));
    listEl.querySelectorAll("[data-del-disc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-del-disc");
        deletedDiscIds[id] = Date.now();
        writeLsJson(LS_KEYS.DISC_DEL, deletedDiscIds);
        discussionComments = discussionComments.filter((x) => x.id !== id);
        writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
        sendPacket({ type: "disc_delete", id }, "events", false);
        renderDiscussions();
      });
    });

    listEl.querySelectorAll("[data-ban-disc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-ban-disc");
        const cm = discussionComments.find((x) => x.id === id);
        if (cm) banAuthorRecord(cm.senderId, cm.accountKey, cm.author);
      });
    });
  }

  function banAuthorRecord(senderId, accountKey, authorName) {
    if(CLOUD_ENABLED) {
      if(!access().moderate||!cloudClient)return;
      const target=accountKey||senderId;
      cloudClient.moderateMember(target,true).then(()=>showToast('Блокировка подтверждена облаком')).catch(error=>showToast(error.message));
      return;
    }
    pushUndoBeforeMutation();
    state.bannedUsers = state.bannedUsers || {};
    const now = Date.now();
    const info = { name: authorName || "Нарушитель", bannedAt: now };
    if (senderId) state.bannedUsers[senderId] = info;
    if (accountKey) state.bannedUsers["acc:" + String(accountKey).toLowerCase()] = info;
    commitStateImmediate(`Заблокирован пользователь «${authorName || accountKey}»`);
    renderAll();
    showToast(`Пользователь «${authorName || accountKey}» заблокирован`);
  }

  /* ------------------------------------------------------------------------
     ОНЛАЙН И МОНИТОРИНГ ВХОДОВ ПО CRS
     ------------------------------------------------------------------------ */
  function getUniqueOnlineList() {
    const byVisitor = new Map();
    if (!CLOUD_ENABLED) presenceMap.set(sessionId, buildMyPresenceObject());
    for (const [, u] of presenceMap.entries()) {
      const key = u.visitorId || u.id;
      const prev = byVisitor.get(key);
      if (!prev || (u.lastSeen || 0) > (prev.lastSeen || 0)) {
        byVisitor.set(key, u);
      }
    }
    return Array.from(byVisitor.values());
  }

  function getInvitationUrl() {
    let url=new URL(window.location.origin+window.location.pathname);
    url.search='?join=1';url.hash='';return url.href;
  }

  function renderPresenceUI() {
    const onlineUsers = getUniqueOnlineList();
    const count = CLOUD_ENABLED ? onlineUsers.length : Math.max(1, onlineUsers.length);
    const countLabel = CLOUD_ENABLED && !cloudPresenceReady ? "—" : String(count);

    ["onlineCount", "toolbarOnlineCount", "modalOnlineCount", "chatOnlineCount", "fullChatOnlineCount"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = countLabel;
        el.title = CLOUD_ENABLED && !cloudPresenceReady ? "Онлайн временно недоступен: нет соединения Realtime" : "Активные подключения; список обновляется с задержкой при обрыве";
      }
    });

    const fullBar = document.getElementById("fullChatOnlineBar");
    if (fullBar) {
      const barSig = countLabel + JSON.stringify(onlineUsers.map((u) => `${u.visitorId || u.id}:${u.name}:${u.role}`));
      if (fullBar.dataset.renderSig !== barSig) {
        fullBar.dataset.renderSig = barSig;
        fullBar.innerHTML =
          `<span class="fullchat-online-label">В сети (${countLabel}):</span>` +
          onlineUsers
            .map(
              (u) => `
              <button type="button" class="fullchat-user-chip" data-chip-nick="${escapeHtml(u.name || "Гость")}" title="Написать @${escapeHtml(u.name || "Гость")}">
                <span class="visit-status-dot is-online"></span>
                <span>${escapeHtml(u.name || "Гость")}</span>
              </button>`
            )
            .join("");
        fullBar.querySelectorAll("[data-chip-nick]").forEach((btn) => {
          btn.addEventListener("click", () => {
            insertMentionIntoChat(btn.getAttribute("data-chip-nick"), true);
          });
        });
      }
    }

    const ul = document.getElementById("onlineUsersList");
    if (ul) {
      ul.innerHTML = onlineUsers
        .map(
          (u) => `
          <li class="holonet-pill" style="cursor:default;">
            <span class="visit-status-dot is-online"></span>
            <span>${escapeHtml(u.name || "Гость")}</span>
            ${u.isEditor ? `<span class="badge-editor-tag">АДМИН</span>` : ""}
          </li>
        `
        )
        .join("");
    }

    if (CLOUD_ENABLED && !cloudPresenceReady && ul) {
      ul.textContent = "Онлайн временно недоступен: нет подключения к Realtime. Общий чат продолжает обновляться по HTTPS.";
    }
    const presenceButton = document.getElementById("presenceBtn");
    if (presenceButton && CLOUD_ENABLED) presenceButton.title = cloudPresenceReady
      ? "Активные участники через Realtime (не аналитика посещений)"
      : "Не удалось подключить онлайн; нажмите для подробностей";

    const shareInput = document.getElementById("shareUrlInput");
    if (shareInput) shareInput.value = getInvitationUrl();

    renderAnalyticsModalIfOpen();
  }

  function renderAnalyticsModalIfOpen() {
    const modal = document.getElementById("analyticsModal");
    if (!modal || modal.hidden) return;

    const onlineUsers = getUniqueOnlineList();
    const uniqueSet = new Set(onlineUsers.map((u) => u.visitorId || u.id));
    visitLog.forEach((v) => {
      if (v.visitorId) uniqueSet.add(v.visitorId);
    });

    document.getElementById("statOnlineNow").textContent = String(Math.max(1, onlineUsers.length));
    document.getElementById("statUniqueVisitors").textContent = String(Math.max(1, uniqueSet.size));
    document.getElementById("statTotalVisits").textContent = String(Math.max(1, visitLog.length));

    const activeBox = document.getElementById("activeVisitorsTable");
    activeBox.innerHTML = onlineUsers
      .map(
        (u) => `
        <div class="visitor-row">
          <div class="visitor-row-main">
            <div class="visitor-name-line">
              <span class="visit-status-dot is-online"></span>
              <span>${escapeHtml(u.name || "Гость")}</span>
              <span class="role-badge">${escapeHtml(u.role || "Читатель")}</span>
            </div>
            <div class="visitor-meta-line">${escapeHtml(u.device || "Браузер")}</div>
          </div>
          <div class="visitor-time-col">Вход: ${escapeHtml(formatMskDateTime(u.enteredAt))}</div>
        </div>
      `
      )
      .join("");

    const onlineSessionIds = new Set(Array.from(presenceMap.keys()));
    const histBox = document.getElementById("visitHistoryList");
    if (!visitLog.length) {
      histBox.innerHTML = `<div class="disc-empty">Журнал входов пуст.</div>`;
    } else {
      histBox.innerHTML = visitLog
        .map((v) => {
          const isNow = onlineSessionIds.has(v.sessionId) && !v.leftAt;
          return `
            <div class="visit-log-row">
              <div class="visit-log-main">
                <div class="visitor-name-line">
                  <span class="visit-status-dot ${isNow ? "is-online" : "is-offline"}"></span>
                  <span>${escapeHtml(v.name || "Гость")}</span>
                  <span class="role-badge">${escapeHtml(v.role || "Читатель")}</span>
                </div>
                <div class="visitor-meta-line">${escapeHtml(v.device || "")} · ${isNow ? "Сейчас на сайте" : v.leftAt ? "Вышел: " + escapeHtml(formatMskDateTime(v.leftAt)) : "Сессия завершена"}</div>
              </div>
              <div class="visitor-time-col">${escapeHtml(formatMskDateTime(v.enteredAt || v.ts))}</div>
            </div>
          `;
        })
        .join("");
    }
  }

  /* ------------------------------------------------------------------------
     ЗАГРУЗКА ФАЙЛОВ И СТУДИЯ КАРТИНОК (CTRL+V / DRAG&DROP / UPLOAD)
     ------------------------------------------------------------------------ */
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Ошибка чтения файла"));
      reader.readAsDataURL(file);
    });
  }

  function compressImageDataUrl(dataUrl, maxWidth, quality) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        const limit = maxWidth || 1280;
        if (w > limit) {
          h = Math.round((h * limit) / w);
          w = limit;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality || 0.85));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  async function uploadMediaBlobOrFile(file, isVideo) {
    if(CLOUD_ENABLED&&!isVideo&&window.VocImageTools&&['image/jpeg','image/png','image/webp'].includes(file?.type))return window.VocImageTools.read(file);
    if (CLOUD_ENABLED && isVideo) {
      if (!cloudClient?.ready || !window.VocMediaStorage) throw new Error("Дождитесь подключения к облачному хранилищу");
      const media = window.VocMediaStorage({...CLOUD_CONFIG, bucket:"voc-videos", maximumBytes:50*1024*1024}, {user:()=>currentUser, token:()=>cloudClient.accessToken()});
      return media.upload(file);
    }
    const rawDataUrl = await readFileAsDataUrl(file);
    if (CLOUD_ENABLED) {
      return compressImageDataUrl(rawDataUrl, 960, 0.78);
    }
    try {
      const resp = await fetch(new URL("/api/upload", new URL(syncApiUrl, location.href)), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl: rawDataUrl })
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.url) return new URL(data.url, new URL(syncApiUrl, location.href)).href;
      }
    } catch (_) {}

    if (isVideo) return rawDataUrl;
    return await compressImageDataUrl(rawDataUrl, 960, 0.78);
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.hidden = false;
  }

  function closeModal(id) {
    if(id==='userAuthModal')achievementsOwnTask++;
    if(id==='memberProfileModal')achievementsPublicTask++;
    const el = document.getElementById(id);
    if (el) el.hidden = true;
    if (id === "utilityModal") {
      activePasteHandler = null;
    }
    if (id === "docViewerModal") {
      const fr = document.getElementById("docViewerFrame");
      if (fr) fr.src = "about:blank";
    }
  }

  function openUtilityModal(title, html, setupFn) {
    document.getElementById("utilityModalTitle").textContent = title;
    const body = document.getElementById("utilityModalBody");
    body.innerHTML = html;
    openModal("utilityModal");
    if (typeof setupFn === "function") setupFn(body);
  }

  // 1. Студия центрального фото баннера
  function openHeroBannerModal(preloadedUrl) {
    const art = getCurrentArticle();
    if (!art) return;
    const st = Object.assign({ saturate: 45, brightness: 94, contrast: 104, posY: 36 }, art.bannerStyle || {});
    let currentUrl = preloadedUrl || art.bannerImage || "assets/banner-coruscant.jpg";

    openUtilityModal(
      "ФОТО В ЦЕНТРЕ ВЫПУСКА (ПОДДЕРЖКА CTRL+V)",
      `
      <div id="bannerDropZone" class="paste-drop-zone">
        <strong>Нажмите Ctrl+V</strong>, перетащите картинку сюда или <u>кликните для выбора файла</u>
      </div>
      <div id="bannerPreviewStage" class="img-preview-stage"></div>
      <div>
        <div class="modal-label">ИЛИ ПРЯМАЯ ССЫЛКА (URL) НА ИЗОБРАЖЕНИЕ</div>
        <input type="text" id="bannerUrlInput" class="voc-input" style="width:100%;" value="${escapeHtml(currentUrl)}" />
      </div>
      <div class="sliders-grid">
        <label class="slider-field">Позиция по вертикали (<span id="valPosY">${st.posY}</span>%)
          <input type="range" id="rngPosY" min="0" max="100" value="${st.posY}" />
        </label>
        <label class="slider-field">Яркость (<span id="valBri">${st.brightness}</span>%)
          <input type="range" id="rngBri" min="35" max="150" value="${st.brightness}" />
        </label>
        <label class="slider-field">Насыщенность (<span id="valSat">${st.saturate}</span>%)
          <input type="range" id="rngSat" min="0" max="160" value="${st.saturate}" />
        </label>
        <label class="slider-field">Контраст (<span id="valCon">${st.contrast}</span>%)
          <input type="range" id="rngCon" min="60" max="160" value="${st.contrast}" />
        </label>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
        <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
        <button type="button" id="saveHeroBannerBtn" class="ed-btn ed-btn-primary">Применить к выпуску</button>
      </div>
      `,
      (body) => {
        const stage = body.querySelector("#bannerPreviewStage");
        const urlInp = body.querySelector("#bannerUrlInput");
        const syncPreview = () => {
          st.posY = Number(body.querySelector("#rngPosY").value);
          st.brightness = Number(body.querySelector("#rngBri").value);
          st.saturate = Number(body.querySelector("#rngSat").value);
          st.contrast = Number(body.querySelector("#rngCon").value);
          body.querySelector("#valPosY").textContent = st.posY;
          body.querySelector("#valBri").textContent = st.brightness;
          body.querySelector("#valSat").textContent = st.saturate;
          body.querySelector("#valCon").textContent = st.contrast;
          applyBannerStyleToElement(stage, currentUrl, st);
        };
        syncPreview();

        ["#rngPosY", "#rngBri", "#rngSat", "#rngCon"].forEach((sel) => {
          body.querySelector(sel).addEventListener("input", syncPreview);
        });
        urlInp.addEventListener("input", () => {
          currentUrl = urlInp.value.trim();
          syncPreview();
        });

        const applyFile = async (file) => {
          showToast("Загрузка изображения...");
          currentUrl = await uploadMediaBlobOrFile(file, false);
          urlInp.value = currentUrl;
          syncPreview();
          showToast("Картинка готова!");
        };

        activePasteHandler = applyFile;
        bindDropZone(body.querySelector("#bannerDropZone"), applyFile);

        body.querySelectorAll("[data-close-modal]").forEach((b) =>
          b.addEventListener("click", () => closeModal("utilityModal"))
        );

        body.querySelector("#saveHeroBannerBtn").addEventListener("click", () => {
          pushUndoBeforeMutation();
          art.bannerImage = currentUrl || "assets/banner-coruscant.jpg";
          art.bannerStyle = Object.assign({}, st);
          commitStateImmediate("Обновлено главное фото выпуска");
          renderAll();
          closeModal("utilityModal");
        });
      }
    );
  }

  // 2. Вставка/редактирование картинки внутри статьи
  function openInlineImageModal(editIndex, preloadedUrl) {
    const art = getCurrentArticle();
    if (!art) return;
    const isEdit = typeof editIndex === "number" && art.inlineImages[editIndex];
    const existing = isEdit
      ? art.inlineImages[editIndex]
      : { url: preloadedUrl || "", caption: "", layout: "side", width: 55 };

    let currentUrl = preloadedUrl || existing.url || "";

    openUtilityModal(
      isEdit ? "РЕДАКТИРОВАНИЕ ФОТО В СТАТЬЕ" : "ВСТАВИТЬ КАРТИНКУ В СТАТЬЮ (CTRL+V)",
      `
      <div id="inlineDropZone" class="paste-drop-zone">
        <strong>Нажмите Ctrl+V</strong>, перетащите фото или <u>кликните для загрузки с компьютера</u>
      </div>
      <div id="inlinePreviewStage" class="img-preview-stage" style="background-size:contain;background-repeat:no-repeat;background-position:center;"></div>
      <div>
        <div class="modal-label">ССЫЛКА НА КАРТИНКУ</div>
        <input type="text" id="inlineUrlInput" class="voc-input" style="width:100%;" placeholder="https://... или вставьте через Ctrl+V" value="${escapeHtml(currentUrl)}" />
      </div>
      <div class="sliders-grid">
        <div>
          <div class="modal-label">РАСПОЛОЖЕНИЕ В СТАТЬЕ</div>
          <select id="inlineLayoutSelect" class="voc-input" style="width:100%;">
            <option value="side" ${existing.layout === "side" ? "selected" : ""}>Справа + подпись слева (как в сводках ВАР)</option>
            <option value="center" ${existing.layout !== "side" ? "selected" : ""}>По центру на ширину статьи</option>
          </select>
        </div>
        <label class="slider-field">Ширина блока (<span id="inlineWidthVal">${existing.width || 55}</span>%)
          <input type="range" id="inlineWidthRng" min="30" max="100" value="${existing.width || 55}" />
        </label>
      </div>
      <div>
        <div class="modal-label">ПОДПИСЬ К ФОТОГРАФИИ (МОЖНО В НЕСКОЛЬКО СТРОК)</div>
        <textarea id="inlineCaptionInput" class="voc-textarea" rows="3" placeholder="Например: Командование операции / описание кадра...">${escapeHtml(existing.caption || "")}</textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        ${
          preloadedUrl
            ? `<button type="button" id="switchToBannerBtn" class="ed-btn">Сделать главным фото в центре</button>`
            : ""
        }
        <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
        <button type="button" id="saveInlineImgBtn" class="ed-btn ed-btn-primary">${isEdit ? "Сохранить" : "Вставить в пост"}</button>
      </div>
      `,
      (body) => {
        const stage = body.querySelector("#inlinePreviewStage");
        const urlInp = body.querySelector("#inlineUrlInput");
        const wRng = body.querySelector("#inlineWidthRng");
        const wVal = body.querySelector("#inlineWidthVal");

        const refresh = () => {
          stage.style.backgroundImage = currentUrl ? `url("${currentUrl}")` : "none";
          wVal.textContent = wRng.value;
        };
        refresh();

        wRng.addEventListener("input", refresh);
        urlInp.addEventListener("input", () => {
          currentUrl = urlInp.value.trim();
          refresh();
        });

        const applyFile = async (file) => {
          showToast("Загрузка фотографии...");
          currentUrl = await uploadMediaBlobOrFile(file, false);
          urlInp.value = currentUrl;
          refresh();
          showToast("Фото загружено!");
        };

        activePasteHandler = applyFile;
        bindDropZone(body.querySelector("#inlineDropZone"), applyFile);

        const switchBtn = body.querySelector("#switchToBannerBtn");
        if (switchBtn) {
          switchBtn.addEventListener("click", () => {
            openHeroBannerModal(currentUrl);
          });
        }

        body.querySelectorAll("[data-close-modal]").forEach((b) =>
          b.addEventListener("click", () => closeModal("utilityModal"))
        );

        body.querySelector("#saveInlineImgBtn").addEventListener("click", () => {
          if (!currentUrl) {
            showToast("Сначала вставьте или выберите картинку");
            return;
          }
          pushUndoBeforeMutation();
          const obj = {
            id: existing.id || uid("img"),
            url: currentUrl,
            layout: body.querySelector("#inlineLayoutSelect").value,
            width: Number(wRng.value) || 55,
            caption: body.querySelector("#inlineCaptionInput").value.trim()
          };
          if (isEdit) art.inlineImages[editIndex] = obj;
          else art.inlineImages.push(obj);
          commitStateImmediate(isEdit ? "Обновлено встроенное фото" : "Добавлена фотография в статью");
          renderMainArticle();
          closeModal("utilityModal");
        });
      }
    );
  }

  // 3. Миниатюра правой колонки
  function openSidebarThumbModal(sbIdx) {
    const items = getActiveSidebarList();
    const item = items[sbIdx];
    if (!item) return;
    let currentUrl = item.image || "assets/thumb-gendai.jpg";

    openUtilityModal(
      "МИНИАТЮРА ЗАГОЛОВКА СПРАВА (CTRL+V)",
      `
      <div id="sbDropZone" class="paste-drop-zone">
        <strong>Нажмите Ctrl+V</strong>, перетащите картинку или <u>выберите файл</u>
      </div>
      <div id="sbPreview" class="img-preview-stage" style="height:110px;width:160px;margin:10px auto 0;"></div>
      <div>
        <div class="modal-label">ССЫЛКА НА МИНИАТЮРУ</div>
        <input type="text" id="sbUrlInput" class="voc-input" style="width:100%;" value="${escapeHtml(currentUrl)}" />
      </div>
      <div>
        <div class="modal-label">ПЕРЕХОД НА ВЫПУСК ПРИ КЛИКЕ</div>
        <select id="sbTargetPost" class="voc-input" style="width:100%;">
          <option value="">— Без перехода —</option>
          ${(state.postOrder || [])
            .map((pid) => {
              const pa = state.articles[pid];
              return pa
                ? `<option value="${escapeHtml(pid)}" ${item.articleId === pid ? "selected" : ""}>${escapeHtml(pa.title.slice(0, 62))}</option>`
                : "";
            })
            .join("")}
        </select>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
        <button type="button" id="saveSbThumbBtn" class="ed-btn ed-btn-primary">Сохранить</button>
      </div>
      `,
      (body) => {
        const stage = body.querySelector("#sbPreview");
        const inp = body.querySelector("#sbUrlInput");
        const sync = () => {
          stage.style.backgroundImage = currentUrl ? `url("${currentUrl}")` : "none";
        };
        sync();
        inp.addEventListener("input", () => {
          currentUrl = inp.value.trim();
          sync();
        });
        const applyFile = async (file) => {
          currentUrl = await uploadMediaBlobOrFile(file, false);
          inp.value = currentUrl;
          sync();
        };
        activePasteHandler = applyFile;
        bindDropZone(body.querySelector("#sbDropZone"), applyFile);
        body.querySelectorAll("[data-close-modal]").forEach((b) =>
          b.addEventListener("click", () => closeModal("utilityModal"))
        );
        body.querySelector("#saveSbThumbBtn").addEventListener("click", () => {
          pushUndoBeforeMutation();
          item.image = currentUrl || "assets/thumb-gendai.jpg";
          item.articleId = body.querySelector("#sbTargetPost").value;
          commitStateImmediate("Обновлена миниатюра боковой колонки");
          renderSidebar();
          closeModal("utilityModal");
        });
      }
    );
  }

  function bindDropZone(zoneEl, onFile) {
    if (!zoneEl) return;
    zoneEl.addEventListener("click", () => {
      pendingFileCallback = onFile;
      const inp = document.getElementById("imageFileInput");
      inp.value = "";
      inp.click();
    });
    zoneEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      zoneEl.classList.add("dragover");
    });
    zoneEl.addEventListener("dragleave", () => zoneEl.classList.remove("dragover"));
    zoneEl.addEventListener("drop", (e) => {
      e.preventDefault();
      zoneEl.classList.remove("dragover");
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && f.type.startsWith("image/")) onFile(f);
    });
  }

  // 4. Прикрепление видеоролика
  function openAttachVideoModal() {
    const art = getCurrentArticle();
    if (!art) return;
    let videoUrl = "";

    openUtilityModal(
      "ПРИКРЕПИТЬ ВИДЕОРОЛИК К ПУБЛИКАЦИИ",
      `
      <div>
        <div class="modal-label">ССЫЛКА НА YOUTUBE, VK ВИДЕО, RUTUBE ИЛИ ПРЯМОЙ .MP4 / .WEBM</div>
        <input type="text" id="vidUrlInput" class="voc-input" style="width:100%;" placeholder="https://www.youtube.com/watch?v=... или https://vk.com/video..." />
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <button type="button" id="uploadLocalVideoBtn" class="ed-btn">📁 Загрузить видеофайл (.mp4 / .webm до ${CLOUD_ENABLED ? 50 : 20} МБ)</button>
        <span id="vidUploadStatus" class="modal-hint" style="margin:0;"></span>
      </div>
      <p class="modal-hint">${CLOUD_ENABLED ? 'Бесплатный режим: до 50 МБ. Перед первой загрузкой владелец должен выполнить cloud/storage.sql. 100 МБ требуют подходящего тарифа или другого хранилища. Файл хранится в облаке, не на вашем ПК. <a href="cloud/storage.sql" target="_blank" rel="noopener">Открыть SQL настройки хранилища</a>' : "Для больших файлов используйте ссылку на облачное видео."}</p>
      <div>
        <div class="modal-label">ПОДПИСЬ / ЗАГОЛОВОК ВИДЕО</div>
        <input type="text" id="vidTitleInput" class="voc-input" style="width:100%;" placeholder="Например: Экстренное включение с Корусанта" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
        <button type="button" id="saveVideoBtn" class="ed-btn ed-btn-primary">Прикрепить видео</button>
      </div>
      `,
      (body) => {
        const urlInp = body.querySelector("#vidUrlInput");
        const statusEl = body.querySelector("#vidUploadStatus");

        body.querySelector("#uploadLocalVideoBtn").addEventListener("click", () => {
          pendingVideoFileCallback = async (file) => {
            const limit = (CLOUD_ENABLED ? 50 : 20) * 1024 * 1024;
            if (file.size > limit) { statusEl.textContent = `Файл больше ${limit/1024/1024} МБ. Выберите меньший файл.`; return; }
            const upload = body.querySelector("#uploadLocalVideoBtn"), save = body.querySelector("#saveVideoBtn");
            upload.disabled = save.disabled = true;
            statusEl.textContent = "Загрузка видео в облако… Не закрывайте окно.";
            try {
              const url = await uploadMediaBlobOrFile(file, true);
              if (!urlInp.isConnected) return;
              videoUrl = url; urlInp.value = url;
              statusEl.textContent = "Видео загружено. Нажмите «Прикрепить видео», чтобы сохранить его в публикации.";
            } catch (err) { statusEl.textContent = err.name === "AbortError" ? "Загрузка прервана по таймауту. Попробуйте снова." : err.message; }
            finally { upload.disabled = save.disabled = false; }
          };
          const vInp = document.getElementById("videoFileInput");
          vInp.value = "";
          vInp.click();
        });

        body.querySelectorAll("[data-close-modal]").forEach((b) =>
          b.addEventListener("click", () => closeModal("utilityModal"))
        );

        body.querySelector("#saveVideoBtn").addEventListener("click", () => {
          const finalUrl = urlInp.value.trim();
          if (!finalUrl) {
            showToast("Укажите ссылку на видео или загрузите файл");
            return;
          }
          pushUndoBeforeMutation();
          art.videos = art.videos || [];
          art.videos.push({
            id: uid("vid"),
            url: finalUrl,
            title: body.querySelector("#vidTitleInput").value.trim() || "Видеоматериал Голонета"
          });
          commitStateImmediate("Прикреплён видеоролик к выпуску");
          renderMainArticle();
          closeModal("utilityModal");
        });
      }
    );
  }

  // 4b. Прикрепление Google Документа / Таблицы / Презентации / Формы / файла Drive к публикации
  function openAttachDocModal(editIndex, prefilledUrl) {
    const art = getCurrentArticle();
    if (!art) return;
    art.docs = art.docs || [];
    const isEdit = typeof editIndex === "number" && art.docs[editIndex];
    const existing = isEdit
      ? art.docs[editIndex]
      : { url: prefilledUrl || "", title: "", tall: false };

    openUtilityModal(
      isEdit ? "РЕДАКТИРОВАНИЕ ПРИКРЕПЛЁННОГО ДОКУМЕНТА" : "📄 ПРИКРЕПИТЬ GOOGLE ДОКУМЕНТ К ВЫПУСКУ",
      `
      <div>
        <div class="modal-label">ССЫЛКА НА GOOGLE ДОКУМЕНТ / ТАБЛИЦУ / ПРЕЗЕНТАЦИЮ / ФОРМУ / ФАЙЛ DRIVE</div>
        <input type="text" id="gdocUrlInput" class="voc-input" style="width:100%;" placeholder="https://docs.google.com/document/d/.../edit?usp=sharing" value="${escapeHtml(existing.url || "")}" />
        <div class="modal-hint">
          💡 В самом Google Документе нажмите «Настройки доступа» → <strong>«Все, у кого есть ссылка — Читатель»</strong>, чтобы документ сразу отображался у всех посетителей прямо на сайте.
        </div>
      </div>
      <div>
        <div class="modal-label">ЗАГОЛОВОК / НАЗВАНИЕ ДОКУМЕНТА НА САЙТЕ</div>
        <input type="text" id="gdocTitleInput" class="voc-input" style="width:100%;" placeholder="Например: Официальный указ Сената / Протокол расследования" value="${escapeHtml(existing.title || "")}" />
      </div>
      <label class="voc-checkbox-row" style="display:flex;align-items:center;gap:8px;font-size:12px;color:#bfd3f5;">
        <input type="checkbox" id="gdocTallCheck" ${existing.tall ? "checked" : ""} />
        <span>Увеличенная высота чтения по умолчанию (развёрнутый лист)</span>
      </label>
      <div id="gdocLivePreviewBox" hidden>
        <div class="modal-label">ПРЕДПРОСМОТР ДОКУМЕНТА ПРЯМО СЕЙЧАС</div>
        <div class="gdoc-card">
          <div class="gdoc-frame-wrap" style="height:260px;">
            <iframe id="gdocModalPreviewFrame" src="about:blank"></iframe>
          </div>
        </div>
      </div>
      <div id="gdocModalErr" class="auth-error-msg" hidden></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
        <button type="button" id="saveGdocBtn" class="ed-btn ed-btn-primary">${isEdit ? "Сохранить изменения" : "📄 Прикрепить к выпуску"}</button>
      </div>
      `,
      (body) => {
        const urlInp = body.querySelector("#gdocUrlInput");
        const titleInp = body.querySelector("#gdocTitleInput");
        const prevBox = body.querySelector("#gdocLivePreviewBox");
        const prevFrame = body.querySelector("#gdocModalPreviewFrame");
        const errEl = body.querySelector("#gdocModalErr");

        const refreshPreview = () => {
          errEl.hidden = true;
          const raw = urlInp.value.trim();
          if (!raw) {
            prevBox.hidden = true;
            prevFrame.src = "about:blank";
            return;
          }
          const parsed = parseGoogleDocLink(raw);
          if (parsed) {
            prevBox.hidden = false;
            if (prevFrame.src !== parsed.embedUrl) {
              prevFrame.src = parsed.embedUrl;
            }
            if (!titleInp.value.trim()) {
              titleInp.placeholder = parsed.defaultTitle;
            }
          } else if (/^https?:\/\/.+\.pdf(\?.*)?$/i.test(raw)) {
            prevBox.hidden = false;
            prevFrame.src = raw;
          } else {
            prevBox.hidden = true;
            prevFrame.src = "about:blank";
          }
        };

        refreshPreview();
        urlInp.addEventListener("input", refreshPreview);

        body.querySelectorAll("[data-close-modal]").forEach((b) =>
          b.addEventListener("click", () => closeModal("utilityModal"))
        );

        body.querySelector("#saveGdocBtn").addEventListener("click", () => {
          const raw = urlInp.value.trim();
          const parsed = parseGoogleDocLink(raw);
          const isPdf = /^https?:\/\/.+\.pdf(\?.*)?$/i.test(raw);
          if (!parsed && !isPdf) {
            errEl.textContent = "Вставьте корректную ссылку на Google Документ (docs.google.com/...), файл Google Drive (drive.google.com/...) или прямой .pdf документ.";
            errEl.hidden = false;
            return;
          }
          pushUndoBeforeMutation();
          const docObj = {
            id: existing.id || uid("gdoc"),
            url: raw,
            title: titleInp.value.trim() || (parsed ? parsed.defaultTitle : "Официальный документ"),
            tall: Boolean(body.querySelector("#gdocTallCheck").checked)
          };
          if (isEdit) art.docs[editIndex] = docObj;
          else art.docs.push(docObj);

          commitStateImmediate(isEdit ? "Обновлён Google Документ в выпуске" : `Прикреплён документ: «${docObj.title.slice(0, 36)}»`);
          renderMainArticle();
          closeModal("utilityModal");
          showToast("Google Документ прикреплён и виден всем на сайте!");
        });
      }
    );
  }

  // 5. Создание нового поста (старые автоматически сдвигаются вниз и в Архив)
  function openNewPostModal(sectionOverride) {
    if (!isEditing) return;
    const selectedSection = typeof sectionOverride === "string" ? sectionOverride : viewMode === "section" ? currentNavId : Portal.sections(state)[0]?.id;
    let bannerUrl = "assets/banner-coruscant.jpg";
    const composedId=uid("post");

    openUtilityModal(
      "НОВАЯ ПУБЛИКАЦИЯ",
      `
      <div>
        <label class="modal-label" for="npSection">РАЗДЕЛ</label>
        <select id="npSection" class="voc-input">${Portal.sections(state).map(item => `<option value="${escapeHtml(item.id)}" ${item.id === selectedSection ? "selected" : ""}>${escapeHtml(sectionOptionLabel(item))}</option>`).join("")}</select>
        <p class="portal-muted">На главной до полуночи CRS действует иерархия меток, заданная в «Управлять метками». Затем приоритет снимается. Остальные новости — в общей ленте по дате; сводки отдельно. В разделах всегда новые сверху.</p>
        <label class="modal-label" for="npPriority">МЕТКА СОБЫТИЯ</label>
        <select id="npPriority" class="voc-input">${Portal.eventLabels(state).map(p=>`<option value="${p.id}" ${p.id==='normal'?'selected':''}>${escapeHtml(p.label)}</option>`).join('')}</select>
      </div>
      <div class="sliders-grid">
        <div>
          <div class="modal-label">РУБРИКА | ПЛАНЕТА</div>
          <input type="text" id="npCategory" class="voc-input" style="width:100%;" value="" placeholder="Например: ФРОНТ | УТАПАУ" title="После черты — планета, где произошло событие" />
        </div>
        <div>
          <div class="modal-label">ПЛАШКА</div>
          <input type="text" id="npBadge" class="voc-input" style="width:100%;" value="РЕДАКЦИЯ" />
        </div>
      </div>
      <div>
        <div class="modal-label">ЗАГОЛОВОК ПУБЛИКАЦИИ</div>
        <input type="text" id="npTitle" class="voc-input" style="width:100%;" placeholder="Введите громкий заголовок выпуска..." />
      </div>
      <div>
        <div class="modal-label">КРАТКИЙ ЛИД (ПОДЗАГОЛОВОК НА БАННЕРЕ)</div>
        <textarea id="npLead" class="voc-textarea" rows="2" placeholder="Краткая суть новости в 1–2 предложениях..."></textarea>
      </div>
      <div id="npDropZone" class="paste-drop-zone" style="padding:10px;">
        Главное фото выпуска: <strong>Ctrl+V</strong>, перетащите или <u>выберите файл</u> (по умолчанию панорама Корусанта)
      </div>
      <div id="npPreview" class="img-preview-stage" style="height:105px;"></div>
      <div>
        <div class="modal-label">ТЕКСТ СТАТЬИ (РАЗДЕЛЯЙТЕ АБЗАЦЫ ПУСТОЙ СТРОКОЙ)</div>
        <textarea id="npBody" class="voc-textarea" rows="4" placeholder="КОРУСАНТ — Текст первого абзаца...\n\nТекст второго абзаца..."></textarea>
      </div>
      <div>
        <div class="modal-label">ССЫЛКА НА GOOGLE ДОКУМЕНТ (НЕОБЯЗАТЕЛЬНО — СРАЗУ ОТОБРАЗИТСЯ В ПОСТЕ)</div>
        <input type="text" id="npGdocUrl" class="voc-input" style="width:100%;" placeholder="https://docs.google.com/document/d/.../edit?usp=sharing" />
      </div>
      <div id="npLinksHost" class="portal-links-editor"><div class="modal-label">СВЯЗАННЫЕ ПУБЛИКАЦИИ (НЕОБЯЗАТЕЛЬНО)</div></div>
      <div id="npShadowClaimBox" hidden style="border:1px dashed #4a6cf7;border-radius:8px;padding:8px 10px;">
        <div class="modal-label">⬢ ДЛЯ КНС (НЕОБЯЗАТЕЛЬНО — ВИДЯТ ТОЛЬКО ТЕНЕВЫЕ РЕДАКТОРЫ)</div>
        <div class="portal-muted" style="margin:2px 0 6px;">Заполните «ложь» — через 5 минут в «Вестнике Независимых Систем» выйдет КНС-версия, которая её разоблачит. Оставьте пустым — КНС-версии не будет.</div>
        <input type="text" id="npShadowClaim" class="voc-input" style="width:100%;" maxlength="600" placeholder="Что «Вестник Независимых Систем» разоблачит: например, «Потерь нет, всё по плану»" />
        <input type="text" id="npShadowLabel" class="voc-input" style="width:100%;margin-top:6px;" maxlength="40" placeholder="Подпись блока (пусто — «Республика заявляет»)" />
      </div>
      <fieldset class="portal-poll-editor">
        <legend>Опрос к публикации</legend>
        <label class="modal-label" for="npPollQuestion">ВОПРОС</label>
        <input type="text" id="npPollQuestion" class="voc-input" maxlength="300" value="Поддерживаете ли вы позицию Республики по данному вопросу?" />
        ${pollEditorMarkup([{label:'Да'},{label:'Нет'}],'npPoll')}
        <p class="portal-muted">Голосование начнётся с нуля. Вопрос можно настроить и после публикации через ⚙.</p>
      </fieldset>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
        <button type="button" id="publishNewPostBtn" class="ed-btn ed-btn-primary">🚀 Опубликовать выпуск</button>
      </div>
      `,
      (body) => {
        const readNewPoll=bindPollEditor(body,"npPoll");
        // «Ложь» для КНС: поле видят только теневые редакторы; хранится в закрытой таблице, не в публикации.
        if(CLOUD_ENABLED&&cloudClient?.shadow)void cloudClient.shadow('me').then(me=>{if(me?.canEdit)body.querySelector('#npShadowClaimBox').hidden=false;}).catch(()=>{});
        const shadowClaim=async title=>{const box=body.querySelector('#npShadowClaimBox'),claim=body.querySelector('#npShadowClaim').value.trim();
          if(box.hidden||!claim)return;
          try{await cloudClient.shadow('claim_set',{title,claim,label:body.querySelector('#npShadowLabel').value.trim()});}catch(error){showToast('«Ложь» для КНС не сохранена: '+error.message);}};
        const linkPicker=window.VocLinkPicker?.create({container:body.querySelector('#npLinksHost'),getState:()=>state});
        const prev = body.querySelector("#npPreview");
        const sync = () => applyBannerStyleToElement(prev, bannerUrl, { saturate: 50, brightness: 90, contrast: 105, posY: 36 });
        sync();

        const onFile = async (file) => {
          bannerUrl = await uploadMediaBlobOrFile(file, false);
          sync();
        };
        activePasteHandler = onFile;
        bindDropZone(body.querySelector("#npDropZone"), onFile);

        body.querySelectorAll("[data-close-modal]").forEach((b) =>
          b.addEventListener("click", () => closeModal("utilityModal"))
        );

        const scheduleField=window.VocPublicationTime?.create({container:body,before:body.querySelector('#publishNewPostBtn').parentElement,id:'npPublishAt',button:body.querySelector('#publishNewPostBtn')});
        let scheduleMemo=null,publishing=false;
        body.querySelector("#publishNewPostBtn").addEventListener("click", async () => {
          if(publishing)return;
          let publishAt;try{publishAt=scheduleField?.read();}catch(error){showToast(error.message);return;}

          const title = body.querySelector("#npTitle").value.trim();
          if (!title) {
            showToast("Введите заголовок нового выпуска");
            return;
          }
          const pollQuestion = body.querySelector("#npPollQuestion").value.trim();
          const pollOptions=readNewPoll(),pollLeft=pollOptions[0]?.label,pollRight=pollOptions[1]?.label;
          try{Portal.validatePoll(pollQuestion,pollOptions);}catch(e){showToast(e.message);return;}
          const rawBody = body.querySelector("#npBody").value.trim();
          const paragraphs = rawBody
            ? rawBody
                .split(/\n\s*\n/)
                .map((p) => escapeHtml(p.trim()))
                .filter(Boolean)
            : ["<span class=\"hl-prefix\">КОРУСАНТ</span> — Подробности уточняются корреспондентами Пресс-службы Республики."];

          const rawGdoc = body.querySelector("#npGdocUrl").value.trim();
          const parsedDoc = rawGdoc ? parseGoogleDocLink(rawGdoc) : null;
          const initialDocs = parsedDoc
            ? [{ id: uid("gdoc"), url: rawGdoc, title: parsedDoc.defaultTitle, tall: false }]
            : [];

          const newId = composedId;
          const prevLead = state.articles[state.postOrder[0]];

          const nextSidebar = deepClone((prevLead && prevLead.issueSidebar) || state.sidebarItems || []);
          if (prevLead && !nextSidebar.some((s) => s.articleId === prevLead.id)) {
            nextSidebar.unshift({
              id: uid("sb"),
              articleId: prevLead.id,
              image: prevLead.bannerImage || "assets/thumb-gendai.jpg",
              title: prevLead.title || "Предыдущий выпуск",
              excerpt: (prevLead.lead || "").slice(0, 110) || "Читать предыдущий материал выпуска..."
            });
            if (nextSidebar.length > 4) nextSidebar.length = 4;
          }

          const article = {
            id: newId,
            createdAt: Date.now(),
            sectionId: body.querySelector("#npSection").value,
            newsPriority: body.querySelector("#npPriority").value,
            badge: body.querySelector("#npBadge").value.trim() || "ГОРЯЧИЕ НОВОСТИ",
            categoryLine: body.querySelector("#npCategory").value.trim() || "НОВОСТИ",
            bannerImage: bannerUrl,
            bannerStyle: { saturate: 50, brightness: 90, contrast: 105, posY: 36 },
            title,
            lead: body.querySelector("#npLead").value.trim() || "Экстренное сообщение официального канала Пресс-службы Республики.",
            paragraphs,
            inlineImages: [],
            videos: [],
            docs: initialDocs,
            issueSidebar: nextSidebar,
            issueOther: deepClone((prevLead && prevLead.issueOther) || state.otherHeadlines || []),
            issueAlso: deepClone((prevLead && prevLead.issueAlso) || state.alsoInNews || []),
            issuePoll: {
              id: "poll-" + newId,
              title: "ОПРОС",
              question: pollQuestion,
              options:pollOptions,
              leftLabel: pollLeft,
              rightLabel: pollRight,
              baseLeft: 0,
              baseRight: 0
            },
            issueTicker: [title, ...((prevLead && prevLead.issueTicker) || []).slice(0, 2)]
          };
          const relatedPosts=window.VocReaderModel?.cleanLinks(linkPicker?.get()||[],state,newId)||[];
          if(relatedPosts.length)article.relatedPosts=relatedPosts;

          if(publishAt){
            if(!CLOUD_ENABLED||!cloudClient?.publications){showToast('Для публикации по времени нужна облачная база Supabase.');return;}
            const owner=currentUser?.key,character=currentUser?.characterId;
            const payload={...article};delete payload.id;delete payload.createdAt;
            const signature=JSON.stringify({relatedPosts,publishAt,section:article.sectionId,priority:article.newsPriority,badge:article.badge,category:article.categoryLine,title:article.title,lead:article.lead,paragraphs:article.paragraphs,banner:bannerUrl,document:rawGdoc,poll:[pollQuestion,pollOptions]});
            const requestId=scheduleMemo?.requestId||crypto.randomUUID();
            if(scheduleMemo?.signature!==signature)scheduleMemo={signature,requestId,packet:{requestId,kind:'manual',article:payload,publishAt}};
            publishing=true;const send=body.querySelector('#publishNewPostBtn');send.disabled=true;
            try{
              const result=await cloudClient.publications('schedule',scheduleMemo.packet);
              if(owner!==currentUser?.key||character!==currentUser?.characterId)return;
              if(!result?.id||result.status!=='pending')throw Error('Проверьте расписание в кабинете: нет подтверждения ожидающей публикации.');
              await shadowClaim(article.title);
              closeModal('utilityModal');showToast('Запланировано: '+window.VocPublicationTime.format(result.publish_at)+'. Вкладку можно закрыть.');
            }catch(error){if(owner===currentUser?.key)showToast(error.message);}
            finally{publishing=false;send.disabled=false;}
            return;
          }
          if(!body.querySelector('#npShadowClaimBox').hidden&&body.querySelector('#npShadowClaim').value.trim()){publishing=true;try{await shadowClaim(title);}finally{publishing=false;}}
          pushUndoBeforeMutation();
          state.articles[newId]=article;
          state.postOrder.unshift(newId);
          state.activeArticleId = newId;
          state.broadcastSeq = (Number(state.broadcastSeq) || 0) + 1;
          lastBroadcastSeq = state.broadcastSeq;
          lastLeadPostId = newId;
          const mainNav = (state.navItems || []).find((n) => n.id === "main");
          if (mainNav) mainNav.articleId = newId;

          currentArticleId = newId;
          currentNavId = "";
          viewMode = "article";

          commitStateImmediate(`Опубликован новый выпуск: «${title.slice(0, 42)}»`);
          renderAll();
          closeModal("utilityModal");
          showToast("Публикация добавлена в ленту. Статус сохранения — в индикаторе облака.");
        });
      }
    );
  }

  // 6. Окраска выделенного текста (Синий / Золотой / Зелёный / Красный)
  function saveCurrentSelection() {
    savedSelectionRange=null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const bodyEl = document.getElementById("articleBody");
    if (bodyEl && bodyEl.contains(range.commonAncestorContainer) && !range.collapsed) {
      savedSelectionRange = range.cloneRange();
    }
  }

  const textColors=[['hl-prefix','Синий','#63a4ff'],['hl-gold','Золотой','#f5c451'],['hl-green','Зелёный','#4ade80'],['hl-red','Красный','#f87171'],['hl-cyan','Голубой','#67e8f9'],['hl-orange','Оранжевый','#fdba74'],['hl-purple','Лавандовый','#c4b5fd'],['hl-pink','Розовый','#f9a8d4'],['hl-white','Белый','#f8fafc'],['hl-silver','Серебряный','#b8c8dc'],['hl-lime','Лаймовый','#bef264'],['hl-teal','Бирюзовый','#5eead4'],['hl-default','Обычный цвет','#d6deed']];
  function openColorHighlightModal(){openTextFormatModal(false);}
  function openTextFormatModal(size){
    if(!isEditing||!access().edit)return;
    const art=getCurrentArticle(),articleId=currentArticleId,range=savedSelectionRange?.cloneRange();
    const selected=range&&!range.collapsed&&document.getElementById('articleBody').contains(range.commonAncestorContainer);
    const values=size?[['text-xs','Мелкий · 12 px'],['text-sm','Небольшой · 14 px'],['text-base','Обычный · 16 px'],['text-lg','Крупный · 20 px'],['text-xl','Большой · 24 px'],['text-2xl','Очень большой · 32 px']]:textColors;
    openUtilityModal(size?'РАЗМЕР ТЕКСТА':'ЦВЕТ ТЕКСТА',`
      <p class="portal-muted">${selected?'Выделено: «'+escapeHtml(range.toString().slice(0,160))+'»':'Выделите слова в статье перед открытием. Можно применить оформление ко всему тексту статьи ниже.'}</p>
      <div class="palette-grid">${values.map(([cls,label,color])=>`<button type="button" class="ed-btn" data-format="${cls}" ${color?`style="color:${color}"`:''}>${label}</button>`).join('')}</div>
      <label class="voc-checkbox-row"><input type="checkbox" id="formatWholeArticle"> Применить ко всему тексту статьи (всем абзацам)</label>
      <p class="portal-muted">Заголовок и лид не меняются. Цвет и размер сохраняются независимо. Изменения можно отменить кнопкой Undo.</p>`,body=>{
      body.querySelectorAll('[data-format]').forEach(button=>button.onclick=()=>{
        if(!isEditing||!access().edit||currentArticleId!==articleId||getCurrentArticle()!==art)return;
        const all=body.querySelector('#formatWholeArticle').checked,root=document.getElementById('articleBody');
        if(!all&&(!selected||!range.commonAncestorContainer.isConnected||!root.contains(range.commonAncestorContainer))){showToast('Выделите текст или отметьте «Применить ко всему тексту статьи».');return;}
        const cls=button.dataset.format,nodes=[],walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
        while(walker.nextNode()){
          const node=walker.currentNode;if(!node.parentElement.closest('.voc-paragraph[data-para-idx]'))continue;
          if(all||(range.intersectsNode(node)&&node.textContent.length)){
            const from=!all&&node===range.startContainer?range.startOffset:0,to=!all&&node===range.endContainer?range.endOffset:node.length;
            if(to>from)nodes.push({node,from,to});
          }
        }
        if(!nodes.length){showToast('Нет текста для оформления.');return;}
        pushUndoBeforeMutation();
        for(const {node,from,to}of nodes.reverse()){
          const r=document.createRange();r.setStart(node,from);r.setEnd(node,to);const span=document.createElement('span');span.className=cls;r.surroundContents(span);
        }
        root.querySelectorAll('.voc-paragraph[data-para-idx]').forEach(p=>art.paragraphs[Number(p.dataset.paraIdx)]=sanitizeRichParagraph(p.innerHTML));
        savedSelectionRange=null;commitStateImmediate(size?'Изменён размер текста':'Изменён цвет текста');renderMainArticle();closeModal('utilityModal');
      });
    });
  }

  function openEventLabelsModal(){
    if(!isEditing||!access().settings||isCurrentUserBanned())return;
    let labels=Portal.eventLabels(state).map(p=>({...p}));
    openUtilityModal('МЕТКИ СОБЫТИЙ И ИХ ПРИОРИТЕТ',`
      <p class="portal-muted">Сверху — выше приоритет на главной. Метки выше «Новости» выделяют публикации до 00:00 CRS; затем новости возвращаются в хронологическую ленту. В разделах всегда порядок по дате. Сводки остаются в отдельной подборке.</p>
      <div id="eventLabelRows"></div><button type="button" class="ed-btn" id="addEventLabelBtn">+ Новая метка</button>
      <p class="portal-muted">Базовая метка «Новости» нужна для статей без другой метки. При удалении остальных меток статьи не удаляются, а получают базовую метку. Управление доступно владельцу и помощнику.</p>
      <button type="button" class="ed-btn ed-btn-primary" id="saveEventLabelsBtn">Сохранить метки и иерархию</button>`,body=>{
      const rows=body.querySelector('#eventLabelRows');
      function read(){rows.querySelectorAll('[data-label-id]').forEach(input=>{const p=labels.find(p=>p.id===input.dataset.labelId);if(p){if(p.label!==input.value)p.heading=input.value;p.label=input.value;}});}
      function draw(){rows.innerHTML=labels.map((p,i)=>`<div class="event-label-editor"><input class="voc-input" aria-label="Название метки" maxlength="80" data-label-id="${escapeHtml(p.id)}" value="${escapeHtml(p.label)}"><button class="ed-btn" type="button" data-move="${i}" data-dir="-1" aria-label="Повысить приоритет" ${i===0?'disabled':''}>↑</button><button class="ed-btn" type="button" data-move="${i}" data-dir="1" aria-label="Понизить приоритет" ${i===labels.length-1?'disabled':''}>↓</button><button class="ed-btn ed-btn-danger" type="button" data-remove="${i}" ${p.id==='normal'?'disabled':''}>Удалить</button></div>`).join('');}
      rows.onclick=event=>{const move=event.target.closest('[data-move]'),remove=event.target.closest('[data-remove]');read();if(move){const i=Number(move.dataset.move),next=i+Number(move.dataset.dir);if(next>=0&&next<labels.length)[labels[i],labels[next]]=[labels[next],labels[i]];draw();}if(remove){const i=Number(remove.dataset.remove);if(labels[i].id!=='normal'&&confirm('Удалить метку? Статьи с ней получат базовую метку после сохранения.')){labels.splice(i,1);draw();}}};
      body.querySelector('#addEventLabelBtn').onclick=()=>{read();if(labels.length>=30){showToast('Не более 30 меток.');return;}labels.splice(Math.max(0,labels.findIndex(p=>p.id==='normal')),0,{id:uid('label'),label:'Новая метка',heading:'Новая метка'});draw();};
      body.querySelector('#saveEventLabelsBtn').onclick=()=>{if(!isEditing||!access().settings)return;read();const draft=deepClone(state);try{Portal.saveEventLabels(draft,labels);}catch(e){showToast(e.message);return;}pushUndoBeforeMutation();state=draft;commitStateImmediate('Обновлены метки событий и их иерархия');renderAll();closeModal('utilityModal');};draw();
    });
  }

  // 7. Настройка бегущей строки, опроса и блокировок
  function openTickerModal() {
    if (!access().edit || isCurrentUserBanned()) return;
    const list = getActiveTickerList();
    const editingDay = Portal.tickerDay();
    openUtilityModal(
      "РЕДАКТИРОВАНИЕ БЕГУЩЕЙ СТРОКИ ЭКСТРЕННЫХ НОВОСТЕЙ",
      `
      <div>
        <p class="portal-muted">Свой список заменяет автоматическую строку только до 00:00 CRS. Затем вернутся главная новость и сегодняшние публикации. Сами статьи не изменяются и не удаляются.</p>
        <div class="modal-label">КАЖДАЯ НОВОСТЬ — С НОВОЙ СТРОКИ</div>
        <textarea id="tickerLinesInput" class="voc-textarea" rows="6">${escapeHtml(list.join("\n"))}</textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
        <button type="button" id="resetTickerBtn" class="ed-btn">Вернуть автоматическую</button>
        <button type="button" id="saveTickerBtn" class="ed-btn ed-btn-primary">Сохранить до полуночи CRS</button>
      </div>
      `,
      (body) => {
        body.querySelectorAll("[data-close-modal]").forEach((b) =>
          b.addEventListener("click", () => closeModal("utilityModal"))
        );
        const saveLines = (lines) => {
          if (!access().edit || isCurrentUserBanned()) { showToast("Для изменения строки нужна роль редактора"); return; }
          pushUndoBeforeMutation();
          // Reuse the existing SQL/cloud editorial field, without changing article snapshots.
          state.tickerItems = {mode:"daily",day:Portal.tickerDay(),items:lines};
          commitStateImmediate(lines.length ? "Бегущая строка изменена до полуночи CRS" : "Возвращена автоматическая бегущая строка");
          renderTicker();
          closeModal("utilityModal");
        };
        body.querySelector("#resetTickerBtn").addEventListener("click", () => saveLines([]));
        body.querySelector("#saveTickerBtn").addEventListener("click", () => {
          if (editingDay !== Portal.tickerDay()) { showToast("Наступил новый день по CRS. Скопируйте текст и откройте редактор строки заново."); return; }
          const lines = body
            .querySelector("#tickerLinesInput")
            .value.split("\n")
            .map((s) => s.trim())
            .filter(Boolean);
          saveLines(lines);
        });
      }
    );
  }

  function pollEditorMarkup(options,prefix){
    return `<div id="${prefix}Options">${options.map((o,i)=>pollEditorRow(o.label,i,prefix)).join('')}</div><button type="button" class="ed-btn" id="${prefix}AddOption">+ Вариант ответа</button>`;
  }
  function pollEditorRow(label,i,prefix){
    return `<div class="poll-option-editor"><input type="text" class="voc-input" data-option-label maxlength="80" aria-label="Вариант ответа" ${i<2?`id="${prefix+(i===0?'Left':'Right')}${prefix==='ps'?'Lbl':''}"`:''} value="${escapeHtml(label)}"><button type="button" class="ed-btn ed-btn-danger" data-delete-option aria-label="Удалить вариант">×</button></div>`;
  }
  function bindPollEditor(body,prefix){
    const box=body.querySelector('#'+prefix+'Options'),add=body.querySelector('#'+prefix+'AddOption');
    const update=()=>{add.disabled=box.children.length>=10;box.querySelectorAll('[data-delete-option]').forEach(b=>b.disabled=box.children.length<=2);};
    add.onclick=()=>{if(box.children.length<10)box.insertAdjacentHTML('beforeend',pollEditorRow('',box.children.length,prefix));update();box.lastElementChild.querySelector('input').focus();};
    box.onclick=e=>{const button=e.target.closest('[data-delete-option]');if(button&&box.children.length>2){button.parentElement.remove();update();}};update();
    return ()=>[...box.querySelectorAll('[data-option-label]')].map((input,i)=>({id:i===0?'left':i===1?'right':'option-'+(i+1),label:input.value.trim()}));
  }
  function openPollSettingsModal() {
    if(!isEditing||!access().edit||isCurrentUserBanned())return;
    const poll=getActivePoll(),articleId=currentArticleId;
    if(!poll)return;
    const original=Portal.pollOptions(poll);
    openUtilityModal('НАСТРОЙКА ОПРОСА',`
      <label class="modal-label" for="psQuestion">ВОПРОС</label><input type="text" id="psQuestion" class="voc-input" maxlength="300" value="${escapeHtml(poll.question||'')}">
      ${pollEditorMarkup(original,'ps')}
      <p class="portal-muted">От 2 до 10 ответов. Один голос на аккаунт, выбор можно изменить или отменить. Изменение вопроса или ответов начинает новый опрос; прежние голоса не приписываются новым ответам.</p>
      <button type="button" id="resetLiveVotesBtn" class="ed-btn ed-btn-danger">Обнулить голоса читателей</button>
      <button type="button" id="savePollCfgBtn" class="ed-btn ed-btn-primary">Сохранить</button>`,body=>{
      const read=bindPollEditor(body,'ps');
      const active=()=>isEditing&&access().edit&&currentArticleId===articleId&&getActivePoll()===poll;
      body.querySelector('#resetLiveVotesBtn').onclick=()=>{if(!active()||!confirm('Начать новый опрос с тем же вопросом и ответами, обнулив отображаемые результаты?'))return;pushUndoBeforeMutation();poll.id=uid('poll');poll.baseLeft=poll.baseRight=0;commitStateImmediate('Опрос начат заново');renderPoll();closeModal('utilityModal');};
      body.querySelector('#savePollCfgBtn').onclick=()=>{
        if(!active())return;
        const question=body.querySelector('#psQuestion').value.trim(),options=read();
        try{Portal.validatePoll(question,options);}catch(e){showToast(e.message);return;}
        const changed=question!==poll.question||JSON.stringify(options.map(o=>o.label))!==JSON.stringify(original.map(o=>o.label));
        if(changed&&!confirm('Изменение вопроса или ответов начнёт новый опрос с нуля. Продолжить?'))return;
        if(!changed){closeModal('utilityModal');return;}
        pushUndoBeforeMutation();poll.id=uid('poll');poll.question=question;poll.options=options;poll.leftLabel=options[0].label;poll.rightLabel=options[1].label;poll.baseLeft=poll.baseRight=0;
        commitStateImmediate('Обновлены параметры опроса');renderPoll();closeModal('utilityModal');
      };
    });
  }

  function openBanManagerModal() {
    if(CLOUD_ENABLED){openStaffManager();return;}
    const renderContent = () => {
      const entries = Object.entries(state.bannedUsers || {});
      openUtilityModal(
        "УПРАВЛЕНИЕ БЛОКИРОВКАМИ ЧАТА И ОБСУЖДЕНИЙ",
        `
        <div class="modal-block">
          <div class="modal-label">ЗАБЛОКИРОВАТЬ ПО ПОЗЫВНОМУ (НИКНЕЙМУ АККАУНТА)</div>
          <div class="share-row">
            <input type="text" id="manualBanNick" class="voc-input" placeholder="Введите никнейм пользователя..." />
            <button type="button" id="manualBanBtn" class="ed-btn ed-btn-danger">Заблокировать</button>
          </div>
        </div>
        <div class="modal-block">
          <div class="modal-label">СПИСОК ЗАБЛОКИРОВАННЫХ (${entries.length})</div>
          ${
            !entries.length
              ? `<div class="disc-empty">Заблокированных пользователей нет.</div>`
              : `<div class="visitor-list-box">
                  ${entries
                    .map(
                      ([k, info]) => `
                      <div class="visitor-row">
                        <div>
                          <div style="font-weight:700;color:#ffd0d0;">${escapeHtml((info && info.name) || k)}</div>
                          <div style="font-size:10.5px;color:#8397b8;">ID: ${escapeHtml(k)} · ${escapeHtml(formatMskDateTime(info && info.bannedAt))}</div>
                        </div>
                        <button type="button" class="ed-btn" data-unban-key="${escapeHtml(k)}">Разблокировать</button>
                      </div>
                    `
                    )
                    .join("")}
                </div>`
          }
        </div>
        `,
        (body) => {
          body.querySelector("#manualBanBtn").addEventListener("click", () => {
            const nick = body.querySelector("#manualBanNick").value.trim();
            if (!nick) return;
            pushUndoBeforeMutation();
            state.bannedUsers = state.bannedUsers || {};
            state.bannedUsers["acc:" + nick.toLowerCase()] = { name: nick, bannedAt: Date.now() };
            commitStateImmediate(`Заблокирован аккаунт «${nick}»`);
            renderAll();
            renderContent();
          });

          body.querySelectorAll("[data-unban-key]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const k = btn.getAttribute("data-unban-key");
              pushUndoBeforeMutation();
              delete state.bannedUsers[k];
              commitStateImmediate("Снята блокировка пользователя");
              renderAll();
              renderContent();
            });
          });
        }
      );
    };
    renderContent();
  }

  /* ------------------------------------------------------------------------
     ПРИВЯЗКА ВСЕХ СОБЫТИЙ ИНТЕРФЕЙСА
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // Закрытие любых модалок по кнопке крестика или клику в фон
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
    });
    document.querySelectorAll(".voc-modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    // Скрытые file inputs
    document.getElementById("imageFileInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f && pendingFileCallback) {
        const cb = pendingFileCallback;
        pendingFileCallback = null;
        cb(f);
      }
    });
    document.getElementById("videoFileInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f && pendingVideoFileCallback) {
        const cb = pendingVideoFileCallback;
        pendingVideoFileCallback = null;
        cb(f);
      }
    });

    // Глобальная поддержка Ctrl+V для вставки скриншотов, картинок и ссылок Google Документов
    document.addEventListener("paste", (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (items) {
        for (let i = 0; i < items.length; i++) {
          if (items[i].type && items[i].type.startsWith("image/")) {
            const file = items[i].getAsFile();
            if (!file) continue;
            if (activePasteHandler) {
              e.preventDefault();
              activePasteHandler(file);
              return;
            }
            if (isEditing) {
              e.preventDefault();
              uploadMediaBlobOrFile(file, false).then((uploadedUrl) => {
                openInlineImageModal(null, uploadedUrl);
              });
              return;
            }
          }
        }
      }

      // Если админ в режиме редактирования нажал Ctrl+V со ссылкой на Google Документ вне полей ввода
      if (isEditing && e.clipboardData) {
        const t = e.target;
        const isTypingField =
          t &&
          (t.tagName === "INPUT" ||
            t.tagName === "TEXTAREA" ||
            t.isContentEditable ||
            (t.closest && t.closest("[contenteditable='true']")));
        if (!isTypingField) {
          const pastedText = String(e.clipboardData.getData("text/plain") || "").trim();
          if (parseGoogleDocLink(pastedText)) {
            e.preventDefault();
            openAttachDocModal(null, pastedText);
          }
        }
      }
    });

    // Горячие клавиши Undo / Redo для админа
    document.addEventListener("keydown", (e) => {
      if (!isEditing) return;
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        performUndo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))
      ) {
        e.preventDefault();
        performRedo();
      }
    });

    document.getElementById("staffManageBtn")?.addEventListener("click",openStaffManager);

    // Профиль и регистрация пользователей
    document.getElementById("userAccountBtn").addEventListener("click", () => openUserAuthModal("register"));
    document.getElementById("chatProfileBtn").addEventListener("click", () => openUserAuthModal("register"));
    const fullChatProfBtn = document.getElementById("fullChatProfileBtn");
    if (fullChatProfBtn) {
      fullChatProfBtn.addEventListener("click", () => openUserAuthModal("register"));
    }
    const expandChatBtn = document.getElementById("expandChatBtn");
    if (expandChatBtn) {
      expandChatBtn.addEventListener("click", () => {
        renderPresenceUI();
        renderChat();
        openModal("fullChatModal");
        setTimeout(() => {
          const fullBox = document.getElementById("fullChatMessagesBox");
          if (fullBox) fullBox.scrollTop = fullBox.scrollHeight;
          const inp = document.getElementById("fullChatInput");
          if (inp && !inp.closest("form").hidden) inp.focus();
        }, 40);
      });
    }
    document.querySelectorAll(".open-user-auth-btn").forEach((b) => {
      b.addEventListener("click", () => openUserAuthModal("register"));
    });
    document.getElementById("tabRegisterBtn").addEventListener("click", () => {
      authTabMode = "register";
      syncUserAuthModalView();
    });
    document.getElementById("tabLoginBtn").addEventListener("click", () => {
      authTabMode = "login";
      syncUserAuthModalView();
    });
    document.getElementById("userAuthForm").addEventListener("submit", handleUserAuthSubmit);
    document.getElementById("userLogoutBtn").addEventListener("click", handleUserLogout);
    document.getElementById('personalProfileForm').addEventListener('submit',savePersonalProfile);
    document.getElementById('characterCreateForm').addEventListener('submit',event=>{
      event.preventDefault();if(!event.currentTarget.reportValidity())return;
      void changeCharacter(null,document.getElementById('characterNewName').value.trim());
    });
    document.getElementById('profileAchievementsRefresh').onclick=()=>void loadOwnAchievements();
    document.getElementById('characterRetryBtn').onclick=()=>void loadCharacterList();
    document.getElementById('profilePhotoInput').addEventListener('change',event=>void selectProfilePhoto(event.target.files?.[0]));
    document.getElementById('profileChoosePhoto').onclick=()=>{const input=document.getElementById('profilePhotoInput');input.value='';input.click();};
    document.getElementById('profileRemovePhoto').onclick=()=>{
      profileAvatarTask++;profileDraftAvatar='';
      document.getElementById('profilePhotoInput').value='';
      document.getElementById('profileAvatarPreview').innerHTML=avatarMarkup({username:document.getElementById('profileUsername').value},true);
      document.getElementById('profileSaveStatus').textContent='Фото убрано из формы. Сохраните профиль, чтобы применить.';
      document.getElementById('profileSaveStatus').classList.remove('is-error');
    };
    document.getElementById('profileUsername').addEventListener('input',()=>{
      if(!profileDraftAvatar)document.getElementById('profileAvatarPreview').innerHTML=avatarMarkup({username:document.getElementById('profileUsername').value},true);
    });
    document.getElementById('memberProfileMessageBtn').onclick=()=>{const key=document.getElementById('memberProfileModal').dataset.profileKey;closeModal('memberProfileModal');void socialUI?.openPeer(key);};
    document.getElementById('memberProfileEditBtn').onclick=()=>{closeModal('memberProfileModal');openUserAuthModal('login');};
    document.getElementById("uaResendConfirmation").addEventListener("click", async (event) => {
      if (!cloudClient) return;
      const email = document.getElementById("uaEmail");
      if (!email.value.includes('@')||email.value.toLowerCase().endsWith('@login.voice-of-coruscant.invalid')||!email.reportValidity()) return;
      event.target.disabled = true;
      const err = document.getElementById("uaErrorMsg");
      try {
        await cloudClient.resendConfirmation(email.value.trim());
        err.textContent = "Запрос на повторное письмо отправлен. Доставку это не гарантирует: проверьте Спам; при отсутствии письма обратитесь к владельцу сайта.";
      } catch (error) { err.textContent = error.message; }
      finally { err.hidden = false; event.target.disabled = false; }
    });

    // Модалка онлайна и единой ссылки
    document.getElementById("inviteUsersBtn").addEventListener("click", () => {
      renderPresenceUI(); openModal("presenceModal");
      const share = document.getElementById("shareUrlInput");
      share.value = getInvitationUrl();
    });
    document.getElementById("presenceBtn").addEventListener("click", () => {
      renderPresenceUI();
      openModal("presenceModal");
    });
    document.getElementById("copyShareUrlBtn").addEventListener("click", () => {
      const inp = document.getElementById("shareUrlInput");
      navigator.clipboard
        .writeText(inp.value)
        .then(() => showToast("Ссылка на сайт скопирована!"))
        .catch(() => {
          inp.select();
          document.execCommand("copy");
          showToast("Ссылка скопирована!");
        });
    });

    // Вход в Админ-мод (строгая проверка без подсказок)
    document.getElementById("editorToggleBtn").addEventListener("click", () => {
      if (window.VocBuildGuard?.outdated) { showToast("Обновите сайт перед редактированием"); return; }
      if (isEditing) {
        isEditing = false;
        renderAll();
        return;
      }
      if (CLOUD_ENABLED && (!cloudClient || !cloudClient.ready)) {
        showToast("Дождитесь загрузки облачной базы"); return;
      }
      if (isAdminUnlocked || canEditWithoutPin()) {
        isEditing = true;
        broadcastMyPresence(false);
        renderAll();
        return;
      }
      if (CLOUD_ENABLED) {
        showToast(currentUser ? "Для публикации нужна роль редактора" : "Войдите в аккаунт редактора");
        if (!currentUser) openUserAuthModal("login");
        return;
      }
      document.getElementById("editorPinInput").value = "";
      document.getElementById("authErrorMsg").hidden = true;
      openModal("authModal");
      setTimeout(() => document.getElementById("editorPinInput").focus(), 40);
    });

    const tryUnlockAdmin = () => {
      if (CLOUD_ENABLED) return;
      const raw = document.getElementById("editorPinInput").value;
      const computed = hashAdminKey(raw);
      const expected = (state && state.pinHash) || DEFAULT_PIN_HASH;
      if (computed === expected) {
        isAdminUnlocked = true;
        isEditing = true;
        try { sessionStorage.setItem(LS_KEYS.ADMIN_UNLOCKED, "1"); } catch (_) {}
        closeModal("authModal");
        broadcastMyPresence(false);
        broadcastMyVisitEntry();
        renderAll();
        showToast("Режим администратора активирован");
      } else {
        document.getElementById("authErrorMsg").hidden = false;
      }
    };

    document.getElementById("unlockEditorBtn").addEventListener("click", tryUnlockAdmin);
    document.getElementById("editorPinInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        tryUnlockAdmin();
      }
    });

    // Кнопки панели администратора
    document.getElementById("btnUndo").addEventListener("click", performUndo);
    document.getElementById("btnRedo").addEventListener("click", performRedo);

    document.getElementById("btnVersionHistory").addEventListener("click", () => {
      selectedRevisionId = revisions[0] ? revisions[0].id : null;
      renderHistoryModal();
      openModal("historyModal");
    });

    document.getElementById("saveNamedCheckpointBtn").addEventListener("click", () => {
      openUtilityModal(
        "СОХРАНИТЬ ИМЕНОВАННУЮ ТОЧКУ В ИСТОРИИ",
        `
        <div>
          <div class="modal-label">НАЗВАНИЕ КОНТРОЛЬНОЙ ТОЧКИ</div>
          <input type="text" id="cpNameInput" class="voc-input" style="width:100%;" placeholder="Например: Перед вечерним выпуском новостей" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
          <button type="button" id="confirmSaveCpBtn" class="ed-btn ed-btn-primary">📌 Сохранить в истории</button>
        </div>
        `,
        (body) => {
          body.querySelectorAll("[data-close-modal]").forEach((b) =>
            b.addEventListener("click", () => closeModal("utilityModal"))
          );
          body.querySelector("#confirmSaveCpBtn").addEventListener("click", () => {
            const name = body.querySelector("#cpNameInput").value.trim() || "Ручная точка сохранения";
            recordRevision("📌 " + name, state);
            closeModal("utilityModal");
            renderHistoryModal();
            showToast("Контрольная точка сохранена в Истории!");
          });
        }
      );
    });

    document.getElementById("btnNewPost").addEventListener("click", openNewPostModal);
    document.getElementById("pollCancelBtn").addEventListener("click", () => handlePollClick(null));
    document.getElementById("articleBackBtn").addEventListener("click", () => {
      currentNavId = Portal.sectionOf(state, getCurrentArticle());
      revealSectionBranch(currentNavId,true);
      viewMode = "section";
      sectionPage = 1;
      renderAll();
    });
    const btnBroadcast = document.getElementById("btnBroadcastIssue");
    if (btnBroadcast) {
      btnBroadcast.addEventListener("click", () => {
        const art = getCurrentArticle();
        if (!art) return;
        pushUndoBeforeMutation();
        state.activeArticleId = art.id;
        state.broadcastRequestId = uid("broadcast");
        state.broadcastSeq = (Number(state.broadcastSeq) || 0) + 1;
        lastBroadcastSeq = state.broadcastSeq;
        commitStateImmediate(`Выпуск выведен в прямой эфир всем зрителям: «${(art.title || "").slice(0, 38)}»`);
        showToast("Специальный выпуск отправлен в эфир. Подтверждение сохранения — в статусе облака.");
      });
    }
    document.getElementById("btnChangeBanner").addEventListener("click", () => openHeroBannerModal());
    document.getElementById("bannerQuickEditBtn").addEventListener("click", () => openHeroBannerModal());
    document.getElementById("btnInsertInlineImage").addEventListener("click", () => openInlineImageModal());
    document.getElementById("btnAttachVideo").addEventListener("click", openAttachVideoModal);
    document.getElementById("btnAttachDoc").addEventListener("click", () => openAttachDocModal());

    const colorBtn = document.getElementById("btnColorHighlight");
    colorBtn.addEventListener("mousedown", (e) => {
      saveCurrentSelection();
      e.preventDefault();
    });
    colorBtn.addEventListener("click", openColorHighlightModal);
    const sizeBtn=document.getElementById('btnTextSize');sizeBtn.addEventListener('mousedown',e=>{saveCurrentSelection();e.preventDefault();});sizeBtn.addEventListener('click',()=>openTextFormatModal(true));

    document.getElementById("btnAddParagraph").addEventListener("click", () => {
      const art = getCurrentArticle();
      if (!art) return;
      pushUndoBeforeMutation();
      art.paragraphs.push("Новый абзац репортажа Пресс-службы Республики...");
      commitStateImmediate("Добавлен новый абзац в статью");
      renderMainArticle();
    });

    document.getElementById("btnManageTicker").addEventListener("click", openTickerModal);
    document.getElementById("tickerQuickEditBtn").addEventListener("click", openTickerModal);

    document.getElementById("btnVisitorAnalytics").addEventListener("click", () => {
      openModal("analyticsModal");
      renderAnalyticsModalIfOpen();
    });

    document.getElementById("clearVisitLogBtn").addEventListener("click", () => {
      visitLog = [];
      writeLsJson(LS_KEYS.VISITS, visitLog);
      sendPacket({ type: "visits_clear" }, "events", false);
      broadcastMyVisitEntry();
      renderAnalyticsModalIfOpen();
      showToast("Журнал входов очищен");
    });

    document.getElementById("btnBanManager").addEventListener("click", openBanManagerModal);

    document.getElementById("btnAccessSettings").addEventListener("click", () => {
      document.getElementById("allowGuestEditCheckbox").checked = Boolean(state.allowGuestEdit);
      document.getElementById("newPinInput").value = "";
      document.getElementById("pinChangeNotice").textContent = "";
      openModal("accessSettingsModal");
    });

    document.getElementById("allowGuestEditCheckbox").addEventListener("change", (e) => {
      pushUndoBeforeMutation();
      state.allowGuestEdit = Boolean(e.target.checked);
      commitStateImmediate(
        state.allowGuestEdit ? "Включено совместное редактирование" : "Выключено совместное редактирование"
      );
    });

    document.getElementById("saveNewPinBtn").addEventListener("click", () => {
      const raw = document.getElementById("newPinInput").value.trim();
      const notice = document.getElementById("pinChangeNotice");
      if (raw.length < 4) {
        notice.textContent = "Ключ должен содержать не менее 4 символов.";
        return;
      }
      state.pinHash = hashAdminKey(raw);
      document.getElementById("newPinInput").value = "";
      notice.textContent = "Новый секретный ключ сохранён и синхронизирован.";
      commitStateImmediate("Обновлён секретный ключ доступа редакции");
    });

    document.getElementById("btnResetDefault").addEventListener("click", () => {
      if(!access().settings)return;
      openUtilityModal(
        "ВОССТАНОВИТЬ ЭТАЛОННЫЕ 8 ПУБЛИКАЦИЙ?",
        `
        <div style="font-size:13px;color:#d6e4fb;line-height:1.5;">
          Текущее состояние предварительно сохранится в <strong>Истории изменений</strong>, после чего на сайте будут восстановлены все 8 исходных выпусков «Голоса Корусанта».
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
          <button type="button" id="confirmResetBtn" class="ed-btn ed-btn-danger">↺ Восстановить эталон</button>
        </div>
        `,
        (body) => {
          body.querySelectorAll("[data-close-modal]").forEach((b) =>
            b.addEventListener("click", () => closeModal("utilityModal"))
          );
          body.querySelector("#confirmResetBtn").addEventListener("click", () => {
            if (!canonicalDefaultState) return;
            recordRevision("Снимок перед сбросом к эталону", state);
            pushUndoBeforeMutation();
            const keepPin = state.pinHash;
            const keepBans = deepClone(state.bannedUsers || {});
            state = normalizeState(canonicalDefaultState);
            state.pinHash = keepPin || DEFAULT_PIN_HASH;
            state.bannedUsers = keepBans;
            currentArticleId = state.postOrder[0] || "post-1";
            viewMode = "home";
            currentNavId = "main";
            commitStateImmediate("Восстановлены все 8 эталонных выпусков");
            renderAll();
            closeModal("utilityModal");
            showToast("Все 8 эталонных выпусков восстановлены!");
          });
        }
      );
    });

    document.getElementById("btnExitEditor").addEventListener("click", () => {
      isEditing = false;
      renderAll();
    });

    // Добавление пунктов в колонки
    document.getElementById("addSidebarItemBtn").addEventListener("click", openRecommendationsSettings);

    document.getElementById("editPollVotesBtn").addEventListener("click", openPollSettingsModal);
    document.getElementById('pollOptions').addEventListener('click',event=>{const button=event.target.closest('[data-poll-choice]');if(button&&!button.disabled)handlePollClick(button.dataset.pollChoice);});
    document.getElementById('manageEventLabelsBtn').addEventListener('click',openEventLabelsModal);

    // Редактирование заголовков / шапки / полей статьи прямо на месте (contenteditable)
    document.querySelectorAll("[data-edit]").forEach((el) => {
      el.addEventListener("focus", () => {
        if (!undoCaptureBase) undoCaptureBase = deepClone(state);
      });
      el.addEventListener("input", () => {
        if (!isEditing) return;
        if(!access().settings)return;
        const field = el.getAttribute("data-edit");
        if (undoCaptureBase) {
          pushUndoSnapshotDirect(undoCaptureBase);
          undoCaptureBase = null;
        }
        state[field] = el.textContent.trim();
        scheduleStateCommit("Изменён заголовок раздела / канала");
      });
    });

    document.querySelectorAll("[data-article-edit]").forEach((el) => {
      el.addEventListener("focus", () => {
        if (!undoCaptureBase) undoCaptureBase = deepClone(state);
      });
      el.addEventListener("input", () => {
        if (!isEditing) return;
        const art = getCurrentArticle();
        if (!art) return;
        const field = el.getAttribute("data-article-edit");
        if (undoCaptureBase) {
          pushUndoSnapshotDirect(undoCaptureBase);
          undoCaptureBase = null;
        }
        art[field] = el.textContent.trim();
        scheduleStateCommit(`Изменён заголовок выпуска: «${(art.title || "").slice(0, 36)}»`);
      });
    });

    // Навигация между выпусками и Архивом
    document.getElementById("prevPostBtn").addEventListener("click", () => {
      const idx = state.postOrder.indexOf(currentArticleId);
      if (idx > 0) {
        currentArticleId = state.postOrder[idx - 1];
        currentNavId = "";
        renderAll();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    document.getElementById("nextPostBtn").addEventListener("click", () => {
      const idx = state.postOrder.indexOf(currentArticleId);
      if (idx >= 0 && idx < state.postOrder.length - 1) {
        currentArticleId = state.postOrder[idx + 1];
        currentNavId = "";
        renderAll();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    document.getElementById("openArchiveFromPagerBtn").addEventListener("click", () => {
      viewMode = "archive";
      currentNavId = "archive";
      archivePage = 1;
      renderAll();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("backToMainFromArchiveBtn").addEventListener("click", () => {
      viewMode = "home";
      currentArticleId = state.postOrder[0] || "post-1";
      currentNavId = "main";
      renderAll();
    });

    // Отправка сообщений в ЧАТ ГОЛОНЕТА (боковая колонка + полноэкранный мессенджер)
    document.getElementById("chatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const inp = document.getElementById("chatInput");
      if (submitChatMessageText(inp.value)) {
        inp.value = "";
      }
    });

    const fullChatForm = document.getElementById("fullChatForm");
    if (fullChatForm) {
      fullChatForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const inp = document.getElementById("fullChatInput");
        if (submitChatMessageText(inp.value)) {
          inp.value = "";
        }
      });
    }

    document.getElementById("deleteDiscussionTopicBtn").onclick=()=>void deleteSelectedDiscussion();

    // Обсуждения и создание новой темы
    document.getElementById("discussionTopicSelect").addEventListener("change", (e) => {
      currentTopicId = e.target.value;
      renderDiscussions();
    });

    document.getElementById("newDiscussionTopicBtn").addEventListener("click", () => {
      if (!canPostInChatAndDiscussions()) {
        openUserAuthModal("register");
        return;
      }
      if(CLOUD_ENABLED&&!currentUser?.key){openUserAuthModal("register");return;}
      openUtilityModal(
        "СОЗДАТЬ НОВУЮ ТЕМУ ОБСУЖДЕНИЯ",
        `
        <div>
          <div class="modal-label">НАЗВАНИЕ ТЕМЫ</div>
          <input type="text" id="newTopicTitleInp" class="voc-input" style="width:100%;" maxlength="110" placeholder="Например: Реакция сенаторов на события в секторе 7" />
        </div>
        <div>
          <div class="modal-label">ПЕРВОЕ СООБЩЕНИЕ В ТЕМЕ (НЕОБЯЗАТЕЛЬНО)</div>
          <textarea id="newTopicFirstMsg" class="voc-textarea" rows="3" placeholder="Начните обсуждение..."></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="ed-btn" data-close-modal="utilityModal">Отмена</button>
          <button type="button" id="createTopicConfirmBtn" class="ed-btn ed-btn-primary">Создать тему</button>
        </div>
        `,
        (body) => {
          body.querySelectorAll("[data-close-modal]").forEach((b) =>
            b.addEventListener("click", () => closeModal("utilityModal"))
          );
          body.querySelector("#createTopicConfirmBtn").addEventListener("click", () => {
            if(!canPostInChatAndDiscussions()||(CLOUD_ENABLED&&!currentUser?.key)){showToast("Создавать темы могут только зарегистрированные пользователи.");return;}
            const title = body.querySelector("#newTopicTitleInp").value.trim();
            if (!title) {
              showToast("Введите название темы");
              return;
            }
            const firstMessage=body.querySelector("#newTopicFirstMsg").value.trim();
            if(firstMessage.length>800){showToast("Первое сообщение — не более 800 символов. Текст оставлен в форме.");return;}
            const tId = uid("topic");
            const sendFirstMessage=()=>{
              const firstText = body.querySelector("#newTopicFirstMsg").value.trim();
              if (!firstText) return;
              const cm = {
                id: uid("disc"),
                topicId: tId,
                senderId: visitorId,
                characterId: currentUser?.characterId || currentUser?.key || "",
                accountKey: currentUser ? currentUser.key : "",
                author: getActorDisplayName(),
                role: currentUser ? currentUser.role : "Редакция",
                isEditor: Boolean(isAdminUnlocked),
                text: firstText,
                ts: Date.now()
              };
              discussionComments = mergeById(discussionComments, [cm], 150, true);
              writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
              sendPacket({ type: "disc_msg", comment: cm }, "disc", false);
            };
            const legacyCreate=()=>{
              state.discussionTopics = state.discussionTopics || [];
              state.discussionTopics.unshift({
                id: tId,
                title,
                author: getActorDisplayName(),
                isEditor: Boolean(isAdminUnlocked),
                createdAt: Date.now()
              });
              currentTopicId = tId;
              // Queue the topic snapshot first: cloud validates a comment's topic.
              commitStateImmediate(`Создана тема обсуждения: «${title.slice(0, 36)}»`);
              sendFirstMessage();
              renderDiscussions();
              closeModal("utilityModal");
            };
            if(CLOUD_ENABLED){
              // Cloud: a dedicated server function lets every registered user add a topic
              // without editor rights; the first message is sent only after the topic exists.
              const confirm=body.querySelector("#createTopicConfirmBtn");
              if(confirm.disabled)return;
              if(!cloudClient?.createDiscussionTopic){showToast("Облако ещё не подключено. Попробуйте через несколько секунд.");return;}
              confirm.disabled=true;confirm.textContent="Создаём…";
              cloudClient.createDiscussionTopic(tId,title).then(topic=>{
                state.discussionTopics=Array.isArray(state.discussionTopics)?state.discussionTopics:[];
                if(!state.discussionTopics.some(t=>t.id===tId))state.discussionTopics.unshift(topic);
                state.discussionTopicsInitialized=true;
                currentTopicId=tId;
                sendFirstMessage();
                renderDiscussions();
                closeModal("utilityModal");
                showToast("Тема «"+title.slice(0,40)+"» создана");
              }).catch(error=>{
                confirm.disabled=false;confirm.textContent="Создать тему";
                // Before discussion-create.sql is installed the owner and deputies keep the old way.
                if(/discussion-create\.sql/.test(error?.message||"")&&access().settings&&!isCurrentUserBanned()){legacyCreate();return;}
                showToast(error?.message||"Не удалось создать тему. Текст оставлен в форме.");
              });
              return;
            }
            legacyCreate();
          });
        }
      );
    });

    document.getElementById("discussionForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!canPostInChatAndDiscussions()) {
        openUserAuthModal("register");
        return;
      }
      const inp = document.getElementById("discussionInput");
      const text = inp.value.trim();
      if (!text) return;

      if(text.length>800){showToast("Комментарий — не более 800 символов. Текст оставлен в форме.");return;}
      if(!state.discussionTopics?.some(t=>t.id===currentTopicId)){showToast("Сначала создайте или выберите тему обсуждения.");return;}
      const cm = {
        id: uid("disc"),
        topicId: currentTopicId,
        senderId: visitorId,
        characterId: currentUser?.characterId || currentUser?.key || "",
        accountKey: currentUser ? currentUser.key : "",
        author: getActorDisplayName(),
        role: currentUser ? currentUser.role : "Редакция",
        isEditor: Boolean(isAdminUnlocked),
        text,
        ts: Date.now()
      };
      inp.value = "";
      discussionComments = mergeById(discussionComments, [cm], 150, true);
      writeLsJson(LS_KEYS.DISCUSSIONS, discussionComments);
      renderDiscussions();
      sendPacket({ type: "disc_msg", comment: cm }, "disc", false);
    });
  }

  /* ------------------------------------------------------------------------
     ИНИЦИАЛИЗАЦИЯ
     ------------------------------------------------------------------------ */
  async function init() {
    startMoscowClock();

    let liveServerState = null;
    // Cloud mode: the last cloud copy from this browser is shown instantly; the fresh one follows.
    const cloudCachePromise = CLOUD_ENABLED && window.VocStateCache ? window.VocStateCache.get() : Promise.resolve(null);
    const staticFiles = (async () => {
      try {
        const [factoryResp, stateResp] = await Promise.all([
          fetch("assets/factory-default.json?v=4", { cache: "no-cache" }).catch(() => null),
          fetch("state.json?v=4_" + Date.now(), { cache: "no-store" }).catch(() => null)
        ]);
        if (factoryResp && factoryResp.ok) {
          canonicalDefaultState = await factoryResp.json();
        }
        if (stateResp && stateResp.ok) {
          liveServerState = await stateResp.json();
          if (!canonicalDefaultState) canonicalDefaultState = deepClone(liveServerState);
        }
      } catch (_) {}
    })();
    const cloudCached = await cloudCachePromise;
    // First visit in cloud mode: do not flash the year-old starter posts; show a short loading cover
    // until the first cloud copy arrives (removed by the snapshot hook, or after 12 s at the latest).
    if (CLOUD_ENABLED && !cloudCached) {
      document.body?.classList.add("voc-first-load");
      setTimeout(() => document.body?.classList.remove("voc-first-load"), 12000);
    }
    // With a cached cloud copy the page does not wait for the static starter files at all.
    if (!(cloudCached?.state?.articles && Number(cloudCached.state.version || 0) >= 4)) await staticFiles;
    const cached = cloudCached?.state?.articles && Number(cloudCached.state.version || 0) >= 4 ? cloudCached.state : readLsJson(LS_KEYS.STATE, null);
    if (cloudCached?.state === cached && cached) {
      state = normalizeState(cached);
    } else if (liveServerState && liveServerState.articles && Number(liveServerState.version || 0) >= 4) {
      if (cached && cached.articles && Number(cached.version || 0) >= 4 && (cached.updatedAt || 0) > (liveServerState.updatedAt || 0)) {
        state = normalizeState(cached);
      } else {
        state = normalizeState(liveServerState);
      }
    } else if (cached && cached.articles && Number(cached.version || 0) >= 4) {
      state = normalizeState(cached);
    } else if (canonicalDefaultState) {
      state = normalizeState(canonicalDefaultState);
    } else {
      state = normalizeState({ version: 4, articles: {}, postOrder: [] });
    }

    if (!canonicalDefaultState) {
      canonicalDefaultState = deepClone(state);
    }

    currentArticleId = state.activeArticleId || state.postOrder[0] || "post-1";
    lastLeadPostId = state.postOrder[0] || "post-1";
    lastBroadcastSeq = Number(state.broadcastSeq) || 0;
    chatMessages = filterOutTombstones(chatMessages, deletedChatIds);
    discussionComments = filterOutTombstones(discussionComments, deletedDiscIds);
    ensureInitialRevision();
    workflowUI=window.VocWorkflowUI?.create({getClient:()=>cloudClient,getUser:()=>currentUser,getState:()=>state});
    readerUI=window.VocReaderUI?.create({getClient:()=>cloudClient,getUser:()=>currentUser,getState:()=>state,cloud:()=>CLOUD_ENABLED,
      getArticleId:()=>viewMode==='article'&&!isEditing&&state?.articles?.[currentArticleId]?currentArticleId:null,
      openArticle:id=>{if(state?.articles?.[id])openPortalArticle(id);},canEdit:()=>Boolean(access().edit),isEditing:()=>isEditing,
      toast:message=>showToast(message),onLogin:()=>openUserAuthModal('login')});
    readerUI?.mount();
    if(CLOUD_ENABLED)socialUI=window.VocSocialUI?.create({getClient:()=>cloudClient,getUser:()=>currentUser,getArticle:()=>viewMode==='article'&&!isEditing?currentArticleId:null,onLogin:()=>openUserAuthModal('login')});
    goloUI=window.VocGolo?.create({onNavigate:action=>{
      if(action==='register')openUserAuthModal('register');
      else if(action==='account')openUserAuthModal('login');
      else if(action==='messages')document.getElementById('createChatBtn')?.click();
    }});
    window.addEventListener('voc-open-golo',()=>{socialUI?.close();goloUI?.open();});
    bindEvents();
    renderAll();
    broadcastMyVisitEntry();
    connectNetworking();
    // New site version: reload by itself when it cannot interrupt anyone (no editing, nothing unsent,
    // no open window, nobody typing). Otherwise build-guard shows the update bar.
    if (window.VocBuildGuard) {
      window.VocBuildGuard.safeToReload = () => !isEditing && !(cloudClient?.pendingCount > 0) &&
        !document.querySelector('.voc-modal-backdrop:not([hidden])');
      setInterval(() => window.VocBuildGuard.retry?.(), 15000);
    }
    if (CLOUD_ENABLED) {
      ["btnAccessSettings", "clearVisitLogBtn", "btnVisitorAnalytics"].forEach((id) => {
        const button = document.getElementById(id); if (button) button.hidden = true;
      });
    }
    if (!CLOUD_ENABLED && new URLSearchParams(location.search).get("join") === "1" && !currentUser) openUserAuthModal("register");
    const cloudHelp = document.getElementById("cloudHelpLink");
    if (cloudHelp) cloudHelp.hidden = !CLOUD_ENABLED;
    document.getElementById("cloudExportPending").addEventListener("click", () => {
      if (!cloudClient) return;
      const data = new Blob([cloudClient.exportPending()], {type:"application/json"});
      const link = document.createElement("a"); link.href = URL.createObjectURL(data); link.download = "coruscant-pending.json"; link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    document.getElementById("cloudDiscardPending").addEventListener("click", () => {
      if (cloudClient && confirm("Удалить НЕОТПРАВЛЕННЫЕ изменения и загрузить версию из облака? Сначала скачайте локальную копию.")) void cloudClient.discardPending();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
