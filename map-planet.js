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
    var out = {c: [0, 0, 0], e: 0, ec: [255, 200, 120], cl: 0, h: 0.5, s: 0};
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
          out.h = h < sea ? sea : h; out.s = h < sea ? 1 : 0;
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
          out.h = h < sea ? sea : h; out.s = h < sea && Math.abs(lat) <= 1.3 ? 1 : 0;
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
          out.c = shiftHue(ramp(land, t), hue); out.h = t + rock * 0.25; out.s = 0; out.e = 0; out.cl = cloud(x, y, z) * 0.6; return out;
        };
      case 'urban':
        // Обновление 107: город на всю планету — районы разного цвета, светлые магистрали по границам районов,
        // улицы-каньоны, тёмные заводские зоны; ночью — огни вдоль магистралей и в центрах районов.
        cloudCover = 0.22;
        return function (x, y, z, lat) {
          var big = N.fbm(x * 2 + o[0], y * 2 + o[1], z * 2 + o[2], 4);
          var cc = N.cells(x * 26 + o[1], y * 26 + o[2], z * 26 + o[0]), dist = cc[2], edge = cc[1] - cc[0];
          var blocks = N.noise(x * 60, y * 60, z * 60), fine = N.noise(x * 150, y * 150, z * 150);
          var tone = mix([92, 98, 112], [150, 146, 138], dist * 0.3 + big * 0.7);
          if (dist < 0.12) tone = mix(tone, [74, 68, 62], 0.45);                 // заводские районы
          else if (dist > 0.93) tone = mix(tone, [196, 188, 170], 0.35);          // светлые центры
          var v = 0.82 + blocks * 0.26 + fine * 0.12;
          var c = [tone[0] * v, tone[1] * v, tone[2] * v * 1.02];
          var grid = Math.max(0, 1 - Math.abs(Math.sin(Math.atan2(z, x) * 140)) * 10) + Math.max(0, 1 - Math.abs(Math.sin(lat * 140)) * 10);
          if (grid > 0.3) c = mix(c, [40, 44, 54], 0.25);
          var road = edge < 0.06 ? 1 - edge / 0.06 : 0;
          if (road > 0) c = mix(c, [196, 188, 170], road * 0.3);
          var lights = Math.pow(N.noise(x * 70 + 3, y * 70, z * 70), 2.2) * 1.1 + road * 0.9 + (dist > 0.9 ? 0.5 : 0) + grid * 0.15;
          if (Math.abs(lat) > 1.36) { c = mix(c, [225, 232, 240], smooth(1.36, 1.45, Math.abs(lat))); lights *= 0.2; }
          out.c = shiftHue(c, hue);
          out.e = Math.min(1, lights * (0.5 + big * 0.6)); out.ec = road > 0.3 ? [255, 214, 150] : [255, 190, 110];
          out.h = 0.5 + (blocks - 0.5) * 0.35 + fine * 0.1 - road * 0.12 - grid * 0.05 + (dist > 0.9 ? 0.08 : 0); out.s = 0.12;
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
          out.e = Math.min(1, lava * 1.2); out.ec = [255, 120, 30]; out.h = h * 0.6 + r * 0.5 - Math.min(1, lava) * 0.2; out.s = 0;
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
          out.h = h - (crack > 0.8 ? (crack - 0.8) * 0.6 : 0); out.s = 0.4;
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
          out.c = shiftHue(c, hue); out.h = 0.5 + w * 0.06; out.s = 0; out.e = 0; out.cl = 0; return out;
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
          out.e = facet > 0.85 ? (facet - 0.85) * 4 : 0; out.ec = [120, 255, 240]; out.h = facet * 0.7 + h * 0.3 - (edge < 0.06 ? (0.06 - edge) * 4 : 0); out.s = 0.7;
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
          out.e = glow; out.ec = shiftHue([220, 60, 110], hue); out.h = h * 0.7 + veins * 0.3; out.s = 0;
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
          var wetland = h < 0.48 || wet > 0.66; out.h = wetland ? 0.48 : h; out.s = wetland ? 0.55 : 0;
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
          out.h = h - (d < rr ? (1 - d / rr) * 0.25 : 0) + (Math.abs(d - rr) < 0.05 ? (0.05 - Math.abs(d - rr)) * 3 : 0); out.s = 0;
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
    korriban: {hue: -30}, scarif: {sea: 0.82}, 'mon-cala': {sea: 0.88}, endor: {sea: 0.4}, 'yavin-4': {sea: 0.38}, tinnel: {sea: 0.3}
  };

  var cache = {};
  // Сила рельефа по типу: у газовых гигантов почти нет, у камня и вулканов — заметная.
  var BUMP = {gas: 0.25, ocean: 0.8, urban: 0.28, ice: 0.9, rocky: 1.5, volcano: 1.5, desert: 0.65, forest: 1.1, crystal: 1.2, dark: 1.2, swamp: 0.8};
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
    // Обновление 107: ещё высота (рельеф с тенями) и блеск (вода и лёд отражают солнце).
    var hgt = new Float32Array(w * h), spec = new Uint8ClampedArray(w * h), hasS = false;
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
        hgt[j * w + i] = s.h == null ? 0.5 : s.h;
        if (s.s > 0.01) { spec[j * w + i] = s.s * 255; hasS = true; }
      }
    }
    var tex = {w: w, h: h, col: col, emi: hasE ? emi : null, cl: hasC ? cl : null, hgt: hgt, spec: hasS ? spec : null,
      bump: BUMP[planet.type] || 1, atmo: hex(ATMO[planet.type] || '#9fc4ff')};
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
    var R = size / 2 * 0.86, cx = size / 2, cy = size / 2, HALO = 1.13;
    var img = ctx.createImageData(size, size), buf32 = new Uint32Array(img.data.buffer);
    var count = 0, idx = [], nx = [], ny = [], nz = [], hIdx = [], hA = [];
    var L2 = Math.hypot(LIGHT[0], LIGHT[1]) || 1;
    for (var py = 0; py < size; py++) for (var px = 0; px < size; px++) {
      var dx = (px + 0.5 - cx) / R, dy = (py + 0.5 - cy) / R, d2 = dx * dx + dy * dy;
      if (d2 <= 1) { idx.push(py * size + px); nx.push(dx); ny.push(-dy); nz.push(Math.sqrt(1 - d2)); count++; }
      else if (d2 < HALO * HALO) {
        // Обновление 107: ореол атмосферы считается по точкам — ярче со стороны солнца, мягко гаснет наружу.
        var dd = Math.sqrt(d2), fall = Math.pow(1 - (dd - 1) / (HALO - 1), 2.4), side = (dx * LIGHT[0] - dy * LIGHT[1]) / dd / L2;
        var a = fall * (0.16 + 0.84 * Math.max(0, side * 0.5 + 0.5)) * (opts.halo == null ? 1 : opts.halo);
        if (a > 0.01) { hIdx.push(py * size + px); hA.push(a); }
      }
    }
    var I = new Int32Array(idx), NX = new Float32Array(nx), NY = new Float32Array(ny), NZ = new Float32Array(nz);
    var HI = new Int32Array(hIdx), HA = new Float32Array(hA);
    var light = new Float32Array(count), rowF = new Float32Array(count), lon = new Float32Array(count);
    for (var q = 0; q < count; q++) light[q] = NX[q] * LIGHT[0] + NY[q] * LIGHT[1] + NZ[q] * LIGHT[2];
    var DITHER = new Float32Array(4096), dr = rng(size * 7919 + 13);
    for (var di = 0; di < 4096; di++) DITHER[di] = (dr() - 0.5) * 3;
    var lastPitch = null, W = tex.w, H = tex.h, col = tex.col, emi = tex.emi, cl = tex.cl, at = tex.atmo, hgt = tex.hgt || new Float32Array(W * H), spc = tex.spec;
    // Сила рельефа: в пикселях текстуры → наклон нормали; чем крупнее шар относительно текстуры, тем мягче.
    var bumpK = (tex.bump || 1) * 7 * W / 512, HV = (function () { var h = [LIGHT[0], LIGHT[1], LIGHT[2] + 1], n = Math.hypot(h[0], h[1], h[2]); return [h[0] / n, h[1] / n, h[2] / n]; })();
    var sunset = [255, 150, 90], cp0 = 1, sp0 = 0, air = opts.air == null ? 1 : opts.air;
    function project() {
      var cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
      cp0 = cp; sp0 = sp;
      for (var q = 0; q < count; q++) {
        var y = NY[q] * cp - NZ[q] * sp, z = NY[q] * sp + NZ[q] * cp;
        var la = Math.asin(y < -1 ? -1 : y > 1 ? 1 : y);
        var r = (0.5 - la / Math.PI) * H - 0.5; rowF[q] = r < 0 ? 0 : r > H - 1.001 ? H - 1.001 : r;
        lon[q] = Math.atan2(z, NX[q]) / (2 * Math.PI) + 0.5;
      }
      lastPitch = state.pitch;
    }
    function draw() {
      if (state.pitch !== lastPitch) project();
      buf32.fill(0);
      var yaw = state.yaw, cs = state.cloudShift, cp = cp0, sp = sp0;
      for (var q = 0; q < count; q++) {
        var u = lon[q] + yaw; u -= Math.floor(u);
        // Плавная выборка (билинейная): берега и полосы без «лесенки».
        var fxp = u * W - 0.5; if (fxp < 0) fxp += W;
        var c0 = fxp | 0, fx = fxp - c0, c1 = c0 + 1 >= W ? 0 : c0 + 1;
        var rf = rowF[q], r0 = rf | 0, fy = rf - r0, b0 = r0 * W, b1 = (r0 + 1 < H ? r0 + 1 : r0) * W;
        var t00 = b0 + c0, t01 = b0 + c1, t10 = b1 + c0, t11 = b1 + c1;
        var w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy;
        var k00 = t00 * 3, k01 = t01 * 3, k10 = t10 * 3, k11 = t11 * 3;
        var r = col[k00] * w00 + col[k01] * w01 + col[k10] * w10 + col[k11] * w11;
        var g = col[k00 + 1] * w00 + col[k01 + 1] * w01 + col[k10 + 1] * w10 + col[k11 + 1] * w11;
        var b = col[k00 + 2] * w00 + col[k01 + 2] * w01 + col[k10 + 2] * w10 + col[k11 + 2] * w11;
        var x = NX[q], y = NY[q], z = NZ[q], lg = light[q];
        // Нормаль с рельефом: восток E = полюс × n, север T = n × E (полюс с учётом наклона шара).
        var hx = (hgt[t01] - hgt[t00]) * (1 - fy) + (hgt[t11] - hgt[t10]) * fy;
        var hy = (hgt[t10] - hgt[t00]) * (1 - fx) + (hgt[t11] - hgt[t01]) * fx;
        var ex = cp * z + sp * y, ey = -sp * x, ez = -cp * x, el = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
        ex /= el; ey /= el; ez /= el;
        var tx = y * ez - z * ey, ty = z * ex - x * ez, tz = x * ey - y * ex;
        var mx = x - bumpK * (hx * ex - hy * tx), my = y - bumpK * (hx * ey - hy * ty), mz = z - bumpK * (hx * ez - hy * tz);
        var ml = Math.sqrt(mx * mx + my * my + mz * mz) || 1; mx /= ml; my /= ml; mz /= ml;
        var lb = mx * LIGHT[0] + my * LIGHT[1] + mz * LIGHT[2];
        // Мягкий терминатор: день → закатная полоса → ночь.
        var soft = (lg + 0.06) / 0.3; soft = soft < 0 ? 0 : soft > 1 ? 1 : soft;
        var dif = (lb > 0 ? lb : 0) * soft, amb = 0.035 + 0.03 * soft;
        var lit = amb + dif * 1.12;
        var dusk = lg > -0.08 && lg < 0.32 ? 1 - Math.abs(lg - 0.1) / 0.22 : 0; if (dusk < 0) dusk = 0;
        r *= lit * (1 + dusk * 0.1); g *= lit * (1 - dusk * 0.12); b *= lit * (1 - dusk * 0.28);
        if (cl) {
          // Тень от облаков чуть в стороне от солнца, потом сами облака.
          var uc = u + cs; uc -= Math.floor(uc);
          var cc0 = (uc * W) | 0, cb0 = r0 * W, c = cl[cb0 + cc0] / 255;
          var us = uc + 0.006; us -= Math.floor(us);
          var cshadow = cl[cb0 + ((us * W) | 0)] / 255;
          if (cshadow > 0) { var sk = 1 - cshadow * 0.42 * soft; r *= sk; g *= sk; b *= sk; }
          if (c > 0) {
            c = (c + cl[(r0 + 1 < H ? b1 : b0) + cc0] / 255 + cl[cb0 + (cc0 + 1 >= W ? 0 : cc0 + 1)] / 255) / 3;
            var cb = 10 + 245 * (lg > 0 ? lg : 0) * soft;
            r += (cb * (1 + dusk * 0.06) - r) * c * 0.9; g += (cb * (1 - dusk * 0.1) - g) * c * 0.9; b += (cb * (1.02 - dusk * 0.25) - b) * c * 0.9;
          }
        }
        if (spc) {
          var sv = (spc[t00] * w00 + spc[t01] * w01 + spc[t10] * w10 + spc[t11] * w11) / 255;
          if (sv > 0.02 && soft > 0) {
            var nh = mx * HV[0] + my * HV[1] + mz * HV[2];
            if (nh > 0.8) { var spw = Math.pow(nh, 160) * 0.9 + Math.pow(nh, 24) * 0.1; spw *= sv * soft * 255; r += spw; g += spw * 0.95; b += spw * 0.85; }
          }
        }
        if (emi) {
          var night = 1 - soft;
          if (night > 0) {
            r += (emi[k00] * w00 + emi[k01] * w01 + emi[k10] * w10 + emi[k11] * w11) * night;
            g += (emi[k00 + 1] * w00 + emi[k01 + 1] * w01 + emi[k10 + 1] * w10 + emi[k11 + 1] * w11) * night;
            b += (emi[k00 + 2] * w00 + emi[k01 + 2] * w01 + emi[k10 + 2] * w10 + emi[k11 + 2] * w11) * night;
          }
        }
        // Атмосфера: голубоватая дымка по краю днём (тоньше ночью), лёгкий «воздух» над всем диском.
        var edge = 1 - z, rim = edge * edge * edge, haze = (rim * (0.12 + 0.95 * soft) + 0.05 * soft) * air;
        r += (at[0] * (0.55 + 0.45 * soft) - r) * haze * 0.75; g += (at[1] * (0.55 + 0.45 * soft) - g) * haze * 0.75; b += (at[2] * (0.6 + 0.4 * soft) - b) * haze * 0.75;
        if (dusk > 0 && rim > 0.1) { var sd = dusk * rim * 0.5; r += (sunset[0] - r) * sd; g += (sunset[1] - g) * sd; b += (sunset[2] - b) * sd; }
        var dv = DITHER[q & 4095]; r += dv; g += dv; b += dv;
        buf32[I[q]] = (255 << 24) | ((b > 255 ? 255 : b < 0 ? 0 : b) << 16) | ((g > 255 ? 255 : g < 0 ? 0 : g) << 8) | (r > 255 ? 255 : r < 0 ? 0 : r);
      }
      var ac = (at[2] << 16) | (at[1] << 8) | at[0];
      for (var hq = 0; hq < HI.length; hq++) buf32[HI[hq]] = (((HA[hq] * 200) | 0) << 24) | ac;
      ctx.putImageData(img, 0, 0);
      if (opts.onDraw) opts.onDraw(state);
    }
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
        try { evt.setPointerCapture(e.pointerId); } catch (_) { /* не важно */ }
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
      var rect = evt.getBoundingClientRect(), scale = (rect.width || evSize) / evSize, rad = R * scale;
      var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      var dyaw = -dx / rad / (2 * Math.PI) * 1.6, dp = dy / rad * 0.9;
      state.yaw += dyaw; state.pitch = clampP(state.pitch + dp);
      state.vyaw = dyaw; state.vpitch = dp; state.dirty = true;
      if (!state.running) draw(); else wake();
    }
    function up(e) { delete pts[e.pointerId]; if (!Object.keys(pts).length) { state.dragging = false; drag = null; wake(); } }
    function wheel(e) { if (!opts.onZoom) return; e.preventDefault(); opts.onZoom(Math.exp(-e.deltaY * 0.0015)); }
    // События — с самого холста или (сцена со спутниками) с внешнего холста opts.events размером opts.eventSize.
    var evt = opts.events || canvas, evSize = opts.eventSize || size;
    if (opts.interactive !== false) {
      evt.style.touchAction = 'none';
      evt.addEventListener('pointerdown', down);
      evt.addEventListener('pointermove', move);
      evt.addEventListener('pointerup', up);
      evt.addEventListener('pointercancel', up);
      evt.addEventListener('wheel', wheel, {passive: false});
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
        evt.removeEventListener('pointerdown', down); evt.removeEventListener('pointermove', move);
        evt.removeEventListener('pointerup', up); evt.removeEventListener('pointercancel', up); evt.removeEventListener('wheel', wheel);
      }
    };
  }

  /* ---------- не только шары: поля астероидов, станции, скопление чёрных дыр; у планет — кольца, луны, верфи ---------- */
  // Особые объекты карты. У добавленных по новостям — по названию («Астероиды …», «Станция …»).
  var KINDS = {'roche-asteroids': 'asteroids', 'vergesso-asteroids': 'asteroids', 'polis-massa': 'asteroids',
    'centerpoint-station': 'station', 'ringo-vinda': 'ring', 'the-wheel': 'wheel', 'the-maw': 'maw'};
  var BASES = {'vergesso-asteroids': 'pirate', 'polis-massa': 'domes'};   // база на самом большом астероиде
  // Луны-миры: за ними на небе висит их планета.
  var PARENTS = {endor: 'forest', 'yavin-4': 'gas', 'nar-shaddaa': 'swamp', pantora: 'ice', carlac: 'gas', 'ord-mantell': null};
  var RINGS = {geonosis: 'rocks', bespin: 'band', 'yavin-4': null};
  function kindOf(p) {
    if (!p) return 'planet';
    if (KINDS[p.id]) return KINDS[p.id];
    var n = String(p.name || '').toLowerCase();
    if (/(^|[^а-яё])(астероид|пояс)/.test(n)) return 'asteroids';
    if (/(^|[^а-яё])(станци|колесо)/.test(n)) return 'station';
    if (/(^|[^а-яё])(скоплени|туманност|утроба)/.test(n)) return 'maw';
    return 'planet';
  }
  // Что видно вокруг планеты: кольцо, луны, планета-хозяин (у лун), орбитальные верфи (features.docks — из построек).
  function extrasOf(p, features) {
    var h = hashStr(String(p.id) + '#orbit'), f = features || {};
    var ring = Object.prototype.hasOwnProperty.call(RINGS, p.id) ? RINGS[p.id] : (p.type === 'gas' && h % 3 === 0 ? 'band' : null);
    var parent = PARENTS[p.id] || null;
    var moons = parent ? 0 : (p.type === 'gas' ? 2 + h % 2 : (h >> 3) % 3 === 0 ? 0 : 1 + (h >> 5) % 2);
    return {ring: ring, parent: parent, moons: moons, docks: f.docks ? Math.min(3, f.docks) : 0, seed: h};
  }
  var TAU = Math.PI * 2;
  function makeCanvas(w, h) {
    var d = typeof document !== 'undefined' ? document : null;
    var c = d && d.createElement ? d.createElement('canvas') : null;
    if (c) { c.width = w; c.height = h || w; }
    return c;
  }
  function ctx2d(c) { try { return c && c.getContext ? c.getContext('2d') : null; } catch (_) { return null; } }
  function rgba(c, a) { return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + a + ')'; }

  var ROCK = {rocky: [126, 112, 98], desert: [150, 112, 76], ice: [170, 186, 200], dark: [92, 80, 104], volcano: [110, 70, 58]};

  var STATION = {src: 'assets/stations/station.webp', w: 180, h: 216, n: 24, cols: 6, body: 148, cx: 90, cy: 104, top: 32, win: 96, size: 0.8};
  function planetScene(canvas, p, tex, opts, ex) {
    var S = Math.max(64, Math.round(opts.size || canvas.width || 256));
    var ctx = ctx2d(canvas);
    var gk = ex.ring ? 0.5 : ex.parent ? 0.62 : 0.68;
    var G = Math.round(S * gk), off = (S - G) / 2, Rg = G / 2 * 0.86, cx = S / 2, cy = S / 2;
    var oc = makeCanvas(G);
    if (!ctx || !ctx2d(oc)) return globe(canvas, tex, opts);
    canvas.width = S; canvas.height = S;
    var rnd = rng(ex.seed), moons = [], docks = [], rocks = [], stCanvas = null, api = null;
    for (var m = 0; m < ex.moons; m++) moons.push({ro: Rg * (1.55 + m * 0.42 + rnd() * 0.12), a: rnd() * TAU, sp: 0.55 / (1 + m * 0.7), r: Rg * (0.09 + rnd() * 0.08),
      tone: mix([150, 145, 140], hex(ATMO[p.type] || '#9fc4ff'), 0.25 + rnd() * 0.2), incl: (rnd() - 0.5) * 0.25,
      kind: ['rocky', 'rocky', 'ice', 'desert', 'volcano', 'rocky'][Math.floor(rnd() * 6)], id: p.id + '~moon' + m});
    for (var d = 0; d < ex.docks; d++) docks.push({ro: Rg * (1.42 + d * 0.12), a: d / Math.max(1, ex.docks) * TAU + rnd(), sp: 0.9,
      // Обновление 103: планета не крутится — станция стоит на месте справа сверху (вторая — слева сверху, третья — справа ниже).
      fixed: opts.parked ? [[1.3, -0.62, 0.3], [-1.3, -0.66, 0.3], [1.36, 0.5, 0.6]][d] : null});
    if (ex.ring === 'rocks') for (var q = 0; q < 320; q++) rocks.push({r: Rg * (1.32 + Math.pow(rnd(), 0.8) * 0.75), a: rnd() * TAU, s: 0.6 + Math.pow(rnd(), 3) * 2.4, b: 0.45 + rnd() * 0.5});
    var parentImg = null;
    if (ex.parent) {
      // Планета-хозяин в небе: рисуется один раз (неподвижная), целиком внутри кадра, тень — только на ней самой.
      var P = Math.round(S * 0.44), pc = makeCanvas(P), pctx = ctx2d(pc);
      if (pctx) {
        var pg = globe(pc, texture({id: p.id + '~sky', type: ex.parent}, P > 300 ? 512 : 384), {size: P, interactive: false, spin: 0, yaw: 0.3, pitch: 0.25});
        if (pg.destroy) pg.destroy();
        pctx.save(); pctx.globalCompositeOperation = 'source-atop';
        var sh = pctx.createLinearGradient(0, P, P, 0); sh.addColorStop(0, 'rgba(0,0,0,0.6)'); sh.addColorStop(1, 'rgba(0,0,0,0.05)');
        pctx.fillStyle = sh; pctx.fillRect(0, 0, P, P); pctx.restore();
        parentImg = pc;
      }
    }
    function flat(st) { return 0.22 + Math.max(-0.4, Math.min(0.9, st.pitch)) * 0.32; }
    function at(o, st) {
      if (o.fixed) return {x: cx + o.fixed[0] * Rg, y: cy + o.fixed[1] * Rg, z: o.fixed[2], a: o.fixed[0] > 0 ? -0.35 : Math.PI + 0.35};
      var a = o.a + st.yaw * TAU * o.sp, k = flat(st);
      return {x: cx + Math.cos(a) * o.ro, y: cy + Math.sin(a) * o.ro * k + (o.incl || 0) * o.ro * Math.cos(a), z: Math.sin(a), a: a};
    }
    // Луна (обновление 107): настоящий маленький шар с кратерами и рельефом при том же свете, что у планеты.
    function moon(o, st) {
      var q = at(o, st), r = o.r * (1 + q.z * 0.1);
      if (o.img === undefined) {
        var ms = Math.max(16, Math.ceil(o.r * 2 / 0.86 * 1.12)), mc = makeCanvas(ms);
        o.img = null;
        if (mc && ctx2d(mc)) { var mg = globe(mc, texture({id: o.id, type: o.kind}, ms > 90 ? 256 : 128), {size: ms, interactive: false, spin: 0, halo: 0, air: 0.2, yaw: o.a, pitch: 0.15}); if (mg.destroy) mg.destroy(); o.img = mc; }
      }
      if (o.img && o.img.width) { var d = r * 2 / 0.86; ctx.drawImage(o.img, q.x - d / 2, q.y - d / 2, d, d); return; }
      var g = ctx.createRadialGradient(q.x - r * 0.4, q.y - r * 0.45, r * 0.1, q.x, q.y, r * 1.1);
      g.addColorStop(0, rgba(mix(o.tone, [255, 255, 255], 0.5), 1)); g.addColorStop(0.55, rgba(o.tone, 1)); g.addColorStop(1, 'rgba(6,8,12,1)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, TAU); ctx.fill();
    }
    /* Орбитальная верфь (обновление 102): вместо рисованного дока — настоящая 3D-станция (assets/stations/station.webp,
       24 ракурса по кругу, как у кораблей; откуда модель — assets/ships/CREDITS.md). Станция крупнее, всегда стоит шпилем
       вверх и по ходу орбиты поворачивается к нам разными сторонами. Свет — слева сверху, как у планеты; в тени планеты
       станция темнеет, за планетой прячется. Огни мягкие: маяк на шпиле плавно «дышит», без резкого мигания. */
    function dock(o, st) {
      // Обновление 108: верфь — объёмный док с кораблём внутри (считается в фоне); пока не готов — прежняя станция.
      var q0 = at(o, st), f0 = Math.round(((q0.a / TAU) % 1 + 1) % 1 * YARD_N) % YARD_N;
      var ypx = Math.max(96, Math.min(288, Math.round(Rg * 1.3 / 32) * 32));
      // Готовая картинка — сразу; иначе заказываем расчёт (один раз) и перерисуем, когда будет готово.
      var spr = spriteReady('yard:' + f0 + ':' + ypx);
      if (!spr) yard(f0, ypx, function () { if (api && api.draw) api.draw(); });
      if (spr) { yardDraw(o, q0, spr); return; }
      var rec = shipImage(STATION.src);
      if (!rec.ok) { if (rec.img && !rec.waiting) { rec.waiting = 1; rec.img.addEventListener('load', function () { if (api && api.draw) api.draw(); }); } return; }
      var q = at(o, st), n = STATION.n, depth = 0.86 + 0.14 * q.z;
      var k = Rg * STATION.size * depth / STATION.body, fw = STATION.w * k, fh = STATION.h * k;
      var f = Math.round(((q.a / TAU) % 1 + 1) % 1 * n) % n, sx = (f % STATION.cols) * STATION.w, sy = Math.floor(f / STATION.cols) * STATION.h;
      var x0 = q.x - STATION.cx * k, y0 = q.y - STATION.cy * k;
      var shade = flyShade(Math.cos(q.a) * o.ro / Rg, 0, q.z * o.ro / Rg) * (q.z < 0 ? 0.8 : 1);
      var cw = Math.max(1, Math.ceil(fw)), ch = Math.max(1, Math.ceil(fh));
      if (!stCanvas || stCanvas.width !== cw || stCanvas.height !== ch) { stCanvas = makeCanvas(cw, ch); }
      var sc = ctx2d(stCanvas);
      if (!sc) return;
      sc.globalCompositeOperation = 'source-over'; sc.clearRect(0, 0, cw, ch);
      sc.drawImage(rec.img, sx, sy, STATION.w, STATION.h, 0, 0, fw, fh);
      if (shade < 0.999) { sc.globalCompositeOperation = 'source-atop'; sc.fillStyle = 'rgba(4,6,12,' + (1 - shade).toFixed(3) + ')'; sc.fillRect(0, 0, cw, ch); }
      sc.globalCompositeOperation = 'source-over';
      ctx.save();
      // Едва заметное свечение вокруг станции — чтобы она не терялась на чёрном.
      var halo = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, fh * 0.42);
      halo.addColorStop(0, 'rgba(150,190,255,' + (0.1 * shade).toFixed(3) + ')'); halo.addColorStop(1, 'rgba(150,190,255,0)');
      ctx.fillStyle = halo; ctx.fillRect(q.x - fh * 0.5, q.y - fh * 0.5, fh, fh);
      // Мягкая тень вокруг силуэта — станция читается и на фоне светлой планеты.
      ctx.shadowColor = 'rgba(0,0,0,0.75)'; ctx.shadowBlur = Math.max(3, fw * 0.07);
      ctx.drawImage(stCanvas, x0, y0);
      ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0;
      // Огни: тёплый свет окон у пояса станции и маяк на шпиле — плавно, без мигания.
      var t = Date.now() / 1000, breath = 0.5 + 0.5 * Math.sin(t * TAU / 3.2 + o.ro);
      ctx.globalCompositeOperation = 'lighter';
      var wy = y0 + STATION.win * k, wr = fw * 0.26;
      var wg = ctx.createRadialGradient(q.x, wy, 0, q.x, wy, wr);
      wg.addColorStop(0, 'rgba(255,196,120,' + (0.22 * (0.6 + 0.4 * shade)).toFixed(3) + ')'); wg.addColorStop(1, 'rgba(255,196,120,0)');
      ctx.fillStyle = wg; ctx.beginPath(); ctx.ellipse(q.x, wy, wr, wr * 0.45, 0, 0, TAU); ctx.fill();
      var by = y0 + STATION.top * k, br = Math.max(2.5, fw * 0.09);
      var bg = ctx.createRadialGradient(q.x, by, 0, q.x, by, br);
      bg.addColorStop(0, 'rgba(190,225,255,' + (0.35 + 0.5 * breath).toFixed(3) + ')'); bg.addColorStop(0.35, 'rgba(120,180,255,' + (0.15 + 0.2 * breath).toFixed(3) + ')'); bg.addColorStop(1, 'rgba(120,180,255,0)');
      ctx.fillStyle = bg; ctx.fillRect(q.x - br, by - br, br * 2, br * 2);
      ctx.restore();
    }
    function yardDraw(o, q, spr) {
      var depth = 0.86 + 0.14 * q.z, D = Math.max(8, Math.ceil(Rg * 1.15 * depth));
      var shade = flyShade(Math.cos(q.a) * o.ro / Rg, 0, q.z * o.ro / Rg) * (q.z < 0 ? 0.8 : 1);
      if (!stCanvas || stCanvas.width !== D || stCanvas.height !== D) stCanvas = makeCanvas(D, D);
      var sc = ctx2d(stCanvas);
      if (!sc) return;
      sc.globalCompositeOperation = 'source-over'; sc.clearRect(0, 0, D, D);
      sc.imageSmoothingEnabled = true; sc.drawImage(spr, 0, 0, D, D);
      if (shade < 0.999) { sc.globalCompositeOperation = 'source-atop'; sc.fillStyle = 'rgba(4,6,12,' + (1 - shade).toFixed(3) + ')'; sc.fillRect(0, 0, D, D); }
      sc.globalCompositeOperation = 'source-over';
      ctx.save();
      var halo = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, D * 0.42);
      halo.addColorStop(0, 'rgba(150,190,255,' + (0.1 * shade).toFixed(3) + ')'); halo.addColorStop(1, 'rgba(150,190,255,0)');
      ctx.fillStyle = halo; ctx.fillRect(q.x - D / 2, q.y - D / 2, D, D);
      ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = Math.max(3, D * 0.04);
      ctx.drawImage(stCanvas, q.x - D / 2, q.y - D / 2);
      ctx.restore();
    }
    function band(st, front) {
      var k = flat(st), R1 = Rg * 1.3, R2 = Rg * 2.0;
      var tone = hex(ATMO[p.type] || '#f2c6ff');
      ctx.save();
      if (front) { ctx.beginPath(); ctx.rect(0, cy, S, S); ctx.clip(); }
      for (var i = 0; i < 6; i++) {
        var r1 = R1 + (R2 - R1) * i / 6, r2 = R1 + (R2 - R1) * (i + 1) / 6;
        ctx.fillStyle = rgba(mix(tone, [255, 255, 255], 0.2 + (i % 2) * 0.25), (front ? 0.55 : 0.35) * (i === 2 ? 0.4 : 1));
        ringPath(ctx, cx, cy, r1, r2, k, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
    function rockRing(st, front) {
      var k = flat(st), turn = st.yaw * TAU * 0.25;
      rocks.forEach(function (o) {
        var a = o.a + turn, z = Math.sin(a);
        if ((z > 0) !== front) return;
        var x = cx + Math.cos(a) * o.r, y = cy + z * o.r * k;
        ctx.fillStyle = 'rgba(' + Math.round(170 * o.b + 40) + ',' + Math.round(140 * o.b + 30) + ',' + Math.round(115 * o.b + 25) + ',0.95)';
        ctx.fillRect(x - o.s / 2, y - o.s / 2, o.s, o.s * 0.8);
      });
    }
    function compose(st) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, S, S);
      if (parentImg) {
        ctx.save(); ctx.globalAlpha = 0.8; ctx.drawImage(parentImg, S - parentImg.width - S * 0.03, S * 0.03); ctx.restore();
      }
      if (ex.ring === 'band') band(st, false);
      if (ex.ring === 'rocks') rockRing(st, false);
      moons.forEach(function (o) { if (at(o, st).z <= 0) moon(o, st); });
      docks.forEach(function (o) { if (at(o, st).z <= 0) dock(o, st); });
      ctx.drawImage(oc, off, off);
      if (ex.ring === 'band') band(st, true);
      if (ex.ring === 'rocks') rockRing(st, true);
      docks.forEach(function (o) { if (at(o, st).z > 0) dock(o, st); });
      moons.forEach(function (o) { if (at(o, st).z > 0) moon(o, st); });
    }
    api = globe(oc, tex, Object.assign({}, opts, {size: G, events: canvas, eventSize: S, onDraw: compose}));
    return api;
  }

  /* ---------- обновление 107: станции, кольца, астероиды и чёрные дыры — объёмные ----------
     Раньше эти объекты были нарисованы плоскими фигурами. Теперь каждый считается по точкам, как настоящая 3D-сцена:
     луч из каждой точки экрана ищет поверхность объекта (форма задана формулой расстояния), дальше — свет того же солнца,
     что у планет (слева сверху), мягкие тени, затенение в щелях, блики на металле, светящиеся окна.
     Объекты на карте неподвижны, поэтому картинка считается один раз и запоминается. Большая картинка считается
     частями между кадрами: сразу видна грубая версия, через долю секунды — чёткая (страница не подвисает). */
  var SOLID_CACHE = {};
  function lin(c) { return [c[0] * c[0] / 65025, c[1] * c[1] / 65025, c[2] * c[2] / 65025]; }
  function hash3(a, b, c) { var h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  function sstep(a, b, t) { t = (t - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
  function fract(v) { return v - Math.floor(v); }

  // Матрица «экран → объект» для поворотов камеры: наклон (pitch), поворот (yaw), крен (roll).
  function viewMatrix(yaw, pitch, roll) {
    function rot(v) {
      var x = v[0], y = v[1], z = v[2], c, s, t;
      c = Math.cos(-pitch); s = Math.sin(-pitch); t = y * c - z * s; z = y * s + z * c; y = t;
      c = Math.cos(-yaw); s = Math.sin(-yaw); t = x * c + z * s; z = -x * s + z * c; x = t;
      c = Math.cos(-roll); s = Math.sin(-roll); t = x * c - y * s; y = x * s + y * c; x = t;
      return [x, y, z];
    }
    var a = rot([1, 0, 0]), b = rot([0, 1, 0]), c = rot([0, 0, 1]);
    return [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
  }

  // Трассировщик: model = {sdf(x,y,z), shade(x,y,z,nx,ny,nz,M) → M.c (цвет, линейный), M.spec, M.e (свечение), bound, zoom, yaw, pitch, roll}.
  function marcher(model) {
    var Mx = viewMatrix(model.yaw || 0, model.pitch || 0, model.roll || 0), B = model.bound, Z = model.zoom || B, f = model.sdf;
    var dx = -Mx[2], dy = -Mx[5], dz = -Mx[8];
    var lx = Mx[0] * LIGHT[0] + Mx[1] * LIGHT[1] + Mx[2] * LIGHT[2], ly = Mx[3] * LIGHT[0] + Mx[4] * LIGHT[1] + Mx[5] * LIGHT[2], lz = Mx[6] * LIGHT[0] + Mx[7] * LIGHT[1] + Mx[8] * LIGHT[2];
    var hx = lx - dx, hy = ly - dy, hz = lz - dz, hl = Math.sqrt(hx * hx + hy * hy + hz * hz); hx /= hl; hy /= hl; hz /= hl;
    var M = {c: [0.5, 0.5, 0.5], spec: 0.3, e: [0, 0, 0], gloss: 40}, K = model.step || 0.85;
    return function (X, Y, out, eps) {
      X *= Z; Y *= Z;
      var r2 = X * X + Y * Y;
      if (r2 >= B * B) { out[3] = 0; return; }
      var half = Math.sqrt(B * B - r2);
      var ox = Mx[0] * X + Mx[1] * Y + Mx[2] * B, oy = Mx[3] * X + Mx[4] * Y + Mx[5] * B, oz = Mx[6] * X + Mx[7] * Y + Mx[8] * B;
      var t = B - half, t1 = B + half, hit = false, px = 0, py = 0, pz = 0, e = eps * Z;
      for (var i = 0; i < 96; i++) {
        px = ox + dx * t; py = oy + dy * t; pz = oz + dz * t;
        var d = f(px, py, pz);
        if (d < e) { hit = true; break; }
        t += d * K;
        if (t > t1) break;
      }
      if (!hit) { out[3] = 0; return; }
      // Нормаль: четыре пробы по вершинам тетраэдра.
      var h = Math.max(e * 1.5, 0.0015 * Z), a1 = f(px + h, py - h, pz - h), a2 = f(px - h, py - h, pz + h), a3 = f(px - h, py + h, pz - h), a4 = f(px + h, py + h, pz + h);
      var nx = a1 - a2 - a3 + a4, ny = -a1 - a2 + a3 + a4, nz = -a1 + a2 - a3 + a4, nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      M.spec = 0.3; M.gloss = 40; M.e[0] = M.e[1] = M.e[2] = 0;
      model.shade(px, py, pz, nx, ny, nz, M);
      var dif = nx * lx + ny * ly + nz * lz, sh = 0;
      if (dif > 0) {
        // Мягкая тень: идём от точки к солнцу.
        sh = 1;
        var st = 0.02, sx = px + nx * e * 3, sy = py + ny * e * 3, sz = pz + nz * e * 3;
        for (var j = 0; j < 32 && st < B * 2; j++) {
          var sd = f(sx + lx * st, sy + ly * st, sz + lz * st);
          if (sd < e * 0.5) { sh = 0; break; }
          var k = 9 * sd / st; if (k < sh) sh = k;
          st += sd < 0.012 ? 0.012 : sd > 0.2 ? 0.2 : sd;
        }
        sh = sh < 0 ? 0 : sh;
      }
      // Затенение в щелях (три пробы вдоль нормали).
      var ao = 1, s1 = 0.03 * Z;
      for (var q = 1; q <= 3; q++) { var dd = f(px + nx * s1 * q, py + ny * s1 * q, pz + nz * s1 * q); ao -= (s1 * q - dd) / (s1 * q) * 0.22; }
      ao = ao < 0.25 ? 0.25 : ao > 1 ? 1 : ao;
      var vdot = -(nx * dx + ny * dy + nz * dz); vdot = vdot < 0 ? 0 : vdot;
      var rim = Math.pow(1 - vdot, 3), light = (0.045 + 0.035 * (ny * 0.5 + 0.5)) * ao + (dif > 0 ? dif : 0) * sh * 1.2 * (0.6 + 0.4 * ao);
      var nh = nx * hx + ny * hy + nz * hz, spc = nh > 0 && sh > 0 ? Math.pow(nh, M.gloss) * M.spec * sh * 1.4 : 0;
      var c = M.c;
      var r = c[0] * light + spc + rim * 0.05 * ao + M.e[0];
      var g = c[1] * light + spc * 0.97 + rim * 0.07 * ao + M.e[1];
      var b = c[2] * light + spc * 0.92 + rim * 0.11 * ao + M.e[2];
      out[0] = Math.sqrt(r > 1 ? 1 : r) * 255; out[1] = Math.sqrt(g > 1 ? 1 : g) * 255; out[2] = Math.sqrt(b > 1 ? 1 : b) * 255; out[3] = 255;
    };
  }

  // Общая «рамка» для посчитанных объектов: кэш, грубая версия сразу, чёткая — частями; тот же интерфейс, что у animator().
  function solid(canvas, size, opts, make) {
    var ctx = ctx2d(canvas);
    var state = {yaw: opts.yaw || 0, pitch: opts.pitch || 0, spin: 0, running: false, destroyed: false};
    var dead = function () {};
    var api = {state: state, start: dead, stop: dead, destroy: dead, draw: dead, wake: dead, rotate: function (a, b) { state.yaw += a; state.pitch += b; }};
    if (!ctx || typeof ctx.createImageData !== 'function' || typeof ctx.drawImage !== 'function') return api;
    canvas.width = size; canvas.height = size;
    var RS = Math.min(size, opts.maxRes || 480), key = make.key + ':' + RS, job = null, timer = 0;
    var full = SOLID_CACHE[key] || null, preview = null, doneRow = full ? RS : 0, lastShow = 0;
    function paintTo(target, res, rows, from, to) {
      var c2 = ctx2d(target), img = c2.createImageData(res, to - from), d = img.data, out = [0, 0, 0, 0], eps = 1.2 / res, pix = job.pixel;
      for (var y = from; y < to; y++) for (var x = 0; x < res; x++) {
        pix((x + 0.5) / res * 2 - 1, 1 - (y + 0.5) / res * 2, out, eps);
        var k = ((y - from) * res + x) * 4;
        d[k] = out[0]; d[k + 1] = out[1]; d[k + 2] = out[2]; d[k + 3] = out[3];
      }
      c2.putImageData(img, 0, from);
    }
    function draw() {
      if (state.destroyed) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, size, size);
      if (make.pre) make.pre(ctx, size);
      ctx.imageSmoothingEnabled = true; try { ctx.imageSmoothingQuality = 'high'; } catch (_) { /* старые браузеры */ }
      var k = size / RS;
      if (preview && doneRow < RS) {
        ctx.save(); ctx.beginPath(); ctx.rect(0, doneRow * k, size, size); ctx.clip();
        ctx.drawImage(preview, 0, 0, size, size); ctx.restore();
      }
      if (full && doneRow > 0) ctx.drawImage(full, 0, 0, RS, doneRow, 0, 0, size, doneRow * k);
      if (make.post) make.post(ctx, size);
    }
    if (make.noPixels) { full = null; doneRow = 0; }
    else if (!full) {
      job = {pixel: make.pixel()};
      full = makeCanvas(RS);
      if (!full || !ctx2d(full)) return api;
      if (RS <= 170) { paintTo(full, RS, RS, 0, RS); doneRow = RS; SOLID_CACHE[key] = full; }
      else {
        var PR = Math.max(48, Math.round(RS / 4));
        preview = makeCanvas(PR); paintTo(preview, PR, PR, 0, PR);
        var step = function () {
          timer = 0;
          if (state.destroyed) return;
          var t0 = Date.now(), to = doneRow;
          while (to < RS && Date.now() - t0 < 12) { paintTo(full, RS, RS, to, Math.min(RS, to + 4)); to = Math.min(RS, to + 4); }
          doneRow = to;
          // Перерисовываем экран не на каждом кусочке, а раз в ~150 мс и в конце — так быстрее.
          if (doneRow >= RS || t0 - lastShow > 150) { lastShow = t0; draw(); }
          if (doneRow < RS) timer = setTimeout(step, 0);
          else { SOLID_CACHE[key] = full; preview = null; var keys = Object.keys(SOLID_CACHE); if (keys.length > 12) delete SOLID_CACHE[keys[0]]; }
        };
        timer = setTimeout(step, 0);
      }
    }
    draw();
    api.draw = draw;
    api.destroy = function () { state.destroyed = true; if (timer) clearTimeout(timer); timer = 0; };
    api.start = function () { state.running = true; };
    api.stop = function () { state.running = false; };
    return api;
  }

  // Мягкое свечение вокруг объекта (чтобы он не терялся на чёрном) — под картинкой.
  function haloUnder(color, r, a) {
    return function (ctx, S) {
      var g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * r);
      g.addColorStop(0, rgba(color, a)); g.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    };
  }

  // Формы.
  function sdTorus(x, y, z, R, r) { var q = Math.sqrt(x * x + z * z) - R; return Math.sqrt(q * q + y * y) - r; }
  function sdCapsuleY(x, y, z, h, r) { var yy = y < -h ? y + h : y > h ? y - h : 0; return Math.sqrt(x * x + yy * yy + z * z) - r; }
  function sdBox2(qx, qy, bx, by, rr) { var ax = Math.abs(qx) - bx + rr, ay = Math.abs(qy) - by + rr, mx = ax > 0 ? ax : 0, my = ay > 0 ? ay : 0; return Math.sqrt(mx * mx + my * my) + Math.min(Math.max(ax, ay), 0) - rr; }
  function sdBox3(x, y, z, bx, by, bz) { var ax = Math.abs(x) - bx, ay = Math.abs(y) - by, az = Math.abs(z) - bz, mx = ax > 0 ? ax : 0, my = ay > 0 ? ay : 0, mz = az > 0 ? az : 0; return Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(ax, ay, az), 0); }

  var METAL = lin([170, 176, 188]), METAL_D = lin([92, 98, 110]), GOLD = lin([200, 170, 120]);
  function panelTone(M, base, a, b, lines) {
    var v = 0.82 + hash3(a, b, 7) * 0.32, c = M.c;
    c[0] = base[0] * v * lines; c[1] = base[1] * v * lines; c[2] = base[2] * v * lines;
  }

  // Станция Сентерпойнт: шар «Пустотелого города» с поясом-каналом и два длинных рёбристых плеча, по краям — причалы.
  function stationModel(p) {
    var ARM = 1.0, SR = 0.4;
    function sdf(x, y, z) {
      var r = Math.sqrt(x * x + y * y + z * z), ds = r - SR;
      var tr = sdTorus(x, y, z, SR, 0.032); if (-tr > ds) ds = -tr;
      var ay = Math.abs(y), rad = Math.sqrt(x * x + z * z);
      var rib = 0.094 + 0.022 * (0.5 + 0.5 * Math.cos(ay * TAU * 8));
      var ya = ay - (SR * 0.5 + ARM) / 2, hl = (ARM - SR * 0.5) / 2;
      var da = Math.max(rad - rib, Math.abs(ya) - hl);
      var cap = Math.sqrt(x * x + (ay - ARM - 0.06) * (ay - ARM - 0.06) + z * z) - 0.085;
      var ring = sdTorus(x, ay - ARM + 0.02, z, 0.13, 0.02);
      return Math.min(ds, da, cap, ring);
    }
    function shade(x, y, z, nx, ny, nz, M) {
      var r = Math.sqrt(x * x + y * y + z * z), ay = Math.abs(y);
      M.spec = 0.55; M.gloss = 60;
      if (r < SR + 0.012 && ay < SR * 0.95) {
        if (ay < 0.04 && r < SR - 0.004) {
          // Пояс-канал: тёмный, с цепочкой голубых огней.
          M.c[0] = METAL_D[0] * 0.4; M.c[1] = METAL_D[1] * 0.4; M.c[2] = METAL_D[2] * 0.45;
          var lonA = Math.atan2(z, x); if (fract(lonA * 40 / TAU) < 0.3 && ay < 0.012) { M.e[0] = 0.25; M.e[1] = 0.55; M.e[2] = 0.9; }
          return;
        }
        var lat = Math.asin(y / r), lon = Math.atan2(z, x), u = lon / TAU * 36, v = lat / Math.PI * 18 + 9;
        var fu = fract(u), fv = fract(v), lines = fu < 0.06 || fv < 0.08 ? 0.55 : 1;
        panelTone(M, METAL, Math.floor(u), Math.floor(v), lines);
        var hv = hash3(Math.floor(u * 3), Math.floor(v * 3), 3);
        if (hv > 0.83 && lines > 0.9) { var w = 0.35 + (hv - 0.83) * 3; M.e[0] = 0.55 * w; M.e[1] = 0.38 * w; M.e[2] = 0.16 * w; }
        if (hv < 0.05) { M.c[0] *= 0.45; M.c[1] *= 0.45; M.c[2] *= 0.5; }
        return;
      }
      if (ay > 1.0) { M.c[0] = GOLD[0]; M.c[1] = GOLD[1]; M.c[2] = GOLD[2]; M.spec = 0.8; if (ay > 1.13) { M.e[0] = 0.3; M.e[1] = 0.6; M.e[2] = 1; } return; }
      var ang = Math.atan2(z, x), au = ang / TAU * 20, seg = Math.floor(ay * 16), fr = fract(ay * 16);
      var ln = fr < 0.12 ? 0.6 : 1;
      panelTone(M, METAL, Math.floor(au), seg, ln);
      if (fract(au) < 0.35 && fr > 0.4 && fr < 0.7 && hash3(Math.floor(au), seg, 11) > 0.45) { M.e[0] = 0.5; M.e[1] = 0.36; M.e[2] = 0.15; }
    }
    return {key: 'station:' + p.id, pre: haloUnder([150, 180, 230], 0.48, 0.12), pixel: function () { return marcher({sdf: sdf, shade: shade, bound: 1.2, zoom: 1.42, yaw: 0.65, pitch: 0.32, roll: 0.62, step: 0.7}); }};
  }

  // Колесо: кольцо-обитаемый тор с огнями казино, шесть спиц, ступица со шпилем и причальными кольцами.
  function wheelModel(p) {
    var RR = 0.8, rr = 0.1, SEC = TAU / 6;
    function spokes(x, y, z) {
      var a = Math.atan2(z, x), k = Math.round(a / SEC), b = -k * SEC, c = Math.cos(b), s = Math.sin(b);
      var px = x * c - z * s, pz = x * s + z * c;
      var xx = px < 0.18 ? px - 0.18 : px > RR - 0.06 ? px - (RR - 0.06) : 0;
      return Math.sqrt(xx * xx + y * y + pz * pz) - 0.028;
    }
    function sdf(x, y, z) {
      var q = Math.sqrt(x * x + z * z) - RR, tor = Math.sqrt(q * q + y * y * 1.25) - rr;
      var hub = Math.sqrt(x * x + y * y + z * z) - 0.17;
      var spire = sdCapsuleY(x, y, z, 0.4, 0.035);
      var hr = Math.min(sdTorus(x, y - 0.13, z, 0.16, 0.025), sdTorus(x, y + 0.13, z, 0.16, 0.025));
      var tip = Math.sqrt(x * x + (Math.abs(y) - 0.44) * (Math.abs(y) - 0.44) + z * z) - 0.045;
      return Math.min(tor, hub, spire, hr, tip, spokes(x, y, z));
    }
    function shade(x, y, z, nx, ny, nz, M) {
      var rad = Math.sqrt(x * x + z * z), a = Math.atan2(z, x);
      M.spec = 0.6; M.gloss = 70;
      if (rad > RR - rr - 0.01) {
        var u = a / TAU * 72, fu = fract(u), ln = fu < 0.07 ? 0.5 : 1;
        panelTone(M, METAL, Math.floor(u), 1, ln);
        var side = (rad - RR) / rr, top = y / rr;
        // Огни казино: розовые и голубые окна вдоль внешнего борта и сверху.
        if (Math.abs(top) < 0.35 && side > 0.55 && fu > 0.15 && fu < 0.85) { var pk = Math.floor(u) % 3 === 0; M.e[0] = pk ? 0.9 : 0.2; M.e[1] = pk ? 0.25 : 0.7; M.e[2] = pk ? 0.7 : 0.95; }
        else if (top > 0.6 && fract(u * 2) < 0.25 && hash3(Math.floor(u * 2), 3, 5) > 0.7) { M.e[0] = 0.32; M.e[1] = 0.24; M.e[2] = 0.11; }
        return;
      }
      if (rad > 0.2 && Math.abs(y) < 0.04) { M.c[0] = METAL[0] * 0.9; M.c[1] = METAL[1] * 0.9; M.c[2] = METAL[2] * 0.95; if (fract(rad * 14) < 0.15) { M.e[0] = 0.15; M.e[1] = 0.4; M.e[2] = 0.7; } return; }
      var r3 = Math.sqrt(rad * rad + y * y);
      if (r3 < 0.19) { var la = Math.floor((Math.asin(y / r3) + 1.6) * 6), lo = Math.floor(a / TAU * 16); panelTone(M, METAL, lo, la, 1); if (hash3(lo, la, 9) > 0.8) { M.e[0] = 0.6; M.e[1] = 0.45; M.e[2] = 0.18; } return; }
      M.c[0] = GOLD[0]; M.c[1] = GOLD[1]; M.c[2] = GOLD[2]; M.spec = 0.85;
      if (Math.abs(y) > 0.45) { M.e[0] = 1; M.e[1] = 0.45; M.e[2] = 0.75; }
    }
    return {key: 'wheel:' + p.id, pre: haloUnder([255, 140, 210], 0.48, 0.1), pixel: function () { return marcher({sdf: sdf, shade: shade, bound: 0.95, zoom: 1.2, yaw: 0.3, pitch: 0.92, roll: 0.22, step: 0.8}); }};
  }

  // Ринго Винда: огромное плоское кольцо-верфь, внутрь смотрят причальные мачты, снаружи — модули.
  function ringModel(p) {
    var RR = 0.86, N16 = TAU / 16, N48 = TAU / 48;
    function sdf(x, y, z) {
      var rad = Math.sqrt(x * x + z * z), q = rad - RR;
      var ring = sdBox2(q, y, 0.065, 0.034, 0.01);
      var a = Math.atan2(z, x), k = Math.round(a / N16), b = -k * N16, c = Math.cos(b), s = Math.sin(b);
      var px = x * c - z * s, pz = x * s + z * c;
      var pyl = sdBox3(px - (RR - 0.16), y, pz, 0.1, 0.009, 0.011);
      var pad = sdBox3(px - (RR - 0.27), y, pz, 0.022, 0.014, 0.03);
      var k2 = Math.round(a / N48), b2 = -k2 * N48, c2 = Math.cos(b2), s2 = Math.sin(b2);
      var mod = sdBox3(x * c2 - z * s2 - (RR + 0.075), y, x * s2 + z * c2, 0.018, 0.024, 0.03);
      return Math.min(ring, pyl, pad, mod);
    }
    function shade(x, y, z, nx, ny, nz, M) {
      var rad = Math.sqrt(x * x + z * z), a = Math.atan2(z, x);
      M.spec = 0.5; M.gloss = 50;
      var u = a / TAU * 96, fu = fract(u);
      if (rad < RR - 0.07) { M.c[0] = METAL[0] * 0.8; M.c[1] = METAL[1] * 0.8; M.c[2] = METAL[2] * 0.85; if (rad < RR - 0.25) { M.e[0] = 0.15; M.e[1] = 0.55; M.e[2] = 0.75; } return; }
      panelTone(M, METAL, Math.floor(u), Math.floor((rad - RR) * 40), fu < 0.08 ? 0.55 : 1);
      // Окна: голубые цепочки на внутреннем борту и сверху.
      if (nx * x + nz * z < -0.5 * rad && Math.abs(y) < 0.018 && fu > 0.2 && fu < 0.8) { M.e[0] = 0.2; M.e[1] = 0.65; M.e[2] = 0.95; }
      else if (Math.abs(ny) > 0.7 && Math.abs(rad - RR) < 0.02 && fract(u * 3) < 0.3 && hash3(Math.floor(u * 3), 1, 2) > 0.55) { M.e[0] = 0.55; M.e[1] = 0.42; M.e[2] = 0.2; }
    }
    return {key: 'ring:' + p.id, pre: haloUnder([140, 220, 255], 0.5, 0.08), pixel: function () { return marcher({sdf: sdf, shade: shade, bound: 0.99, zoom: 1.22, yaw: 0.2, pitch: 1.02, roll: -0.12, step: 0.8}); }};
  }

  // Поле астероидов: каждый камень — свой объёмный «картофель» с выбоинами и кратерами; дальние тонут в пыли.
  function asteroidModel(p) {
    var rnd = rng(hashStr(p.id + '#rocks')), base = ROCK[p.type] || ROCK.rocky, camp = BASES[p.id] || (/(база|пират)/i.test(p.about || '') ? 'pirate' : null);
    var rocks = [];
    for (var i = 0; i < 46; i++) {
      var big = i < 5, rr = big ? 0.15 + i * 0.16 : Math.pow(rnd(), 0.6), a = big ? i * 2.4 + rnd() * 0.6 : rnd() * TAU;
      rocks.push({x: Math.cos(a) * rr * 0.86, y: Math.sin(a) * rr * 0.3 + (rnd() - 0.5) * (big ? 0.1 : 0.3), z: Math.sin(a) * rr,
        size: big ? 0.075 + rnd() * 0.06 : 0.012 + Math.pow(rnd(), 2.2) * 0.05, seed: hashStr(p.id) + i * 7919, tint: 0.75 + rnd() * 0.45,
        yaw: rnd() * TAU, pitch: rnd() * TAU, roll: rnd() * TAU, i: i});
    }
    rocks.sort(function (u, v) { return u.z - v.z; });
    var dust = [];
    for (var d = 0; d < 260; d++) dust.push([(rnd() - 0.5) * 1.8, (rnd() - 0.5) * 0.7, rnd(), rnd()]);
    function rockSprite(k, px, fog) {
      var N = makeNoise(k.seed), col = lin(mix([0, 0, 0], base, k.tint * fog)), stretch = 0.75 + (k.seed % 50) / 100;
      var sdf = function (x, y, z) {
        var r = Math.sqrt(x * x * stretch + y * y + z * z / stretch) || 1e-6, ux = x / r, uy = y / r, uz = z / r;
        var disp = (N.noise(ux * 1.7 + 3, uy * 1.7, uz * 1.7) - 0.5) * 0.5 + (N.noise(ux * 4.1, uy * 4.1 + 7, uz * 4.1) - 0.5) * 0.16;
        return (r - 0.68 * (1 + disp)) * 0.7;
      };
      var shade = function (x, y, z, nx, ny, nz, M) {
        var cc = N.cells(x * 4.5 + 9, y * 4.5, z * 4.5), rr = 0.22 + cc[2] * 0.2, dd = cc[0], v = 0.8 + N.noise(x * 9, y * 9, z * 9) * 0.4;
        if (dd < rr) v *= 0.62 + 0.38 * dd / rr;
        if (Math.abs(dd - rr) < 0.05) v *= 1.22;
        M.c[0] = col[0] * v; M.c[1] = col[1] * v; M.c[2] = col[2] * v; M.spec = p.type === 'ice' ? 0.4 : 0.06; M.gloss = 18;
      };
      var pix = marcher({sdf: sdf, shade: shade, bound: 1.0, zoom: 1.0, yaw: k.yaw, pitch: k.pitch, roll: k.roll, step: 0.75});
      var c = makeCanvas(px), c2 = ctx2d(c);
      if (!c2 || !c2.createImageData) return null;
      var img = c2.createImageData(px, px), dt = img.data, out = [0, 0, 0, 0];
      for (var y = 0; y < px; y++) for (var x = 0; x < px; x++) {
        pix((x + 0.5) / px * 2 - 1, 1 - (y + 0.5) / px * 2, out, 1.5 / px);
        var q = (y * px + x) * 4; dt[q] = out[0]; dt[q + 1] = out[1]; dt[q + 2] = out[2]; dt[q + 3] = out[3];
      }
      c2.putImageData(img, 0, 0);
      return c;
    }
    var sprites = {};
    function post(ctx, S) {
      var cx = S / 2, cy = S / 2, F = S * 0.46;
      // Пыль: мягкое бурое облако и крошка.
      var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, S * 0.46);
      g.addColorStop(0, rgba(mix(base, [255, 230, 200], 0.2), 0.12)); g.addColorStop(1, rgba(base, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, S * 0.46, S * 0.24, 0, 0, TAU); ctx.fill();
      dust.forEach(function (q) { ctx.fillStyle = 'rgba(220,206,190,' + (0.06 + q[3] * 0.22).toFixed(2) + ')'; var s = q[2] < 0.9 ? 1.1 : 1.8; ctx.fillRect(cx + q[0] * F, cy + q[1] * F, s * S / 480, s * S / 480); });
      rocks.forEach(function (k) {
        var depth = (k.z + 1) / 2, sc = 0.85 + depth * 0.3, r = k.size * S * sc * 1.25, px = Math.max(6, Math.min(140, Math.round(r * 2)));
        var key = k.i + ':' + px, sp = sprites[key];
        // Дальние камни темнее (тонут в пыли), но не прозрачные.
        if (sp === undefined) sp = sprites[key] = rockSprite(k, px, 0.55 + depth * 0.45);
        if (!sp) return;
        var x = cx + k.x * F, y = cy + k.y * F;
        ctx.drawImage(sp, x - r, y - r, r * 2, r * 2);
        if (camp && k.i === 0) {
          ctx.save();
          if (camp === 'domes') {
            for (var j = 0; j < 3; j++) {
              var dx = x - r * 0.3 + j * r * 0.26, dy = y - r * 0.2 + (j % 2) * r * 0.1;
              var dg = ctx.createRadialGradient(dx - r * 0.04, dy - r * 0.05, 1, dx, dy, r * 0.14);
              dg.addColorStop(0, '#f4f8ff'); dg.addColorStop(1, '#6f86a8');
              ctx.fillStyle = dg; ctx.beginPath(); ctx.arc(dx, dy, r * 0.13, Math.PI, 0); ctx.fill();
            }
          }
          ctx.globalCompositeOperation = 'lighter';
          for (var m = 0; m < 7; m++) {
            var lx = x + Math.cos(m * 2.4) * r * 0.42, ly = y + Math.sin(m * 2.4) * r * 0.3, lr = Math.max(2, r * 0.06);
            var lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr * 2);
            lg.addColorStop(0, camp === 'domes' ? 'rgba(190,230,255,0.95)' : 'rgba(255,210,110,0.95)'); lg.addColorStop(1, 'rgba(255,200,120,0)');
            ctx.fillStyle = lg; ctx.fillRect(lx - lr * 2, ly - lr * 2, lr * 4, lr * 4);
          }
          ctx.restore();
        }
      });
    }
    return {key: 'rocks:' + p.id, noPixels: true, post: post};
  }

  // Скопление чёрных дыр: светящиеся газовые диски, искривлённый вокруг дыр свет (диск виден и над дырой), тонкое
  // огненное кольцо по краю тени, вокруг — туманность, затянутая в воронки.
  function mawModel(p) {
    var rnd = rng(hashStr(p.id + '#maw')), N = makeNoise(hashStr(p.id + '#gas')), holes = [];
    var spots = [[-0.24, -0.06, 0.11], [0.3, -0.2, 0.085], [0.1, 0.26, 0.07]];
    for (var i = 0; i < spots.length; i++) holes.push({x: spots[i][0] + (rnd() - 0.5) * 0.05, y: spots[i][1] + (rnd() - 0.5) * 0.05, r: spots[i][2], tilt: (rnd() - 0.5) * 0.5, k: 0.2 + rnd() * 0.1, seed: rnd() * 50});
    function diskEm(h, rho, phi, out) {
      // Яркость диска: горячий у края тени, остывает наружу; закрученные волокна; приближающаяся сторона ярче.
      var a = rho / h.r;
      if (a < 1.55 || a > 4.6) return 0;
      var prof = Math.pow(1.55 / a, 2.2) * sstep(1.55, 1.75, a) * (1 - sstep(3.6, 4.6, a));
      var swirl = N.noise(Math.cos(phi - a * 0.9) * 2.2 + h.seed, Math.sin(phi - a * 0.9) * 2.2, a * 2.5) * 0.7 + 0.5;
      var dop = 1 + 0.55 * Math.cos(phi);
      var I = prof * swirl * dop * 2.3, temp = sstep(1.5, 3.6, a);
      out[0] = I * (1.0); out[1] = I * (0.82 - temp * 0.35); out[2] = I * (0.55 - temp * 0.42);
      return I;
    }
    var em = [0, 0, 0];
    function pixel() {
      return function (X, Y, out) {
        var rr = Math.sqrt(X * X + Y * Y);
        if (rr > 1) { out[3] = 0; return; }
        // Туманность, искривлённая дырами.
        var sx = X, sy = Y;
        for (var i = 0; i < holes.length; i++) { var h = holes[i], dx = X - h.x, dy = Y - h.y, d2 = dx * dx + dy * dy + 1e-6, bend = h.r * h.r * 2.2 / d2; sx += dx * bend; sy += dy * bend; }
        var n1 = N.fbm(sx * 2.4 + 5, sy * 2.4, 1.7, 5), n2 = N.fbm(sx * 5 + 1, sy * 5 + 3, 4.2, 4);
        var fade = 1 - sstep(0.45, 1, rr), gas = Math.pow(n1, 2.2) * 1.9 * fade;
        var r = gas * (0.42 + n2 * 0.4), g = gas * (0.16 + n2 * 0.18), b = gas * (0.75 + n2 * 0.2), occ = 0;
        // Звёзды фона, тоже искривлённые.
        if (hash3(Math.floor(sx * 260), Math.floor(sy * 260), 1) > 0.9965) { r += 0.7; g += 0.7; b += 0.8; }
        for (var j = 0; j < holes.length; j++) {
          var H = holes[j], hx = X - H.x, hy = Y - H.y, d = Math.sqrt(hx * hx + hy * hy), ct = Math.cos(H.tilt), st = Math.sin(H.tilt);
          if (d > H.r * 6) continue;
          var u = hx * ct + hy * st, v = -hx * st + hy * ct, rho = Math.sqrt(u * u + (v / H.k) * (v / H.k)), phi = Math.atan2(v / H.k, u);
          // Задняя половина диска (за дырой).
          if (v < 0 && d > H.r) { var Ib = diskEm(H, rho, phi, em); if (Ib > 0) { r += em[0]; g += em[1]; b += em[2]; } }
          // Изображение задней части диска, загнутое светом над и под дырой.
          if (d > H.r && d < H.r * 2.9) {
            var lr = H.r * 1.55 + (d - H.r * 1.04) * 1.9, ang = Math.atan2(v, u), w = v < 0 ? 1 : 0.38;
            var Il = diskEm(H, lr, ang + Math.PI, em) * w * sstep(H.r * 1.02, H.r * 1.12, d);
            if (Il > 0) { r += em[0] * w; g += em[1] * w; b += em[2] * w; }
          }
          if (d < H.r) { r = 0; g = 0; b = 0; occ = 1; }
          // Огненное кольцо по краю тени.
          var pr = (d - H.r * 1.03) / (H.r * 0.035), ring = Math.exp(-pr * pr);
          if (ring > 0.01) { r += ring * 1.1; g += ring * 0.85; b += ring * 0.6; }
          // Передняя половина диска закрывает дыру.
          if (v >= 0) { var If = diskEm(H, rho, phi, em); if (If > 0) { var a = Math.min(1, If * 1.4); r = r * (1 - a) + em[0]; g = g * (1 - a) + em[1]; b = b * (1 - a) + em[2]; occ *= 1 - a * 0.6; } }
        }
        // Свет «сам по себе» (газ, диски) + непрозрачная тень дыры: прозрачность = max(тень, яркость).
        var Dr = Math.sqrt(r > 1 ? 1 : r), Dg = Math.sqrt(g > 1 ? 1 : g), Db = Math.sqrt(b > 1 ? 1 : b), A = Math.max(occ, Dr, Dg, Db);
        if (A < 0.004) { out[3] = 0; return; }
        out[0] = Math.min(1, Dr / A) * 255; out[1] = Math.min(1, Dg / A) * 255; out[2] = Math.min(1, Db / A) * 255; out[3] = A * 255;
      };
    }
    return {key: 'maw:' + p.id, pixel: pixel};
  }

  /* ---------- обновление 108: постройки и верфи — объёмные модели ----------
     Каждая постройка (космопорт, дворец, храм, щит, завод, шахта…) — маленькая 3D-модель со светом и тенью, тем же
     способом, что станции (обновление 107). Цвет стен и площадки — по планете (песчаник на пустынях, белый на льду,
     металл в городах). Модели считаются в фоне маленькими порциями (страница не подвисает) и запоминаются.
     Орбитальная верфь — открытый каркас-док, внутри — недостроенный корабль, искры сварки и огни. */
  var G0 = -0.5;
  function sdCylY(x, y, z, r, h) { var d = Math.sqrt(x * x + z * z) - r, e = Math.abs(y) - h; return Math.min(Math.max(d, e), 0) + Math.sqrt((d > 0 ? d * d : 0) + (e > 0 ? e * e : 0)); }
  // Конус: основание радиуса r на высоте 0, вершина — на высоте h.
  function sdConeY(x, y, z, r, h) { var q = Math.sqrt(x * x + z * z), k = Math.sqrt(h * h + r * r); return Math.max((q * h - (h - y) * r) / k, -y, y - h); }
  function sdSeg(px, py, pz, ax, ay, az, bx, by, bz, r) {
    var bax = bx - ax, bay = by - ay, baz = bz - az, pax = px - ax, pay = py - ay, paz = pz - az;
    var t = (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz); t = t < 0 ? 0 : t > 1 ? 1 : t;
    var qx = pax - bax * t, qy = pay - bay * t, qz = paz - baz * t; return Math.sqrt(qx * qx + qy * qy + qz * qz) - r;
  }
  function sdSph(x, y, z, r) { return Math.sqrt(x * x + y * y + z * z) - r; }
  function setC(M, c, k) { k = k == null ? 1 : k; M.c[0] = c[0] * k; M.c[1] = c[1] * k; M.c[2] = c[2] * k; }
  function setE(M, c, k) { k = k == null ? 1 : k; M.e[0] = c[0] * k; M.e[1] = c[1] * k; M.e[2] = c[2] * k; }
  var WARM = [0.75, 0.52, 0.22], COLD = [0.25, 0.6, 1.0], RED = [0.9, 0.12, 0.08], PINK = [0.95, 0.3, 0.7];
  // Окна на стенах: сетка, часть горит (p — доля горящих).
  function windows(M, x, y, z, nx, ny, nz, rows, cols, col, p, seed) {
    if (Math.abs(ny) > 0.45) return false;
    var u = (Math.abs(nx) > Math.abs(nz) ? z : x) * cols, v = y * rows;
    if (fract(u) < 0.5 && fract(v) < 0.42) {
      M.c[0] *= 0.25; M.c[1] *= 0.25; M.c[2] *= 0.3;
      if (hash3(Math.floor(u), Math.floor(v), seed || 1) < p) setE(M, col, 0.7 + 0.3 * hash3(Math.floor(u), Math.floor(v), 9));
      return true;
    }
    return false;
  }
  // Корпус корабля-клина (нос — к +x): длина L, ширина W, высота H.
  function sdHull(x, y, z, L, W, H) {
    var w = W * (L - x) / (1.7 * L), h = H * (0.35 + 0.65 * (L - x) / (1.7 * L));
    return Math.max(Math.abs(z) - w, Math.abs(y) - h, x - L, -x - L * 0.7) * 0.8;
  }
  // Цвета построек по виду планеты: [стены, площадка].
  var BTONE = {
    urban: [[150, 156, 170], [74, 80, 92]], desert: [[210, 182, 140], [156, 126, 90]], ice: [[226, 232, 240], [170, 182, 198]],
    forest: [[164, 150, 124], [78, 94, 64]], swamp: [[138, 136, 112], [66, 80, 58]], volcano: [[120, 112, 106], [56, 48, 46]],
    ocean: [[206, 214, 224], [80, 112, 140]], rocky: [[166, 160, 150], [102, 98, 92]], gas: [[190, 180, 168], [110, 100, 96]],
    crystal: [[196, 196, 216], [112, 112, 140]], dark: [[118, 118, 134], [52, 52, 62]]
  };
  function tones(p) { var t = BTONE[p && p.type] || BTONE.rocky; return {wall: lin(t[0]), pad: lin(t[1]), metal: METAL, dark: METAL_D, gold: GOLD, moss: /forest|swamp|ocean/.test(p && p.type || ''), dry: /desert|volcano|ice|dark|crystal|gas/.test(p && p.type || '')}; }
  // Пятно земли с неровным краем (поле, карьер, вода) — не идеальный круг, а «клякса».
  function sdBlob(x, y, z, R, h) { var a = Math.atan2(z, x), r = R * (0.84 + 0.09 * Math.sin(3 * a + 1.3) + 0.05 * Math.sin(7 * a + 0.4) + 0.03 * Math.sin(13 * a)); return Math.max((Math.sqrt(x * x + z * z) - r) * 0.85, Math.abs(y) - h); }

  function padPart(T, r) {
    r = r || 0.8;
    return {pad: true, d: function (x, y, z) { return sdCylY(x, y - G0 + 0.035, z, r - 0.02, 0.025) - 0.012; },
      m: function (M, x, y, z) {
        var q = Math.sqrt(x * x + z * z), n = 0.88 + 0.16 * hash3(Math.floor(x * 14 + 40), Math.floor(z * 14 + 40), 5);
        setC(M, T.pad, n); if (Math.abs(q - r * 0.84) < 0.014) setC(M, T.pad, 1.45); M.spec = 0.08; M.gloss = 12;
      }};
  }
  function wallM(T, k, rows, cols, col, p) {
    return function (M, x, y, z, nx, ny, nz) {
      setC(M, T.wall, (k || 1) * (0.92 + 0.12 * hash3(Math.floor(y * 30 + 50), Math.floor((x + z) * 6 + 50), 3))); M.spec = 0.25; M.gloss = 30;
      if (ny > 0.7) setC(M, T.wall, (k || 1) * 0.8);
      if (rows) windows(M, x, y, z, nx, ny, nz, rows, cols, col || WARM, p == null ? 0.55 : p, 4);
    };
  }
  function metalM(base, k, spec) { return function (M, x, y, z) { panelTone(M, base, Math.floor(x * 12 + 99), Math.floor((y + z) * 12 + 99), k || 1); M.spec = spec || 0.55; M.gloss = 60; }; }
  function glowM(col, k) { return function (M) { setC(M, [0.05, 0.05, 0.05]); setE(M, col, k || 1); }; }
  function colM(c, spec, gloss) { return function (M) { setC(M, c); M.spec = spec || 0.2; M.gloss = gloss || 24; }; }

  var ARCH = {
    port: function (T, R) {
      var tx = -0.42, tz = -0.32;
      return [padPart(T),
        {d: function (x, y, z) { return sdCylY(x - 0.08, y - G0 - 0.05, z + 0.05, 0.5, 0.035) - 0.01; },
          m: function (M, x, y, z, nx, ny) { var q = Math.hypot(x - 0.08, z + 0.05); setC(M, T.dark, 1.1); M.spec = 0.3; if (ny > 0.6 && (Math.abs(q - 0.4) < 0.014 || Math.abs(q - 0.22) < 0.01)) setE(M, [0.9, 0.7, 0.2], 0.55); if (ny > 0.6 && q > 0.47) setE(M, COLD, fract(Math.atan2(z + 0.05, x - 0.08) * 3) < 0.25 ? 0.8 : 0); }},
        {d: function (x, y, z) { return sdCylY(x - tx, y - G0 - 0.28, z - tz, 0.055, 0.28); }, m: wallM(T, 1)},
        {d: function (x, y, z) { return sdCylY(x - tx, y - G0 - 0.58, z - tz, 0.15, 0.045) - 0.01; }, m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 1.05); M.spec = 0.4; if (Math.abs(ny) < 0.6) { M.c[0] *= 0.2; M.c[1] *= 0.2; M.c[2] *= 0.25; setE(M, COLD, 0.55); } }},
        {d: function (x, y, z) { var c = Math.cos(0.5), s = Math.sin(0.5), u = (x - 0.1) * c - (z + 0.05) * s, w = (x - 0.1) * s + (z + 0.05) * c; return sdHull(u, y - G0 - 0.12, w, 0.24, 0.2, 0.05); },
          m: function (M, x, y, z, nx, ny) { setC(M, METAL, 1.1); M.spec = 0.6; M.gloss = 70; if (ny > 0.5 && Math.abs(Math.sin(x * 40)) < 0.15) setC(M, lin([170, 50, 40])); }}
      ];
    },
    city: function (T, R) {
      var parts = [padPart(T)], n = 5 + Math.floor(R() * 3);
      for (var i = 0; i < n; i++) (function (i) {
        var a = i / n * TAU + R() * 0.5, rr = i === 0 ? 0 : 0.28 + R() * 0.3, cx = Math.cos(a) * rr, cz = Math.sin(a) * rr;
        var w = 0.07 + R() * 0.06, h = (i === 0 ? 0.9 : 0.3 + R() * 0.45), dd = 0.07 + R() * 0.05, round = R() < 0.35;
        parts.push({d: function (x, y, z) { return round ? sdCylY(x - cx, y - G0 - h / 2, z - cz, w, h / 2) : sdBox3(x - cx, y - G0 - h / 2, z - cz, w, h / 2, dd) - 0.004; },
          m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 0.85 + (i % 3) * 0.08); M.spec = 0.5; M.gloss = 70; windows(M, x, y, z, nx, ny, nz, 46, 34, WARM, 0.45, i + 3); }});
        parts.push({d: function (x, y, z) { return sdSph(x - cx, y - G0 - h - 0.012, z - cz, 0.014); }, m: glowM(RED, 1)});
      })(i);
      return parts;
    },
    casino: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return sdCylY(x, y - G0 - 0.4, z, 0.13 - (y - G0) * 0.05, 0.4); }, m: function (M, x, y, z, nx, ny, nz) { setC(M, METAL_D, 0.9); M.spec = 0.7; M.gloss = 90; var b = fract((y - G0) * 9); if (b < 0.18) setE(M, Math.floor((y - G0) * 9) % 2 ? PINK : COLD, 0.9); }},
        {d: function (x, y, z) { return sdTorus(x, y - G0 - 0.7, z, 0.24, 0.035); }, m: function (M, x, y, z) { setC(M, METAL, 1); M.spec = 0.7; if (fract(Math.atan2(z, x) * 4) < 0.3) setE(M, PINK, 0.9); }},
        {d: function (x, y, z) { return sdCylY(x + 0.35, y - G0 - 0.12, z - 0.2, 0.2, 0.12) - 0.02; }, m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 0.9); windows(M, x, y, z, nx, ny, nz, 28, 24, PINK, 0.6, 5); }},
        {d: function (x, y, z) { return sdSph(x, y - G0 - 0.86, z, 0.05); }, m: glowM(COLD, 1)}
      ];
    },
    bank: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return sdBox3(x, y - G0 - 0.05, z, 0.5, 0.05, 0.36) - 0.005; }, m: wallM(T, 1.1)},
        {d: function (x, y, z) { var cx = Math.max(-0.4, Math.min(0.4, Math.round(x / 0.1) * 0.1)), d1 = sdCylY(x - cx, y - G0 - 0.25, z - 0.26, 0.032, 0.16); return Math.min(d1, sdBox3(x, y - G0 - 0.25, z + 0.06, 0.42, 0.16, 0.28)); }, m: wallM(T, 1.15, 0, 0)},
        {d: function (x, y, z) { var yy = y - G0 - 0.43; return Math.max(Math.abs(z) - 0.36, -yy, Math.abs(x) * 0.45 + yy - 0.17) * 0.9; }, m: function (M) { setC(M, GOLD, 1.2); M.spec = 0.8; M.gloss = 80; }},
        {d: function (x, y, z) { return sdBox3(x, y - G0 - 0.42, z, 0.48, 0.03, 0.34); }, m: wallM(T, 1.05)}
      ];
    },
    factory: function (T, R) {
      var dome = R() < 0.4;
      return [padPart(T),
        {d: function (x, y, z) { var yy = y - G0, saw = 0.22 + fract(x * 5) * 0.06; return Math.max(sdBox3(x + 0.05, yy - 0.15, z, 0.48, 0.15, 0.28), yy - saw); },
          m: function (M, x, y, z, nx, ny, nz) { setC(M, T.dark, 1.15); M.spec = 0.45; M.gloss = 50; if (ny > 0.3 && nx < -0.3) setE(M, WARM, 0.55); else windows(M, x, y, z, nx, ny, nz, 30, 22, WARM, 0.7, 6); }},
        {d: function (x, y, z) { return Math.min(sdCylY(x - 0.28, y - G0 - 0.4, z + 0.12, 0.05, 0.4), sdCylY(x - 0.12, y - G0 - 0.32, z + 0.14, 0.045, 0.32)); },
          m: function (M, x, y, z) { setC(M, T.wall, 0.9); if (fract((y - G0) * 10) < 0.15) setC(M, lin([180, 60, 40])); if (y - G0 > 0.74 || (y - G0 > 0.6 && Math.abs(x - 0.12) < 0.06)) setE(M, [1, 0.45, 0.15], 0.5); M.spec = 0.3; }},
        dome ? {d: function (x, y, z) { return Math.max(sdSph(x + 0.35, y - G0 - 0.02, z - 0.38, 0.22), G0 - y); }, m: metalM(METAL, 1, 0.7)}
          : {d: function (x, y, z) { return Math.min(sdSph(x + 0.4, y - G0 - 0.16, z - 0.4, 0.13), sdCylY(x + 0.4, y - G0 - 0.08, z - 0.4, 0.13, 0.08)); }, m: metalM(METAL, 1.1, 0.7)}
      ];
    },
    refinery: function (T, R) {
      var tanks = [[-0.3, 0.3, 0.17], [0.05, 0.38, 0.14], [0.36, 0.22, 0.15]];
      return [padPart(T),
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < 3; i++) { var t = tanks[i]; d = Math.min(d, sdSph(x - t[0], y - G0 - t[2] - 0.08, z - t[1], t[2]), sdCylY(x - t[0], y - G0 - 0.05, z - t[1], t[2] * 0.6, 0.05)); } return d; },
          m: function (M, x, y, z) { setC(M, T.wall, 1.1); M.spec = 0.8; M.gloss = 80; if (Math.abs(y - G0 - 0.25) < 0.012) setC(M, lin([200, 80, 40])); }},
        {d: function (x, y, z) { return Math.min(sdCylY(x + 0.1, y - G0 - 0.42, z + 0.25, 0.06, 0.42), sdSeg(x, y, z, -0.3, G0 + 0.18, 0.3, 0.36, G0 + 0.12, 0.22, 0.022), sdSeg(x, y, z, -0.1, G0 + 0.2, -0.25, 0.05, G0 + 0.2, 0.38, 0.02)); },
          m: function (M, x, y, z) { setC(M, METAL_D, 1.2); M.spec = 0.5; if (y - G0 > 0.8) setE(M, [1, 0.5, 0.15], 0.9); else if (fract((y - G0) * 8) < 0.12 && y - G0 > 0.3) setC(M, lin([220, 200, 60])); }},
        {d: function (x, y, z) { return sdBox3(x + 0.42, y - G0 - 0.1, z + 0.2, 0.12, 0.1, 0.14) - 0.01; }, m: wallM(T, 0.9, 30, 30, WARM, 0.7)}
      ];
    },
    shield: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return sdCylY(x, y - G0 - 0.06, z, 0.36, 0.06) - 0.01; }, m: wallM(T, 0.9, 40, 20, COLD, 0.6)},
        {d: function (x, y, z) { return sdConeY(x, y - G0 - 0.1, z, 0.16, 0.62); }, m: function (M, x, y, z) { setC(M, T.wall, 1.05); M.spec = 0.5; M.gloss = 60; if (fract((y - G0) * 7) < 0.1) setE(M, COLD, 0.5); }},
        {d: function (x, y, z) { return sdTorus(x, y - G0 - 0.28, z, 0.24, 0.025); }, m: function (M, x, y, z) { setC(M, METAL, 1); M.spec = 0.7; setE(M, COLD, fract(Math.atan2(z, x) * 1.6) < 0.4 ? 0.6 : 0.15); }},
        {d: function (x, y, z) { return sdSph(x, y - G0 - 0.7, z, 0.09); }, m: function (M) { setC(M, [0.2, 0.4, 0.6]); setE(M, [0.45, 0.8, 1], 1); M.spec = 1; M.gloss = 120; }},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < 4; i++) { var a = i / 4 * TAU + 0.4; d = Math.min(d, sdSeg(x, y, z, Math.cos(a) * 0.34, G0 + 0.1, Math.sin(a) * 0.34, Math.cos(a) * 0.1, G0 + 0.46, Math.sin(a) * 0.1, 0.016)); } return d; }, m: metalM(METAL_D, 1.1)}
      ];
    },
    cantina: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return Math.min(Math.max(sdSph(x, y - G0, z, 0.36), G0 - y), Math.max(sdSph(x + 0.4, y - G0, z - 0.22, 0.2), G0 - y)) - 0.004; },
          m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 1.05 + 0.08 * Math.sin(x * 40 + z * 30)); M.spec = 0.08; M.gloss = 10; var yy = y - G0; if (yy < 0.16 && nz > 0.7 && Math.abs(x) < 0.07) { setC(M, [0.02, 0.02, 0.02]); setE(M, WARM, 0.5); } if (Math.abs(yy - 0.2) < 0.012) setC(M, T.wall, 0.75); }},
        {d: function (x, y, z) { return sdCylY(x - 0.18, y - G0 - 0.4, z - 0.12, 0.012, 0.08); }, m: metalM(METAL_D)},
        {d: function (x, y, z) { return Math.min(sdCylY(x - 0.42, y - G0 - 0.12, z + 0.3, 0.05, 0.12), sdCylY(x - 0.55, y - G0 - 0.09, z + 0.12, 0.04, 0.09)); }, m: function (M, x, y, z) { setC(M, T.wall, 0.9); M.spec = 0.2; if (fract((y - G0) * 14) < 0.2) setC(M, METAL_D, 0.8); }}
      ];
    },
    market: function (T, R) {
      var tents = [], cols = [lin([190, 60, 50]), lin([220, 180, 70]), lin([70, 120, 190]), lin([210, 200, 180]), lin([120, 160, 80])];
      for (var i = 0; i < 6; i++) { var a = i / 6 * TAU + R(), r = 0.18 + R() * 0.32; tents.push([Math.cos(a) * r, Math.sin(a) * r, 0.1 + R() * 0.06, 0.18 + R() * 0.12, cols[i % 5]]); }
      return [padPart(T),
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < tents.length; i++) { var t = tents[i]; d = Math.min(d, sdConeY(x - t[0], y - G0 - 0.08, z - t[1], t[2] * 1.3, t[3] - 0.08)); } return d; },
          m: function (M, x, y, z) { var best = 0, bd = 9; for (var i = 0; i < tents.length; i++) { var dd = Math.hypot(x - tents[i][0], z - tents[i][1]); if (dd < bd) { bd = dd; best = i; } } setC(M, tents[best][4], fract(Math.atan2(z - tents[best][1], x - tents[best][0]) * 1.9) < 0.5 ? 1 : 0.75); M.spec = 0.05; }},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < tents.length; i++) { var t = tents[i]; d = Math.min(d, sdCylY(x - t[0], y - G0 - 0.045, z - t[1], t[2] * 0.9, 0.045)); } return d; }, m: function (M) { setC(M, [0.03, 0.025, 0.02]); setE(M, WARM, 0.35); }},
        {d: function (x, y, z) { return Math.min(sdBox3(x - 0.5, y - G0 - 0.04, z + 0.1, 0.05, 0.04, 0.05), sdBox3(x - 0.42, y - G0 - 0.035, z + 0.24, 0.04, 0.035, 0.04), sdBox3(x + 0.48, y - G0 - 0.04, z - 0.2, 0.05, 0.04, 0.06)); }, m: colM(lin([130, 96, 60]), 0.1)}
      ];
    },
    village: function (T, R) {
      var huts = []; for (var i = 0; i < 5; i++) { var a = i / 5 * TAU + R() * 0.6, r = i ? 0.38 + R() * 0.15 : 0; huts.push([Math.cos(a) * r, Math.sin(a) * r, 0.09 + R() * 0.05 + (i ? 0 : 0.05)]); }
      return [padPart(T),
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < huts.length; i++) { var h = huts[i]; d = Math.min(d, sdCylY(x - h[0], y - G0 - h[2] * 0.6, z - h[1], h[2], h[2] * 0.6)); } return d; },
          m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 0.95); M.spec = 0.08; if (Math.abs(ny) < 0.4 && fract(Math.atan2(nz, nx) * 1.27) < 0.12 && y - G0 < 0.1) { setC(M, [0.02, 0.02, 0.02]); setE(M, WARM, 0.5); } }},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < huts.length; i++) { var h = huts[i]; d = Math.min(d, sdConeY(x - h[0], y - G0 - h[2] * 1.2, z - h[1], h[2] * 1.3, h[2] * 1.1)); } return d; },
          m: function (M, x, y, z) { setC(M, lin([120, 86, 52]), 0.9 + 0.2 * Math.sin((x + z) * 90)); M.spec = 0.05; }}
      ];
    },
    farm: function (T) {
      return [
        // На сухих мирах — влагосборная ферма на утоптанной земле; на остальных — поля полосами. Край неровный.
        {d: function (x, y, z) { return sdBlob(x, y - G0 + 0.01, z, 0.66, 0.01); },
          m: function (M, x, y, z, nx, ny) { var s = Math.floor((x * 0.8 + z * 0.6) * 9), k = hash3(s, 3, 1);
            if (T.dry) setC(M, T.pad, 1.15 + 0.12 * Math.sin((x * 0.6 - z * 0.8) * 50));
            else setC(M, k < 0.5 ? lin([96, 140, 60]) : k < 0.8 ? lin([200, 170, 80]) : lin([120, 96, 60]), 0.85 + 0.25 * fract((x * 0.6 - z * 0.8) * 60));
            M.spec = 0.05; }},
        {d: function (x, y, z) { return Math.min(sdCylY(x + 0.3, y - G0 - 0.28, z + 0.25, 0.1, 0.28), sdSph(x + 0.3, y - G0 - 0.56, z + 0.25, 0.1)); }, m: function (M, x, y, z) { setC(M, T.wall, 1.1); if (fract((y - G0) * 10) < 0.08) setC(M, lin([170, 70, 50])); M.spec = 0.5; }},
        {d: function (x, y, z) { return sdBox3(x + 0.05, y - G0 - 0.1, z + 0.4, 0.16, 0.1, 0.1) - 0.01; }, m: wallM(T, 0.95, 30, 25, WARM, 0.5)},
        {d: function (x, y, z) { var d = 9, P = [[0.3, 0.2], [0.45, -0.1], [0.15, -0.35], [-0.1, 0.4]]; for (var i = 0; i < P.length; i++) d = Math.min(d, sdCylY(x - P[i][0], y - G0 - 0.14, z - P[i][1], 0.018, 0.14), sdCylY(x - P[i][0], y - G0 - 0.2, z - P[i][1], 0.04, 0.012)); return d; },
          m: function (M, x, y, z) { setC(M, METAL, 1.1); M.spec = 0.7; if (y - G0 > 0.27) setE(M, COLD, 0.5); }}
      ];
    },
    seacity: function (T) {
      return [
        {d: function (x, y, z) { return sdBlob(x, y - G0 + 0.01, z, 0.74, 0.01); }, m: function (M, x, y, z) { setC(M, lin([30, 70, 110]), 0.9 + 0.2 * Math.sin(x * 50 + Math.sin(z * 30) * 2)); M.spec = 1; M.gloss = 120; }},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < 6; i++) { var a = i / 6 * TAU; d = Math.min(d, sdCylY(x - Math.cos(a) * 0.4, y - G0 - 0.12, z - Math.sin(a) * 0.4, 0.025, 0.14)); } return d; }, m: metalM(METAL_D, 1.1)},
        {d: function (x, y, z) { return sdCylY(x, y - G0 - 0.26, z, 0.55, 0.035) - 0.01; }, m: function (M, x, y, z, nx, ny) { setC(M, T.wall, 1.05); M.spec = 0.5; if (Math.abs(ny) < 0.5) { M.c[0] *= 0.3; M.c[1] *= 0.3; M.c[2] *= 0.35; if (fract(Math.atan2(z, x) * 12) < 0.4) setE(M, WARM, 0.6); } }},
        {d: function (x, y, z) { return Math.min(Math.max(sdSph(x + 0.08, y - G0 - 0.3, z - 0.05, 0.3), G0 + 0.29 - y), Math.max(sdSph(x - 0.32, y - G0 - 0.3, z + 0.2, 0.15), G0 + 0.29 - y), sdCylY(x + 0.08, y - G0 - 0.7, z - 0.05, 0.012, 0.12)); },
          m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 1.15); M.spec = 0.8; M.gloss = 90; var yy = y - G0; if (Math.abs(yy - 0.42) < 0.03 && Math.abs(ny) < 0.6) setE(M, WARM, 0.55); if (yy > 0.75) setE(M, RED, 1); }}
      ];
    },
    mine: function (T) {
      var P = [[-0.12, -0.12], [0.12, -0.12], [0.12, 0.12], [-0.12, 0.12]];
      return [
        {d: function (x, y, z) { return Math.max(sdBlob(x - 0.2, y - G0 + 0.012, z - 0.1, 0.38, 0.012), -(Math.sqrt((x - 0.25) * (x - 0.25) + (z - 0.12) * (z - 0.12)) - 0.24 + (y - G0) * 0.6)); },
          m: function (M, x, y, z, nx, ny) { setC(M, T.pad, ny > 0.6 ? 0.85 : 0.5); if (ny < 0.6 && Math.abs(Math.sin((y - G0) * 120)) < 0.3) setC(M, T.pad, 0.75); M.spec = 0.05; }},
        {d: function (x, y, z) { var d = 9, bx = -0.25, bz = -0.15; for (var i = 0; i < 4; i++) d = Math.min(d, sdSeg(x, y, z, bx + P[i][0], G0, bz + P[i][1], bx + P[i][0] * 0.3, G0 + 0.7, bz + P[i][1] * 0.3, 0.014)); for (var k = 1; k < 5; k++) { var yy = G0 + k * 0.14, s = 1 - k * 0.14; d = Math.min(d, sdBox3(x - bx, y - yy, z - bz, 0.12 * s + 0.01, 0.008, 0.12 * s + 0.01) + 0.0, 9); } return d; },
          m: function (M, x, y, z) { setC(M, lin([180, 120, 50])); M.spec = 0.4; if (y - G0 > 0.68) setE(M, RED, 0.9); }},
        {d: function (x, y, z) { return sdTorus(x + 0.25, y - G0 - 0.72, z + 0.15, 0.06, 0.012); }, m: metalM(METAL_D)},
        {d: function (x, y, z) { return Math.min(sdConeY(x + 0.1, y - G0 - 0.005, z - 0.45, 0.22, 0.18), sdConeY(x - 0.45, y - G0, z + 0.3, 0.16, 0.12)); }, m: function (M, x, y, z) { setC(M, lin([110, 90, 70]), 0.8 + 0.4 * hash3(Math.floor(x * 60 + 99), Math.floor(y * 60 + 99), Math.floor(z * 60 + 99))); M.spec = 0.1; if (hash3(Math.floor(x * 50 + 99), Math.floor(y * 50 + 99), Math.floor(z * 50 + 99)) > 0.94) setE(M, [0.4, 0.8, 0.9], 0.6); }},
        {d: function (x, y, z) { return sdBox3(x - 0.42, y - G0 - 0.07, z + 0.4, 0.12, 0.07, 0.08) - 0.008; }, m: wallM(T, 0.9, 30, 25, WARM, 0.6)}
      ];
    },
    outpost: function (T) {
      return [padPart(T, 0.7),
        {d: function (x, y, z) { return sdBox3(x + 0.12, y - G0 - 0.09, z - 0.1, 0.24, 0.09, 0.16) - 0.02; }, m: wallM(T, 1, 26, 22, WARM, 0.6)},
        {d: function (x, y, z) { return sdCylY(x - 0.28, y - G0 - 0.36, z + 0.14, 0.022, 0.36); }, m: metalM(METAL_D, 1.1)},
        {d: function (x, y, z) { var cx = x - 0.28, cy = y - G0 - 0.62, cz = z + 0.14, c = 0.8, s = 0.6, u = cx * c + cy * s, v = -cx * s + cy * c; return Math.max(Math.abs(Math.sqrt((u + 0.3) * (u + 0.3) + v * v + cz * cz) - 0.3) - 0.01, -u - 0.08); }, m: function (M) { setC(M, METAL, 1.2); M.spec = 0.6; }},
        {d: function (x, y, z) { return sdSph(x - 0.28, y - G0 - 0.74, z + 0.14, 0.022); }, m: glowM(RED, 1)},
        {d: function (x, y, z) { return sdCylY(x + 0.4, y - G0 - 0.05, z + 0.32, 0.1, 0.05) - 0.01; }, m: metalM(METAL_D)}
      ];
    },
    orbit: function (T) {
      return [padPart(T, 0.72),
        {d: function (x, y, z) { return sdCylY(x, y - G0 - 0.12, z, 0.12, 0.12); }, m: wallM(T, 1, 30, 30, COLD, 0.5)},
        {d: function (x, y, z) { var cy = y - G0 - 0.42, c = 0.75, s = 0.66, u = x * c + cy * s, v = -x * s + cy * c; return Math.max(Math.abs(Math.sqrt((u + 0.6) * (u + 0.6) + v * v + z * z) - 0.6) - 0.012, -u - 0.16); }, m: function (M) { setC(M, METAL, 1.25); M.spec = 0.6; }},
        {d: function (x, y, z) { return sdSeg(x, y, z, 0, G0 + 0.24, 0, 0.12, G0 + 0.55, 0, 0.02); }, m: metalM(METAL_D)},
        {d: function (x, y, z) { return sdSph(x - 0.12, y - G0 - 0.56, z, 0.03); }, m: glowM(COLD, 1)}
      ];
    },
    crystal: function (T, R) {
      var cr = []; for (var i = 0; i < 7; i++) { var a = i / 7 * TAU + R(), r = i ? 0.18 + R() * 0.3 : 0; cr.push([Math.cos(a) * r, Math.sin(a) * r, 0.05 + R() * 0.05 + (i ? 0 : 0.04), 0.25 + R() * 0.4 + (i ? 0 : 0.25)]); }
      var tint = lin([150, 210, 255]);
      return [padPart(T),
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < cr.length; i++) { var c = cr[i], px = Math.abs(x - c[0]), pz = Math.abs(z - c[1]), hx = Math.max(px * 0.866 + pz * 0.5, pz) - c[2]; d = Math.min(d, Math.max(hx, G0 - y, (y - G0) - c[3] + Math.max(px, pz) * 2.2)); } return d * 0.8; },
          m: function (M, x, y, z, nx, ny, nz) { setC(M, tint, 0.5); M.spec = 1; M.gloss = 140; setE(M, [0.25, 0.55, 0.9], 0.25 + 0.5 * (y - G0)); }}
      ];
    },
    ruins: function (T, R) {
      var cols = []; for (var i = 0; i < 6; i++) { var a = i / 6 * TAU, h = 0.12 + R() * 0.4; cols.push([Math.cos(a) * 0.38, Math.sin(a) * 0.3, h]); }
      var moss = lin([80, 110, 60]);
      return [padPart(T),
        {d: function (x, y, z) { return sdBox3(x, y - G0 - 0.035, z, 0.5, 0.035, 0.4) - 0.01; }, m: wallM(T, 0.85)},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < cols.length; i++) { var c = cols[i]; d = Math.min(d, Math.max(sdCylY(x - c[0], y - G0 - c[2] / 2 - 0.07, z - c[1], 0.045, c[2] / 2), (y - G0) - 0.07 - c[2] + (x - c[0]) * 0.6)); } return d; },
          m: function (M, x, y, z, nx, ny) { setC(M, T.wall, 0.9 + 0.1 * Math.cos(Math.atan2(z, x) * 30)); if (ny > 0.6 || hash3(Math.floor(x * 40 + 99), Math.floor(y * 40 + 99), Math.floor(z * 40 + 99)) > 0.8) setC(M, moss); M.spec = 0.05; }},
        {d: function (x, y, z) { return sdSeg(x, y, z, -0.18, G0 + 0.115, 0.06, 0.22, G0 + 0.115, -0.14, 0.045); }, m: wallM(T, 0.8)}
      ];
    },
    garrison: function (T) {
      var C = [[-0.38, -0.3], [0.38, -0.3], [0.38, 0.3], [-0.38, 0.3]];
      return [padPart(T),
        {d: function (x, y, z) { return Math.max(sdBox3(x, y - G0 - 0.07, z, 0.4, 0.07, 0.32), -sdBox3(x, y - G0 - 0.07, z, 0.36, 0.2, 0.28)); }, m: wallM(T, 0.9)},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < 4; i++) d = Math.min(d, sdCylY(x - C[i][0], y - G0 - 0.13, z - C[i][1], 0.07, 0.13), sdConeY(x - C[i][0], y - G0 - 0.26, z - C[i][1], 0.09, 0.08)); return d; }, m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 1); if (y - G0 > 0.26) setC(M, lin([170, 50, 40])); windows(M, x, y, z, nx, ny, nz, 30, 30, WARM, 0.4, 2); M.spec = 0.3; }},
        {d: function (x, y, z) { return Math.min(sdBox3(x + 0.08, y - G0 - 0.09, z, 0.18, 0.09, 0.1) - 0.01, sdBox3(x - 0.18, y - G0 - 0.13, z + 0.05, 0.08, 0.13, 0.08) - 0.01); }, m: wallM(T, 1.05, 34, 30, WARM, 0.6)},
        {d: function (x, y, z) { return Math.min(sdCylY(x - 0.18, y - G0 - 0.38, z + 0.05, 0.006, 0.13), sdBox3(x - 0.13, y - G0 - 0.47, z + 0.05, 0.05, 0.03, 0.004)); }, m: function (M, x) { setC(M, x < 0.17 ? lin([200, 60, 50]) : METAL); }}
      ];
    },
    clone: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return Math.max(sdSph(x, (y - G0 - 0.02) * 1.8, z, 0.42) / 1.8, G0 - y); }, m: function (M, x, y, z, nx, ny, nz) { setC(M, lin([226, 232, 240]), 1); M.spec = 0.9; M.gloss = 100; var yy = y - G0; if (Math.abs(yy - 0.12) < 0.014) setE(M, COLD, 0.7); }},
        {d: function (x, y, z) { return Math.min(Math.max(sdSph(x - 0.5, y - G0, z + 0.25, 0.16), G0 - y), Math.max(sdSph(x + 0.45, y - G0, z + 0.32, 0.14), G0 - y), sdSeg(x, y, z, 0, G0 + 0.06, 0, 0.5, G0 + 0.06, -0.25, 0.04), sdSeg(x, y, z, 0, G0 + 0.06, 0, -0.45, G0 + 0.06, -0.32, 0.04)); }, m: function (M, x, y, z) { setC(M, lin([210, 218, 228])); M.spec = 0.8; M.gloss = 90; if (Math.abs(y - G0 - 0.06) < 0.01) setE(M, COLD, 0.6); }},
        {d: function (x, y, z) { return sdCylY(x, y - G0 - 0.34, z, 0.012, 0.12); }, m: metalM(METAL_D)},
        {d: function (x, y, z) { return sdSph(x, y - G0 - 0.47, z, 0.02); }, m: glowM(RED, 1)}
      ];
    },
    medical: function (T) {
      var white = lin([228, 232, 238]);
      return [padPart(T),
        {d: function (x, y, z) { return sdBox3(x, y - G0 - 0.16, z, 0.34, 0.16, 0.22) - 0.03; }, m: function (M, x, y, z, nx, ny, nz) { setC(M, white); M.spec = 0.4; M.gloss = 50; var yy = y - G0; if (nz > 0.7 && ((Math.abs(x) < 0.03 && Math.abs(yy - 0.18) < 0.09) || (Math.abs(x) < 0.09 && Math.abs(yy - 0.18) < 0.03))) { setC(M, [0.05, 0.01, 0.01]); setE(M, RED, 1); } else windows(M, x, y, z, nx, ny, nz, 30, 30, COLD, 0.6, 8); }},
        {d: function (x, y, z) { return sdCylY(x - 0.42, y - G0 - 0.02, z - 0.28, 0.16, 0.02) - 0.004; }, m: function (M, x, y, z, nx, ny) { setC(M, T.dark, 1.1); var q = Math.hypot(x - 0.42, z - 0.28); if (ny > 0.6 && Math.abs(q - 0.11) < 0.012) setE(M, [0.9, 0.9, 0.9], 0.5); if (ny > 0.6 && Math.abs(x - 0.42) < 0.012 && Math.abs(z - 0.28) < 0.06) setE(M, [0.9, 0.9, 0.9], 0.6); }},
        {d: function (x, y, z) { return sdBox3(x + 0.05, y - G0 - 0.36, z, 0.12, 0.04, 0.1) - 0.01; }, m: wallM(T, 1.1, 0, 0)}
      ];
    },
    // Наземная верфь — стапель: корабль на опорах, по бокам — два башенных крана со стрелами, огни и искры сварки.
    shipyard: function (T) {
      var YEL = lin([214, 176, 64]);
      function crane(x, y, z, cx, cz, dir) {
        var yy = y - G0, tower = sdBox3(x - cx, yy - 0.3, z - cz, 0.03, 0.3, 0.03);
        var boom = sdBox3(x - cx, yy - 0.6, z - cz - dir * 0.2, 0.022, 0.018, 0.27);
        var cab = sdBox3(x - cx, yy - 0.56, z - cz + dir * 0.02, 0.04, 0.035, 0.05);
        var cable = sdSeg(x, y, z, cx, G0 + 0.6, cz + dir * 0.36, cx, G0 + 0.3, cz + dir * 0.36, 0.004);
        return Math.min(tower, boom, cab, cable);
      }
      return [
        {d: function (x, y, z) { return sdHull(x, y - G0 - 0.17, z, 0.5, 0.4, 0.075); },
          m: function (M, x, y, z, nx, ny) { panelTone(M, lin([196, 200, 208]), Math.floor(x * 16 + 50), Math.floor(z * 16 + 50), 1); M.spec = 0.7; M.gloss = 80;
            if (ny > 0.55 && x > -0.15 && Math.abs(z) < (0.5 - x) * 0.2 && Math.abs(z) > (0.5 - x) * 0.11) setC(M, lin([170, 46, 40]));
            if (x < -0.18 && fract(x * 18) < 0.45) setC(M, METAL_D, 0.6); }},
        {d: function (x, y, z) { var d = 9; for (var i = -1; i <= 1; i++) d = Math.min(d, sdBox3(x - i * 0.24, y - G0 - 0.045, z, 0.035, 0.045, 0.14)); return Math.min(d, sdBox3(x + 0.05, y - G0 - 0.012, z, 0.62, 0.012, 0.24)); },
          m: function (M, x, y, z, nx, ny) { setC(M, T.dark, 0.9); M.spec = 0.3; if (ny > 0.6 && y - G0 < 0.03 && (Math.abs(Math.abs(z) - 0.22) < 0.012)) setE(M, [0.9, 0.7, 0.2], 0.6); }},
        {d: function (x, y, z) { return Math.min(crane(x, y, z, -0.12, 0.4, -1), crane(x, y, z, 0.25, -0.4, 1)); },
          m: function (M, x, y, z) { setC(M, YEL, 0.95); M.spec = 0.4; if (fract((y - G0) * 16) < 0.12 && y - G0 < 0.58) setC(M, YEL, 0.45); if (y - G0 > 0.6 && Math.abs(Math.abs(z) - 0.2) > 0.22) setE(M, RED, 0.9); }},
        {d: function (x, y, z) { return Math.min(sdSph(x + 0.12, y - G0 - 0.26, z - 0.04, 0.014), sdSph(x - 0.25, y - G0 - 0.24, z + 0.04, 0.013)); }, m: glowM([1, 0.75, 0.35], 1.4)}
      ];
    },
    academy: function (T) {
      var S = [[0, 0, 0.5], [-0.2, -0.2, 0.32], [0.2, -0.2, 0.32], [0.2, 0.2, 0.32], [-0.2, 0.2, 0.32]];
      return [padPart(T),
        {d: function (x, y, z) { var yy = y - G0; return Math.min(sdBox3(x, yy - 0.07, z, 0.42, 0.07, 0.42), sdBox3(x, yy - 0.18, z, 0.34, 0.06, 0.34), sdBox3(x, yy - 0.28, z, 0.27, 0.05, 0.27)) - 0.006; }, m: wallM(T, 1.08, 36, 36, WARM, 0.5)},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < 5; i++) { var s = S[i]; d = Math.min(d, sdConeY(x - s[0], y - G0 - 0.32, z - s[1], 0.055, s[2])); } return d; }, m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 1.15); M.spec = 0.6; M.gloss = 70; if (y - G0 > 0.74) setE(M, WARM, 0.5); }}
      ];
    },
    temple: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { var yy = y - G0, d = 9; for (var i = 0; i < 5; i++) d = Math.min(d, sdBox3(x, yy - 0.05 - i * 0.1, z, 0.46 - i * 0.08, 0.05, 0.4 - i * 0.07)); return Math.min(d - 0.004, sdBox3(x, yy - 0.12, z - 0.35, 0.05, 0.12, 0.14)); },
          m: function (M, x, y, z, nx, ny) { setC(M, T.wall, 0.95 + 0.1 * hash3(Math.floor(x * 30 + 99), Math.floor(y * 20 + 99), Math.floor(z * 30 + 99))); M.spec = 0.1; if (T.moss && ny > 0.6) setC(M, lin([96, 120, 70])); }},
        {d: function (x, y, z) { return sdBox3(x, y - G0 - 0.56, z, 0.1, 0.07, 0.09) - 0.005; }, m: function (M, x, y, z, nx, ny, nz) { setC(M, T.wall, 1.1); if (nz > 0.6 && Math.abs(x) < 0.04 && y - G0 < 0.6) { setC(M, [0.02, 0.02, 0.02]); setE(M, WARM, 0.6); } }}
      ];
    },
    palace: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return Math.min(sdCylY(x + 0.12, y - G0 - 0.26, z, 0.22, 0.26), sdSph(x + 0.12, y - G0 - 0.52, z, 0.22)) - 0.006; }, m: wallM(T, 1.05, 24, 18, WARM, 0.35)},
        {d: function (x, y, z) { return Math.min(sdCylY(x - 0.3, y - G0 - 0.17, z - 0.18, 0.13, 0.17), sdSph(x - 0.3, y - G0 - 0.34, z - 0.18, 0.13), sdBox3(x - 0.05, y - G0 - 0.1, z + 0.26, 0.32, 0.1, 0.14) - 0.04); }, m: wallM(T, 0.98, 24, 18, WARM, 0.35)},
        {d: function (x, y, z) { return Math.min(sdCylY(x + 0.12, y - G0 - 0.82, z, 0.008, 0.1), sdSeg(x, y, z, -0.12, G0 + 0.74, 0, 0.12, G0 + 0.6, -0.3, 0.008)); }, m: metalM(METAL_D)},
        {d: function (x, y, z) { return sdBox3(x - 0.08, y - G0 - 0.06, z - 0.42, 0.08, 0.06, 0.06); }, m: function (M) { setC(M, lin([80, 60, 40])); M.spec = 0.2; }}
      ];
    },
    dome: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return Math.max(sdSph(x, y - G0, z, 0.45), G0 - y); }, m: function (M, x, y, z) { var a = Math.atan2(z, x), b = Math.asin(Math.max(-1, Math.min(1, (y - G0) / 0.45))); var g = fract(a * 12 / TAU) < 0.06 || fract(b * 8 / Math.PI) < 0.08; setC(M, g ? METAL : lin([100, 140, 170]), g ? 1.1 : 0.7); M.spec = g ? 0.5 : 1; M.gloss = g ? 50 : 120; if (!g) setE(M, [0.3, 0.5, 0.6], 0.18); }},
        {d: function (x, y, z) { return Math.min(sdSeg(x, y, z, 0.4, G0 + 0.08, 0.15, 0.68, G0 + 0.08, 0.25, 0.06), sdCylY(x - 0.68, y - G0 - 0.08, z - 0.25, 0.08, 0.08)); }, m: wallM(T, 1, 0, 0)},
        {d: function (x, y, z) { return sdCylY(x, y - G0 - 0.52, z, 0.01, 0.08); }, m: glowM(RED, 0.9)}
      ];
    },
    arena: function (T) {
      function ell(x, z) { return Math.sqrt(x * x / 1 + z * z / 0.55) ; }
      return [padPart(T),
        {d: function (x, y, z) { var e = ell(x, z), yy = y - G0; return Math.max(Math.abs(e - 0.5) - 0.11, yy - 0.08 - (e - 0.39) * 0.9, -yy) * 0.7; }, m: function (M, x, y, z, nx, ny) { var e = ell(x, z); setC(M, T.wall, 0.85 + (fract(e * 30) < 0.5 ? 0.15 : 0)); M.spec = 0.15; if (ny > 0.5 && e < 0.48 && fract(Math.atan2(z, x) * 8) < 0.5) setC(M, lin([150, 60, 50]), 0.9); }},
        {d: function (x, y, z) { return Math.max(ell(x, z) - 0.4, Math.abs(y - G0 - 0.012) - 0.012); }, m: function (M) { setC(M, lin([196, 160, 110])); M.spec = 0.05; }},
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < 4; i++) { var a = i / 4 * TAU + 0.78; d = Math.min(d, sdCylY(x - Math.cos(a) * 0.6, y - G0 - 0.17, z - Math.sin(a) * 0.6 * 0.74, 0.03, 0.17)); } return d; }, m: function (M, x, y) { setC(M, T.wall); if (y - G0 > 0.3) setE(M, WARM, 0.9); }}
      ];
    },
    hive: function (T, R) {
      var sp = []; for (var i = 0; i < 5; i++) { var a = i / 5 * TAU + R(), r = i ? 0.25 + R() * 0.25 : 0; sp.push([Math.cos(a) * r, Math.sin(a) * r, 0.1 + R() * 0.05, 0.4 + R() * 0.35 + (i ? 0 : 0.25)]); }
      var ochre = lin([190, 130, 80]);
      return [padPart(T),
        {d: function (x, y, z) { var d = 9; for (var i = 0; i < sp.length; i++) { var s = sp[i], yy = y - G0, bulge = 0.012 * Math.sin(yy * 30 + i); d = Math.min(d, sdConeY(x - s[0], yy, z - s[1], s[2] + bulge, s[3])); } return d * 0.85; },
          m: function (M, x, y, z, nx, ny, nz) { setC(M, ochre, 0.85 + 0.25 * Math.sin((y - G0) * 60 + Math.atan2(z, x) * 3)); M.spec = 0.08; var u = Math.atan2(nz, nx), v = (y - G0) * 14; if (fract(u * 1.5) < 0.15 && fract(v) < 0.3) { setC(M, [0.02, 0.01, 0.01]); setE(M, [1, 0.55, 0.2], hash3(Math.floor(u * 1.5 + 9), Math.floor(v), 3) > 0.5 ? 0.6 : 0); } }}
      ];
    },
    tree: function (T) {
      var green = lin([60, 110, 50]), bark = lin([90, 64, 40]);
      return [padPart(T),
        {d: function (x, y, z) { var yy = y - G0, r = 0.11 + 0.12 * Math.exp(-yy * 9) - yy * 0.03; return sdCylY(x, yy - 0.4, z, r, 0.4) * 0.8; }, m: function (M, x, y, z) { setC(M, bark, 0.8 + 0.3 * Math.sin(Math.atan2(z, x) * 14 + y * 10)); M.spec = 0.05; }},
        {d: function (x, y, z) { return Math.min(sdSph(x, y - G0 - 0.78, z, 0.3), sdSph(x + 0.22, y - G0 - 0.66, z - 0.1, 0.2), sdSph(x - 0.24, y - G0 - 0.7, z + 0.08, 0.21), sdSph(x + 0.05, y - G0 - 0.68, z + 0.24, 0.18)) + 0.015 * Math.sin(x * 50) * Math.sin(z * 50) * Math.sin(y * 50); },
          m: function (M, x, y, z, nx, ny) { setC(M, green, 0.7 + 0.5 * hash3(Math.floor(x * 30 + 99), Math.floor(y * 30 + 99), Math.floor(z * 30 + 99)) + ny * 0.2); M.spec = 0.05; }},
        {d: function (x, y, z) { return Math.min(Math.max(sdCylY(x, y - G0 - 0.3, z, 0.3, 0.012), -(Math.sqrt(x * x + z * z) - 0.12)), Math.max(sdCylY(x, y - G0 - 0.48, z, 0.24, 0.012), -(Math.sqrt(x * x + z * z) - 0.1))); }, m: function (M, x, y, z, nx, ny) { setC(M, lin([150, 110, 70])); M.spec = 0.1; if (Math.abs(ny) < 0.5 && fract(Math.atan2(z, x) * 2.5) < 0.2) setE(M, WARM, 0.8); }}
      ];
    },
    lab: function (T) {
      return [padPart(T),
        {d: function (x, y, z) { return sdCylY(x + 0.05, y - G0 - 0.17, z, 0.26, 0.17) - 0.01; }, m: wallM(T, 1.08, 30, 30, COLD, 0.55)},
        {d: function (x, y, z) { return Math.max(sdSph(x + 0.05, y - G0 - 0.34, z, 0.2), G0 + 0.34 - y); }, m: function (M) { setC(M, lin([90, 150, 190]), 0.6); M.spec = 1; M.gloss = 140; setE(M, [0.2, 0.55, 0.7], 0.35); }},
        {d: function (x, y, z) { return Math.min(sdCylY(x - 0.42, y - G0 - 0.18, z - 0.2, 0.09, 0.18), sdSph(x - 0.42, y - G0 - 0.36, z - 0.2, 0.09), sdSeg(x, y, z, 0.2, G0 + 0.2, 0.08, 0.36, G0 + 0.24, 0.18, 0.018)); }, m: function (M, x, y, z) { setC(M, METAL, 1.1); M.spec = 0.7; if (Math.abs(y - G0 - 0.22) < 0.02) setE(M, [0.3, 0.9, 0.5], 0.6); }},
        {d: function (x, y, z) { return sdCylY(x + 0.05, y - G0 - 0.62, z, 0.008, 0.08); }, m: glowM(COLD, 0.8)}
      ];
    }
  };
  // Значок постройки → модель.
  var ARCH_OF = {port: 'port', city: 'city', factory: 'factory', shield: 'shield', cantina: 'cantina', market: 'market', farm: 'farm',
    seacity: 'seacity', mine: 'mine', refinery: 'refinery', outpost: 'outpost', village: 'village', gas: 'refinery', crystal: 'crystal',
    ruins: 'ruins', garrison: 'garrison', medical: 'medical', shipyard: 'shipyard', academy: 'academy', dome: 'dome', temple: 'temple',
    palace: 'palace', clone: 'clone', droid: 'factory', arena: 'arena', hive: 'hive', tree: 'tree', bank: 'bank', lab: 'lab', casino: 'casino', orbit: 'orbit'};
  var BUILD_VIEW = {yaw: 0.62, pitch: 0.6}, BUILD_FOOT = (1 + 0.5 * Math.cos(0.6) / 0.8) / 2;
  function buildingModel(icon, p) {
    var arch = ARCH_OF[icon] || 'port', T = tones(p), R = rng(hashStr(String(p && p.id || '') + '|' + icon));
    // Обновление 109: без круглой площадки — модель стоит прямо на участке (тень рисуется под ней отдельно).
    var parts = ARCH[arch](T, R).filter(function (q) { return !q.pad; }), n = parts.length;
    function sdf(x, y, z) { var d = 9; for (var i = 0; i < n; i++) { var v = parts[i].d(x, y, z); if (v < d) d = v; } return d; }
    function shade(x, y, z, nx, ny, nz, M) {
      var best = 0, bd = 9; for (var i = 0; i < n; i++) { var v = parts[i].d(x, y, z); if (v < bd) { bd = v; best = i; } }
      parts[best].m(M, x, y, z, nx, ny, nz);
    }
    // Точка «земли» под центром модели — на 75,8% высоты картинки (см. BUILD_FOOT).
    return {sdf: sdf, shade: shade, bound: 1.0, zoom: 0.8, yaw: BUILD_VIEW.yaw, pitch: BUILD_VIEW.pitch, roll: 0, step: 0.8, arch: arch};
  }

  /* Орбитальная верфь: открытый каркас-док (балки и рёбра), внутри — корабль, задняя часть ещё «скелетом»;
     сбоку — жилой модуль с окнами, на балках — голубые огни, у корпуса — оранжевые искры сварки. */
  function yardModel(yaw) {
    var FL = 0.86, FY = 0.16, FZ = 0.3, TOP = FY * 0.55, RS = 0.29;
    // Колыбель-док, открытая сверху: нижние и боковые балки, U-образные рёбра; поперёк — кран-арка.
    function frame(x, y, z) {
      var ex = Math.abs(x) - FL, d = 9;
      for (var b = -1; b <= 1; b += 2) {
        d = Math.min(d, Math.max(sdBox2(y + FY, z - b * FZ, 0.016, 0.016, 0.004), ex), Math.max(sdBox2(y - TOP, z - b * FZ, 0.014, 0.014, 0.004), ex));
      }
      var rx = (fract(x / RS + 0.5) - 0.5) * RS;
      var u = Math.min(sdBox2(y + FY, z, 0.012, FZ, 0), sdBox2(y - (TOP - FY) / 2, Math.abs(z) - FZ, (TOP + FY) / 2, 0.012, 0));
      d = Math.min(d, Math.max(Math.abs(rx) - 0.012, u, ex));
      // Диагональные связи по бокам.
      var dg = Math.abs((fract(x / RS) - 0.5) * RS) - (y + FY) / (TOP + FY) * RS * 0.5;
      d = Math.min(d, Math.max(Math.abs(dg) - 0.008, Math.abs(Math.abs(z) - FZ) - 0.008, y - TOP, -y - FY, ex));
      // Кран-арка.
      var ax = x - 0.18, arch = Math.min(sdBox3(ax, y - 0.33, z, 0.02, 0.02, FZ + 0.02), sdBox3(ax, y - (0.33 + TOP) / 2, Math.abs(z) - FZ, 0.018, (0.33 - TOP) / 2, 0.018), sdBox3(ax, y - 0.26, z - 0.06, 0.035, 0.03, 0.04));
      return Math.min(d, arch);
    }
    function ship(x, y, z) {
      var hx = x - 0.04, h = sdHull(hx, y + 0.04, z, 0.68, 0.46, 0.07);
      // Задняя часть ещё не обшита: только рёбра и киль.
      if (hx < -0.36) { var ribs = Math.max(h, Math.abs((fract(hx / 0.06) - 0.5) * 0.06) - 0.01), keel = Math.max(h, Math.abs(z) - 0.018); h = Math.min(ribs, keel); }
      var tower = Math.min(sdBox3(hx + 0.24, y - 0.06, z, 0.07, 0.035, 0.05) - 0.008, sdBox3(hx + 0.27, y - 0.11, z, 0.03, 0.02, 0.09) - 0.005);
      return Math.min(h, tower);
    }
    function hab(x, y, z) { return Math.min(sdBox3(x + 0.2, y + 0.02, z + FZ + 0.15, 0.2, 0.05, 0.06) - 0.015, sdSeg(x, y, z, -0.2, -0.02, -FZ - 0.1, -0.2, -0.02, -FZ, 0.02), sdCylY(x + 0.42, y + 0.02, z + FZ + 0.15, 0.06, 0.07)); }
    function sparks(x, y, z) { return Math.min(sdSph(x + 0.33, y + 0.0, z - 0.1, 0.013), sdSph(x + 0.4, y - 0.01, z + 0.08, 0.011), sdSph(x - 0.18, y - 0.215, z - 0.06, 0.016)); }
    function sdf(x, y, z) { return Math.min(frame(x, y, z), ship(x, y, z), hab(x, y, z), sparks(x, y, z)); }
    function shade(x, y, z, nx, ny, nz, M) {
      var f = frame(x, y, z), s = ship(x, y, z), m = hab(x, y, z), k = sparks(x, y, z), b = Math.min(f, s, m, k);
      M.spec = 0.6; M.gloss = 70;
      if (b === k) { setC(M, [0.1, 0.05, 0.02]); setE(M, [1, 0.78, 0.4], 1.5); return; }
      if (b === f) {
        setC(M, lin([176, 160, 120]), 0.95); M.spec = 0.4;
        var rx = fract(x / RS + 0.5);
        if (Math.abs(y - TOP) < 0.02 && Math.abs(Math.abs(z) - FZ) < 0.02 && rx < 0.12) setE(M, Math.abs(x) > FL - 0.15 ? RED : COLD, 1);
        if (y > 0.3) setE(M, [1, 0.75, 0.2], fract(z * 6) < 0.25 ? 0.6 : 0);
        return;
      }
      if (b === s) {
        var hx = x - 0.04;
        panelTone(M, lin([196, 200, 208]), Math.floor(x * 16 + 50), Math.floor(z * 16 + 50), 1);
        M.spec = 0.7; M.gloss = 80;
        if (hx < -0.36) setC(M, METAL_D, 0.65);
        else if (ny > 0.55 && hx > -0.1 && Math.abs(z) < (0.68 - hx) * 0.2 && Math.abs(z) > (0.68 - hx) * 0.12) setC(M, lin([170, 46, 40]));
        if (Math.abs(ny) < 0.5 && hx > -0.36 && fract(hx * 34) < 0.35 && hash3(Math.floor(hx * 34 + 50), Math.floor(y * 80 + 50), 2) > 0.45) setE(M, WARM, 0.55);
        if (hx < -0.62) setE(M, [0.35, 0.6, 1], 0.6);
        return;
      }
      setC(M, METAL, 0.95); windows(M, x, y, z, nx, ny, nz, 46, 46, WARM, 0.75, 5);
    }
    return {sdf: sdf, shade: shade, bound: 1.12, zoom: 1.0, yaw: yaw, pitch: 0.5, roll: 0.0, step: 0.8};
  }

  // Очередь фоновых расчётов маленьких моделей: по 10 мс за раз, готовые картинки запоминаются.
  var SPRITES = {}, SPRITE_KEYS = [], spriteQ = [], spriteT = 0;
  function spriteReady(key) { var s = SPRITES[key]; return s && s.done ? s.canvas : null; }
  function sprite(key, px, makeModel, cb, pri) {
    var s = SPRITES[key];
    if (s && s.done) { if (cb) cb(s.canvas); return s.canvas; }
    if (s) { if (cb) s.cbs.push(cb); return null; }
    var cv = makeCanvas(px), c2 = cv && ctx2d(cv);
    if (!c2 || typeof c2.createImageData !== 'function' || typeof c2.putImageData !== 'function') return null;
    s = SPRITES[key] = {canvas: cv, px: px, row: 0, cbs: cb ? [cb] : [], make: makeModel, pix: null, done: false, pri: pri || 0};
    SPRITE_KEYS.push(key);
    if (SPRITE_KEYS.length > 120) { var old = SPRITE_KEYS.shift(); if (SPRITES[old] && SPRITES[old].done) delete SPRITES[old]; }
    // Постройки (их видно первыми) — раньше верфей; начатую модель не прерываем.
    var at = spriteQ.length; while (at > 1 && spriteQ[at - 1].pri > s.pri) at--;
    spriteQ.splice(at, 0, s); pumpSprites();
    return null;
  }
  function pumpSprites() {
    if (spriteT || !spriteQ.length) return;
    spriteT = setTimeout(function () {
      spriteT = 0;
      var t0 = Date.now();
      while (spriteQ.length && Date.now() - t0 < 10) {
        var s = spriteQ[0];
        if (!s.pix) s.pix = marcher(s.make());
        var to = Math.min(s.px, s.row + 6), c2 = ctx2d(s.canvas), img = c2.createImageData(s.px, to - s.row), d = img.data, out = [0, 0, 0, 0], eps = 1.2 / s.px;
        for (var y = s.row; y < to; y++) for (var x = 0; x < s.px; x++) {
          s.pix((x + 0.5) / s.px * 2 - 1, 1 - (y + 0.5) / s.px * 2, out, eps);
          var k = ((y - s.row) * s.px + x) * 4; d[k] = out[0]; d[k + 1] = out[1]; d[k + 2] = out[2]; d[k + 3] = out[3];
        }
        c2.putImageData(img, 0, s.row);
        s.row = to;
        if (to >= s.px) {
          s.done = true; s.pix = null; s.make = null; spriteQ.shift();
          var cbs = s.cbs; s.cbs = [];
          cbs.forEach(function (f) { try { f(s.canvas); } catch (_) { /* окно уже закрыто */ } });
        }
      }
      pumpSprites();
    }, 0);
  }
  // Постройка для экрана орбиты: cb(canvas) — когда модель готова. Без холста — ничего не делает.
  function building(icon, p, px, cb) {
    px = px || 128;
    var arch = ARCH_OF[icon] || 'port', key = 'b:' + arch + ':' + (p && p.id || '') + ':' + (p && p.type || '') + ':' + px;
    return sprite(key, px, function () { return buildingModel(icon, p); }, cb);
  }
  var YARD_N = 24;
  function yard(frame, px, cb) {
    frame = ((frame % YARD_N) + YARD_N) % YARD_N;
    return sprite('yard:' + frame + ':' + px, px, function () { return yardModel(0.5 + frame / YARD_N * TAU); }, cb, 1);
  }

  // Единая точка для окна планеты, орбиты и досье: шар со спутниками или нарисованный объект. Тот же интерфейс, что у globe().
  function scene(canvas, p, opts) {
    opts = opts || {};
    var kind = kindOf(p), size = Math.max(64, Math.round(opts.size || canvas.width || 256)), res;
    // res.body — радиус «тела» в долях ширины холста: по нему летающие корабли прячутся за планету.
    // Обновление 107: объёмные станции, кольца, астероиды и чёрные дыры (см. solid()).
    if (kind === 'asteroids') { res = solid(canvas, size, opts, asteroidModel(p)); res.body = 0.3; return res; }
    if (kind === 'station') { res = solid(canvas, size, opts, stationModel(p)); res.body = 0.24; return res; }
    if (kind === 'ring') { res = solid(canvas, size, opts, ringModel(p)); res.body = 0.2; return res; }
    if (kind === 'wheel') { res = solid(canvas, size, opts, wheelModel(p)); res.body = 0.2; return res; }
    if (kind === 'maw') { res = solid(canvas, size, opts, mawModel(p)); res.body = 0.22; return res; }
    var tex = texture(p, opts.tex || 512), ex = extrasOf(p, opts.features);
    // opts.bare — только сам шар, без колец, лун и верфей (огромная планета позади экрана орбиты, обновление 104).
    if (opts.bare || (!ex.ring && !ex.parent && !ex.moons && !ex.docks)) { res = globe(canvas, tex, opts); res.body = 0.43; return res; }
    res = planetScene(canvas, p, tex, opts, ex);
    res.body = (ex.ring ? 0.5 : ex.parent ? 0.62 : 0.68) * 0.43;
    return res;
  }

  /* ---------- корабли флотов летают вокруг планеты (обновления 99–100) ----------
     Отдельный прозрачный холст поверх планеты: шар не перерисовывается, рисуются только корабли (дёшево).
     Обновление 100: у каждого корабля — «вертушка» из 24 настоящих 3D-ракурсов (assets/ships/3d), снятых при том же свете,
     что у планеты (слева сверху). По ходу орбиты корабль честно поворачивается: бортом, носом к нам, кормой к нам.
     Ещё: светящийся след двигателей, огонь в соплах (ярче, когда корма к нам),
     тень планеты (на ночной стороне корабль темнеет, огни двигателей — нет), за планетой корабль прячется по её диску.
     opts.ships: [{img, spin: {src, w, h, len, n, cols}, role: big|ship|small, side: rep|cis}]; opts.body — радиус планеты
     в долях ширины холста. В тестах (без canvas) ничего не делает. */
  var SHIP_IMG = {};
  function shipImage(src) {
    if (SHIP_IMG[src]) return SHIP_IMG[src];
    var rec = {ok: false, img: null};
    if (typeof Image === 'function') {
      var im = new Image(); im.decoding = 'async';
      im.onload = function () { rec.ok = im.naturalWidth > 0; };
      im.src = src; rec.img = im;
    }
    return (SHIP_IMG[src] = rec);
  }
  // Геометрия полёта — отдельно от рисования, чтобы её можно было проверить в тестах.
  // a — угол на орбите (со временем убывает), z>0 — ближняя к нам половина. Курс корабля относительно камеры:
  // 0 — нос вправо (бортом), π/2 — нос от нас, π — нос влево, 3π/2 — нос к нам.
  function flyHeading(a) { var h = Math.PI / 2 - a; h %= TAU; return h < 0 ? h + TAU : h; }
  // Берётся ближайший ракурс (без смешивания — смешивание соседних кадров давало «двоение»).
  function flyFrame(a, n) { var f = flyHeading(a) / TAU * n; return {i: Math.round(f) % n, exact: f}; }
  // Тень планеты: свет — тот же, что у шара (LIGHT). Точка (x, y, z) в радиусах планеты. 1 — на свету, ~0.3 — в тени.
  function flyShade(x, y, z) {
    var d = x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2];
    if (d >= 0) return 1;
    var px = x - d * LIGHT[0], py = y - d * LIGHT[1], pz = z - d * LIGHT[2], off = Math.sqrt(px * px + py * py + pz * pz);
    return 0.3 + 0.7 * smooth(0.82, 1.12, off);
  }
  function flyby(canvas, opts) {
    opts = opts || {};
    var ctx = ctx2d(canvas), dead = function () {};
    var api = {count: 0, setShips: dead, destroy: dead, resize: dead, draw: dead};
    if (!ctx || typeof ctx.drawImage !== 'function') return api;
    var body = opts.body || 0.3, list = [], W = 0, H = 0, dpr = 1, destroyed = false, frame = 0, last = 0, t0 = 0;
    var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (f) { return setTimeout(function () { f(Date.now()); }, 33); };
    var caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
    var reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // w — длина корабля в долях холста; orbit — прежний радиус орбиты (теперь полосы LANE); sp — прежняя скорость; glow — размер огня.
    var ROLE = {big: {w: 0.15, orbit: [1.32, 1.62], sp: 0.065, glow: 0.05, trail: 1.5}, ship: {w: 0.105, orbit: [1.5, 1.85], sp: 0.09, glow: 0.06, trail: 1.3},
      small: {w: 0.04, orbit: [1.72, 2.2], sp: 0.19, glow: 0.1, trail: 1.4}};
    var GLOW = {rep: [150, 205, 255], cis: [255, 168, 96]};
    var ELEV = Math.sin(20 * Math.PI / 180);
    /* Обновление 101: корабли не налезают друг на друга. Вся группа идёт по орбите с ОДНОЙ угловой скоростью (никто никого
       не обгоняет), места на орбите поделены поровну: звено истребителей занимает одно место. Соседи — на разных
       полосах (ближе / дальше от планеты) и на разной высоте, крупные — ближе, истребители — дальше. */
    var LANE = {big: 1.4, ship: 1.62, small: 1.92}, OMEGA = 0.075;
    /* Обновление 103: opts.blockade — флот не летает по кругу, а стоит строем, как блокада: все корабли одной стороны смотрят
       в одну сторону (Республика — носом вправо к нам, КНС — носом влево к нам; когда флоты обеих сторон — КНС справа, Республика слева, лицом друг к другу),
       чуть покачиваются, двигатели приглушены. */
    var still = !!opts.blockade, PARK = {rep: Math.PI * 1.75, cis: Math.PI * 1.25};
    function build(ships) {
      var rnd = rng(hashStr(JSON.stringify(ships.map(function (s) { return s.img; })) + (opts.seed || '')));
      list = [];
      // Места на орбите: крупные и истребители — вперемешку, чтобы рядом не стояли одинаковые.
      var units = ships.filter(function (s) { return s; }).slice();
      var byRole = {big: [], ship: [], small: []};
      units.forEach(function (s) { (byRole[s.role] || byRole.ship).push(s); });
      var order = [], left = units.length;
      while (left > 0) {
        ['big', 'small', 'ship'].forEach(function (r) { if (byRole[r].length) { order.push(byRole[r].shift()); left--; } });
      }
      // Блокада с флотами обеих сторон: КНС — справа (меньшие углы), Республика — слева, строй против строя.
      if (still) order = order.filter(function (s) { return s.side === 'cis'; }).concat(order.filter(function (s) { return s.side !== 'cis'; }));
      // Много кораблей — каждый чуть мельче, чтобы мест на орбите хватило всем.
      var N = Math.max(1, order.length), step = TAU / N, a0 = rnd() * TAU, crowd = N > 4 ? Math.sqrt(4 / N) : 1;
      // Блокада (обновление 103): флот стоит на месте полукругом перед планетой — от правого края через низ к левому.
      if (still) { step = Math.PI / N; a0 = step / 2; crowd = N > 3 ? Math.sqrt(3 / N) : 1; }
      order.forEach(function (s, i) {
        var R = ROLE[s.role] || ROLE.ship, sp3 = s.spin && s.spin.src ? s.spin : null;
        var rec = shipImage(sp3 ? sp3.src : s.img);
        var lane = (LANE[s.role] || LANE.ship) + (i % 2 ? 0.07 : -0.05);
        // Республика и КНС — чуть разный наклон, у соседей — разная высота.
        var tilt = (s.side === 'cis' ? -1 : 1) * 0.08;
        var base = {rec: rec, spin: sp3, role: s.role, side: s.side, R: R, ro: lane, a: a0 + i * step + (rnd() - 0.5) * step * 0.12, sp: still ? 0 : OMEGA,
          w: R.w * crowd * (0.94 + rnd() * 0.12), tilt: tilt, bob: rnd() * TAU, lift: (i % 2 ? 0.05 : -0.04) * (N > 3 ? 1 : 0.5), unit: i};
        if (s.role === 'small') {
          // Истребители — звеном по три: ведущий впереди, ведомые чуть сзади, выше и ниже (места звена хватает на всех).
          var gap = Math.min(0.075, step * 0.22);
          for (var k = 0; k < 3; k++) list.push(Object.assign({}, base, {a: base.a + k * gap, ro: base.ro + (k === 1 ? 0.06 : k === 2 ? -0.05 : 0),
            lift: base.lift + (k === 1 ? -0.045 : k === 2 ? 0.04 : 0), w: base.w * (k ? 0.9 : 1), bob: base.bob + k}));
        } else list.push(base);
      });
      api.count = list.length;
    }
    function resize() {
      // Размер по раскладке (clientWidth), а не по экрану: во время «приближения» холст сжат анимацией — иначе он вышел бы мутным.
      var r = canvas.clientWidth ? {width: canvas.clientWidth, height: canvas.clientHeight} : canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : {width: 0, height: 0};
      dpr = Math.min(1.5, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1);
      W = Math.max(64, Math.round((r.width || canvas.width || 300) * dpr)); H = Math.max(64, Math.round((r.height || canvas.height || 300) * dpr));
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
    }
    // Где сейчас каждый корабль (для проверки, что они не налезают друг на друга).
    function layout(now) {
      var t = (now - t0) / 1000, S = Math.min(W, H), Rp = body * S, Ro = Math.max(Rp, S * 0.2);
      var kS = Math.pow(Math.max(0.55, Math.min(1.1, Rp / (S * 0.25))), 0.5), lim = S * 0.47;
      return list.map(function (o) {
        var a = o.a - o.sp * t, r = Math.min(Ro * o.ro, lim), sn = Math.sin(a), c = Math.cos(a);
        return {x: W / 2 + c * r, y: H / 2 + sn * r * 0.36 + c * r * o.tilt + o.lift * Ro, z: sn, unit: o.unit, role: o.role, side: o.side, L: o.w * S * (1 + sn * 0.18) * kS};
      });
    }
    function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a.toFixed(3) + ')'; }
    function draw(now) {
      var t = (now - t0) / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      var S = Math.min(W, H), cx = W / 2, cy = H / 2, Rp = body * S, lim = S * 0.47, flat = 0.36;
      // Маленькая планета (с кольцом или лунами) — орбиты не уже 0.2 холста, корабли чуть мельче, чтобы не казались огромными.
      var Ro = Math.max(Rp, S * 0.2), kS = Math.pow(Math.max(0.55, Math.min(1.1, Rp / (S * 0.25))), 0.5);
      function at(o, a) {
        var r = Math.min(Ro * o.ro, lim), s = Math.sin(a), c = Math.cos(a);
        return {x: cx + c * r, y: cy + s * r * flat + c * r * o.tilt + o.lift * Ro + Math.sin(t * (still ? 0.7 : 1.1) + o.bob) * S * (still ? 0.003 : 0.002), z: s, r: r, wx: c * r / Rp, wz: s * r / Rp};
      }
      var items = list.map(function (o) { var a = o.a - o.sp * t, p = at(o, a); p.o = o; p.a = a; return p; }).sort(function (p, q) { return p.z - q.z; });
      items.forEach(function (it) {
        var o = it.o, im = o.rec.img;
        if (!o.rec.ok || !im) return;
        var behind = it.z < 0, depth = 1 + it.z * 0.18, L = o.w * S * depth * kS, col = GLOW[o.side] || GLOW.rep;
        var light = flyShade(it.wx, -o.lift - o.tilt * it.wx, it.wz), fade = behind ? 0.72 + 0.28 * (1 + it.z) : 1;
        ctx.save();
        if (behind) { ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(cx, cy, Rp * 0.985, 0, TAU, true); ctx.clip(); }
        // След двигателей — светящаяся дуга по орбите позади корабля (у стоящего флота следа нет).
        if (!still) {
        var tail = at(o, it.a + o.R.trail * L / Math.max(1, it.r)), mid = at(o, it.a + o.R.trail * L / Math.max(1, it.r) * 0.5);
        var tg = ctx.createLinearGradient(it.x, it.y, tail.x, tail.y);
        tg.addColorStop(0, rgba(col, 0.5 * fade)); tg.addColorStop(1, rgba(col, 0));
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = tg; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1, L * (o.role === 'small' ? 0.07 : 0.035));
        ctx.beginPath(); ctx.moveTo(it.x, it.y); ctx.quadraticCurveTo(2 * mid.x - (it.x + tail.x) / 2, 2 * mid.y - (it.y + tail.y) / 2, tail.x, tail.y); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
        }
        ctx.translate(it.x, it.y);
        ctx.rotate(Math.atan(o.tilt) * 0.8);
        // Огонь в соплах: корма — сзади по курсу; виднее, когда корма повёрнута к нам.
        var hd = still ? (PARK[o.side] || PARK.rep) : o.spin ? flyHeading(it.a) : (it.z >= 0 ? 0 : Math.PI);
        var gx = -Math.cos(hd) * L * 0.5, gy = Math.sin(hd) * ELEV * L * 0.5, toward = Math.sin(hd);
        var gr = Math.max(2, L * o.R.glow * (1 + Math.max(0, toward) * 0.6)), ga = (0.5 + 0.5 * Math.max(0, toward)) * fade;
        function glow(alpha) {
          var g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr * 2.2);
          g.addColorStop(0, rgba([255, 255, 255], alpha)); g.addColorStop(0.18, rgba(col, alpha * 0.9)); g.addColorStop(1, rgba(col, 0));
          ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, gr * 2.2, 0, TAU); ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
        }
        if (toward < 0) glow(ga * 0.5);
        ctx.globalAlpha = fade * light;
        if (o.spin) {
          var sp3 = o.spin, n = sp3.n || 24, cols = sp3.cols || 6, f = still ? {i: Math.round(hd / TAU * n) % n} : flyFrame(it.a, n), cw = L * sp3.w / Math.max(sp3.len, sp3.w * 0.62), ch = cw * sp3.h / sp3.w;
          ctx.drawImage(im, (f.i % cols) * sp3.w, Math.floor(f.i / cols) * sp3.h, sp3.w, sp3.h, -cw / 2, -ch / 2, cw, ch);
        } else {
          // Запасной вариант (нет вертушки): плоская картинка, нос по ходу, у краёв орбиты сужается.
          var w = L, h = w * im.naturalHeight / im.naturalWidth, dir = still ? (o.side === 'cis' ? 1 : -1) : it.z >= 0 ? 1 : -1, squash = still ? 0.85 : 0.28 + 0.72 * Math.min(1, Math.abs(it.z) * 1.6);
          ctx.save(); ctx.scale(dir * squash, 1); ctx.drawImage(im, -w / 2, -h / 2, w, h); ctx.restore();
        }
        ctx.globalAlpha = 1;
        if (toward >= 0) glow(ga);
        ctx.restore();
      });
    }
    function tick(now) {
      frame = 0;
      if (destroyed) return;
      if (!t0) t0 = now;
      var hidden = typeof document !== 'undefined' && document.hidden;
      // Стоящему флоту хватает 20 кадров в секунду (только покачивание) — меньше работы для компьютера.
      if (!hidden && now - last >= (still ? 50 : 32)) { last = now; draw(now); }
      if (!reduced) frame = raf(tick);
    }
    api.setShips = function (ships) { build(Array.isArray(ships) ? ships : []); if (reduced || !frame) { last = 0; tick(t0 || Date.now()); } };
    api.resize = function () { resize(); last = 0; };
    api.layout = function (now) { return layout(typeof now === 'number' ? now : Date.now()); };
    api.draw = function (now) { draw(typeof now === 'number' ? now : Date.now()); };
    api.destroy = function () { destroyed = true; caf(frame); frame = 0; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); };
    resize();
    build(Array.isArray(opts.ships) ? opts.ships : []);
    // Без движения (настройка «меньше анимации») — корабли стоят на орбите, картинку дорисуем, когда загрузятся.
    if (reduced) { var tries = 0; (function again() { draw(t0 = 1); if (++tries < 20 && list.some(function (o) { return !o.rec.ok; })) setTimeout(again, 250); })(); }
    else frame = raf(tick);
    return api;
  }

  /* ---------- маленькие корабли у планет на общей карте (обновление 103) ----------
     Отдельный прозрачный холст поверх карты (карта-SVG при этом не перерисовывается — так дешевле). У планеты с флотом
     по маленькой орбите летают 1–3 крошечные 3D-модели (те же «вертушки» из 24 ракурсов): по ходу орбиты корабль
     честно поворачивается, за шариком планеты прячется. opts.items() каждый кадр отдаёт, что рисовать:
     [{x, y, r, ships: [{spin, img, role, side}], seed}] в пикселях экрана. 20 кадров в секунду; вкладка скрыта — стоит. */
  function galaxyShips(canvas, opts) {
    opts = opts || {};
    var ctx = ctx2d(canvas), dead = function () {};
    var api = {redraw: dead, resize: dead, destroy: dead, ok: false};
    if (!ctx || typeof ctx.drawImage !== 'function') return api;
    api.ok = true;
    var W = 0, H = 0, dpr = 1, frame = 0, last = 0, t0 = 0, destroyed = false;
    var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (f) { return setTimeout(function () { f(Date.now()); }, 50); };
    var caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
    var reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var SIZE = {big: 30, ship: 23, small: 12}, GAP = {big: 9, ship: 11, small: 14}, GL = {rep: [150, 205, 255], cis: [255, 168, 96]};
    function resize() {
      var r = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : {width: 0, height: 0};
      dpr = Math.min(1.5, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1);
      W = Math.max(1, Math.round((r.width || 1) * dpr)); H = Math.max(1, Math.round((r.height || 1) * dpr));
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
    }
    function draw(now) {
      var t = reduced ? 0 : (now - t0) / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      // Обновление 112: бои, обломки и события в космосе рисуются на этом же холсте (один цикл анимации на всю карту).
      if (opts.fx) { try { opts.fx(ctx, t, dpr, W, H); } catch (_) { /* эффект не важнее карты */ } ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
      var items = (opts.items && opts.items()) || [];
      items.forEach(function (it) {
        var cx = it.x * dpr, cy = it.y * dpr, r = it.r * dpr, m = (it.m || 1) * dpr, n = it.ships.length;
        if (cx < -60 || cy < -60 || cx > W + 60 || cy > H + 60) return;
        var list = it.ships.map(function (sh, k) {
          var dir = sh.side === 'cis' ? -1 : 1, ro = r + (GAP[sh.role] || 10) * m + k * 2.5 * m;
          var a = (it.seed || 0) + k * TAU / n + dir * 0.32 * t, sn = Math.sin(a);
          return {sh: sh, a: a, dir: dir, x: cx + Math.cos(a) * ro, y: cy + sn * ro * 0.42, z: sn};
        }).sort(function (u, v) { return u.z - v.z; });
        list.forEach(function (o) {
          var sh = o.sh, rec = shipImage(sh.spin ? sh.spin.src : sh.img);
          if (!rec.ok || !rec.img) return;
          var L = (SIZE[sh.role] || 14) * m * (1 + o.z * 0.12);
          ctx.save();
          // За планетой — не поверх её шарика.
          if (o.z < 0) { ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(cx, cy, r * 1.02, 0, TAU, true); ctx.clip(); }
          ctx.globalAlpha = o.z < 0 ? 0.75 : 1;
          if (sh.spin) {
            var sp = sh.spin, nn = sp.n || 24, cols = sp.cols || 6;
            // Курс: Республика летит против часовой (угол растёт), КНС — по часовой.
            var hd = o.dir > 0 ? flyHeading(o.a + Math.PI) : flyHeading(o.a);
            var fi = Math.round(hd / TAU * nn) % nn, cw = L * sp.w / Math.max(sp.len, sp.w * 0.62), ch = cw * sp.h / sp.w;
            ctx.drawImage(rec.img, (fi % cols) * sp.w, Math.floor(fi / cols) * sp.h, sp.w, sp.h, o.x - cw / 2, o.y - ch / 2, cw, ch);
            // Огонёк двигателей — крошечный, в цвет стороны.
            var gx = o.x - Math.cos(hd) * L * 0.5, gy = o.y + Math.sin(hd) * 0.34 * L * 0.5, col = GL[sh.side] || GL.rep;
            ctx.globalCompositeOperation = 'lighter';
            var g = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(1.5, L * 0.12));
            g.addColorStop(0, 'rgba(255,255,255,0.8)'); g.addColorStop(0.4, 'rgba(' + col.join(',') + ',0.5)'); g.addColorStop(1, 'rgba(' + col.join(',') + ',0)');
            ctx.fillStyle = g; ctx.fillRect(gx - L * 0.12, gy - L * 0.12, L * 0.24, L * 0.24);
          } else {
            var im = rec.img, h = L * im.naturalHeight / Math.max(1, im.naturalWidth);
            ctx.translate(o.x, o.y); ctx.scale(o.z >= 0 === o.dir > 0 ? -1 : 1, 1); ctx.drawImage(im, -L / 2, -h / 2, L, h);
          }
          ctx.restore();
        });
      });
    }
    function tick(now) {
      frame = 0;
      if (destroyed) return;
      if (!t0) t0 = now;
      var hidden = typeof document !== 'undefined' && document.hidden;
      if (!hidden && now - last >= 50) { last = now; draw(now); }
      if (!reduced) frame = raf(tick);
    }
    api.redraw = function () { if (reduced) draw(Date.now()); };
    api.resize = function () { resize(); draw(Date.now()); };
    api.destroy = function () { destroyed = true; caf(frame); frame = 0; };
    resize();
    if (reduced) { var tries = 0; (function again() { draw(1); if (++tries < 20) setTimeout(again, 300); })(); }
    else frame = raf(tick);
    return api;
  }

  /* ---------- события на общей карте (обновление 112) ----------
     Горячая точка — вспышки и выстрелы у планеты, где по новостям идут бои; после боя на время остаётся поле обломков.
     События в космосе — ионная буря, комета, пиратская засада. Рисуются на холсте кораблей (тот же цикл, 20 кадров в секунду).
     x, y — центр планеты на холсте, r — радиус её шарика, m — масштаб значков, t — секунды, seed — своё у каждой планеты. */
  function frac(v) { return v - Math.floor(v); }
  function hash01(a, b) { var h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return h - Math.floor(h); }
  function skyEvent(ctx, kind, x, y, r, t, seed, m) {
    m = m || 1; seed = seed || 0;
    var i, a, g;
    ctx.save();
    if (kind === 'battle') {
      // Красноватое дрожащее свечение вокруг планеты.
      var pulse = 0.55 + 0.45 * Math.sin(t * 3.1 + seed);
      g = ctx.createRadialGradient(x, y, r * 0.8, x, y, r + 34 * m);
      g.addColorStop(0, 'rgba(255,80,45,' + (0.42 * pulse).toFixed(3) + ')'); g.addColorStop(0.5, 'rgba(255,70,40,' + (0.16 * pulse).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,90,50,0)');
      ctx.fillStyle = g; ctx.fillRect(x - r - 36 * m, y - r - 36 * m, (r + 36 * m) * 2, (r + 36 * m) * 2);
      ctx.globalCompositeOperation = 'lighter';
      // Выстрелы: короткие красные и зелёные полосы между кораблями сторон.
      for (i = 0; i < 8; i++) {
        var ph = frac(t * 1.5 + i * 0.23 + seed), cyc = Math.floor(t * 1.5 + i * 0.23 + seed);
        if (ph > 0.45) continue;
        var a1 = hash01(cyc, i + seed) * TAU, a2 = a1 + 1.2 + hash01(i, cyc) * 2, R0 = r + 10 * m, R1 = r + 24 * m;
        var x1 = x + Math.cos(a1) * R1, y1 = y + Math.sin(a1) * R1 * 0.55, x2 = x + Math.cos(a2) * R0, y2 = y + Math.sin(a2) * R0 * 0.55;
        var k0 = ph / 0.45, k1 = Math.min(1, k0 + 0.3);
        ctx.strokeStyle = i % 2 ? 'rgba(120,255,140,0.95)' : 'rgba(255,90,80,1)'; ctx.lineWidth = 1.8 * m;
        ctx.beginPath(); ctx.moveTo(x1 + (x2 - x1) * k0, y1 + (y2 - y1) * k0); ctx.lineTo(x1 + (x2 - x1) * k1, y1 + (y2 - y1) * k1); ctx.stroke();
      }
      // Вспышки взрывов.
      for (i = 0; i < 7; i++) {
        var fp = frac(t * 0.8 + i * 0.29 + seed * 0.7), fc = Math.floor(t * 0.8 + i * 0.29 + seed * 0.7);
        a = hash01(fc + 7, i) * TAU;
        var rr = r + (6 + hash01(i, fc) * 20) * m, fx = x + Math.cos(a) * rr, fy = y + Math.sin(a) * rr * 0.55, fr = (3 + fp * 11) * m;
        g = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr);
        g.addColorStop(0, 'rgba(255,250,220,' + (0.95 * (1 - fp)).toFixed(3) + ')'); g.addColorStop(0.4, 'rgba(255,160,60,' + (0.7 * (1 - fp)).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,80,20,0)');
        ctx.fillStyle = g; ctx.fillRect(fx - fr, fy - fr, fr * 2, fr * 2);
      }
    } else if (kind === 'debris') {
      // Поле обломков: кольцо пыли и медленно плывущие куски.
      ctx.strokeStyle = 'rgba(170,160,150,0.16)'; ctx.lineWidth = 4 * m;
      ctx.beginPath(); ctx.ellipse(x, y, r + 11 * m, (r + 11 * m) * 0.45, 0, 0, TAU); ctx.stroke();
      for (i = 0; i < 16; i++) {
        a = seed + i * 2.4 + t * 0.06 * (1 + (i % 3) * 0.4);
        var dr = r + (6 + (i * 7) % 11) * m, dx = x + Math.cos(a) * dr, dy = y + Math.sin(a) * dr * 0.45, s = (1 + (i % 3) * 0.6) * m;
        ctx.save(); ctx.translate(dx, dy); ctx.rotate(t * 0.4 + i);
        ctx.fillStyle = i % 4 ? 'rgba(150,150,155,0.85)' : 'rgba(110,100,95,0.9)'; ctx.fillRect(-s, -s * 0.5, s * 2, s);
        if (i % 5 === 0) { ctx.fillStyle = 'rgba(255,150,70,0.8)'; ctx.fillRect(-0.5, -0.5, 1, 1); }
        ctx.restore();
      }
    } else if (kind === 'ion') {
      // Ионная буря: сине-фиолетовые вихри рядом с планетой и редкие молнии.
      var ox = x + Math.cos(seed * 3) * (r + 20 * m), oy = y + Math.sin(seed * 3) * (r + 12 * m);
      ctx.globalCompositeOperation = 'lighter';
      for (i = 0; i < 3; i++) {
        var ca = t * 0.35 + i * 2.1, cx = ox + Math.cos(ca) * 10 * m, cy = oy + Math.sin(ca) * 6 * m, cr = (18 + i * 5) * m;
        g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
        g.addColorStop(0, i % 2 ? 'rgba(180,110,255,0.26)' : 'rgba(110,150,255,0.28)'); g.addColorStop(1, 'rgba(110,130,255,0)');
        ctx.fillStyle = g; ctx.fillRect(cx - cr, cy - cr, cr * 2, cr * 2);
      }
      var lc = Math.floor(t * 1.7 + seed), lp = frac(t * 1.7 + seed);
      if (lp < 0.16 && hash01(lc, seed) < 0.6) {
        var lx = ox + (hash01(lc, 1) - 0.5) * 24 * m, ly = oy - 12 * m;
        ctx.strokeStyle = 'rgba(220,235,255,0.95)'; ctx.lineWidth = 1.1 * m; ctx.beginPath(); ctx.moveTo(lx, ly);
        for (var z = 1; z <= 5; z++) ctx.lineTo(lx + (hash01(lc, z + 3) - 0.5) * 10 * m, ly + z * 5 * m);
        ctx.stroke();
      }
    } else if (kind === 'comet') {
      // Комета пролетает мимо планеты раз в 14 секунд; хвост — по ходу назад.
      var cp = frac((t + seed * 5) / 14);
      if (cp < 0.75) {
        var q = cp / 0.75, sx = x - 110 * m, sy = y - 60 * m, ex = x + 110 * m, ey = y + 34 * m;
        var hx = sx + (ex - sx) * q, hy = sy + (ey - sy) * q, al = Math.min(1, q * 5, (1 - q) * 5);
        var ux = (ex - sx), uy = (ey - sy), ul = Math.hypot(ux, uy); ux /= ul; uy /= ul;
        g = ctx.createLinearGradient(hx, hy, hx - ux * 46 * m, hy - uy * 46 * m);
        g.addColorStop(0, 'rgba(190,240,255,' + (0.7 * al).toFixed(3) + ')'); g.addColorStop(1, 'rgba(120,190,255,0)');
        ctx.strokeStyle = g; ctx.lineCap = 'round'; ctx.lineWidth = 3.2 * m;
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx - ux * 46 * m, hy - uy * 46 * m); ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
        g = ctx.createRadialGradient(hx, hy, 0, hx, hy, 5 * m);
        g.addColorStop(0, 'rgba(255,255,255,' + al.toFixed(3) + ')'); g.addColorStop(1, 'rgba(150,220,255,0)');
        ctx.fillStyle = g; ctx.fillRect(hx - 5 * m, hy - 5 * m, 10 * m, 10 * m);
      }
    } else if (kind === 'pirate') {
      // Пиратская засада: мигающее красное кольцо и три быстрых красных корабля.
      var bl = 0.4 + 0.6 * Math.abs(Math.sin(t * 2.4 + seed));
      ctx.strokeStyle = 'rgba(255,70,60,' + (0.55 * bl).toFixed(3) + ')'; ctx.lineWidth = 1.2 * m;
      if (ctx.setLineDash) ctx.setLineDash([3 * m, 3 * m]);
      ctx.beginPath(); ctx.arc(x, y, r + 16 * m, 0, TAU); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      for (i = 0; i < 3; i++) {
        a = -t * 0.9 + i * TAU / 3 + seed;
        var px = x + Math.cos(a) * (r + 16 * m), py = y + Math.sin(a) * (r + 16 * m);
        ctx.save(); ctx.translate(px, py); ctx.rotate(a - Math.PI / 2);
        ctx.fillStyle = 'rgba(255,90,70,0.95)'; ctx.beginPath(); ctx.moveTo(0, -4 * m); ctx.lineTo(2.6 * m, 3 * m); ctx.lineTo(-2.6 * m, 3 * m); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  /* ---------- погода и жизнь на участке поверхности (обновление 112) ----------
     Поверх участка (плоский холст, как модели построек): дождь, песчаная буря, снег, дым из труб, текущая лава;
     над городами пролетают спидеры, в космопорт садится транспорт, по трассе мчатся гонщики.
     opts.geo() даёт: map(u, v) → точка на холсте (u, v — доли участка 0…1, с перспективой), k(u, v) — масштаб,
     spots — постройки [{x, y, S, icon}], w, h — размер холста в CSS-пикселях. Всё по планете: одни и те же у неё всегда. */
  var SMOKY = {factory: 1, refinery: 1, mine: 1, crystalmine: 1, gas: 1, shipyard: 1};
  function lifeKinds(planet, meta, icons) {
    var r = terrainOf(planet), has = {}, type = planet.type, k = {};
    r.features.forEach(function (f) { has[f[0]] = 1; });
    if (has.rain || (has.storms && type !== 'gas' && type !== 'desert')) k.rain = 1;
    if (has.storms && type !== 'gas') k.lightning = 1;
    if (type === 'desert' || has.dunes) k.sand = 1;
    if (type === 'ice' || has.snow) k.snow = 1;
    if (has.smog || has.industry || icons.some(function (i) { return SMOKY[i]; })) k.smoke = 1;
    if ((has.lava || type === 'volcano') && meta && meta.lava && meta.lava.length) k.lava = 1;
    if (type === 'urban' || has.city || has.towers || has.neon || has.floatcity || has.district) k.speeders = 1;
    if (icons.indexOf('port') >= 0) k.transport = 1;
    if (meta && meta.track) k.racers = 1;
    if (k.rain) delete k.sand;
    return k;
  }
  function tileLife(canvas, opts) {
    var ctx = ctx2d(canvas), dead = {stop: function () {}, kinds: {}, ok: false};
    if (!opts || !opts.planet) return dead;
    var planet = opts.planet, meta = opts.meta || null, kinds = lifeKinds(planet, meta, opts.icons || []);
    dead.kinds = kinds;
    if (!ctx || typeof ctx.clearRect !== 'function' || typeof ctx.createRadialGradient !== 'function') return dead;
    var seed = hashStr(String(planet.id || planet.name) + '|life'), R = rng(seed), stopped = false, frame = 0, last = 0, t0 = 0, geo = null, gAge = 99;
    var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (f) { return setTimeout(function () { f(Date.now()); }, 40); };
    var caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
    var reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var drops = [], flakes = [], grains = [], speeders = [], racers = [], smokes = [];
    for (var i = 0; i < 120; i++) drops.push([R(), R(), 0.8 + R() * 0.5]);
    for (i = 0; i < 220; i++) flakes.push([R(), R(), 0.5 + R() * 0.8, R() * TAU]);
    for (i = 0; i < 150; i++) grains.push([R(), R(), 0.7 + R() * 0.8]);
    var cols = ['#ff6b5a', '#ffd25a', '#e8eef5', '#7fd8ff', '#c8ff7a'];
    for (i = 0; i < 8; i++) speeders.push({v: 0.15 + (i % 4) * 0.22 + R() * 0.06, u: R(), sp: (0.05 + R() * 0.05) * (i % 2 ? 1 : -1), h: 9 + R() * 10, c: cols[i % cols.length]});
    for (i = 0; i < 3; i++) racers.push({o: i / 3 + R() * 0.05, sp: 0.07 + R() * 0.02});
    for (i = 0; i < 2; i++) smokes.push([0.15 + R() * 0.7, 0.2 + R() * 0.6]);
    var lava = [];
    if (meta && meta.lava) meta.lava.forEach(function (line) { lava.push(line.filter(function (q) { return q[0] > -0.02 && q[0] < 1.02 && q[1] > -0.02 && q[1] < 1.02; })); });
    var dust = null;
    if (kinds.sand && typeof document !== 'undefined' && document.createElement) {
      dust = document.createElement('canvas'); dust.width = 256; dust.height = 96;
      var dc = ctx2d(dust);
      if (dc && dc.createRadialGradient) for (i = 0; i < 46; i++) {
        var bx = R() * 256, by = R() * 96, br = 10 + R() * 26, dg = dc.createRadialGradient(bx, by, 0, bx, by, br);
        dg.addColorStop(0, 'rgba(232,196,136,0.75)'); dg.addColorStop(1, 'rgba(232,196,136,0)');
        dc.fillStyle = dg; dc.fillRect(bx - br, by - br, br * 2, br * 2);
        if (bx < br) { dc.fillRect(bx - br + 256, by - br, br * 2, br * 2); }
      } else dust = null;
    }
    function quad(up) {
      var a = geo.map(0, 0), b = geo.map(1, 0), c = geo.map(1, 1), d = geo.map(0, 1);
      ctx.beginPath(); ctx.moveTo(a[0], a[1] - (up || 0)); ctx.lineTo(b[0], b[1] - (up || 0)); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath();
      return [Math.min(a[0], d[0]), Math.min(a[1], b[1]) - (up || 0), Math.max(b[0], c[0]), Math.max(c[1], d[1])];
    }
    function along(line, s) {
      var n = line.length - 1, f = frac(s) * n, j = Math.floor(f), q = f - j, p0 = line[j], p1 = line[Math.min(n, j + 1)];
      return [p0[0] + (p1[0] - p0[0]) * q, p0[1] + (p1[1] - p0[1]) * q];
    }
    function glow(x, y, r, col, a) {
      var g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(1, 'rgba(' + col + ',0)');
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    function draw(now) {
      var t = reduced ? 3 : (now - t0) / 1000;
      if (gAge++ > 20 || !geo) { geo = opts.geo && opts.geo(); gAge = 0; }
      if (!geo || !geo.w) return;
      var dpr = geo.dpr || 1, W = Math.round(geo.w * dpr), H = Math.round(geo.h * dpr);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var k0 = geo.k(0.5, 0.5), i, p, q, x, y, a;
      // Лава: свечение пульсирует, по руслу бегут яркие капли.
      if (kinds.lava) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        lava.forEach(function (line, li) {
          if (line.length < 3) return;
          for (var j = 0; j < line.length; j += 4) {
            var pt = geo.map(line[j][0], line[j][1]), kk = geo.k(line[j][0], line[j][1]);
            glow(pt[0], pt[1], (7 + 3 * Math.sin(t * 1.8 + j * 0.7 + li)) * kk * 1.6, '255,110,30', 0.32);
          }
          for (var f = 0; f < 10; f++) {
            var s = along(line, t * 0.035 + f / 10), pt2 = geo.map(s[0], s[1]), k2 = geo.k(s[0], s[1]);
            glow(pt2[0], pt2[1], 3.2 * k2 * 1.6, '255,230,140', 0.9);
          }
        });
        ctx.restore();
      }
      // Гонки: трое гонщиков по трассе, за каждым — пыльный след.
      if (kinds.racers && meta.track) racers.forEach(function (rc, j) {
        var Z = 4;
        for (var tr = 9; tr >= 0; tr--) {
          var s = along(meta.track, rc.o + t * rc.sp - tr * 0.005), pt = geo.map(s[0], s[1]), kk = geo.k(s[0], s[1]);
          if (tr) { ctx.fillStyle = 'rgba(226,196,146,' + (0.2 * (10 - tr) / 10).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(pt[0], pt[1] - 1.5 * kk * Z, (1.6 + tr * 0.7) * kk * Z, 0, TAU); ctx.fill(); }
          else {
            var s2 = along(meta.track, rc.o + t * rc.sp + 0.004), nx = geo.map(s2[0], s2[1]), ang = Math.atan2(nx[1] - pt[1], nx[0] - pt[0]);
            var u = kk * Z, hy = pt[1] - 3 * u;
            ctx.fillStyle = 'rgba(0,0,0,0.38)'; ctx.beginPath(); ctx.ellipse(pt[0], pt[1], 4.4 * u, 1.5 * u, ang, 0, TAU); ctx.fill();
            ctx.save(); ctx.translate(pt[0], hy); ctx.rotate(ang);
            // Под: два двигателя впереди на тросах и кабина позади.
            var col = j === 0 ? '#ff9a3c' : j === 1 ? '#4fc3ff' : '#e9e2d0';
            ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = Math.max(0.6, 0.35 * u);
            ctx.beginPath(); ctx.moveTo(-1.6 * u, 0); ctx.lineTo(1.2 * u, -1.1 * u); ctx.moveTo(-1.6 * u, 0); ctx.lineTo(1.2 * u, 1.1 * u); ctx.stroke();
            ctx.fillStyle = col; ctx.fillRect(1 * u, -1.6 * u, 3 * u, 0.9 * u); ctx.fillRect(1 * u, 0.7 * u, 3 * u, 0.9 * u);
            ctx.fillStyle = '#d8dde2'; ctx.beginPath(); ctx.ellipse(-2.2 * u, 0, 1.3 * u, 0.8 * u, 0, 0, TAU); ctx.fill();
            ctx.restore();
            glow(pt[0] - Math.cos(ang) * 0.2 * u, hy - Math.sin(ang) * 0.2 * u, 2.4 * u, '150,225,255', 0.8);
          }
        }
      });
      // Дым из труб заводов и шахт (и из промзон).
      if (kinds.smoke) {
        var src = [];
        (geo.spots || []).forEach(function (sp) { if (SMOKY[sp.icon]) src.push([sp.x + sp.S * 0.12, sp.y - sp.S * 0.52, sp.S / 100]); });
        if (!src.length) smokes.forEach(function (sm) { var pt = geo.map(sm[0], sm[1]); src.push([pt[0], pt[1] - 6, geo.k(sm[0], sm[1]) * 0.8]); });
        src.forEach(function (sc, si) {
          for (var j = 0; j < 7; j++) {
            var ph = frac(t * 0.16 + j / 7 + si * 0.13), rr = (4 + ph * 22) * sc[2] * 1.3;
            var sx = sc[0] + ph * 34 * sc[2] + Math.sin(t + j) * 2, sy = sc[1] - ph * 86 * sc[2];
            var g = ctx.createRadialGradient(sx, sy, 0, sx, sy, rr);
            g.addColorStop(0, 'rgba(176,172,166,' + (0.6 * (1 - ph)).toFixed(3) + ')'); g.addColorStop(0.6, 'rgba(150,146,140,' + (0.25 * (1 - ph)).toFixed(3) + ')'); g.addColorStop(1, 'rgba(150,146,140,0)');
            ctx.fillStyle = g; ctx.fillRect(sx - rr, sy - rr, rr * 2, rr * 2);
          }
        });
      }
      // Спидеры над городом: летят рядами, у каждого огонёк и светящийся след.
      if (kinds.speeders) speeders.forEach(function (sd) {
        var u = frac(sd.u + t * sd.sp) * 1.2 - 0.1, pt = geo.map(u, sd.v), nx = geo.map(u + 0.01 * (sd.sp > 0 ? 1 : -1), sd.v), kk = geo.k(u, sd.v);
        var dx = nx[0] - pt[0], dy = nx[1] - pt[1], dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        var hy = pt[1] - sd.h * kk * 2.4;
        ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.beginPath(); ctx.ellipse(pt[0], pt[1], 3 * kk * 2.4, 1 * kk * 2.4, 0, 0, TAU); ctx.fill();
        var g = ctx.createLinearGradient(pt[0], hy, pt[0] - dx * 18 * kk * 2.4, hy - dy * 18 * kk * 2.4);
        g.addColorStop(0, 'rgba(255,220,160,0.75)'); g.addColorStop(1, 'rgba(255,160,80,0)');
        ctx.strokeStyle = g; ctx.lineWidth = 1.4 * kk * 2.4; ctx.beginPath(); ctx.moveTo(pt[0], hy); ctx.lineTo(pt[0] - dx * 18 * kk * 2.4, hy - dy * 18 * kk * 2.4); ctx.stroke();
        ctx.fillStyle = sd.c; ctx.beginPath(); ctx.ellipse(pt[0], hy, 3.2 * kk * 2.4, 1.3 * kk * 2.4, Math.atan2(dy, dx), 0, TAU); ctx.fill();
        glow(pt[0] + dx * 4.5 * kk, hy + dy * 4.5 * kk, 3 * kk * 2.4, '255,250,220', 0.9);
      });
      // Транспорт садится в космопорт: спускается, стоит, взлетает (цикл 16 секунд).
      if (kinds.transport) (geo.spots || []).forEach(function (sp) {
        if (sp.icon !== 'port') return;
        var c = frac(t / 16), hgt, eng;
        if (c < 0.32) { var e = c / 0.32; hgt = 1 - (1 - Math.pow(1 - e, 3)); eng = 1; }
        else if (c < 0.56) { hgt = 0; eng = 0; }
        else if (c < 0.88) { var e2 = (c - 0.56) / 0.32; hgt = e2 * e2; eng = 1; }
        else return;
        var sc = sp.S / 100, gx = sp.x + sp.S * 0.02, gy = sp.y - sp.S * 0.12, sy = gy - 6 * sc - hgt * 150 * sc, L = 13 * sc;
        ctx.fillStyle = 'rgba(0,0,0,' + (0.4 * (1 - hgt)).toFixed(3) + ')'; ctx.beginPath(); ctx.ellipse(gx, gy, L * (1 + hgt), L * 0.32 * (1 + hgt), 0, 0, TAU); ctx.fill();
        if (eng) glow(gx, sy + L * 0.5, L * 0.7, '140,200,255', 0.7);
        ctx.fillStyle = '#d9dee4'; ctx.beginPath(); ctx.moveTo(gx, sy - L * 0.55); ctx.lineTo(gx + L * 0.28, sy + L * 0.3); ctx.lineTo(gx - L * 0.28, sy + L * 0.3); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#aeb5be'; ctx.beginPath(); ctx.moveTo(gx - L * 0.22, sy); ctx.lineTo(gx - L * 0.9, sy + L * 0.42); ctx.lineTo(gx - L * 0.2, sy + L * 0.3); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(gx + L * 0.22, sy); ctx.lineTo(gx + L * 0.9, sy + L * 0.42); ctx.lineTo(gx + L * 0.2, sy + L * 0.3); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#eef2f6'; ctx.fillRect(gx - L * 0.05, sy - L * 0.95, L * 0.1, L * 0.55);
        ctx.fillStyle = 'rgba(255,80,60,0.9)'; if (frac(t * 1.5) < 0.5) ctx.fillRect(gx - 0.6, sy - L * 0.98, 1.2, 1.2);
      });
      // Погода — поверх всего участка (и чуть выше него).
      if (kinds.sand || kinds.rain || kinds.snow) {
        ctx.save(); var bb = quad(60); ctx.clip();
        var bw = bb[2] - bb[0], bh = bb[3] - bb[1];
        if (kinds.sand) {
          // Буря: общая песочная мгла (порывами) и полосы пыли, летящие через участок.
          var gust = 0.5 + 0.5 * Math.sin(t * 0.45) * Math.sin(t * 0.17 + 1);
          ctx.fillStyle = 'rgba(214,172,110,' + (0.1 + 0.14 * gust).toFixed(3) + ')'; ctx.fillRect(bb[0], bb[1], bw, bh);
          if (dust) {
            ctx.globalAlpha = 0.6 + 0.35 * gust;
            var off = frac(t * 0.05) * bw;
            for (var row = 0; row < 3; row++) {
              var ry = bb[1] + bh * (0.25 + row * 0.27), o2 = (off * (1 + row * 0.4)) % bw;
              ctx.drawImage(dust, bb[0] - o2, ry - bh * 0.18, bw, bh * 0.36); ctx.drawImage(dust, bb[0] - o2 + bw, ry - bh * 0.18, bw, bh * 0.36);
            }
            ctx.globalAlpha = 1;
          }
          ctx.fillStyle = 'rgba(244,218,166,0.75)';
          grains.forEach(function (gr) { var gx = bb[0] + frac(gr[0] + t * (0.22 + 0.18 * gust) * gr[2]) * bw, gy = bb[1] + gr[1] * bh + Math.sin(t * 2 + gr[0] * 9) * 3; ctx.fillRect(gx, gy, (6 + 8 * gust) * gr[2] * k0, 1.1); });
        }
        if (kinds.rain) {
          ctx.fillStyle = 'rgba(150,170,195,0.1)'; ctx.fillRect(bb[0], bb[1], bw, bh);
          ctx.strokeStyle = 'rgba(205,224,248,0.5)'; ctx.lineWidth = 1.1; ctx.beginPath();
          drops.forEach(function (d) { var dx = bb[0] + frac(d[0] + t * 0.02) * bw, dy = bb[1] + frac(d[1] + t * 0.9 * d[2]) * bh, l = 11 * d[2]; ctx.moveTo(dx, dy); ctx.lineTo(dx - l * 0.28, dy + l); });
          ctx.stroke();
          ctx.strokeStyle = 'rgba(210,230,250,0.35)';
          for (i = 0; i < 10; i++) { var sp2 = frac(t * 1.4 + i * 0.37), su = hash01(i, Math.floor(t * 1.4 + i * 0.37)), sv = hash01(i + 5, Math.floor(t * 1.4 + i * 0.37)); p = geo.map(su, sv); var kk2 = geo.k(su, sv); ctx.beginPath(); ctx.ellipse(p[0], p[1], (1 + sp2 * 4) * kk2 * 1.6, (0.4 + sp2 * 1.4) * kk2 * 1.6, 0, 0, TAU); ctx.stroke(); }
          if (kinds.lightning) { var lf = frac(t / 7 + 0.3); if (lf < 0.018 || (lf > 0.03 && lf < 0.04)) { ctx.fillStyle = 'rgba(220,232,255,0.28)'; ctx.fillRect(bb[0], bb[1], bw, bh); } }
        }
        if (kinds.snow) {
          ctx.fillStyle = 'rgba(245,250,255,0.85)';
          flakes.forEach(function (f) { var fx = bb[0] + frac(f[0] + Math.sin(t * 0.6 + f[3]) * 0.02) * bw, fy = bb[1] + frac(f[1] + t * 0.11 * f[2]) * bh, fr = 0.8 + f[2] * 1.5; ctx.beginPath(); ctx.arc(fx, fy, fr, 0, TAU); ctx.fill(); });
        }
        ctx.restore();
      }
    }
    function tick(now) {
      frame = 0;
      if (stopped) return;
      if (!t0) t0 = now;
      var hidden = typeof document !== 'undefined' && document.hidden;
      if (!hidden && now - last >= 33) { last = now; try { draw(now); } catch (_) { /* участок важнее эффектов */ } }
      if (!reduced) frame = raf(tick);
    }
    var api = {ok: true, kinds: kinds, stop: function () { stopped = true; caf(frame); frame = 0; try { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); } catch (_) { /* пусто */ } },
      refresh: function () { gAge = 99; if (reduced) draw(Date.now()); }};
    if (reduced) setTimeout(function () { if (!stopped) draw(Date.now()); }, 60); else frame = raf(tick);
    return api;
  }

  /* ---------- местность и флот для экрана орбиты (обновления 104–106) ----------
     Экран орбиты: внизу — край огромной планеты, сверху — флот: модели кораблей висят в пространстве над планетой
     (без рамок), посередине — участок поверхности (плита с горизонтом), справа — сведения о планете.
     Обновление 106: у каждой планеты свой вид. Рецепт TERRAIN[id] — первое слово: что на горизонте (горы, столовые
     горы, скалы-иглы, вулкан, небоскрёбы, заводы, купола, гигантские деревья, грибы, кристаллы, облака, море, ледяные
     обрывы), дальше — что на участке (озёра, реки, каньоны, кратеры, поля, деревни, кварталы, верфи, руины, пирамиды,
     провалы, острова, рифы, платформы на сваях, лава, туман, дождь, свалки, арены, трассы…). Основа участка считается
     той же формулой, что и вся планета (кусочек у экватора), подробности рисуются поверх; места и размеры — свои у
     каждой планеты (от её названия), так что двух одинаковых участков нет. Планеты без рецепта (добавленные ИИ)
     получают рецепт по типу и названию. */
  var TERRAIN = {
    'abregado-rae': 'towers city pads smog', 'aeten-2': 'crystal crystals craters rocks', agamar: 'hills fields roads village lakes',
    alderaan: 'snowmtn lakes trees fields district', 'alzoc-3': 'cliffs snow cracks rocks', anaxes: 'towers city pads docks',
    ando: 'sea islands reef', antar: 'cloud storms', atzerri: 'towers city neon pads', bakura: 'mtn trees lakes district',
    bandomeer: 'mtn mines rocks roads', bespin: 'cloud storms floatcity', bestine: 'sea islands docks', bonadan: 'industry dunes industry smog roads',
    bothawui: 'hills trees district roads', 'boz-pity': 'mtn canyon rocks bunkers', byss: 'spires glow craters ruins',
    cantonica: 'mesa dunes district lakes', carida: 'mtn grounds rocks bunkers bunkers roads craters pads', 'cato-neimoidia': 'spires spires bridges mist',
    'centerpoint-station': 'industry deck pads', chandrila: 'hills fields lakes trees', christophsis: 'crystal crystals district',
    corellia: 'towers city docks parks', corulag: 'towers city pads industry', coruscant: 'towers city pads', dagobah: 'bigtrees pools mist trees',
    dantooine: 'hills fields ruins rocks', dathomir: 'spires mist trees glow', deltooine: 'mtn bunkers roads rocks',
    druckenwell: 'industry city industry smog', duro: 'industry city smog ruins', endor: 'bigtrees trees lakes bigtrees',
    eriadu: 'industry city smog', 'etti-iv': 'towers city parks canals', felucia: 'fungi fungi pools glow', foerost: 'industry city docks',
    fondor: 'towers city docks pads', fresia: 'sea islands docks reef', geonosis: 'spires spires mesas arena industry',
    honoghr: 'hills craters rocks smog', hoth: 'cliffs snow cracks', hypori: 'mtn industry rocks craters', ilum: 'snowmtn snow crystals cracks',
    ithor: 'bigtrees trees lakes', jabiim: 'hills pools mist rain', kamino: 'sea stilts rain', kashyyyk: 'bigtrees trees bigtrees lakes',
    kessel: 'mtn mines craters glow', klatooine: 'mesa dunes rocks village', korriban: 'mesa tombs canyon rocks', kuat: 'towers city docks',
    lehon: 'sea islands ruins', malastare: 'hills track rocks lakes', manaan: 'sea domes', mandalore: 'mesa dunes domes',
    'mechis-iii': 'industry city industry', mimban: 'hills pools mist mines', minntooine: 'sea reef domes', 'mon-cala': 'sea reef domes stilts',
    mustafar: 'volcano lava lava industry', muunilinst: 'towers city parks', mygeeto: 'crystal snow crystals district',
    naboo: 'hills lakes river trees district fields', 'nal-hutta': 'industry pools smog district', 'nar-shaddaa': 'towers city neon smog',
    'numidian-prime': 'hills pools mist glow', onderon: 'mtn trees bigtrees walls', 'ord-mantell': 'mtn junk district rocks',
    pammant: 'sea docks islands', 'polis-massa': 'flat debris craters domes', quell: 'snowmtn snow pads', rattatak: 'mtn arena rocks craters',
    raxus: 'industry junk junk smog', reltooine: 'cloud storms mist', rendili: 'industry city docks smog', 'rhen-var': 'cliffs snow ruins',
    'ringo-vinda': 'none deck pads docks', rishi: 'mtn rocks trees bunkers', 'roche-asteroids': 'flat debris craters rocks',
    rodia: 'bigtrees pools trees mist', rothana: 'snowmtn snow industry docks', ryloth: 'mesa canyon dunes village',
    saleucami: 'mesa river rocks village', scarif: 'sea islands bunkers', serenno: 'mtn trees fields district', shola: 'volcano lava craters',
    'sluis-van': 'towers city docks canals', sullust: 'volcano lava domes', taris: 'towers city ruins', tatooine: 'mesa dunes village track',
    'telos-iv': 'hills trees walls bunkers', teth: 'spires bigtrees mist ruins', 'the-maw': 'none glow craters', 'the-wheel': 'none deck neon pads',
    thyferra: 'hills trees lakes domes', tibrin: 'sea reef stilts', tinnel: 'bigtrees trees river village trees', trandosha: 'mtn trees rocks', ubrikkia: 'mtn district rocks lakes',
    umbara: 'spires glow trees mist', utapau: 'mesa sinkholes rocks craters', 'vergesso-asteroids': 'flat debris pads', vulpter: 'industry city smog mines',
    wayland: 'mtn bigtrees mist ruins', 'yag-dhul': 'hills rocks craters district', 'yavin-4': 'bigtrees trees pyramids mist',
    ylesia: 'hills pools industry mist', tython: 'mtn rocks ruins lakes', prakith: 'spires mist ruins', 'empress-teta': 'industry city mines',
    brentaal: 'towers city pads parks', caamas: 'hills fields lakes trees village', balmorra: 'industry city industry bunkers', skako: 'domes city industry',
    devaron: 'mtn trees river rocks', toydaria: 'hills pools mist village', 'concord-dawn': 'mtn rocks craters bunkers', carlac: 'snowmtn snow trees',
    florrum: 'mesa dunes junk pads', lothal: 'spires fields roads rocks', milliniar: 'hills trees mist', zygerria: 'mesa dunes district arena',
    abafar: 'flat salt', pantora: 'cliffs snow district', 'lola-sayu': 'cliffs canyon bunkers', murkhana: 'cliffs islands district',
    xilla: 'snowmtn snow cracks', 'ahch-to': 'sea islands ruins rocks', mortis: 'spires crystals glow ruins', exegol: 'spires glow ruins storms'
  };
  var AUTO = {urban: 'towers city pads', desert: 'mesa dunes rocks', ocean: 'sea islands', forest: 'hills trees lakes', ice: 'snowmtn snow cracks',
    gas: 'cloud storms', crystal: 'crystal crystals', dark: 'spires mist glow', swamp: 'hills pools mist trees', volcano: 'volcano lava', rocky: 'mtn rocks craters'};
  var EXTRA = {urban: ['parks', 'industry', 'neon', 'canals'], desert: ['village', 'canyon', 'ruins', 'junk'], ocean: ['reef', 'stilts', 'domes'],
    forest: ['river', 'village', 'ruins', 'bigtrees'], ice: ['crystals', 'ruins', 'bunkers'], gas: ['floatcity'], crystal: ['canyon', 'ruins'],
    dark: ['ruins', 'craters', 'tombs'], swamp: ['village', 'ruins', 'fungi'], volcano: ['industry', 'domes'], rocky: ['canyon', 'village', 'mines', 'ruins', 'lakes']};
  var HORIZONS = {mtn: 1, snowmtn: 1, hills: 1, mesa: 1, spires: 1, volcano: 1, towers: 1, industry: 1, domes: 1, bigtrees: 1, fungi: 1, crystal: 1, cloud: 1, sea: 1, cliffs: 1, flat: 1, none: 1};
  // Порядок рисования: сначала большие формы рельефа, потом мелкое, потом постройки, в конце — свечение и погода.
  var ORDER = ['salt', 'deck', 'dunes', 'grounds', 'fields', 'lakes', 'pools', 'river', 'canyon', 'mesas', 'sinkholes', 'mines', 'islands', 'reef', 'snow', 'cracks',
    'craters', 'debris', 'rocks', 'spires', 'crystals', 'fungi', 'trees', 'bigtrees', 'roads', 'district', 'city', 'parks', 'canals', 'village', 'walls',
    'ruins', 'pyramids', 'tombs', 'arena', 'track', 'docks', 'pads', 'domes', 'stilts', 'industry', 'bunkers', 'junk', 'bridges', 'floatcity',
    'lava', 'glow', 'neon', 'storms', 'smog', 'mist', 'rain'];
  function terrainOf(p) {
    var r = p && (TERRAIN[p.id] || p.terrain);
    if (!r) {
      var t = (p && p.type) || 'rocky', h = hashStr(String(p && (p.id || p.name)) + '#land'), ex = EXTRA[t] || EXTRA.rocky;
      r = (AUTO[t] || AUTO.rocky) + ' ' + ex[h % ex.length];
    }
    var w = String(r).split(/\s+/).filter(Boolean), horizon = HORIZONS[w[0]] ? w.shift() : 'mtn', seen = {}, list = [];
    w.forEach(function (x) { seen[x] = (seen[x] || 0) + 1; });
    ORDER.forEach(function (x) { if (seen[x]) list.push([x, seen[x]]); });
    if (p && p.type === 'urban' && !seen.city && !seen.deck) list.unshift(['city', 1]);
    return {horizon: horizon, features: list};
  }

  function ground(canvas, ridge, planet, W, H) {
    var ctx = ctx2d(canvas);
    if (!ctx || typeof ctx.createImageData !== 'function') return null;
    W = W || 480; H = H || 300;
    canvas.width = W; canvas.height = H;
    var seed = hashStr(String(planet.id || planet.name) + '|' + planet.type), type = planet.type, recipe = terrainOf(planet);
    var has = {}; recipe.features.forEach(function (f) { has[f[0]] = f[1]; });
    var N = makeNoise(seed), rnd = rng(seed ^ 0x9e3779b9);
    var look = Object.assign({}, LOOKS[planet.id] || {}, planet.look || {});
    var f = surface(type, N, rnd, look), D = makeNoise(seed ^ 0x51ed27), R2 = rng(seed ^ 0x2545f491);
    var lon0 = (seed % 628) / 100, span = 0.55;
    // Суша на участке: если на горизонте не море, выбираем кусок экватора, где меньше воды (иначе Набу — сплошное море).
    if (type !== 'gas' && !/^(sea|cloud|none|flat)$/.test(recipe.horizon)) {
      var best = -1, bestLon = lon0;
      for (var tr = 0; tr < 12; tr++) {
        var lt = lon0 + tr * TAU / 12, dry = 0;
        for (var sj = 0; sj < 4; sj++) for (var si = 0; si < 8; si++) {
          var la = (0.5 - (sj + 0.5) / 4) * span * H / W, lo = lt + ((si + 0.5) / 8 - 0.5) * span, cc = Math.cos(la), sc = f(cc * Math.cos(lo), Math.sin(la), cc * Math.sin(lo), la).c;
          if (!(sc[2] > sc[1] * 1.05 && sc[2] > sc[0])) dry++;
        }
        if (dry > best) { best = dry; bestLon = lt; }
        if (dry >= 26) break;
      }
      lon0 = bestLon;
    }
    var hs = new Float32Array(W * H), cols = new Float32Array(W * H * 3), clouds = new Float32Array(W * H);
    var flat = type === 'ocean' || type === 'gas', rough = type === 'volcano' || type === 'ice' || type === 'rocky' || type === 'crystal' ? 1.3 : 1;
    var sum = [0, 0, 0], avg, land = [0, 0, 0, 0], d = null;
    if (has.city && type === 'urban') {
      avg = paintCity(ctx, W, H, R2, D, look, cityStyle(planet, seed, has));
    } else {
      var dunes = type === 'desert' || has.dunes;
      for (var j = 0; j < H; j++) {
        var lat = (0.5 - (j + 0.5) / H) * span * H / W, cy = Math.sin(lat), cr = Math.cos(lat);
        for (var i = 0; i < W; i++) {
          var lon = lon0 + ((i + 0.5) / W - 0.5) * span, x = cr * Math.cos(lon), z = cr * Math.sin(lon);
          var sf = f(x, cy, z, lat), k = j * W + i;
          // Мелкий рельеф: два слоя шума поверх общей картины планеты.
          var det = D.fbm(x * 38, cy * 38, z * 38, 4), fine = D.noise(x * 160, cy * 160, z * 160);
          var lum = (sf.c[0] * 0.3 + sf.c[1] * 0.55 + sf.c[2] * 0.15) / 255, h0;
          if (dunes) {
            // Барханы: острые гребни, изогнутые ветром (направление ветра — своё у каждой планеты).
            var wa = (seed % 7) * 0.012, du = Math.sin(i * (0.045 + wa) + j * (0.012 + wa) + D.fbm(i * 0.008, j * 0.012, 1.3, 3) * 9);
            h0 = (1 - Math.abs(du)) * 0.55 + (du > 0 ? du * 0.12 : 0) + det * 0.25;
          } else if (type === 'ocean') {
            h0 = Math.sin(i * 0.16 + j * 0.05 + D.noise(i * 0.02, j * 0.03, 2) * 7) * 0.05 + D.noise(i * 0.3, j * 0.6, 4) * 0.04 + (lum > 0.42 ? det * 0.4 : 0);
          } else if (type === 'ice') {
            var dr = Math.sin(i * 0.035 + j * 0.05 + D.fbm(i * 0.01, j * 0.01, 3.3, 3) * 6);
            h0 = dr * 0.06 + det * 0.18;
          } else if (type === 'gas') h0 = det * 0.2;
          else h0 = (det * 0.7 + lum * 0.3) * rough * (has.fields ? 0.6 : 1);
          hs[k] = h0;
          var g = 0.9 + det * 0.18 + (fine - 0.5) * 0.08;
          cols[k * 3] = sf.c[0] * g; cols[k * 3 + 1] = sf.c[1] * g; cols[k * 3 + 2] = sf.c[2] * g;
          clouds[k] = sf.cl || 0;
        }
      }
      var img = ctx.createImageData(W, H);
      d = img.data;
      for (var y = 0; y < H; y++) for (var xx = 0; xx < W; xx++) {
        var q = y * W + xx, a = hs[Math.max(0, y - 1) * W + Math.max(0, xx - 1)], b = hs[Math.min(H - 1, y + 1) * W + Math.min(W - 1, xx + 1)];
        var sh = Math.max(0.55, Math.min(1.45, 1 + (a - b) * 9));
        if (type === 'ice') sh = 0.85 + (sh - 0.85) * 0.6;
        var ex = Math.min(xx, W - 1 - xx) / (W * 0.12), ey = Math.min(y, H - 1 - y) / (H * 0.12), edge = 0.78 + 0.22 * Math.min(1, ex, ey);
        var cl = clouds[q] * (flat ? 0.45 : 0.3);
        for (var c = 0; c < 3; c++) {
          var v = cols[q * 3 + c] * sh * edge;
          v = v * (1 - cl) + 235 * cl;
          if (type === 'ice' && sh < 1) v += (1 - sh) * [10, 40, 90][c];
          d[q * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v;
          sum[c] += d[q * 4 + c];
        }
        d[q * 4 + 3] = 255;
        if (!(d[q * 4 + 2] > d[q * 4 + 1] * 1.05 && d[q * 4 + 2] > d[q * 4])) { land[0] += d[q * 4]; land[1] += d[q * 4 + 1]; land[2] += d[q * 4 + 2]; land[3]++; }
      }
      ctx.putImageData(img, 0, 0);
      avg = [sum[0] / (W * H), sum[1] / (W * H), sum[2] / (W * H)];
      // Горы на горизонте — цвета суши, а не воды (если суши заметно).
      if (!flat && land[3] > W * H * 0.15) avg = [land[0] / land[3], land[1] / land[3], land[2] / land[3]];
    }
    // Подробности по рецепту планеты.
    var P = {avg: avg, type: type, seed: seed, look: look, px: d, planet: planet, has: has, meta: {W: W, H: H, track: null, lava: []}};
    canvas.landMeta = P.meta;
    recipe.features.forEach(function (ft) {
      var fn = FEATURES[ft[0]];
      if (fn && !(ft[0] === 'city' && type === 'urban')) for (var n = 0; n < ft[1]; n++) fn(ctx, W, H, R2, D, P);
    });
    var rc = ctx2d(ridge);
    if (rc) {
      var RW = W, RH = Math.round(H * 0.34);
      ridge.width = RW; ridge.height = RH;
      rc.clearRect(0, 0, RW, RH);
      (HORIZON[recipe.horizon] || HORIZON.mtn)(rc, RW, RH, R2, D, P);
    }
    return avg;
  }
  // Свой стиль города у каждого городского мира: тона, размер кварталов, высота, зелень.
  function cityStyle(p, seed, has) {
    var warm = (seed >> 3) % 3, styles = [[[104, 106, 114], [124, 120, 112], [86, 92, 108], [146, 140, 128], [72, 76, 90], [116, 124, 138]],
      [[132, 118, 98], [150, 132, 104], [110, 98, 84], [168, 150, 120], [92, 84, 74], [140, 128, 112]],
      [[96, 108, 124], [80, 96, 118], [120, 132, 150], [70, 80, 98], [140, 150, 166], [104, 116, 136]]];
    return {tones: has.smog || has.industry ? styles[1] : styles[warm], block: 20 + (seed % 5) * 4, tall: 0.7 + ((seed >> 5) % 5) * 0.15, dep: 6 + (seed >> 7) % 2};
  }
  // Сглаженная клякса (озёра, плато, острова).
  function blob(ctx, cx, cy, r, rnd, sx, sy) {
    var n = 14, pts = [];
    for (var i = 0; i < n; i++) { var a = i / n * TAU, rr = r * (0.7 + rnd() * 0.5); pts.push([cx + Math.cos(a) * rr * (sx || 1), cy + Math.sin(a) * rr * (sy || 1)]); }
    ctx.beginPath();
    for (var k = 0; k <= n; k++) {
      var p0 = pts[k % n], p1 = pts[(k + 1) % n], mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
      if (!k) ctx.moveTo(mx, my); else ctx.quadraticCurveTo(p0[0], p0[1], mx, my);
    }
    ctx.closePath();
  }
  // Извилистая линия через участок (реки, каньоны, лава, дороги).
  function wiggle(W, H, rnd, D, k) {
    var vert = rnd() < 0.5, pts = [], o = rnd() * 10, a = 0.2 + rnd() * 0.6;
    for (var t = -0.05; t <= 1.05; t += 0.02) {
      var off = (D.fbm(t * 3 + o, k || 1.7, o, 3) - 0.5) * 0.7;
      pts.push(vert ? [W * (a + off), H * t] : [W * t, H * (a + off)]);
    }
    return pts;
  }
  function strokePts(ctx, pts) { ctx.beginPath(); pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke(); }
  function pick(rnd, W, H, m) { m = m == null ? 0.08 : m; return [W * (m + rnd() * (1 - 2 * m)), H * (m + rnd() * (1 - 2 * m))]; }
  function isWater(P, W, x, y) { var d = P.px; if (!d) return false; var k = ((y | 0) * W + (x | 0)) * 4; return d[k + 2] > d[k + 1] * 1.05 && d[k + 2] > d[k]; }
  function shadowed(ctx, draw, dx, dy, a) { ctx.save(); ctx.translate(dx, dy); ctx.fillStyle = 'rgba(0,0,0,' + (a || 0.35) + ')'; draw(true); ctx.restore(); draw(false); }

  var WATER = [44, 92, 138], FOAM = [190, 220, 235];
  var FEATURES = {
    salt: function (ctx, W, H, rnd) {
      ctx.fillStyle = 'rgba(236,236,230,0.92)'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(170,170,165,0.5)'; ctx.lineWidth = 0.8;
      for (var i = 0; i < 160; i++) { var x = rnd() * W, y = rnd() * H, a = rnd() * TAU, l = 6 + rnd() * 14; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke(); }
    },
    deck: function (ctx, W, H, rnd) {
      ctx.fillStyle = '#3a4048'; ctx.fillRect(0, 0, W, H);
      for (var y = 0; y < H; y += 12) for (var x = 0; x < W; x += 18) {
        var t = 48 + rnd() * 30; ctx.fillStyle = 'rgb(' + (t | 0) + ',' + ((t + 4) | 0) + ',' + ((t + 10) | 0) + ')'; ctx.fillRect(x + 1, y + 1, 16, 10);
        if (rnd() < 0.06) { ctx.fillStyle = 'rgba(255,200,120,0.8)'; ctx.fillRect(x + 7, y + 5, 2, 2); }
        if (rnd() < 0.04) { ctx.fillStyle = 'rgba(20,24,30,0.9)'; ctx.fillRect(x + 3, y + 3, 10, 5); }
      }
      ctx.fillStyle = 'rgba(255,220,80,0.5)'; for (var s = 0; s < W; s += 10) ctx.fillRect(s, H * 0.5, 5, 2);
    },
    dunes: function () { /* барханы — в основе участка */ },
    fields: function (ctx, W, H, rnd, D, P) {
      var x0 = W * (0.05 + rnd() * 0.3), y0 = H * (0.05 + rnd() * 0.3), w = W * (0.4 + rnd() * 0.25), h = H * (0.4 + rnd() * 0.3);
      var greens = [[96, 130, 60], [128, 150, 70], [170, 160, 90], [80, 110, 52], [150, 130, 70], [110, 140, 90]];
      ctx.save(); ctx.translate(x0 + w / 2, y0 + h / 2); ctx.rotate((rnd() - 0.5) * 0.5);
      var cw = 10 + rnd() * 8, ch = 7 + rnd() * 6;
      for (var y = -h / 2; y < h / 2; y += ch) for (var x = -w / 2; x < w / 2; x += cw) {
        if (isWater(P, W, x0 + w / 2 + x, y0 + h / 2 + y) || rnd() < 0.08) continue;
        ctx.fillStyle = rgba(mix(greens[Math.floor(rnd() * greens.length)], P.avg, 0.25), 0.78); ctx.fillRect(x, y, cw - 1, ch - 1);
        if (rnd() < 0.5) { ctx.fillStyle = 'rgba(0,0,0,0.08)'; for (var r = 1; r < ch - 1; r += 2) ctx.fillRect(x, y + r, cw - 1, 0.6); }
      }
      ctx.restore();
    },
    lakes: function (ctx, W, H, rnd, D, P) {
      for (var n = 1 + Math.floor(rnd() * 3), i = 0; i < n; i++) {
        var c = pick(rnd, W, H, 0.15), r = 10 + rnd() * 22, sx = 0.8 + rnd() * 0.9;
        ctx.fillStyle = rgba(mix(P.avg, [30, 60, 40], 0.5), 0.6); blob(ctx, c[0], c[1], r + 3, rng(i + P.seed), sx, 1); ctx.fill();
        var g = ctx.createRadialGradient(c[0] - r * 0.3, c[1] - r * 0.3, 1, c[0], c[1], r * 1.2);
        g.addColorStop(0, rgba(mix(WATER, [255, 255, 255], 0.25), 1)); g.addColorStop(1, rgba(mix(WATER, [0, 0, 0], 0.3), 1));
        ctx.fillStyle = g; blob(ctx, c[0], c[1], r, rng(i + P.seed), sx, 1); ctx.fill();
      }
    },
    pools: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 9; i++) {
        var c = pick(rnd, W, H, 0.05), r = 5 + rnd() * 14;
        ctx.fillStyle = rgba(mix(P.avg, [20, 34, 22], 0.65), 0.85); blob(ctx, c[0], c[1], r, rnd, 1 + rnd() * 0.8, 0.8); ctx.fill();
        ctx.fillStyle = 'rgba(200,230,200,0.12)'; ctx.fillRect(c[0] - r * 0.4, c[1] - 1, r * 0.5, 1);
      }
    },
    river: function (ctx, W, H, rnd, D, P) {
      var pts = wiggle(W, H, rnd, D, 2.3);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = rgba(mix(P.avg, [40, 90, 40], 0.4), 0.45); ctx.lineWidth = 11; strokePts(ctx, pts);
      ctx.strokeStyle = rgba(WATER, 1); ctx.lineWidth = 5; strokePts(ctx, pts);
      ctx.strokeStyle = rgba(mix(WATER, [255, 255, 255], 0.35), 0.8); ctx.lineWidth = 1.5; strokePts(ctx, pts);
    },
    canyon: function (ctx, W, H, rnd, D, P) {
      var pts = wiggle(W, H, rnd, D, 4.1);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = rgba(mix(P.avg, [255, 240, 220], 0.25), 0.7); ctx.lineWidth = 16; ctx.save(); ctx.translate(-2, -2); strokePts(ctx, pts); ctx.restore();
      ctx.strokeStyle = rgba(mix(P.avg, [0, 0, 0], 0.55), 1); ctx.lineWidth = 15; strokePts(ctx, pts);
      ctx.strokeStyle = rgba(mix(P.avg, [0, 0, 0], 0.75), 1); ctx.lineWidth = 7; strokePts(ctx, pts);
      if (P.type !== 'desert' && P.type !== 'dark') { ctx.strokeStyle = rgba(WATER, 0.9); ctx.lineWidth = 2; strokePts(ctx, pts); }
    },
    mesas: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 5; i++) {
        var c = pick(rnd, W, H), r = 8 + rnd() * 18, rs = rng(P.seed + i * 7);
        ctx.fillStyle = 'rgba(0,0,0,0.4)'; blob(ctx, c[0] + r * 0.4, c[1] + r * 0.4, r, rs); ctx.fill();
        rs = rng(P.seed + i * 7);
        ctx.fillStyle = rgba(mix(P.avg, [0, 0, 0], 0.25), 1); blob(ctx, c[0] + 2, c[1] + 2, r, rs); ctx.fill();
        rs = rng(P.seed + i * 7);
        ctx.fillStyle = rgba(mix(P.avg, [255, 240, 220], 0.15), 1); blob(ctx, c[0], c[1], r, rs); ctx.fill();
      }
    },
    sinkholes: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 3; i++) {
        var c = pick(rnd, W, H, 0.18), r = 24 + rnd() * 18;
        for (var k = 0; k < 5; k++) { ctx.fillStyle = rgba(mix(P.avg, [0, 0, 0], 0.25 + k * 0.15), 1); ctx.beginPath(); ctx.ellipse(c[0] + k, c[1] + k * 1.2, r * (1 - k * 0.16), r * 0.8 * (1 - k * 0.16), 0, 0, TAU); ctx.fill(); }
        for (var l = 0; l < 10; l++) { var a = rnd() * TAU; ctx.fillStyle = 'rgba(255,210,140,0.85)'; ctx.fillRect(c[0] + Math.cos(a) * r * 0.7, c[1] + Math.sin(a) * r * 0.56, 1.2, 1.2); }
      }
    },
    mines: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 2; i++) {
        var c = pick(rnd, W, H, 0.18), r = 16 + rnd() * 14;
        for (var k = 0; k < 6; k++) { ctx.fillStyle = rgba(mix(P.avg, k % 2 ? [0, 0, 0] : [255, 230, 200], k % 2 ? 0.25 + k * 0.06 : 0.12), 1); ctx.beginPath(); ctx.ellipse(c[0] + k * 0.8, c[1] + k, r * (1 - k * 0.14), r * 0.7 * (1 - k * 0.14), 0.3, 0, TAU); ctx.fill(); }
        ctx.fillStyle = 'rgba(255,200,60,0.9)'; ctx.fillRect(c[0] + r * 0.2, c[1] - r * 0.1, 2, 1.5); ctx.fillRect(c[0] - r * 0.3, c[1] + r * 0.2, 2, 1.5);
      }
    },
    islands: function (ctx, W, H, rnd, D, P) {
      for (var n = 3 + Math.floor(rnd() * 4), i = 0; i < n; i++) {
        var c = pick(rnd, W, H, 0.1), r = 6 + rnd() * 16, s = P.seed + i * 13;
        ctx.fillStyle = 'rgba(120,200,210,0.35)'; blob(ctx, c[0], c[1], r * 1.5, rng(s)); ctx.fill();
        ctx.fillStyle = '#d9c99a'; blob(ctx, c[0], c[1], r * 1.08, rng(s)); ctx.fill();
        ctx.fillStyle = rgba(mix([60, 120, 50], P.avg, 0.15), 1); blob(ctx, c[0] - 1, c[1] - 1, r * 0.82, rng(s)); ctx.fill();
        for (var t = 0; t < r * 1.2; t++) { var a = rnd() * TAU, rr = rnd() * r * 0.7; ctx.fillStyle = rnd() < 0.5 ? '#2f6b2a' : '#4f8a3a'; ctx.beginPath(); ctx.arc(c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr, 1.2 + rnd() * 1.4, 0, TAU); ctx.fill(); }
      }
    },
    reef: function (ctx, W, H, rnd) {
      var cs = ['rgba(255,120,140,0.3)', 'rgba(255,180,90,0.28)', 'rgba(140,255,200,0.25)', 'rgba(200,120,255,0.25)'];
      for (var i = 0; i < 60; i++) { var c = pick(rnd, W, H, 0.02); ctx.fillStyle = cs[i % cs.length]; blob(ctx, c[0], c[1], 3 + rnd() * 9, rnd); ctx.fill(); }
    },
    snow: function (ctx, W, H, rnd) {
      for (var i = 0; i < 26; i++) { var c = pick(rnd, W, H, 0), r = 8 + rnd() * 26, g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r); g.addColorStop(0, 'rgba(250,252,255,0.55)'); g.addColorStop(1, 'rgba(250,252,255,0)'); ctx.fillStyle = g; ctx.fillRect(c[0] - r, c[1] - r, r * 2, r * 2); }
    },
    cracks: function (ctx, W, H, rnd, D) {
      var img = ctx.getImageData ? ctx.getImageData(0, 0, W, H) : null;
      if (!img) return;
      var d = img.data;
      for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
        var r = D.ridged(x * 0.018, y * 0.018, 4.4, 3);
        if (r > 0.8) { var k = (y * W + x) * 4, t = Math.min(1, (r - 0.8) * 6) * 0.55; d[k] *= 1 - t; d[k + 1] *= 1 - t * 0.6; d[k + 2] *= 1 - t * 0.2; }
      }
      ctx.putImageData(img, 0, 0);
    },
    craters: function (ctx, W, H, rnd, D, P) {
      for (var n = 4 + Math.floor(rnd() * 6), i = 0; i < n; i++) {
        var c = pick(rnd, W, H, 0.04), r = 3 + Math.pow(rnd(), 2) * 22;
        var g = ctx.createRadialGradient(c[0] + r * 0.3, c[1] + r * 0.3, r * 0.1, c[0], c[1], r);
        g.addColorStop(0, rgba(mix(P.avg, [0, 0, 0], 0.2), 1)); g.addColorStop(0.8, rgba(mix(P.avg, [0, 0, 0], 0.45), 1)); g.addColorStop(1, rgba(mix(P.avg, [0, 0, 0], 0.5), 1));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, TAU); ctx.fill();
        ctx.strokeStyle = rgba(mix(P.avg, [255, 250, 240], 0.4), 0.8); ctx.lineWidth = Math.max(1, r * 0.12); ctx.beginPath(); ctx.arc(c[0], c[1], r, Math.PI * 0.05, Math.PI * 0.95); ctx.stroke();
      }
    },
    debris: function (ctx, W, H, rnd, D, P) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, 0, W, H);
      FEATURES.rocks(ctx, W, H, rnd, D, P); FEATURES.rocks(ctx, W, H, rnd, D, P);
    },
    rocks: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 40; i++) {
        var c = pick(rnd, W, H, 0.02), r = 1.5 + Math.pow(rnd(), 2) * 6;
        if (isWater(P, W, c[0], c[1])) continue;
        var s = P.seed + i;
        ctx.fillStyle = 'rgba(0,0,0,0.4)'; blob(ctx, c[0] + r * 0.5, c[1] + r * 0.5, r, rng(s)); ctx.fill();
        ctx.fillStyle = rgba(mix(P.avg, [90, 85, 80], 0.4), 1); blob(ctx, c[0], c[1], r, rng(s)); ctx.fill();
        ctx.fillStyle = rgba(mix(P.avg, [255, 255, 255], 0.35), 0.8); blob(ctx, c[0] - r * 0.25, c[1] - r * 0.25, r * 0.5, rng(s)); ctx.fill();
      }
    },
    spires: function (ctx, W, H, rnd, D, P) {
      P.spires = P.spires || [];
      for (var i = 0; i < 26; i++) {
        var c = pick(rnd, W, H, 0.04), r = 2 + rnd() * 5, l = 10 + rnd() * 22;
        if (isWater(P, W, c[0], c[1])) continue;
        P.spires.push([c[0], c[1], r]);
        ctx.fillStyle = 'rgba(0,0,0,0.38)'; ctx.beginPath(); ctx.moveTo(c[0] - r, c[1]); ctx.lineTo(c[0] + l, c[1] + l * 0.9); ctx.lineTo(c[0], c[1] + r); ctx.closePath(); ctx.fill();
        var g = ctx.createRadialGradient(c[0] - r * 0.4, c[1] - r * 0.4, 0, c[0], c[1], r);
        g.addColorStop(0, rgba(mix(P.avg, [255, 240, 220], 0.4), 1)); g.addColorStop(1, rgba(mix(P.avg, [0, 0, 0], 0.35), 1));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, TAU); ctx.fill();
      }
    },
    crystals: function (ctx, W, H, rnd, D, P) {
      var hues = P.type === 'ice' ? [[170, 230, 255], [220, 245, 255]] : P.type === 'dark' ? [[200, 140, 255], [120, 255, 230]] : [[120, 255, 240], [255, 150, 220], [170, 200, 255]];
      for (var i = 0; i < 22; i++) {
        var c = pick(rnd, W, H, 0.05), col = hues[i % hues.length];
        for (var k = 0; k < 3 + rnd() * 3; k++) {
          var a = rnd() * TAU, l = 4 + rnd() * 9, w = 1.2 + rnd() * 1.8, ex = c[0] + Math.cos(a) * l, ey = c[1] + Math.sin(a) * l;
          ctx.fillStyle = rgba(mix(col, [0, 0, 0], 0.3), 0.95); ctx.beginPath(); ctx.moveTo(c[0] - Math.sin(a) * w, c[1] + Math.cos(a) * w); ctx.lineTo(ex, ey); ctx.lineTo(c[0] + Math.sin(a) * w, c[1] - Math.cos(a) * w); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = rgba(mix(col, [255, 255, 255], 0.5), 0.9); ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(ex, ey); ctx.stroke();
        }
        var g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], 12); g.addColorStop(0, rgba(col, 0.35)); g.addColorStop(1, rgba(col, 0));
        ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g; ctx.fillRect(c[0] - 12, c[1] - 12, 24, 24); ctx.globalCompositeOperation = 'source-over';
      }
    },
    fungi: function (ctx, W, H, rnd) {
      var caps = [[255, 140, 60], [200, 90, 220], [60, 220, 200], [255, 90, 140], [240, 220, 90]];
      for (var i = 0; i < 34; i++) {
        var c = pick(rnd, W, H, 0.03), r = 3 + Math.pow(rnd(), 1.5) * 12, col = caps[Math.floor(rnd() * caps.length)];
        ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(c[0] + r * 0.6, c[1] + r * 0.6, r, r * 0.85, 0, 0, TAU); ctx.fill();
        var g = ctx.createRadialGradient(c[0] - r * 0.35, c[1] - r * 0.35, 0, c[0], c[1], r);
        g.addColorStop(0, rgba(mix(col, [255, 255, 255], 0.4), 1)); g.addColorStop(1, rgba(mix(col, [0, 0, 0], 0.35), 1));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,230,0.6)'; for (var s = 0; s < r / 2; s++) ctx.fillRect(c[0] + (rnd() - 0.5) * r * 1.2, c[1] + (rnd() - 0.5) * r * 1.2, 1.2, 1.2);
      }
    },
    trees: function (ctx, W, H, rnd, D, P) {
      var swamp = P.type === 'swamp', dark = swamp ? [38, 52, 30] : P.type === 'dark' ? [30, 26, 40] : P.type === 'ice' ? [30, 52, 44] : [26, 62, 28];
      var light = swamp ? [96, 116, 64] : P.type === 'dark' ? [90, 70, 120] : [84, 140, 62], n = Math.round(W * H / (swamp ? 55 : 30));
      for (var i = 0; i < n; i++) {
        var x = rnd() * W, y = rnd() * H, dens = D.fbm(x * 0.02, y * 0.02, 9.1, 3);
        if (dens < (swamp ? 0.52 : 0.42) || isWater(P, W, x, y)) continue;
        var r = 1.4 + rnd() * 2.4, c = mix(mix(dark, P.avg, 0.25), light, rnd() * 0.5);
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.arc(x + r * 0.5, y + r * 0.5, r, 0, TAU); ctx.fill();
        ctx.fillStyle = rgba(c, 1); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        ctx.fillStyle = rgba(mix(c, P.type === 'ice' ? [240, 250, 255] : [220, 240, 170], 0.35), 0.8); ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.45, 0, TAU); ctx.fill();
      }
    },
    bigtrees: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 12; i++) {
        var c = pick(rnd, W, H, 0.06), r = 9 + rnd() * 14;
        if (isWater(P, W, c[0], c[1])) continue;
        ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.arc(c[0] + r * 0.7, c[1] + r * 0.7, r, 0, TAU); ctx.fill();
        for (var k = 0; k < 7; k++) {
          var a = rnd() * TAU, rr = r * 0.45 * rnd(), cr = r * (0.4 + rnd() * 0.35), col = mix([30, 70, 30], P.avg, 0.2);
          var g = ctx.createRadialGradient(c[0] + Math.cos(a) * rr - cr * 0.3, c[1] + Math.sin(a) * rr - cr * 0.3, 0, c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr, cr);
          g.addColorStop(0, rgba(mix(col, [200, 230, 140], 0.45), 1)); g.addColorStop(1, rgba(mix(col, [0, 0, 0], 0.4), 1));
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr, cr, 0, TAU); ctx.fill();
        }
      }
    },
    roads: function (ctx, W, H, rnd, D) {
      for (var i = 0; i < 2; i++) {
        var pts = wiggle(W, H, rnd, D, 6 + i);
        ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(40,34,28,0.55)'; ctx.lineWidth = 3.5; strokePts(ctx, pts);
        ctx.strokeStyle = 'rgba(210,196,160,0.85)'; ctx.lineWidth = 1.8; strokePts(ctx, pts);
      }
    },
    district: function (ctx, W, H, rnd, D, P) {
      var w = W * (0.32 + rnd() * 0.15), h = H * (0.35 + rnd() * 0.15), x0 = W * (0.08 + rnd() * (0.84 - 0.32)) , y0 = H * (0.1 + rnd() * 0.4);
      ctx.save(); blob(ctx, x0 + w / 2, y0 + h / 2, Math.min(w, h) / 2, rnd, w / Math.min(w, h), h / Math.min(w, h)); ctx.clip();
      ctx.translate(x0, y0); paintCity(ctx, w, h, rnd, D, P.look, {tones: [[150, 140, 126], [130, 128, 124], [176, 166, 148], [112, 110, 108], [190, 180, 160]], block: 16, tall: 0.6, dep: 5});
      ctx.restore();
    },
    city: function (ctx, W, H, rnd, D, P) { paintCity(ctx, W, H, rnd, D, P.look, cityStyle(P.planet, P.seed, P.has)); },
    parks: function (ctx, W, H, rnd) {
      for (var i = 0; i < 4; i++) {
        var c = pick(rnd, W, H, 0.1), w = 14 + rnd() * 24, h = 10 + rnd() * 16;
        ctx.fillStyle = 'rgba(52,96,48,0.95)'; ctx.fillRect(c[0], c[1], w, h);
        for (var t = 0; t < w * h / 12; t++) { ctx.fillStyle = rnd() < 0.5 ? '#2f6b2a' : '#5c9a44'; ctx.beginPath(); ctx.arc(c[0] + rnd() * w, c[1] + rnd() * h, 1 + rnd() * 1.4, 0, TAU); ctx.fill(); }
      }
    },
    canals: function (ctx, W, H, rnd) {
      for (var i = 0; i < 2; i++) {
        var v = i % 2 === 0, p = (0.25 + rnd() * 0.5) * (v ? W : H);
        ctx.fillStyle = rgba(WATER, 1); if (v) ctx.fillRect(p, 0, 5, H); else ctx.fillRect(0, p, W, 5);
        ctx.fillStyle = 'rgba(200,230,255,0.5)'; if (v) ctx.fillRect(p + 1, 0, 1, H); else ctx.fillRect(0, p + 1, W, 1);
      }
    },
    village: function (ctx, W, H, rnd, D, P) {
      var c = pick(rnd, W, H, 0.2), dome = P.type === 'desert' || P.type === 'ice';
      ctx.fillStyle = rgba(mix(P.avg, [210, 190, 150], 0.35), 0.8); ctx.beginPath(); ctx.arc(c[0], c[1], 5, 0, TAU); ctx.fill();
      for (var i = 0; i < 22; i++) {
        var a = rnd() * TAU, r = 6 + rnd() * 26, x = c[0] + Math.cos(a) * r, y = c[1] + Math.sin(a) * r * 0.8, s = 2 + rnd() * 3;
        if (isWater(P, W, x, y)) continue;
        if (dome) {
          ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.arc(x + 1.5, y + 1.5, s, 0, TAU); ctx.fill();
          var g = ctx.createRadialGradient(x - s * 0.3, y - s * 0.3, 0, x, y, s); g.addColorStop(0, '#f3e6c8'); g.addColorStop(1, '#a08a66');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, s, 0, TAU); ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(x + 1.5, y + 1.5, s * 1.4, s);
          ctx.fillStyle = rnd() < 0.5 ? '#b0623e' : '#8a7a68'; ctx.fillRect(x, y, s * 1.4, s);
          ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(x, y, s * 1.4, s * 0.45);
        }
      }
    },
    walls: function (ctx, W, H, rnd, D, P) {
      var c = pick(rnd, W, H, 0.3), r = 26 + rnd() * 12;
      FEATURES.district(ctx, W, H, rng(P.seed + 5), D, P);
      ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.ellipse(c[0] + 2, c[1] + 2, r, r * 0.8, 0, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#c8bca4'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(c[0], c[1], r, r * 0.8, 0, 0, TAU); ctx.stroke();
      for (var i = 0; i < 8; i++) { var a = i / 8 * TAU; ctx.fillStyle = '#e0d6c0'; ctx.beginPath(); ctx.arc(c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r * 0.8, 3, 0, TAU); ctx.fill(); }
    },
    ruins: function (ctx, W, H, rnd, D, P) {
      var c = pick(rnd, W, H, 0.2), col = mix(P.avg, [200, 190, 170], 0.5);
      for (var i = 0; i < 10; i++) {
        var x = c[0] + (rnd() - 0.5) * 50, y = c[1] + (rnd() - 0.5) * 36, w = 6 + rnd() * 14, h = 5 + rnd() * 10;
        if (isWater(P, W, x, y)) continue;
        ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 2; ctx.strokeRect(x + 1.5, y + 1.5, w, h);
        ctx.strokeStyle = rgba(col, 1); ctx.lineWidth = 1.6; ctx.setLineDash ? ctx.setLineDash([3 + rnd() * 4, 2 + rnd() * 3]) : 0; ctx.strokeRect(x, y, w, h);
        if (ctx.setLineDash) ctx.setLineDash([]);
        ctx.fillStyle = rgba(col, 0.9); ctx.fillRect(x + rnd() * w, y + rnd() * h, 2, 2);
      }
    },
    pyramids: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 2; i++) {
        var c = pick(rnd, W, H, 0.2), s = 12 + rnd() * 12;
        ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(c[0] - s + 5, c[1] - s + 5, s * 2, s * 2);
        for (var k = 0; k < 5; k++) { var t = s * (1 - k * 0.18); ctx.fillStyle = rgba(mix([150, 140, 110], [230, 220, 190], k / 5), 1); ctx.fillRect(c[0] - t, c[1] - t, t * 2, t * 2); }
        ctx.fillStyle = 'rgba(40,90,40,0.5)'; for (var v = 0; v < 12; v++) ctx.fillRect(c[0] + (rnd() - 0.5) * s * 2, c[1] + (rnd() - 0.5) * s * 2, 2, 2);
      }
    },
    tombs: function (ctx, W, H, rnd, D, P) {
      FEATURES.canyon(ctx, W, H, rnd, D, P);
      for (var i = 0; i < 7; i++) {
        var c = pick(rnd, W, H, 0.12);
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(c[0] + 3, c[1] + 3, 11, 15);
        ctx.fillStyle = rgba(mix(P.avg, [230, 200, 170], 0.35), 1); ctx.fillRect(c[0], c[1], 11, 15);
        ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(c[0], c[1], 11, 2);
        ctx.fillStyle = 'rgba(10,0,0,0.9)'; ctx.fillRect(c[0] + 3.5, c[1] + 6, 4, 9);
        ctx.fillStyle = 'rgba(255,60,40,0.7)'; ctx.fillRect(c[0] + 5, c[1] + 10, 1.5, 1.5);
      }
    },
    arena: function (ctx, W, H, rnd, D, P) {
      var c = pick(rnd, W, H, 0.25), r = 16 + rnd() * 6;
      ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(c[0] + 4, c[1] + 4, r, r * 0.72, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = rgba(mix(P.avg, [180, 150, 110], 0.4), 1); ctx.beginPath(); ctx.ellipse(c[0], c[1], r, r * 0.72, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.8; for (var k = 1; k < 4; k++) { ctx.beginPath(); ctx.ellipse(c[0], c[1], r - k * 2.5, (r - k * 2.5) * 0.72, 0, 0, TAU); ctx.stroke(); }
      ctx.fillStyle = '#d8b884'; ctx.beginPath(); ctx.ellipse(c[0], c[1], r * 0.5, r * 0.34, 0, 0, TAU); ctx.fill();
    },
    track: function (ctx, W, H, rnd, D, P) {
      var c = [W * (0.3 + rnd() * 0.4), H * (0.35 + rnd() * 0.3)], pts = [];
      for (var a = 0; a <= TAU + 0.01; a += 0.1) { var r = 1 + (D.noise(Math.cos(a) * 2, Math.sin(a) * 2, 8) - 0.5) * 0.6; pts.push([c[0] + Math.cos(a) * W * 0.3 * r, c[1] + Math.sin(a) * H * 0.28 * r]); }
      ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(60,40,24,0.6)'; ctx.lineWidth = 5; strokePts(ctx, pts);
      ctx.strokeStyle = 'rgba(232,206,150,0.9)'; ctx.lineWidth = 3; strokePts(ctx, pts);
      ctx.fillStyle = '#fff'; ctx.fillRect(pts[0][0] - 1, pts[0][1] - 3, 2, 6);
      if (P && P.meta) P.meta.track = pts.map(function (q) { return [q[0] / W, q[1] / H]; });
    },
    // Сухой док (обновление 111): бетонный котлован с тенью внутри, в нём корабль на опорах (свет сверху слева),
    // над котлованом — жёлтый кран-мост, по краю огни. Раньше здесь были две длинные плоские полосы — непонятно, что это.
    docks: function (ctx, W, H, rnd) {
      var w = W * (0.19 + rnd() * 0.05), h = w * (0.3 + rnd() * 0.04), x = W * (0.1 + rnd() * 0.55), y = H * (0.18 + rnd() * 0.5);
      x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
      var rim = 5;
      // Бетонная площадка вокруг котлована и её тень.
      ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(x - rim + 3, y - rim + 3, w + rim * 2, h + rim * 2);
      ctx.fillStyle = '#7c838c'; ctx.fillRect(x - rim, y - rim, w + rim * 2, h + rim * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(x - rim, y - rim, w + rim * 2, 1.5);
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x - rim, y + h + rim - 1.5, w + rim * 2, 1.5);
      // Жёлто-чёрная кромка.
      for (var k = 0; k < w + rim * 2; k += 6) { ctx.fillStyle = (k / 6) % 2 ? 'rgba(30,30,30,0.9)' : 'rgba(235,190,60,0.9)'; ctx.fillRect(x - rim + k, y - rim, 3, 1.6); ctx.fillRect(x - rim + k, y + h + rim - 1.6, 3, 1.6); }
      // Котлован: глубокий, тень от верхней и левой стенок.
      var g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, '#0d1116'); g.addColorStop(1, '#272e37');
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(x, y, w, h * 0.22); ctx.fillRect(x, y, w * 0.04, h);
      ctx.fillStyle = 'rgba(160,170,182,0.35)'; ctx.fillRect(x, y + h - 2, w, 2);
      // Опоры под корпусом.
      ctx.fillStyle = '#4a525c'; for (var c = x + w * 0.16; c < x + w * 0.86; c += w * 0.1) ctx.fillRect(c, y + h * 0.18, 2.4, h * 0.64);
      // Корабль: клин с острым носом, свет сверху слева — верхняя половина светлее, по центру гребень.
      var nx = x + w * 0.93, ax = x + w * 0.1, cy = y + h * 0.5, half = h * 0.32;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath(); ctx.moveTo(nx + 2, cy + 3); ctx.lineTo(ax + 2, cy - half + 3); ctx.lineTo(ax + 2, cy + half + 3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#d7dce2'; ctx.beginPath(); ctx.moveTo(nx, cy); ctx.lineTo(ax, cy - half); ctx.lineTo(ax, cy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#8c949e'; ctx.beginPath(); ctx.moveTo(nx, cy); ctx.lineTo(ax, cy); ctx.lineTo(ax, cy + half); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(nx, cy); ctx.lineTo(ax, cy); ctx.stroke();
      // Рубка, красные полосы по борту, недостроенная корма — открытый каркас.
      ctx.fillStyle = '#eef1f4'; ctx.fillRect(ax + w * 0.08, cy - half * 0.32, w * 0.1, half * 0.64);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(ax + w * 0.08, cy + half * 0.1, w * 0.1, half * 0.22);
      ctx.fillStyle = 'rgba(190,40,40,0.9)'; ctx.fillRect(ax + w * 0.34, cy - half * 0.62, w * 0.24, 1.4); ctx.fillRect(ax + w * 0.34, cy + half * 0.5, w * 0.24, 1.4);
      ctx.strokeStyle = 'rgba(150,160,170,0.9)'; ctx.lineWidth = 0.8;
      for (var r = 0; r < 4; r++) { var rx = ax - r * w * 0.025; ctx.beginPath(); ctx.moveTo(rx, cy - half * (1 - r * 0.15)); ctx.lineTo(rx, cy + half * (1 - r * 0.15)); ctx.stroke(); }
      // Кран-мост поперёк котлована: тень, балка, тележка.
      var bx = x + w * (0.45 + rnd() * 0.25);
      ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(bx + 4, y - rim + 4, 5, h + rim * 2);
      ctx.fillStyle = '#e8b632'; ctx.fillRect(bx, y - rim - 1, 5, h + rim * 2 + 2);
      ctx.fillStyle = 'rgba(0,0,0,0.3)'; for (var q = y - rim; q < y + h + rim; q += 4) ctx.fillRect(bx, q, 5, 1);
      ctx.fillStyle = '#3a3f46'; ctx.fillRect(bx - 1.5, cy - half - 3, 8, 5);
      // Сварка и огни по краю.
      var sg = ctx.createRadialGradient(bx + 2, cy - half + 2, 0, bx + 2, cy - half + 2, 7); sg.addColorStop(0, 'rgba(190,230,255,0.95)'); sg.addColorStop(1, 'rgba(120,200,255,0)');
      ctx.fillStyle = sg; ctx.fillRect(bx - 6, cy - half - 6, 16, 16);
      ctx.fillStyle = 'rgba(255,214,120,0.95)';
      for (var l = x - rim + 2; l < x + w + rim; l += 9) { ctx.fillRect(l, y - rim + 2.5, 1.2, 1.2); ctx.fillRect(l, y + h + rim - 3.5, 1.2, 1.2); }
    },
    // Учебные плацы и полигоны: прямоугольники утоптанной земли с разметкой.
    grounds: function (ctx, W, H, rnd, D, P) {
      for (var i = 0; i < 3; i++) {
        var c = pick(rnd, W, H, 0.1), w = 34 + rnd() * 40, h = 20 + rnd() * 22;
        ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate((rnd() - 0.5) * 0.4);
        ctx.fillStyle = rgba(mix(P.avg, [170, 150, 120], 0.45), 0.9); ctx.fillRect(-w / 2, -h / 2, w, h);
        ctx.strokeStyle = 'rgba(240,236,220,0.6)'; ctx.lineWidth = 1; ctx.strokeRect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4);
        if (i === 0) { ctx.beginPath(); ctx.arc(0, 0, h * 0.25, 0, TAU); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -h / 2 + 2); ctx.lineTo(0, h / 2 - 2); ctx.stroke(); }
        else for (var r = -w / 2 + 6; r < w / 2 - 4; r += 6) { ctx.fillStyle = 'rgba(40,36,30,0.6)'; ctx.fillRect(r, -h / 4, 2, h / 2); }
        ctx.restore();
      }
    },
    pads: function (ctx, W, H, rnd) {
      for (var i = 0; i < 4; i++) {
        var c = pick(rnd, W, H, 0.1), r = 6 + rnd() * 5;
        ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.arc(c[0] + 2, c[1] + 2, r, 0, TAU); ctx.fill();
        ctx.fillStyle = '#3e434c'; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,214,120,0.85)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.arc(c[0], c[1], r * 0.7, 0, TAU); ctx.stroke();
        for (var k = 0; k < 6; k++) { var a = k / 6 * TAU; ctx.fillStyle = 'rgba(120,220,255,0.9)'; ctx.fillRect(c[0] + Math.cos(a) * r - 0.5, c[1] + Math.sin(a) * r - 0.5, 1.2, 1.2); }
      }
    },
    domes: function (ctx, W, H, rnd, D, P) {
      var c0 = pick(rnd, W, H, 0.2), list = [];
      for (var i = 0; i < 6; i++) list.push([c0[0] + (rnd() - 0.5) * 70, c0[1] + (rnd() - 0.5) * 46, 4 + rnd() * 9]);
      ctx.strokeStyle = 'rgba(200,210,220,0.7)'; ctx.lineWidth = 1.5;
      list.forEach(function (a, i) { if (i) { ctx.beginPath(); ctx.moveTo(list[0][0], list[0][1]); ctx.lineTo(a[0], a[1]); ctx.stroke(); } });
      list.forEach(function (a) {
        ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.arc(a[0] + a[2] * 0.4, a[1] + a[2] * 0.4, a[2], 0, TAU); ctx.fill();
        var g = ctx.createRadialGradient(a[0] - a[2] * 0.4, a[1] - a[2] * 0.4, 0, a[0], a[1], a[2]);
        g.addColorStop(0, 'rgba(240,250,255,1)'); g.addColorStop(0.5, P.type === 'ocean' ? 'rgba(150,200,220,1)' : 'rgba(190,190,185,1)'); g.addColorStop(1, 'rgba(90,100,110,1)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(a[0], a[1], a[2], 0, TAU); ctx.fill();
      });
    },
    stilts: function (ctx, W, H, rnd) {
      for (var i = 0; i < 3; i++) {
        var c = pick(rnd, W, H, 0.15), n = 3 + Math.floor(rnd() * 3);
        for (var a = 0; a < n; a++) for (var b = 0; b < 2; b++) {
          var x = c[0] + a * 15, y = c[1] + b * 15;
          ctx.fillStyle = 'rgba(0,10,20,0.45)'; ctx.beginPath(); ctx.ellipse(x + 8, y + 8, 7, 4, 0, 0, TAU); ctx.fill();
          var g = ctx.createRadialGradient(x - 2, y - 2, 0, x, y, 7); g.addColorStop(0, '#f2f6fa'); g.addColorStop(1, '#8a98a6');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 6.5, 0, TAU); ctx.fill();
          ctx.fillStyle = 'rgba(255,220,150,0.9)'; ctx.fillRect(x - 0.5, y + 3, 1.2, 1.2);
        }
        ctx.fillStyle = '#9aa6b2'; ctx.fillRect(c[0], c[1] + 6.5, (n - 1) * 15, 1.6);
      }
    },
    industry: function (ctx, W, H, rnd, D, P) {
      var c = pick(rnd, W, H, 0.15);
      for (var i = 0; i < 9; i++) {
        var x = c[0] + (rnd() - 0.5) * 70, y = c[1] + (rnd() - 0.5) * 40, w = 8 + rnd() * 16, h = 6 + rnd() * 10;
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(x + 3, y + 3, w, h);
        ctx.fillStyle = rgba(mix([96, 92, 88], P.avg, 0.2), 1); ctx.fillRect(x, y, w, h);
        ctx.fillStyle = 'rgba(0,0,0,0.25)'; for (var s = 2; s < w; s += 3) ctx.fillRect(x + s, y, 1, h);
        if (rnd() < 0.6) {
          var cx = x + w * 0.7, cy = y + h * 0.3;
          ctx.fillStyle = '#4a4440'; ctx.beginPath(); ctx.arc(cx, cy, 2, 0, TAU); ctx.fill();
          var g = ctx.createRadialGradient(cx + 6, cy - 4, 0, cx + 6, cy - 4, 12); g.addColorStop(0, 'rgba(150,140,130,0.55)'); g.addColorStop(1, 'rgba(150,140,130,0)');
          ctx.fillStyle = g; ctx.fillRect(cx - 8, cy - 18, 28, 28);
          ctx.fillStyle = 'rgba(255,140,60,0.9)'; ctx.fillRect(cx - 0.5, cy - 0.5, 1, 1);
        }
      }
    },
    bunkers: function (ctx, W, H, rnd) {
      var pts = [];
      for (var i = 0; i < 6; i++) {
        var c = pick(rnd, W, H, 0.12), w = 11 + rnd() * 10, h = 7 + rnd() * 6; pts.push([c[0] + w / 2, c[1] + h / 2]);
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(c[0] + 3, c[1] + 3, w, h);
        ctx.fillStyle = '#626a66'; ctx.fillRect(c[0], c[1], w, h); ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fillRect(c[0], c[1], w, 1.5);
        ctx.fillStyle = '#7a827c'; ctx.fillRect(c[0] + 2, c[1] + 2, w - 4, h - 4);
        ctx.fillStyle = 'rgba(10,12,14,0.85)'; ctx.fillRect(c[0] + 2, c[1] + h - 3, w - 4, 1.2);
        ctx.fillStyle = 'rgba(255,80,60,0.9)'; ctx.fillRect(c[0] + w - 3, c[1] + 2, 1.2, 1.2);
      }
      ctx.strokeStyle = 'rgba(30,28,24,0.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke();
    },
    junk: function (ctx, W, H, rnd) {
      for (var i = 0; i < 6; i++) {
        var c = pick(rnd, W, H, 0.1);
        for (var k = 0; k < 24; k++) {
          var x = c[0] + (rnd() - 0.5) * 30, y = c[1] + (rnd() - 0.5) * 20, s = 1 + rnd() * 4, t = rnd();
          ctx.fillStyle = t < 0.3 ? '#7a4a2a' : t < 0.6 ? '#8c9096' : t < 0.8 ? '#5a5e64' : '#a86a3a';
          ctx.save(); ctx.translate(x, y); ctx.rotate(rnd() * TAU); ctx.fillRect(-s, -s * 0.5, s * 2, s); ctx.restore();
        }
      }
    },
    bridges: function (ctx, W, H, rnd, D, P) {
      var s = P.spires || [];
      ctx.strokeStyle = 'rgba(220,200,160,0.9)'; ctx.lineWidth = 1.2;
      for (var i = 0; i + 1 < s.length; i += 2) {
        var a = s[i], b = s[i + 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > W * 0.35) continue;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.fillStyle = '#d8cbb0'; ctx.fillRect((a[0] + b[0]) / 2 - 3, (a[1] + b[1]) / 2 - 2, 6, 4);
        ctx.fillStyle = 'rgba(255,210,140,0.9)'; ctx.fillRect((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 1, 1);
      }
    },
    floatcity: function (ctx, W, H, rnd) {
      var c = [W * (0.35 + rnd() * 0.3), H * (0.35 + rnd() * 0.3)], r = Math.min(W, H) * 0.22;
      ctx.fillStyle = 'rgba(60,40,30,0.35)'; ctx.beginPath(); ctx.ellipse(c[0] + 14, c[1] + 16, r, r * 0.9, 0, 0, TAU); ctx.fill();
      var g = ctx.createRadialGradient(c[0] - r * 0.3, c[1] - r * 0.3, 0, c[0], c[1], r); g.addColorStop(0, '#f2ece0'); g.addColorStop(1, '#a09482');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(90,80,70,0.6)'; ctx.lineWidth = 1;
      for (var k = 0; k < 16; k++) { var a = k / 16 * TAU; ctx.beginPath(); ctx.moveTo(c[0] + Math.cos(a) * r * 0.25, c[1] + Math.sin(a) * r * 0.25); ctx.lineTo(c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r); ctx.stroke(); }
      for (var q = 1; q < 4; q++) { ctx.beginPath(); ctx.arc(c[0], c[1], r * q / 4, 0, TAU); ctx.stroke(); }
      for (var l = 0; l < 40; l++) { var b = rnd() * TAU, rr = rnd() * r; ctx.fillStyle = 'rgba(255,210,140,0.8)'; ctx.fillRect(c[0] + Math.cos(b) * rr, c[1] + Math.sin(b) * rr, 1, 1); }
    },
    lava: function (ctx, W, H, rnd, D, P) {
      var pts = wiggle(W, H, rnd, D, 5.5);
      if (P && P.meta) P.meta.lava.push(pts.map(function (q) { return [q[0] / W, q[1] / H]; }));
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.globalCompositeOperation = 'lighter';
      [[12, 'rgba(255,80,20,0.18)'], [6, 'rgba(255,110,30,0.55)'], [2.5, 'rgba(255,220,120,0.95)']].forEach(function (s) { ctx.strokeStyle = s[1]; ctx.lineWidth = s[0]; strokePts(ctx, pts); });
      for (var i = 0; i < 10; i++) {
        var p = pts[Math.floor(rnd() * pts.length)], a = rnd() * TAU, l = 10 + rnd() * 26;
        ctx.strokeStyle = 'rgba(255,120,40,0.6)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    },
    glow: function (ctx, W, H, rnd, D, P) {
      var cs = P.type === 'dark' ? [[180, 90, 255], [90, 255, 200]] : [[90, 255, 210], [255, 120, 220]];
      ctx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < 80; i++) { var c = pick(rnd, W, H, 0), col = cs[i % 2], r = 1 + rnd() * 3, g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r * 3); g.addColorStop(0, rgba(col, 0.8)); g.addColorStop(1, rgba(col, 0)); ctx.fillStyle = g; ctx.fillRect(c[0] - r * 3, c[1] - r * 3, r * 6, r * 6); }
      ctx.globalCompositeOperation = 'source-over';
    },
    neon: function (ctx, W, H, rnd) {
      var cs = ['rgba(255,60,200,0.9)', 'rgba(60,220,255,0.9)', 'rgba(180,90,255,0.9)', 'rgba(255,200,60,0.9)'];
      ctx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < 140; i++) { ctx.fillStyle = cs[i % cs.length]; var c = pick(rnd, W, H, 0); ctx.fillRect(c[0], c[1], 1 + rnd() * 3, 1); }
      ctx.globalCompositeOperation = 'source-over';
    },
    storms: function (ctx, W, H, rnd) {
      for (var i = 0; i < 3; i++) {
        var c = pick(rnd, W, H, 0.15), r = 14 + rnd() * 20;
        ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2;
        for (var k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(c[0], c[1], r * (0.3 + k * 0.22), k, k + 4.2); ctx.stroke(); }
      }
    },
    smog: function (ctx, W, H, rnd) {
      ctx.fillStyle = 'rgba(120,100,70,0.16)'; ctx.fillRect(0, 0, W, H);
      for (var i = 0; i < 14; i++) { var c = pick(rnd, W, H, 0), r = 20 + rnd() * 40, g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r); g.addColorStop(0, 'rgba(110,95,70,0.25)'); g.addColorStop(1, 'rgba(110,95,70,0)'); ctx.fillStyle = g; ctx.fillRect(c[0] - r, c[1] - r, r * 2, r * 2); }
    },
    mist: function (ctx, W, H, rnd) {
      for (var i = 0; i < 16; i++) { var c = pick(rnd, W, H, 0), r = 18 + rnd() * 40, g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r); g.addColorStop(0, 'rgba(225,235,230,0.22)'); g.addColorStop(1, 'rgba(225,235,230,0)'); ctx.fillStyle = g; ctx.fillRect(c[0] - r, c[1] - r, r * 2, r * 2); }
    },
    rain: function (ctx, W, H, rnd) {
      ctx.strokeStyle = 'rgba(210,228,245,0.3)'; ctx.lineWidth = 0.9;
      for (var i = 0; i < 320; i++) { var x = rnd() * W, y = rnd() * H; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 8); ctx.stroke(); }
    }
  };

  /* Горизонт: что видно за участком. */
  function ridgeLayers(rc, RW, RH, D, P, layers, opt) {
    opt = opt || {};
    var avg = P.avg, rimg = rc.createImageData(RW, RH), rd = rimg.data, hz = mix(avg, [190, 200, 220], 0.35);
    layers.forEach(function (L) {
      var tops = new Float32Array(RW + 1);
      for (var px = 0; px <= RW; px++) {
        var hh = D.fbm(px * L[1] + L[3], L[3] * 1.7, 0.37, 5) * 1.6 - 0.45 + D.ridged(px * L[1] * 0.7 + L[3], 1.1, L[3], 3) * (opt.sharp || 0.35);
        if (opt.mesa) hh = Math.min(hh, 0.55 + D.noise(px * 0.004, L[3], 1) * 0.25) > 0.42 ? Math.min(hh, 0.62) + 0.2 : hh * 0.4;
        var u = px / RW, fade = Math.min(1, u / 0.14, (1 - u) / 0.14);
        tops[px] = RH * (1 - Math.max(0.05, Math.min(0.97, hh * L[0])) * (0.3 + 0.7 * fade));
      }
      for (var x2 = 0; x2 < RW; x2++) {
        var slope = (tops[Math.max(0, x2 - 3)] - tops[Math.min(RW, x2 + 3)]) / 6, t0 = tops[x2];
        for (var y2 = Math.max(0, Math.floor(t0)); y2 < RH; y2++) {
          var depth = (y2 - t0) / Math.max(1, RH - t0);
          var rock = (D.fbm((x2 + 1) * 0.06, y2 * 0.06, L[3], 4) - D.fbm((x2 - 1) * 0.06, y2 * 0.06, L[3], 4)) * 9;
          var sl = slope * (1 - depth) + rock * (0.4 + depth * 0.6), grain = D.noise(x2 * 0.45, y2 * 0.45, L[3]) - 0.5;
          var lit = 0.98 - sl * 0.7 + grain * 0.16 - depth * 0.42 + (opt.mesa ? Math.sin(y2 * 0.9) * 0.05 : 0);
          var q4 = (y2 * RW + x2) * 4, haze = L[2] * 0.4 + depth * 0.05, base = avg;
          if (opt.snow && depth < 0.3 + grain * 0.2) base = mix(avg, [245, 248, 255], 0.75 * (1 - depth / 0.35));
          for (var c2 = 0; c2 < 3; c2++) {
            var v2 = base[c2] * Math.max(0.25, Math.min(1.5, lit));
            v2 = v2 * (1 - haze) + hz[c2] * haze;
            rd[q4 + c2] = v2 > 255 ? 255 : v2;
          }
          rd[q4 + 3] = y2 - t0 < 1 ? 150 : 255;
        }
      }
    });
    rc.putImageData(rimg, 0, 0);
  }
  function hazeBand(rc, RW, RH, avg, a) {
    var hz = rc.createLinearGradient(0, RH, 0, RH * 0.4);
    hz.addColorStop(0, rgba(mix(avg, [255, 255, 255], 0.35), a || 0.4)); hz.addColorStop(0.6, rgba(mix(avg, [255, 255, 255], 0.2), (a || 0.4) * 0.3)); hz.addColorStop(1, rgba(avg, 0));
    rc.fillStyle = hz; rc.fillRect(0, 0, RW, RH);
  }
  function fadeSides(rc, RW, RH) {
    var side = rc.createLinearGradient(0, 0, RW, 0);
    side.addColorStop(0, 'rgba(0,0,0,0)'); side.addColorStop(0.14, 'rgba(0,0,0,1)'); side.addColorStop(0.86, 'rgba(0,0,0,1)'); side.addColorStop(1, 'rgba(0,0,0,0)');
    rc.globalCompositeOperation = 'destination-in'; rc.fillStyle = side; rc.fillRect(0, 0, RW, RH); rc.globalCompositeOperation = 'source-over';
  }
  function silhouettes(rc, RW, RH, rnd, n, draw) {
    for (var i = 0; i < n; i++) { var x = RW * (0.08 + 0.84 * (i + rnd()) / n), s = 0.4 + rnd() * 0.6; draw(x, s, i); }
  }
  var HORIZON = {
    mtn: function (rc, RW, RH, rnd, D, P) { var k = 0.8 + (P.seed % 5) * 0.08; ridgeLayers(rc, RW, RH, D, P, [[0.85 * k, 0.007, 0.5, 3.1], [0.55 * k, 0.013, 0, 7.3]]); },
    snowmtn: function (rc, RW, RH, rnd, D, P) { ridgeLayers(rc, RW, RH, D, P, [[1, 0.006, 0.45, 3.1], [0.6, 0.012, 0, 7.3]], {snow: true, sharp: 0.6}); },
    hills: function (rc, RW, RH, rnd, D, P) { ridgeLayers(rc, RW, RH, D, P, [[0.5, 0.005, 0.5, 2.1], [0.32, 0.009, 0.1, 5.3]], {sharp: 0.1}); },
    mesa: function (rc, RW, RH, rnd, D, P) { ridgeLayers(rc, RW, RH, D, P, [[0.62, 0.006, 0.45, 4.1], [0.4, 0.01, 0, 8.3]], {mesa: true}); },
    flat: function (rc, RW, RH, rnd, D, P) { hazeBand(rc, RW, RH, P.avg, 0.3); fadeSides(rc, RW, RH); },
    none: function () {},
    sea: function (rc, RW, RH, rnd, D, P) {
      hazeBand(rc, RW, RH, P.avg, 0.4);
      for (var i = 0; i < 3; i++) { var x = RW * (0.15 + rnd() * 0.7), w = 10 + rnd() * 30; rc.fillStyle = rgba(mix(P.avg, [40, 60, 50], 0.4), 0.7); rc.beginPath(); rc.ellipse(x, RH - 1, w, 3 + rnd() * 5, 0, Math.PI, TAU); rc.fill(); }
      fadeSides(rc, RW, RH);
    },
    cloud: function (rc, RW, RH, rnd, D, P) {
      for (var i = 0; i < 26; i++) { var x = RW * (0.06 + rnd() * 0.88), r = 6 + rnd() * 16, y = RH - r * 0.4 - rnd() * RH * 0.3; var g = rc.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r); g.addColorStop(0, rgba(mix(P.avg, [255, 255, 255], 0.6), 0.95)); g.addColorStop(1, rgba(mix(P.avg, [255, 255, 255], 0.2), 0)); rc.fillStyle = g; rc.beginPath(); rc.arc(x, y, r, 0, TAU); rc.fill(); }
      fadeSides(rc, RW, RH);
    },
    towers: function (rc, RW, RH, rnd, D, P) { paintSkyline(rc, RW, RH, rnd, P.avg); },
    industry: function (rc, RW, RH, rnd, D, P) {
      silhouettes(rc, RW, RH, rnd, 16, function (x, s) {
        var w = 10 + s * 18, h = RH * (0.15 + s * 0.3); rc.fillStyle = rgba(mix([50, 48, 46], P.avg, 0.15), 1); rc.fillRect(x - w / 2, RH - h, w, h);
        if (s > 0.6) { rc.fillRect(x + w * 0.2, RH - h - RH * 0.35, 3, RH * 0.35); var g = rc.createRadialGradient(x + w * 0.2 + 8, RH - h - RH * 0.45, 0, x + w * 0.2 + 8, RH - h - RH * 0.45, 16); g.addColorStop(0, 'rgba(140,130,120,0.5)'); g.addColorStop(1, 'rgba(140,130,120,0)'); rc.fillStyle = g; rc.fillRect(x - 10, 0, 40, RH); }
        rc.fillStyle = 'rgba(255,170,80,0.9)'; rc.fillRect(x - w / 2 + 2, RH - h + 3, 1, 1);
      });
      fadeSides(rc, RW, RH);
    },
    volcano: function (rc, RW, RH, rnd, D, P) {
      HORIZON.hills(rc, RW, RH, rnd, D, P);
      var x = RW * (0.3 + rnd() * 0.4), w = RW * 0.22, top = RH * 0.12;
      var vg = rc.createLinearGradient(x - w, 0, x + w, 0);
      vg.addColorStop(0, rgba(mix(P.avg, [30, 20, 18], 0.55), 1)); vg.addColorStop(0.45, rgba(mix(P.avg, [120, 90, 70], 0.35), 1)); vg.addColorStop(1, rgba(mix(P.avg, [10, 6, 6], 0.75), 1));
      rc.fillStyle = vg; rc.beginPath(); rc.moveTo(x - w, RH); rc.quadraticCurveTo(x - w * 0.35, RH * 0.55, x - w * 0.12, top); rc.lineTo(x + w * 0.12, top); rc.quadraticCurveTo(x + w * 0.35, RH * 0.55, x + w, RH); rc.closePath(); rc.fill();
      rc.strokeStyle = 'rgba(0,0,0,0.3)'; rc.lineWidth = 1;
      for (var rb = -3; rb <= 3; rb++) { rc.beginPath(); rc.moveTo(x + rb * w * 0.03, top + 2); rc.quadraticCurveTo(x + rb * w * 0.12, RH * 0.6, x + rb * w * 0.28 + (rnd() - 0.5) * 6, RH); rc.stroke(); }
      var g = rc.createRadialGradient(x, top, 0, x, top, 18); g.addColorStop(0, 'rgba(255,200,90,0.95)'); g.addColorStop(1, 'rgba(255,80,20,0)'); rc.globalCompositeOperation = 'lighter'; rc.fillStyle = g; rc.fillRect(x - 20, top - 20, 40, 40); rc.globalCompositeOperation = 'source-over';
      rc.strokeStyle = 'rgba(255,120,40,0.8)'; rc.lineWidth = 1.5; rc.beginPath(); rc.moveTo(x, top); rc.lineTo(x + w * 0.2, RH * 0.6); rc.lineTo(x + w * 0.1, RH); rc.stroke();
      var sm = rc.createRadialGradient(x + 10, 0, 0, x + 10, 0, 30); sm.addColorStop(0, 'rgba(90,80,80,0.6)'); sm.addColorStop(1, 'rgba(90,80,80,0)'); rc.fillStyle = sm; rc.fillRect(x - 30, -10, 80, 40);
    },
    spires: function (rc, RW, RH, rnd, D, P) {
      HORIZON.hills(rc, RW, RH, rnd, D, P);
      silhouettes(rc, RW, RH, rnd, 14, function (x, s) {
        var h = RH * (0.35 + s * 0.6), w = 6 + s * 12, g = rc.createLinearGradient(x - w, 0, x + w, 0);
        g.addColorStop(0, rgba(mix(P.avg, [255, 240, 220], 0.2), 1)); g.addColorStop(1, rgba(mix(P.avg, [0, 0, 0], 0.4), 1));
        rc.fillStyle = g; rc.beginPath(); rc.moveTo(x - w, RH); rc.quadraticCurveTo(x - w * 0.6, RH - h * 0.5, x - w * 0.2, RH - h); rc.quadraticCurveTo(x, RH - h * 1.04, x + w * 0.25, RH - h * 0.98); rc.quadraticCurveTo(x + w * 0.6, RH - h * 0.5, x + w, RH); rc.closePath(); rc.fill();
        rc.fillStyle = 'rgba(0,0,0,0.35)'; for (var hl = 0; hl < 3; hl++) rc.fillRect(x - w * 0.15 + (rnd() - 0.5) * w * 0.5, RH - h * (0.3 + rnd() * 0.5), 1.5, 2);
      });
    },
    cliffs: function (rc, RW, RH, rnd, D, P) {
      silhouettes(rc, RW, RH, rnd, 12, function (x, s) {
        var w = 18 + s * 30, h = RH * (0.2 + s * 0.55), g = rc.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
        g.addColorStop(0, rgba(mix(P.avg, [255, 255, 255], 0.5), 1)); g.addColorStop(1, rgba(mix(P.avg, [60, 90, 140], 0.45), 1));
        rc.fillStyle = g; rc.fillRect(x - w / 2, RH - h, w, h);
        rc.fillStyle = 'rgba(255,255,255,0.85)'; rc.fillRect(x - w / 2, RH - h, w, 2);
      });
      fadeSides(rc, RW, RH);
    },
    domes: function (rc, RW, RH, rnd, D, P) {
      HORIZON.hills(rc, RW, RH, rnd, D, P);
      silhouettes(rc, RW, RH, rnd, 7, function (x, s) { var r = 8 + s * 22, g = rc.createRadialGradient(x - r * 0.3, RH - r * 0.6, 0, x, RH, r); g.addColorStop(0, 'rgba(240,248,255,0.95)'); g.addColorStop(1, 'rgba(120,135,150,0.95)'); rc.fillStyle = g; rc.beginPath(); rc.arc(x, RH, r, Math.PI, TAU); rc.fill(); });
    },
    bigtrees: function (rc, RW, RH, rnd, D, P) {
      HORIZON.hills(rc, RW, RH, rnd, D, P);
      silhouettes(rc, RW, RH, rnd, 9, function (x, s) {
        var h = RH * (0.5 + s * 0.5), w = 2 + s * 4; rc.fillStyle = 'rgba(60,44,30,1)'; rc.fillRect(x - w / 2, RH - h * 0.7, w, h * 0.7);
        for (var k = 0; k < 5; k++) { var cx = x + (rnd() - 0.5) * w * 6, cy = RH - h * (0.6 + rnd() * 0.4), r = 5 + s * 9; rc.fillStyle = rgba(mix([30, 70, 34], P.avg, 0.2 + rnd() * 0.2), 1); rc.beginPath(); rc.arc(cx, cy, r, 0, TAU); rc.fill(); }
      });
    },
    fungi: function (rc, RW, RH, rnd, D, P) {
      HORIZON.hills(rc, RW, RH, rnd, D, P);
      var caps = [[255, 140, 60], [200, 90, 220], [60, 220, 200], [255, 90, 140]];
      silhouettes(rc, RW, RH, rnd, 8, function (x, s, i) {
        var h = RH * (0.3 + s * 0.45), w = 26 + s * 36, col = caps[i % caps.length], st = rc.createLinearGradient(x - 4, 0, x + 4, 0);
        st.addColorStop(0, '#efe6cc'); st.addColorStop(1, '#8c8470'); rc.fillStyle = st; rc.beginPath(); rc.moveTo(x - 3 - s * 3, RH); rc.lineTo(x - 2, RH - h); rc.lineTo(x + 2, RH - h); rc.lineTo(x + 3 + s * 3, RH); rc.closePath(); rc.fill();
        var g = rc.createRadialGradient(x - w * 0.15, RH - h - w * 0.2, 0, x, RH - h, w / 2);
        g.addColorStop(0, rgba(mix(col, [255, 255, 255], 0.45), 1)); g.addColorStop(1, rgba(mix(col, [0, 0, 0], 0.3), 1));
        rc.fillStyle = g; rc.beginPath(); rc.ellipse(x, RH - h, w / 2, w / 3.2, 0, Math.PI, TAU); rc.fill();
        rc.fillStyle = rgba(mix(col, [0, 0, 0], 0.5), 0.9); rc.beginPath(); rc.ellipse(x, RH - h, w / 2, w / 14, 0, 0, Math.PI); rc.fill();
      });
    },
    crystal: function (rc, RW, RH, rnd, D, P) {
      HORIZON.hills(rc, RW, RH, rnd, D, P);
      var col = P.type === 'ice' ? [180, 230, 255] : [120, 255, 240];
      silhouettes(rc, RW, RH, rnd, 18, function (x, s) { var h = RH * (0.3 + s * 0.65), w = 3 + s * 6, lean = (rnd() - 0.5) * w * 2; rc.fillStyle = rgba(mix(col, [0, 0, 0], 0.25 + rnd() * 0.25), 0.95); rc.beginPath(); rc.moveTo(x - w, RH); rc.lineTo(x + lean, RH - h); rc.lineTo(x + w, RH); rc.closePath(); rc.fill(); rc.strokeStyle = rgba(mix(col, [255, 255, 255], 0.5), 0.8); rc.lineWidth = 0.8; rc.beginPath(); rc.moveTo(x, RH); rc.lineTo(x + lean, RH - h); rc.stroke(); });
    }
  };
  /* Городской мир сверху: кварталы, разделённые улицами-каньонами, в кварталах — здания разной высоты (у высоких —
     длинные тени вправо-вниз, уступы и посадочные площадки на крышах), по главным улицам — потоки огней транспорта. */
  function paintCity(ctx, W, H, rnd, D, look, st) {
    var hue = look.hue || 0;
    st = st || {};
    var street = [10, 12, 20], tones = st.tones || [[104, 106, 114], [124, 120, 112], [86, 92, 108], [146, 140, 128], [72, 76, 90], [116, 124, 138]];
    var minB = st.block || 26, maxDep = st.dep || 7, tallK = st.tall || 1;
    if (hue) tones = tones.map(function (t) { return shiftHue(t, hue); });
    ctx.fillStyle = rgba(street, 1); ctx.fillRect(0, 0, W, H);
    var blocks = [], mains = [];
    (function split(x, y, w, h, dep) {
      if (dep >= maxDep || (w < minB && h < minB)) { blocks.push([x, y, w, h]); return; }
      var vert = w > h * 1.2 ? true : h > w * 1.2 ? false : rnd() < 0.5, t = 0.32 + rnd() * 0.36, gap = dep < 2 ? 5 : dep < 4 ? 3 : 1.5;
      if (vert) {
        var a = Math.round(w * t);
        if (dep < 2) mains.push([x + a, y, 0, h]);
        split(x, y, a - gap / 2, h, dep + 1); split(x + a + gap / 2, y, w - a - gap / 2, h, dep + 1);
      } else {
        var b = Math.round(h * t);
        if (dep < 2) mains.push([x, y + b, w, 0]);
        split(x, y, w, b - gap / 2, dep + 1); split(x, y + b + gap / 2, w, h - b - gap / 2, dep + 1);
      }
    })(2, 2, W - 4, H - 4, 0);
    // Здания: каждый квартал делится ещё на 1–4 дома.
    var bld = [];
    blocks.forEach(function (bk) {
      var n = bk[2] > 14 && bk[3] > 14 ? 1 + Math.floor(rnd() * 4) : 1, cols2 = n > 2 ? 2 : n, rows2 = n > 2 ? 2 : 1;
      for (var cx = 0; cx < cols2; cx++) for (var cy = 0; cy < rows2; cy++) {
        var w = bk[2] / cols2, h = bk[3] / rows2, x = bk[0] + cx * w, y = bk[1] + cy * h;
        var center = 1 - Math.hypot((x + w / 2) / W - 0.5, (y + h / 2) / H - 0.45) * 1.2;
        var tall = (Math.pow(rnd(), 2.2) * (0.6 + center * 0.8) + D.noise(x * 0.02, y * 0.02, 5) * 0.25) * tallK;
        bld.push({x: x + 0.8, y: y + 0.8, w: w - 1.6, h: h - 1.6, t: tall, c: tones[Math.floor(rnd() * tones.length)], pad: rnd() < 0.12, step: rnd() < 0.5});
      }
    });
    bld.sort(function (a, b) { return a.t - b.t; });
    bld.forEach(function (b) {
      if (b.w < 2 || b.h < 2) return;
      var s = b.t * 24;
      // Тень от здания (свет слева сверху).
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath(); ctx.moveTo(b.x + b.w, b.y); ctx.lineTo(b.x + b.w + s, b.y + s); ctx.lineTo(b.x + b.w + s, b.y + b.h + s); ctx.lineTo(b.x + s, b.y + b.h + s); ctx.lineTo(b.x, b.y + b.h); ctx.closePath(); ctx.fill();
      var lit = 0.72 + b.t * 0.45, col = [b.c[0] * lit, b.c[1] * lit, b.c[2] * lit];
      ctx.fillStyle = rgba(col, 1); ctx.fillRect(b.x, b.y, b.w, b.h);
      // Освещённый край сверху-слева и тёмный снизу-справа.
      ctx.fillStyle = rgba(mix(col, [255, 255, 255], 0.35), 0.9); ctx.fillRect(b.x, b.y, b.w, 1); ctx.fillRect(b.x, b.y, 1, b.h);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(b.x, b.y + b.h - 1, b.w, 1); ctx.fillRect(b.x + b.w - 1, b.y, 1, b.h);
      // Уступ на крыше высоких зданий.
      if (b.step && b.t > 0.35 && b.w > 8 && b.h > 8) {
        var iw = b.w * 0.55, ih = b.h * 0.55, ix = b.x + (b.w - iw) * 0.35, iy = b.y + (b.h - ih) * 0.35;
        ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(ix + 2, iy + 2, iw, ih);
        ctx.fillStyle = rgba(mix(col, [255, 255, 255], 0.18), 1); ctx.fillRect(ix, iy, iw, ih);
      }
      // Посадочная площадка: круг с кольцом и огоньками.
      if (b.pad && b.w > 12 && b.h > 12) {
        var r = Math.min(b.w, b.h) * 0.32, px = b.x + b.w / 2, py = b.y + b.h / 2;
        ctx.fillStyle = 'rgba(40,44,54,0.95)'; ctx.beginPath(); ctx.arc(px, py, r, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,214,140,0.75)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(px, py, r * 0.72, 0, TAU); ctx.stroke();
      }
      // Мелочь на крышах: блоки, антенны.
      for (var v = 0; v < Math.floor(b.w * b.h / 160); v++) {
        var vw = 1.5 + rnd() * 3, vh = 1.5 + rnd() * 3, vx = b.x + 1 + rnd() * Math.max(0, b.w - vw - 2), vy = b.y + 1 + rnd() * Math.max(0, b.h - vh - 2);
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(vx + 1, vy + 1, vw, vh);
        ctx.fillStyle = rgba(mix(col, [255, 255, 255], 0.12 + rnd() * 0.2), 1); ctx.fillRect(vx, vy, vw, vh);
      }
      // Окна-огоньки на крышах.
      var lights = Math.floor(b.w * b.h / 45);
      for (var l = 0; l < lights; l++) {
        ctx.fillStyle = rnd() < 0.7 ? 'rgba(255,206,130,0.55)' : 'rgba(150,220,255,0.5)';
        ctx.fillRect(b.x + 1 + rnd() * (b.w - 2), b.y + 1 + rnd() * (b.h - 2), 1, 1);
      }
    });
    // Потоки транспорта по главным улицам.
    mains.forEach(function (m) {
      var len = m[2] || m[3], n = Math.floor(len / 3);
      for (var i = 0; i < n; i++) {
        if (rnd() < 0.35) continue;
        var t = i * 3 + rnd() * 2, side = rnd() < 0.5 ? -1.6 : 1.6;
        ctx.fillStyle = side < 0 ? 'rgba(255,236,190,0.9)' : 'rgba(255,120,90,0.85)';
        if (m[2]) ctx.fillRect(m[0] + t, m[1] + side - 0.5, 1.4, 1); else ctx.fillRect(m[0] + side - 0.5, m[1] + t, 1, 1.4);
      }
    });
    return [128, 128, 132];
  }
  /* Силуэты небоскрёбов на горизонте городского мира: три слоя (дальний — в дымке), шпили, светящиеся окна. */
  function paintSkyline(rc, RW, RH, rnd, avg) {
    [[0.98, 0.6, 0.62, 10], [0.74, 0.3, 0.85, 14], [0.46, 0.04, 1, 20]].forEach(function (L, li) {
      var x = -rnd() * 10;
      while (x < RW) {
        var w = 4 + rnd() * L[3], u = (x + w / 2) / RW, fade = Math.max(0.15, Math.min(1, u / 0.12, (1 - u) / 0.12));
        var h = RH * L[0] * (0.25 + Math.pow(rnd(), 1.6) * 0.75) * fade, top = RH - h;
        var base = mix([40, 46, 60], [150, 165, 195], L[1]), col = mix(base, avg, 0.15);
        var g = rc.createLinearGradient(x, 0, x + w, 0);
        g.addColorStop(0, rgba(mix(col, [255, 255, 255], 0.18), 1)); g.addColorStop(1, rgba(mix(col, [0, 0, 0], 0.25), 1));
        rc.fillStyle = g; rc.fillRect(x, top, w, h);
        // Уступы: башня сужается кверху.
        if (rnd() < 0.45 && w > 6) { var sw = w * (0.45 + rnd() * 0.25), sh2 = h * (0.12 + rnd() * 0.25); rc.fillRect(x + (w - sw) / 2, top - sh2, sw, sh2); top -= sh2; w = sw + (w - sw) / 2; }
        if (rnd() < 0.22 && h > RH * 0.35) {
          rc.beginPath(); rc.moveTo(x + w * 0.2, top); rc.lineTo(x + w * 0.5, top - h * 0.25); rc.lineTo(x + w * 0.8, top); rc.closePath(); rc.fill();
          if (li === 2) { rc.fillStyle = 'rgba(255,90,70,0.9)'; rc.fillRect(x + w * 0.5 - 0.5, top - h * 0.25 - 1, 1.2, 1.2); }
        }
        if (li > 0) {
          for (var wy = top + 2; wy < RH - 1; wy += 3) for (var wx = x + 1; wx < x + w - 1; wx += 2.5) {
            if (rnd() < (li === 2 ? 0.28 : 0.16)) { rc.fillStyle = rnd() < 0.8 ? 'rgba(255,210,140,0.85)' : 'rgba(160,220,255,0.8)'; rc.fillRect(wx, wy, 1, 1); }
          }
        }
        x += w + rnd() * 2;
      }
    });
  }
  /* Флот над планетой (обновление 105): настоящие 3D-модели висят в пространстве, без рамок. Республика — слева, носом
     вправо, КНС — справа, носом влево (друг напротив друга). Строй: крупные сзади, корабли поменьше посередине,
     звенья истребителей впереди. Корабли чуть покачиваются (кадров мало, ~20 в секунду; без движения — если просили
     меньше анимации). groups: [{side, ships: [{spin, img, role}]}]; opts.right — оставить место справа (под станцию). */
  function skyFleet(canvas, groups, opts) {
    opts = opts || {};
    var ctx = ctx2d(canvas);
    var off = {ok: false, draw: function () {}, destroy: function () {}};
    if (!ctx || typeof ctx.drawImage !== 'function') return off;
    var PARK = {rep: Math.PI * 1.75, cis: Math.PI * 1.25}, COL = {rep: [150, 205, 255], cis: [255, 168, 96]};
    var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (f) { return setTimeout(function () { f(Date.now()); }, 50); };
    var caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
    var reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var frame = 0, last = 0, dead = false, t0 = Date.now();
    groups = groups.filter(function (g) { return g.ships.length; }).sort(function (a, b) { return a.side === 'rep' ? -1 : b.side === 'rep' ? 1 : 0; });
    groups.forEach(function (g) {
      g.rows = {big: [], ship: [], small: []};
      g.ships.forEach(function (s) { (g.rows[s.role] || g.rows.ship).push(s); });
    });
    function draw(now) {
      var r = canvas.clientWidth ? {width: canvas.clientWidth, height: canvas.clientHeight} : {width: canvas.width || 300, height: canvas.height || 150};
      var dpr = Math.min(2, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1);
      var W = Math.max(60, Math.round(r.width * dpr)), H = Math.max(40, Math.round(r.height * dpr));
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      var t = ((now || Date.now()) - t0) / 1000, usable = W * (1 - (opts.right || 0)), n = groups.length;
      groups.forEach(function (g, gi) {
        var x0 = n === 1 ? usable * 0.12 : gi === 0 ? 0 : usable * 0.52, x1 = n === 1 ? usable * 0.88 : gi === 0 ? usable * 0.48 : usable;
        drawGroup(g, x0, x1 - x0, W, H, t);
      });
    }
    function drawGroup(g, X, BW, W, H, t) {
      var side = g.side, hd = PARK[side] || PARK.rep, col = COL[side] || COL.rep, dir = side === 'cis' ? -1 : 1;
      var present = ['big', 'ship', 'small'].filter(function (k) { return g.rows[k].length; });
      var ys = present.length === 1 ? [0.5] : present.length === 2 ? [0.36, 0.7] : [0.28, 0.56, 0.8];
      var sizes = {big: 0.34, ship: 0.21, small: 0.055};
      present.forEach(function (k, ri) {
        var list = g.rows[k], n = list.length;
        list.forEach(function (s, i) {
          var rec = shipImage(s.spin ? s.spin.src : s.img);
          if (!rec.ok || !rec.img) { if (rec.img && !rec.hooked) { rec.hooked = 1; rec.img.addEventListener('load', function () { draw(); }); } return; }
          var L = Math.min(sizes[k] * BW, (BW * 0.95) / n * (k === 'small' ? 0.32 : 1));
          if (k !== 'small') L = Math.min(L, H * (k === 'big' ? 0.95 : 0.6));
          // Передние ряды выдвинуты к противнику, крупные — чуть дальше от центра экрана.
          var push = (ri - (present.length - 1) / 2) * BW * 0.08 * dir;
          var cx = X + BW * (n === 1 ? 0.5 : 0.1 + 0.8 * (i + 0.5) / n) + push, cy = H * ys[ri] + (i % 2 ? 1 : -1) * H * 0.04 * (n > 1 ? 1 : 0);
          cy += reduced ? 0 : Math.sin(t * 0.7 + i * 1.9 + ri * 2.3 + (side === 'cis' ? 1 : 0)) * H * 0.012;
          var group = k === 'small' ? [[0, 0], [-1.3, -0.55], [-1.3, 0.55]] : [[0, 0]];
          group.forEach(function (gq) {
            var x = cx + gq[0] * L * dir, y = cy + gq[1] * L * 0.8;
            if (s.spin) {
              var sp = s.spin, nn = sp.n || 24, cols = sp.cols || 6, fi = Math.round(hd / TAU * nn) % nn;
              var cw = L * sp.w / Math.max(sp.len, sp.w * 0.62), ch = cw * sp.h / sp.w;
              var gx = x - Math.cos(hd) * L * 0.5, gy = y + Math.sin(hd) * 0.34 * L * 0.5, gr = Math.max(2, L * 0.1) * (reduced ? 1 : 0.9 + 0.12 * Math.sin(t * 5 + i));
              var glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
              glow.addColorStop(0, rgba([255, 255, 255], 0.6)); glow.addColorStop(0.35, rgba(col, 0.42)); glow.addColorStop(1, rgba(col, 0));
              ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(gx, gy, gr, 0, TAU); ctx.fill();
              ctx.globalCompositeOperation = 'source-over';
              ctx.drawImage(rec.img, (fi % cols) * sp.w, Math.floor(fi / cols) * sp.h, sp.w, sp.h, x - cw / 2, y - ch / 2, cw, ch);
            } else {
              var im = rec.img, h = L * im.naturalHeight / Math.max(1, im.naturalWidth);
              ctx.save(); ctx.translate(x, y); ctx.scale(dir, 1); ctx.drawImage(im, -L / 2, -h / 2, L, h); ctx.restore();
            }
          });
        });
      });
    }
    function tick(now) {
      frame = 0;
      if (dead) return;
      var hidden = (typeof document !== 'undefined' && document.hidden) || !canvas.isConnected || canvas.offsetParent === null;
      if (!hidden && now - last >= 50) { last = now; draw(now); }
      frame = raf(tick);
    }
    draw();
    if (!reduced && groups.length) frame = raf(tick);
    // Убрать — значит и стереть: иначе корабли прошлой планеты остаются на экране у планеты без флота.
    return {ok: true, draw: function () { draw(); }, destroy: function () { dead = true; if (frame) caf(frame); frame = 0; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); }};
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
    if (kindOf(planet) !== 'planet') scene(canvas, planet, {size: size, interactive: false, spin: 0, yaw: 0.1, pitch: 0.25});
    else globe(canvas, texture(planet, size >= 64 ? 128 : 64), {size: size, interactive: false, yaw: (hashStr(String(planet.id)) % 100) / 100, pitch: 0.12});
    var url = '';
    try { url = canvas.toDataURL('image/png'); } catch (_) { url = ''; }
    return (orbs[key] = url);
  }

  return {texture: texture, globe: globe, orb: orb, scene: scene, models: {station: stationModel, wheel: wheelModel, ring: ringModel, rocks: asteroidModel, maw: mawModel, building: buildingModel, yard: yardModel},
    building: building, buildingFoot: BUILD_FOOT, yard: yard, buildingKinds: ARCH_OF, spriteReady: spriteReady, march: marcher, flyby: flyby, galaxyShips: galaxyShips, skyEvent: skyEvent, tileLife: tileLife, lifeKinds: lifeKinds, ground: ground, terrainOf: terrainOf, terrains: TERRAIN, skyFleet: skyFleet, kindOf: kindOf, flyHeading: flyHeading, flyFrame: flyFrame, flyShade: flyShade, kind: kindOf, extras: extrasOf, hash: hashStr, atmosphere: function (type) { return ATMO[type] || '#9fc4ff'; }};
});
