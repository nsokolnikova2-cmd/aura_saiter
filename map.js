/* Карта Галактики — самостоятельная страница: map.html (версия Республики) и map-cis.html (версия КНС, <html data-side="cis">).
   Вид — как экран галактического завоевания мода Republic at War: звёздное небо, шары планет с подписями, гиперпути,
   мини-карта слева внизу, сводка сверху, подсказка при наведении и окно «Данные о системе» по нажатию.
   Контроля (процентов) нет. Не использует скрипты основного сайта и не меняет данные «Голоса Корусанта» / «Вестника КНС».
   Планеты и гиперпути — map-data.js; вид планет и 3D-шар — map-planet.js; доступ и новости — map-cloud.js. */
(function () {
  'use strict';
  var D = window.VocGalaxyData, Art = window.VocPlanetArt || null, Cloud = window.VocGalaxyCloud || null;
  var NS = 'http://www.w3.org/2000/svg';
  var R = 1000;                 // половина карты мода в мировых единицах (карта — квадрат 2R × 2R)
  var MIN = 0.7, MAX = 9;       // пределы зума (1 = вся Галактика)
  var LABEL_ZOOM = 1.9;         // с какого зума подписываются все системы
  var FRESH_MS = 72 * 3600e3;   // «свежая новость» — за последние 3 суток
  var doc = document;
  var $ = function (id) { return doc.getElementById(id); };

  if (!D || !Array.isArray(D.planets)) {
    doc.body.insertAdjacentHTML('afterbegin', '<p class="fatal">Не удалось загрузить данные карты.</p>');
    return;
  }
  // Версия страницы: те же планеты, но у КНС свой заголовок, оформление и бегущая строка, новости своего сайта — первыми.
  var SIDE = doc.documentElement.getAttribute('data-side') === 'cis' ? 'cis' : 'rep';
  var OWN_SITE = SIDE === 'cis' ? 'cis' : 'voc';
  var SV = SIDE === 'cis' && D.sides && D.sides.cis;
  if (SV) D = Object.assign({}, D, {title: SV.title || D.title, subtitle: SV.subtitle || D.subtitle, ticker: SV.ticker || D.ticker});

  function el(name, attrs, parent) {
    var n = doc.createElementNS(NS, name);
    for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
    });
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[\s\-']+/g, ' ').trim(); }
  function num(n) { return String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function ago(ms) {
    var d = Date.now() - ms, m = Math.round(d / 60000);
    if (m < 1) return 'только что';
    if (m < 60) return m + ' мин назад';
    var h = Math.round(m / 60);
    if (h < 24) return h + ' ч назад';
    var days = Math.round(h / 24);
    if (days === 1) return 'вчера';
    if (days < 7) return days + ' дн. назад';
    var t = new Date(ms);
    return ('0' + t.getDate()).slice(-2) + '.' + ('0' + (t.getMonth() + 1)).slice(-2);
  }
  function safeUrl(u) { return /^(index\.html\?post=|signal\.html#post=)[^\s"'<>]{1,200}$/.test(String(u || '')) ? u : '#'; }
  function safeImg(u) { return /^https:\/\/[^\s"'<>]{1,2000}$/.test(String(u || '')) ? u : ''; }
  var SITES = {voc: {name: '«Голос Корусанта»', short: 'Голос Корусанта'}, cis: {name: '«Вестник Независимых Систем»', short: 'Вестник КНС'}};

  /* ---------- данные ---------- */
  var SIZE = D.size || 3127, HALF = SIZE / 2, K = R / HALF;
  function wx(x) { return (x - HALF) * K; }
  var regions = {}; D.regions.forEach(function (r) { regions[r.id] = r; });
  function hashOf(s) { if (Art) return Art.hash(String(s)); var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  var base = D.planets.map(function (p) { var q = Object.assign({}, p); q.x = wx(p.x); q.y = wx(p.y); q.lanes = []; return q; });
  var MOD_COUNT = base.filter(function (p) { return !p.nomod; }).length;
  var planets = [], byId = {};
  // Центр области — по планетам мода в ней (для планет от ИИ без соседа).
  var centers = {};
  base.forEach(function (p) {
    var c = centers[p.region] = centers[p.region] || {x: 0, y: 0, n: 0};
    c.x += p.x; c.y += p.y; c.n++;
  });
  // Планета, добавленная ИИ: рядом с указанной известной планетой или в своей области (место — по названию, всегда одно и то же).
  function placeExtra(p, index) {
    var q = Object.assign({}, p, {ai: true, major: false, lanes: []});
    var h = hashOf(p.id || p.name), u1 = (h & 1023) / 1023, u2 = ((h >>> 10) & 1023) / 1023;
    var near = index[p.near], a = u1 * Math.PI * 2;
    if (near) {
      var dist = 48 + u2 * 30;
      q.x = near.x + Math.cos(a) * dist; q.y = near.y + Math.sin(a) * dist;
    } else {
      var c = centers[p.region] || {x: 0, y: 0, n: 1};
      q.x = c.x / c.n + Math.cos(a) * (40 + u2 * 90); q.y = c.y / c.n + Math.sin(a) * (40 + u2 * 90);
    }
    return q;
  }
  var extraRaw = [];
  function rebuildList() {
    planets = base.slice(); byId = {};
    base.forEach(function (p) { byId[p.id] = p; p.lanes = []; });
    extraRaw.forEach(function (p) {
      if (!p || !p.id || byId[p.id] || !D.types[p.type]) return;
      var q = placeExtra(p, byId);
      planets.push(q); byId[q.id] = q;
    });
    (D.lanes || []).forEach(function (l) {
      var a = byId[l[0]], b = byId[l[1]];
      if (a && b) { a.lanes.push(b.id); b.lanes.push(a.id); }
    });
  }
  rebuildList();

  /* ---------- состояние ---------- */
  var svg = $('galaxy'), wrap = $('mapWrap');
  var view = {k: 1, tx: 0, ty: 0, fit: 1, w: 0, h: 0, cx: 0, cy: 0};
  var filters = {show: 'all', region: null, types: {}, lanes: true, names: false};
  var selected = null, hovered = null, isOwner = false, news = [], newsBy = {}, settings = null, status = null;

  /* ---------- построение SVG ---------- */
  var defs = el('defs', {}, svg);
  function grad(id, stops, attrs) {
    var g = el('radialGradient', Object.assign({id: id}, attrs || {}), defs);
    stops.forEach(function (s) { el('stop', {offset: s[0], 'stop-color': s[1], 'stop-opacity': s[2] == null ? 1 : s[2]}, g); });
  }
  grad('gCore', [['0', '#fff4d6', 0.55], ['0.1', '#ffd98a', 0.28], ['0.38', '#6a4cff', 0.1], ['1', '#0a1030', 0]]);
  grad('gNeb1', [['0', '#3a2a8a', 0.32], ['1', '#3a2a8a', 0]]);
  grad('gNeb2', [['0', '#1d4f8a', 0.28], ['1', '#1d4f8a', 0]]);
  // Шар планеты (пока рисуется настоящая картинка): свет слева сверху, тень справа снизу.
  Object.keys(D.types).forEach(function (k) {
    grad('o-' + k, [['0', '#ffffff', 0.95], ['0.18', D.types[k].color], ['0.72', D.types[k].color], ['1', '#05070d']], {cx: '0.34', cy: '0.3', r: '0.78'});
  });
  var blur = el('filter', {id: 'soft', x: '-50%', y: '-50%', width: '200%', height: '200%'}, defs);
  el('feGaussianBlur', {stdDeviation: 3}, blur);

  var world = el('g', {'class': 'world'}, svg);     // масштабируемый слой (фон, сетка, гиперпути)
  var screen = el('g', {'class': 'screen'}, svg);   // планеты и подписи — постоянного размера на экране

  // Фон: туманности, светящийся диск Галактики со спиральными рукавами и тонкая сетка — как на карте мода.
  var seed = 87;
  function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  var dust = el('g', {'class': 'dust'}, world);
  el('circle', {cx: -520, cy: -380, r: 760, fill: 'url(#gNeb1)'}, dust);
  el('circle', {cx: 560, cy: 520, r: 820, fill: 'url(#gNeb2)'}, dust);
  el('circle', {cx: 0, cy: 0, r: R * 1.05, fill: 'url(#gCore)'}, dust);
  for (var i = 0; i < 900; i++) {
    var arm = i % 4, t = rnd();
    var rr = 0.05 + Math.pow(t, 0.75) * 0.95;
    var th = arm * Math.PI / 2 + rr * 5.2 + (rnd() - 0.5) * (0.9 - rr * 0.45);
    el('circle', {cx: (Math.cos(th) * rr * R).toFixed(1), cy: (Math.sin(th) * rr * R).toFixed(1), r: (0.6 + rnd() * 1.8).toFixed(2),
      fill: rnd() > 0.85 ? '#ffe3a8' : (rnd() > 0.5 ? '#9fc4ff' : '#d7d0ff'), opacity: (0.12 + rnd() * 0.4).toFixed(2)}, dust);
  }
  var grid = el('g', {'class': 'grid'}, world);
  for (var gx = -R; gx <= R + 1; gx += R / 6) {
    el('line', {x1: gx, y1: -R, x2: gx, y2: R, 'vector-effect': 'non-scaling-stroke'}, grid);
    el('line', {x1: -R, y1: gx, x2: R, y2: gx, 'vector-effect': 'non-scaling-stroke'}, grid);
  }

  // Подписи областей — бледные, под планетами.
  var labelLayer = el('g', {'class': 'region-labels'}, screen);
  var regionLabels = (D.labels || []).map(function (l) {
    var node = el('text', {'class': 'region-label', 'text-anchor': 'middle'}, labelLayer);
    node.textContent = String(l.text).toUpperCase();
    return {x: wx(l.x), y: wx(l.y), node: node};
  });

  // Гиперпути.
  var laneLayer = el('g', {'class': 'lanes'}, world);
  var laneNodes = [];
  function buildLanes() {
    laneLayer.textContent = ''; laneNodes = [];
    var seen = {};
    planets.forEach(function (a) {
      a.lanes.forEach(function (id) {
        var key = a.id < id ? a.id + '|' + id : id + '|' + a.id, b = byId[id];
        if (seen[key] || !b) return;
        seen[key] = true;
        var n = el('line', {x1: a.x.toFixed(1), y1: a.y.toFixed(1), x2: b.x.toFixed(1), y2: b.y.toFixed(1), 'class': 'lane',
          'data-a': a.id, 'data-b': b.id, 'vector-effect': 'non-scaling-stroke'}, laneLayer);
        laneNodes.push(n);
      });
    });
  }

  // Планеты.
  var planetLayer = el('g', {'class': 'planets'}, screen);
  var nameLayer = el('g', {'class': 'pnames', 'aria-hidden': 'true'}, screen);   // подписи — поверх всех шаров
  function typeOf(p) { return D.types[p.type] || {name: p.type, color: '#ccc'}; }
  function radius(p) { return p.capital ? 12 : p.major ? 10 : p.space ? 6 : (p.nomod || p.ai) ? 6.5 : 7.5; }
  function makeNode(p) {
    var type = typeOf(p), rr = radius(p);
    var gp = el('g', {'class': 'planet' + (p.major ? ' major' : '') + (p.capital ? ' capital' : '') + (p.ai ? ' ai' : '') +
      (p.nomod ? ' nomod' : '') + (p.space ? ' space' : ''), tabindex: 0, role: 'button',
      'aria-label': p.name + ', ' + type.name + (p.zone ? ', ' + p.zone : '') + (p.ai ? ', добавлена ИИ по новостям' : ''), 'data-id': p.id}, planetLayer);
    el('circle', {r: rr + 11, 'class': 'hit'}, gp);
    el('circle', {r: rr + 13, 'class': 'sel'}, gp);
    el('circle', {r: rr + 7, 'class': 'news-ring'}, gp);
    el('circle', {r: rr + 3.5, 'class': 'halo'}, gp);
    if (p.ai) el('circle', {r: rr + 1.5, 'class': 'ai-ring'}, gp);
    el('circle', {r: rr, fill: 'url(#o-' + (D.types[p.type] ? p.type : 'rocky') + ')', 'class': 'orb-base'}, gp);
    var s = rr * 2 / 0.86;
    p.orbImg = el('image', {'class': 'orb', x: (-s / 2).toFixed(2), y: (-s / 2).toFixed(2), width: s.toFixed(2), height: s.toFixed(2)}, gp);
    p.orbPx = Math.min(96, Math.round(s * 2));
    var badge = el('g', {'class': 'news-badge', transform: 'translate(' + (rr + 1) + ' ' + (-rr - 1) + ')'}, gp);
    el('circle', {r: 7}, badge);
    p.badgeText = el('text', {y: 3.5, 'text-anchor': 'middle'}, badge);
    var label = el('text', {x: 0, y: rr + 13, 'class': 'plabel' + (p.major ? ' major' : '') + (p.capital ? ' capital' : ''), 'text-anchor': 'middle', 'data-id': p.id}, nameLayer);
    label.textContent = p.name + (p.ai ? ' ✦' : '');
    p.label = label;
    p.node = gp;
  }
  // Настоящие шары планет рисуются понемногу, чтобы страница открывалась сразу.
  var orbRun = 0;
  function paintOrbs() {
    if (!Art || !Art.orb) return;
    var run = ++orbRun, list = planets.slice().sort(function (a, b) { return (b.major ? 1 : 0) - (a.major ? 1 : 0); }), at = 0;
    (function step() {
      if (run !== orbRun) return;
      var end = Math.min(list.length, at + 6);
      for (; at < end; at++) {
        var p = list[at];
        if (!p.orbImg) continue;
        var url = Art.orb(p, p.orbPx);
        if (!url) { orbRun++; return; }   // нет canvas — остаются нарисованные шары
        p.orbImg.setAttribute('href', url);
      }
      if (at < list.length) setTimeout(step, 16);
    })();
  }
  function buildPlanets() {
    planetLayer.textContent = ''; nameLayer.textContent = '';
    planets.forEach(makeNode);
    buildLanes();
    buildMini();
    markNews();
    applyFilters();
    if (selected) { selected = byId[selected.id] || null; if (selected) { selected.node.classList.add('selected'); planetLayer.appendChild(selected.node); } }
    highlightLanes();
    render();
    paintOrbs();
  }

  /* ---------- мини-карта (слева внизу, как в моде) ---------- */
  var mini = $('miniMap'), miniDots = null, miniView = null;
  function buildMini() {
    if (!mini) return;
    mini.textContent = '';
    mini.setAttribute('viewBox', (-R) + ' ' + (-R) + ' ' + (2 * R) + ' ' + (2 * R));
    mini.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    el('circle', {cx: 0, cy: 0, r: R, 'class': 'mini-glow'}, mini);
    var lanes = el('g', {'class': 'mini-lanes'}, mini);
    laneNodes.forEach(function (n) {
      el('line', {x1: n.getAttribute('x1'), y1: n.getAttribute('y1'), x2: n.getAttribute('x2'), y2: n.getAttribute('y2')}, lanes);
    });
    miniDots = el('g', {'class': 'mini-dots'}, mini);
    planets.forEach(function (p) {
      p.miniDot = el('circle', {cx: p.x.toFixed(0), cy: p.y.toFixed(0), r: p.major ? 22 : 14, fill: typeOf(p).color, 'data-id': p.id}, miniDots);
    });
    miniView = el('rect', {'class': 'mini-view', 'vector-effect': 'non-scaling-stroke'}, mini);
  }
  function miniPoint(e) {
    var b = mini.getBoundingClientRect(), size = Math.min(b.width, b.height) || 1;
    var ox = b.left + (b.width - size) / 2, oy = b.top + (b.height - size) / 2;
    return {x: -R + (e.clientX - ox) / size * 2 * R, y: -R + (e.clientY - oy) / size * 2 * R};
  }
  if (mini) {
    var miniDrag = false;
    var goMini = function (e, animate) {
      var pt = miniPoint(e), s = scale();
      setView(view.k, view.w / 2 - pt.x * s, view.cy - pt.y * s, animate);
    };
    mini.addEventListener('pointerdown', function (e) { miniDrag = true; try { mini.setPointerCapture(e.pointerId); } catch (_) { /* не страшно */ } goMini(e, true); });
    mini.addEventListener('pointermove', function (e) { if (miniDrag) goMini(e, false); });
    mini.addEventListener('pointerup', function () { miniDrag = false; });
    mini.addEventListener('pointercancel', function () { miniDrag = false; });
  }
  function setMiniName(p) {
    var box = $('miniName'); if (!box) return;
    var q = p || selected;
    box.textContent = q ? q.name : (SIDE === 'cis' ? 'Конфедерация' : 'Галактика');
    box.classList.toggle('on', !!q);
  }

  /* ---------- вид, зум и перемещение ---------- */
  var TOP = 64, BOTTOM = 56;
  function measure() {
    var b = wrap.getBoundingClientRect();
    view.w = b.width || 1000; view.h = b.height || 700;   // запасные размеры, пока страница не отрисована
    var small = view.w <= 760;
    TOP = small ? 104 : 66; BOTTOM = small ? 44 : 60;
    var availH = Math.max(200, view.h - TOP - BOTTOM);
    // Вписываем не весь квадрат карты мода, а сами системы (с полями под подписи).
    view.fit = Math.min((view.w - 40) / (view.bw + 120), availH / (view.bh + 90));
    view.cy = TOP + availH / 2;
  }
  function fit(animate) { measure(); setView(1, view.w / 2 - view.cx * view.fit, view.cy - view.cy0 * view.fit, animate); }
  // Центр карты — середина всех систем мода.
  (function () {
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    base.forEach(function (p) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
    view.cx = (x0 + x1) / 2; view.cy0 = (y0 + y1) / 2; view.bw = x1 - x0; view.bh = y1 - y0;
  })();
  function scale() { return view.fit * view.k; }
  var anim = 0;
  var raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : function (f) { return setTimeout(function () { f(Date.now()); }, 16); };
  var caf = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : clearTimeout;
  function reducedMotion() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function setView(k, tx, ty, animate) {
    k = Math.max(MIN, Math.min(MAX, k));
    if (!animate || reducedMotion()) { caf(anim); view.k = k; view.tx = tx; view.ty = ty; render(); return; }
    var s = {k: view.k, tx: view.tx, ty: view.ty}, t0 = Date.now();
    caf(anim);
    (function step() {
      var t = Math.min(1, (Date.now() - t0) / 380), e = 1 - Math.pow(1 - t, 3);
      view.k = s.k + (k - s.k) * e; view.tx = s.tx + (tx - s.tx) * e; view.ty = s.ty + (ty - s.ty) * e;
      render();
      if (t < 1) anim = raf(step);
    })();
  }
  function zoomAt(factor, sx, sy, animate) {
    var k = Math.max(MIN, Math.min(MAX, view.k * factor)), f = k / view.k;
    setView(k, sx - (sx - view.tx) * f, sy - (sy - view.ty) * f, animate);
  }
  function centerOn(p, k) {
    measure();
    k = Math.max(view.k, k || 2.6);
    var s = view.fit * k;
    var offX = (view.w > 760 && !$('panel').hidden) ? -170 : 0;
    var offY = view.w <= 760 && !$('panel').hidden ? -view.h * 0.27 : 0;
    setView(k, view.w / 2 + offX - p.x * s, view.cy + offY - p.y * s, true);
  }
  function render() {
    var s = scale();
    world.setAttribute('transform', 'translate(' + view.tx.toFixed(2) + ' ' + view.ty.toFixed(2) + ') scale(' + s.toFixed(5) + ')');
    var m = Math.max(0.7, Math.min(1, s / 0.34));   // на маленьком экране значки планет чуть меньше
    planets.forEach(function (p) {
      if (!p.node) return;
      var t = 'translate(' + (p.x * s + view.tx).toFixed(1) + ' ' + (p.y * s + view.ty).toFixed(1) + ')' + (m < 1 ? ' scale(' + m.toFixed(3) + ')' : '');
      p.node.setAttribute('transform', t);
      p.label.setAttribute('transform', t);
    });
    regionLabels.forEach(function (l) {
      l.node.setAttribute('x', (l.x * s + view.tx).toFixed(1));
      l.node.setAttribute('y', (l.y * s + view.ty).toFixed(1));
    });
    svg.classList.toggle('zoomed', view.k >= LABEL_ZOOM);
    svg.classList.toggle('far', view.k < 1.3);
    svg.classList.toggle('tiny', s < 0.3);   // телефон, вся Галактика — мелкие подписи только по наведению/выбору
    $('zoomLabel').textContent = 'Зум: ' + Math.round(view.k * 100) + '%';
    if (miniView) {
      var x0 = Math.max(-R, -view.tx / s), y0 = Math.max(-R, -view.ty / s);
      var x1 = Math.min(R, (view.w - view.tx) / s), y1 = Math.min(R, (view.h - view.ty) / s);
      miniView.setAttribute('x', x0.toFixed(0)); miniView.setAttribute('y', y0.toFixed(0));
      miniView.setAttribute('width', Math.max(0, x1 - x0).toFixed(0)); miniView.setAttribute('height', Math.max(0, y1 - y0).toFixed(0));
    }
    layoutLabels(s, m);
    if (hovered) placeTip(hovered);
  }
  // Подписи не налезают друг на друга: важная планета (выбранная, под мышью, столица, крупная, с новостями) подписывается,
  // а соседняя подпись прячется до приближения.
  function labelRank(p) {
    if (p === selected) return 0;
    if (p === hovered) return 1;
    if (p.capital) return 2;
    if (p.major) return 3;
    if (p.node && p.node.classList.contains('has-news')) return 4;
    if (p.node && p.node.classList.contains('hl')) return 5;
    return p.nomod || p.ai ? 7 : 6;
  }
  function layoutLabels(s, m) {
    s = s || scale(); m = m || Math.max(0.7, Math.min(1, s / 0.34));
    var all = filters.names || view.k >= LABEL_ZOOM;
    var placed = [], orbs = [];
    planets.forEach(function (p) { if (p.label) p.label.classList.remove('on'); });
    var vis = planets.filter(function (p) { return p.node && !p.node.classList.contains('dim'); });
    vis.forEach(function (p) {
      var x = p.x * s + view.tx, y = p.y * s + view.ty, rr = (radius(p) + 2) * m;
      orbs.push([x - rr, y - rr, x + rr, y + rr, p]);
    });
    var hit = function (box, b) { return box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]; };
    vis.sort(function (a, b) { return labelRank(a) - labelRank(b); })
      .forEach(function (p) {
        var rank = labelRank(p), want = all || rank <= 5;
        var off = false;
        if (want) {
          var x = p.x * s + view.tx, y = p.y * s + view.ty, rr = radius(p) * m;
          var w = (p.name.length + (p.ai ? 2 : 0)) * (p.major ? 7.2 : 6.6) * m, h = 13 * m;
          var box = [x - w / 2 - 2, y + rr + 2, x + w / 2 + 2, y + rr + 3 + h];
          off = rank > 1 && (placed.some(function (b) { return hit(box, b); }) ||
            (rank > 3 && orbs.some(function (b) { return b[4] !== p && hit(box, b); })));
          if (!off) placed.push(box);
        }
        p.label.classList.toggle('on', want && !off);
        p.label.classList.toggle('sel', p === selected);
      });
  }

  svg.addEventListener('wheel', function (e) {
    e.preventDefault();
    var b = svg.getBoundingClientRect();
    var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(Math.exp(-dy * 0.0015), e.clientX - b.left, e.clientY - b.top, false);
  }, {passive: false});

  // Перетаскивание мышью и пальцами, щипок двумя пальцами.
  var pointers = {}, gesture = null, moved = false;
  function pts() { return Object.keys(pointers).map(function (k) { return pointers[k]; }); }
  function startGesture() {
    var list = pts(), b = svg.getBoundingClientRect();
    if (list.length === 1) gesture = {mode: 'pan', x: list[0].x, y: list[0].y, tx: view.tx, ty: view.ty};
    else if (list.length >= 2) {
      var a = list[0], c = list[1];
      gesture = {mode: 'pinch', dist: Math.hypot(a.x - c.x, a.y - c.y) || 1, k: view.k, tx: view.tx, ty: view.ty,
        cx: (a.x + c.x) / 2 - b.left, cy: (a.y + c.y) / 2 - b.top};
    } else gesture = null;
  }
  svg.addEventListener('pointerdown', function (e) {
    closeSide();
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointers[e.pointerId] = {x: e.clientX, y: e.clientY};
    moved = false;
    caf(anim);
    startGesture();
  });
  window.addEventListener('pointermove', function (e) {
    if (!pointers[e.pointerId] || !gesture) return;
    pointers[e.pointerId] = {x: e.clientX, y: e.clientY};
    var list = pts();
    if (gesture.mode === 'pan' && list.length === 1) {
      var dx = list[0].x - gesture.x, dy = list[0].y - gesture.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) { moved = true; hideTip(); svg.classList.add('dragging'); try { svg.setPointerCapture(e.pointerId); } catch (err) { /* нет захвата — не страшно */ } }
      view.tx = gesture.tx + dx; view.ty = gesture.ty + dy; render();
    } else if (gesture.mode === 'pinch' && list.length >= 2) {
      moved = true;
      var b = svg.getBoundingClientRect();
      var d = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y);
      var k = Math.max(MIN, Math.min(MAX, gesture.k * d / gesture.dist)), f = k / gesture.k;
      var cx = (list[0].x + list[1].x) / 2 - b.left, cy = (list[0].y + list[1].y) / 2 - b.top;
      view.k = k;
      view.tx = cx - (gesture.cx - gesture.tx) * f;
      view.ty = cy - (gesture.cy - gesture.ty) * f;
      render();
    }
  });
  function endPointer(e) {
    if (!pointers[e.pointerId]) return;
    delete pointers[e.pointerId];
    svg.classList.remove('dragging');
    startGesture();
  }
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  svg.addEventListener('dblclick', function (e) {
    var n = e.target.closest && e.target.closest('.planet');
    if (n) { select(n.getAttribute('data-id'), false); openOrbit(byId[n.getAttribute('data-id')]); return; }
    var b = svg.getBoundingClientRect();
    zoomAt(e.shiftKey ? 0.5 : 2, e.clientX - b.left, e.clientY - b.top, true);
  });

  $('zoomIn').onclick = function () { zoomAt(1.6, view.w / 2, view.cy, true); };
  $('zoomOut').onclick = function () { zoomAt(1 / 1.6, view.w / 2, view.cy, true); };
  $('zoomFit').onclick = function () { fit(true); };
  svg.addEventListener('keydown', function (e) {
    if (e.target !== svg) return;
    var step = 60;
    var map = {ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]};
    if (map[e.key]) { e.preventDefault(); setView(view.k, view.tx + map[e.key][0], view.ty + map[e.key][1], true); }
    else if (e.key === '+' || e.key === '=') zoomAt(1.4, view.w / 2, view.cy, true);
    else if (e.key === '-' || e.key === '_') zoomAt(1 / 1.4, view.w / 2, view.cy, true);
    else if (e.key === '0') fit(true);
  });

  /* ---------- подсказка при наведении (как в моде) ---------- */
  var tip = $('tip');
  function incomeText(p) {
    if (p.income === 'var') return 'меняется';
    return typeof p.income === 'number' ? (p.income < 0 ? '−' : '') + num(p.income) : '—';
  }
  function tipHtml(p) {
    var type = typeOf(p);
    var text = p.bonus || p.about || (p.ai ? 'Добавлена ИИ по новостям.' : '');
    var fresh = (newsBy[p.id] || []).filter(function (n) { return Date.now() - n.at < FRESH_MS; }).length;
    return '<div class="tip-head"><i class="tip-orb" style="--c:' + esc(type.color) + '"></i><b>' + esc(p.name) + '</b>' +
      (p.station ? '<span class="tip-st" title="Уровень станции">★' + p.station + '</span>' : '') + '</div>' +
      '<p class="tip-zone">' + esc(p.zone || (regions[p.region] ? regions[p.region].name : '')) + (p.en ? ' · ' + esc(p.en) : '') + '</p>' +
      (text ? '<p class="tip-text">' + (p.bonus ? '<b>Особенность.</b> ' : '') + esc(text) + '</p>' : '') +
      (p.nomod || p.ai ? '' : '<p class="tip-icons"><span title="Доход">💰 ' + esc(incomeText(p)) + '</span>' +
        '<span title="Места для построек">🏗 ' + (p.slots || '—') + '</span><span title="Население">👥 ' + esc(p.species || '—') + '</span></p>') +
      (fresh ? '<p class="tip-news">📰 Новостей: ' + fresh + '</p>' : '');
  }
  function placeTip(p) {
    if (!tip || tip.hidden) return;
    var s = scale(), x = p.x * s + view.tx, y = p.y * s + view.ty;
    var w = tip.offsetWidth || 260, h = tip.offsetHeight || 120;
    var left = x + 22, top = y - h - 12;
    if (left + w > view.w - 8) left = x - w - 22;
    if (top < TOP) top = y + 22;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, Math.min(view.h - h - 8, top)) + 'px';
  }
  function showTip(p) {
    if (!tip || !p) return;
    hovered = p;
    tip.innerHTML = tipHtml(p);
    tip.hidden = false;
    layoutLabels();
    placeTip(p);
    setMiniName(p);
    if (p.miniDot) p.miniDot.classList.add('hot');
  }
  function hideTip() {
    if (hovered && hovered.miniDot) hovered.miniDot.classList.remove('hot');
    hovered = null;
    if (tip) tip.hidden = true;
    layoutLabels();
    setMiniName(null);
  }
  planetLayer.addEventListener('pointerover', function (e) {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    var n = e.target.closest && e.target.closest('.planet');
    if (n && !gesture) showTip(byId[n.getAttribute('data-id')]);
  });
  planetLayer.addEventListener('pointerout', function (e) {
    var n = e.target.closest && e.target.closest('.planet');
    if (n && !(e.relatedTarget && n.contains(e.relatedTarget))) hideTip();
  });
  planetLayer.addEventListener('focusin', function (e) {
    var n = e.target.closest && e.target.closest('.planet');
    if (n) showTip(byId[n.getAttribute('data-id')]);
  });
  planetLayer.addEventListener('focusout', hideTip);

  /* ---------- выбор планеты и окно «Данные о системе» ---------- */
  planetLayer.addEventListener('click', function (e) {
    var n = e.target.closest('.planet');
    if (!n || moved) return;
    e.stopPropagation();
    hideTip();
    select(n.getAttribute('data-id'), false);
  });
  planetLayer.addEventListener('keydown', function (e) {
    var n = e.target.closest('.planet');
    if (n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(n.getAttribute('data-id'), true); }
  });
  svg.addEventListener('click', function (e) {
    if (moved || (e.target.closest && e.target.closest('.planet'))) return;
    if (selected) select(null);
  });
  doc.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('orbit').hidden) { closeOrbit(); return; }
    select(null); closeSide();
  });
  $('panelClose').onclick = function () { select(null); };

  function highlightLanes() {
    var id = selected && selected.id;
    laneNodes.forEach(function (n) {
      n.classList.toggle('on', !!id && (n.getAttribute('data-a') === id || n.getAttribute('data-b') === id));
    });
    svg.classList.toggle('has-sel', !!id);
  }

  var cardGlobe = null;
  function select(id, center) {
    if (selected && selected.node) selected.node.classList.remove('selected');
    if (selected && selected.miniDot) selected.miniDot.classList.remove('sel');
    var was = selected;
    selected = id ? byId[id] || null : null;
    var panel = $('panel');
    highlightLanes();
    setMiniName(null);
    if (!selected) {
      layoutLabels();
      panel.hidden = true;
      if (cardGlobe) { cardGlobe.destroy(); cardGlobe = null; }
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      return;
    }
    selected.node.classList.add('selected');
    if (selected.miniDot) selected.miniDot.classList.add('sel');
    planetLayer.appendChild(selected.node);
    layoutLabels();
    panel.hidden = false;
    if (was !== selected || !cardGlobe) photo(selected);
    cardBody();
    history.replaceState(null, '', '#' + encodeURIComponent(selected.id));
    if (center) centerOn(selected);
  }
  // «Фото» планеты в окне — маленький живой шар, его тоже можно крутить.
  function photo(p) {
    if (cardGlobe) { cardGlobe.destroy(); cardGlobe = null; }
    var box = $('panelPhoto');
    box.innerHTML = '<canvas class="p-globe" aria-label="Как выглядит ' + esc(p.name) + '" role="img"></canvas>';
    box.style.setProperty('--atmo', Art ? Art.atmosphere(p.type) : '#9fc4ff');
    if (!Art) return;
    var canvas = box.firstChild;
    setTimeout(function () {
      if (selected !== p) return;
      cardGlobe = Art.globe(canvas, Art.texture(p, 512), {size: 300, spin: 0.012, yaw: (hashOf(p.id) % 100) / 100});
      cardGlobe.start();
    }, 0);
  }
  function newsItem(n, withPlanet) {
    var img = safeImg(n.image), planet = byId[n.planet];
    return '<li class="news-item s-' + esc(n.site) + '">' +
      (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span class="ni-ph" aria-hidden="true">◆</span>') +
      '<div><p class="ni-meta"><b>' + esc(SITES[n.site] ? SITES[n.site].short : n.site) + '</b> · ' + esc(ago(n.at)) +
      (withPlanet && planet ? ' · <button type="button" class="ni-planet" data-go="' + esc(planet.id) + '">' + esc(planet.name) + '</button>' : '') +
      (n.method === 'ai' ? ' · <span title="Связь нашёл ИИ">✦</span>' : '') + '</p>' +
      '<a href="' + esc(safeUrl(n.url)) + '" target="_blank" rel="noopener">' + esc(n.title || 'Публикация') + '</a></div>' +
      (isOwner && !withPlanet ? '<button type="button" class="ni-x" data-unlink="' + esc(n.site + '|' + n.postId + '|' + n.planet) + '" title="Новость не про эту планету" aria-label="Убрать связь">×</button>' : '') +
      '</li>';
  }
  function stat(icon, label, value, cls) {
    return '<div class="ps' + (cls ? ' ' + cls : '') + '"><span class="ps-i" aria-hidden="true">' + icon + '</span><span class="ps-l">' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
  }
  function cardBody() {
    var p = selected; if (!p) return;
    var body = $('panelBody'), type = typeOf(p);
    var zone = p.zone || (regions[p.region] ? regions[p.region].name : '—');
    var stats = '';
    if (!p.ai && !p.nomod) {
      var cap = typeof p.capture === 'number' ? (p.capture < 0 ? '−' : '+') + num(p.capture) : '—';
      stats = '<div class="p-stats">' +
        stat('💰', 'Доход в неделю', incomeText(p)) +
        stat('🏗', 'Места для построек', p.slots ? String(p.slots) : 'только космос') +
        stat('🛰', 'Станция, макс.', p.station ? 'уровень ' + p.station : '—') +
        stat('🏆', 'За захват', cap, typeof p.capture === 'number' && p.capture < 0 ? 'neg' : '') +
        '</div>' +
        (p.species ? '<p class="p-species"><span>👥 Население:</span> ' + esc(p.species) + '</p>' : '');
    }
    var nears = p.lanes.map(function (id) { return byId[id]; }).filter(Boolean)
      .sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    var list = newsBy[p.id] || [];
    var near = p.ai && byId[p.near] ? byId[p.near].name : '';
    var nomodNear = p.nomod && byId[p.near] ? byId[p.near].name : '';
    body.innerHTML =
      '<h2 id="panelName">' + esc(p.name) + '</h2>' +
      '<p class="p-type"><i style="background:' + esc(type.color) + '"></i>' + esc(type.name) + ' · ' + esc(zone) + (p.en ? ' · <span class="p-en">' + esc(p.en) + '</span>' : '') + '</p>' +
      (p.ai ? '<p class="ai-note">✦ Добавлена ИИ по новостям' + (p.approx ? ' · <b>примерное положение</b>' : ' · положение подтверждено') + '</p>' : '') +
      (p.nomod ? '<p class="nomod-note">Этой системы нет в моде Republic at War — она осталась на карте, чтобы к ней привязывались новости' + (nomodNear ? ' (стоит рядом с: ' + esc(nomodNear) + ')' : '') + '.</p>' : '') +
      (p.bonus ? '<div class="p-bonus"><span>Особенность</span>' + esc(p.bonus) + '</div>' : '') +
      stats +
      (p.about ? '<p class="p-about">' + esc(p.about) + '</p>' : '') +
      (near ? '<p class="muted">Рядом: ' + esc(near) + '</p>' : '') +
      '<div class="p-btns"><button type="button" class="orbit-btn">🪐 На орбиту</button><button type="button" class="focus">◎ Показать на карте</button></div>' +
      '<h3 class="cap">Новости' + (list.length ? ' <small>' + list.length + '</small>' : '') + '</h3>' +
      (list.length ? '<ul class="news-list">' + list.slice(0, 8).map(function (n) { return newsItem(n, false); }).join('') + '</ul>'
        : '<p class="muted">' + (Cloud ? 'Пока новостей об этой системе нет.' : 'Новости не подключены.') + '</p>') +
      (p.ai && isOwner ? aiTools(p) : '') +
      (nears.length ? '<h3 class="cap">Гиперпути <small>' + nears.length + '</small></h3><div class="p-lanes">' + nears.map(function (q) {
        return '<button type="button" class="lane-chip" data-go="' + esc(q.id) + '"><i style="background:' + esc(typeOf(q).color) + '"></i>' + esc(q.name) + '</button>';
      }).join('') + '</div>' : '');
    body.querySelector('.focus').onclick = function () { centerOn(selected, 3.2); };
    body.querySelector('.orbit-btn').onclick = function () { openOrbit(selected); };
    Array.prototype.forEach.call(body.querySelectorAll('[data-go]'), function (b) {
      b.onclick = function () { select(b.getAttribute('data-go'), true); };
    });
    Array.prototype.forEach.call(body.querySelectorAll('[data-unlink]'), function (b) {
      b.onclick = function () { unlink(b.getAttribute('data-unlink')); };
    });
    var form = body.querySelector('.ai-tools');
    if (form) bindAiTools(form, p);
  }

  /* ---------- планеты от ИИ: правка владельцем ---------- */
  function options(list, value) {
    return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('');
  }
  function aiTools(p) {
    var types = Object.keys(D.types).map(function (k) { return [k, D.types[k].name]; });
    var regs = D.regions.map(function (r) { return [r.id, r.name]; });
    var nears = [['', '— не рядом с известной —']].concat(planets.filter(function (q) { return q.id !== p.id; })
      .sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); }).map(function (q) { return [q.id, q.name]; }));
    return '<form class="ai-tools"><h3 class="cap">Поправить (видите только вы)</h3>' +
      '<label>Название<input name="name" maxlength="40" value="' + esc(p.name) + '"></label>' +
      '<label>Тип<select name="type">' + options(types, p.type) + '</select></label>' +
      '<label>Область<select name="region">' + options(regs, p.region) + '</select></label>' +
      '<label>Рядом с<select name="near">' + options(nears, p.near || '') + '</select></label>' +
      '<label>Описание<input name="about" maxlength="300" value="' + esc(p.about || '') + '"></label>' +
      '<div class="ai-btns"><button type="submit" class="ok">✓ Сохранить и подтвердить</button>' +
      '<button type="button" class="del">Удалить планету</button></div></form>';
  }
  function bindAiTools(form, p) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, name = f.name.value.trim();
      var data = {id: p.id, name: name, type: f.type.value, region: f.region.value, near: f.near.value, about: f.about.value.trim(), approx: false};
      if (name !== p.name) data.forms = formsOf(name);
      act('planet_update', data, 'Сохранено');
    });
    form.querySelector('.del').onclick = function () {
      if (!window.confirm('Удалить «' + p.name + '» с карты? Связи с новостями тоже исчезнут.')) return;
      act('planet_delete', {id: p.id}, 'Планета удалена').then(function (ok) { if (ok) select(null); });
    };
  }
  // Падежные формы для переименованной планеты (та же логика, что у ИИ-функции galaxy-ai).
  function formsOf(name) {
    var words = name.split(' '), idx = words.length - 1;
    if (/^\d+$/.test(words[idx]) && idx > 0) idx--;
    var w = words[idx], low = w.toLowerCase(), out = [name];
    function put(v) { var c = words.slice(); c[idx] = v; out.push(c.join(' ')); }
    var stem = function (n) { return w.slice(0, w.length - n); };
    var hush = /[гкхжшчщ]$/.test(stem(1).toLowerCase()), sib = /[жшчщц]$/.test(stem(1).toLowerCase());
    if (!/[а-яё]$/.test(low)) { /* не склоняется */ }
    else if (/ия$/.test(low)) ['ии', 'ию', 'ией'].forEach(function (e) { put(stem(2) + e); });
    else if (/я$/.test(low)) ['и', 'е', 'ю', 'ей'].forEach(function (e) { put(stem(1) + e); });
    else if (/а$/.test(low)) [hush ? 'и' : 'ы', 'е', 'у', sib ? 'ей' : 'ой'].forEach(function (e) { put(stem(1) + e); });
    else if (/[йь]$/.test(low)) ['я', 'ю', 'е', 'ем'].forEach(function (e) { put(stem(1) + e); });
    else if (/[бвгджзклмнпрстфхцчшщ]$/.test(low)) ['а', 'у', 'е', /[жшчщц]$/.test(low) ? 'ем' : 'ом'].forEach(function (e) { put(w + e); });
    var all = out.concat(out.map(function (f) { return f.toUpperCase(); }));
    return all.filter(function (f, i) { return all.indexOf(f) === i && /^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$/.test(f); });
  }

  /* ---------- орбита: большой шар ---------- */
  var orbitGlobe = null, orbitScale = 1, orbitPlanet = null;
  function openOrbit(p) {
    if (!p) return;
    orbitPlanet = p;
    var o = $('orbit'), type = typeOf(p);
    o.hidden = false;
    doc.body.classList.add('in-orbit');
    o.style.setProperty('--atmo', Art ? Art.atmosphere(p.type) : '#9fc4ff');
    $('orbitKicker').textContent = p.zone || (regions[p.region] ? regions[p.region].name : '');
    $('orbitName').textContent = p.name;
    $('orbitSub').textContent = type.name + (p.ai ? ' · добавлена ИИ' : p.species ? ' · ' + p.species : '');
    var list = newsBy[p.id] || [];
    $('orbitInfo').innerHTML = (p.bonus ? '<p class="p-bonus"><span>Особенность</span>' + esc(p.bonus) + '</p>' : '') + (p.about ? '<p>' + esc(p.about) + '</p>' : '') +
      (list.length ? '<h3 class="cap">Новости</h3><ul class="news-list">' + list.slice(0, 6).map(function (n) { return newsItem(n, false); }).join('') + '</ul>' : '');
    Array.prototype.forEach.call($('orbitInfo').querySelectorAll('[data-unlink]'), function (b) { b.onclick = function () { unlink(b.getAttribute('data-unlink')); }; });
    $('orbitInfo').hidden = !$('orbitInfo').innerHTML;
    orbitScale = 1; zoomOrbit(1);
    $('orbitSpin').setAttribute('aria-pressed', 'true');
    if (orbitGlobe) { orbitGlobe.destroy(); orbitGlobe = null; }
    var canvas = $('orbitCanvas');
    $('orbitLoad').hidden = false;
    setTimeout(function () { try { $('orbitClose').focus(); } catch (_) { /* нет фокуса */ } }, 30);
    if (!Art) { $('orbitLoad').hidden = true; return; }
    setTimeout(function () {
      if (orbitPlanet !== p || o.hidden) return;
      var small = Math.min(window.innerWidth, window.innerHeight) < 700;
      orbitGlobe = Art.globe(canvas, Art.texture(p, small ? 768 : 1024), {size: small ? 520 : 760, spin: 0.02,
        yaw: (hashOf(p.id) % 100) / 100, onZoom: zoomOrbit});
      orbitGlobe.start();
      $('orbitLoad').hidden = true;
    }, 40);
  }
  function zoomOrbit(f) {
    orbitScale = Math.max(0.55, Math.min(2.4, orbitScale * f));
    $('orbitCanvas').style.transform = 'scale(' + orbitScale.toFixed(3) + ')';
  }
  function closeOrbit() {
    $('orbit').hidden = true;
    doc.body.classList.remove('in-orbit');
    if (orbitGlobe) { orbitGlobe.destroy(); orbitGlobe = null; }
    orbitPlanet = null;
  }
  $('orbitClose').onclick = closeOrbit;
  $('orbitIn').onclick = function () { zoomOrbit(1.25); };
  $('orbitOut').onclick = function () { zoomOrbit(0.8); };
  $('orbitSpin').onclick = function () {
    if (!orbitGlobe) return;
    var on = this.getAttribute('aria-pressed') !== 'true';
    this.setAttribute('aria-pressed', String(on));
    orbitGlobe.state.spin = on ? 0.02 : 0;
  };

  /* ---------- новости на карте ---------- */
  function setNews(list) {
    news = (Array.isArray(list) ? list : []).filter(function (n) { return n && byId[n.planet] && n.title; })
      // Сначала новости «своего» сайта (у Республики — «Голос Корусанта», у КНС — «Вестник»), внутри — свежие выше.
      .sort(function (a, b) { return (a.site === OWN_SITE ? 0 : 1) - (b.site === OWN_SITE ? 0 : 1) || b.at - a.at; });
    newsBy = {};
    news.forEach(function (n) { (newsBy[n.planet] = newsBy[n.planet] || []).push(n); });
    markNews();
    renderNewsList();
    renderStats();
    renderTicker();
  }
  function markNews() {
    var now = Date.now();
    planets.forEach(function (p) {
      if (!p.node) return;
      var fresh = (newsBy[p.id] || []).filter(function (n) { return now - n.at < FRESH_MS; }).length;
      p.node.classList.toggle('has-news', fresh > 0);
      p.node.classList.toggle('had-news', !fresh && !!(newsBy[p.id] || []).length);
      if (p.badgeText) p.badgeText.textContent = fresh > 9 ? '9+' : String(fresh || '');
      if (p.miniDot) p.miniDot.classList.toggle('news', fresh > 0);
    });
  }
  function freshCount() { return news.filter(function (n) { return Date.now() - n.at < FRESH_MS; }).length; }
  function renderNewsList() {
    var box = $('newsSection');
    var fresh = news.filter(function (n) { return Date.now() - n.at < FRESH_MS; });
    var show = (fresh.length ? fresh : news).slice(0, 5);
    box.hidden = !show.length;
    $('newsCount').textContent = fresh.length ? fresh.length + ' за 3 дня' : '';
    $('newsList').innerHTML = show.map(function (n) { return newsItem(n, true); }).join('');
    renderView();
  }
  $('newsList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-go]');
    if (b) { closeSide(); select(b.getAttribute('data-go'), true); }
  });

  /* ---------- сводка сверху (как строка «неделя / кредиты / техника» в моде) ---------- */
  function week() {
    var d = new Date(), day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day + 3);
    var first = new Date(d.getFullYear(), 0, 4);
    return 1 + Math.round(((d - first) / 864e5 - 3 + ((first.getDay() + 6) % 7)) / 7);
  }
  function renderStats() {
    var w = week(), bars = '';
    for (var b = 0; b < 8; b++) bars += '<i' + (b < (w % 8 || 8) ? ' class="on"' : '') + '></i>';
    var lanes = laneNodes.length;
    $('stats').innerHTML =
      '<span class="st st-week">НЕДЕЛЯ: <b>' + w + '</b><span class="bars" aria-hidden="true">' + bars + '</span></span>' +
      '<span class="st st-sys" title="Систем мода Republic at War на карте">🪐 <b>' + MOD_COUNT + '</b> систем</span>' +
      '<span class="st st-news" title="Новостей за 3 дня">📰 <b>' + freshCount() + '</b> новостей</span>' +
      '<span class="st st-lanes" title="Гиперпутей">⇄ <b>' + lanes + '</b> гиперпутей</span>';
  }

  /* ---------- фильтры ---------- */
  function renderView() {
    var withNews = planets.filter(function (p) { return (newsBy[p.id] || []).length; }).length;
    var chips = [['all', 'Все системы', planets.length], ['news', '📰 С новостями', withNews], ['mod', 'Только из мода', MOD_COUNT]];
    $('viewFilter').innerHTML = chips.map(function (s) {
      return '<button type="button" class="chip f-' + s[0] + '" data-show="' + s[0] + '" aria-pressed="' + (s[0] === filters.show) + '">' +
        esc(s[1]) + ' <small>' + s[2] + '</small></button>';
    }).join('');
    $('newsBtn').setAttribute('aria-pressed', String(filters.show === 'news'));
  }
  function renderFilters() {
    renderView();
    var regionCount = {}; planets.forEach(function (p) { regionCount[p.region] = (regionCount[p.region] || 0) + 1; });
    $('regionList').innerHTML = D.regions.map(function (r) {
      return '<button type="button" class="chip" data-region="' + esc(r.id) + '" aria-pressed="' + (filters.region === r.id) + '">' +
        esc(r.name) + ' <small>' + (regionCount[r.id] || 0) + '</small></button>';
    }).join('');
    var typeCount = {}; planets.forEach(function (p) { typeCount[p.type] = (typeCount[p.type] || 0) + 1; });
    $('typeList').innerHTML = Object.keys(D.types).map(function (k) {
      return '<button type="button" class="type" data-type="' + esc(k) + '" aria-pressed="' + !!filters.types[k] + '">' +
        '<i style="background:' + esc(D.types[k].color) + '"></i>' + esc(D.types[k].name) + '<small>' + (typeCount[k] || 0) + '</small></button>';
    }).join('');
  }
  function setShow(v) {
    filters.show = filters.show === v && v !== 'all' ? 'all' : v;
    renderView();
    applyFilters();
  }
  $('viewFilter').addEventListener('click', function (e) {
    var b = e.target.closest('[data-show]'); if (b) setShow(b.getAttribute('data-show'));
  });
  $('newsBtn').onclick = function () { setShow('news'); };
  $('regionList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-region]'); if (!b) return;
    var r = b.getAttribute('data-region');
    filters.region = filters.region === r ? null : r;
    Array.prototype.forEach.call(this.children, function (c) { c.setAttribute('aria-pressed', String(c.getAttribute('data-region') === filters.region)); });
    applyFilters();
  });
  $('typeList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-type]'); if (!b) return;
    var k = b.getAttribute('data-type');
    filters.types[k] = !filters.types[k];
    b.setAttribute('aria-pressed', String(!!filters.types[k]));
    applyFilters();
  });
  function setLanes(on) {
    filters.lanes = on;
    svg.classList.toggle('no-lanes', !on);
    $('lanesOn').checked = on;
    $('lanesBtn').setAttribute('aria-pressed', String(on));
  }
  function setNames(on) {
    filters.names = on;
    svg.classList.toggle('all-names', on);
    layoutLabels();
    $('namesOn').checked = on;
    $('namesBtn').setAttribute('aria-pressed', String(on));
  }
  $('lanesOn').addEventListener('change', function () { setLanes(this.checked); });
  $('lanesBtn').onclick = function () { setLanes(!filters.lanes); };
  $('namesOn').addEventListener('change', function () { setNames(this.checked); });
  $('namesBtn').onclick = function () { setNames(!filters.names); };
  function applyFilters() {
    var anyType = Object.keys(filters.types).some(function (k) { return filters.types[k]; });
    var any = anyType || filters.show !== 'all' || !!filters.region;
    planets.forEach(function (p) {
      if (!p.node) return;
      var show = filters.show === 'all' || (filters.show === 'news' ? (newsBy[p.id] || []).length > 0 : !p.nomod && !p.ai);
      var ok = show && (!anyType || filters.types[p.type]) && (!filters.region || p.region === filters.region);
      p.node.classList.toggle('dim', !ok);
      p.node.classList.toggle('hl', ok && any);
      if (p.miniDot) p.miniDot.classList.toggle('dim', !ok);
    });
    layoutLabels();
  }

  /* ---------- поиск ---------- */
  var search = $('search'), results = $('searchResults');
  function keys(p) { return [p.name, p.en].concat(p.aliases || []).filter(Boolean).map(norm); }
  function findPlanets(q) {
    q = norm(q); if (!q) return [];
    var hit = function (p) { var best = 99; keys(p).forEach(function (k) { var i = k.indexOf(q); if (i >= 0 && i < best) best = i; }); return best; };
    return planets.map(function (p) { return {p: p, i: hit(p)}; }).filter(function (x) { return x.i < 99; })
      .sort(function (a, b) { return a.i - b.i || a.p.name.localeCompare(b.p.name, 'ru'); })
      .slice(0, 8).map(function (x) { return x.p; });
  }
  search.addEventListener('input', function () {
    var list = findPlanets(search.value);
    if (!search.value.trim()) { results.hidden = true; return; }
    results.innerHTML = list.length ? list.map(function (p) {
      return '<button type="button" role="option" data-id="' + esc(p.id) + '"><i style="background:' + esc(typeOf(p).color) + '"></i>' +
        esc(p.name) + '<small>' + esc(p.ai ? 'добавлена ИИ' : (p.zone || (regions[p.region] || {}).name || '')) + '</small></button>';
    }).join('') : '<p class="muted">Такой системы на карте нет</p>';
    results.hidden = false;
  });
  search.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var l = findPlanets(search.value); if (l[0]) go(l[0].id); }
  });
  results.addEventListener('click', function (e) {
    var b = e.target.closest('[data-id]'); if (b) go(b.getAttribute('data-id'));
  });
  function go(id) { results.hidden = true; search.value = ''; try { search.blur(); } catch (_) { /* не важно */ } closeSide(); select(id, true); }

  /* ---------- меню (новости и фильтры) ---------- */
  var side = $('side'), sideToggle = $('sideToggle');
  sideToggle.onclick = function () {
    var open = !side.classList.contains('open');
    side.classList.toggle('open', open);
    sideToggle.setAttribute('aria-expanded', String(open));
  };
  function closeSide() { side.classList.remove('open'); sideToggle.setAttribute('aria-expanded', 'false'); }

  /* ---------- бегущая строка: сначала свежие новости с планет ---------- */
  function renderTicker() {
    var items = news.slice(0, 14).map(function (n) { return [byId[n.planet].name.toUpperCase(), n.title]; }).concat(D.ticker || []);
    var html = items.map(function (t) {
      return '<span class="tk"><b class="tag">[' + esc(t[0]) + ']</b> ' + esc(t[1]) + '</span><span class="sep" aria-hidden="true">◆</span>';
    }).join('');
    var tick = $('ticker');
    tick.innerHTML = '<div class="ticker-part">' + html + '</div><div class="ticker-part" aria-hidden="true">' + html + '</div>';
    tick.style.setProperty('--dur', Math.max(40, items.length * 9) + 's');
  }

  /* ---------- владелец: связь с новостями ---------- */
  function toast(text, bad) {
    var t = $('toast'); t.textContent = text; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toast.timer); toast.timer = setTimeout(function () { t.hidden = true; }, 3200);
  }
  var busy = false;
  function act(action, data, ok) {
    if (!Cloud || busy) return Promise.resolve(false);
    busy = true; doc.body.classList.add('busy');
    return Cloud.call(action, data).then(function () { if (ok) toast(ok); return refresh(); })
      .then(function () { return true; }, function (error) { toast(Cloud.message(error), true); return false; })
      .then(function (r) { busy = false; doc.body.classList.remove('busy'); return r; });
  }
  function unlink(key) {
    var k = key.split('|');
    act('unlink', {site: k[0], postId: k[1], planet: k[2]}, 'Связь убрана — эта новость больше не покажется у планеты');
  }
  function renderOwner() {
    var box = $('ownerSection');
    box.hidden = !isOwner || !settings;
    if (box.hidden) return;
    var s = settings, st = status || {};
    var row = function (key, label, hint) {
      return '<label class="sw"><input type="checkbox" data-set="' + key + '"' + (s[key] ? ' checked' : '') + '><span>' + esc(label) +
        (hint ? '<small>' + esc(hint) + '</small>' : '') + '</span></label>';
    };
    var log = (st.log || []).slice(0, 4).map(function (l) {
      return '<li><small>' + esc(ago(l.at)) + '</small> ' + esc(l.detail || l.result) + (l.title ? ' — «' + esc(l.title) + '»' : '') + '</li>';
    }).join('');
    box.innerHTML = '<h2 class="cap">⚙ Связь с новостями <small>видите только вы</small></h2>' +
      '<p class="hint">ИИ: в очереди ' + (st.queue || 0) + ', сегодня ' + (st.today || 0) + ' из ' + (s.dailyLimit || 0) +
      (st.lastRun ? ' · был ' + esc(ago(st.lastRun)) : ' · ещё не запускался') + '</p>' +
      (st.lastError ? '<p class="warn">⚠ ' + esc(st.lastError) + '</p>' : '') +
      row('voc', 'Новости «Голоса Корусанта»') + row('cis', 'Новости «Вестника КНС»') +
      row('ai', 'ИИ: угадать планету, если её нет ни в рубрике, ни в тексте', 'новых планет ИИ не добавляет') +
      row('open', 'Карта открыта всем по ссылке', 'map.html — Республика, map-cis.html — КНС; выключите — увидите только вы') +
      '<div class="own-btns"><button type="button" data-own="rescan">↻ Проверить новости заново</button>' +
      '<button type="button" data-own="logout">Выйти</button></div>' +
      (log ? '<ul class="own-log">' + log + '</ul>' : '');
  }
  $('ownerSection').addEventListener('change', function (e) {
    var key = e.target.getAttribute('data-set'); if (!key) return;
    var on = e.target.checked;
    if (key === 'open' && !on && !window.confirm('Закрыть карту? Обе версии увидите только вы, остальные — «карта закрыта».')) { e.target.checked = true; return; }
    var data = {}; data[key] = on;
    act('settings', data, on ? 'Включено' : 'Выключено');
  });
  $('ownerSection').addEventListener('click', function (e) {
    var b = e.target.closest('[data-own]'); if (!b) return;
    if (b.getAttribute('data-own') === 'rescan') act('rescan', {}, 'Готово: новости проверены заново');
    else if (Cloud) { select(null); closeOrbit(); Cloud.logout(); }
  });

  /* ---------- данные из облака ---------- */
  function sameExtra(a, b) { return JSON.stringify(a || []) === JSON.stringify(b || []); }
  function apply(data, notice) {
    data = data || {};
    isOwner = data.isOwner === true;
    settings = data.settings || null; status = data.status || null;
    var nextExtra = Array.isArray(data.planets) ? data.planets : [];
    if (!sameExtra(nextExtra, extraRaw)) {
      extraRaw = nextExtra;
      rebuildList();
      buildPlanets();
      renderFilters();
    }
    setNews(data.news);
    applyFilters();
    renderOwner();
    var login = $('ownerLogin');
    if (login) login.hidden = !Cloud || isOwner || !!Cloud.user;
    var nt = $('notice');
    nt.hidden = !notice; nt.textContent = notice || '';
    if (selected) { if (byId[selected.id]) cardBody(); else select(null); }
  }
  function refresh() {
    if (!Cloud) return Promise.resolve();
    return Cloud.reload().then(function (data) { apply(data, null); });
  }

  /* ---------- старт ---------- */
  if (D.title) $('mapTitle').textContent = D.title;
  if (D.subtitle) $('mapSubtitle').textContent = D.subtitle;
  var resizeT = 0;
  window.addEventListener('resize', function () {
    clearTimeout(resizeT);
    resizeT = setTimeout(function () {
      var oldFit = view.fit, ow = view.w, oc = view.cy; measure();
      var f = view.fit / oldFit;
      view.tx = view.w / 2 + (view.tx - ow / 2) * f; view.ty = view.cy + (view.ty - oc) * f;
      render();
    }, 80);
  });
  measure();
  buildPlanets();
  renderFilters();
  renderStats();
  renderTicker();
  fit(false);
  var started = false;
  function ready(data, notice) {
    apply(data, notice);
    fit(false);
    if (!started) {
      started = true;
      var start = decodeURIComponent((location.hash || '').slice(1));
      if (start && byId[start]) select(start, true);
      // Новости обновляются сами раз в 2 минуты.
      setInterval(function () { if (!doc.hidden && !busy && $('orbit').hidden && !doc.body.classList.contains('locked')) refresh().catch(function () {}); }, 120000);
    }
  }
  if ($('ownerLogin')) $('ownerLogin').addEventListener('click', function () { if (Cloud && Cloud.login) Cloud.login(); });
  if (Cloud) Cloud.start({ready: ready});
  else { $('gate').hidden = true; doc.body.classList.remove('locked'); ready({news: [], planets: []}, null); }

  window.VocGalaxyMap = {
    get planets() { return planets; }, select: select, setView: setView, view: view, filters: filters,
    openOrbit: openOrbit, closeOrbit: closeOrbit, apply: apply, get news() { return news; }, side: SIDE,
    showTip: showTip, hideTip: hideTip
  };
})();
