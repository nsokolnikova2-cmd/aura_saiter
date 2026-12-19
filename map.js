/* Карта Галактики — самостоятельная страница: map.html (версия Республики) и map-cis.html (версия КНС, <html data-side="cis">).
   Не использует скрипты основного сайта и не меняет данные «Голоса Корусанта» / «Вестника КНС».
   Планеты и маршруты — map-data.js; вид планет и 3D-шар — map-planet.js; доступ и новости — map-cloud.js. */
(function () {
  'use strict';
  var D = window.VocGalaxyData, Art = window.VocPlanetArt || null, Cloud = window.VocGalaxyCloud || null;
  var NS = 'http://www.w3.org/2000/svg';
  var R = 1000;                 // радиус Галактики в мировых единицах
  var MIN = 0.6, MAX = 10;      // пределы зума (1 = вся Галактика)
  var LABEL_ZOOM = 1.8;         // с какого зума подписываются небольшие системы
  var FRESH_MS = 72 * 3600e3;   // «свежая новость» — за последние 3 суток
  var doc = document;
  var $ = function (id) { return doc.getElementById(id); };

  if (!D || !Array.isArray(D.planets)) {
    doc.body.insertAdjacentHTML('afterbegin', '<p class="fatal">Не удалось загрузить данные карты.</p>');
    return;
  }
  // Версия страницы: те же планеты и проценты, но у КНС свой заголовок, цвета сторон, тексты и бегущая строка,
  // «Конфедерация» везде первой, новости своего сайта — первыми.
  var SIDE = doc.documentElement.getAttribute('data-side') === 'cis' ? 'cis' : 'rep';
  var OWN_SITE = SIDE === 'cis' ? 'cis' : 'voc';
  var ORDER = SIDE === 'cis' ? ['cis', 'rep'] : ['rep', 'cis'];
  var STATUS = {rep: 'Под контролем Республики', cis: 'Под контролем КНС', contested: 'Спорная система — идут бои', none: 'Нейтралитет'};
  var SV = SIDE === 'cis' && D.sides && D.sides.cis;
  if (SV) {
    var F = SV.factions || {};
    D = Object.assign({}, D, {
      title: SV.title || D.title, subtitle: SV.subtitle || D.subtitle, ticker: SV.ticker || D.ticker,
      factions: {rep: Object.assign({}, D.factions.rep, F.rep), cis: Object.assign({}, D.factions.cis, F.cis)}
    });
    if (SV.status) STATUS = Object.assign({}, STATUS, SV.status);
  }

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
  function norm(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[\s\-]+/g, ' ').trim(); }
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
  var regions = {}; D.regions.forEach(function (r) { regions[r.id] = r; });
  var rings = D.regions.filter(function (r) { return r.from == null; });
  var unk = D.regions.filter(function (r) { return r.from != null; })[0];
  var LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVW';
  function angleOf(p) {
    if (typeof p.a === 'number') return p.a + (p.da || 0);
    var m = /^([A-W])-(\d{1,2})$/.exec(p.grid || '');
    if (!m) return 0;
    var dx = LETTERS.indexOf(m[1]) - 11.5, dy = Number(m[2]) - 9.5;
    return Math.atan2(dy, dx) * 180 / Math.PI + (p.da || 0);
  }
  function controlOf(p) {
    var c = p.control || {};
    var rep = Math.max(0, Math.min(100, Number(c.rep) || 0));
    var cis = Math.max(0, Math.min(100, Number(c.cis) || 0));
    var side = 'none';
    if (rep && cis) side = rep === cis ? 'contested' : (rep > cis ? 'rep' : 'cis');
    else if (rep) side = 'rep';
    else if (cis) side = 'cis';
    if (rep && cis && Math.abs(rep - cis) < 20) side = 'contested';
    return {rep: rep, cis: cis, side: side};
  }
  // Ядро Галактики плотное — слегка растягиваем центр, чтобы системы не слипались (кольца искажаются так же).
  function warp(r) { return Math.pow(Math.max(0, r), 0.72); }
  function hashOf(s) { if (Art) return Art.hash(String(s)); var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  function place(q) {
    var a = q.ang * Math.PI / 180;
    q.x = Math.cos(a) * warp(q.r) * R;
    q.y = Math.sin(a) * warp(q.r) * R;
    q.ctl = controlOf(q);
    q.routes = [];
    return q;
  }
  var base = D.planets.map(function (p) { var q = Object.assign({}, p); q.ang = angleOf(p); return place(q); });
  var planets = [], byId = {};
  // Планета, добавленная ИИ: рядом с указанной известной планетой или в своём регионе (место — по названию, всегда одно и то же).
  function placeExtra(p, index) {
    var q = Object.assign({}, p, {ai: true, major: false, control: null});
    var h = hashOf(p.id || p.name), u1 = (h & 1023) / 1023, u2 = ((h >>> 10) & 1023) / 1023;
    var near = index[p.near];
    if (near) {
      var side = u1 < 0.5 ? -1 : 1;
      q.ang = near.ang + side * (3.5 + u1 * 6);
      q.r = Math.max(0.03, Math.min(0.95, near.r + (u2 - 0.5) * 0.08));
    } else if (p.region === 'unknown' && unk) {
      q.ang = unk.from + 6 + u1 * (unk.to - unk.from - 12);
      q.r = unk.r0 + 0.08 + u2 * (0.9 - unk.r0 - 0.08);
    } else {
      var idx = Math.max(0, rings.findIndex(function (r) { return r.id === p.region; }));
      var r0 = idx ? rings[idx - 1].r : 0.02, r1 = rings[idx] ? rings[idx].r : 0.9;
      q.r = r0 + (r1 - r0) * (0.25 + u2 * 0.5);
      q.ang = u1 * 360;
      if (unk && q.ang > unk.from - 4 && q.ang < unk.to + 4) q.ang = (q.ang + (unk.to - unk.from) + 10) % 360;
    }
    return place(q);
  }
  var extraRaw = [];
  function rebuildList() {
    planets = base.slice(); byId = {};
    base.forEach(function (p) { byId[p.id] = p; p.routes = []; });
    extraRaw.forEach(function (p) {
      if (!p || !p.id || byId[p.id] || !D.types[p.type]) return;
      var q = placeExtra(p, byId);
      planets.push(q); byId[q.id] = q;
    });
    D.routes.forEach(function (rt) { rt.path.forEach(function (id) { if (byId[id]) byId[id].routes.push(rt); }); });
  }
  rebuildList();

  /* ---------- состояние ---------- */
  var svg = $('galaxy'), wrap = $('mapWrap');
  var view = {k: 1, tx: 0, ty: 0, fit: 1, w: 0, h: 0};
  var filters = {side: 'all', types: {}, route: null, routes: true};
  var selected = null, isOwner = false, news = [], newsBy = {}, settings = null, status = null;

  /* ---------- построение SVG ---------- */
  var defs = el('defs', {}, svg);
  var g = el('radialGradient', {id: 'gCore'}, defs);
  el('stop', {offset: '0', 'stop-color': '#fff4d6', 'stop-opacity': '0.95'}, g);
  el('stop', {offset: '0.12', 'stop-color': '#ffd98a', 'stop-opacity': '0.55'}, g);
  el('stop', {offset: '0.4', 'stop-color': '#6a4cff', 'stop-opacity': '0.16'}, g);
  el('stop', {offset: '1', 'stop-color': '#0a1030', 'stop-opacity': '0'}, g);
  var pat = el('pattern', {id: 'hatch', width: 14, height: 14, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(35)'}, defs);
  el('line', {x1: 0, y1: 0, x2: 0, y2: 14, stroke: '#7d6aa8', 'stroke-width': 1.2, 'stroke-opacity': 0.25}, pat);
  var blur = el('filter', {id: 'soft', x: '-50%', y: '-50%', width: '200%', height: '200%'}, defs);
  el('feGaussianBlur', {stdDeviation: 3}, blur);

  var world = el('g', {'class': 'world'}, svg);     // масштабируемый слой (фон, кольца, маршруты)
  var screen = el('g', {'class': 'screen'}, svg);   // планеты и подписи — постоянного размера на экране

  // Звёздная пыль вдоль спиральных рукавов (детерминированно, чтобы карта не «прыгала»).
  var seed = 87;
  function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  var dust = el('g', {'class': 'dust'}, world);
  el('circle', {cx: 0, cy: 0, r: R * 0.98, fill: 'url(#gCore)'}, dust);
  for (var i = 0; i < 1100; i++) {
    var arm = i % 4, t = rnd();
    var rr = 0.06 + Math.pow(t, 0.75) * 0.9;
    var th = arm * Math.PI / 2 + rr * 5.2 + (rnd() - 0.5) * (0.9 - rr * 0.45);
    el('circle', {cx: (Math.cos(th) * rr * R).toFixed(1), cy: (Math.sin(th) * rr * R).toFixed(1), r: (0.6 + rnd() * 1.8).toFixed(2),
      fill: rnd() > 0.85 ? '#ffe3a8' : (rnd() > 0.5 ? '#9fc4ff' : '#d7d0ff'), opacity: (0.18 + rnd() * 0.5).toFixed(2)}, dust);
  }

  // Регионы: концентрические кольца + сектор Неизведанных Регионов.
  var ringLayer = el('g', {'class': 'rings'}, world);
  function arcPath(r0, r1, a0, a1) {
    var p = function (r, a) { a = a * Math.PI / 180; return (Math.cos(a) * r).toFixed(1) + ' ' + (Math.sin(a) * r).toFixed(1); };
    var large = (a1 - a0) > 180 ? 1 : 0;
    return 'M' + p(r0, a0) + 'L' + p(r1, a0) + 'A' + r1 + ' ' + r1 + ' 0 ' + large + ' 1 ' + p(r1, a1) +
      'L' + p(r0, a1) + 'A' + r0 + ' ' + r0 + ' 0 ' + large + ' 0 ' + p(r0, a0) + 'Z';
  }
  rings.slice().reverse().forEach(function (r) {
    el('circle', {cx: 0, cy: 0, r: warp(r.r) * R, 'class': 'ring ring-' + r.id, 'vector-effect': 'non-scaling-stroke'}, ringLayer);
  });
  if (unk) {
    el('path', {d: arcPath(warp(unk.r0) * R, 0.97 * R, unk.from, unk.to), 'class': 'unknown'}, ringLayer);
    el('path', {d: arcPath(warp(unk.r0) * R, 0.97 * R, unk.from, unk.to), 'class': 'unknown-hatch'}, ringLayer);
  }
  var labelLayer = el('g', {'class': 'region-labels'}, screen);
  var regionLabels = [], prev = 0;
  rings.forEach(function (r) {
    var mid = r.id === 'deep' ? 0 : (warp(prev) + warp(r.r)) / 2;
    regionLabels.push({x: 0, y: -mid * R + (r.id === 'deep' ? -R * 0.11 : 0), text: r.name, id: r.id});
    prev = r.r;
  });
  if (unk) {
    var ua = (unk.from + unk.to) / 2 * Math.PI / 180;
    regionLabels.push({x: Math.cos(ua) * 0.46 * R, y: Math.sin(ua) * 0.46 * R, text: unk.name, id: unk.id});
  }
  regionLabels.forEach(function (l) {
    l.node = el('text', {'class': 'region-label rl-' + l.id, 'text-anchor': 'middle'}, labelLayer);
    l.node.textContent = l.text.toUpperCase();
  });

  // Маршруты.
  var routeLayer = el('g', {'class': 'routes-layer'}, world);
  D.routes.forEach(function (rt) {
    var pts = rt.path.map(function (id) { return byId[id]; }).filter(Boolean);
    var d = pts.map(function (p, n) { return (n ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1); }).join('');
    rt.glow = el('path', {d: d, 'class': 'route-glow', stroke: rt.color, 'vector-effect': 'non-scaling-stroke'}, routeLayer);
    rt.node = el('path', {d: d, 'class': 'route', stroke: rt.color, 'vector-effect': 'non-scaling-stroke'}, routeLayer);
    rt.node.appendChild(doc.createElementNS(NS, 'title')).textContent = rt.name;
  });

  // Планеты.
  var planetLayer = el('g', {'class': 'planets'}, screen);
  var REP = D.factions.rep.color, CIS = D.factions.cis.color;
  function typeOf(p) { return D.types[p.type] || {name: p.type, color: '#ccc'}; }
  function sideText(c) {
    if (c.side === 'none') return 'нейтральная система';
    var parts = [];
    ORDER.forEach(function (k) { if (c[k]) parts.push(D.factions[k].short + ' ' + c[k] + '%'); });
    return parts.join(' | ');
  }
  function makeNode(p) {
    var type = typeOf(p);
    var gp = el('g', {'class': 'planet side-' + p.ctl.side + (p.major ? ' major' : '') + (p.capital ? ' capital' : '') + (p.ai ? ' ai' : ''),
      tabindex: 0, role: 'button', 'aria-label': p.name + ', ' + type.name + ', ' + (p.ai ? 'добавлена ИИ по новостям' : sideText(p.ctl)), 'data-id': p.id}, planetLayer);
    var rr = p.major ? 13 : 10;
    el('circle', {r: rr + 10, 'class': 'hit'}, gp);
    el('circle', {r: rr + 6, 'class': 'news-ring'}, gp);
    if (p.ai) {
      el('circle', {r: rr - 2, 'class': 'ai-ring'}, gp);
    } else if (p.ctl.side === 'none') {
      el('circle', {r: rr - 2, 'class': 'neutral-ring'}, gp);
    } else if (p.ctl.rep && p.ctl.cis) {
      // Спорная система: свечение делится по долям контроля.
      var circ = 2 * Math.PI * (rr - 2), repLen = circ * p.ctl.rep / (p.ctl.rep + p.ctl.cis);
      el('circle', {r: rr + 2, fill: REP, opacity: 0.18, filter: 'url(#soft)'}, gp);
      el('circle', {r: rr - 2, 'class': 'aura', stroke: CIS}, gp);
      el('circle', {r: rr - 2, 'class': 'aura', stroke: REP, 'stroke-dasharray': repLen.toFixed(2) + ' ' + circ.toFixed(2), transform: 'rotate(-90)'}, gp);
    } else {
      var col = p.ctl.side === 'rep' ? REP : CIS;
      el('circle', {r: rr + 3, fill: col, opacity: 0.32, filter: 'url(#soft)'}, gp);
      el('circle', {r: rr - 2, 'class': 'aura', stroke: col}, gp);
    }
    el('circle', {r: p.major ? 5.5 : 4.2, fill: type.color, 'class': 'core'}, gp);
    var badge = el('g', {'class': 'news-badge', transform: 'translate(' + (rr - 1) + ' ' + (-rr + 1) + ')'}, gp);
    el('circle', {r: 7}, badge);
    p.badgeText = el('text', {y: 3.5, 'text-anchor': 'middle'}, badge);
    var left = p.label === 'left';
    var label = el('text', {x: left ? -(rr + 3) : rr + 3, y: 4, 'class': 'plabel', 'text-anchor': left ? 'end' : null}, gp);
    label.textContent = p.name + (p.ai ? ' ✦' : '');
    p.node = gp;
  }
  function buildPlanets() {
    planetLayer.textContent = '';
    planets.forEach(makeNode);
    markNews();
    applyFilters();
    if (selected) { selected = byId[selected.id] || null; if (selected) { selected.node.classList.add('selected'); planetLayer.appendChild(selected.node); } }
    render();
  }

  /* ---------- вид, зум и перемещение ---------- */
  function measure() {
    var b = wrap.getBoundingClientRect();
    view.w = b.width || 800; view.h = b.height || 600;   // запасные размеры, пока страница не отрисована
    view.fit = Math.min(view.w, view.h) / (2 * R * 1.04);
  }
  function fit(animate) { measure(); setView(1, view.w / 2, view.h / 2, animate); }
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
    var offX = (window.innerWidth > 760 && !$('panel').hidden) ? -150 : 0;
    var offY = window.innerWidth <= 760 ? -view.h * 0.18 : 0;
    setView(k, view.w / 2 + offX - p.x * s, view.h / 2 + offY - p.y * s, true);
  }
  function render() {
    var s = scale();
    world.setAttribute('transform', 'translate(' + view.tx.toFixed(2) + ' ' + view.ty.toFixed(2) + ') scale(' + s.toFixed(5) + ')');
    var m = Math.max(0.62, Math.min(1, s / 0.36));   // на маленьком экране значки планет чуть меньше
    planets.forEach(function (p) {
      if (p.node) p.node.setAttribute('transform', 'translate(' + (p.x * s + view.tx).toFixed(1) + ' ' + (p.y * s + view.ty).toFixed(1) + ')' + (m < 1 ? ' scale(' + m.toFixed(3) + ')' : ''));
    });
    regionLabels.forEach(function (l) {
      l.node.setAttribute('x', (l.x * s + view.tx).toFixed(1));
      l.node.setAttribute('y', (l.y * s + view.ty).toFixed(1));
    });
    svg.classList.toggle('zoomed', view.k >= LABEL_ZOOM);
    svg.classList.toggle('far', view.k < 1.6);
    svg.classList.toggle('tiny', s < 0.3);   // телефон, вся Галактика — подписи только по наведению/выбору
    $('zoomLabel').textContent = 'Зум: ' + Math.round(view.k * 100) + '%';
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
      if (!moved) { moved = true; svg.classList.add('dragging'); try { svg.setPointerCapture(e.pointerId); } catch (err) { /* нет захвата — не страшно */ } }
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

  $('zoomIn').onclick = function () { zoomAt(1.6, view.w / 2, view.h / 2, true); };
  $('zoomOut').onclick = function () { zoomAt(1 / 1.6, view.w / 2, view.h / 2, true); };
  $('zoomFit').onclick = function () { fit(true); };
  svg.addEventListener('keydown', function (e) {
    if (e.target !== svg) return;
    var step = 60;
    var map = {ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]};
    if (map[e.key]) { e.preventDefault(); setView(view.k, view.tx + map[e.key][0], view.ty + map[e.key][1], true); }
    else if (e.key === '+' || e.key === '=') zoomAt(1.4, view.w / 2, view.h / 2, true);
    else if (e.key === '-' || e.key === '_') zoomAt(1 / 1.4, view.w / 2, view.h / 2, true);
    else if (e.key === '0') fit(true);
  });

  /* ---------- выбор планеты и карточка ---------- */
  planetLayer.addEventListener('click', function (e) {
    var n = e.target.closest && e.target.closest('.planet');
    if (!n || moved) return;
    select(n.getAttribute('data-id'), false);
  });
  planetLayer.addEventListener('keydown', function (e) {
    var n = e.target.closest && e.target.closest('.planet');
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

  var cardGlobe = null;
  function select(id, center) {
    if (selected && selected.node) selected.node.classList.remove('selected');
    var was = selected;
    selected = id ? byId[id] || null : null;
    var panel = $('panel');
    if (!selected) {
      panel.hidden = true;
      if (cardGlobe) { cardGlobe.destroy(); cardGlobe = null; }
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      return;
    }
    selected.node.classList.add('selected');
    planetLayer.appendChild(selected.node);
    panel.hidden = false;
    if (was !== selected || !cardGlobe) photo(selected);
    cardBody();
    history.replaceState(null, '', '#' + encodeURIComponent(selected.id));
    if (center) centerOn(selected);
  }
  // «Фото» планеты в карточке — маленький живой шар, его тоже можно крутить.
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
  function cardBody() {
    var p = selected; if (!p) return;
    var body = $('panelBody'), type = typeOf(p);
    var region = regions[p.region] ? regions[p.region].name : '—';
    var c = p.ctl, bar = '';
    if (p.ai) {
      bar = '<p class="ai-note">✦ Добавлена ИИ по новостям' + (p.approx ? ' · <b>примерное положение</b>' : ' · положение подтверждено') + '</p>';
    } else if (c.side === 'none') {
      bar = '<div class="ctl-none">Нейтральная система — не контролируется ни ' +
        (SIDE === 'cis' ? 'Конфедерацией, ни Республикой' : 'Республикой, ни КНС') + '</div>';
    } else {
      var rest = Math.max(0, 100 - c.rep - c.cis), a = ORDER[0], b = ORDER[1];
      bar = '<div class="ctl-bar" role="img" aria-label="' + esc(sideText(c)) + '">' +
        (c[a] ? '<span class="' + a + '" style="width:' + c[a] + '%"></span>' : '') +
        (rest ? '<span class="free" style="width:' + rest + '%"></span>' : '') +
        (c[b] ? '<span class="' + b + '" style="width:' + c[b] + '%"></span>' : '') + '</div>' +
        '<div class="ctl-legend"><span class="t-' + a + '">' + esc(D.factions[a].short) + ' ' + c[a] + '%</span>' +
        (rest ? '<span class="t-free">ничьё ' + rest + '%</span>' : '') +
        '<span class="t-' + b + '">' + esc(D.factions[b].short) + ' ' + c[b] + '%</span></div>';
    }
    var stat = p.ai ? '' : '<p class="p-status s-' + c.side + '">' + esc(STATUS[c.side]) + '</p>';
    var routes = p.routes.length ? p.routes.map(function (rt) {
      return '<button type="button" class="route-chip" data-route="' + esc(rt.id) + '" style="--c:' + esc(rt.color) + '">' + esc(rt.name) + '</button>';
    }).join('') : '<span class="muted">в стороне от больших маршрутов</span>';
    var list = newsBy[p.id] || [];
    var near = p.ai && byId[p.near] ? byId[p.near].name : '';
    body.innerHTML = '<button type="button" class="close" aria-label="Закрыть">×</button>' +
      '<h2 id="panelName">' + esc(p.name) + '</h2><p class="p-type"><i style="background:' + esc(type.color) + '"></i>' + esc(type.name) + ' · ' + esc(region) + '</p>' +
      '<button type="button" class="orbit-btn">🪐 На орбиту — покрутить планету</button>' +
      stat + bar +
      (p.about ? '<p class="p-about">' + esc(p.about) + '</p>' : '') +
      (near ? '<p class="muted">Рядом: ' + esc(near) + '</p>' : '') +
      '<h3 class="cap">Новости' + (list.length ? ' <small>' + list.length + '</small>' : '') + '</h3>' +
      (list.length ? '<ul class="news-list">' + list.slice(0, 8).map(function (n) { return newsItem(n, false); }).join('') + '</ul>'
        : '<p class="muted">' + (Cloud ? 'Пока новостей об этой планете нет.' : 'Новости не подключены.') + '</p>') +
      (p.ai && isOwner ? aiTools(p) : '') +
      (p.grid ? '<dl class="p-facts"><dt>Квадрат</dt><dd>' + esc(p.grid) + '</dd></dl>' : '') +
      (p.ai ? '' : '<h3 class="cap">Маршруты</h3><div class="p-routes">' + routes + '</div>') +
      '<button type="button" class="focus">◎ Показать на карте</button>';
    body.querySelector('.close').onclick = function () { select(null); };
    body.querySelector('.focus').onclick = function () { centerOn(selected, 3.2); };
    body.querySelector('.orbit-btn').onclick = function () { openOrbit(selected); };
    Array.prototype.forEach.call(body.querySelectorAll('[data-route]'), function (b) {
      b.onclick = function () { setRoute(b.getAttribute('data-route')); };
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
      '<label>Регион<select name="region">' + options(regs, p.region) + '</select></label>' +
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
    $('orbitKicker').textContent = (regions[p.region] ? regions[p.region].name : '') + (p.grid ? ' · квадрат ' + p.grid : '');
    $('orbitName').textContent = p.name;
    $('orbitSub').textContent = type.name + (p.ai ? ' · добавлена ИИ' : ' · ' + sideText(p.ctl));
    var list = newsBy[p.id] || [];
    $('orbitInfo').innerHTML = (p.about ? '<p>' + esc(p.about) + '</p>' : '') +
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
    });
  }
  function renderNewsList() {
    var box = $('newsSection');
    var fresh = news.filter(function (n) { return Date.now() - n.at < FRESH_MS; });
    var show = (fresh.length ? fresh : news).slice(0, 5);
    box.hidden = !show.length;
    $('newsCount').textContent = fresh.length ? fresh.length + ' за 3 дня' : '';
    $('newsList').innerHTML = show.map(function (n) { return newsItem(n, true); }).join('');
    var chip = doc.querySelector('#factionFilter [data-side="news"] small');
    if (chip) chip.textContent = String(planets.filter(function (p) { return (newsBy[p.id] || []).length; }).length);
  }
  $('newsList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-go]');
    if (b) { closeSide(); select(b.getAttribute('data-go'), true); }
  });

  /* ---------- легенда и фильтры ---------- */
  function renderStats() {
    var counts = {rep: 0, cis: 0, contested: 0, none: 0};
    base.forEach(function (p) { counts[p.ctl.side]++; });
    var a = ORDER[0], b = ORDER[1];
    $('stats').innerHTML =
      '<span class="st st-' + a + '"><b>' + counts[a] + '</b> ' + esc(D.factions[a].short) + '</span>' +
      '<span class="st st-con"><b>' + counts.contested + '</b> спорных</span>' +
      '<span class="st st-' + b + '"><b>' + counts[b] + '</b> ' + esc(D.factions[b].short) + '</span>' +
      '<span class="st st-none"><b>' + counts.none + '</b> нейтр.</span>';
    var sides = [['all', 'Все', planets.length], [a, D.factions[a].name, counts[a]], [b, D.factions[b].name, counts[b]],
      ['contested', 'Спорные', counts.contested], ['none', 'Нейтральные', counts.none], ['news', '📰 С новостями', 0]];
    $('factionFilter').innerHTML = sides.map(function (s) {
      return '<button type="button" class="chip f-' + s[0] + '" data-side="' + s[0] + '" aria-pressed="' + (s[0] === filters.side) + '">' +
        esc(s[1]) + ' <small>' + s[2] + '</small></button>';
    }).join('');
    var typeCount = {}; planets.forEach(function (p) { typeCount[p.type] = (typeCount[p.type] || 0) + 1; });
    $('typeList').innerHTML = Object.keys(D.types).map(function (k) {
      return '<button type="button" class="type" data-type="' + esc(k) + '" aria-pressed="' + !!filters.types[k] + '">' +
        '<i style="background:' + esc(D.types[k].color) + '"></i>' + esc(D.types[k].name) + '<small>' + (typeCount[k] || 0) + '</small></button>';
    }).join('');
    renderNewsList();
  }
  $('factionFilter').addEventListener('click', function (e) {
    var b = e.target.closest('[data-side]'); if (!b) return;
    filters.side = b.getAttribute('data-side');
    Array.prototype.forEach.call(this.children, function (c) { c.setAttribute('aria-pressed', String(c === b)); });
    applyFilters();
  });
  $('typeList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-type]'); if (!b) return;
    var k = b.getAttribute('data-type');
    filters.types[k] = !filters.types[k];
    b.setAttribute('aria-pressed', String(!!filters.types[k]));
    applyFilters();
  });
  $('routeList').innerHTML = D.routes.map(function (rt) {
    return '<button type="button" class="route-item" data-route="' + esc(rt.id) + '" aria-pressed="false" style="--c:' + esc(rt.color) + '">' +
      '<i></i>' + esc(rt.name) + '</button>';
  }).join('');
  $('routeList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-route]'); if (b) setRoute(b.getAttribute('data-route'));
  });
  $('routesOn').addEventListener('change', function () {
    filters.routes = this.checked; svg.classList.toggle('no-routes', !this.checked);
    if (!this.checked) setRoute(null);
  });
  function setRoute(id) {
    filters.route = (id && filters.route !== id) ? id : null;
    if (filters.route && !filters.routes) { $('routesOn').checked = true; filters.routes = true; svg.classList.remove('no-routes'); }
    Array.prototype.forEach.call($('routeList').children, function (c) {
      c.setAttribute('aria-pressed', String(c.getAttribute('data-route') === filters.route));
    });
    D.routes.forEach(function (rt) {
      var on = rt.id === filters.route;
      rt.node.classList.toggle('active', on); rt.glow.classList.toggle('active', on);
    });
    svg.classList.toggle('route-focus', !!filters.route);
    applyFilters();
  }
  function applyFilters() {
    var anyType = Object.keys(filters.types).some(function (k) { return filters.types[k]; });
    var route = filters.route ? D.routes.filter(function (r) { return r.id === filters.route; })[0] : null;
    planets.forEach(function (p) {
      if (!p.node) return;
      var side = filters.side === 'all' || (filters.side === 'news' ? (newsBy[p.id] || []).length > 0 : !p.ai && p.ctl.side === filters.side);
      var ok = side && (!anyType || filters.types[p.type]) && (!route || route.path.indexOf(p.id) >= 0);
      p.node.classList.toggle('dim', !ok);
      p.node.classList.toggle('hl', ok && (anyType || filters.side !== 'all' || !!route));
    });
  }

  /* ---------- поиск ---------- */
  var search = $('search'), results = $('searchResults');
  function findPlanets(q) {
    q = norm(q); if (!q) return [];
    return planets.filter(function (p) { return norm(p.name).indexOf(q) >= 0; })
      .sort(function (a, b) { return norm(a.name).indexOf(q) - norm(b.name).indexOf(q) || a.name.localeCompare(b.name, 'ru'); })
      .slice(0, 8);
  }
  search.addEventListener('input', function () {
    var list = findPlanets(search.value);
    if (!search.value.trim()) { results.hidden = true; return; }
    results.innerHTML = list.length ? list.map(function (p) {
      return '<button type="button" role="option" data-id="' + esc(p.id) + '"><i style="background:' + esc(typeOf(p).color) + '"></i>' +
        esc(p.name) + '<small>' + esc(p.ai ? 'добавлена ИИ' : sideText(p.ctl)) + '</small></button>';
    }).join('') : '<p class="muted">Такой системы на карте нет</p>';
    results.hidden = false;
  });
  search.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var l = findPlanets(search.value); if (l[0]) go(l[0].id); }
  });
  results.addEventListener('click', function (e) {
    var b = e.target.closest('[data-id]'); if (b) go(b.getAttribute('data-id'));
  });
  function go(id) { results.hidden = true; search.value = ''; closeSide(); select(id, true); }

  /* ---------- боковая панель на телефоне ---------- */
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
      renderStats();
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
      var oldFit = view.fit, ow = view.w, oh = view.h; measure();
      var f = view.fit / oldFit;
      view.tx = view.w / 2 + (view.tx - ow / 2) * f; view.ty = view.h / 2 + (view.ty - oh / 2) * f;
      render();
    }, 80);
  });
  buildPlanets();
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
    openOrbit: openOrbit, closeOrbit: closeOrbit, apply: apply, get news() { return news; }, side: SIDE
  };
})();
