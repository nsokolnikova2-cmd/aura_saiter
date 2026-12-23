/* Карта Галактики — самостоятельная страница: map.html (версия Республики) и map-cis.html (версия КНС, <html data-side="cis">).
   Звёздное небо, шары планет с подписями, гиперпути, мини-карта слева внизу, сводка сверху, подсказка при наведении,
   окно «Данные о системе» по нажатию и орбита планеты с постройками. Контроля (процентов) нет. Не использует скрипты основного сайта и не меняет данные «Голоса Корусанта» / «Вестника КНС».
   Планеты и гиперпути — map-data.js; вид планет и 3D-шар — map-planet.js; доступ и новости — map-cloud.js. */
(function () {
  'use strict';
  var D = window.VocGalaxyData, Art = window.VocPlanetArt || null, Cloud = window.VocGalaxyCloud || null;
  var NS = 'http://www.w3.org/2000/svg';
  var R = 1000;                 // половина карты в мировых единицах (карта — квадрат 2R × 2R)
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
  if (SV) D = Object.assign({}, D, {title: SV.title || D.title, subtitle: SV.subtitle || D.subtitle});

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
  var planets = [], byId = {};
  // Центр области — по известным планетам в ней (для планет от ИИ без соседа).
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
  var nameKey = function (s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ''); };
  function rebuildList() {
    planets = base.slice(); byId = {};
    var byName = {};
    base.forEach(function (p) {
      byId[p.id] = p; p.lanes = [];
      [p.name].concat(p.aliases || []).forEach(function (n) { byName[nameKey(n)] = p; });
    });
    extraRaw.forEach(function (p) {
      if (!p || !p.id || byId[p.id] || !D.types[p.type]) return;
      // Такая планета уже есть на карте (например, её добавили вручную позже) — второй точки не будет.
      var same = byName[nameKey(p.name)];
      if (same) { byId[p.id] = same; return; }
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
  var selected = null, hovered = null, isOwner = false, news = [], newsBy = {}, settings = null, status = null, requests = [];

  /* ---------- построение SVG ---------- */
  var defs = el('defs', {}, svg);
  function grad(id, stops, attrs) {
    var g = el('radialGradient', Object.assign({id: id}, attrs || {}), defs);
    stops.forEach(function (s) { el('stop', {offset: s[0], 'stop-color': s[1], 'stop-opacity': s[2] == null ? 1 : s[2]}, g); });
  }
  grad('gCore', [['0', '#fff4d6', 0.55], ['0.1', '#ffd98a', 0.28], ['0.38', '#6a4cff', 0.1], ['1', '#0a1030', 0]]);
  // Шар планеты (пока рисуется настоящая картинка): свет слева сверху, тень справа снизу.
  Object.keys(D.types).forEach(function (k) {
    grad('o-' + k, [['0', '#ffffff', 0.95], ['0.18', D.types[k].color], ['0.72', D.types[k].color], ['1', '#05070d']], {cx: '0.34', cy: '0.3', r: '0.78'});
  });

  var world = el('g', {'class': 'world'}, svg);     // масштабируемый слой (фон, сетка, гиперпути)
  var screen = el('g', {'class': 'screen'}, svg);   // планеты и подписи — постоянного размера на экране

  // Фон: туманности, светящийся диск Галактики со спиральными рукавами — одной картинкой (быстрее, чем сотни точек).
  var dust = el('g', {'class': 'dust'}, world);
  (function paintDust() {
    var canvas = doc.createElement('canvas'), ctx = null;
    try { ctx = canvas.getContext ? canvas.getContext('2d') : null; } catch (_) { ctx = null; }
    var E = R * 1.15;
    if (!ctx) {   // нет canvas — только мягкое свечение
      el('circle', {cx: 0, cy: 0, r: R * 1.05, fill: 'url(#gCore)'}, dust);
      return;
    }
    var N = 1536, k = N / (2 * E);
    canvas.width = N; canvas.height = N;
    var g = function (x, y, r, stops) {
      var gr = ctx.createRadialGradient((x + E) * k, (y + E) * k, 0, (x + E) * k, (y + E) * k, r * k);
      stops.forEach(function (st) { gr.addColorStop(st[0], st[1]); });
      ctx.fillStyle = gr; ctx.fillRect(0, 0, N, N);
    };
    g(-520, -380, 760, [[0, 'rgba(58,42,138,0.32)'], [1, 'rgba(58,42,138,0)']]);
    g(560, 520, 820, [[0, 'rgba(29,79,138,0.28)'], [1, 'rgba(29,79,138,0)']]);
    g(0, 0, R * 1.05, [[0, 'rgba(255,244,214,0.55)'], [0.1, 'rgba(255,217,138,0.28)'], [0.38, 'rgba(106,76,255,0.1)'], [1, 'rgba(10,16,48,0)']]);
    var seed = 87;
    var rnd = function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    for (var i = 0; i < 1400; i++) {
      var arm = i % 4, t = rnd();
      var rr = 0.05 + Math.pow(t, 0.75) * 0.95;
      var th = arm * Math.PI / 2 + rr * 5.2 + (rnd() - 0.5) * (0.9 - rr * 0.45);
      var x = Math.cos(th) * rr * R, y = Math.sin(th) * rr * R, r = 0.6 + rnd() * 1.8;
      ctx.globalAlpha = 0.12 + rnd() * 0.4;
      ctx.fillStyle = rnd() > 0.85 ? '#ffe3a8' : (rnd() > 0.5 ? '#9fc4ff' : '#d7d0ff');
      ctx.beginPath(); ctx.arc((x + E) * k, (y + E) * k, r * k, 0, Math.PI * 2); ctx.fill();
    }
    // Обновление 112: разные уголки Галактики.
    ctx.globalAlpha = 1;
    // Неизведанные Регионы — цветные туманности: клубы бирюзы, сирени и розового с тонкими прожилками.
    var neb = [[-640, -250, 300, '80,220,210', 0.2], [-540, -420, 230, '170,110,255', 0.22], [-760, -60, 240, '255,96,180', 0.14],
      [-470, -150, 170, '90,170,255', 0.18], [-700, -380, 160, '255,170,110', 0.1], [-600, 80, 200, '120,90,255', 0.14]];
    neb.forEach(function (n) {
      for (var j = 0; j < 7; j++) {
        var a = rnd() * Math.PI * 2, d = rnd() * n[2] * 0.55;
        g(n[0] + Math.cos(a) * d, n[1] + Math.sin(a) * d, n[2] * (0.35 + rnd() * 0.45), [[0, 'rgba(' + n[3] + ',' + (n[4] * (0.5 + rnd() * 0.6)).toFixed(3) + ')'], [1, 'rgba(' + n[3] + ',0)']]);
      }
    });
    ctx.lineCap = 'round';
    for (var f = 0; f < 46; f++) {
      var n0 = neb[f % neb.length], fa = rnd() * Math.PI * 2, fd = rnd() * n0[2] * 0.7;
      var fx = n0[0] + Math.cos(fa) * fd, fy = n0[1] + Math.sin(fa) * fd, len = 60 + rnd() * 150, dir = rnd() * Math.PI * 2;
      ctx.strokeStyle = 'rgba(' + n0[3] + ',' + (0.05 + rnd() * 0.09).toFixed(3) + ')'; ctx.lineWidth = (1.5 + rnd() * 5) * k;
      ctx.beginPath(); ctx.moveTo((fx + E) * k, (fy + E) * k);
      ctx.quadraticCurveTo((fx + Math.cos(dir + 0.7) * len * 0.6 + E) * k, (fy + Math.sin(dir + 0.7) * len * 0.6 + E) * k, (fx + Math.cos(dir) * len + E) * k, (fy + Math.sin(dir) * len + E) * k);
      ctx.stroke();
    }
    for (var sN = 0; sN < 160; sN++) {   // молодые звёзды внутри туманностей
      var nn = neb[sN % neb.length], sa = rnd() * Math.PI * 2, sd = Math.sqrt(rnd()) * nn[2] * 0.8;
      ctx.globalAlpha = 0.25 + rnd() * 0.55; ctx.fillStyle = rnd() > 0.5 ? '#ffffff' : 'rgb(' + nn[3] + ')';
      ctx.beginPath(); ctx.arc((nn[0] + Math.cos(sa) * sd + E) * k, (nn[1] + Math.sin(sa) * sd + E) * k, (0.5 + rnd() * 1.4) * k, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Яркое ядро — Глубокое Ядро светится белым и золотым.
    g(-130, 50, 300, [[0, 'rgba(255,250,232,0.62)'], [0.18, 'rgba(255,226,160,0.34)'], [0.5, 'rgba(255,190,120,0.1)'], [1, 'rgba(255,190,120,0)']]);
    g(-130, 50, 70, [[0, 'rgba(255,255,255,0.7)'], [1, 'rgba(255,255,255,0)']]);
    // Дикий Космос — тёмный: звёзды и свечение гаснут, остаётся почти пустая тьма.
    ctx.globalCompositeOperation = 'destination-out';
    g(-640, 420, 420, [[0, 'rgba(0,0,0,0.85)'], [0.6, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
    ctx.globalCompositeOperation = 'source-over';
    g(-640, 420, 400, [[0, 'rgba(1,2,6,0.62)'], [0.55, 'rgba(1,2,6,0.38)'], [1, 'rgba(1,2,6,0)']]);
    var url = '';
    try { url = canvas.toDataURL('image/png'); } catch (_) { url = ''; }
    if (url) el('image', {href: url, x: -E, y: -E, width: 2 * E, height: 2 * E, preserveAspectRatio: 'none'}, dust);
  })();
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
  // Условные размеры значков (не географический масштаб). Важность системы не определяет физический размер.
  // Явный размер известного мира имеет приоритет; новые газовые гиганты получают крупный значок автоматически.
  var SIZE_RADII = {moon: 5.3, small: 6.2, medium: 7.8, large: 9.6, giant: 14.5};
  function radius(p) {
    if (Object.prototype.hasOwnProperty.call(SIZE_RADII, p.size)) return SIZE_RADII[p.size];
    if (p.type === 'gas') return SIZE_RADII.giant;
    // Размер прочих миров приблизительный, но постоянный при обновлении и одинаковый на обеих картах.
    return 7.2 + (hashOf(p.id || p.name) % 5) * 0.4;
  }
  function makeNode(p) {
    var type = typeOf(p), rr = radius(p);
    var kind = Art && Art.kind ? Art.kind(p) : 'planet';
    var gp = el('g', {'class': 'planet' + (p.major ? ' major' : '') + (p.capital ? ' capital' : '') + (p.ai ? ' ai' : '') + (kind !== 'planet' ? ' k-obj k-' + kind : ''), tabindex: 0, role: 'button',
      'aria-label': p.name + ', ' + type.name + (p.zone ? ', ' + p.zone : ''), 'data-id': p.id}, planetLayer);
    // Минимальная зона нажатия у маленьких лун; у гигантов не раздуваем её, чтобы не закрывать соседей.
    el('circle', {r: Math.max(17, rr + 4), 'class': 'hit'}, gp);
    el('circle', {r: rr + 13, 'class': 'sel'}, gp);
    el('circle', {r: rr + 7, 'class': 'news-ring'}, gp);
    el('circle', {r: rr + 3.5, 'class': 'halo'}, gp);
    el('circle', {r: rr + 2.6, 'class': 'ctl-ring'}, gp);
    el('circle', {r: rr, fill: 'url(#o-' + (D.types[p.type] ? p.type : 'rocky') + ')', 'class': 'orb-base'}, gp);
    var s = rr * 2 / 0.86;
    p.orbImg = el('image', {'class': 'orb', x: (-s / 2).toFixed(2), y: (-s / 2).toFixed(2), width: s.toFixed(2), height: s.toFixed(2)}, gp);
    p.orbPx = Math.min(96, Math.round(s * 2));
    // Флоты у планеты — шевроны слева сверху (цвет стороны).
    var fm = el('g', {'class': 'fleet-mark', transform: 'translate(' + (-rr - 6) + ' ' + (-rr - 2) + ')'}, gp);
    el('path', {'class': 'fm-rep', d: 'M-5 -6 L5 -3 L-5 0 L-2 -3 Z'}, fm);
    el('path', {'class': 'fm-cis', d: 'M-5 1 L5 4 L-5 7 L-2 4 Z'}, fm);
    var badge = el('g', {'class': 'news-badge', transform: 'translate(' + (rr + 1) + ' ' + (-rr - 1) + ')'}, gp);
    el('circle', {r: 7}, badge);
    p.badgeText = el('text', {y: 3.5, 'text-anchor': 'middle'}, badge);
    var label = el('text', {x: 0, y: rr + 13, 'class': 'plabel' + (p.major ? ' major' : '') + (p.capital ? ' capital' : ''), 'text-anchor': 'middle', 'data-id': p.id}, nameLayer);
    label.textContent = p.name;
    p.label = label;
    p.node = gp;
  }
  // Настоящие шары планет рисуются понемногу, чтобы страница открывалась сразу.
  var orbRun = 0;
  function paintOrbs() {
    if (!Art || !Art.orb) return;
    var run = ++orbRun, list = planets.slice().sort(function (a, b) { return (b.major ? 1 : 0) - (a.major ? 1 : 0); }), at = 0;
    var idle = window.requestIdleCallback ? function (f) { window.requestIdleCallback(f, {timeout: 80}); } : function (f) { setTimeout(function () { f(null); }, 30); };
    function step(deadline) {
      if (run !== orbRun) return;
      var n = 0, t0 = Date.now();
      // Рисуем, только пока браузер свободен — карта не подтормаживает, пока её двигают. Если свободного времени нет
      // (на карте летают корабли), всё равно рисуем понемногу — до 10 мс за раз, чтобы все шары появились за пару секунд.
      while (at < list.length && (deadline ? (deadline.timeRemaining() > 3 || (deadline.didTimeout && Date.now() - t0 < 10)) : Date.now() - t0 < 10 || !n)) {
        var p = list[at++];
        if (!p.orbImg) continue;
        var url = Art.orb(p, p.orbPx);
        if (!url) { orbRun++; return; }   // нет canvas — остаются нарисованные шары
        p.orbImg.setAttribute('href', url);
        n++;
      }
      if (at < list.length) idle(step);
    }
    idle(step);
  }
  function buildPlanets() {
    planetLayer.textContent = ''; nameLayer.textContent = '';
    planets.forEach(makeNode);
    buildLanes();
    buildMini();
    markNews();
    markControl();
    buildTrade();
    computeFx();
    applyFilters();
    if (selected) { selected = byId[selected.id] || null; if (selected) { selected.node.classList.add('selected'); planetLayer.appendChild(selected.node); } }
    highlightLanes();
    render(true);
    paintOrbs();
  }

  /* ---------- мини-карта (слева внизу) ---------- */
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
      setView(view.k, view.w / 2 - pt.x * s, view.cy - pt.y * s, animate, !animate);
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
    // Вписываем не весь квадрат карты, а сами системы (с полями под подписи).
    view.fit = Math.min((view.w - 40) / (view.bw + 120), availH / (view.bh + 90));
    view.cy = TOP + availH / 2;
  }
  function fit(animate) { measure(); setView(1, view.w / 2 - view.cx * view.fit, view.cy - view.cy0 * view.fit, animate); }
  // Центр карты — середина всех известных систем.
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
  function setView(k, tx, ty, animate, lazy) {
    k = Math.max(MIN, Math.min(MAX, k));
    if (!animate || reducedMotion()) { caf(anim); view.k = k; view.tx = tx; view.ty = ty; if (lazy) requestRender(); else render(); return; }
    var s = {k: view.k, tx: view.tx, ty: view.ty}, t0 = Date.now();
    caf(anim);
    (function step() {
      var t = Math.min(1, (Date.now() - t0) / 380), e = 1 - Math.pow(1 - t, 3);
      view.k = s.k + (k - s.k) * e; view.tx = s.tx + (tx - s.tx) * e; view.ty = s.ty + (ty - s.ty) * e;
      render();
      if (t < 1) anim = raf(step);
    })();
  }
  function zoomAt(factor, sx, sy, animate, lazy) {
    var k = Math.max(MIN, Math.min(MAX, view.k * factor)), f = k / view.k;
    setView(k, sx - (sx - view.tx) * f, sy - (sy - view.ty) * f, animate, lazy);
  }
  function centerOn(p, k) {
    measure();
    k = Math.max(view.k, k || 2.6);
    var s = view.fit * k;
    var offX = (view.w > 760 && !$('panel').hidden) ? -170 : 0;
    var offY = view.w <= 760 && !$('panel').hidden ? -view.h * 0.27 : 0;
    setView(k, view.w / 2 + offX - p.x * s, view.cy + offY - p.y * s, true);
  }
  // Перерисовка. Сдвиг карты — это смена двух атрибутов (фон и слой планет); места планет и подписи
  // пересчитываются только при смене масштаба. Частые события (мышь, колёсико) рисуются не чаще кадра.
  var lastS = 0, lastZoomText = '', frameReq = 0;
  function requestRender() { if (!frameReq) frameReq = raf(function () { frameReq = 0; render(); }); }
  function iconScale(s) { return Math.max(0.7, Math.min(1, s / 0.34)); }   // на маленьком экране значки планет чуть меньше
  function placeNodes(s) {
    var m = iconScale(s), sc = m < 1 ? ' scale(' + m.toFixed(3) + ')' : '';
    planets.forEach(function (p) {
      if (!p.node) return;
      var t = 'translate(' + (p.x * s).toFixed(1) + ' ' + (p.y * s).toFixed(1) + ')' + sc;
      p.node.setAttribute('transform', t);
      p.label.setAttribute('transform', t);
    });
    regionLabels.forEach(function (l) {
      l.node.setAttribute('x', (l.x * s).toFixed(1));
      l.node.setAttribute('y', (l.y * s).toFixed(1));
    });
    placeTrade(s);
    svg.classList.toggle('zoomed', view.k >= LABEL_ZOOM);
    svg.classList.toggle('far', view.k < 1.3);
    svg.classList.toggle('tiny', s < 0.3);   // телефон, вся Галактика — мелкие подписи только по наведению/выбору
    layoutLabels();
  }
  function render(force) {
    if (frameReq) { caf(frameReq); frameReq = 0; }
    var s = scale();
    world.setAttribute('transform', 'translate(' + view.tx.toFixed(2) + ' ' + view.ty.toFixed(2) + ') scale(' + s.toFixed(5) + ')');
    screen.setAttribute('transform', 'translate(' + view.tx.toFixed(2) + ' ' + view.ty.toFixed(2) + ')');
    if (force === true || s !== lastS) { lastS = s; placeNodes(s); }
    var zt = 'Зум: ' + Math.round(view.k * 100) + '%';
    if (zt !== lastZoomText) { lastZoomText = zt; $('zoomLabel').textContent = zt; }
    if (miniView) {
      var x0 = Math.max(-R, -view.tx / s), y0 = Math.max(-R, -view.ty / s);
      var x1 = Math.min(R, (view.w - view.tx) / s), y1 = Math.min(R, (view.h - view.ty) / s);
      miniView.setAttribute('x', x0.toFixed(0)); miniView.setAttribute('y', y0.toFixed(0));
      miniView.setAttribute('width', Math.max(0, x1 - x0).toFixed(0)); miniView.setAttribute('height', Math.max(0, y1 - y0).toFixed(0));
    }
    if (hovered) placeTip(hovered);
    if (mapShips) mapShips.redraw();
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
    return p.ai ? 7 : 6;
  }
  function layoutLabels() {
    var s = scale(), m = iconScale(s);
    var all = filters.names || view.k >= LABEL_ZOOM;
    var placed = [], orbs = [], on = {};
    var vis = planets.filter(function (p) { return p.node && !p.node.classList.contains('dim'); });
    vis.forEach(function (p) {
      var x = p.x * s, y = p.y * s, rr = (radius(p) + 2) * m;
      orbs.push([x - rr, y - rr, x + rr, y + rr, p]);
    });
    var hit = function (box, b) { return box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]; };
    vis.sort(function (a, b) { return labelRank(a) - labelRank(b); })
      .forEach(function (p) {
        var rank = labelRank(p);
        if (!(all || rank <= 5)) return;
        var x = p.x * s, y = p.y * s, rr = radius(p) * m;
        var w = p.name.length * (p.major ? 7.2 : 6.6) * m, h = 13 * m;
        var box = [x - w / 2 - 2, y + rr + 2, x + w / 2 + 2, y + rr + 3 + h];
        var off = rank > 1 && (placed.some(function (b) { return hit(box, b); }) ||
          (rank > 3 && orbs.some(function (b) { return b[4] !== p && hit(box, b); })));
        if (!off) { placed.push(box); on[p.id] = true; }
      });
    // Меняем только те подписи, у которых что-то поменялось.
    planets.forEach(function (p) {
      if (!p.label) return;
      p.label.classList.toggle('on', !!on[p.id]);
      p.label.classList.toggle('sel', p === selected);
    });
  }

  svg.addEventListener('wheel', function (e) {
    e.preventDefault();
    var b = svg.getBoundingClientRect();
    var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(Math.exp(-dy * 0.0015), e.clientX - b.left, e.clientY - b.top, false, true);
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
      view.tx = gesture.tx + dx; view.ty = gesture.ty + dy; requestRender();
    } else if (gesture.mode === 'pinch' && list.length >= 2) {
      moved = true;
      var b = svg.getBoundingClientRect();
      var d = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y);
      var k = Math.max(MIN, Math.min(MAX, gesture.k * d / gesture.dist)), f = k / gesture.k;
      var cx = (list[0].x + list[1].x) / 2 - b.left, cy = (list[0].y + list[1].y) / 2 - b.top;
      view.k = k;
      view.tx = cx - (gesture.cx - gesture.tx) * f;
      view.ty = cy - (gesture.cy - gesture.ty) * f;
      requestRender();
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

  /* ---------- подсказка при наведении ---------- */
  var tip = $('tip');
  function tipHtml(p) {
    var type = typeOf(p);
    var text = p.about || '';
    var fresh = (newsBy[p.id] || []).filter(function (n) { return Date.now() - n.at < FRESH_MS; }).length;
    return '<div class="tip-head"><i class="tip-orb" style="--c:' + esc(type.color) + '"></i><b>' + esc(p.name) + '</b></div>' +
      '<p class="tip-zone">' + esc(kindName(p)) + ' · ' + esc(p.zone || (regions[p.region] ? regions[p.region].name : '')) + '</p>' +
      (text ? '<p class="tip-text">' + esc(text) + '</p>' : '') +
      (p.species ? '<p class="tip-sp">Жители: ' + esc(p.species) + '</p>' : '') +
      (fresh ? '<p class="tip-news">Свежих новостей: ' + fresh + '</p>' : '');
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
    if ($('echoGate') && !$('echoGate').hidden) { $('echoGate').hidden = true; return; }
    if (tour) { endTour(true); return; }
    if (!$('fleetDlg').hidden) { closeFleet(); return; }
    if (!$('viewer').hidden) { closeViewer(); return; }
    if (!$('dossier').hidden) { closeDossier(); return; }
    if (!$('orbit').hidden) { closeOrbit(); return; }
    if (side.classList.contains('open')) { closeSide(); return; }
    select(null);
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
  // «Фото» планеты в окне — маленький шар, его можно покрутить пальцем или мышью.
  function photo(p) {
    if (cardGlobe) { cardGlobe.destroy(); cardGlobe = null; }
    var box = $('panelPhoto');
    box.innerHTML = '<canvas class="p-globe" aria-label="Как выглядит ' + esc(p.name) + '" role="img"></canvas>';
    box.style.setProperty('--atmo', Art ? Art.atmosphere(p.type) : '#9fc4ff');
    if (!Art) return;
    var canvas = box.firstChild;
    setTimeout(function () {
      if (selected !== p) return;
      // Неподвижный шар (крутится, если потянуть) — анимация здесь не нужна и только грузит компьютер.
      cardGlobe = Art.scene(canvas, p, {tex: 384, size: 220, spin: 0, interactive: false, parked: true, yaw: (hashOf(p.id) % 100) / 100, features: featuresOf(p)});
    }, 0);
  }
  function newsItem(n, withPlanet) {
    var img = safeImg(n.image), planet = byId[n.planet];
    return '<li class="news-item s-' + esc(n.site) + '">' +
      (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span class="ni-ph" aria-hidden="true">◆</span>') +
      '<div><p class="ni-meta"><b>' + esc(SITES[n.site] ? SITES[n.site].short : n.site) + '</b> · ' + esc(ago(n.at)) +
      (withPlanet && planet ? ' · <button type="button" class="ni-planet" data-go="' + esc(planet.id) + '">' + esc(planet.name) + '</button>' : '') +
      '</p>' +
      '<a href="' + esc(safeUrl(n.url)) + '" target="_blank" rel="noopener">' + esc(n.title || 'Публикация') + '</a></div>' +
      (isOwner && !withPlanet ? '<button type="button" class="ni-x" data-unlink="' + esc(n.site + '|' + n.postId + '|' + n.planet) + '" title="Новость не про эту планету" aria-label="Убрать связь">×</button>' : '') +
      '</li>';
  }
  /* ---------- постройки планеты ---------- */
  var ICON = {
    port: 'M3 20h18M5 20v-6h14v6M8 14V9h8v5M12 9V4M9 6h6',
    city: 'M3 21V10l4-2v13M7 21V5l5-2v18M12 21V8l5 2v11M17 21v-8l4 1v7',
    factory: 'M3 21V11l5 3v-3l5 3v-3l5 3V5h3v16zM7 18h2M12 18h2M17 18h2',
    shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
    cantina: 'M7 3h10l-1 7a4 4 0 0 1-8 0zM12 14v5M8 21h8',
    market: 'M3 9l2-5h14l2 5M3 9h18M5 9v12h14V9M10 21v-5h4v5M3 9c0 2 3 2 3 0M9 9c0 2 3 2 3 0M15 9c0 2 3 2 3 0',
    farm: 'M12 21V9M12 13c-3 0-5-2-5-5 3 0 5 2 5 5zM12 11c3 0 5-2 5-5-3 0-5 2-5 5zM5 21h14',
    seacity: 'M4 15a8 8 0 0 1 16 0zM2 19c2 0 2-1 4-1s2 1 4 1 2-1 4-1 2 1 4 1 2-1 4-1M12 7V3',
    mine: 'M4 20l8-8M13 4c4 0 7 3 7 7-2-1-4-1-6 1l-4-4c2-2 2-3 3-4zM15 15l5 5',
    refinery: 'M4 21V10h4v11M10 21V6h4v15M16 21v-8h4v8M3 21h18M6 10V6M12 6V3',
    outpost: 'M12 21V10M8 21l4-11 4 11M7 9a5 5 0 0 1 10 0M5 6a8 8 0 0 1 14 0',
    village: 'M3 21v-7l5-4 5 4v7zM13 21v-5l4-3 4 3v5M6 21v-3h4v3',
    gas: 'M6 12a6 3 0 1 0 12 0 6 3 0 1 0-12 0M12 9V4M9 15l-2 5M15 15l2 5',
    crystal: 'M12 3l5 6-5 12-5-12zM7 9h10M5 14l2-5M19 14l-2-5',
    ruins: 'M3 21h18M5 21V9M9 21v-9M15 21v-9M19 21V9M4 9h6M14 9h6M5 6l2-2 3 2',
    garrison: 'M3 21V10l4-3 4 3v11M13 21V10l4-3 4 3v11M3 21h18M7 13v2M17 13v2',
    medical: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
    shipyard: 'M2 13l9-4 11 4-11 4zM11 9V4M11 17v3M6 11v4M17 11v4',
    academy: 'M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5M22 9v6',
    dome: 'M3 18h18M5 18a7 7 0 0 1 14 0M12 11V6M10 6h4M4 21h16',
    temple: 'M12 3l8 6H4zM5 9v10M9 9v10M15 9v10M19 9v10M3 21h18',
    palace: 'M3 21V11h3V7l3-3 3 3 3-3 3 3v4h3v10zM10 21v-4h4v4',
    clone: 'M8 8a4 4 0 0 1 8 0v4H8zM8 10h8M6 21v-3a6 6 0 0 1 12 0v3',
    droid: 'M9 4h6l1 4H8zM8 8v6h8V8M10 14l-2 7M14 14l2 7M11 11h2',
    arena: 'M3 10a9 4 0 1 0 18 0 9 4 0 1 0-18 0M3 10v6c0 2 4 4 9 4s9-2 9-4v-6M8 13v5M12 14v6M16 13v5',
    hive: 'M6 21l2-14 2 14M11 21l2-17 2 17M15 21l2-11 2 11M3 21h18',
    tree: 'M12 21v-6M12 15c-4 0-7-2-7-6s3-6 7-6 7 2 7 6-3 6-7 6zM8 21h8',
    bank: 'M3 9l9-5 9 5zM5 9v9M9 9v9M15 9v9M19 9v9M3 21h18M3 18h18',
    lab: 'M9 3h6M10 3v6l-5 10a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-10V3M7 15h10',
    casino: 'M4 4h16v16H4zM8 8h1M15 15h1M12 12h1M15 8h1M8 15h1',
    orbit: 'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M3 12c0-2 4-4 9-4s9 2 9 4-4 4-9 4-9-2-9-4'
  };
  function icon(name, size) {
    return '<svg class="bi" viewBox="0 0 24 24" width="' + (size || 22) + '" height="' + (size || 22) + '" aria-hidden="true"><path d="' +
      (ICON[name] || ICON.port) + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  // Ручные объекты добавляются к штатным постройкам, не заменяя их.
  var structures = [], structuresReady = false;
  var STRUCTURE_TYPES = {outpost: ['Аванпост','outpost'], fort: ['Форт','garrison'], base: ['База','garrison'],
    garrison: ['Гарнизон','garrison'], shield: ['Защитный щит','shield'], factory: ['Завод','factory'],
    spaceport: ['Космопорт','port'], shipyard: ['Верфь','shipyard']};
  function buildingsOf(p) {
    var list = Array.isArray(p.build) && p.build.length ? p.build : ((D.typeBuildings || {})[p.type] || ['spaceport']);
    var ordinary = list.map(function (b) {
      var v = typeof b === 'string' ? (D.buildings || {})[b] : b;
      return Array.isArray(v) ? {name: String(v[0]), icon: String(v[1]), text: String(v[2] || '')} : null;
    }).filter(Boolean);
    return ordinary.concat(structures.filter(function (b) { return b.planet === p.id; }).map(function (b) {
      var kind = STRUCTURE_TYPES[b.kind], side = b.side === 'rep' ? 'ВАР' : 'КНС';
      return {name: (b.name || kind[0]) + ' · ' + side, icon: kind[1], text: b.note || ('Принадлежность: ' + side), structureId: b.id, side: b.side};
    }));
  }
  function structureForm(p) {
    if (!structuresReady || !canEdit() || !Cloud || timeWeek) return '';
    var sides = []; if (canEdit('rep')) sides.push(['rep','ВАР']); if (canEdit('cis')) sides.push(['cis','КНС']);
    var kinds = Object.keys(STRUCTURE_TYPES).map(function (k) { return [k, STRUCTURE_TYPES[k][0]]; });
    return '<details class="structure-editor"><summary>＋ Добавить постройку</summary><form class="structure-form">' +
      '<label>Сторона<select name="side">' + options(sides, sides[0][0]) + '</select></label>' +
      '<label>Постройка<select name="kind">' + options(kinds, 'outpost') + '</select></label>' +
      '<label>Название (необязательно)<input name="name" maxlength="80" placeholder="Например, Северный форт"></label>' +
      '<label>Описание (необязательно)<input name="note" maxlength="200"></label>' +
      '<button type="submit">Поставить</button></form></details>';
  }
  function bindStructures(root, p) {
    var form = root.querySelector('.structure-form');
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault(); var f = form.elements;
      act('structure_add', {planet:p.id, side:f.side.value, kind:f.kind.value, name:f.name.value.trim(), note:f.note.value.trim()}, 'Постройка добавлена');
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-structure-delete]'), function (b) {
      b.onclick = function () { if (window.confirm('Убрать эту постройку?')) act('structure_delete',{id:b.getAttribute('data-structure-delete')},'Постройка убрана'); };
    });
  }
  function cardBody() {
    var p = selected; if (!p) return;
    var body = $('panelBody'), type = typeOf(p);
    var zone = p.zone || (regions[p.region] ? regions[p.region].name : '—');
    var nears = p.lanes.map(function (id) { return byId[id]; }).filter(Boolean)
      .sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    var list = newsBy[p.id] || [];
    var near = p.ai && byId[p.near] ? byId[p.near].name : '';
    var builds = buildingsOf(p), L = loreOf(p), ms = mapsOf(p);
    var facts = [['Климат', L.climate], ['Население', L.population], ['Столица', L.capital]].filter(function (f) { return f[1]; });
    body.innerHTML =
      '<h2 id="panelName">' + esc(p.name) + '</h2>' +
      '<p class="p-type"><i style="background:' + esc(type.color) + '"></i>' + esc(kindName(p)) + ' · ' + esc(zone) + '</p>' +
      (p.about ? '<p class="p-about">' + esc(p.about) + '</p>' : '') +
      (p.species ? '<p class="p-species"><span>Жители:</span> ' + esc(p.species) + '</p>' : '') +
      (near ? '<p class="muted">Рядом: ' + esc(near) + '</p>' : '') +
      ctlLine(p) + (timeWeek ? '<p class="muted p-past">Так было в конце выбранной недели. <button type="button" class="link-btn now-btn">Вернуться в сегодня</button></p>' : ctlButtons(p)) + fxLine(p) +
      (facts.length ? '<dl class="p-facts">' + facts.map(function (f) { return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('') + '</dl>' : '') +
      '<div class="p-builds" aria-label="Постройки">' + builds.map(function (b, i) {
        return '<span class="p-structure-wrap"><button type="button" class="p-build" data-build="' + i + '" title="' + esc(b.name) + '">' + icon(b.icon, 18) + '<span>' + esc(b.name) + '</span></button>' +
          (b.structureId && !timeWeek && canEdit(b.side) ? '<button type="button" class="structure-remove" data-structure-delete="' + esc(String(b.structureId)) + '" aria-label="Убрать ' + esc(b.name) + '">×</button>' : '') + '</span>';
      }).join('') + '</div>' + structureForm(p) +
      '<div class="p-btns"><button type="button" class="orbit-btn">' + icon('orbit', 16) + ' На орбиту</button><button type="button" class="dossier-btn">📜 Досье</button><button type="button" class="focus">◎ На карте</button></div>' +
      fleetsBlock(p, true) +
      (ms.length || (isOwner && Cloud) ? '<h3 class="cap">Карты и схемы' + (ms.length ? ' <small>' + ms.length + '</small>' : '') + '</h3>' + thumbs(p) +
        (isOwner && Cloud ? '<button type="button" class="map-add-btn">+ Добавить карту</button>' : '') : '') +
      '<h3 class="cap">Новости' + (list.length ? ' <small>' + list.length + '</small>' : '') + '</h3>' +
      (list.length ? '<ul class="news-list">' + list.slice(0, 8).map(function (n) { return newsItem(n, false); }).join('') + '</ul>'
        : '<p class="muted">' + (Cloud ? 'Пока новостей об этой системе нет.' : 'Новости не подключены.') + '</p>') +
      (p.ai && isOwner ? aiTools(p) : '') +
      (nears.length ? '<h3 class="cap">Гиперпути <small>' + nears.length + '</small></h3><div class="p-lanes">' + nears.map(function (q) {
        return '<button type="button" class="lane-chip" data-go="' + esc(q.id) + '"><i style="background:' + esc(typeOf(q).color) + '"></i>' + esc(q.name) + '</button>';
      }).join('') + '</div>' : '');
    body.querySelector('.focus').onclick = function () { centerOn(selected, 3.2); };
    if (body.querySelector('.now-btn')) body.querySelector('.now-btn').onclick = function () { setTime(0); };
    body.querySelector('.orbit-btn').onclick = function () { openOrbit(selected); };
    body.querySelector('.dossier-btn').onclick = function () { openDossier(selected); };
    var addMap = body.querySelector('.map-add-btn');
    if (addMap) addMap.onclick = function () { openDossier(selected, true); };
    bindThumbs(body, p);
    bindFleets(body, p);
    bindStructures(body, p);
    Array.prototype.forEach.call(body.querySelectorAll('[data-build]'), function (b) {
      b.onclick = function () { openOrbit(selected, +b.getAttribute('data-build')); };
    });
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
      (p.approx ? '<p class="muted">Положение примерное — выберите, рядом с какой планетой она стоит, и сохраните.</p>' : '') +
      '<label>Название<input name="name" maxlength="40" value="' + esc(p.name) + '"></label>' +
      '<label>Тип<select name="type">' + options(types, p.type) + '</select></label>' +
      '<label>Область<select name="region">' + options(regs, p.region) + '</select></label>' +
      '<label>Рядом с<select name="near">' + options(nears, p.near || '') + '</select></label>' +
      '<label>Описание<input name="about" maxlength="300" value="' + esc(p.about || '') + '"></label>' +
      '<label>Жители<input name="species" maxlength="60" value="' + esc(p.species || '') + '"></label>' +
      '<label>Климат<input name="climate" maxlength="120" value="' + esc(p.climate || '') + '"></label>' +
      '<label>Рельеф<input name="terrain" maxlength="120" value="' + esc(p.terrain || '') + '"></label>' +
      '<label>Население<input name="population" maxlength="120" value="' + esc(p.population || '') + '"></label>' +
      '<label>Столица<input name="capital" maxlength="120" value="' + esc(p.capital || '') + '"></label>' +
      '<label>Подробное досье<textarea name="lore" maxlength="1500" rows="4">' + esc(p.lore || '') + '</textarea></label>' +
      '<div class="ai-btns"><button type="submit" class="ok">✓ Сохранить и подтвердить</button>' +
      '<button type="button" class="del">Удалить планету</button></div></form>';
  }
  function bindAiTools(form, p) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, name = f.name.value.trim();
      var data = {id: p.id, name: name, type: f.type.value, region: f.region.value, near: f.near.value, about: f.about.value.trim(), species: f.species.value.trim(),
        climate: f.climate.value.trim(), terrain: f.terrain.value.trim(), population: f.population.value.trim(), capital: f.capital.value.trim(), lore: f.lore.value.trim(), approx: false};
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

  /* ---------- орбита: планета крупным планом, справа — данные, внизу — постройки ----------
     Обновление 103: планета больше не крутится. Открывается «приближением» — экран вырастает из шарика планеты на карте.
     Обновление 104 — экран как у стратегий про галактику: позади виден только край огромной планеты, сверху — флот
     (с обновления 105 — без рамок: модели висят в пространстве, строем, как блокада), посередине — участок поверхности с постройками, справа — сведения,
     внизу — постройки кружками. Наземных войск нет — только постройки. */
  var orbitGlobe = null, orbitPlanet = null, orbitBuilds = [];
  function openOrbit(p, buildIndex) {
    if (!p) return;
    orbitPlanet = p;
    var o = $('orbit'), type = typeOf(p);
    o.hidden = false;
    doc.body.classList.add('in-orbit');
    o.style.setProperty('--atmo', Art ? Art.atmosphere(p.type) : '#9fc4ff');
    var zone = p.zone || (regions[p.region] ? regions[p.region].name : '');
    $('orbitKicker').textContent = zone;
    $('orbitName').textContent = p.name;
    $('orbitSub').textContent = kindName(p);
    var list = newsBy[p.id] || [];
    var nears = p.lanes.map(function (id) { return byId[id]; }).filter(Boolean).sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    var L = loreOf(p);
    $('orbitInfo').innerHTML =
      '<button type="button" class="oi-dossier">📜 Полное досье</button>' +
      '<dl class="oi-facts"><dt>Область</dt><dd>' + esc(zone || '—') + '</dd>' +
      (control[p.id] ? '<dt>Контроль</dt><dd class="c-' + control[p.id] + '">' + esc(CTL_NAME[control[p.id]]) + '</dd>' : '') +
      // Станция, что летает вокруг планеты, — орбитальная верфь (есть у планет с верфью среди построек).
      (featuresOf(p).docks ? '<dt>На орбите</dt><dd>' + (featuresOf(p).docks > 1 ? 'орбитальные верфи — строят и чинят корабли' : 'орбитальная верфь — строит и чинит корабли') + '</dd>' : '') +
      (L.climate ? '<dt>Климат</dt><dd>' + esc(L.climate) + '</dd>' : '') +
      (L.population ? '<dt>Население</dt><dd>' + esc(L.population) + '</dd>' : '') +
      (p.species ? '<dt>Жители</dt><dd>' + esc(p.species) + '</dd>' : '') +
      (nears.length ? '<dt>Гиперпути</dt><dd>' + nears.map(function (q) { return esc(q.name); }).join(', ') + '</dd>' : '') + '</dl>' +
      (p.about ? '<p class="oi-about">' + esc(p.about) + '</p>' : '') +
      (list.length ? '<h3 class="cap">Новости <small>' + list.length + '</small></h3><ul class="news-list">' + list.slice(0, 5).map(function (n) { return newsItem(n, false); }).join('') + '</ul>' : '');
    Array.prototype.forEach.call($('orbitInfo').querySelectorAll('[data-unlink]'), function (b) { b.onclick = function () { unlink(b.getAttribute('data-unlink')); }; });
    $('orbitInfo').querySelector('.oi-dossier').onclick = function () { openDossier(p); };
    orbitTop(p);
    // Постройки внизу: нажмите — снизу появится описание.
    orbitBuilds = buildingsOf(p);
    $('orbitBuildCount').textContent = String(orbitBuilds.length);
    $('orbitBuild').innerHTML = orbitBuilds.map(function (b, i) {
      return '<button type="button" class="ob-item" role="listitem" data-b="' + i + '" aria-pressed="false">' +
        '<span class="ob-icon">' + icon(b.icon, 30) + '<canvas class="ob-model" width="96" height="96" aria-hidden="true"></canvas></span><span class="ob-name">' + esc(b.name) + '</span></button>';
    }).join('') || '<p class="ob-none">Построек нет — дикая планета.</p>';
    // Те же постройки стоят на участке поверхности (метки-голограммы); места — свои у каждой планеты, но всегда одни и те же.
    var spots = buildSpots(p, orbitBuilds.length);
    $('orbitPins').innerHTML = orbitBuilds.map(function (b, i) {
      return '<button type="button" class="og-pin" data-b="' + i + '" tabindex="-1" style="left:' + spots[i][0] + '%;top:' + spots[i][1] + '%" title="' + esc(b.name) + '">' +
        '<span class="og-mark">' + icon(b.icon, 22) + '</span><i class="og-scale"></i></button>';
    }).join('');
    // Обновление 109: модели построек рисуются поверх участка ровно, без перекоса (холст orbitModels): ближние крупнее,
    // дальние мельче, под каждой — мягкая тень. Пока модель считается — видна метка-значок. Метки остаются кнопками.
    orbitModelImgs = [];
    var mpx = (window.devicePixelRatio || 1) > 1.3 ? 256 : 192;
    if (Art && Art.building) orbitBuilds.forEach(function (b, i) {
      Art.building(b.icon, p, mpx, function (img) {
        if (orbitPlanet !== p) return;
        orbitModelImgs[i] = img;
        var pin = $('orbitPins').querySelector('[data-b="' + i + '"]'), item = $('orbitBuild').querySelector('[data-b="' + i + '"]');
        if (pin) pin.classList.add('m-ready');
        var cv = item && item.querySelector('canvas'), c2 = cv && cv.getContext ? cv.getContext('2d') : null;
        if (c2) {
          // В кружке внизу модель крупнее (обрезаем пустые края).
          var k = img.width / 128;
          c2.clearRect(0, 0, cv.width, cv.height); c2.drawImage(img, 12 * k, 12 * k, 104 * k, 104 * k, 0, 0, cv.width, cv.height);
          item.classList.add('m-ready');
        }
        drawOrbitModels();
      });
    });
    pickBuilding(typeof buildIndex === 'number' ? buildIndex : -1);
    zoomFrom(p);
    if (orbitGlobe) { orbitGlobe.destroy(); orbitGlobe = null; }
    var canvas = $('orbitCanvas');
    $('orbitLoad').hidden = false;
    o.classList.toggle('o-obj', !!(Art && Art.kindOf && Art.kindOf(p) !== 'planet'));
    setTimeout(function () { try { $('orbitClose').focus(); } catch (_) { /* нет фокуса */ } }, 30);
    if (!Art) { $('orbitLoad').hidden = true; return; }
    setTimeout(function () {
      if (orbitPlanet !== p || o.hidden) return;
      var small = Math.min(window.innerWidth, window.innerHeight) < 700;
      // Планета огромная и неподвижная: рисуется один раз. Наклон — чтобы в видимой дуге был экватор, а не полюс.
      orbitGlobe = Art.scene(canvas, p, {tex: small ? 640 : 1024, size: small ? 760 : 1280, spin: 0, interactive: false, bare: true,
        yaw: (hashOf(p.id) % 100) / 100, pitch: 0.55});
      orbitGlobe.start();
      if (Art.ground) Art.ground($('orbitGround'), $('orbitRidge'), p, small ? 360 : 520, small ? 220 : 300);
      $('orbitLoad').hidden = true;
      startLife(p);
      drawFleetArt();
    }, 40);
  }
  // Места построек на участке: сетка 3×2 с небольшим сдвигом (по названию планеты), чтобы метки не налезали друг на друга.
  function buildSpots(p, n) {
    var h = hashOf(p.id), cells = n > 8 ? [[14,23],[37,23],[61,23],[84,23],[14,41],[37,41],[61,41],[84,41],[14,59],[37,59],[61,59],[84,59],[14,77],[37,77],[61,77],[84,77]] : [[22, 34], [52, 30], [80, 38], [32, 72], [64, 68], [86, 76], [12, 60], [46, 52]], out = [];
    for (var i = 0; i < n; i++) {
      var c = cells[(i + (h % 3)) % cells.length];
      out.push([c[0] + ((h >> (i + 2)) % 9) - 4, c[1] + ((h >> (i + 5)) % 9) - 4]);
    }
    return out;
  }
  // Модели построек поверх участка. Место и размер берём у самой метки на плите (она стоит в перспективе):
  // невидимая полоска .og-scale шириной 40px показывает, во сколько раз в этом месте всё уменьшено.
  var orbitModelImgs = [], orbitHover = -1;
  function drawOrbitModels() {
    var cv = $('orbitModels'), land = cv && cv.parentNode, c2 = cv && cv.getContext ? cv.getContext('2d') : null;
    if (!c2 || !land || !land.getBoundingClientRect) return;
    var lw = land.offsetWidth || 0, lh = land.offsetHeight || 0, dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.round(lw * dpr), H = Math.round(lh * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    c2.setTransform(1, 0, 0, 1, 0, 0); c2.clearRect(0, 0, W, H);
    var r = land.getBoundingClientRect();
    if (!lw || !r.width) return;
    var zoom = r.width / lw, list = [];
    Array.prototype.forEach.call($('orbitPins').children, function (n) {
      var i = +n.getAttribute('data-b'), img = orbitModelImgs[i], sc = n.querySelector('.og-scale');
      if (!img || !sc) return;
      var sr = sc.getBoundingClientRect();
      list.push({x: (sr.left + sr.width / 2 - r.left) / zoom, y: (sr.top + sr.height / 2 - r.top) / zoom, k: sr.width / zoom / 40, img: img,
        on: n.classList.contains('on') || i === orbitHover});
    });
    list.sort(function (a, b) { return a.y - b.y; });   // дальние — первыми, ближние их перекрывают
    var base = Math.max(60, Math.min(140, lw * 0.21)), foot = Art && Art.buildingFoot || 0.758;
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    c2.imageSmoothingEnabled = true; try { c2.imageSmoothingQuality = 'high'; } catch (_) { /* старые браузеры */ }
    list.forEach(function (m) {
      var S = base * m.k;
      // Тень на земле: вытянутое пятно, чуть вправо (свет — слева сверху).
      c2.save(); c2.translate(m.x + S * 0.05, m.y + S * 0.01); c2.scale(1, 0.38);
      var g = c2.createRadialGradient(0, 0, 0, 0, 0, S * 0.36);
      g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(0.6, 'rgba(0,0,0,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      c2.fillStyle = g; c2.beginPath(); c2.arc(0, 0, S * 0.36, 0, Math.PI * 2); c2.fill(); c2.restore();
      if (m.on) {
        // Выбранная постройка: золотое кольцо на земле и свечение вокруг модели.
        c2.save(); c2.translate(m.x, m.y); c2.scale(1, 0.38);
        var rg = c2.createRadialGradient(0, 0, 0, 0, 0, S * 0.5);
        rg.addColorStop(0, 'rgba(255,200,90,0.35)'); rg.addColorStop(0.8, 'rgba(255,200,90,0.18)'); rg.addColorStop(1, 'rgba(255,200,90,0)');
        c2.fillStyle = rg; c2.beginPath(); c2.arc(0, 0, S * 0.5, 0, Math.PI * 2); c2.fill();
        c2.strokeStyle = 'rgba(20,12,0,0.55)'; c2.lineWidth = 7; c2.beginPath(); c2.arc(0, 0, S * 0.5, 0, Math.PI * 2); c2.stroke();
        c2.strokeStyle = 'rgba(255,214,120,1)'; c2.lineWidth = 3.5; c2.shadowColor = 'rgba(255,190,80,1)'; c2.shadowBlur = 10;
        c2.beginPath(); c2.arc(0, 0, S * 0.5, 0, Math.PI * 2); c2.stroke(); c2.restore();
        c2.save(); c2.shadowColor = 'rgba(255,200,90,0.95)'; c2.shadowBlur = 16;
      }
      c2.drawImage(m.img, m.x - S / 2, m.y - S * foot, S, S);
      if (m.on) { c2.drawImage(m.img, m.x - S / 2, m.y - S * foot, S, S); c2.restore(); }
    });
  }
  $('orbitPins').addEventListener('mouseover', function (e) { var n = e.target.closest('[data-b]'); var i = n ? +n.getAttribute('data-b') : -1; if (i !== orbitHover) { orbitHover = i; drawOrbitModels(); } });
  $('orbitPins').addEventListener('mouseout', function (e) { if (!e.relatedTarget || !$('orbitPins').contains(e.relatedTarget)) { orbitHover = -1; drawOrbitModels(); } });
  function pickBuilding(i) {
    var b = orbitBuilds[i];
    Array.prototype.forEach.call($('orbitBuild').querySelectorAll('[data-b]'), function (n) { n.setAttribute('aria-pressed', String(+n.getAttribute('data-b') === i)); });
    Array.prototype.forEach.call($('orbitPins').children, function (n) { n.classList.toggle('on', +n.getAttribute('data-b') === i); });
    drawOrbitModels();
    $('orbitBuildDesc').innerHTML = b ? '<b>' + esc(b.name) + '.</b> ' + esc(b.text) : (orbitBuilds.length ? 'Нажмите на постройку, чтобы узнать о ней.' : '');
  }
  function onBuildClick(e) {
    var n = e.target.closest('[data-b]'); if (!n) return;
    var i = +n.getAttribute('data-b'), on = $('orbitBuild').querySelector('[data-b="' + i + '"]');
    pickBuilding(on && on.getAttribute('aria-pressed') === 'true' ? -1 : i);
  }
  $('orbitBuild').addEventListener('click', onBuildClick);
  $('orbitPins').addEventListener('click', onBuildClick);
  function closeOrbit() {
    $('orbit').hidden = true;
    doc.body.classList.remove('in-orbit');
    if (orbitGlobe) { orbitGlobe.destroy(); orbitGlobe = null; }
    if (orbitSkyArt) { orbitSkyArt.destroy(); orbitSkyArt = null; }
    stopLife();
    orbitPlanet = null;
  }
  $('orbitClose').onclick = closeOrbit;
  /* «Приближение»: сцена орбиты вырастает из того места, где шарик планеты стоит на карте. */
  function zoomFrom(p) {
    var stage = $('orbitCanvas').parentNode, o = $('orbit');
    var reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    o.classList.remove('zoom-in');
    if (reduced || !p.node || !p.node.getBoundingClientRect || !stage.getBoundingClientRect) return;
    var a = p.node.getBoundingClientRect(), b = stage.getBoundingClientRect();
    if (!b.width || !a.width) return;
    o.style.setProperty('--zx', Math.round(a.left + a.width / 2 - (b.left + b.width / 2)) + 'px');
    o.style.setProperty('--zy', Math.round(a.top + a.height / 2 - (b.top + b.height / 2)) + 'px');
    void o.offsetWidth;
    o.classList.add('zoom-in');
    // Анимация закончилась — класс снимаем, чтобы браузер перерисовал корабли и планету в полную чёткость.
    clearTimeout(zoomFrom.t); zoomFrom.t = setTimeout(function () { o.classList.remove('zoom-in'); drawOrbitModels(); }, 950);
  }


  /* ---------- контроль и флоты (обновление 97): ставят редакторы; контроль точный — Республика, КНС или ничья ---------- */
  var SHIPS = window.VocGalaxyShips || {classes: [], byId: {}, sides: {rep: {name: 'Республика', fleet: 'Флот Республики'}, cis: {name: 'КНС', fleet: 'Флот КНС'}}};
  var control = {}, controlWhy = {}, fleets = [], fleetsBy = {}, edit = null, contestedReady = false;
  // Обновление 101: ещё две стороны — нейтральные миры и хатты с пиратами.
  var CTL_NAME = {rep: 'Республика', cis: 'КНС', neutral: 'Нейтралы', hutt: 'Хатты и пираты', contested: 'Спорная территория · бои ВАР и КНС'};
  var CTL_SIDES = ['rep', 'cis', 'neutral', 'hutt', 'contested'];
  function canEdit(side) { return !!(edit && (side ? edit[side] : (edit.rep || edit.cis))); }
  function setControl(map, list, why) {
    control = {}; controlWhy = {};
    if (map && typeof map === 'object') Object.keys(map).forEach(function (id) { if (CTL_SIDES.indexOf(map[id]) >= 0) control[id] = map[id]; });
    if (why && typeof why === 'object') Object.keys(why).forEach(function (id) { if (typeof why[id] === 'string' && control[id]) controlWhy[id] = why[id]; });
    fleets = (Array.isArray(list) ? list : []).filter(function (f) { return f && (f.side === 'rep' || f.side === 'cis') && f.planet && Array.isArray(f.ships); });
    fleetsBy = {};
    fleets.forEach(function (f) { (fleetsBy[f.planet] = fleetsBy[f.planet] || []).push(f); });
    // Машина времени: живые стороны хранятся отдельно, а на карте — та неделя, что выбрана ползунком.
    liveControl = control; liveWhy = controlWhy;
    if (timeWeek) { control = controlAt(timeNow()); controlWhy = {}; }
    markControl();
  }
  function fleetsOf(p) { return p && fleetsBy[p.id] || []; }
  /* Корабли, которые летают вокруг планеты (обновление 99). Берутся только флоты, которые этой версии карты видны.
     Крупных — до 3 на класс, истребители — одно звено на класс; всего не больше 10 (на телефоне 5).
     Крупные идут первыми: если мест не хватает, остаются они, а не истребители. */
  var FLY_ORDER = {big: 0, ship: 1, small: 2};
  function flyersOf(p, small) {
    var per = {}, out = [];
    fleetsOf(p).forEach(function (f) {
      f.ships.forEach(function (row) {
        var c = SHIPS.byId[row && row[0]], n = Math.max(0, Math.floor(+(row && row[1]) || 0));
        if (!c || !c.img || !n) return;
        var key = f.side + ':' + c.id, cap = c.role === 'small' ? 1 : 3, have = per[key] || 0, add = Math.min(n, cap - have);
        for (var i = 0; i < add; i++) out.push({id: c.id, img: c.img, spin: c.spin || null, role: c.role, side: f.side});
        per[key] = have + Math.max(0, add);
      });
    });
    out.sort(function (a, b) { return FLY_ORDER[a.role] - FLY_ORDER[b.role]; });
    return out.slice(0, small ? 5 : 10);
  }
  var dosShips = null;
  function startShips(canvasId, p, body, small) {
    var c = $(canvasId);
    if (!Art || !Art.flyby || !c) return null;
    var list = flyersOf(p, small);
    c.hidden = !list.length;
    if (!list.length) return null;
    // Холст кораблей в 1.7 раза больше холста планеты (см. map.css): радиус планеты на нём делится на 1.7.
    return Art.flyby(c, {ships: list, body: body / 1.7, seed: p.id, blockade: true});
  }
  /* Маленькие 3D-корабли у планет на общей карте (обновление 103): у каждой планеты с флотом — до трёх крошечных моделей
     (крупные классы первыми, обе стороны, если флоты у обеих). Рисуются на своём холсте поверх карты. */
  var mapShips = null, mapShipsCanvas = null;
  function mapFlyers(p) {
    var seen = {}, out = [];
    fleetsOf(p).forEach(function (f) {
      f.ships.forEach(function (row) {
        var c = SHIPS.byId[row && row[0]];
        if (!c || !c.img || !(+(row && row[1]) > 0) || seen[f.side + c.id]) return;
        seen[f.side + c.id] = 1;
        out.push({id: c.id, img: c.img, spin: c.spin || null, role: c.role, side: f.side});
      });
    });
    out.sort(function (a, b) { return FLY_ORDER[a.role] - FLY_ORDER[b.role]; });
    var rep = out.filter(function (x) { return x.side === 'rep'; }), cis = out.filter(function (x) { return x.side === 'cis'; });
    return rep.length && cis.length ? rep.slice(0, 2).concat(cis.slice(0, 1 + (rep.length < 2 ? 1 : 0))).slice(0, 3) : out.slice(0, 3);
  }
  function mapShipItems() {
    if (doc.body.classList.contains('in-orbit') || doc.body.classList.contains('in-dossier') || doc.body.classList.contains('locked')) return [];
    var s = scale(), m = iconScale(s), out = [];
    planets.forEach(function (p) {
      if (!p.flyers || !p.flyers.length || !p.node || p.node.classList.contains('dim')) return;
      out.push({x: view.tx + p.x * s, y: view.ty + p.y * s, r: radius(p) * m, m: m, ships: p.flyers, seed: (hashOf(p.id) % 628) / 100});
    });
    return out;
  }
  function startMapShips() {
    if (!Art || !Art.galaxyShips || mapShips) return;
    mapShipsCanvas = doc.createElement('canvas');
    mapShipsCanvas.className = 'map-ships'; mapShipsCanvas.setAttribute('aria-hidden', 'true');
    svg.parentNode.insertBefore(mapShipsCanvas, svg.nextSibling);
    mapShips = Art.galaxyShips(mapShipsCanvas, {items: mapShipItems, fx: drawSkyFx});
    if (mapShips.ok) svg.classList.add('ships-on');
  }
  function stopShips(which) {
    if (which === 'dos' && dosShips) { dosShips.destroy(); dosShips = null; }
  }
  function refreshShips() {
    var small = Math.min(window.innerWidth, window.innerHeight) < 700;
    if (orbitPlanet && !$('orbit').hidden && orbitSkyArt) orbitSkyArt.draw();
    if (dosPlanet && dosGlobe && !$('dossier').hidden) { stopShips('dos'); dosShips = startShips('dosShips', dosPlanet, dosGlobe.body || 0.43, small); }
  }
  function markControl() {
    planets.forEach(function (p) {
      if (!p.node) return;
      var c = control[p.id] || '', fl = fleetsOf(p), sides = {};
      fl.forEach(function (f) { sides[f.side] = true; });
      CTL_SIDES.forEach(function (k) { p.node.classList.toggle('ctl-' + k, c === k); });
      p.flyers = mapFlyers(p);
      p.node.classList.toggle('fl-rep', !!sides.rep);
      p.node.classList.toggle('fl-cis', !!sides.cis);
      if (p.miniDot) CTL_SIDES.forEach(function (k) { p.miniDot.classList.toggle('ctl-' + k, c === k); });
    });
    paintTerritory();
  }
  function shipCount(f) { return f.ships.reduce(function (n, s) { return n + (+s[1] || 0); }, 0); }
  // Картинка настоящего корабля (assets/ships), силуэт — только если картинки нет.
  function shipPic(c, side) {
    if (!c.img) return shipSvg(c, side);
    return '<img class="ship-img r-' + esc(c.role) + '" src="' + esc(c.img) + '" alt="" loading="lazy" decoding="async" draggable="false">';
  }
  function shipSvg(c, side) {
    return '<svg class="ship sd-' + esc(side || c.side) + ' r-' + esc(c.role) + '" viewBox="0 0 100 40" aria-hidden="true"><path class="hull" d="' + esc(c.d) + '"/>' +
      (c.x ? '<path class="dt" d="' + esc(c.x) + '"/>' : '') + '</svg>';
  }
  function ctlLine(p) {
    var c = control[p.id];
    // Пока редакция ничего не поставила — строки нет (карта без лишнего).
    return c ? '<p class="p-ctl c-' + c + '"><span>Контроль:</span> <b>' + esc(CTL_NAME[c]) + '</b></p>' : '';
  }
  function ctlButtons(p) {
    if (!canEdit() || !Cloud) return '';
    var c = control[p.id] || '';
    var opts = [['rep', 'Республика'], ['cis', 'КНС'], ['neutral', 'Нейтралы'], ['hutt', 'Хатты']];
    if (contestedReady) opts.push(['contested', '⚔ Спорная']);
    opts.push(['', 'Нет данных']);
    return '<div class="ctl-set" role="group" aria-label="Контроль планеты">' + opts.map(function (o) {
      return '<button type="button" data-ctl="' + o[0] + '" class="c-' + (o[0] || 'free') + '" aria-pressed="' + (c === o[0]) + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  // Панель флота, как на загрузочных экранах: рамка цвета стороны, название, силуэты кораблей с «×N».
  function fleetPanel(f, compact) {
    var side = SHIPS.sides[f.side] || {fleet: 'Флот'};
    var hidden = f.visible !== 'all' ? '<em class="fp-secret" title="Видно только на карте ' + (f.visible === 'cis' ? 'КНС' : 'Республики') + '">скрыт</em>' : '';
    return '<div class="fleet-panel fp-' + esc(f.side) + (compact ? ' compact' : '') + '" data-fleet="' + esc(String(f.id)) + '">' +
      '<div class="fp-ships">' + f.ships.map(function (s) {
        var c = SHIPS.byId[s[0]];
        if (!c) return '';
        var short = (c.name.match(/«([^»]+)»/) || [0, c.name])[1];
        return '<span class="fp-ship" title="' + esc(c.name) + '" data-short="' + esc(short) + '">' + shipPic(c, f.side) + (+s[1] > 1 ? '<b>x' + esc(String(s[1])) + '</b>' : '') + '</span>';
      }).join('') + '</div>' +
      '<p class="fp-name"><span>' + esc(f.name || side.fleet) + '</span>' + hidden +
      (canEdit(f.side) && Cloud ? '<button type="button" class="fp-edit" data-fedit="' + esc(String(f.id)) + '" aria-label="Изменить флот">✎</button>' : '') + '</p>' +
      (f.note && !compact ? '<p class="fp-note">' + esc(f.note) + '</p>' : '') + '</div>';
  }
  function fleetsBlock(p, compact) {
    var list = fleetsOf(p);
    if (!list.length && !(canEdit() && Cloud)) return '';
    return '<h3 class="cap">Флоты' + (list.length ? ' <small>' + list.length + '</small>' : '') + '</h3>' +
      (list.length ? '<div class="fleet-list">' + list.map(function (f) { return fleetPanel(f, compact); }).join('') + '</div>' : '<p class="muted">У планеты флотов нет.</p>') +
      (canEdit() && Cloud ? '<button type="button" class="fleet-add-btn" data-fadd="1">+ Флот у планеты</button>' : '');
  }
  function bindFleets(root, p) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-fedit]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); openFleet(p, b.getAttribute('data-fedit')); };
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-fadd]'), function (b) { b.onclick = function () { openFleet(p, null); }; });
    Array.prototype.forEach.call(root.querySelectorAll('[data-ctl]'), function (b) {
      b.onclick = function () {
        var v = b.getAttribute('data-ctl');
        act('control_set', {planet: p.id, side: v}, v ? 'Контроль: ' + CTL_NAME[v] : 'Сторона снята');
      };
    });
  }

  // Окно редактора флота.
  var fleetDraft = null;
  function openFleet(p, id) {
    if (!canEdit() || !Cloud) return;
    var f = id ? fleets.filter(function (x) { return String(x.id) === String(id); })[0] : null;
    var sides = ['rep', 'cis'].filter(function (s) { return canEdit(s); });
    var side = f ? f.side : (sides.indexOf(SIDE) >= 0 ? SIDE : sides[0]);
    fleetDraft = {id: f ? f.id : null, planet: f ? f.planet : p.id, side: side, counts: {}};
    (f ? f.ships : []).forEach(function (s) { fleetDraft.counts[s[0]] = +s[1] || 0; });
    var form = $('fleetForm');
    $('fleetDlgTitle').textContent = f ? 'Флот: ' + (f.name || SHIPS.sides[f.side].fleet) : 'Новый флот у планеты ' + p.name;
    form.elements.name.value = f ? f.name || '' : '';
    form.elements.note.value = f ? f.note || '' : '';
    $('fleetPlanet').innerHTML = planets.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); })
      .map(function (q) { return '<option value="' + esc(q.id) + '"' + (q.id === fleetDraft.planet ? ' selected' : '') + '>' + esc(q.name) + '</option>'; }).join('');
    $('fleetSides').innerHTML = (f ? [f.side] : sides).map(function (s) {
      return '<button type="button" data-fside="' + s + '" class="fs-' + s + '" aria-pressed="' + (s === side) + '">' + esc(SHIPS.sides[s].fleet) + '</button>';
    }).join('');
    $('fleetDelete').hidden = !f;
    var cr = $('fleetCredit');
    if (cr && SHIPS.credit) { cr.textContent = SHIPS.credit.text; cr.href = SHIPS.credit.url; }
    renderFleetForm(f ? f.visible : 'all');
    $('fleetDlg').hidden = false;
    doc.body.classList.add('in-fleet');
    setTimeout(function () { try { form.elements.name.focus(); } catch (_) { /* нет фокуса */ } }, 30);
  }
  function renderFleetForm(visible) {
    var side = fleetDraft.side;
    $('fleetVisible').innerHTML = options([['all', 'Обе версии карты'], [side, 'Только карта ' + (side === 'cis' ? 'КНС' : 'Республики') + ' (противник не видит)']],
      visible === side ? side : 'all');
    $('fleetShips').innerHTML = SHIPS.classes.filter(function (c) { return c.side === side; }).map(function (c) {
      var n = fleetDraft.counts[c.id] || 0;
      return '<div class="fd-ship' + (n ? ' on' : '') + '">' + shipPic(c, side) + '<span class="fd-name">' + esc(c.name) + '</span>' +
        '<span class="fd-count"><button type="button" data-dec="' + c.id + '" aria-label="Меньше">−</button><b>' + n + '</b>' +
        '<button type="button" data-inc="' + c.id + '" aria-label="Больше">+</button></span></div>';
    }).join('');
  }
  function closeFleet() { $('fleetDlg').hidden = true; doc.body.classList.remove('in-fleet'); fleetDraft = null; }
  $('fleetClose').onclick = closeFleet;
  $('fleetSides').addEventListener('click', function (e) {
    var b = e.target.closest('[data-fside]'); if (!b || !fleetDraft || fleetDraft.id) return;
    fleetDraft.side = b.getAttribute('data-fside'); fleetDraft.counts = {};
    Array.prototype.forEach.call($('fleetSides').children, function (n) { n.setAttribute('aria-pressed', String(n === b)); });
    renderFleetForm('all');
  });
  $('fleetShips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-inc],[data-dec]'); if (!b || !fleetDraft) return;
    var id = b.getAttribute('data-inc') || b.getAttribute('data-dec'), d = b.hasAttribute('data-inc') ? 1 : -1;
    fleetDraft.counts[id] = Math.max(0, Math.min(999, (fleetDraft.counts[id] || 0) + d));
    var row = b.closest('.fd-ship');
    row.querySelector('b').textContent = String(fleetDraft.counts[id]);
    row.classList.toggle('on', fleetDraft.counts[id] > 0);
  });
  $('fleetForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!fleetDraft) return;
    var f = this.elements, d = fleetDraft;
    var ships = SHIPS.classes.filter(function (c) { return c.side === d.side && d.counts[c.id] > 0; }).map(function (c) { return [c.id, d.counts[c.id]]; });
    if (!ships.length) { toast('Добавьте хотя бы один корабль (кнопка +).', true); return; }
    var data = {name: f.name.value.trim(), note: f.note.value.trim(), visible: f.visible.value, ships: ships, planet: f.planet.value};
    var go = d.id ? act('fleet_update', Object.assign({id: d.id}, data), 'Флот сохранён') : act('fleet_add', Object.assign({side: d.side}, data), 'Флот добавлен');
    go.then(function (ok) { if (ok) closeFleet(); });
  });
  $('fleetDelete').onclick = function () {
    if (!fleetDraft || !fleetDraft.id || !window.confirm('Удалить этот флот?')) return;
    act('fleet_delete', {id: fleetDraft.id}, 'Флот удалён').then(function (ok) { if (ok) closeFleet(); });
  };
  // Не планета, а объект: станция, астероиды, скопление… — так и подписываем.
  var KIND_NAME = {station: 'Космическая станция', asteroids: 'Поле астероидов', ring: 'Кольцо-станция', wheel: 'Станция-казино', maw: 'Скопление чёрных дыр'};
  function kindName(p) { var k = Art && Art.kind ? Art.kind(p) : 'planet'; return KIND_NAME[k] || typeOf(p).name; }
  // Окрестности планеты для «сцены»: орбитальные доки у миров с верфями.
  function featuresOf(p) { return {docks: buildingsOf(p).filter(function (b) { return b.icon === 'shipyard'; }).length}; }
  function orbitTop(p) {
    var list = fleetsOf(p), c = control[p.id];
    $('orbitCtl').className = 'orbit-ctl' + (c ? ' c-' + c : '');
    $('orbitCtl').textContent = c ? 'Контроль: ' + CTL_NAME[c] : '';
    $('orbitCtl').hidden = !c;
    // Обновление 105: рамок нет — корабли висят над планетой (холст orbitSky), под ними — подписи флотов:
    // Республика слева, КНС справа. У редактора — кнопка «+ Флот».
    var ed = canEdit() && Cloud, sides = ['rep', 'cis'].map(function (sd) {
      var mine = list.filter(function (f) { return f.side === sd; });
      return mine.length ? '<div class="fl-side fl-' + sd + '">' + mine.map(function (f) { return fleetPanel(f, true); }).join('') + '</div>' : '';
    });
    $('orbitFleets').innerHTML = (sides[0] || '<span class="fl-gap"></span>') +
      (!list.length ? '<p class="fl-none">У планеты флотов нет — орбита свободна.</p>' : '') +
      (ed && list.length < 8 ? '<button type="button" class="fleet-add-mini" data-fadd="1" aria-label="Добавить флот">+ Флот</button>' : '') +
      (sides[1] || '<span class="fl-gap"></span>');
    bindFleets($('orbitFleets'), p);
    // Станция-верфь — висит справа сверху (если среди построек есть верфь).
    var docks = featuresOf(p).docks;
    $('orbitDock').hidden = !docks;
    $('orbitDock').innerHTML = docks ? '<i class="od-st" aria-hidden="true"></i><canvas class="od-cv" width="240" height="240" aria-hidden="true"></canvas><span>' + (docks > 1 ? 'Верфи ×' + docks : 'Верфь') + '</span>' : '';
    $('orbitDock').classList.remove('ready');
    // Обновление 108: объёмный док с кораблём внутри вместо картинки станции.
    if (docks && Art && Art.yard) Art.yard(0, 240, function (img) {
      if (orbitPlanet !== p) return;
      var cv = $('orbitDock').querySelector('canvas'), c2 = cv && cv.getContext ? cv.getContext('2d') : null;
      if (!c2) return;
      c2.clearRect(0, 0, 240, 240); c2.drawImage(img, 0, 0);
      $('orbitDock').classList.add('ready');
    });
    if (orbitGlobe) drawFleetArt();
  }
  // Корабли над планетой: по каждой стороне — до 4 крупных и до 4 кораблей поменьше (не больше 2 одного класса) и до 3 звеньев истребителей.
  var ART_CAP = {big: 4, ship: 4, small: 3}, ART_PER = {big: 2, ship: 2, small: 1}, orbitSkyArt = null;
  function drawFleetArt() {
    if (orbitSkyArt) { orbitSkyArt.destroy(); orbitSkyArt = null; }
    if (!Art || !Art.skyFleet || !orbitPlanet) return;
    var list = fleetsOf(orbitPlanet), groups = ['rep', 'cis'].map(function (sd) {
      var have = {big: 0, ship: 0, small: 0}, ships = [];
      list.forEach(function (f) {
        if (f.side !== sd) return;
        f.ships.forEach(function (row) {
          var k = SHIPS.byId[row[0]];
          if (!k || !k.img) return;
          var n = Math.min(ART_CAP[k.role] - have[k.role], Math.max(0, Math.floor(+row[1] || 0)), ART_PER[k.role] || 1);
          for (var i = 0; i < n; i++) ships.push({img: k.img, spin: k.spin || null, role: k.role});
          have[k.role] += Math.max(0, n);
        });
      });
      return {side: sd, ships: ships};
    }).filter(function (g) { return g.ships.length; });
    if (!groups.length) { var sc = $('orbitSky'), sx = sc && sc.getContext ? sc.getContext('2d') : null; if (sx) sx.clearRect(0, 0, sc.width, sc.height); return; }
    orbitSkyArt = Art.skyFleet($('orbitSky'), groups, {right: featuresOf(orbitPlanet).docks ? 0.12 : 0});
  }

  /* ---------- досье планеты (как загрузочный экран): большой рассказ, климат, население, постройки, карты ---------- */
  var LORE = window.VocGalaxyLore || {};
  // Подробные сведения: из map-lore.js у планет карты; у добавленных планет — «Подробное досье» владельца или описание.
  function loreOf(p) {
    var l = LORE[p.id];
    if (Array.isArray(l)) return {text: l[0] || '', climate: l[1] || '', terrain: l[2] || '', population: l[3] || '', capital: l[4] || ''};
    return {text: p.lore || p.about || '', climate: p.climate || '', terrain: p.terrain || '', population: p.population || '', capital: p.capital || ''};
  }
  function paragraphs(text) {
    return String(text || '').split(/\n\s*\n/).map(function (t) { return t.trim(); }).filter(Boolean)
      .map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') || '<p class="muted">Подробных сведений об этой системе пока нет.</p>';
  }
  var dosGlobe = null, dosPlanet = null, dosTimer = 0;
  function openDossier(p, toForm) {
    if (!p) return;
    dosPlanet = p;
    var box = $('dossier'), type = typeOf(p), L = loreOf(p);
    var zone = p.zone || (regions[p.region] ? regions[p.region].name : '');
    var nears = p.lanes.map(function (id) { return byId[id]; }).filter(Boolean).sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    box.hidden = false;
    doc.body.classList.add('in-dossier');
    box.style.setProperty('--atmo', Art ? Art.atmosphere(p.type) : '#9fc4ff');
    $('dosKicker').textContent = zone;
    $('dosName').textContent = p.name;
    $('dosSub').textContent = kindName(p);
    $('dosText').innerHTML = paragraphs(L.text);
    var facts = [['Область', zone], ['Контроль', control[p.id] ? CTL_NAME[control[p.id]] : ''], ['Климат', L.climate], ['Рельеф', L.terrain], ['Население', L.population], ['Столица', L.capital],
      ['Жители', p.species], ['Гиперпути', nears.map(function (q) { return q.name; }).join(', ')], ['Новости', (newsBy[p.id] || []).length ? String((newsBy[p.id] || []).length) + ' за 30 дней' : '']];
    $('dosFacts').innerHTML = facts.filter(function (f) { return f[1]; }).map(function (f) {
      return '<div><dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd></div>';
    }).join('');
    renderDossierMore();
    // Полоса «загрузки» — как на загрузочном экране; один раз, без постоянной анимации.
    var bar = $('dosBar');
    bar.style.transition = 'none'; bar.style.width = '0%';
    void bar.offsetWidth;
    bar.style.transition = ''; bar.style.width = '100%';
    $('dosLoadText').textContent = 'Загрузка данных о системе…';
    clearTimeout(dosTimer);
    dosTimer = setTimeout(function () { if (dosPlanet === p) $('dosLoadText').textContent = 'Данные о системе получены'; }, 1300);
    if (dosGlobe) { dosGlobe.destroy(); dosGlobe = null; }
    stopShips('dos'); if ($('dosShips')) $('dosShips').hidden = true;
    var main = box.querySelector('.dos-main');
    main.scrollTop = 0;
    if (Art) setTimeout(function () {
      if (dosPlanet !== p || box.hidden) return;
      // Неподвижный большой шар — без постоянной анимации (сайт не подвисает).
      var small = Math.min(window.innerWidth, window.innerHeight) < 700;
      dosGlobe = Art.scene($('dosCanvas'), p, {tex: small ? 384 : 640, size: small ? 300 : 520, spin: 0, interactive: false, parked: true, yaw: (hashOf(p.id) % 100) / 100, features: featuresOf(p)});
      stopShips('dos');
      dosShips = startShips('dosShips', p, dosGlobe.body || 0.43, small);
    }, 30);
    setTimeout(function () {
      var form = toForm && box.querySelector('.map-add');
      if (form) { try { form.scrollIntoView({block: 'center'}); form.querySelector('input').focus(); } catch (_) { /* не важно */ } }
      else { try { $('dosClose').focus(); } catch (_) { /* нет фокуса */ } }
    }, 40);
  }
  function dosForm() {
    var f = !$('dossier').hidden && $('dossier').querySelector('.map-add');
    return !!(f && (f.elements.url.value || (f.elements.files.files && f.elements.files.files.length) || f.elements.title.value));
  }
  function renderDossierMore() {
    var p = dosPlanet; if (!p) return;
    var builds = buildingsOf(p), list = newsBy[p.id] || [], ms = mapsOf(p);
    var more = $('dosMore');
    more.innerHTML =
      '<h3 class="cap">Постройки <small>' + builds.length + '</small></h3><ul class="dos-builds">' + builds.map(function (b) {
        return '<li>' + icon(b.icon, 22) + '<div><b>' + esc(b.name) + '</b><span>' + esc(b.text) + '</span></div></li>';
      }).join('') + '</ul>' +
      fleetsBlock(p, false) +
      '<h3 class="cap">Карты и схемы' + (ms.length ? ' <small>' + ms.length + '</small>' : '') + '</h3>' +
      (ms.length ? thumbs(p) : '<p class="muted">' + (isOwner ? 'Карт пока нет — добавьте фото ниже.' : 'Карт и схем этой системы пока нет.') + '</p>') +
      (isOwner && Cloud ? mapForm() : '') +
      (list.length ? '<h3 class="cap">Новости <small>' + list.length + '</small></h3><ul class="news-list">' + list.slice(0, 4).map(function (n) { return newsItem(n, false); }).join('') + '</ul>' : '');
    bindThumbs(more, p);
    bindFleets(more, p);
    Array.prototype.forEach.call(more.querySelectorAll('[data-unlink]'), function (b) { b.onclick = function () { unlink(b.getAttribute('data-unlink')); }; });
    var form = more.querySelector('.map-add');
    if (form) bindMapForm(form, p);
  }
  function closeDossier() {
    $('dossier').hidden = true;
    doc.body.classList.remove('in-dossier');
    if (dosGlobe) { dosGlobe.destroy(); dosGlobe = null; }
    stopShips('dos');
    clearTimeout(dosTimer);
    dosPlanet = null;
  }
  $('dosClose').onclick = closeDossier;
  $('dosOrbit').onclick = function () { var p = dosPlanet; closeDossier(); openOrbit(p); };

  /* ---------- карты и схемы планет (фото): военные объекты, базы, города ---------- */
  var maps = [], mapsBy = {};
  var MAP_SIDES = [['all', 'Обе версии карты'], ['rep', 'Только карта Республики'], ['cis', 'Только карта КНС']];
  function setMaps(list) {
    maps = (Array.isArray(list) ? list : []).filter(function (m) { return m && safeImg(m.url) && m.planet; });
    mapsBy = {};
    maps.forEach(function (m) { (mapsBy[m.planet] = mapsBy[m.planet] || []).push(m); });
  }
  function mapsOf(p) { return p && mapsBy[p.id] || []; }
  function thumbs(p) {
    var list = mapsOf(p);
    if (!list.length) return '';
    return '<div class="map-thumbs">' + list.map(function (m, i) {
      return '<button type="button" class="map-thumb" data-map="' + i + '" title="' + esc(m.title || 'Карта') + '">' +
        '<img src="' + esc(safeImg(m.url)) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' +
        '<span>' + esc(m.title || 'Карта ' + (i + 1)) + '</span>' +
        (isOwner && m.side !== 'all' ? '<em>' + (m.side === 'cis' ? 'только КНС' : 'только Респ.') + '</em>' : '') + '</button>';
    }).join('') + '</div>';
  }
  function bindThumbs(root, p) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-map]'), function (b) {
      b.onclick = function () { openViewer(p, +b.getAttribute('data-map')); };
    });
  }
  function mapForm() {
    return '<form class="ai-tools map-add"><h3 class="cap">Добавить карту или схему <small>видите только вы</small></h3>' +
      '<label>Фото — можно сразу несколько<input type="file" name="files" accept="image/jpeg,image/png,image/webp" multiple></label>' +
      '<label>или ссылка на картинку<input name="url" type="url" inputmode="url" placeholder="https://…"></label>' +
      '<label>Название<input name="title" maxlength="80" placeholder="Например: Оборона космопорта"></label>' +
      '<label>Пояснение<input name="note" maxlength="500" placeholder="Что отмечено на карте"></label>' +
      '<label>Кто видит<select name="side">' + options(MAP_SIDES, 'all') + '</select></label>' +
      '<div class="ai-btns"><button type="submit" class="ok">⇪ Добавить</button></div><p class="map-progress" aria-live="polite" hidden></p></form>';
  }
  function bindMapForm(form, p) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!Cloud || busy) return;
      var f = form.elements, files = Array.prototype.slice.call(f.files.files || []), url = f.url.value.trim();
      var title = f.title.value.trim(), note = f.note.value.trim(), side = f.side.value;
      if (!files.length && !url) { toast('Выберите фото или вставьте ссылку на картинку.', true); return; }
      if (!files.length && !/^https:\/\/[^\s"'<>]{1,2000}$/.test(url)) { toast(Cloud.message(new Error('GALAXY_BAD_IMAGE')), true); return; }
      var jobs = files.length ? files : [null], added = 0, prog = form.querySelector('.map-progress');
      busy = true; doc.body.classList.add('busy');
      var chain = Promise.resolve();
      jobs.forEach(function (file, i) {
        chain = chain.then(function () {
          prog.hidden = false;
          prog.textContent = file ? 'Загружаем фото ' + (i + 1) + ' из ' + jobs.length + '…' : 'Сохраняем…';
          return (file ? Cloud.upload(file) : Promise.resolve(url)).then(function (link) {
            var name = title ? (jobs.length > 1 ? title + ' (' + (i + 1) + ')' : title) : (file ? String(file.name || '').replace(/\.[^.]+$/, '').slice(0, 80) : '');
            return Cloud.call('map_add', {planet: p.id, url: link, title: name, note: note, side: side});
          }).then(function () { added++; });
        });
      });
      chain.then(function () { toast(added === 1 ? 'Карта добавлена' : 'Добавлено карт: ' + added); },
        function (error) { toast((added ? 'Добавлено: ' + added + '. ' : '') + Cloud.message(error), true); })
        .then(function () { busy = false; doc.body.classList.remove('busy'); return refresh(); })
        .catch(function () { /* обновится позже */ });
    });
  }

  // Просмотр карты на весь экран: колёсико / два пальца — зум, перетаскивание — сдвиг, стрелки — соседние карты.
  var vw = {planet: null, list: [], i: 0, id: null, k: 1, x: 0, y: 0}, vwPointers = {};
  function openViewer(p, i) {
    var list = mapsOf(p);
    if (!list.length) return;
    vw.planet = p; vw.list = list; vw.i = Math.max(0, Math.min(list.length - 1, i || 0));
    $('viewer').hidden = false;
    doc.body.classList.add('in-viewer');
    showMap();
    setTimeout(function () { try { $('vwClose').focus(); } catch (_) { /* нет фокуса */ } }, 30);
  }
  function closeViewer() {
    $('viewer').hidden = true;
    doc.body.classList.remove('in-viewer');
    $('vwImg').removeAttribute('src');
    vwPointers = {};
  }
  function showMap() {
    var m = vw.list[vw.i];
    if (!m) { closeViewer(); return; }
    vw.id = m.id;
    var img = $('vwImg');
    img.src = safeImg(m.url);
    img.alt = m.title || 'Карта';
    $('vwTitle').textContent = m.title || 'Карта ' + (vw.i + 1);
    $('vwCount').textContent = vw.planet.name + (vw.list.length > 1 ? ' · ' + (vw.i + 1) + ' из ' + vw.list.length : '');
    $('vwPrev').hidden = $('vwNext').hidden = vw.list.length < 2;
    var info = $('vwInfo');
    info.innerHTML = (m.note ? '<p class="vw-note">' + esc(m.note) + '</p>' : '') + (isOwner && Cloud ? viewerTools(m) : '');
    info.hidden = !info.innerHTML;
    var form = info.querySelector('.vw-edit');
    if (form) bindViewerTools(form, m);
    fitMap();
  }
  function syncViewer() {
    vw.list = mapsOf(vw.planet);
    var at = -1;
    vw.list.forEach(function (m, i) { if (m.id === vw.id) at = i; });
    if (!vw.list.length) { closeViewer(); return; }
    vw.i = at >= 0 ? at : Math.min(vw.i, vw.list.length - 1);
    showMap();
  }
  function viewerTools(m) {
    return '<form class="vw-edit"><input name="title" maxlength="80" value="' + esc(m.title || '') + '" placeholder="Название" aria-label="Название">' +
      '<input name="note" maxlength="500" value="' + esc(m.note || '') + '" placeholder="Пояснение" aria-label="Пояснение">' +
      '<select name="side" aria-label="Кто видит">' + options(MAP_SIDES, m.side || 'all') + '</select>' +
      '<button type="submit" class="ok">✓ Сохранить</button><button type="button" class="del">Удалить</button></form>';
  }
  function bindViewerTools(form, m) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements;
      act('map_update', {id: m.id, title: f.title.value.trim(), note: f.note.value.trim(), side: f.side.value}, 'Сохранено');
    });
    form.querySelector('.del').onclick = function () {
      if (!window.confirm('Удалить эту карту?')) return;
      act('map_delete', {id: m.id}, 'Карта удалена');
    };
  }
  function applyMap() { $('vwImg').style.transform = 'translate(' + vw.x.toFixed(1) + 'px,' + vw.y.toFixed(1) + 'px) scale(' + vw.k.toFixed(3) + ')'; }
  function fitMap() { vw.k = 1; vw.x = 0; vw.y = 0; applyMap(); }
  function zoomMap(f, cx, cy) {
    var r = $('vwStage').getBoundingClientRect();
    var px = (cx == null ? r.left + r.width / 2 : cx) - (r.left + r.width / 2), py = (cy == null ? r.top + r.height / 2 : cy) - (r.top + r.height / 2);
    var k = Math.max(1, Math.min(8, vw.k * f)), q = k / vw.k;
    vw.x = px - (px - vw.x) * q; vw.y = py - (py - vw.y) * q; vw.k = k;
    if (k === 1) { vw.x = 0; vw.y = 0; }
    applyMap();
  }
  function stepMap(d) { if (vw.list.length < 2) return; vw.i = (vw.i + d + vw.list.length) % vw.list.length; showMap(); }
  var stage = $('vwStage');
  stage.addEventListener('wheel', function (e) { e.preventDefault(); zoomMap(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY); }, {passive: false});
  stage.addEventListener('dblclick', function (e) { if (vw.k > 1) fitMap(); else zoomMap(2.5, e.clientX, e.clientY); });
  stage.addEventListener('pointerdown', function (e) {
    vwPointers[e.pointerId] = {x: e.clientX, y: e.clientY};
    try { stage.setPointerCapture(e.pointerId); } catch (_) { /* не важно */ }
  });
  stage.addEventListener('pointermove', function (e) {
    var p = vwPointers[e.pointerId]; if (!p) return;
    var ids = Object.keys(vwPointers);
    if (ids.length === 1) { vw.x += e.clientX - p.x; vw.y += e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; applyMap(); return; }
    var o = vwPointers[ids[0] == e.pointerId ? ids[1] : ids[0]];
    var before = Math.hypot(p.x - o.x, p.y - o.y) || 1;
    p.x = e.clientX; p.y = e.clientY;
    var after = Math.hypot(p.x - o.x, p.y - o.y) || 1;
    zoomMap(after / before, (p.x + o.x) / 2, (p.y + o.y) / 2);
  });
  function dropPointer(e) { delete vwPointers[e.pointerId]; }
  stage.addEventListener('pointerup', dropPointer);
  stage.addEventListener('pointercancel', dropPointer);
  $('vwClose').onclick = closeViewer;
  $('vwIn').onclick = function () { zoomMap(1.3); };
  $('vwOut').onclick = function () { zoomMap(1 / 1.3); };
  $('vwFit').onclick = fitMap;
  $('vwPrev').onclick = function () { stepMap(-1); };
  $('vwNext').onclick = function () { stepMap(1); };
  $('viewer').addEventListener('keydown', function (e) {
    if (e.target.closest && e.target.closest('input,select,textarea')) return;
    if (e.key === 'ArrowLeft') stepMap(-1);
    else if (e.key === 'ArrowRight') stepMap(1);
    else if (e.key === '+' || e.key === '=') zoomMap(1.3);
    else if (e.key === '-') zoomMap(1 / 1.3);
  });

  /* ---------- новости на карте ---------- */
  function setNews(list) {
    // У каждой версии карты свои новости: Республика — «Голос Корусанта», КНС — «Вестник» (обновление 97). Свежие выше.
    news = (Array.isArray(list) ? list : []).filter(function (n) { return n && byId[n.planet] && n.title && n.site === OWN_SITE; })
      .map(function (n) { return byId[n.planet].id === n.planet ? n : Object.assign({}, n, {planet: byId[n.planet].id}); })
      .sort(function (a, b) { return b.at - a.at; });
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
    var tab = doc.querySelector('[data-jump="newsSection"]');
    if (tab) tab.hidden = box.hidden;
    $('newsCount').textContent = fresh.length ? fresh.length + ' за 3 дня' : '';
    $('newsList').innerHTML = show.map(function (n) { return newsItem(n, true); }).join('');
    renderView();
  }
  $('newsList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-go]');
    if (b) { closeSide(); select(b.getAttribute('data-go'), true); }
  });

  /* ---------- сводка сверху ---------- */
  /* Неделя года по настоящему календарю (ISO: неделя с понедельника, первая — та, где первый четверг января).
     После последней недели (52-й или 53-й) счёт начинается заново — на первой неделе вместо полосок «Новый год». */
  function week(now) {
    var d = new Date(now || Date.now());
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day + 3);                       // четверг этой недели решает, чей это год
    var year = d.getFullYear(), first = new Date(year, 0, 4);
    var n = 1 + Math.round(((d - first) / 864e5 - 3 + ((first.getDay() + 6) % 7)) / 7);
    // Сколько недель в году: 53, если 1 января или (в високосный) 2 января — четверг.
    var jan1 = new Date(year, 0, 1).getDay(), leap = new Date(year, 1, 29).getMonth() === 1;
    var total = jan1 === 4 || (leap && jan1 === 3) ? 53 : 52;
    return {n: n, year: year, total: total};
  }
  var shownWeek = '';
  function renderStats() {
    var w = week(), bars = '';
    shownWeek = w.year + ':' + w.n;
    // Полоски — сколько года уже прошло (8 делений).
    var filled = Math.max(1, Math.round(w.n / w.total * 8));
    for (var b = 0; b < 8; b++) bars += '<i' + (b < filled ? ' class="on"' : '') + '></i>';
    var lanes = laneNodes.length;
    $('stats').innerHTML =
      '<span class="st st-week' + (w.n === 1 ? ' new-year' : '') + '" title="Неделя ' + w.n + ' из ' + w.total + ' · ' + w.year + ' год">НЕДЕЛЯ: <b>' + w.n + '</b>' +
      '<span class="st-year">· ' + w.year + '</span>' +
      (w.n === 1 ? '<span class="ny">новый год</span>' : '<span class="bars" aria-hidden="true">' + bars + '</span>') + '</span>' +
      '<span class="st st-sys" title="Систем на карте">🪐 <b>' + planets.length + '</b> систем</span>' +
      '<span class="st st-news" title="Новостей за 3 дня">📰 <b>' + freshCount() + '</b> новостей</span>' +
      '<span class="st st-lanes" title="Гиперпутей">⇄ <b>' + lanes + '</b> гиперпутей</span>';
  }
  // Неделя сменилась, пока карта открыта (в полночь на понедельник) — сводка обновится сама.
  setInterval(function () { var w = week(); if (w.year + ':' + w.n !== shownWeek) renderStats(); }, 60000);

  /* ---------- фильтры ---------- */
  function renderView() {
    var withNews = planets.filter(function (p) { return (newsBy[p.id] || []).length; }).length;
    var chips = [['all', 'Все системы', planets.length], ['news', '📰 С новостями', withNews], ['major', 'Крупные системы', planets.filter(function (p) { return p.major || p.capital; }).length],
      ['rep', 'Республика', planets.filter(function (p) { return control[p.id] === 'rep'; }).length],
      ['cis', 'КНС', planets.filter(function (p) { return control[p.id] === 'cis'; }).length],
      ['neutral', 'Нейтралы', planets.filter(function (p) { return control[p.id] === 'neutral'; }).length],
      ['hutt', 'Хатты и пираты', planets.filter(function (p) { return control[p.id] === 'hutt'; }).length],
      ['contested', '⚔ Спорные', planets.filter(function (p) { return control[p.id] === 'contested'; }).length],
      ['free', 'Без стороны', planets.filter(function (p) { return !control[p.id]; }).length],
      ['fleets', '⚔ С флотами', planets.filter(function (p) { return fleetsOf(p).length; }).length]];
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
      var v = filters.show;
      var show = v === 'all' || (v === 'news' ? (newsBy[p.id] || []).length > 0 : CTL_SIDES.indexOf(v) >= 0 ? control[p.id] === v :
        v === 'free' ? !control[p.id] : v === 'fleets' ? fleetsOf(p).length > 0 : !!(p.major || p.capital));
      var ok = show && (!anyType || filters.types[p.type]) && (!filters.region || p.region === filters.region);
      p.node.classList.toggle('dim', !ok);
      p.node.classList.toggle('hl', ok && any);
      if (p.miniDot) p.miniDot.classList.toggle('dim', !ok);
    });
    layoutLabels();
  }

  /* ---------- поиск ---------- */
  var search = $('search'), results = $('searchResults');
  function keys(p) { return [p.name].concat(p.aliases || []).filter(Boolean).map(norm); }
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
        esc(p.name) + '<small>' + esc(p.zone || (regions[p.region] || {}).name || '') + '</small></button>';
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
  /* Обновление 101: меню удобнее. Крестик в шапке, закрывается по Escape и по нажатию мимо (на телефоне — по затемнению
     и смахиванием вниз). На телефоне меню выезжает снизу шторкой; сверху — быстрые переходы к разделам. */
  var side = $('side'), sideToggle = $('sideToggle'), sideBack = $('sideBack');
  function openSide() {
    side.classList.add('open'); sideToggle.setAttribute('aria-expanded', 'true');
    if (sideBack) sideBack.hidden = false;
    doc.body.classList.add('side-open');
  }
  function closeSide() {
    side.classList.remove('open'); sideToggle.setAttribute('aria-expanded', 'false');
    if (sideBack) sideBack.hidden = true;
    doc.body.classList.remove('side-open');
  }
  sideToggle.onclick = function () { if (side.classList.contains('open')) closeSide(); else openSide(); };
  if ($('sideClose')) $('sideClose').onclick = closeSide;
  if (sideBack) sideBack.onclick = closeSide;
  side.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-jump]');
    if (!b) return;
    var t = $(b.getAttribute('data-jump'));
    if (t && !t.hidden && t.scrollIntoView) t.scrollIntoView({block: 'start', behavior: 'smooth'});
  });
  var sideY = null, sideHead = side.querySelector('.side-head');
  if (sideHead) {
    sideHead.addEventListener('touchstart', function (e) { sideY = e.touches && e.touches[0] ? e.touches[0].clientY : null; }, {passive: true});
    sideHead.addEventListener('touchmove', function (e) {
      if (sideY != null && e.touches && e.touches[0] && e.touches[0].clientY - sideY > 50) { sideY = null; closeSide(); }
    }, {passive: true});
  }

  /* ---------- бегущая строка: только новости своей стороны (обновление 110) ----------
     Республика — новости «Голоса Корусанта», КНС — «Вестника». Никаких заготовленных фраз; пока новостей нет —
     одна строка «ждём сводки». */
  function renderTicker() {
    var items = news.slice(0, 20).map(function (n) { return [byId[n.planet].name.toUpperCase(), n.title]; });
    if (!items.length) items = [[SIDE === 'cis' ? 'СВОБОДНЫЙ ГОЛОНЕТ' : 'ХОЛОНЕТ', 'Свежих новостей с планет пока нет — ждём сводки.']];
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
    var log = (st.log || []).slice(0, 6).map(function (l) {
      return '<li><small>' + esc(ago(l.at)) + '</small> ' + esc(l.detail || l.result) + (l.title ? ' — «' + esc(l.title) + '»' : '') + '</li>';
    }).join('');
    box.innerHTML = '<h2 class="cap">⚙ Связь с новостями <small>видите только вы</small></h2>' +
      '<p class="hint">ИИ: в очереди ' + (st.queue || 0) + ', сегодня ' + (st.today || 0) + ' из ' + (s.dailyLimit || 0) +
      (st.lastRun ? ' · был ' + esc(ago(st.lastRun)) : ' · ещё не запускался') + '</p>' +
      // Обновление 101: ИИ читает военные сводки — кто захватил или освободил планету, куда пришёл флот.
      '<p class="hint">Сводки о захватах: в очереди ' + (st.war || 0) + ', сегодня ' + (st.warToday || 0) + ' из ' + (s.dailyLimit || 0) +
      ' · что поменялось и по какой новости — в журнале ниже</p>' +
      (st.lastError ? '<p class="warn">⚠ ' + esc(st.lastError) + '</p>' : '') +
      row('voc', 'Новости «Голоса Корусанта»') + row('cis', 'Новости «Вестника КНС»') +
      row('ai', 'ИИ: угадать планету и добавить новую', 'новую — только если мир прямо назван в новости') +
      row('open', 'Карта открыта всем по ссылке', 'map.html — Республика, map-cis.html — КНС; выключите — увидите только вы') +
      '<div class="own-btns"><button type="button" data-own="discover">✦ Найти новые планеты в новостях</button>' +
      '<button type="button" data-own="add">+ Добавить планету</button></div>' +
      (addOpen ? addForm() : '') +
      // Найти конкретную планету в новостях (например, Форулон): ИИ перечитает новости, где она названа, и добавит её с досье.
      '<form class="probe" autocomplete="off"><label>🔎 Найти планету в новостях<small>напишите название — ИИ перечитает до 5 новостей, где оно встречается, и добавит планету с досье</small>' +
      '<span class="probe-row"><input name="name" maxlength="40" required placeholder="Например: Форулон"><button type="submit">Найти</button></span></label>' +
      (probeResult ? probeResult : '') + '</form>' +
      '<div class="own-btns"><button type="button" data-own="rescan">↻ Проверить новости заново</button>' +
      '<button type="button" data-own="logout">Выйти</button></div>' +
      (log ? '<ul class="own-log">' + log + '</ul>' : '') + devBridge(s);
  }
  /* Связь с разработчиком. Обновление 103: заявки — прямо на сайте, без GitHub. Владелец пишет заявку здесь, она хранится
     в базе карты со статусом: «новая» → «передана» (после «Скопировать для чата») → «готово». Кнопка «Скопировать для чата»
     собирает все новые заявки в один текст — его остаётся вставить в чат с разработчиком в Арене (ссылка на чат — ниже). */
  var REQ_STATUS = {'new': 'Новая', sent: 'Передана', done: 'Готово'};
  function devBridge(s) {
    var chat = s && typeof s.chatUrl === 'string' && /^https:\/\/[^\s"'<>]+$/.test(s.chatUrl) ? s.chatUrl : '';
    var fresh = requests.filter(function (q) { return q.status === 'new'; }).length;
    var items = requests.map(function (q) {
      var st = REQ_STATUS[q.status] ? q.status : 'new';
      return '<li class="req req-' + st + '"><div class="req-head"><b>' + esc(q.title) + '</b><span class="req-st">' + esc(REQ_STATUS[st]) + '</span></div>' +
        (q.details ? '<p>' + esc(q.details) + '</p>' : '') +
        '<small>' + esc(ago(q.at)) + (q.place ? ' · ' + esc(q.place) : '') + '</small>' +
        '<span class="req-btns">' + (st !== 'done' ? '<button type="button" data-req="done" data-id="' + esc(q.id) + '">✓ Готово</button>' : '<button type="button" data-req="new" data-id="' + esc(q.id) + '">↺ Вернуть</button>') +
        '<button type="button" data-req="delete" data-id="' + esc(q.id) + '" aria-label="Удалить заявку">×</button></span></li>';
    }).join('');
    return '<div class="dev-box"><form class="dev-req" autocomplete="off"><label>✉ Заявка разработчику<small>что поправить или добавить на сайте. Заявка сохранится здесь; ' +
      'потом нажмите «Скопировать для чата» и вставьте текст в чат с разработчиком</small>' +
      '<input name="title" maxlength="120" required placeholder="Коротко: что сделать">' +
      '<textarea name="body" rows="3" maxlength="2000" placeholder="Подробности (по желанию)"></textarea></label>' +
      '<div class="own-btns"><button type="submit">Сохранить заявку</button>' +
      '<button type="button" data-req="copy"' + (fresh ? '' : ' disabled') + '>📋 Скопировать для чата' + (fresh ? ' (' + fresh + ')' : '') + '</button></div></form>' +
      (items ? '<ul class="req-list">' + items + '</ul>' : '<p class="hint">Заявок пока нет.</p>') + '</div>' +
      '<form class="chat-url" autocomplete="off"><label>💬 Чат с разработчиком в Арене<small>вставьте ссылку на чат — здесь появится кнопка, чтобы открыть его в один клик</small>' +
      '<span class="probe-row"><input name="url" type="url" maxlength="500" placeholder="https://…" value="' + esc(chat) + '"><button type="submit">Сохранить</button></span></label>' +
      (chat ? '<a class="own-link own-chat" href="' + esc(chat) + '" target="_blank" rel="noopener">Открыть чат в Арене ↗</a>' : '') + '</form>';
  }
  function devPlace() {
    return (SIDE === 'cis' ? 'карта КНС' : 'карта Республики') + (selected ? ', планета «' + selected.name + '»' : '');
  }
  // Текст для чата: все новые заявки списком.
  function requestsText(list) {
    return 'Заявки с карты Галактики (' + list.length + '):\n' + list.map(function (q, i) {
      return (i + 1) + '. ' + q.title + (q.details ? '\n   ' + q.details.replace(/\n+/g, '\n   ') : '') + (q.place ? '\n   (' + q.place + ')' : '');
    }).join('\n');
  }
  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return copyOld(text); });
    } catch (_) { /* старый способ ниже */ }
    return Promise.resolve(copyOld(text));
  }
  function copyOld(text) {
    var t = doc.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    doc.body.appendChild(t); t.select();
    var ok = false; try { ok = doc.execCommand('copy'); } catch (_) { ok = false; }
    doc.body.removeChild(t); return ok;
  }
  function requestAction(what, id) {
    if (what === 'copy') {
      var fresh = requests.filter(function (q) { return q.status === 'new'; });
      if (!fresh.length) return;
      copyText(requestsText(fresh)).then(function (ok) {
        if (!ok) { toast('Не получилось скопировать — выделите текст заявки вручную', true); return; }
        act('request_status', {ids: fresh.map(function (q) { return q.id; }), status: 'sent'}, 'Скопировано: вставьте текст в чат с разработчиком (Ctrl+V)');
      });
    } else if (what === 'delete') {
      if (window.confirm('Удалить заявку?')) act('request_delete', {id: id}, 'Заявка удалена');
    } else act('request_status', {id: id, status: what}, what === 'done' ? 'Заявка отмечена как готовая' : 'Заявка снова открыта');
  }
  // Результат поиска планеты в новостях (обновление 97).
  var probeResult = '';
  function probeHtml(name, r) {
    if (r && r.known) {
      var k = byId[r.known];
      return '<p class="probe-out ok">«' + esc(name) + '» уже есть на карте' + (k ? ': <button type="button" data-probe-go="' + esc(k.id) + '">' + esc(k.name) + '</button>' : '') + '.</p>';
    }
    var posts = (r && r.posts || []).map(function (x) {
      return '<li><small>' + (x.site === 'cis' ? 'Вестник' : 'Голос') + ' · ' + esc(ago(x.at)) + '</small> ' + esc(x.title || '') + '</li>';
    }).join('');
    if (!r || !r.found) return '<p class="probe-out">В новостях за 60 дней «' + esc(name) + '» не нашлось. Если планета точно была — проверьте написание или добавьте её вручную.</p>';
    return '<p class="probe-out ok">Нашлось новостей: ' + r.found + '. ' + (r.queued ? 'ИИ перечитает ' + r.queued + ' — планета появится через несколько минут.' : 'ИИ уже в очереди.') + '</p>' +
      (posts ? '<ul class="probe-posts">' + posts + '</ul>' : '');
  }
  // Добавить планету вручную (видит только владелец): новости, где она названа, сразу встанут на неё.
  var addOpen = false;
  function addForm() {
    var types = Object.keys(D.types).map(function (k) { return [k, D.types[k].name]; });
    var regs = D.regions.map(function (r) { return [r.id, r.name]; });
    var nears = [['', '— не рядом с известной —']].concat(planets.slice()
      .sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); }).map(function (q) { return [q.id, q.name]; }));
    return '<form class="ai-tools add-planet"><h3 class="cap">Новая планета</h3>' +
      '<label>Название<input name="name" maxlength="40" required placeholder="Форулон"></label>' +
      '<label>Вид<select name="type">' + options(types, 'rocky') + '</select></label>' +
      '<label>Область<select name="region">' + options(regs, 'outer') + '</select></label>' +
      '<label>Рядом с<select name="near">' + options(nears, '') + '</select></label>' +
      // Обновление 113: чей это мир — у новой планеты сразу своя зона на карте («как у соседа» — сторона планеты рядом).
      '<label>Чей мир<select name="side">' + options([['', 'как у соседа'], ['rep', CTL_NAME.rep], ['cis', CTL_NAME.cis],
        ['neutral', CTL_NAME.neutral], ['hutt', CTL_NAME.hutt], ['none', 'ничей (без зоны)']], '') + '</select></label>' +
      '<label>Описание<input name="about" maxlength="300" placeholder="Пара слов о мире"></label>' +
      '<label>Жители<input name="species" maxlength="60"></label>' +
      '<label>Подробное досье<textarea name="lore" maxlength="1500" rows="4" placeholder="История, города, чем знаменит мир"></textarea></label>' +
      '<div class="ai-btns"><button type="submit" class="ok">✓ Добавить на карту</button></div></form>';
  }
  $('ownerSection').addEventListener('submit', function (e) {
    if (e.target.classList.contains('dev-req')) {
      e.preventDefault();
      var t = e.target.elements.title.value.trim().replace(/\s+/g, ' ');
      if (!t) return;
      act('request_add', {title: t, details: e.target.elements.body.value.trim(), place: devPlace()}, 'Заявка сохранена');
      return;
    }
    if (e.target.classList.contains('chat-url')) {
      e.preventDefault();
      var u = e.target.elements.url.value.trim();
      if (u && !/^https:\/\/[^\s"'<>]+$/.test(u)) { toast('Нужна ссылка, которая начинается с https://', true); return; }
      act('settings', {chatUrl: u}, u ? 'Ссылка на чат сохранена' : 'Ссылка на чат убрана');
      return;
    }
    if (e.target.classList.contains('probe')) {
      e.preventDefault();
      var nm = e.target.elements.name.value.trim().replace(/\s+/g, ' ');
      if (!nm || !Cloud || busy) return;
      nm = nm.charAt(0).toUpperCase() + nm.slice(1);
      busy = true; doc.body.classList.add('busy');
      Cloud.call('probe', {name: nm, forms: formsOf(nm), ask: true}).then(function (r) {
        probeResult = probeHtml(nm, r || {});
        return refresh();
      }, function (error) { probeResult = '<p class="probe-out bad">' + esc(Cloud.message(error)) + '</p>'; })
        .then(function () { busy = false; doc.body.classList.remove('busy'); renderOwner(); });
      return;
    }
    if (!e.target.classList.contains('add-planet')) return;
    e.preventDefault();
    var f = e.target.elements, name = f.name.value.trim().replace(/\s+/g, ' ');
    if (name) name = name.charAt(0).toUpperCase() + name.slice(1);
    var data = {name: name, type: f.type.value, region: f.region.value, near: f.near.value, about: f.about.value.trim(),
      species: f.species.value.trim(), lore: f.lore.value.trim(), forms: formsOf(name), side: f.side ? f.side.value : ''};
    act('planet_add', data, 'Планета «' + name + '» добавлена').then(function (ok) { if (ok) { addOpen = false; renderOwner(); } });
  });
  $('ownerSection').addEventListener('change', function (e) {
    var key = e.target.getAttribute('data-set'); if (!key) return;
    var on = e.target.checked;
    if (key === 'open' && !on && !window.confirm('Закрыть карту? Обе версии увидите только вы, остальные — «карта закрыта».')) { e.target.checked = true; return; }
    var data = {}; data[key] = on;
    act('settings', data, on ? 'Включено' : 'Выключено');
  });
  $('ownerSection').addEventListener('click', function (e) {
    var go = e.target.closest('[data-probe-go]');
    if (go) { select(go.getAttribute('data-probe-go'), true); return; }
    var rq = e.target.closest('[data-req]');
    if (rq) { requestAction(rq.getAttribute('data-req'), rq.getAttribute('data-id')); return; }
    var b = e.target.closest('[data-own]'); if (!b) return;
    var what = b.getAttribute('data-own');
    if (what === 'rescan') act('rescan', {}, 'Готово: новости проверены заново');
    else if (what === 'add') { addOpen = !addOpen; renderOwner(); }
    else if (what === 'discover') {
      if (!Cloud || busy) return;
      Cloud.call('discover', {}).then(function (r) {
        toast(r && r.queued ? 'ИИ проверит новостей: ' + r.queued + '. Новые планеты появятся в течение нескольких минут (лимит — 40 в сутки).'
          : 'Новых названий в новостях за 30 дней не нашлось. Планету можно добавить вручную.');
        return refresh();
      }, function (error) { toast(Cloud.message(error), true); });
    }
    else if (Cloud) { select(null); closeOrbit(); Cloud.logout(); }
  });

  /* ---------- обновление 112: территории, торговые пути, горячие точки, события, машина времени, обзор недели ---------- */
  var DAY = 864e5, WEEK = 7 * DAY;
  if (filters.terr == null) filters.terr = true;
  if (filters.trade == null) filters.trade = true;

  // Территории сторон: мягкая заливка вокруг планет (Республика — синяя, КНС — красная), на стыке сторон — яркая линия фронта.
  // Считается один раз на холсте при смене сторон (ячейки «чья ближайшая планета», с затуханием от планеты) и ставится картинкой.
  var TERR_COL = {rep: [56, 140, 255], cis: [255, 62, 52], neutral: [190, 198, 210], hutt: [236, 182, 70], contested: [219, 109, 205]};
  var TERR_A = {rep: 0.42, cis: 0.42, neutral: 0.1, hutt: 0.16, contested: 0.28};
  var TERR_R = 118;   // радиус «влияния» планеты в мировых единицах
  var terrLayer = el('g', {'class': 'territory', 'aria-hidden': 'true'}, null);
  world.insertBefore(terrLayer, laneLayer);
  var terrKey = '';
  function territoryCells() {
    // Обновление 113: новые планеты (из новостей и добавленные владельцем) тоже дают свою зону.
    var own = planets.filter(function (p) { return control[p.id]; });
    if (!own.length) return null;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    own.forEach(function (p) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); });
    x0 -= TERR_R; y0 -= TERR_R; x1 += TERR_R; y1 += TERR_R;
    var step = Math.max(2, Math.max(x1 - x0, y1 - y0) / 640), W = Math.ceil((x1 - x0) / step), H = Math.ceil((y1 - y0) / step);
    var cell = TERR_R, grid = {};
    planets.forEach(function (p) {
      var k = Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell);
      (grid[k] = grid[k] || []).push({x: p.x, y: p.y, o: control[p.id] || ''});
    });
    return {x0: x0, y0: y0, step: step, W: W, H: H, cell: cell, grid: grid};
  }
  // Чья территория в точке: ближайшая планета (если у неё есть сторона и она не дальше радиуса) и расстояние до чужой.
  function territoryAt(T, x, y) {
    var cx = Math.floor(x / T.cell), cy = Math.floor(y / T.cell), d1 = Infinity, o1 = '', list = [];
    for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) { var c = T.grid[(cx + i) + ',' + (cy + j)]; if (c) list = list.concat(c); }
    list.forEach(function (q) { var d = Math.hypot(q.x - x, q.y - y); if (d < d1) { d1 = d; o1 = q.o; } });
    var d2 = Infinity, o2 = '';
    list.forEach(function (q) { if (q.o !== o1) { var d = Math.hypot(q.x - x, q.y - y); if (d < d2) { d2 = d; o2 = q.o; } } });
    return {o: d1 <= TERR_R ? o1 : '', d1: d1, d2: d2, o2: o2};
  }
  var terrT = 0;
  function paintTerritory() { clearTimeout(terrT); terrT = setTimeout(paintTerritoryNow, terrKey ? 90 : 0); }
  function paintTerritoryNow() {
    var key = filters.terr ? JSON.stringify(control) + planets.filter(function (p) { return control[p.id]; })
      .map(function (p) { return p.id + '@' + Math.round(p.x) + ',' + Math.round(p.y); }).join(';') + planets.length : 'off';
    if (key === terrKey) return;
    terrKey = key;
    terrLayer.textContent = '';
    if (!filters.terr) return;
    var T = territoryCells();
    if (!T) return;
    var cv = doc.createElement('canvas'), c2 = null;
    try { c2 = cv.getContext ? cv.getContext('2d') : null; } catch (_) { c2 = null; }
    if (!c2 || typeof c2.createImageData !== 'function') return;
    cv.width = T.W; cv.height = T.H;
    var img = c2.createImageData(T.W, T.H), d = img.data;
    for (var py = 0; py < T.H; py++) {
      var y = T.y0 + (py + 0.5) * T.step;
      for (var px = 0; px < T.W; px++) {
        var x = T.x0 + (px + 0.5) * T.step, r = territoryAt(T, x, y);
        if (!r.o) continue;
        var col = TERR_COL[r.o], fade = 1 - Math.pow(r.d1 / TERR_R, 2.2), gap = r.d2 - r.d1;
        var e = Math.min(1, gap / 26), a = TERR_A[r.o] * fade * (0.3 + 0.7 * e * e * (3 - 2 * e));
        // Линия фронта — там, где встречаются две стороны.
        if (r.o2 && TERR_COL[r.o2] && (r.o === 'rep' || r.o === 'cis') && (r.o2 === 'rep' || r.o2 === 'cis') && gap < 3 * T.step) a = Math.max(a, 0.7 * Math.max(0.4, fade));
        var q = (py * T.W + px) * 4;
        d[q] = col[0]; d[q + 1] = col[1]; d[q + 2] = col[2]; d[q + 3] = Math.round(Math.min(1, a) * 255);
      }
    }
    c2.putImageData(img, 0, 0);
    // Мягкие края: картинка один раз размывается (без лесенки на большом приближении).
    var out = cv;
    try {
      var cb = doc.createElement('canvas'), c3 = cb.getContext('2d');
      if (c3 && 'filter' in c3) { cb.width = T.W; cb.height = T.H; c3.filter = 'blur(1.6px)'; c3.drawImage(cv, 0, 0); out = cb; }
    } catch (_) { out = cv; }
    var url = '';
    try { url = out.toDataURL('image/png'); } catch (_) { url = ''; }
    if (url) el('image', {href: url, x: T.x0.toFixed(1), y: T.y0.toFixed(1), width: (T.W * T.step).toFixed(1), height: (T.H * T.step).toFixed(1), preserveAspectRatio: 'none'}, terrLayer);
  }
  function setTerr(on) {
    filters.terr = on;
    if ($('terrOn')) $('terrOn').checked = on;
    paintTerritory();
  }
  if ($('terrOn')) $('terrOn').addEventListener('change', function () { setTerr(this.checked); });

  // Известные торговые пути: подсвеченная линия через свои системы и название вдоль пути.
  var tradeLayer = el('g', {'class': 'trade', 'aria-hidden': 'true'}, null);
  world.insertBefore(tradeLayer, laneLayer.nextSibling);
  var tradeLabelLayer = el('g', {'class': 'trade-labels', 'aria-hidden': 'true'}, null);
  screen.insertBefore(tradeLabelLayer, planetLayer);
  var tradeLabels = [];
  function tradePath(pts) {
    var d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1), segs = [];
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      var c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ' C' + c1[0].toFixed(1) + ' ' + c1[1].toFixed(1) + ' ' + c2[0].toFixed(1) + ' ' + c2[1].toFixed(1) + ' ' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
      segs.push([p1, c1, c2, p2]);
    }
    return {d: d, segs: segs};
  }
  function buildTrade() {
    tradeLayer.textContent = ''; tradeLabelLayer.textContent = ''; tradeLabels = [];
    (D.trade || []).forEach(function (r) {
      var pts = (r.via || []).map(function (id) { return byId[id]; }).filter(Boolean).map(function (p) { return [p.x, p.y]; });
      if (pts.length < 2) return;
      var tp = tradePath(pts);
      el('path', {d: tp.d, 'class': 'tr-glow', stroke: r.color, 'vector-effect': 'non-scaling-stroke', 'data-route': r.id}, tradeLayer);
      el('path', {d: tp.d, 'class': 'tr-line', stroke: r.color, 'vector-effect': 'non-scaling-stroke'}, tradeLayer);
      var sg = tp.segs[Math.min(tp.segs.length - 1, r.label == null ? Math.floor(tp.segs.length / 2) : r.label)];
      var mx = (sg[0][0] + 3 * sg[1][0] + 3 * sg[2][0] + sg[3][0]) / 8, my = (sg[0][1] + 3 * sg[1][1] + 3 * sg[2][1] + sg[3][1]) / 8;
      var ang = Math.atan2(sg[2][1] - sg[1][1], sg[2][0] - sg[1][0]) * 180 / Math.PI;
      if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
      var node = el('text', {'class': 'trade-label', 'text-anchor': 'middle', fill: r.color, 'data-route': r.id}, tradeLabelLayer);
      node.textContent = r.name;
      tradeLabels.push({x: mx, y: my, ang: ang, node: node});
    });
    placeTrade(scale());
  }
  function placeTrade(s) {
    tradeLabels.forEach(function (l) { l.node.setAttribute('transform', 'translate(' + (l.x * s).toFixed(1) + ' ' + (l.y * s).toFixed(1) + ') rotate(' + l.ang.toFixed(1) + ') translate(0 -7)'); });
    placeEcho(s);
  }
  function setTrade(on) {
    filters.trade = on;
    svg.classList.toggle('no-trade', !on);
    if ($('tradeOn')) $('tradeOn').checked = on;
  }
  if ($('tradeOn')) $('tradeOn').addEventListener('change', function () { setTrade(this.checked); });

  // Горячие точки и события в космосе — по новостям своей стороны. Бои: 3 дня вспышки и выстрелы, потом неделю — обломки.
  // Ионная буря, комета, пиратская засада видны неделю после новости.
  var WAR_RE = /(^|[^а-яё])(бои|боя|боёв|боев|бой|битв|сражени|штурм|атак|обстрел|осад|высадк|наступлени|десант|бомбардир|налёт|налет|перестрелк|отбил|отбит)/i;
  var ION_RE = /ионн\S* (бур|шторм)|магнитн\S* бур|шторм\S* в гиперпространств|гиперпространственн\S* (бур|шторм)/i;
  var COMET_RE = /комет/i, PIRATE_RE = /пират|засад/i;
  var HOT_MS = 3 * DAY, DEBRIS_MS = 10 * DAY, EVENT_MS = 7 * DAY;
  var FX_TEXT = {battle: '⚔ Здесь идут бои', debris: '◌ Поле обломков после боя', ion: '⚡ Рядом ионная буря', comet: '☄ Мимо пролетает комета', pirate: '☠ Пиратская засада'};
  var skyFx = [], fxBy = {};
  function computeFx() {
    var now = timeNow(), by = {};
    news.forEach(function (n) {
      var p = byId[n.planet], age = now - n.at;
      if (!p || age < 0 || age > DEBRIS_MS) return;
      var txt = (n.title || '') + ' ' + (n.lead || '');
      var put = function (kind) { var k = p.id + ':' + kind; if (!by[k] || by[k].at < n.at) by[k] = {p: p, kind: kind, title: n.title || '', at: n.at}; };
      if (WAR_RE.test(txt)) put(age <= HOT_MS ? 'battle' : 'debris');
      if (age <= EVENT_MS) { if (ION_RE.test(txt)) put('ion'); if (COMET_RE.test(txt)) put('comet'); if (PIRATE_RE.test(txt)) put('pirate'); }
    });
    skyFx = Object.keys(by).map(function (k) { return by[k]; }).filter(function (f) { return !(f.kind === 'debris' && by[f.p.id + ':battle']); });
    fxBy = {};
    skyFx.forEach(function (f) { (fxBy[f.p.id] = fxBy[f.p.id] || []).push(f); });
    planets.forEach(function (p) { if (p.node) p.node.classList.toggle('hot', !!(fxBy[p.id] || []).some(function (f) { return f.kind === 'battle'; })); });
  }
  function fxLine(p) {
    var list = fxBy[p.id] || [];
    return list.length ? '<ul class="p-fx">' + list.map(function (f) {
      return '<li class="fx-' + f.kind + '">' + esc(FX_TEXT[f.kind]) + '</li>';
    }).join('') + '</ul>' : '';
  }
  function drawSkyFx(ctx, t, dpr) {
    if (!skyFx.length || !Art || !Art.skyEvent) return;
    if (doc.body.classList.contains('in-orbit') || doc.body.classList.contains('in-dossier') || doc.body.classList.contains('locked')) return;
    var s = scale(), m = iconScale(s);
    skyFx.forEach(function (f) {
      var p = f.p;
      if (!p.node || p.node.classList.contains('dim')) return;
      var x = (view.tx + p.x * s) * dpr, y = (view.ty + p.y * s) * dpr;
      if (x < -150 || y < -150 || x > view.w * dpr + 150 || y > view.h * dpr + 150) return;
      Art.skyEvent(ctx, f.kind, x, y, radius(p) * m * dpr, t, (hashOf(p.id + f.kind) % 628) / 100, m * dpr);
    });
  }

  // Машина времени: ползунок по неделям — как стороны делили Галактику в конце той недели (история смен сторон из базы).
  var ctlHist = [], timeWeek = 0, liveControl = {}, liveWhy = {};
  function weekStart(ms) { var d = new Date(ms); d = new Date(d.getFullYear(), d.getMonth(), d.getDate()); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); }
  function timeNow() { return timeWeek ? weekStart(Date.now()) - (timeWeek - 1) * WEEK - 1 : Date.now(); }
  function setHistory(list) {
    ctlHist = (Array.isArray(list) ? list : []).filter(function (h) { return h && typeof h.planet === 'string' && typeof h.at === 'number' && isFinite(h.at); })
      .map(function (h) { return {planet: h.planet, prev: CTL_SIDES.indexOf(h.prev) >= 0 ? h.prev : '', side: CTL_SIDES.indexOf(h.side) >= 0 ? h.side : '', at: h.at}; })
      .sort(function (a, b) { return b.at - a.at; });
  }
  function controlAt(T) {
    var c = Object.assign({}, liveControl);
    ctlHist.forEach(function (h) { if (h.at > T) { if (h.prev) c[h.planet] = h.prev; else delete c[h.planet]; } });
    return c;
  }
  function weeksBack() {
    var oldest = ctlHist.length ? ctlHist[ctlHist.length - 1].at : Date.now();
    return Math.max(4, Math.min(26, Math.ceil((weekStart(Date.now()) - weekStart(oldest)) / WEEK) + 1));
  }
  function setTime(n) {
    timeWeek = Math.max(0, Math.min(weeksBack(), n | 0));
    control = timeWeek ? controlAt(timeNow()) : liveControl;
    controlWhy = timeWeek ? {} : liveWhy;
    doc.body.classList.toggle('time-past', !!timeWeek);
    markControl(); computeFx(); renderView(); applyFilters();
    if (selected) cardBody();
    renderTimeBar();
  }
  function renderTimeBar() {
    var bar = $('timeBar'); if (!bar) return;
    var max = weeksBack(), range = $('timeRange');
    range.max = String(max); range.value = String(max - timeWeek);
    var end = timeNow(), w = week(end), from = timeWeek ? end + 1 - WEEK : weekStart(Date.now());
    var changes = ctlHist.filter(function (h) { return h.at >= from && h.at <= end; }).length;
    $('timeLabel').textContent = timeWeek ? 'Неделя ' + w.n + ' · ' + w.year : 'Сейчас · неделя ' + w.n;
    $('timeNote').textContent = changes ? 'смен сторон за неделю: ' + changes : 'за эту неделю стороны не менялись';
    $('timeNow').disabled = !timeWeek;
  }
  function openTime() { var b = $('timeBar'); if (!b) return; b.hidden = false; $('timeBtn').setAttribute('aria-pressed', 'true'); renderTimeBar(); }
  function closeTime() { var b = $('timeBar'); if (!b) return; b.hidden = true; $('timeBtn').setAttribute('aria-pressed', 'false'); if (timeWeek) setTime(0); }
  if ($('timeBtn')) {
    $('timeBtn').onclick = function () { if ($('timeBar').hidden) openTime(); else closeTime(); };
    $('timeRange').addEventListener('input', function () { setTime(weeksBack() - (+this.value || 0)); });
    $('timeNow').onclick = function () { setTime(0); };
    $('timeClose').onclick = closeTime;
  }

  // Обзор недели: камера сама облетает главные места недели и показывает заголовки.
  var tour = null;
  function tourStops() {
    var now = Date.now(), from = now - WEEK, score = {};
    var at = function (p) { return score[p.id] = score[p.id] || {p: p, n: 0, news: [], last: 0, change: null}; };
    news.forEach(function (n) { var p = byId[n.planet]; if (!p || n.at < from || n.at > now) return; var s = at(p); s.n++; s.news.push(n); s.last = Math.max(s.last, n.at); });
    ctlHist.forEach(function (h) { var p = byId[h.planet]; if (!p || h.at < from) return; var s = at(p); s.n += 2; s.change = s.change || h; s.last = Math.max(s.last, h.at); });
    skyFx.forEach(function (f) { if (score[f.p.id]) score[f.p.id].n += f.kind === 'battle' ? 1.5 : 0.5; });
    return Object.keys(score).map(function (k) { return score[k]; }).sort(function (a, b) { return b.n - a.n || b.last - a.last; }).slice(0, 6);
  }
  function startTour() {
    if (timeWeek) setTime(0);
    var stops = tourStops();
    if (!stops.length) { toast('За эту неделю новостей с планет пока нет'); return; }
    closeSide(); select(null); hideTip();
    tour = {i: -1, stops: stops, timer: 0};
    doc.body.classList.add('touring'); $('tour').hidden = false; $('tourBtn').setAttribute('aria-pressed', 'true');
    nextStop();
  }
  function nextStop() {
    if (!tour) return;
    clearTimeout(tour.timer);
    tour.i++;
    if (tour.i >= tour.stops.length) { endTour(true); return; }
    var st = tour.stops[tour.i], p = st.p, w = week();
    // Камера летит к месту; планета — чуть выше середины, чтобы её не закрывала карточка с заголовками.
    measure();
    var k = Math.max(3.4, view.k), s = view.fit * k;
    setView(k, view.w / 2 - p.x * s, view.cy - Math.min(130, view.h * 0.16) - p.y * s, true);
    $('tourKicker').textContent = 'Обзор недели ' + w.n + ' · ' + (tour.i + 1) + ' из ' + tour.stops.length;
    $('tourName').textContent = p.name;
    var lines = st.news.sort(function (a, b) { return b.at - a.at; }).slice(0, 2).map(function (n) { return '<li>' + esc(n.title || 'Публикация') + ' <small>' + esc(ago(n.at)) + '</small></li>'; });
    if (st.change && st.change.side) lines.unshift('<li class="t-ctl c-' + st.change.side + '">Теперь здесь: <b>' + esc(CTL_NAME[st.change.side]) + '</b></li>');
    (fxBy[p.id] || []).forEach(function (f) { lines.push('<li class="t-fx">' + esc(FX_TEXT[f.kind]) + '</li>'); });
    $('tourNews').innerHTML = lines.join('');
    $('tourDots').innerHTML = tour.stops.map(function (s, i) { return '<i' + (i === tour.i ? ' class="on"' : '') + '></i>'; }).join('');
    tour.timer = setTimeout(nextStop, 5600);
  }
  function endTour(back) {
    if (!tour) return;
    clearTimeout(tour.timer); tour = null;
    doc.body.classList.remove('touring'); $('tour').hidden = true; $('tourBtn').setAttribute('aria-pressed', 'false');
    if (back) fit(true);
  }
  if ($('tourBtn')) {
    $('tourBtn').onclick = function () { if (tour) endTour(true); else startTour(); };
    $('tourStop').onclick = function () { endTour(true); };
    $('tourNext').onclick = function () { nextStop(); };
    svg.addEventListener('pointerdown', function () { if (tour) endTour(false); });
  }

  // Тайник. Почти никто не найдёт: пустое место в Неизведанных Регионах, где нет ни одной системы, только еле видная
  // звёздочка. Четыре быстрых нажатия точно в неё — и открывается переход. Его нет ни в поиске, ни в списках, ни в счёте систем.
  // Обновление 115: за переходом — вселенная книги Михаила Саратникова «Эхо. Клятва клона» (текст — автора книги).
  var ECHO = {x: wx(330), y: wx(1330), name: 'Вселенная Эхо', kind: 'Переход в другую вселенную',
    text: ['Здесь кончается эта Галактика. За переходом — другая вселенная.',
      'В далёком будущем среди звёзд существуют могущественные государства, древние народы и миры, о которых давно забыли. ' +
      'Республика Согласия полагается на легионы клонов, Доминион хранит свои границы и тайны, а недоверие между ними не исчезает даже перед лицом общей угрозы.',
      'Из глубин космоса надвигается Рой. Никто не знает, что его породило и как остановить. Возможно, ответы скрыты на Эхо-7 — ' +
      'планете, которой нет на картах, среди руин цивилизации, исчезнувшей задолго до появления Республики.',
      'В мире, где приказ может стоить жизни, а прошлое не желает оставаться забытым, каждому предстоит решить, за что он готов сражаться.'],
    book: 'Эхо. Клятва клона', author: 'Михаил Саратников', age: '18+',
    url: 'https://www.litres.ru/book/mikhail-saratnikov-34301884/ekho-kliatva-klona-75130464/'};
  el('circle', {cx: ECHO.x.toFixed(1), cy: ECHO.y.toFixed(1), r: 0.9, 'class': 'echo-star'}, world);
  var echoTaps = [], echoNode = null;
  function echoScreen() { var s = scale(); return [view.tx + ECHO.x * s, view.ty + ECHO.y * s]; }
  function placeEcho(s) { if (echoNode) echoNode.setAttribute('transform', 'translate(' + (ECHO.x * s).toFixed(1) + ' ' + (ECHO.y * s).toFixed(1) + ')'); }
  function echoTap(sx, sy) {
    if (echoNode) return false;
    var e = echoScreen();
    if (Math.hypot(sx - e[0], sy - e[1]) > 14) { echoTaps = []; return false; }
    var now = Date.now();
    echoTaps = echoTaps.filter(function (t) { return now - t < 3000; }); echoTaps.push(now);
    if (echoTaps.length >= 4) { openEcho(); return true; }
    return false;
  }
  function openEcho() {
    if (echoNode) return;
    echoTaps = [];
    if (!doc.getElementById('echoGlow')) {
      var g = el('radialGradient', {id: 'echoGlow'}, defs);
      [['0', '#000000', 1], ['0.42', '#05030f', 1], ['0.55', '#9f7bff', 0.9], ['0.7', '#4fd8ff', 0.45], ['1', '#4fd8ff', 0]].forEach(function (st) { el('stop', {offset: st[0], 'stop-color': st[1], 'stop-opacity': st[2]}, g); });
    }
    echoNode = el('g', {'class': 'echo opening', tabindex: 0, role: 'button', 'aria-label': ECHO.name + ', ' + ECHO.kind}, screen);
    el('circle', {r: 30, 'class': 'echo-halo'}, echoNode);
    el('circle', {r: 22, 'class': 'echo-ring er1'}, echoNode);
    el('circle', {r: 16, 'class': 'echo-ring er2'}, echoNode);
    el('circle', {r: 11, fill: 'url(#echoGlow)', 'class': 'echo-core'}, echoNode);
    var t = el('text', {'class': 'echo-name', y: 44, 'text-anchor': 'middle'}, echoNode); t.textContent = ECHO.name;
    placeEcho(scale());
    echoNode.addEventListener('click', function (ev) { ev.stopPropagation(); showEchoGate(); });
    echoNode.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); showEchoGate(); } });
    setTimeout(function () { if (echoNode) echoNode.classList.remove('opening'); }, 2200);
  }
  // Обновление 114: по тайной ссылке (#echo) — камера над звёздочкой, портал открыт; ссылка из адреса убирается.
  function openEchoHere() {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* старый браузер */ }
    centerOn(ECHO, 3);
    openEcho();
  }
  function showEchoGate() {
    var g = $('echoGate');
    if (!g) {
      g = doc.createElement('div'); g.id = 'echoGate'; g.className = 'echo-gate'; g.setAttribute('role', 'dialog'); g.setAttribute('aria-modal', 'true'); g.setAttribute('aria-label', ECHO.name);
      g.innerHTML = '<div class="eg-swirl" aria-hidden="true"><i></i><i></i><i></i></div><div class="eg-box"><p class="eg-kind">' + esc(ECHO.kind) + '</p><h2>' + esc(ECHO.name) + '</h2>' +
        ECHO.text.map(function (t, i) { return '<p class="eg-text' + (i ? '' : ' eg-lead') + '">' + esc(t) + '</p>'; }).join('') +
        '<p class="eg-book">Книга «' + esc(ECHO.book) + '» — ' + esc(ECHO.author) + ' <span class="eg-age">' + esc(ECHO.age) + '</span></p>' +
        '<div class="eg-btns"><a class="eg-read" href="' + esc(ECHO.url) + '" target="_blank" rel="noopener">Войти во Вселенную Эхо — читать книгу</a>' +
        '<button type="button" class="eg-back">Вернуться в эту Галактику</button></div></div>';
      doc.body.appendChild(g);
      g.querySelector('.eg-back').onclick = function () { g.hidden = true; };
    }
    g.hidden = false;
    try { g.querySelector('.eg-back').focus(); } catch (_) { /* нет фокуса */ }
  }
  svg.addEventListener('click', function (e) {
    if (moved) return;
    var b = svg.getBoundingClientRect();
    echoTap(e.clientX - b.left, e.clientY - b.top);
  });

  // Погода и жизнь на участке поверхности (экран орбиты).
  var orbitLife = null;
  function orbitGeo() {
    var cv = $('orbitFx'), land = cv && cv.parentNode, slab = $('orbitGround') && $('orbitGround').parentNode;
    if (!land || !slab || !land.getBoundingClientRect) return null;
    var probes = slab.querySelectorAll('.og-probe');
    if (probes.length < 4) {
      [[0, 0], [100, 0], [100, 100], [0, 100]].forEach(function (c) { var i = doc.createElement('i'); i.className = 'og-probe'; i.style.left = c[0] + '%'; i.style.top = c[1] + '%'; slab.appendChild(i); });
      probes = slab.querySelectorAll('.og-probe');
    }
    var r = land.getBoundingClientRect(), lw = land.offsetWidth || 0, lh = land.offsetHeight || 0, sw = slab.offsetWidth || 0;
    if (!lw || !r.width || !sw) return null;
    var zoom = r.width / lw;
    var P = Array.prototype.map.call(probes, function (n) { var b = n.getBoundingClientRect(); return [(b.left - r.left) / zoom, (b.top - r.top) / zoom]; });
    // Квадрат участка → четырёхугольник на экране (с перспективой).
    var x0 = P[0][0], y0 = P[0][1], x1 = P[1][0], y1 = P[1][1], x2 = P[2][0], y2 = P[2][1], x3 = P[3][0], y3 = P[3][1];
    var dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3, A, B, C, Dd, E, F, G = 0, Hh = 0;
    var det = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(det) > 1e-9 && (Math.abs(dx3) > 1e-6 || Math.abs(dy3) > 1e-6)) { G = (dx3 * dy2 - dx2 * dy3) / det; Hh = (dx1 * dy3 - dx3 * dy1) / det; }
    A = x1 - x0 + G * x1; B = x3 - x0 + Hh * x3; C = x0; Dd = y1 - y0 + G * y1; E = y3 - y0 + Hh * y3; F = y0;
    var map = function (u, v) { var w = G * u + Hh * v + 1; return [(A * u + B * v + C) / w, (Dd * u + E * v + F) / w]; };
    var k = function (u, v) { var a = map(u, v), b = map(u + 0.01, v); return Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.01 / sw; };
    var base = Math.max(60, Math.min(140, lw * 0.21)), spots = [];
    Array.prototype.forEach.call($('orbitPins').children, function (n) {
      var i = +n.getAttribute('data-b'), sc = n.querySelector && n.querySelector('.og-scale'), b = orbitBuilds[i];
      if (!sc || !b) return;
      var sr = sc.getBoundingClientRect();
      spots.push({x: (sr.left + sr.width / 2 - r.left) / zoom, y: (sr.top + sr.height / 2 - r.top) / zoom, S: base * sr.width / zoom / 40, icon: b.icon});
    });
    return {w: lw, h: lh, dpr: Math.min(2, window.devicePixelRatio || 1), map: map, k: k, spots: spots};
  }
  function startLife(p) {
    stopLife();
    if (!Art || !Art.tileLife || !$('orbitFx')) return;
    orbitLife = Art.tileLife($('orbitFx'), {planet: p, meta: $('orbitGround').landMeta || null, icons: orbitBuilds.map(function (b) { return b.icon; }), geo: orbitGeo});
  }
  function stopLife() { if (orbitLife) { orbitLife.stop(); orbitLife = null; } }

  // Разные уголки Галактики рисуются в фоне (paintDust): туманности Неизведанных Регионов, яркое ядро, тёмный Дикий Космос.

  /* ---------- данные из облака ---------- */
  function sameExtra(a, b) { return JSON.stringify(a || []) === JSON.stringify(b || []); }
  function apply(data, notice) {
    data = data || {};
    isOwner = data.isOwner === true;
    settings = data.settings || null; status = data.status || null;
    requests = Array.isArray(data.requests) ? data.requests.filter(function (q) { return q && q.id != null && typeof q.title === 'string'; }) : [];
    var nextExtra = Array.isArray(data.planets) ? data.planets : [];
    if (!sameExtra(nextExtra, extraRaw)) {
      extraRaw = nextExtra;
      rebuildList();
      buildPlanets();
      renderFilters();
    }
    edit = data.edit && typeof data.edit === 'object' ? {rep: data.edit.rep === true, cis: data.edit.cis === true} : null;
    setNews(data.news);
    setMaps(data.maps);
    setHistory(data.controlLog);
    contestedReady = data.contestedReady === true;
    structuresReady = data.structuresReady === true;
    structures = (Array.isArray(data.structures) ? data.structures : []).filter(function (b) { return b && b.id != null && typeof b.planet === 'string' && (b.side === 'rep' || b.side === 'cis') && Object.prototype.hasOwnProperty.call(STRUCTURE_TYPES, b.kind) && typeof b.name === 'string' && typeof b.note === 'string'; });
    setControl(data.control, data.fleets, data.controlWhy);
    computeFx();
    renderTimeBar();
    refreshShips();
    renderView();
    applyFilters();
    renderOwner();
    if (dosPlanet) { if (byId[dosPlanet.id]) renderDossierMore(); else closeDossier(); }
    if (!$('viewer').hidden) syncViewer();
    var login = $('ownerLogin');
    if (login) login.hidden = !Cloud || isOwner || !!Cloud.user;
    var out = $('editorOut');
    if (out) out.hidden = !(Cloud && Cloud.user && !isOwner);
    var nt = $('notice');
    nt.hidden = !notice; nt.textContent = notice || '';
    if (selected) { if (byId[selected.id]) cardBody(); else select(null); }
    if (orbitPlanet && !$('orbit').hidden) orbitTop(orbitPlanet);
    doc.body.classList.toggle('can-edit', canEdit());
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
      render(true);
      if (mapShips) mapShips.resize();
      if (orbitPlanet) drawOrbitModels();
    }, 80);
  });
  measure();
  buildPlanets();
  startMapShips();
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
      else if (start === 'echo') openEchoHere();
      // Обновление 114: тайная ссылка map.html#echo — камера летит к тайнику и открывает переход «Вселенная Эхо».
      window.addEventListener('hashchange', function () { if (location.hash === '#echo') openEchoHere(); });
      // Новости обновляются сами раз в 2 минуты.
      setInterval(function () { if (!doc.hidden && !busy && $('orbit').hidden && $('viewer').hidden && $('fleetDlg').hidden && !dosForm() && !doc.querySelector('.structure-editor[open]') && !doc.body.classList.contains('locked')) refresh().catch(function () {}); }, 120000);
    }
  }
  if ($('ownerLogin')) $('ownerLogin').addEventListener('click', function () { if (Cloud && Cloud.login) Cloud.login(); });
  if ($('editorOut')) $('editorOut').addEventListener('click', function () { if (Cloud) { closeFleet(); Cloud.logout(); } });
  if (Cloud) Cloud.start({ready: ready});
  else { $('gate').hidden = true; doc.body.classList.remove('locked'); ready({news: [], planets: []}, null); }

  window.VocGalaxyMap = {
    get planets() { return planets; }, select: select, setView: setView, view: view, filters: filters,
    openOrbit: openOrbit, closeOrbit: closeOrbit, apply: apply, openDossier: openDossier, closeDossier: closeDossier,
    openViewer: openViewer, closeViewer: closeViewer, lore: loreOf, get maps() { return maps; },
    openFleet: openFleet, get control() { return control; }, get fleets() { return fleets; }, get news() { return news; }, side: SIDE,
    showTip: showTip, hideTip: hideTip, flyersOf: flyersOf, week: week, openSide: openSide, closeSide: closeSide,
    get ships() { return {orbit: orbitSkyArt, dossier: dosShips}; },
    setTime: setTime, get timeWeek() { return timeWeek; }, startTour: startTour, endTour: endTour, get skyFx() { return skyFx; },
    get life() { return orbitLife; }, setTerritory: setTerr, setTrade: setTrade,
    // Обновление 113: чья зона в точке карты (для проверки: у новых планет тоже есть зона).
    territoryAt: function (x, y) { var T = territoryCells(); return T ? territoryAt(T, x, y).o : ''; }
  };
})();
