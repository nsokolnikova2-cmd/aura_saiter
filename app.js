/* ==========================================================================
   VOICE OF CORUSCANT — Live HoloNet Client & Real-Time WYSIWYG Editor
   Works both with Node WebSocket server (/ws) AND statically on GitHub Pages
   via multi-broker WSS HoloNet relay + BroadcastChannel.
   ========================================================================== */

(function () {
  "use strict";

  // --------------------------------------------------------------------------
  // 1. ЭТАЛОННОЕ СОСТОЯНИЕ (1:1 КОПИЯ ОРИГИНАЛА)
  // --------------------------------------------------------------------------
  const INITIAL_STATE = {
    version: 1,
    updatedAt: 1764843600000,
    allowGuestEdit: false,
    pinHash: "501", // по умолчанию код редакции: 501
    siteTitle: "VOICE OF CORUSCANT",
    siteSubtitle: "ГОЛОС КОРУСАНТА | ОФИЦИАЛЬНЫЙ КАНАЛ ПРЕСС-СЛУЖБЫ ВАР",
    activeArticleId: "gendai-main",
    navItems: [
      { id: "main", label: "ГЛАВНАЯ", articleId: "gendai-main" },
      { id: "core-worlds", label: "ЦЕНТРАЛЬНЫЕ МИРЫ", articleId: "core-security" },
      { id: "society", label: "ОБЩЕСТВО", articleId: "gendai-shift" },
      { id: "army", label: "АРМИЯ", articleId: "clones-frontline" },
      { id: "politics", label: "ПОЛИТИКА", articleId: "senate-measures" },
      { id: "holonet", label: "ГОЛОНЕТ", articleId: "cis-propaganda" },
      { id: "archive", label: "АРХИВ", articleId: "gendai-main" }
    ],
    sidebarTitle: "ГЛАВНЫЕ ЗАГОЛОВКИ",
    sidebarItems: [
      {
        id: "sb-1",
        articleId: "gendai-shift",
        image: "assets/thumb-gendai.jpg",
        title: "«Ген'Дай»: от защиты клонов к угрозе для них",
        excerpt: "Как движение совершило столь резкий разворот..."
      },
      {
        id: "sb-2",
        articleId: "clones-frontline",
        image: "assets/thumb-clones.jpg",
        title: "Клоны на передовой: «Мы не инструменты»",
        excerpt: "Реакция солдат на заявление радикалов..."
      },
      {
        id: "sb-3",
        articleId: "cis-propaganda",
        image: "assets/thumb-cis.jpg",
        title: "КНС: «Республика потеряла контроль над радикалами»",
        excerpt: "Сепаратисты используют раскол в движении..."
      }
    ],
    otherHeadlinesTitle: "ДРУГИЕ ЗАГОЛОВКИ",
    otherHeadlines: [
      {
        id: "oh-1",
        text: "Правозащитники осудили новую риторику «Ген'Дай»",
        articleId: "gendai-shift"
      },
      {
        id: "oh-2",
        text: "Гвардия усиливает охрану казарм клонов на Корусанте",
        articleId: "core-security"
      }
    ],
    alsoInNewsTitle: "ТАКЖЕ В НОВОСТЯХ",
    alsoInNews: [
      {
        id: "an-1",
        text: "Бывшие соратники «Ген'Дай» дистанцируются от радикалов",
        articleId: "gendai-shift"
      },
      {
        id: "an-2",
        text: "Сенат обсуждает новые меры безопасности в столице",
        articleId: "senate-measures"
      }
    ],
    poll: {
      id: "poll-gendai-1",
      title: "ОПРОС",
      question: "Оправдываете ли вы переход «Ген'Дай» к насилию против клонов?",
      leftLabel: "Нет",
      rightLabel: "Да",
      baseLeft: 69,
      baseRight: 31
    },
    tickerLabel: "ЭКСТРЕННЫЕ НОВОСТИ",
    tickerItems: [
      "«Ген'Дай» объявляет клонов «безнадёжными инструментами войны» и отказывается от их защиты",
      "Движение заявляет о готовности причинять вред клонам ради остановки войны",
      "Правозащитники осудили новую риторику «Ген'Дай»"
    ],
    articles: {
      "gendai-main": {
        id: "gendai-main",
        badge: "ГОРЯЧИЕ НОВОСТИ",
        categoryLine: "ОБЩЕСТВО | КОРУСАНТ",
        bannerImage: "assets/banner-coruscant.jpg",
        title: "«Ген'Дай» объявляет клонов «безнадёжными инструментами войны»: движение переходит к тотальной борьбе",
        lead: "После серии попыток «вразумить» солдат-клонов руководство группировки заявило, что больше не намерено их защищать и готово на любые меры, включая причинение вреда клонам, ради остановки войны.",
        paragraphs: [
          "<span class=\"hl-prefix\">КОРУСАНТ</span> — Радикальное движение «Ген'Дай», ранее выступавшее под лозунгами защиты прав клонов, сделало неожиданное и пугающее заявление. В распространённом через закрытые каналы Голонета обращении руководство группировки сообщило, что все попытки «вразумить» солдат-клонов и склонить их к отказу от участия в войне провалились.",
          "«Мы видели, как клоны снова и снова возвращаются на фронт, — говорится в заявлении. — Мы пытались достучаться до них, объяснить, что они — не пушечное мясо, что их жизнь имеет ценность. Но каждый раз мы натыкались на стену. Теперь мы понимаем: клоны — это не жертвы системы. Это помешанные на войне инструменты Республики, добровольно ставшие её оружием. Они не хотят мира — они хотят воевать».",
          "<span class=\"hl-prefix\">СМЕНА КУРСА:</span> Согласно заявлению, с этого момента «Ген'Дай» больше не считает клонов объектом защиты. Более того, руководство движения прямо объявило, что готово причинять вред клонам, если это поможет остановить войну. «Наша цель — прекратить эту бойню любыми методами, — подчёркивается в обращении. — И если для этого придётся уничтожать тех, кто стал её главным инструментом, мы пойдём на это. Мы больше не будем выбирать средства».",
          "Заявление вызвало шок даже среди тех, кто ранее симпатизировал движению. Правозащитные организации, ещё недавно поддерживавшие «Ген'Дай», поспешили дистанцироваться от новой риторики, назвав её «опасной и неприемлемой». «Мы боролись за права клонов, а не за их уничтожение, — заявил один из бывших соратников движения. — Это уже не борьба за справедливость. Это объявление войны всем, кто носит белую броню».",
          "Офис Канцлера Палпатина пока не дал официального комментария, однако источники в Корусантской гвардии сообщают о резком повышении уровня угрозы и усилении охраны военных объектов и казарм клонов. Сенаторы призывают к сдержанности, но признают, что ситуация выходит из-под контроля.",
          "«Голос Корусанта» продолжит следить за развитием событий. Очевидно одно: конфликт между радикалами и Республикой вступает в новую, гораздо более опасную фазу."
        ]
      },
      "gendai-shift": {
        id: "gendai-shift",
        badge: "АНАЛИТИКА",
        categoryLine: "ОБЩЕСТВО | НИЖНИЕ УРОВНИ КОРУСАНТА",
        bannerImage: "assets/banner-coruscant.jpg",
        title: "«Ген'Дай»: от защиты клонов к прямой угрозе для Великой Армии Республики",
        lead: "Хроника радикализации подпольного движения: почему бывшие правозащитники отвернулись от группировки после ультиматума в Голонете.",
        paragraphs: [
          "<span class=\"hl-prefix\">КОРУСАНТ</span> — Ещё несколько месяцев назад активисты «Ген'Дай» проводили мирные пикеты у Сенатского сектора, требуя признать солдат-клонов полноправными гражданами Республики и предоставить им право покидать службу.",
          "Однако по мере затягивания боевых действий во Внешнем Кольце внутри движения взяло верх радикальное крыло. Аналитики Службы безопасности Республики отмечают, что смена риторики произошла после провала подпольной агитационной кампании среди гарнизонов столицы.",
          "<span class=\"hl-prefix\">РАСКОЛ В ДВИЖЕНИИ:</span> Десятки координаторов уже объявили о выходе из структуры «Ген'Дай», предупредив об угрозе провокаций вблизи логистических узлов ВАР и медицинских центров на Корусанте."
        ]
      },
      "clones-frontline": {
        id: "clones-frontline",
        badge: "РЕПОРТАЖ ВАР",
        categoryLine: "АРМИЯ | ВНЕШНЕЕ КОЛЬЦО",
        bannerImage: "assets/banner-coruscant.jpg",
        title: "Клоны на передовой: «Мы не инструменты — мы защищаем Республику»",
        lead: "Бойцы действующих легионов Великой Армии Республики ответили на обвинения радикалов в нежелании прекращать войну.",
        paragraphs: [
          "<span class=\"hl-prefix\">ПЕРЕДОВАЯ</span> — Сообщения об ультиматуме «Ген'Дай» дошли до частей Великой Армии Республики за считаные часы. В полевых штабах заявление радикалов восприняли с холодной решимостью.",
          "«Те, кто прячется на нижних уровнях столицы, не видели сожжённых сепаратистами городов, — отметил один из офицеров-клонов ударного батальона. — Мы возвращаемся на фронт не ради войны как таковой, а ради наших братьев и миллиардов граждан, за спиной которых стоим только мы».",
          "<span class=\"hl-prefix\">БЕЗОПАСНОСТЬ ТЫЛА:</span> Командование ВАР усилило пропускной режим на всех пересыльных базах и космопортах Центральных Миров."
        ]
      },
      "cis-propaganda": {
        id: "cis-propaganda",
        badge: "МОНИТОРИНГ ГОЛОНЕТА",
        categoryLine: "ГОЛОНЕТ | СЕКТОР НАБЛЮДЕНИЯ",
        bannerImage: "assets/banner-coruscant.jpg",
        title: "КНС: «Республика потеряла контроль над собственными радикалами»",
        lead: "Информационные ретрансляторы Конфедерации Независимых Систем развернули масштабную кампанию вокруг кризиса на Корусанте.",
        paragraphs: [
          "<span class=\"hl-prefix\">МОНИТОРИНГ ВАР</span> — Теневые вещательные станции Сепаратистов немедленно подхватили обращение «Ген'Дай», транслируя выдержки на спорные сектора Среднего Кольца.",
          "Эксперты пресс-службы ВАР подчёркивают, что подобная синхронность вызывает серьёзные вопросы о возможных внешних источниках финансирования радикального крыла группировки.",
          "<span class=\"hl-prefix\">ПРЕДУПРЕЖДЕНИЕ:</span> Комиссия по охране Голонета призывает граждан доверять исключительно верифицированным каналам Республиканской информационной сети."
        ]
      },
      "core-security": {
        id: "core-security",
        badge: "СВОДКА БЕЗОПАСНОСТИ",
        categoryLine: "ЦЕНТРАЛЬНЫЕ МИРЫ | КОРУСАНТ",
        bannerImage: "assets/banner-coruscant.jpg",
        title: "Корусантская гвардия переведена на усиленный режим несения службы",
        lead: "Дополнительные патрули ударных клонов размещены у периметра казарм, правительственных платформ и транспортных тоннелей.",
        paragraphs: [
          "<span class=\"hl-prefix\">СЕКТОР СЕНАТА</span> — В связи с прямыми угрозами со стороны группировки «Ген'Дай» командование Корусантской гвардии ввело повышенный протокол досмотра воздушного транспорта вблизи военных объектов.",
          "Жителей верхних уровней предупреждают о возможных кратковременных задержках на линиях орбитальных шаттлов и просят немедленно сообщать о подозрительной активности."
        ]
      },
      "senate-measures": {
        id: "senate-measures",
        badge: "СЕНАТСКИЙ ВЕСТНИК",
        categoryLine: "ПОЛИТИКА | ГАЛАКТИЧЕСКИЙ СЕНАТ",
        bannerImage: "assets/banner-coruscant.jpg",
        title: "Сенат обсуждает экстренный пакет мер по защите военнослужащих в столице",
        lead: "Комитет внутренней безопасности собрался на внеочередное заседание после публикации угроз в закрытых сегментах Голонета.",
        paragraphs: [
          "<span class=\"hl-prefix\">ГАЛАКТИЧЕСКИЙ СЕНАТ</span> — Представители ключевых систем Центральных Миров выступили за ужесточение ответственности за посягательства на бойцов Великой Армии Республики в тылу.",
          "Часть сенаторов настаивает на сохранении баланса между мерами безопасности и гражданскими свободами, однако большинство сходится во мнении: прямые призывы к насилию против солдат перешли допустимую черту."
        ]
      }
    }
  };

  // --------------------------------------------------------------------------
  // 2. УТИЛИТЫ БЕЗОПАСНОСТИ И САНИТИЗАЦИИ
  // --------------------------------------------------------------------------
  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function simpleHash(str) {
    const clean = String(str || "").trim();
    if (clean === "501") return "501";
    let h = 2166136261;
    for (let i = 0; i < clean.length; i++) {
      h ^= clean.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "h_" + (h >>> 0).toString(16);
  }

  // Безопасная очистка текста абзаца (разрешаем только span.hl-prefix, b, strong, i, em, br)
  function sanitizeRichHtml(html) {
    const template = document.createElement("template");
    template.innerHTML = String(html || "");
    function cleanNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return document.createTextNode(node.textContent || "");
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return document.createTextNode("");
      }
      const tag = node.tagName.toLowerCase();
      if (tag === "br") {
        return document.createElement("br");
      }
      let outEl = null;
      if (tag === "span" && node.classList.contains("hl-prefix")) {
        outEl = document.createElement("span");
        outEl.className = "hl-prefix";
      } else if (tag === "b" || tag === "strong" || tag === "i" || tag === "em") {
        outEl = document.createElement(tag);
      }
      const frag = outEl || document.createDocumentFragment();
      Array.from(node.childNodes).forEach((child) => {
        frag.appendChild(cleanNode(child));
      });
      return frag;
    }
    const container = document.createElement("div");
    Array.from(template.content.childNodes).forEach((n) => {
      container.appendChild(cleanNode(n));
    });
    return container.innerHTML.trim();
  }

  function sanitizeImageUrl(url, fallback) {
    const s = String(url || "").trim();
    if (!s) return fallback;
    if (
      s.startsWith("assets/") ||
      s.startsWith("./assets/") ||
      s.startsWith("https://") ||
      s.startsWith("http://") ||
      /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(s)
    ) {
      return s;
    }
    return fallback;
  }

  // --------------------------------------------------------------------------
  // 3. ЛОКАЛЬНАЯ ИДЕНТИФИКАЦИЯ УЧАСТНИКА И СОСТОЯНИЕ СЕССИИ
  // --------------------------------------------------------------------------
  const STORAGE_KEYS = {
    CLIENT_ID: "voc_client_id_v1",
    CALLSIGN: "voc_callsign_v1",
    STATE_CACHE: "voc_state_cache_v1",
    VOTES_CACHE: "voc_votes_cache_v1",
    EDITOR_UNLOCKED: "voc_editor_unlocked_v1",
    GH_TOKEN: "voc_gh_token_v1"
  };

  let clientId = localStorage.getItem(STORAGE_KEYS.CLIENT_ID);
  if (!clientId) {
    clientId = "u_" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(STORAGE_KEYS.CLIENT_ID, clientId);
  }

  let myCallsign =
    localStorage.getItem(STORAGE_KEYS.CALLSIGN) ||
    "Гость-" + clientId.slice(-4).toUpperCase();

  let state = deepClone(INITIAL_STATE);
  try {
    const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.STATE_CACHE) || "null");
    if (cached && cached.updatedAt && cached.articles) {
      state = cached;
    }
  } catch (_) {}

  // Текущая открытая у этого пользователя статья (по умолчанию GЛАВНАЯ)
  let currentArticleId = state.activeArticleId || "gendai-main";
  let currentNavId = "main";

  // Карта голосов посетителей { [clientId]: "left" | "right" }
  let userVotes = {};
  try {
    userVotes = JSON.parse(localStorage.getItem(STORAGE_KEYS.VOTES_CACHE) || "{}") || {};
  } catch (_) {}

  // Онлайн-присутствие { [clientId]: { id, name, isEditor, ts } }
  const presenceMap = new Map();
  presenceMap.set(clientId, {
    id: clientId,
    name: myCallsign,
    isEditor: false,
    ts: Date.now()
  });

  let isEditorUnlocked = sessionStorage.getItem(STORAGE_KEYS.EDITOR_UNLOCKED) === "1";
  let isEditing = false;

  // --------------------------------------------------------------------------
  // 4. ЧАСЫ КОРУСАНТА (LST) В РЕАЛЬНОМ ВРЕМЕНИ
  // --------------------------------------------------------------------------
  const lstClockEl = document.getElementById("lstClock");
  function updateLstClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    lstClockEl.textContent = `${hh}:${mm}:${ss} LST`;
  }
  updateLstClock();
  setInterval(updateLstClock, 1000);

  // --------------------------------------------------------------------------
  // 5. ЕДИНАЯ ССЫЛКА ДЛЯ ВХОДА
  // --------------------------------------------------------------------------
  const PUBLIC_GITHUB_PAGES_URL = "https://nsokolnikova2-cmd.github.io/aura_saiter/";

  function getCanonicalShareUrl() {
    const u = new URL(window.location.href);
    const room = u.searchParams.get("room");
    // Если открыто внутри временного превью песочницы, показываем постоянную публичную ссылку для всех людей
    if (/\.e2b\.app$/i.test(u.hostname)) {
      return room
        ? `${PUBLIC_GITHUB_PAGES_URL}?room=${encodeURIComponent(room)}`
        : PUBLIC_GITHUB_PAGES_URL;
    }
    u.hash = "";
    u.search = room ? `?room=${encodeURIComponent(room)}` : "";
    return u.toString();
  }

  function getChannelNamespace() {
    const params = new URLSearchParams(window.location.search);
    const customRoom = params.get("room");
    if (customRoom) {
      return "voc-holonet-room-" + customRoom.replace(/[^a-zA-Z0-9_-]/g, "");
    }
    // Единый глобальный канал сайта (синхронизирует и GitHub Pages, и превью в реальном времени)
    return "voc_coruscant_nsokolnikova2_aura_saiter_live_v1";
  }

  const CHANNEL_NS = getChannelNamespace();

  // --------------------------------------------------------------------------
  // 6. РЕНДЕРИНГ ИНТЕРФЕЙСА (CARE-SAFE ДЛЯ РЕДАКТИРОВАНИЯ НА ЛЕТУ)
  // --------------------------------------------------------------------------
  function setEditableAttr(el, enabled) {
    if (!el) return;
    if (enabled) {
      el.setAttribute("contenteditable", "true");
      el.setAttribute("spellcheck", "false");
    } else {
      el.removeAttribute("contenteditable");
    }
  }

  function safeUpdateText(el, newText) {
    if (!el) return;
    if (document.activeElement === el) return; // Не сбиваем курсор при вводе
    if (el.textContent !== newText) {
      el.textContent = newText;
    }
  }

  function renderAll(skipFocused) {
    if (!state.articles[currentArticleId]) {
      currentArticleId = state.activeArticleId || Object.keys(state.articles)[0] || "gendai-main";
    }
    const article = state.articles[currentArticleId] || INITIAL_STATE.articles["gendai-main"];

    document.body.classList.toggle("is-editing", isEditing);
    document.getElementById("editorToolbar").hidden = !isEditing;
    document.getElementById("bannerQuickEditBtn").hidden = !isEditing;
    document.getElementById("addOtherHeadlineBtn").hidden = !isEditing;
    document.getElementById("addAlsoNewsBtn").hidden = !isEditing;
    document.getElementById("editPollVotesBtn").hidden = !isEditing;
    document.getElementById("addSidebarItemBtn").hidden = !isEditing;
    document.getElementById("tickerQuickEditBtn").hidden = !isEditing;

    // 1. Шапка
    const siteTitleEl = document.getElementById("siteTitle");
    const siteSubtitleEl = document.getElementById("siteSubtitle");
    safeUpdateText(siteTitleEl, state.siteTitle);
    safeUpdateText(siteSubtitleEl, state.siteSubtitle);
    setEditableAttr(siteTitleEl, isEditing);
    setEditableAttr(siteSubtitleEl, isEditing);

    // 2. Левое меню навигации
    renderLeftNav();

    // 3. Баннер и заголовки статьи
    const heroBg = document.getElementById("heroBg");
    const safeBanner = sanitizeImageUrl(article.bannerImage, "assets/banner-coruscant.jpg");
    heroBg.style.backgroundImage = `url("${safeBanner.replace(/"/g, '\\"')}")`;

    const badgeEl = document.getElementById("articleBadge");
    const catEl = document.getElementById("articleCategory");
    const titleEl = document.getElementById("articleTitle");
    const leadEl = document.getElementById("articleLead");

    safeUpdateText(badgeEl, article.badge);
    safeUpdateText(catEl, article.categoryLine);
    safeUpdateText(titleEl, article.title);
    safeUpdateText(leadEl, article.lead);

    [badgeEl, catEl, titleEl, leadEl].forEach((el) => setEditableAttr(el, isEditing));

    // 4. Абзацы статьи
    renderArticleParagraphs(article, skipFocused);

    // 5. Правая колонка: Главные заголовки
    const sbTitleEl = document.getElementById("sidebarTitle");
    safeUpdateText(sbTitleEl, state.sidebarTitle);
    setEditableAttr(sbTitleEl, isEditing);
    renderSidebarItems();

    // 6. Нижние карточки: Другие заголовки + Также в новостях + Опрос
    const ohTitleEl = document.getElementById("otherHeadlinesTitle");
    const anTitleEl = document.getElementById("alsoInNewsTitle");
    safeUpdateText(ohTitleEl, state.otherHeadlinesTitle);
    safeUpdateText(anTitleEl, state.alsoInNewsTitle);
    setEditableAttr(ohTitleEl, isEditing);
    setEditableAttr(anTitleEl, isEditing);

    renderBulletList("otherHeadlinesList", state.otherHeadlines, "otherHeadlines");
    renderBulletList("alsoInNewsList", state.alsoInNews, "alsoInNews");
    renderPoll();

    // 7. Нижняя бегущая строка
    const tickerLabelEl = document.getElementById("tickerLabel");
    safeUpdateText(tickerLabelEl, state.tickerLabel || "ЭКСТРЕННЫЕ НОВОСТИ");
    setEditableAttr(tickerLabelEl, isEditing);
    renderTicker();
  }

  function renderLeftNav() {
    const navContainer = document.getElementById("leftNav");
    // Если редактируется активный пункт меню, не пересоздаём DOM, чтобы сохранить курсор
    if (skipRebuildIfFocused(navContainer)) return;

    navContainer.innerHTML = "";
    (state.navItems || []).forEach((item, idx) => {
      const btn = document.createElement("div");
      btn.className = "voc-nav-item" + (item.id === currentNavId ? " active" : "");
      btn.setAttribute("role", "button");
      btn.tabIndex = 0;

      const labelSpan = document.createElement("span");
      labelSpan.className = "voc-nav-label";
      labelSpan.textContent = item.label;
      setEditableAttr(labelSpan, isEditing);

      if (isEditing) {
        labelSpan.addEventListener("input", () => {
          state.navItems[idx].label = labelSpan.textContent.trim() || "РАЗДЕЛ";
          scheduleLiveSync();
        });
        labelSpan.addEventListener("keydown", preventNewlineOnEnter);
      }

      btn.addEventListener("click", (e) => {
        if (isEditing && e.target === labelSpan) return;
        currentNavId = item.id;
        if (item.articleId && state.articles[item.articleId]) {
          currentArticleId = item.articleId;
        }
        renderAll(false);
      });

      if (isEditing) {
        const openBtn = document.createElement("span");
        openBtn.textContent = "↗";
        openBtn.title = "Перейти к статье раздела";
        openBtn.style.cssText = "font-size:10px;color:#6ba3ff;padding-left:6px;cursor:pointer;";
        openBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          currentNavId = item.id;
          if (item.articleId && state.articles[item.articleId]) {
            currentArticleId = item.articleId;
          }
          renderAll(false);
        });
        btn.appendChild(labelSpan);
        btn.appendChild(openBtn);
      } else {
        btn.appendChild(labelSpan);
      }

      navContainer.appendChild(btn);
    });
  }

  function renderArticleParagraphs(article, skipFocused) {
    const bodyEl = document.getElementById("articleBody");
    if (skipFocused && skipRebuildIfFocused(bodyEl)) return;

    bodyEl.innerHTML = "";
    (article.paragraphs || []).forEach((paraHtml, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "voc-paragraph-wrap";

      const p = document.createElement("p");
      p.className = "voc-paragraph";
      p.innerHTML = sanitizeRichHtml(paraHtml);
      setEditableAttr(p, isEditing);

      if (isEditing) {
        p.addEventListener("input", () => {
          article.paragraphs[idx] = sanitizeRichHtml(p.innerHTML);
          scheduleLiveSync();
        });

        if (article.paragraphs.length > 1) {
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "para-delete-btn";
          delBtn.title = "Удалить абзац";
          delBtn.textContent = "×";
          delBtn.addEventListener("click", () => {
            article.paragraphs.splice(idx, 1);
            renderAll(false);
            commitStateNow();
          });
          wrap.appendChild(delBtn);
        }
      }

      wrap.appendChild(p);
      bodyEl.appendChild(wrap);
    });
  }

  function renderSidebarItems() {
    const listEl = document.getElementById("sidebarList");
    if (skipRebuildIfFocused(listEl)) return;

    listEl.innerHTML = "";
    (state.sidebarItems || []).forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "voc-sidebar-item";

      const thumbWrap = document.createElement("div");
      thumbWrap.className = "voc-sidebar-thumb-wrap";

      const img = document.createElement("img");
      img.className = "voc-sidebar-thumb";
      img.src = sanitizeImageUrl(item.image, "assets/thumb-gendai.jpg");
      img.alt = item.title;
      thumbWrap.appendChild(img);

      if (isEditing) {
        const badge = document.createElement("div");
        badge.className = "thumb-edit-badge";
        badge.textContent = "🖼 Фото";
        thumbWrap.appendChild(badge);
        thumbWrap.addEventListener("click", (e) => {
          e.stopPropagation();
          openImagePickerModal("Миниатюра в боковой колонке", item.image, (newUrl) => {
            state.sidebarItems[idx].image = newUrl;
            renderAll(false);
            commitStateNow();
          });
        });
      }

      const textCol = document.createElement("div");
      const titleDiv = document.createElement("div");
      titleDiv.className = "voc-sidebar-item-title";
      titleDiv.textContent = item.title;
      setEditableAttr(titleDiv, isEditing);

      const excerptDiv = document.createElement("div");
      excerptDiv.className = "voc-sidebar-item-excerpt";
      excerptDiv.textContent = item.excerpt;
      setEditableAttr(excerptDiv, isEditing);

      if (isEditing) {
        titleDiv.addEventListener("input", () => {
          state.sidebarItems[idx].title = titleDiv.textContent.trim();
          scheduleLiveSync();
        });
        titleDiv.addEventListener("keydown", preventNewlineOnEnter);

        excerptDiv.addEventListener("input", () => {
          state.sidebarItems[idx].excerpt = excerptDiv.textContent.trim();
          scheduleLiveSync();
        });
        excerptDiv.addEventListener("keydown", preventNewlineOnEnter);

        if (state.sidebarItems.length > 1) {
          const del = document.createElement("button");
          del.type = "button";
          del.className = "sidebar-del-btn";
          del.title = "Удалить блок";
          del.textContent = "×";
          del.addEventListener("click", (e) => {
            e.stopPropagation();
            state.sidebarItems.splice(idx, 1);
            renderAll(false);
            commitStateNow();
          });
          row.appendChild(del);
        }
      } else {
        row.addEventListener("click", () => {
          if (item.articleId && state.articles[item.articleId]) {
            currentArticleId = item.articleId;
            currentNavId = "";
            renderAll(false);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
        });
      }

      textCol.appendChild(titleDiv);
      textCol.appendChild(excerptDiv);
      row.appendChild(thumbWrap);
      row.appendChild(textCol);
      listEl.appendChild(row);
    });
  }

  function renderBulletList(containerId, items, stateKey) {
    const ul = document.getElementById(containerId);
    if (skipRebuildIfFocused(ul)) return;

    ul.innerHTML = "";
    (items || []).forEach((entry, idx) => {
      const li = document.createElement("li");
      li.className = "voc-bullet-item";

      const span = document.createElement("span");
      span.style.flex = "1";
      span.textContent = entry.text;
      setEditableAttr(span, isEditing);

      if (isEditing) {
        span.addEventListener("input", () => {
          state[stateKey][idx].text = span.textContent.trim();
          scheduleLiveSync();
        });
        span.addEventListener("keydown", preventNewlineOnEnter);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "bullet-del-btn";
        delBtn.textContent = "×";
        delBtn.title = "Удалить строку";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          state[stateKey].splice(idx, 1);
          renderAll(false);
          commitStateNow();
        });
        li.appendChild(span);
        li.appendChild(delBtn);
      } else {
        li.appendChild(span);
        li.addEventListener("click", () => {
          if (entry.articleId && state.articles[entry.articleId]) {
            currentArticleId = entry.articleId;
            currentNavId = "";
            renderAll(false);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
        });
      }

      ul.appendChild(li);
    });
  }

  function renderPoll() {
    const poll = state.poll || INITIAL_STATE.poll;
    const pollTitleEl = document.getElementById("pollTitle");
    const pollQEl = document.getElementById("pollQuestion");
    const leftLabelEl = document.getElementById("pollLeftLabel");
    const rightLabelEl = document.getElementById("pollRightLabel");

    safeUpdateText(pollTitleEl, poll.title);
    safeUpdateText(pollQEl, poll.question);
    safeUpdateText(leftLabelEl, poll.leftLabel);
    safeUpdateText(rightLabelEl, poll.rightLabel);

    [pollTitleEl, pollQEl, leftLabelEl, rightLabelEl].forEach((el) =>
      setEditableAttr(el, isEditing)
    );

    let extraLeft = 0;
    let extraRight = 0;
    Object.values(userVotes).forEach((choice) => {
      if (choice === "left") extraLeft++;
      else if (choice === "right") extraRight++;
    });

    const totalLeft = Math.max(0, Number(poll.baseLeft || 0) + extraLeft);
    const totalRight = Math.max(0, Number(poll.baseRight || 0) + extraRight);
    const sum = totalLeft + totalRight;
    const leftPct = sum > 0 ? Math.round((totalLeft / sum) * 100) : 50;
    const rightPct = 100 - leftPct;

    document.getElementById("pollLeftPct").textContent = `(${leftPct}%)`;
    document.getElementById("pollRightPct").textContent = `(${rightPct}%)`;
    document.getElementById("pollBarFill").style.width = `${leftPct}%`;

    const myVote = userVotes[clientId];
    const pollCard = document.querySelector(".voc-poll-card");
    pollCard.classList.toggle("has-voted", Boolean(myVote));
    document.getElementById("pollBtnLeft").classList.toggle("voted", myVote === "left");
    document.getElementById("pollBtnRight").classList.toggle("voted", myVote === "right");
  }

  let lastTickerSignature = "";
  function renderTicker() {
    const items =
      state.tickerItems && state.tickerItems.length
        ? state.tickerItems
        : INITIAL_STATE.tickerItems;
    const sig = JSON.stringify(items);
    if (sig === lastTickerSignature) return;
    lastTickerSignature = sig;

    const track = document.getElementById("tickerTrack");
    track.innerHTML = "";

    // Дублируем ленту дважды для идеально бесшовной прокрутки (-50%)
    for (let pass = 0; pass < 2; pass++) {
      const group = document.createElement("div");
      group.className = "voc-ticker-segment";
      items.forEach((text) => {
        const span = document.createElement("span");
        span.textContent = text;
        const sep = document.createElement("span");
        sep.className = "voc-ticker-sep";
        sep.textContent = "///";
        group.appendChild(span);
        group.appendChild(sep);
      });
      track.appendChild(group);
    }
  }

  function skipRebuildIfFocused(container) {
    const active = document.activeElement;
    return Boolean(active && container && container.contains(active));
  }

  function preventNewlineOnEnter(e) {
    if (e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.blur();
    }
  }

  // Перехват вставки: вставляем чистый текст без внешних стилей
  document.addEventListener("paste", (e) => {
    const target = e.target;
    if (target && target.isContentEditable) {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData("text/plain");
      document.execCommand("insertText", false, text);
    }
  });

  // --------------------------------------------------------------------------
  // 7. ПРИВЯЗКА INLINE-СОБЫТИЙ РЕДАКТИРОВАНИЯ НА ГЛАВНЫХ ЭЛЕМЕНТАХ
  // --------------------------------------------------------------------------
  function bindStaticEditableFields() {
    document.querySelectorAll("[data-edit]").forEach((el) => {
      const key = el.getAttribute("data-edit");
      el.addEventListener("input", () => {
        if (!isEditing) return;
        state[key] = el.textContent.trim();
        if (key === "tickerLabel") lastTickerSignature = "";
        scheduleLiveSync();
      });
      el.addEventListener("keydown", preventNewlineOnEnter);
    });

    document.querySelectorAll("[data-article-edit]").forEach((el) => {
      const field = el.getAttribute("data-article-edit");
      el.addEventListener("input", () => {
        if (!isEditing) return;
        const art = state.articles[currentArticleId];
        if (!art) return;
        art[field] = el.textContent.trim();
        scheduleLiveSync();
      });
      el.addEventListener("keydown", preventNewlineOnEnter);
    });

    document.querySelectorAll("[data-poll-edit]").forEach((el) => {
      const field = el.getAttribute("data-poll-edit");
      el.addEventListener("input", () => {
        if (!isEditing) return;
        state.poll[field] = el.textContent.trim();
        scheduleLiveSync();
      });
      el.addEventListener("keydown", preventNewlineOnEnter);
    });
  }

  // --------------------------------------------------------------------------
  // 8. МНОГОКАНАЛЬНАЯ REAL-TIME СИНХРОНИЗАЦИЯ (WS + WSS MQTT + BroadcastChannel)
  // --------------------------------------------------------------------------
  const seenMsgIds = new Set();
  function makeMsgId() {
    const id = clientId + "_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    seenMsgIds.add(id);
    if (seenMsgIds.size > 400) {
      const first = seenMsgIds.values().next().value;
      seenMsgIds.delete(first);
    }
    return id;
  }

  let wsClient = null;
  let wsConnected = false;
  const mqttClients = [];
  let mqttConnectedCount = 0;

  const bc =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("voc_sync_" + CHANNEL_NS)
      : null;

  if (bc) {
    bc.onmessage = (ev) => {
      if (ev && ev.data) handleIncomingPacket(ev.data);
    };
  }

  function updateConnectionIndicators() {
    const anyOnline = wsConnected || mqttConnectedCount > 0;
    const dot = document.getElementById("syncDot");
    dot.classList.toggle("online", anyOnline);

    // Очищаем устаревшие записи присутствия (>45 сек без пульса)
    const now = Date.now();
    for (const [id, info] of presenceMap.entries()) {
      if (id !== clientId && now - (info.ts || 0) > 45000) {
        presenceMap.delete(id);
      }
    }
    presenceMap.set(clientId, {
      id: clientId,
      name: myCallsign,
      isEditor: isEditing,
      ts: now
    });

    const count = Math.max(1, presenceMap.size);
    document.getElementById("onlineCount").textContent = String(count);
    document.getElementById("modalOnlineCount").textContent = String(count);

    const listEl = document.getElementById("onlineUsersList");
    if (listEl) {
      listEl.innerHTML = "";
      Array.from(presenceMap.values())
        .sort((a, b) => (b.isEditor ? 1 : 0) - (a.isEditor ? 1 : 0))
        .forEach((u) => {
          const li = document.createElement("li");
          li.className = "online-user-chip" + (u.isEditor ? " is-editor" : "");
          const dotSpan = document.createElement("span");
          dotSpan.className = "online-user-dot";
          const nameSpan = document.createElement("span");
          const suffix = u.id === clientId ? " (вы)" : "";
          const role = u.isEditor ? " · Редактор" : "";
          nameSpan.textContent = `${u.name || "Гость"}${suffix}${role}`;
          li.appendChild(dotSpan);
          li.appendChild(nameSpan);
          listEl.appendChild(li);
        });
    }
  }

  let toastTimer = null;
  function showLiveToast(message) {
    if (isEditing) return;
    const toast = document.getElementById("liveBroadcastToast");
    document.getElementById("liveBroadcastText").textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 2600);
  }

  function handleIncomingPacket(pkt) {
    if (!pkt || typeof pkt !== "object") return;
    if (pkt.msgId) {
      if (seenMsgIds.has(pkt.msgId)) return;
      seenMsgIds.add(pkt.msgId);
    }

    if (pkt.type === "state_live" || pkt.type === "state_commit" || pkt.type === "init") {
      if (pkt.state && pkt.state.articles) {
        const incomingTs = Number(pkt.state.updatedAt || 0);
        const currentTs = Number(state.updatedAt || 0);
        if (pkt.force || incomingTs >= currentTs) {
          const prevGuestAllowed = state.allowGuestEdit;
          state = pkt.state;
          localStorage.setItem(STORAGE_KEYS.STATE_CACHE, JSON.stringify(state));

          if (pkt.focusArticleId && state.articles[pkt.focusArticleId] && pkt.senderId !== clientId) {
            currentArticleId = pkt.focusArticleId;
          }

          // Если гостевое редактирование было выключено владельцем, закрываем редактор у гостей
          if (prevGuestAllowed && !state.allowGuestEdit && !isEditorUnlocked && isEditing) {
            isEditing = false;
          }

          renderAll(true);
          if (pkt.senderId && pkt.senderId !== clientId && pkt.type !== "init") {
            showLiveToast(
              pkt.focusArticleId
                ? "Редакция переключила прямой эфир Голонета"
                : "Эфир Голонета обновлён в реальном времени"
            );
          }
        }
      }
      if (pkt.votes && typeof pkt.votes === "object") {
        userVotes = Object.assign({}, userVotes, pkt.votes);
        localStorage.setItem(STORAGE_KEYS.VOTES_CACHE, JSON.stringify(userVotes));
        renderPoll();
      }
      if (Array.isArray(pkt.presence)) {
        presenceMap.clear();
        pkt.presence.forEach((u) => {
          if (u && u.id) presenceMap.set(u.id, Object.assign({}, u, { ts: Date.now() }));
        });
        updateConnectionIndicators();
      }
    } else if (pkt.type === "vote" && pkt.voterId) {
      if (pkt.choice === "left" || pkt.choice === "right") {
        userVotes[pkt.voterId] = pkt.choice;
      } else {
        delete userVotes[pkt.voterId];
      }
      localStorage.setItem(STORAGE_KEYS.VOTES_CACHE, JSON.stringify(userVotes));
      renderPoll();
    } else if (pkt.type === "votes_reset") {
      userVotes = {};
      localStorage.setItem(STORAGE_KEYS.VOTES_CACHE, "{}");
      renderPoll();
    } else if (pkt.type === "presence" && pkt.user && pkt.user.id) {
      if (pkt.offline) {
        if (pkt.user.id !== clientId) presenceMap.delete(pkt.user.id);
      } else {
        presenceMap.set(pkt.user.id, Object.assign({}, pkt.user, { ts: Date.now() }));
      }
      updateConnectionIndicators();
    }
  }

  function broadcastPacket(pkt, options) {
    const opts = options || {};
    pkt.msgId = pkt.msgId || makeMsgId();
    pkt.senderId = clientId;

    if (bc) {
      try {
        bc.postMessage(pkt);
      } catch (_) {}
    }

    if (wsClient && wsConnected && wsClient.readyState === WebSocket.OPEN) {
      try {
        wsClient.send(JSON.stringify(pkt));
      } catch (_) {}
    }

    // Публикация в публичные WSS-ретрансляторы (для GitHub Pages и внешних клиентов)
    if (mqttClients.length > 0) {
      const subTopic = opts.topic || "live";
      const fullTopic = `${CHANNEL_NS}/${subTopic}`;
      const payload = JSON.stringify(pkt);
      mqttClients.forEach((mc) => {
        if (mc && mc.connected) {
          try {
            mc.publish(fullTopic, payload, {
              qos: opts.retain ? 1 : 0,
              retain: Boolean(opts.retain)
            });
          } catch (_) {}
        }
      });
    }
  }

  // Плавная отправка во время набора текста (~120мс) + фиксация снимка (~650мс)
  let liveSyncTimer = null;
  let commitSyncTimer = null;

  function scheduleLiveSync() {
    state.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEYS.STATE_CACHE, JSON.stringify(state));

    const statusEl = document.getElementById("editorSyncStatus");
    if (statusEl) statusEl.textContent = "Передача в эфир...";

    if (!liveSyncTimer) {
      liveSyncTimer = setTimeout(() => {
        liveSyncTimer = null;
        broadcastPacket({ type: "state_live", state }, { topic: "live", retain: false });
      }, 120);
    }

    clearTimeout(commitSyncTimer);
    commitSyncTimer = setTimeout(() => {
      commitStateNow();
    }, 650);
  }

  function commitStateNow(extra) {
    clearTimeout(commitSyncTimer);
    state.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEYS.STATE_CACHE, JSON.stringify(state));

    const pkt = Object.assign({ type: "state_commit", state }, extra || {});
    broadcastPacket(pkt, { topic: "state", retain: true });

    const statusEl = document.getElementById("editorSyncStatus");
    if (statusEl) {
      const t = new Date().toLocaleTimeString("ru-RU");
      statusEl.textContent = `В эфире · синхронизировано (${t})`;
    }
  }

  function publishPresence(offline) {
    const userObj = {
      id: clientId,
      name: myCallsign,
      isEditor: isEditing,
      ts: Date.now()
    };
    presenceMap.set(clientId, userObj);
    updateConnectionIndicators();

    broadcastPacket(
      { type: "presence", user: userObj, offline: Boolean(offline) },
      { topic: `presence/${clientId}`, retain: true }
    );
  }

  // Подключение к родному Node.js WebSocket серверу (если сайт запущен на сервере)
  function connectNativeBackend() {
    if (window.location.protocol === "file:") return;
    // На github.io нет серверного WebSocket — сразу пропускаем лишние попытки
    if (/\.github\.io$/i.test(window.location.hostname)) return;

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/ws?channel=${encodeURIComponent(CHANNEL_NS)}`;

    try {
      const socket = new WebSocket(wsUrl);
      wsClient = socket;

      socket.addEventListener("open", () => {
        wsConnected = true;
        updateConnectionIndicators();
        publishPresence(false);
      });

      socket.addEventListener("message", (ev) => {
        try {
          const data = JSON.parse(ev.data);
          handleIncomingPacket(data);
        } catch (_) {}
      });

      socket.addEventListener("close", () => {
        wsConnected = false;
        updateConnectionIndicators();
        setTimeout(connectNativeBackend, 3500);
      });

      socket.addEventListener("error", () => {
        wsConnected = false;
      });
    } catch (_) {}
  }

  // Подключение к облачному WSS-ретранслятору (обеспечивает real-time на GitHub Pages по одной ссылке!)
  function connectHoloNetRelays() {
    if (typeof window.mqtt === "undefined") return;

    const brokers = [
      "wss://broker.emqx.io:8084/mqtt",
      "wss://broker.hivemq.com:8884/mqtt",
      "wss://test.mosquitto.org:8081"
    ];

    brokers.forEach((brokerUrl, idx) => {
      try {
        const willPayload = JSON.stringify({
          msgId: makeMsgId(),
          type: "presence",
          user: { id: clientId, name: myCallsign, isEditor: false },
          offline: true
        });

        const client = window.mqtt.connect(brokerUrl, {
          clientId: `voc_${clientId}_${idx}_${Math.random().toString(16).slice(2, 6)}`,
          clean: true,
          connectTimeout: 8000,
          reconnectPeriod: 5000,
          will: {
            topic: `${CHANNEL_NS}/presence/${clientId}`,
            payload: willPayload,
            qos: 1,
            retain: true
          }
        });

        client.on("connect", () => {
          mqttConnectedCount++;
          updateConnectionIndicators();
          client.subscribe(
            [
              `${CHANNEL_NS}/state`,
              `${CHANNEL_NS}/live`,
              `${CHANNEL_NS}/votes`,
              `${CHANNEL_NS}/presence/+`
            ],
            { qos: 1 }
          );
          publishPresence(false);
        });

        client.on("message", (_topic, payloadBuf) => {
          try {
            const str = payloadBuf.toString();
            if (!str) return;
            const pkt = JSON.parse(str);
            handleIncomingPacket(pkt);
          } catch (_) {}
        });

        client.on("close", () => {
          mqttConnectedCount = Math.max(0, mqttConnectedCount - 1);
          updateConnectionIndicators();
        });

        mqttClients.push(client);
      } catch (_) {}
    });
  }

  // Загрузка базового state.json из репозитория/сервера при старте
  async function loadInitialRemoteState() {
    try {
      const res = await fetch(`./state.json?t=${Date.now()}`, { cache: "no-store" });
      if (res.ok) {
        const fileState = await res.json();
        if (fileState && fileState.articles && Number(fileState.updatedAt || 0) > Number(state.updatedAt || 0)) {
          state = fileState;
          localStorage.setItem(STORAGE_KEYS.STATE_CACHE, JSON.stringify(state));
          renderAll(false);
        }
      }
    } catch (_) {}
  }

  // --------------------------------------------------------------------------
  // 9. ГОЛОСОВАНИЕ В ОПРОСЕ В РЕАЛЬНОМ ВРЕМЕНИ
  // --------------------------------------------------------------------------
  function castVote(side) {
    if (isEditing) return; // В режиме редактора клик редактирует подпись кнопки
    if (userVotes[clientId] === side) {
      delete userVotes[clientId];
    } else {
      userVotes[clientId] = side;
    }
    localStorage.setItem(STORAGE_KEYS.VOTES_CACHE, JSON.stringify(userVotes));
    renderPoll();

    broadcastPacket(
      {
        type: "vote",
        voterId: clientId,
        choice: userVotes[clientId] || null,
        votes: userVotes
      },
      { topic: "votes", retain: true }
    );
  }

  document.getElementById("pollBtnLeft").addEventListener("click", () => castVote("left"));
  document.getElementById("pollBtnRight").addEventListener("click", () => castVote("right"));

  // --------------------------------------------------------------------------
  // 10. УПРАВЛЕНИЕ РЕЖИМОМ РЕДАКТОРА, МОДАЛКАМИ И КАРТИНКАМИ
  // --------------------------------------------------------------------------
  function openHolonetModal() {
    const modal = document.getElementById("holonetModal");
    document.getElementById("shareUrlInput").value = getCanonicalShareUrl();
    document.getElementById("callsignInput").value = myCallsign;
    document.getElementById("allowGuestEditCheckbox").checked = Boolean(state.allowGuestEdit);
    document.getElementById("ghTokenInput").value = localStorage.getItem(STORAGE_KEYS.GH_TOKEN) || "";

    const canEnterWithoutPin = isEditorUnlocked || Boolean(state.allowGuestEdit);
    document.getElementById("pinPromptRow").style.display = canEnterWithoutPin ? "none" : "flex";
    document.getElementById("ownerSettingsBlock").hidden = !isEditorUnlocked;

    const hintEl = document.getElementById("editorAuthHint");
    if (isEditing) {
      hintEl.innerHTML = "Вы уже находитесь в <b>режиме Live-редактора</b>. Кликните на любой текст на странице, чтобы изменить его.";
    } else if (canEnterWithoutPin) {
      hintEl.innerHTML = '<button type="button" id="quickEnterEditorInsideModal" class="ed-btn ed-btn-primary">Включить режим Live-редактора</button>';
      const qBtn = document.getElementById("quickEnterEditorInsideModal");
      if (qBtn) {
        qBtn.addEventListener("click", () => {
          enableEditorMode();
          modal.hidden = true;
        });
      }
    } else {
      hintEl.innerHTML = "Код редакции по умолчанию: <b>501</b>. Быстрый вызов окна: <b>Alt + E</b>.";
    }

    updateConnectionIndicators();
    modal.hidden = false;
  }

  function enableEditorMode() {
    isEditing = true;
    renderAll(false);
    publishPresence(false);
  }

  function disableEditorMode() {
    isEditing = false;
    renderAll(false);
    commitStateNow();
    publishPresence(false);
  }

  document.getElementById("presenceBtn").addEventListener("click", openHolonetModal);

  document.getElementById("editorToggleBtn").addEventListener("click", () => {
    if (isEditing) {
      disableEditorMode();
    } else if (isEditorUnlocked || state.allowGuestEdit) {
      enableEditorMode();
    } else {
      openHolonetModal();
      setTimeout(() => document.getElementById("editorPinInput").focus(), 60);
    }
  });

  // Горячая клавиша Alt+E / Ctrl+Shift+E
  document.addEventListener("keydown", (e) => {
    if ((e.altKey && e.code === "KeyE") || (e.ctrlKey && e.shiftKey && e.code === "KeyE")) {
      e.preventDefault();
      document.getElementById("editorToggleBtn").click();
    }
  });

  // Закрытие модальных окон
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-close-modal");
      document.getElementById(id).hidden = true;
    });
  });

  document.querySelectorAll(".voc-modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });

  // Копирование единой ссылки
  document.getElementById("copyShareUrlBtn").addEventListener("click", async () => {
    const url = getCanonicalShareUrl();
    const btn = document.getElementById("copyShareUrlBtn");
    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = "Скопировано!";
    } catch (_) {
      document.getElementById("shareUrlInput").select();
      document.execCommand("copy");
      btn.textContent = "Скопировано!";
    }
    setTimeout(() => {
      btn.textContent = "Скопировать";
    }, 1800);
  });

  // Сохранение позывного участника
  document.getElementById("saveCallsignBtn").addEventListener("click", () => {
    const val = document.getElementById("callsignInput").value.trim();
    if (val) {
      myCallsign = val.slice(0, 32);
      localStorage.setItem(STORAGE_KEYS.CALLSIGN, myCallsign);
      publishPresence(false);
    }
  });

  // Проверка кода редактора
  function tryUnlockEditor() {
    const pinInput = document.getElementById("editorPinInput");
    const entered = pinInput.value.trim();
    const expected = state.pinHash || "501";
    if (entered === expected || simpleHash(entered) === expected) {
      isEditorUnlocked = true;
      sessionStorage.setItem(STORAGE_KEYS.EDITOR_UNLOCKED, "1");
      pinInput.value = "";
      document.getElementById("holonetModal").hidden = true;
      enableEditorMode();
    } else {
      pinInput.style.borderColor = "#e04848";
      setTimeout(() => {
        pinInput.style.borderColor = "";
      }, 1200);
    }
  }

  document.getElementById("unlockEditorBtn").addEventListener("click", tryUnlockEditor);
  document.getElementById("editorPinInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") tryUnlockEditor();
  });

  // Настройки совместного доступа и смены ПИН-кода
  document.getElementById("allowGuestEditCheckbox").addEventListener("change", (e) => {
    state.allowGuestEdit = Boolean(e.target.checked);
    commitStateNow();
  });

  document.getElementById("saveNewPinBtn").addEventListener("click", () => {
    const raw = document.getElementById("newPinInput").value.trim();
    if (!raw) return;
    state.pinHash = simpleHash(raw);
    document.getElementById("newPinInput").value = "";
    commitStateNow();
    alert("Код редакции обновлён и синхронизирован.");
  });

  // Опциональное сохранение напрямую в GitHub API (state.json)
  document.getElementById("saveToGithubBtn").addEventListener("click", async () => {
    const statusEl = document.getElementById("ghSaveStatus");
    const token = document.getElementById("ghTokenInput").value.trim();
    if (!token) {
      statusEl.textContent = "Введите GitHub Personal Access Token с правом Contents: Read & Write.";
      return;
    }
    localStorage.setItem(STORAGE_KEYS.GH_TOKEN, token);
    statusEl.textContent = "Сохранение state.json в репозиторий GitHub...";

    // Определяем owner/repo из URL github.io или используем nsokolnikova2-cmd/aura_saiter
    let owner = "nsokolnikova2-cmd";
    let repo = "aura_saiter";
    if (/\.github\.io$/i.test(window.location.hostname)) {
      owner = window.location.hostname.split(".")[0];
      const seg = window.location.pathname.split("/").filter(Boolean)[0];
      if (seg) repo = seg;
    }

    try {
      const apiBase = `https://api.github.com/repos/${owner}/${repo}/contents/state.json`;
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json"
      };
      let sha = undefined;
      const getRes = await fetch(apiBase, { headers });
      if (getRes.ok) {
        const meta = await getRes.json();
        sha = meta.sha;
      }
      const jsonText = JSON.stringify(state, null, 2);
      const b64 = btoa(unescape(encodeURIComponent(jsonText)));
      const putRes = await fetch(apiBase, {
        method: "PUT",
        headers: Object.assign({ "Content-Type": "application/json" }, headers),
        body: JSON.stringify({
          message: "Update Voice of Coruscant live state",
          content: b64,
          sha
        })
      });
      if (putRes.ok) {
        statusEl.textContent = "Успешно сохранено в GitHub репозиторий (state.json)!";
      } else {
        const err = await putRes.json().catch(() => ({}));
        statusEl.textContent = `Ошибка GitHub API: ${err.message || putRes.status}`;
      }
    } catch (e) {
      statusEl.textContent = `Ошибка соединения: ${e.message}`;
    }
  });

  // --------------------------------------------------------------------------
  // 11. ИНСТРУМЕНТЫ ПАНЕЛИ LIVE-РЕДАКТОРА
  // --------------------------------------------------------------------------
  document.getElementById("btnExitEditor").addEventListener("click", disableEditorMode);
  document.getElementById("btnAccessSettings").addEventListener("click", openHolonetModal);

  // Синий акцент (КОРУСАНТ / СМЕНА КУРСА:)
  document.getElementById("btnBluePrefix").addEventListener("click", () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      alert("Выделите мышью слово в начале абзаца (например, СВОДКА:), чтобы окрасить его фирменным синим цветом Голонета.");
      return;
    }
    const range = sel.getRangeAt(0);
    const parentEl =
      range.commonAncestorContainer.nodeType === 1
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    if (!parentEl || !parentEl.closest(".voc-paragraph")) return;

    const existingPrefix = parentEl.closest(".hl-prefix");
    if (existingPrefix) {
      const txt = document.createTextNode(existingPrefix.textContent);
      existingPrefix.replaceWith(txt);
    } else {
      const span = document.createElement("span");
      span.className = "hl-prefix";
      span.textContent = sel.toString();
      range.deleteContents();
      range.insertNode(span);
    }

    // Синхронизируем абзацы текущей статьи
    const art = state.articles[currentArticleId];
    if (art) {
      art.paragraphs = Array.from(document.querySelectorAll("#articleBody .voc-paragraph")).map(
        (p) => sanitizeRichHtml(p.innerHTML)
      );
      commitStateNow();
    }
  });

  // Добавление абзаца
  document.getElementById("btnAddParagraph").addEventListener("click", () => {
    const art = state.articles[currentArticleId];
    if (!art) return;
    art.paragraphs.push(
      "<span class=\"hl-prefix\">ОБНОВЛЕНО:</span> Введите новый текст экстренного сообщения Голонета..."
    );
    renderAll(false);
    commitStateNow();
  });

  // Добавление пунктов в нижние карточки и боковую панель
  document.getElementById("addOtherHeadlineBtn").addEventListener("click", () => {
    state.otherHeadlines.push({
      id: "oh_" + Date.now(),
      text: "Новый заголовок сводки Корусанта",
      articleId: currentArticleId
    });
    renderAll(false);
    commitStateNow();
  });

  document.getElementById("addAlsoNewsBtn").addEventListener("click", () => {
    state.alsoInNews.push({
      id: "an_" + Date.now(),
      text: "Новое сообщение пресс-службы ВАР",
      articleId: currentArticleId
    });
    renderAll(false);
    commitStateNow();
  });

  document.getElementById("addSidebarItemBtn").addEventListener("click", () => {
    state.sidebarItems.push({
      id: "sb_" + Date.now(),
      articleId: currentArticleId,
      image: "assets/thumb-gendai.jpg",
      title: "Новый экстренный материал",
      excerpt: "Краткое описание материала..."
    });
    renderAll(false);
    commitStateNow();
  });

  // Смена изображения (сжатие через Canvas для мгновенной передачи всем участникам)
  function compressImageFile(file, maxWidth, maxHeight, quality) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          const ratio = Math.min(maxWidth / w, maxHeight / h, 1);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function openImagePickerModal(title, currentUrl, onApply, isBanner) {
    const modal = document.getElementById("utilityModal");
    document.getElementById("utilityModalTitle").textContent = title;
    const body = document.getElementById("utilityModalBody");
    body.innerHTML = `
      <div class="modal-block">
        <div class="modal-label">ЗАГРУЗИТЬ ФАЙЛ С УСТРОЙСТВА (СИНХРОНИЗИРУЕТСЯ У ВСЕХ)</div>
        <button type="button" id="pickLocalImgBtn" class="ed-btn ed-btn-primary">Выбрать изображение с компьютера / телефона</button>
      </div>
      <div class="modal-block">
        <div class="modal-label">ИЛИ УКАЗАТЬ ССЫЛКУ НА ИЗОБРАЖЕНИЕ (URL)</div>
        <div class="share-row">
          <input type="text" id="imgUrlModalInput" class="voc-input" placeholder="https://... или assets/..." />
          <button type="button" id="applyImgUrlBtn" class="ed-btn ed-btn-primary">Применить</button>
        </div>
      </div>
    `;
    const urlInput = document.getElementById("imgUrlModalInput");
    urlInput.value = currentUrl && !currentUrl.startsWith("data:") ? currentUrl : "";

    document.getElementById("applyImgUrlBtn").addEventListener("click", () => {
      const val = urlInput.value.trim();
      if (val) {
        onApply(val);
        modal.hidden = true;
      }
    });

    document.getElementById("pickLocalImgBtn").addEventListener("click", () => {
      const fileInput = document.getElementById("imageFileInput");
      fileInput.value = "";
      fileInput.onchange = async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        try {
          const dataUrl = isBanner
            ? await compressImageFile(file, 1080, 520, 0.76)
            : await compressImageFile(file, 180, 180, 0.82);
          onApply(dataUrl);
          modal.hidden = true;
        } catch (_) {
          alert("Не удалось обработать изображение.");
        }
      };
      fileInput.click();
    });

    modal.hidden = false;
  }

  function triggerBannerChange() {
    const art = state.articles[currentArticleId];
    if (!art) return;
    openImagePickerModal(
      "Смена фонового баннера статьи",
      art.bannerImage,
      (newUrl) => {
        art.bannerImage = newUrl;
        renderAll(false);
        commitStateNow();
      },
      true
    );
  }

  document.getElementById("btnChangeBanner").addEventListener("click", triggerBannerChange);
  document.getElementById("bannerQuickEditBtn").addEventListener("click", triggerBannerChange);

  // Редактор бегущей строки ЭКСТРЕННЫЕ НОВОСТИ
  function openTickerModal() {
    const modal = document.getElementById("utilityModal");
    document.getElementById("utilityModalTitle").textContent = "ЭКСТРЕННЫЕ НОВОСТИ — БЕГУЩАЯ СТРОКА";
    const body = document.getElementById("utilityModalBody");

    function renderRows() {
      body.innerHTML = `<div class="util-list" id="tickerModalRows"></div>
        <div style="display:flex;gap:8px;justify-content:space-between;">
          <button type="button" id="addTickerLineBtn" class="ed-btn">+ Добавить новость в строку</button>
          <button type="button" id="saveTickerLinesBtn" class="ed-btn ed-btn-primary">Сохранить и передать в эфир</button>
        </div>`;

      const list = document.getElementById("tickerModalRows");
      state.tickerItems.forEach((line, i) => {
        const row = document.createElement("div");
        row.className = "util-row";
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "voc-input ticker-line-inp";
        inp.value = line;
        const del = document.createElement("button");
        del.type = "button";
        del.className = "ed-btn ed-btn-danger";
        del.textContent = "✕";
        del.addEventListener("click", () => {
          state.tickerItems.splice(i, 1);
          renderRows();
        });
        row.appendChild(inp);
        row.appendChild(del);
        list.appendChild(row);
      });

      document.getElementById("addTickerLineBtn").addEventListener("click", () => {
        state.tickerItems.push("Новое экстренное сообщение Голонета");
        renderRows();
      });

      document.getElementById("saveTickerLinesBtn").addEventListener("click", () => {
        const inputs = Array.from(body.querySelectorAll(".ticker-line-inp"));
        state.tickerItems = inputs.map((el) => el.value.trim()).filter(Boolean);
        if (state.tickerItems.length === 0) {
          state.tickerItems = ["Прямой эфир канала «Голос Корусанта»"];
        }
        lastTickerSignature = "";
        renderTicker();
        commitStateNow();
        modal.hidden = true;
      });
    }

    renderRows();
    modal.hidden = false;
  }

  document.getElementById("btnManageTicker").addEventListener("click", openTickerModal);
  document.getElementById("tickerQuickEditBtn").addEventListener("click", openTickerModal);

  // Настройка базовых голосов опроса
  document.getElementById("editPollVotesBtn").addEventListener("click", () => {
    const modal = document.getElementById("utilityModal");
    document.getElementById("utilityModalTitle").textContent = "НАСТРОЙКА ГОЛОСОВ ОПРОСА";
    const body = document.getElementById("utilityModalBody");
    body.innerHTML = `
      <div class="modal-block">
        <div class="modal-label">БАЗОВОЕ СООТНОШЕНИЕ ГОЛОСОВ</div>
        <div class="util-list">
          <div class="util-row">
            <span style="min-width:110px;font-size:12px;">Голосов «${state.poll.leftLabel}»:</span>
            <input type="number" min="0" id="baseLeftInput" class="voc-input" value="${Number(state.poll.baseLeft || 0)}" />
          </div>
          <div class="util-row">
            <span style="min-width:110px;font-size:12px;">Голосов «${state.poll.rightLabel}»:</span>
            <input type="number" min="0" id="baseRightInput" class="voc-input" value="${Number(state.poll.baseRight || 0)}" />
          </div>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;justify-content:space-between;">
          <button type="button" id="clearVisitorVotesBtn" class="ed-btn ed-btn-danger">Сбросить голоса гостей</button>
          <button type="button" id="applyPollBaseBtn" class="ed-btn ed-btn-primary">Сохранить</button>
        </div>
      </div>
    `;

    document.getElementById("clearVisitorVotesBtn").addEventListener("click", () => {
      userVotes = {};
      localStorage.setItem(STORAGE_KEYS.VOTES_CACHE, "{}");
      broadcastPacket({ type: "votes_reset" }, { topic: "votes", retain: true });
      renderPoll();
    });

    document.getElementById("applyPollBaseBtn").addEventListener("click", () => {
      state.poll.baseLeft = Math.max(0, parseInt(document.getElementById("baseLeftInput").value, 10) || 0);
      state.poll.baseRight = Math.max(0, parseInt(document.getElementById("baseRightInput").value, 10) || 0);
      renderPoll();
      commitStateNow();
      modal.hidden = true;
    });

    modal.hidden = false;
  });

  // Управление статьями и переключение главного эфира у всех зрителей
  document.getElementById("btnManageArticles").addEventListener("click", () => {
    const modal = document.getElementById("utilityModal");
    document.getElementById("utilityModalTitle").textContent = "УПРАВЛЕНИЕ СТАТЬЯМИ И ГЛАВНЫМ ЭФИРОМ";
    const body = document.getElementById("utilityModalBody");

    function renderArticlesManager() {
      const entries = Object.values(state.articles);
      body.innerHTML = `
        <div class="modal-block">
          <div class="modal-label">ТЕКУЩАЯ СТАТЬЯ НА ГЛАВНОЙ СТРАНИЦЕ У ВСЕХ ГОСТЕЙ</div>
          <p class="modal-hint" style="margin-top:0;margin-bottom:10px;">
            Выберите статью для редактирования или нажмите <b>«В эфир всем»</b>, чтобы мгновенно открыть её на экранах всех подключённых посетителей и сделать главной.
          </p>
          <div class="util-list" id="articlesMgrList"></div>
          <div style="margin-top:12px;">
            <button type="button" id="createNewArticleBtn" class="ed-btn ed-btn-primary">+ Создать новую статью</button>
          </div>
        </div>
      `;

      const list = document.getElementById("articlesMgrList");
      entries.forEach((art) => {
        const row = document.createElement("div");
        row.className = "util-row";
        row.style.cssText = "justify-content:space-between;padding:7px 9px;background:#0b1326;border:1px solid #1e3a6d;border-radius:4px;";

        const titleSpan = document.createElement("span");
        titleSpan.style.cssText = "font-size:12px;color:#dce8fc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;";
        const mainMark = state.activeArticleId === art.id ? "★ " : "";
        titleSpan.textContent = mainMark + (art.title || art.id);

        const actions = document.createElement("div");
        actions.style.cssText = "display:flex;gap:6px;flex-shrink:0;";

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "ed-btn";
        openBtn.textContent = currentArticleId === art.id ? "Открыта" : "Открыть";
        openBtn.addEventListener("click", () => {
          currentArticleId = art.id;
          renderAll(false);
          modal.hidden = true;
        });

        const broadcastBtn = document.createElement("button");
        broadcastBtn.type = "button";
        broadcastBtn.className = "ed-btn ed-btn-primary";
        broadcastBtn.textContent = "В эфир всем";
        broadcastBtn.addEventListener("click", () => {
          currentArticleId = art.id;
          state.activeArticleId = art.id;
          if (state.navItems[0]) state.navItems[0].articleId = art.id;
          renderAll(false);
          commitStateNow({ focusArticleId: art.id });
          modal.hidden = true;
        });

        actions.appendChild(openBtn);
        actions.appendChild(broadcastBtn);
        row.appendChild(titleSpan);
        row.appendChild(actions);
        list.appendChild(row);
      });

      document.getElementById("createNewArticleBtn").addEventListener("click", () => {
        const newId = "article_" + Date.now();
        state.articles[newId] = {
          id: newId,
          badge: "ГОРЯЧИЕ НОВОСТИ",
          categoryLine: "КОРУСАНТ | СПЕЦВЫПУСК",
          bannerImage: "assets/banner-coruscant.jpg",
          title: "Новый специальный выпуск «Голоса Корусанта»",
          lead: "Введите подзаголовок нового экстренного выпуска прямо на странице...",
          paragraphs: [
            "<span class=\"hl-prefix\">КОРУСАНТ</span> — Текст нового выпуска пресс-службы Великой Армии Республики."
          ]
        };
        currentArticleId = newId;
        renderAll(false);
        commitStateNow();
        modal.hidden = true;
      });
    }

    renderArticlesManager();
    modal.hidden = false;
  });

  // Сброс к исходному виду копии
  document.getElementById("btnResetDefault").addEventListener("click", () => {
    if (!confirm("Вернуть все тексты, опрос и заголовки к исходной точной копии «Voice of Coruscant»?")) {
      return;
    }
    const keepPin = state.pinHash;
    state = deepClone(INITIAL_STATE);
    state.pinHash = keepPin || "501";
    state.updatedAt = Date.now();
    currentArticleId = "gendai-main";
    currentNavId = "main";
    userVotes = {};
    localStorage.setItem(STORAGE_KEYS.VOTES_CACHE, "{}");
    lastTickerSignature = "";
    renderAll(false);
    commitStateNow({ force: true, focusArticleId: "gendai-main" });
    broadcastPacket({ type: "votes_reset" }, { topic: "votes", retain: true });
  });

  // Пульс онлайн-присутствия каждые 15 секунд и очистка при закрытии вкладки
  setInterval(() => {
    publishPresence(false);
  }, 15000);

  window.addEventListener("beforeunload", () => {
    publishPresence(true);
  });

  // --------------------------------------------------------------------------
  // 12. ИНИЦИАЛИЗАЦИЯ ПРИ ЗАГРУЗКЕ
  // --------------------------------------------------------------------------
  bindStaticEditableFields();
  renderAll(false);
  updateConnectionIndicators();

  loadInitialRemoteState();
  connectNativeBackend();
  connectHoloNetRelays();
})();
