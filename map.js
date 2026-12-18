/* Карта Галактики — самостоятельная страница (map.html).
   Не использует скрипты основного сайта, облако и данные «Голоса Корусанта» / «Вестника КНС». Данные — map-data.js. */
(function () {
  'use strict';
  var D = window.VocGalaxyData;
  var NS = 'http://www.w3.org/2000/svg';
  var R = 1000;                 // радиус Галактики в мировых единицах
  var MIN = 0.6, MAX = 10;      // пределы зума (1 = вся Галактика)
  var LABEL_ZOOM = 1.8;         // с какого зума подписываются небольшие системы
  var doc = document;
  var $ = function (id) { return doc.getElementById(id); };

  if (!D || !Array.isArray(D.planets)) {
    doc.body.insertAdjacentHTML('afterbegin', '<p class="fatal">Не удалось загрузить данные карты.</p>');
    return;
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

  /* ---------- данные ---------- */
  var regions = {}; D.regions.forEach(function (r) { regions[r.id] = r; });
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
  var planets = D.planets.map(function (p) {
    var a = angleOf(p) * Math.PI / 180;
    var q = Object.assign({}, p);
    q.x = Math.cos(a) * warp(p.r) * R;
    q.y = Math.sin(a) * warp(p.r) * R;
    q.ctl = controlOf(p);
    q.routes = [];
    return q;
  });
  var byId = {}; planets.forEach(function (p) { byId[p.id] = p; });
  D.routes.forEach(function (rt) {
    rt.path.forEach(function (id) { if (byId[id]) byId[id].routes.push(rt); });
  });

  /* ---------- состояние ---------- */
  var svg = $('galaxy'), wrap = $('mapWrap');
  var view = {k: 1, tx: 0, ty: 0, fit: 1, w: 0, h: 0};
  var filters = {side: 'all', types: {}, route: null, routes: true};
  var selected = null;

  /* ---------- построение SVG ---------- */
  var defs = el('defs', {}, svg);
  var g = el('radialGradient', {id: 'gCore'}, defs);
  el('stop', {offset: '0', 'stop-color': '#fff4d6', 'stop-opacity': '0.95'}, g);
  el('stop', {offset: '0.12', 'stop-color': '#ffd98a', 'stop-opacity': '0.55'}, g);
  el('stop', {offset: '0.4', 'stop-color': '#6a4cff', 'stop-opacity': '0.16'}, g);
  el('stop', {offset: '1', 'stop-color': '#0a1030', 'stop-opacity': '0'}, g);
  var gf = el('radialGradient', {id: 'gFog'}, defs);
  el('stop', {offset: '0.2', 'stop-color': '#1a0f2e', 'stop-opacity': '0.0'}, gf);
  el('stop', {offset: '1', 'stop-color': '#1a0f2e', 'stop-opacity': '0.75'}, gf);
  var pat = el('pattern', {id: 'hatch', width: 14, height: 14, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(35)'}, defs);
  el('line', {x1: 0, y1: 0, x2: 0, y2: 14, stroke: '#7d6aa8', 'stroke-width': 1.2, 'stroke-opacity': 0.25}, pat);
  var blur = el('filter', {id: 'soft', x: '-50%', y: '-50%', width: '200%', height: '200%'}, defs);
  el('feGaussianBlur', {stdDeviation: 3}, blur);

  var world = el('g', {'class': 'world'}, svg);     // масштабируемый слой (фон, кольца, маршруты)
  var screen = el('g', {'class': 'screen'}, svg);   // планеты и подписи — постоянного размера на экране

  // Звёздная пыль вдоль спиральных рукавов (детерминированно — без Math.random, чтобы карта не «прыгала»).
  var seed = 87;
  function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  var dust = el('g', {'class': 'dust'}, world);
  el('circle', {cx: 0, cy: 0, r: R * 0.98, fill: 'url(#gCore)'}, dust);
  for (var i = 0; i < 1100; i++) {
    var arm = i % 4, t = rnd();
    var rr = 0.06 + Math.pow(t, 0.75) * 0.9;
    var th = arm * Math.PI / 2 + rr * 5.2 + (rnd() - 0.5) * (0.9 - rr * 0.45);
    var x = Math.cos(th) * rr * R, y = Math.sin(th) * rr * R;
    el('circle', {cx: x.toFixed(1), cy: y.toFixed(1), r: (0.6 + rnd() * 1.8).toFixed(2),
      fill: rnd() > 0.85 ? '#ffe3a8' : (rnd() > 0.5 ? '#9fc4ff' : '#d7d0ff'), opacity: (0.18 + rnd() * 0.5).toFixed(2)}, dust);
  }

  // Регионы: концентрические кольца + сектор Неизведанных Регионов.
  var ringLayer = el('g', {'class': 'rings'}, world);
  var rings = D.regions.filter(function (r) { return r.from == null; });
  var unk = D.regions.filter(function (r) { return r.from != null; })[0];
  function arcPath(r0, r1, a0, a1) {
    var p = function (r, a) { a = a * Math.PI / 180; return (Math.cos(a) * r).toFixed(1) + ' ' + (Math.sin(a) * r).toFixed(1); };
    var large = (a1 - a0) > 180 ? 1 : 0;
    return 'M' + p(r0, a0) + 'L' + p(r1, a0) + 'A' + r1 + ' ' + r1 + ' 0 ' + large + ' 1 ' + p(r1, a1) +
      'L' + p(r0, a1) + 'A' + r0 + ' ' + r0 + ' 0 ' + large + ' 0 ' + p(r0, a0) + 'Z';
  }
  rings.slice().reverse().forEach(function (r, idx) {
    el('circle', {cx: 0, cy: 0, r: warp(r.r) * R, 'class': 'ring ring-' + r.id, 'vector-effect': 'non-scaling-stroke'}, ringLayer);
  });
  if (unk) {
    el('path', {d: arcPath(warp(unk.r0) * R, 0.97 * R, unk.from, unk.to), 'class': 'unknown'}, ringLayer);
    el('path', {d: arcPath(warp(unk.r0) * R, 0.97 * R, unk.from, unk.to), 'class': 'unknown-hatch'}, ringLayer);
  }
  // Подписи колец — вдоль северного луча, посередине каждого кольца.
  var labelLayer = el('g', {'class': 'region-labels'}, screen);
  var regionLabels = [];
  var prev = 0;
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
  planets.forEach(function (p) {
    var type = D.types[p.type] || {name: p.type, color: '#ccc'};
    var gp = el('g', {'class': 'planet side-' + p.ctl.side + (p.major ? ' major' : '') + (p.capital ? ' capital' : ''), tabindex: 0, role: 'button',
      'aria-label': p.name + ', ' + type.name + ', ' + sideText(p.ctl), 'data-id': p.id}, planetLayer);
    var rr = p.major ? 13 : 10;
    el('circle', {r: rr + 10, 'class': 'hit'}, gp);
    if (p.ctl.side === 'none') {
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
    var left = p.label === 'left';
    var label = el('text', {x: left ? -(rr + 3) : rr + 3, y: 4, 'class': 'plabel', 'text-anchor': left ? 'end' : null}, gp);
    label.textContent = p.name;
    p.node = gp;
  });

  function sideText(c) {
    if (c.side === 'none') return 'нейтральная система';
    var parts = [];
    if (c.rep) parts.push(D.factions.rep.short + ' ' + c.rep + '%');
    if (c.cis) parts.push(D.factions.cis.short + ' ' + c.cis + '%');
    return parts.join(' | ');
  }

  /* ---------- вид, зум и перемещение ---------- */
  function measure() {
    var b = wrap.getBoundingClientRect();
    view.w = b.width || 800; view.h = b.height || 600;   // запасные размеры, пока страница не отрисована
    view.fit = Math.min(view.w, view.h) / (2 * R * 1.04);
  }
  function fit(animate) {
    measure();
    setView(1, view.w / 2, view.h / 2, animate);
  }
  function scale() { return view.fit * view.k; }
  var anim = 0;
  function setView(k, tx, ty, animate) {
    k = Math.max(MIN, Math.min(MAX, k));
    if (!animate || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      cancelAnimationFrame(anim); view.k = k; view.tx = tx; view.ty = ty; render(); return;
    }
    var s = {k: view.k, tx: view.tx, ty: view.ty}, t0 = performance.now();
    cancelAnimationFrame(anim);
    (function step(now) {
      var t = Math.min(1, (now - t0) / 380), e = 1 - Math.pow(1 - t, 3);
      view.k = s.k + (k - s.k) * e; view.tx = s.tx + (tx - s.tx) * e; view.ty = s.ty + (ty - s.ty) * e;
      render();
      if (t < 1) anim = requestAnimationFrame(step);
    })(t0);
  }
  function zoomAt(factor, sx, sy, animate) {
    var k = Math.max(MIN, Math.min(MAX, view.k * factor));
    var f = k / view.k;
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
      p.node.setAttribute('transform', 'translate(' + (p.x * s + view.tx).toFixed(1) + ' ' + (p.y * s + view.ty).toFixed(1) + ')' + (m < 1 ? ' scale(' + m.toFixed(3) + ')' : ''));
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

  // Колесо мыши / тачпад.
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
    cancelAnimationFrame(anim);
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
    if (e.target.closest && e.target.closest('.planet')) return;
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
  doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') { select(null); closeSide(); } });

  function select(id, center) {
    if (selected) selected.node.classList.remove('selected');
    selected = id ? byId[id] || null : null;
    var panel = $('panel');
    if (!selected) {
      panel.hidden = true;
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      return;
    }
    selected.node.classList.add('selected');
    planetLayer.appendChild(selected.node);
    panel.innerHTML = card(selected);
    panel.hidden = false;
    history.replaceState(null, '', '#' + encodeURIComponent(selected.id));
    panel.querySelector('.close').onclick = function () { select(null); };
    panel.querySelector('.focus').onclick = function () { centerOn(selected, 3.2); };
    Array.prototype.forEach.call(panel.querySelectorAll('[data-route]'), function (b) {
      b.onclick = function () { setRoute(b.getAttribute('data-route')); };
    });
    if (center) centerOn(selected);
  }
  function card(p) {
    var type = D.types[p.type] || {name: p.type, color: '#ccc'};
    var region = regions[p.region] ? regions[p.region].name : '—';
    var c = p.ctl, bar;
    if (c.side === 'none') {
      bar = '<div class="ctl-none">Нейтральная система — не контролируется ни Республикой, ни КНС</div>';
    } else {
      var rest = Math.max(0, 100 - c.rep - c.cis);
      bar = '<div class="ctl-bar" role="img" aria-label="' + esc(sideText(c)) + '">' +
        (c.rep ? '<span class="rep" style="width:' + c.rep + '%"></span>' : '') +
        (rest ? '<span class="free" style="width:' + rest + '%"></span>' : '') +
        (c.cis ? '<span class="cis" style="width:' + c.cis + '%"></span>' : '') + '</div>' +
        '<div class="ctl-legend"><span class="t-rep">' + esc(D.factions.rep.short) + ' ' + c.rep + '%</span>' +
        (rest ? '<span class="t-free">ничьё ' + rest + '%</span>' : '') +
        '<span class="t-cis">' + esc(D.factions.cis.short) + ' ' + c.cis + '%</span></div>';
    }
    var status = {rep: 'Под контролем Республики', cis: 'Под контролем КНС', contested: 'Спорная система — идут бои', none: 'Нейтралитет'}[c.side];
    var routes = p.routes.length ? p.routes.map(function (rt) {
      return '<button type="button" class="route-chip" data-route="' + esc(rt.id) + '" style="--c:' + esc(rt.color) + '">' + esc(rt.name) + '</button>';
    }).join('') : '<span class="muted">в стороне от больших маршрутов</span>';
    return '<button type="button" class="close" aria-label="Закрыть">×</button>' +
      '<div class="p-head"><span class="p-orb" style="--t:' + esc(type.color) + ';--f:' + esc(c.side === 'rep' ? REP : c.side === 'cis' ? CIS : c.side === 'contested' ? '#c77dff' : '#59617a') + '"></span>' +
      '<div><h2 id="panelName">' + esc(p.name) + '</h2><p class="p-type">' + esc(type.name) + ' · ' + esc(region) + '</p></div></div>' +
      '<p class="p-status s-' + c.side + '">' + esc(status) + '</p>' + bar +
      (p.about ? '<p class="p-about">' + esc(p.about) + '</p>' : '') +
      '<dl class="p-facts">' +
      (p.grid ? '<dt>Квадрат</dt><dd>' + esc(p.grid) + '</dd>' : '') +
      '<dt>Регион</dt><dd>' + esc(region) + '</dd></dl>' +
      '<h3 class="cap">Маршруты</h3><div class="p-routes">' + routes + '</div>' +
      '<button type="button" class="focus">◎ Показать на карте</button>';
  }

  /* ---------- легенда и фильтры ---------- */
  var counts = {rep: 0, cis: 0, contested: 0, none: 0};
  planets.forEach(function (p) { counts[p.ctl.side]++; });
  $('stats').innerHTML =
    '<span class="st st-rep"><b>' + counts.rep + '</b> ' + esc(D.factions.rep.short) + '</span>' +
    '<span class="st st-con"><b>' + counts.contested + '</b> спорных</span>' +
    '<span class="st st-cis"><b>' + counts.cis + '</b> ' + esc(D.factions.cis.short) + '</span>' +
    '<span class="st st-none"><b>' + counts.none + '</b> нейтр.</span>';

  var sides = [['all', 'Все', planets.length], ['rep', D.factions.rep.name, counts.rep], ['cis', D.factions.cis.name, counts.cis],
    ['contested', 'Спорные', counts.contested], ['none', 'Нейтральные', counts.none]];
  $('factionFilter').innerHTML = sides.map(function (s) {
    return '<button type="button" class="chip f-' + s[0] + '" data-side="' + s[0] + '" aria-pressed="' + (s[0] === 'all') + '">' +
      esc(s[1]) + ' <small>' + s[2] + '</small></button>';
  }).join('');
  $('factionFilter').addEventListener('click', function (e) {
    var b = e.target.closest('[data-side]'); if (!b) return;
    filters.side = b.getAttribute('data-side');
    Array.prototype.forEach.call(this.children, function (c) { c.setAttribute('aria-pressed', String(c === b)); });
    applyFilters();
  });

  var typeCount = {}; planets.forEach(function (p) { typeCount[p.type] = (typeCount[p.type] || 0) + 1; });
  $('typeList').innerHTML = Object.keys(D.types).map(function (k) {
    return '<button type="button" class="type" data-type="' + esc(k) + '" aria-pressed="false">' +
      '<i style="background:' + esc(D.types[k].color) + '"></i>' + esc(D.types[k].name) + '<small>' + (typeCount[k] || 0) + '</small></button>';
  }).join('');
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
      var ok = (filters.side === 'all' || p.ctl.side === filters.side) &&
        (!anyType || filters.types[p.type]) &&
        (!route || route.path.indexOf(p.id) >= 0);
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
      var t = D.types[p.type] || {color: '#ccc', name: ''};
      return '<button type="button" role="option" data-id="' + esc(p.id) + '"><i style="background:' + esc(t.color) + '"></i>' +
        esc(p.name) + '<small>' + esc(sideText(p.ctl)) + '</small></button>';
    }).join('') : '<p class="muted">Такой системы на карте нет</p>';
    results.hidden = false;
  });
  search.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var l = findPlanets(search.value); if (l[0]) go(l[0].id); }
  });
  results.addEventListener('click', function (e) {
    var b = e.target.closest('[data-id]'); if (b) go(b.getAttribute('data-id'));
  });
  function go(id) {
    results.hidden = true; search.value = '';
    closeSide();
    select(id, true);
  }

  /* ---------- боковая панель на телефоне ---------- */
  var side = $('side'), sideToggle = $('sideToggle');
  sideToggle.onclick = function () {
    var open = !side.classList.contains('open');
    side.classList.toggle('open', open);
    sideToggle.setAttribute('aria-expanded', String(open));
  };
  function closeSide() { side.classList.remove('open'); sideToggle.setAttribute('aria-expanded', 'false'); }

  /* ---------- бегущая строка ---------- */
  var items = (D.ticker || []).map(function (t) {
    return '<span class="tk"><b class="tag">[' + esc(t[0]) + ']</b> ' + esc(t[1]) + '</span><span class="sep" aria-hidden="true">◆</span>';
  }).join('');
  var tick = $('ticker');
  tick.innerHTML = '<div class="ticker-part">' + items + '</div><div class="ticker-part" aria-hidden="true">' + items + '</div>';
  tick.style.setProperty('--dur', Math.max(40, (D.ticker || []).length * 9) + 's');

  /* ---------- старт ---------- */
  if (D.title) { $('mapTitle').textContent = D.title; }
  if (D.subtitle) { $('mapSubtitle').textContent = D.subtitle; }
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
  fit(false);
  var start = decodeURIComponent((location.hash || '').slice(1));
  if (start && byId[start]) select(start, true);

  window.VocGalaxyMap = {planets: planets, select: select, setView: setView, view: view, filters: filters};
})();
