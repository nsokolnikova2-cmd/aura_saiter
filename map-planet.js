/* Карта Галактики — внешний вид планет: «фото» и 3D-шар, который можно крутить.
   Поверхность рисуется программно по типу планеты (у каждой своё «зерно», поэтому двух одинаковых нет):
   материки и океаны, пески, лёд, лава, города с огнями ночной стороны, полосы газового гиганта, кристаллы…
   Работает без библиотек и без сети. В тестах (без canvas) просто ничего не рисует. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VocPlanetArt = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------- шум ---------- */
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    var s = seed >>> 0 || 1;
    return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }
  function makeNoise(seed) {
    var r = rng(seed), perm = new Uint8Array(512), vals = new Float32Array(256), i;
    var p = []; for (i = 0; i < 256; i++) { p.push(i); vals[i] = r(); }
    for (i = 255; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = p[i]; p[i] = p[j]; p[j] = t; }
    for (i = 0; i < 512; i++) perm[i] = p[i & 255];
    function fade(t) { return t * t * (3 - 2 * t); }
    function noise(x, y, z) {
      var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      var xf = x - xi, yf = y - yi, zf = z - zi;
      var X = xi & 255, Y = yi & 255, Z = zi & 255;
      var u = fade(xf), v = fade(yf), w = fade(zf);
      var a = perm[X] + Y, aa = perm[a] + Z, ab = perm[a + 1] + Z;
      var b = perm[X + 1] + Y, ba = perm[b] + Z, bb = perm[b + 1] + Z;
      var x1 = vals[perm[aa]] + (vals[perm[ba]] - vals[perm[aa]]) * u;
      var x2 = vals[perm[ab]] + (vals[perm[bb]] - vals[perm[ab]]) * u;
      var y1 = x1 + (x2 - x1) * v;
      var x3 = vals[perm[aa + 1]] + (vals[perm[ba + 1]] - vals[perm[aa + 1]]) * u;
      var x4 = vals[perm[ab + 1]] + (vals[perm[bb + 1]] - vals[perm[ab + 1]]) * u;
      var y2 = x3 + (x4 - x3) * v;
      return y1 + (y2 - y1) * w;
    }
    function fbm(x, y, z, oct) {
      var sum = 0, amp = 0.5, f = 1, norm = 0;
      for (var o = 0; o < oct; o++) { sum += amp * noise(x * f, y * f, z * f); norm += amp; amp *= 0.5; f *= 2.03; }
      return sum / norm;
    }
    function ridged(x, y, z, oct) {
      var sum = 0, amp = 0.5, f = 1, norm = 0;
      for (var o = 0; o < oct; o++) { var n = 1 - Math.abs(noise(x * f, y * f, z * f) * 2 - 1); sum += amp * n * n; norm += amp; amp *= 0.5; f *= 2.1; }
      return sum / norm;
    }
    // Ячеистый шум (кратеры, кристаллы): расстояние до ближайшей и второй точки.
    function cells(x, y, z) {
      var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), d1 = 9, d2 = 9, id = 0;
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) for (var dz = -1; dz <= 1; dz++) {
        var cx = xi + dx, cy = yi + dy, cz = zi + dz;
        var h = perm[(perm[(perm[cx & 255] + cy) & 255] + cz) & 255];
        var px = cx + vals[h], py = cy + vals[(h + 71) & 255], pz = cz + vals[(h + 149) & 255];
        var d = (px - x) * (px - x) + (py - y) * (py - y) + (pz - z) * (pz - z);
        if (d < d1) { d2 = d1; d1 = d; id = h; } else if (d < d2) d2 = d;
      }
      return [Math.sqrt(d1), Math.sqrt(d2), id / 255];
    }
    return {noise: noise, fbm: fbm, ridged: ridged, cells: cells};
  }

  /* ---------- цвета ---------- */
  function hex(c) { var n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function mix(a, b, t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function ramp(stops, t) {
    if (t <= stops[0][0]) return stops[0][1];
    for (var i = 1; i < stops.length; i++) if (t <= stops[i][0]) return mix(stops[i - 1][1], stops[i][1], (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
    return stops[stops.length - 1][1];
  }
  function smooth(a, b, t) { t = (t - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
  function shiftHue(c, deg) {
    if (!deg) return c;
    var r = c[0] / 255, g = c[1] / 255, b = c[2] / 255, max = Math.max(r, g, b), min = Math.min(r, g, b), h, s, l = (max + min) / 2;
    if (max === min) return c;
    var d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h = h / 6 + deg / 360; h -= Math.floor(h);
    function f(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    return [f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255];
  }
  var C = function (list) { return list.map(function (s) { return [s[0], hex(s[1])]; }); };
  var OCEAN = C([[0, '#071a3d'], [0.7, '#0f3f7a'], [1, '#2a78b8']]);

  // Атмосфера (цвет свечения по краю) по типу.
  var ATMO = {urban: '#ffd9a0', desert: '#ffc27a', ocean: '#6fb8ff', volcano: '#ff6a3a', ice: '#cfefff', forest: '#8fd0ff',
    gas: '#f2c6ff', crystal: '#7ffff0', dark: '#a070ff', swamp: '#b8d08a', rocky: '#c9c2b8'};

  /* ---------- поверхность по типу ---------- */
  // Возвращает функцию (x,y,z — точка на сфере, lat — широта) → пишет цвет, свечение ночью и облака.
  function surface(type, N, rnd, look) {
    var sea = look.sea, hue = look.hue || 0, o = [rnd() * 50, rnd() * 50, rnd() * 50];
    var out = {c: [0, 0, 0], e: 0, ec: [255, 200, 120], cl: 0};
    var land, cloudCover = 0.5, cloudScale = 2.2;
    switch (type) {
      case 'forest':
        land = C([[0, '#c9b37a'], [0.08, '#2f6b2a'], [0.45, '#1d4f22'], [0.75, '#5b6b3a'], [0.9, '#8a8270'], [1, '#e8eef2']]);
        sea = sea == null ? 0.52 : sea; cloudCover = 0.46;
        return function (x, y, z, lat) {
          var h = N.fbm(x * 1.7 + o[0], y * 1.7 + o[1], z * 1.7 + o[2], 6);
          if (h < sea) out.c = ramp(OCEAN, h / sea);
          else out.c = ramp(land, (h - sea) / (1 - sea) * 1.4);
          var pole = Math.abs(lat) + (N.noise(x * 6, y * 6, z * 6) - 0.5) * 0.18;
          if (pole > 1.25) out.c = mix(out.c, [236, 244, 250], smooth(1.25, 1.35, pole));
          out.e = 0; out.cl = cloud(x, y, z); return out;
        };
      case 'ocean':
        sea = sea == null ? 0.7 : sea; cloudCover = 0.52;
        land = C([[0, '#d8c48c'], [0.3, '#4f8f3a'], [1, '#2f5f2a']]);
        return function (x, y, z, lat) {
          var h = N.fbm(x * 2.1 + o[0], y * 2.1 + o[1], z * 2.1 + o[2], 6);
          var deep = N.fbm(x * 4 + 9, y * 4, z * 4, 3);
          out.c = h < sea ? mix(ramp(OCEAN, h / sea * 0.9), [20, 90, 160], deep * 0.35) : ramp(land, (h - sea) / (1 - sea) * 3);
          if (Math.abs(lat) > 1.3) out.c = mix(out.c, [230, 242, 250], smooth(1.3, 1.42, Math.abs(lat)));
          out.e = 0; out.cl = cloud(x, y, z); return out;
        };
      case 'desert':
        land = C([[0, '#7a4a2a'], [0.3, '#b97c46'], [0.55, '#d9a865'], [0.8, '#ecd3a0'], [1, '#f6e6c4']]);
        cloudCover = 0.12;
        return function (x, y, z) {
          var h = N.fbm(x * 1.6 + o[0], y * 1.6 + o[1], z * 1.6 + o[2], 5);
          var dune = Math.sin((x * 3 + z * 2 + N.fbm(x * 3, y * 3, z * 3, 3) * 6) * 9) * 0.04;
          var rock = N.ridged(x * 3 + o[1], y * 3, z * 3 + o[0], 4);
          var t = h * 1.2 - 0.1 + dune - (rock > 0.62 ? (rock - 0.62) * 1.4 : 0);
          out.c = shiftHue(ramp(land, t), hue); out.e = 0; out.cl = cloud(x, y, z) * 0.6; return out;
        };
      case 'urban':
        cloudCover = 0.22;
        return function (x, y, z, lat) {
          var big = N.fbm(x * 2 + o[0], y * 2 + o[1], z * 2 + o[2], 4);
          var blocks = N.noise(x * 55, y * 55, z * 55), fine = N.noise(x * 140, y * 140, z * 140);
          var g = 70 + big * 70 + blocks * 40 + fine * 20;
          out.c = shiftHue([g * 1.02, g * 0.98, g * 0.9 + 10], hue);
          var grid = Math.max(0, 1 - Math.abs(Math.sin(Math.atan2(z, x) * 90)) * 14) + Math.max(0, 1 - Math.abs(Math.sin(lat * 90)) * 14);
          if (grid > 0.2) out.c = mix(out.c, [180, 170, 150], 0.35);
          var lights = Math.pow(N.noise(x * 70 + 3, y * 70, z * 70), 2.2) * 1.4 + grid * 0.5;
          if (Math.abs(lat) > 1.36) { out.c = mix(out.c, [225, 232, 240], smooth(1.36, 1.45, Math.abs(lat))); lights *= 0.2; }
          out.e = Math.min(1, lights * (0.55 + big * 0.6)); out.ec = [255, 196, 110];
          out.cl = cloud(x, y, z) * 0.7; return out;
        };
      case 'volcano':
        cloudCover = 0.28;
        return function (x, y, z) {
          var h = N.fbm(x * 2 + o[0], y * 2 + o[1], z * 2 + o[2], 5);
          var r = N.ridged(x * 2.6 + o[2], y * 2.6, z * 2.6 + o[1], 5);
          var base = 34 + h * 70;
          out.c = [base * 1.1, base * 0.72, base * 0.6];
          var lava = smooth(0.7, 0.9, r) + smooth(0.66, 0.78, h) * 0.8;
          if (lava > 0) out.c = mix(out.c, [255, 110, 30], Math.min(1, lava) * 0.9);
          out.e = Math.min(1, lava * 1.2); out.ec = [255, 120, 30];
          out.cl = cloud(x, y, z) * 0.55; return out;
        };
      case 'ice':
        cloudCover = 0.34;
        land = C([[0, '#8fb3cc'], [0.4, '#d6e9f5'], [1, '#ffffff']]);
        return function (x, y, z) {
          var h = N.fbm(x * 1.8 + o[0], y * 1.8 + o[1], z * 1.8 + o[2], 6);
          var crack = N.ridged(x * 4 + o[1], y * 4, z * 4, 4);
          out.c = ramp(land, h * 1.3 - 0.1);
          if (crack > 0.8) out.c = mix(out.c, [80, 140, 190], (crack - 0.8) * 3);
          if (h < 0.34) out.c = mix(out.c, [110, 120, 130], smooth(0.34, 0.28, h));
          out.e = 0; out.cl = cloud(x, y, z); return out;
        };
      case 'gas':
        cloudCover = 0;
        var bands = C([[0, '#f6e7d0'], [0.2, '#e3b98a'], [0.4, '#c98a5e'], [0.55, '#f1d2a8'], [0.7, '#b8684a'], [0.85, '#efc7b8'], [1, '#d9a07a']]);
        var spot = [rnd() * 2 - 1, (rnd() - 0.5) * 0.6];
        return function (x, y, z, lat) {
          var w = N.fbm(x * 2.5 + o[0], y * 2.5, z * 2.5 + o[1], 5);
          var t = Math.sin(lat * 7 + w * 2.6) * 0.5 + 0.5;
          var c = ramp(bands, (t + N.fbm(x * 1.2, y * 9, z * 1.2, 3) * 0.3) % 1);
          var lon = Math.atan2(z, x), dl = lon - spot[0] * Math.PI, dlat = lat - spot[1];
          if (dl > Math.PI) dl -= 2 * Math.PI; if (dl < -Math.PI) dl += 2 * Math.PI;
          var sd = dl * dl / 0.09 + dlat * dlat / 0.02;
          if (sd < 1) c = mix(c, [200, 90, 70], (1 - sd) * 0.8);
          out.c = shiftHue(c, hue); out.e = 0; out.cl = 0; return out;
        };
      case 'crystal':
        cloudCover = 0.18;
        return function (x, y, z) {
          var cc = N.cells(x * 7 + o[0], y * 7 + o[1], z * 7 + o[2]);
          var edge = cc[1] - cc[0];
          var h = N.fbm(x * 2 + o[0], y * 2, z * 2, 4);
          var facet = 0.35 + cc[2] * 0.65;
          out.c = mix([18, 60, 70], [120, 240, 230], facet * (0.4 + h * 0.6));
          if (edge < 0.06) out.c = mix(out.c, [230, 255, 255], (0.06 - edge) * 12);
          out.e = facet > 0.85 ? (facet - 0.85) * 4 : 0; out.ec = [120, 255, 240];
          out.cl = cloud(x, y, z) * 0.5; return out;
        };
      case 'dark':
        cloudCover = 0.4;
        return function (x, y, z) {
          var h = N.fbm(x * 1.8 + o[0], y * 1.8 + o[1], z * 1.8 + o[2], 5);
          var veins = N.ridged(x * 3 + o[1], y * 3, z * 3 + o[2], 5);
          out.c = shiftHue([40 + h * 70, 22 + h * 34, 52 + h * 76], hue);
          var glow = smooth(0.76, 0.95, veins);
          if (glow > 0) out.c = mix(out.c, [190, 50, 80], glow * 0.7);
          out.e = glow; out.ec = shiftHue([220, 60, 110], hue);
          out.cl = cloud(x, y, z) * 0.5; return out;
        };
      case 'swamp':
        cloudCover = 0.32;
        land = C([[0, '#3a4a22'], [0.5, '#56602c'], [1, '#7a7a44']]);
        return function (x, y, z) {
          var h = N.fbm(x * 2.4 + o[0], y * 2.4 + o[1], z * 2.4 + o[2], 6);
          var wet = N.fbm(x * 8, y * 8, z * 8, 3);
          out.c = h < 0.48 || wet > 0.66 ? mix([28, 52, 40], [60, 82, 52], h) : ramp(land, (h - 0.48) * 2);
          out.c = shiftHue(out.c, hue);
          out.e = 0; out.cl = cloud(x, y, z) * 0.8; return out;
        };
      default: // rocky
        cloudCover = 0.06;
        land = C([[0, '#4e4a46'], [0.5, '#8a8178'], [1, '#c4bab0']]);
        return function (x, y, z) {
          var h = N.fbm(x * 2.2 + o[0], y * 2.2 + o[1], z * 2.2 + o[2], 6);
          var c = ramp(land, h * 1.3 - 0.1);
          var cc = N.cells(x * 5 + o[2], y * 5 + o[0], z * 5 + o[1]);
          var rr = 0.25 + cc[2] * 0.25, d = cc[0];
          if (d < rr) c = mix(c, [60, 56, 52], (1 - d / rr) * 0.35);
          if (Math.abs(d - rr) < 0.035) c = mix(c, [205, 198, 190], 0.45);
          out.c = shiftHue(c, hue); out.e = 0; out.cl = cloud(x, y, z); return out;
        };
    }
    function cloud(x, y, z) {
      if (!cloudCover) return 0;
      var wx = N.fbm(x * 1.5 + 40, y * 1.5, z * 1.5, 3) * 1.6;
      var n = N.fbm(x * cloudScale + wx + 17, y * cloudScale * 1.6 + 3, z * cloudScale + wx, 5);
      return smooth(1 - cloudCover * 0.95, 1 - cloudCover * 0.95 + 0.22, n);
    }
  }

  // Особый вид для известных миров (поверх типа).
  var LOOKS = {
    coruscant: {lights: 1.2}, tatooine: {hue: 6}, geonosis: {hue: -14}, jakku: {hue: 0}, kashyyyk: {sea: 0.42},
    naboo: {sea: 0.56}, kamino: {sea: 0.86}, alderaan: {sea: 0.5}, dathomir: {hue: 75}, exegol: {hue: 0},
    mustafar: {}, bespin: {hue: -8}, felucia: {hue: 60}, ryloth: {hue: -6}, mandalore: {}, hoth: {}, umbara: {hue: 50},
    korriban: {hue: -30}, scarif: {sea: 0.82}, 'mon-cala': {sea: 0.88}, endor: {sea: 0.4}, 'yavin-4': {sea: 0.38}
  };

  var cache = {};
  // Текстура (равнопромежуточная проекция): цвет, свечение ночью и облака.
  function texture(planet, w) {
    w = w || 512;
    var h = w / 2, key = planet.id + ':' + planet.type + ':' + w;
    if (cache[key]) return cache[key];
    var seed = hashStr(String(planet.id || planet.name) + '|' + planet.type);
    var N = makeNoise(seed), rnd = rng(seed ^ 0x9e3779b9);
    var look = Object.assign({}, LOOKS[planet.id] || {}, planet.look || {});
    var f = surface(planet.type, N, rnd, look);
    var col = new Uint8ClampedArray(w * h * 3), emi = new Uint8ClampedArray(w * h * 3), cl = new Uint8ClampedArray(w * h);
    var hasE = false, hasC = false;
    for (var j = 0; j < h; j++) {
      var lat = Math.PI / 2 - (j + 0.5) / h * Math.PI, cy = Math.sin(lat), cr = Math.cos(lat);
      for (var i = 0; i < w; i++) {
        var lon = (i + 0.5) / w * Math.PI * 2 - Math.PI;
        var x = cr * Math.cos(lon), z = cr * Math.sin(lon);
        var s = f(x, cy, z, lat), k = (j * w + i) * 3;
        col[k] = s.c[0]; col[k + 1] = s.c[1]; col[k + 2] = s.c[2];
        if (s.e > 0.01) { var e = Math.min(1, s.e * (look.lights || 1)); emi[k] = s.ec[0] * e; emi[k + 1] = s.ec[1] * e; emi[k + 2] = s.ec[2] * e; hasE = true; }
        if (s.cl > 0.01) { cl[j * w + i] = s.cl * 255; hasC = true; }
      }
    }
    var tex = {w: w, h: h, col: col, emi: hasE ? emi : null, cl: hasC ? cl : null, atmo: hex(ATMO[planet.type] || '#9fc4ff')};
    var keys = Object.keys(cache); if (keys.length > 24) delete cache[keys[0]];
    cache[key] = tex;
    return tex;
  }

  /* ---------- шар ---------- */
  var LIGHT = (function () { var l = [-0.55, 0.38, 0.74], n = Math.hypot(l[0], l[1], l[2]); return [l[0] / n, l[1] / n, l[2] / n]; })();
  // Рисует шар в canvas. Возвращает управление: крутить мышью/пальцем, автоповорот, масштаб.
  function globe(canvas, tex, opts) {
    opts = opts || {};
    var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    var state = {yaw: opts.yaw == null ? 0.15 : opts.yaw, pitch: opts.pitch == null ? 0.18 : opts.pitch, cloudShift: 0, vyaw: 0, vpitch: 0,
      spin: opts.spin == null ? 0.018 : opts.spin, dragging: false, running: false, destroyed: false};
    if (!ctx || typeof ctx.createImageData !== 'function') {
      return {state: state, start: function () {}, stop: function () {}, destroy: function () {}, draw: function () {}, rotate: function (dy, dp) { state.yaw += dy; state.pitch += dp; }};
    }
    var size = Math.max(32, Math.round(opts.size || canvas.width || 256));
    canvas.width = size; canvas.height = size;
    var R = size / 2 * 0.86, cx = size / 2, cy = size / 2;
    var img = ctx.createImageData(size, size), buf32 = new Uint32Array(img.data.buffer);
    var count = 0, idx = [], nx = [], ny = [], nz = [];
    for (var py = 0; py < size; py++) for (var px = 0; px < size; px++) {
      var dx = (px + 0.5 - cx) / R, dy = (py + 0.5 - cy) / R, d2 = dx * dx + dy * dy;
      if (d2 <= 1) { idx.push(py * size + px); nx.push(dx); ny.push(-dy); nz.push(Math.sqrt(1 - d2)); count++; }
    }
    var I = new Int32Array(idx), NX = new Float32Array(nx), NY = new Float32Array(ny), NZ = new Float32Array(nz);
    var light = new Float32Array(count), rim = new Float32Array(count), row = new Int32Array(count), lon = new Float32Array(count);
    for (var q = 0; q < count; q++) {
      var dl = NX[q] * LIGHT[0] + NY[q] * LIGHT[1] + NZ[q] * LIGHT[2];
      light[q] = dl;
      rim[q] = Math.pow(1 - NZ[q], 2.2);
    }
    var lastPitch = null, W = tex.w, H = tex.h, col = tex.col, emi = tex.emi, cl = tex.cl, at = tex.atmo;
    function project() {
      var cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
      for (var q = 0; q < count; q++) {
        var y = NY[q] * cp - NZ[q] * sp, z = NY[q] * sp + NZ[q] * cp;
        var la = Math.asin(y < -1 ? -1 : y > 1 ? 1 : y);
        var r = Math.floor((0.5 - la / Math.PI) * H); row[q] = (r < 0 ? 0 : r >= H ? H - 1 : r) * W;
        lon[q] = Math.atan2(z, NX[q]) / (2 * Math.PI) + 0.5;
      }
      lastPitch = state.pitch;
    }
    function draw() {
      if (state.pitch !== lastPitch) project();
      buf32.fill(0);
      var yaw = state.yaw, cs = state.cloudShift;
      for (var q = 0; q < count; q++) {
        var u = lon[q] + yaw; u -= Math.floor(u);
        var t = row[q] + ((u * W) | 0), k = t * 3;
        var l = light[q], day = l > 0 ? l : 0;
        var amb = 0.05 + day * 1.05, tw = l > -0.12 ? (l + 0.12) / 0.24 : 0; if (tw > 1) tw = 1;
        var r = col[k] * amb, g = col[k + 1] * amb, b = col[k + 2] * amb;
        if (emi) { var night = 1 - tw; if (night > 0) { r += emi[k] * night; g += emi[k + 1] * night; b += emi[k + 2] * night; } }
        if (cl) {
          var uc = lon[q] + yaw + cs; uc -= Math.floor(uc);
          var c = cl[row[q] + ((uc * W) | 0)] / 255;
          if (c > 0) { var cb = 18 + 235 * day; r += (cb - r) * c * 0.92; g += (cb - g) * c * 0.92; b += (cb * 1.02 - b) * c * 0.92; }
        }
        var rm = rim[q] * (0.25 + day * 0.9);
        r += (at[0] - r) * rm * 0.6; g += (at[1] - g) * rm * 0.6; b += (at[2] - b) * rm * 0.6;
        buf32[I[q]] = (255 << 24) | ((b > 255 ? 255 : b) << 16) | ((g > 255 ? 255 : g) << 8) | (r > 255 ? 255 : r);
      }
      ctx.putImageData(img, 0, 0);
      // Свечение атмосферы вокруг шара (градиент создаётся один раз).
      if (!glow) {
        glow = ctx.createRadialGradient(cx, cy, R * 0.97, cx, cy, R * 1.16);
        var a = 'rgba(' + at[0] + ',' + at[1] + ',' + at[2] + ',';
        glow.addColorStop(0, a + '0.55)'); glow.addColorStop(0.3, a + '0.22)'); glow.addColorStop(1, a + '0)');
      }
      ctx.save(); ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.16, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    var glow = null;
    var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (f) { return setTimeout(function () { f(Date.now()); }, 16); };
    var caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
    var reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Кадры — не чаще opts.fps (по умолчанию 30); если шар не крутится и его не трогают, цикл засыпает.
    var last = 0, frame = 0, lastDraw = 0, minGap = 1000 / (opts.fps || 30);
    function tick(now) {
      frame = 0;
      if (!state.running || state.destroyed) return;
      var dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
      var changed = false, moving = false;
      if (!state.dragging) {
        if (Math.abs(state.vyaw) > 1e-5 || Math.abs(state.vpitch) > 1e-5) {
          state.yaw += state.vyaw; state.pitch = clampP(state.pitch + state.vpitch);
          state.vyaw *= 0.93; state.vpitch *= 0.9; changed = moving = true;
        } else if (!reduced && state.spin) {
          state.yaw += state.spin * dt; changed = moving = true;
          if (cl) state.cloudShift += 0.004 * dt;   // облака плывут, только пока шар крутится
        }
      } else moving = true;
      if ((changed || state.dirty) && now - lastDraw >= minGap - 1) { state.dirty = false; lastDraw = now; draw(); }
      if (moving || state.dirty) frame = raf(tick);
      else last = 0;
    }
    function wake() { if (state.running && !state.destroyed && !frame) frame = raf(tick); }
    function clampP(p) { return p > 1.25 ? 1.25 : p < -1.25 ? -1.25 : p; }

    // Крутить: мышь, палец; колесо/щипок — масштаб (через opts.onZoom).
    var drag = null, pts = {};
    function down(e) {
      pts[e.pointerId] = {x: e.clientX, y: e.clientY};
      if (Object.keys(pts).length === 1) {
        drag = {x: e.clientX, y: e.clientY, t: Date.now()}; state.dragging = true; state.vyaw = state.vpitch = 0;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* не важно */ }
      } else drag = null;
      e.preventDefault();
    }
    function move(e) {
      if (!pts[e.pointerId]) return;
      var prev = pts[e.pointerId]; pts[e.pointerId] = {x: e.clientX, y: e.clientY};
      var keys = Object.keys(pts);
      if (keys.length >= 2 && opts.onZoom) {
        var a = pts[keys[0]], b = pts[keys[1]], pa = keys[0] == e.pointerId ? prev : a, pb = keys[1] == e.pointerId ? prev : b;
        var d1 = Math.hypot(pa.x - pb.x, pa.y - pb.y), d2 = Math.hypot(a.x - b.x, a.y - b.y);
        if (d1 > 0) opts.onZoom(d2 / d1);
        return;
      }
      if (!drag) return;
      var rect = canvas.getBoundingClientRect(), scale = (rect.width || size) / size, rad = R * scale;
      var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      var dyaw = -dx / rad / (2 * Math.PI) * 1.6, dp = dy / rad * 0.9;
      state.yaw += dyaw; state.pitch = clampP(state.pitch + dp);
      state.vyaw = dyaw; state.vpitch = dp; state.dirty = true;
      if (!state.running) draw(); else wake();
    }
    function up(e) { delete pts[e.pointerId]; if (!Object.keys(pts).length) { state.dragging = false; drag = null; wake(); } }
    function wheel(e) { if (!opts.onZoom) return; e.preventDefault(); opts.onZoom(Math.exp(-e.deltaY * 0.0015)); }
    if (opts.interactive !== false) {
      canvas.style.touchAction = 'none';
      canvas.addEventListener('pointerdown', down);
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      canvas.addEventListener('wheel', wheel, {passive: false});
    }
    draw();
    return {
      state: state, draw: draw,
      start: function () { if (state.running || state.destroyed) return; state.running = true; last = 0; wake(); },
      stop: function () { state.running = false; caf(frame); frame = 0; },
      wake: wake,
      rotate: function (dyaw, dp) { state.yaw += dyaw; state.pitch = clampP(state.pitch + dp); draw(); },
      destroy: function () {
        state.destroyed = true; state.running = false; caf(frame);
        canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move);
        canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up); canvas.removeEventListener('wheel', wheel);
      }
    };
  }

  // Маленький неподвижный шар для значка планеты на карте (картинка data:URL). Без canvas — пустая строка.
  var orbs = {};
  function orb(planet, size) {
    size = Math.max(16, Math.round(size || 48));
    var key = planet.id + ':' + planet.type + ':' + size;
    if (orbs[key] != null) return orbs[key];
    var doc = typeof document !== 'undefined' ? document : null;
    var canvas = doc && doc.createElement ? doc.createElement('canvas') : null;
    var ctx = null;
    try { ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null; } catch (_) { ctx = null; }
    if (!ctx) return (orbs[key] = '');
    var tex = texture(planet, size >= 64 ? 128 : 96);
    globe(canvas, tex, {size: size, interactive: false, yaw: (hashStr(String(planet.id)) % 100) / 100, pitch: 0.12});
    var url = '';
    try { url = canvas.toDataURL('image/png'); } catch (_) { url = ''; }
    return (orbs[key] = url);
  }

  return {texture: texture, globe: globe, orb: orb, hash: hashStr, atmosphere: function (type) { return ATMO[type] || '#9fc4ff'; }};
});
