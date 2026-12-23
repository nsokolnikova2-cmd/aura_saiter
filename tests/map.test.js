'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const {JSDOM} = require('jsdom');

function mapPage(hash = '') {
  const html = fs.readFileSync('map.html', 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, {runScripts: 'outside-only', url: 'https://x.test/map.html' + hash, pretendToBeVisual: true});
  const w = dom.window;
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.eval(fs.readFileSync('map-data.js', 'utf8'));
  w.eval(fs.readFileSync('map-lore.js', 'utf8'));
  w.eval(fs.readFileSync('map.js', 'utf8'));
  const d = w.document;
  const planet = id => d.querySelector('.planet[data-id="' + id + '"]');
  const click = node => node.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true}));
  return {w, d, planet, click, api: w.VocGalaxyMap};
}

test('map page: a hidden separate site — noindex, no links to it, only its own scripts plus the shared cloud transport', () => {
  for (const [page, css] of [['map.html', ['map.css']], ['map-cis.html', ['map.css', 'map-cis.css']]]) {
    const html = fs.readFileSync(page, 'utf8');
    assert.match(html, /<meta name="robots" content="noindex,nofollow,noarchive">/, page);
    assert.doesNotMatch(html, /ПРЕДПРОСМОТР/, page + ': no preview badge, the map is open by link');
    const scripts = [...html.matchAll(/<script[^>]*src="([^"?]+)/g)].map(m => m[1]);
    assert.deepEqual(scripts, ['sync-config.js', 'vendor/cloud-sync.js', 'map-data.js', 'map-lore.js', 'map-fleet.js', 'map-planet.js',
      'vendor/image-tools.js', 'vendor/media-storage.js', 'map-cloud.js', 'map.js'], page);
    const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"?]+)/g)].map(m => m[1]);
    assert.deepEqual(styles, css, page + ': only its own styles');
  }
  for (const file of ['map.html', 'map-cis.html', 'map.js', 'map-data.js', 'map-lore.js', 'map-fleet.js', 'map-planet.js', 'map-cloud.js']) {
    const src = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /app\.js|signal-page|cantina\.js|localStorage|fetch\(|voc_room|voc_snapshot|\.send\(/i, file + ' must not touch the main site');
    assert.doesNotMatch(src, /http:\/\/(?!www\.w3\.org)/, file + ' loads nothing over plain http');
  }
  // Карта и 3D-шар ничего не знают об облаке — связь только через map-cloud.js и общий транспорт.
  for (const file of ['map.js', 'map-data.js', 'map-lore.js', 'map-fleet.js', 'map-planet.js']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /cloud-sync|sync-config|supabase|VocCloudSync/i, file);
  }
  assert.match(fs.readFileSync('map-cloud.js', 'utf8'), /client\.galaxy\(/, 'map talks to the database only through voc_galaxy');
  // Обновление 101: главные страницы «Голоса» и «Вестника» ведут на свою версию карты одной ссылкой с отметкой «в разработке».
  // Больше ничего: ни скриптов карты, ни ссылок с других страниц.
  const siteLinks = {'index.html': 'map.html', 'signal.html': 'map-cis.html'};
  for (const file of fs.readdirSync('.').filter(f => /\.(html|js)$/.test(f) && !/^map(-data|-lore|-planet|-cloud|-cis|-fleet)?\.(html|js)$/.test(f))) {
    let src = fs.readFileSync(file, 'utf8');
    if (siteLinks[file]) {
      const link = src.match(/<a [^>]*id="mapLink"[^>]*>[\s\S]*?<\/a>/);
      assert.ok(link, file + ': map link');
      assert.match(link[0], new RegExp('href="' + siteLinks[file].replace('.', '\\.') + '"'), file + ': its own map version');
      assert.match(link[0], /в разработке/i, file + ': marked «в разработке»');
      src = src.replace(link[0], '');
    }
    assert.doesNotMatch(src, /map\.html|map-cis|map-data\.js|map-lore|map\.js|map\.css|map-planet|map-cloud|map-fleet/, file + ' must not link to the map (only the one main-page link)');
  }
  for (const dir of ['vendor']) for (const file of fs.readdirSync(dir)) {
    assert.doesNotMatch(fs.readFileSync(dir + '/' + file, 'utf8'), /map\.html|map-cis/, dir + '/' + file);
  }
});

test('map data: every planet with its own buildings, hyperlanes join real systems; no control, no game numbers, no outside game', () => {
  const ctx = {window: {}};
  const src = fs.readFileSync('map-data.js', 'utf8');
  new Function('window', src)(ctx.window);
  const D = ctx.window.VocGalaxyData;
  assert.equal(D.version, 3);
  assert.equal(Object.keys(D.types).length, 11);
  assert.equal(D.size, 3127);
  assert.doesNotMatch(src, /Republic at War|Empire at War|(^|[^а-яё])мод(а|е|у|ом|ы)?([^а-яё]|$)/i, 'no mention of any game or mod');
  const regions = new Set(D.regions.map(r => r.id));
  const ICONS = 'port city factory shield cantina market farm seacity mine refinery outpost village gas crystal ruins garrison medical shipyard academy dome temple palace clone droid arena hive tree bank lab casino'.split(' ');
  const okBuilding = b => {
    const v = typeof b === 'string' ? D.buildings[b] : b;
    return Array.isArray(v) && v.length === 3 && v[0] && ICONS.includes(v[1]) && v[2];
  };
  for (const k of Object.keys(D.buildings)) assert.ok(okBuilding(k), 'building ' + k);
  for (const t of Object.keys(D.types)) assert.ok(D.typeBuildings[t] && D.typeBuildings[t].every(okBuilding), 'buildings for type ' + t);
  const ids = new Set();
  for (const p of D.planets) {
    assert.ok(!ids.has(p.id), 'duplicate ' + p.id); ids.add(p.id);
    assert.ok(D.types[p.type], p.id + ' type');
    assert.ok(regions.has(p.region), p.id + ' region');
    assert.ok(p.x >= 0 && p.x <= D.size && p.y >= 0 && p.y <= D.size, p.id + ' position');
    assert.ok(p.about, p.id + ' has a description');
    for (const f of ['control', 'faction', 'station', 'slots', 'income', 'capture', 'bonus', 'space', 'nomod', 'en']) assert.equal(p[f], undefined, p.id + ': no ' + f);
    if (p.build) assert.ok(p.build.length && p.build.every(okBuilding), p.id + ' buildings');
  }
  assert.equal(D.planets.length, 131, 'all planets stay on the map (+ Тинель, update 110)');
  assert.ok(D.planets.filter(p => p.build).length >= 80, 'most planets have their own buildings');
  assert.equal(D.routes, undefined); assert.equal(D.factions, undefined);
  for (const name of ['Корусант', 'Джеонозис', 'Камино', 'Мандалор', 'Татуин', 'Набу', 'Кашиик', 'Экзегол', 'Эриаду', 'Ринго Винда']) {
    assert.ok(D.planets.some(p => p.name === name), name);
  }
  const by = Object.fromEntries(D.planets.map(p => [p.id, p]));
  const names = id => by[id].build.map(b => typeof b === 'string' ? D.buildings[b][0] : b[0]).join(' | ');
  assert.match(names('coruscant'), /Сенат/);
  assert.match(names('kamino'), /Типока/);
  assert.match(names('geonosis'), /арена|Арена/);
  // Гиперпути: только между настоящими системами, без повторов.
  const seen = new Set(), linked = new Set();
  assert.equal(D.lanes.length, 129);
  for (const [a, b] of D.lanes) {
    assert.ok(ids.has(a) && ids.has(b) && a !== b, a + '–' + b);
    const k = [a, b].sort().join('|'); assert.ok(!seen.has(k), 'duplicate lane ' + k); seen.add(k);
    linked.add(a); linked.add(b);
  }
  assert.equal(D.planets.filter(p => linked.has(p.id)).length, 108, 'every system of the hyperlane network keeps its lanes');
  assert.equal(D.ticker, undefined, 'no ready-made ticker lines — the ticker shows only news (update 110)');
  assert.equal(D.sides.cis.ticker, undefined);
});

test('map page: HUD look — glowing planets, hyperlanes, minimap, top bar; hover tip, click opens «Данные о системе», filters, search', () => {
  const {w, d, planet, click, api} = mapPage();
  assert.equal(d.querySelectorAll('.planet').length, api.planets.length);
  assert.ok(api.planets.length >= 107);
  assert.equal(d.querySelectorAll('.lane').length, d.querySelectorAll('#miniMap .mini-lanes line').length);
  assert.ok(d.querySelectorAll('.lane').length >= 110, 'hyperlanes are drawn');
  assert.equal(d.querySelectorAll('#miniMap .mini-dots circle').length, api.planets.length, 'every planet on the minimap');
  assert.ok(d.querySelector('#miniMap .mini-view'), 'viewport frame on the minimap');
  assert.ok(planet('coruscant').classList.contains('capital'));
  assert.ok(planet('geonosis').classList.contains('major'));
  assert.ok(!/side-|aura|ctl-rep|ctl-cis|fl-rep|fl-cis/.test(d.querySelector('#galaxy').innerHTML), 'no control marks until an editor sets them');
  // Сводка сверху: неделя, системы, новости, гиперпути — без процентов контроля.
  const stats = d.getElementById('stats').textContent;
  assert.match(stats, /НЕДЕЛЯ/); assert.match(stats, /131/); assert.match(stats, /гиперпутей/);
  assert.doesNotMatch(stats, /РЕП|КНС|%/);
  // Подсказка при наведении.
  api.showTip(api.planets.find(p => p.id === 'eriadu'));
  const tip = d.getElementById('tip');
  assert.equal(tip.hidden, false);
  assert.match(tip.textContent, /Эриаду/); assert.match(tip.textContent, /Промышленная столица/);
  assert.doesNotMatch(tip.textContent, /Особенность|Доход|💰|🏗|★/, 'no game numbers in the tip');
  assert.equal(d.getElementById('miniName').textContent, 'Эриаду');
  api.hideTip();
  assert.equal(tip.hidden, true);

  click(planet('coruscant'));
  const panel = d.getElementById('panel');
  assert.equal(panel.hidden, false);
  assert.match(panel.textContent, /Данные о системе/);
  assert.match(panel.textContent, /Корусант/);
  assert.match(panel.textContent, /Здание Сената/, 'buildings of the planet');
  assert.match(panel.textContent, /Жители: люди/);
  assert.equal(panel.querySelectorAll('.p-build').length, 6);
  assert.ok(panel.querySelector('.p-build svg path'), 'building icons are drawn');
  assert.doesNotMatch(panel.textContent, /Coruscant|Доход|Места для построек|Станция, макс|За захват|Особенность|уровень \d/);
  assert.equal(panel.querySelector('.p-stats'), null);
  assert.match(panel.textContent, /Гиперпути/);
  assert.doesNotMatch(panel.textContent, /контрол|РЕП \d|КНС \d/i);
  assert.equal(w.location.hash, '#coruscant', 'link to a planet can be shared');
  assert.ok(d.querySelectorAll('.lane.on').length >= 2, 'hyperlanes of the selected system light up');
  // Соседи по гиперпутям — кнопки перехода.
  const next = panel.querySelector('.lane-chip[data-go]');
  const nextId = next.getAttribute('data-go');
  click(next);
  assert.equal(w.location.hash, '#' + nextId);
  click(planet('kessel'));
  assert.match(panel.textContent, /Пряные шахты/);
  click(planet('lothal'));   // планета без своих построек получает постройки по своему виду
  assert.ok(panel.querySelectorAll('.p-build').length >= 1);
  assert.doesNotMatch(panel.textContent, /нет в моде|Republic at War/);
  click(d.getElementById('panelClose'));
  assert.equal(panel.hidden, true);
  assert.equal(d.querySelectorAll('.lane.on').length, 0);

  click(d.querySelector('#typeList [data-type="ocean"]'));
  assert.ok(!planet('kamino').classList.contains('dim'));
  assert.ok(planet('tatooine').classList.contains('dim'));
  click(d.querySelector('#typeList [data-type="ocean"]'));
  click(d.querySelector('#regionList [data-region="core"]'));
  assert.ok(!planet('coruscant').classList.contains('dim'));
  assert.ok(planet('tatooine').classList.contains('dim'));
  click(d.querySelector('#regionList [data-region="core"]'));
  assert.ok(!planet('tatooine').classList.contains('dim'));
  // Гиперпути и подписи включаются кнопками у мини-карты.
  click(d.getElementById('lanesBtn'));
  assert.ok(d.getElementById('galaxy').classList.contains('no-lanes'));
  assert.equal(d.getElementById('lanesOn').checked, false);
  click(d.getElementById('lanesBtn'));
  click(d.getElementById('namesBtn'));
  assert.ok(d.getElementById('galaxy').classList.contains('all-names'));

  const search = d.getElementById('search');
  search.value = 'наб';
  search.dispatchEvent(new w.Event('input', {bubbles: true}));
  const hit = d.querySelector('#searchResults [data-id="naboo"]');
  assert.ok(hit);
  click(hit);
  assert.match(panel.textContent, /Набу/);
  search.value = 'эриад';
  search.dispatchEvent(new w.Event('input', {bubbles: true}));
  assert.ok(d.querySelector('#searchResults [data-id="eriadu"]'));

  const before = api.view.k;
  click(d.getElementById('zoomIn'));
  return new Promise(r => setTimeout(r, 500)).then(() => {
    assert.ok(api.view.k > before, 'zoom in works');
    assert.match(d.getElementById('zoomLabel').textContent, /Зум: \d+%/);
    w.close();
  });
});

test('map page: opens straight on a planet from the link, ticker «ХолоНет ЭФИР» runs headlines in a loop', () => {
  const {d, w} = mapPage('#geonosis');
  assert.equal(d.getElementById('panel').hidden, false);
  assert.match(d.getElementById('panel').textContent, /Джеонозис/);
  assert.match(d.querySelector('.ticker-label').textContent, /ХолоНет/);
  assert.match(d.querySelector('.ticker-label').textContent, /ЭФИР/);
  const parts = d.querySelectorAll('#ticker .ticker-part');
  assert.equal(parts.length, 2, 'two copies for a seamless loop');
  assert.equal(parts[1].getAttribute('aria-hidden'), 'true');
  assert.match(parts[0].textContent, /\[ХОЛОНЕТ\] Свежих новостей с планет пока нет/, 'no news yet — one waiting line, no ready-made phrases');
  assert.equal(parts[0].querySelectorAll('.tk').length, 1);
  w.close();
});

// Облако карты подменяется (как __VOC_CANTINA_CLOUD__ в кантине): страница, вход и связь с новостями — без сети.
function cloudPage({user = {key: 'u1', accessRole: 'owner'}, fail = null, data = null, hash = '', page = 'map.html', upload = null} = {}) {
  const html = fs.readFileSync(page, 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, {runScripts: 'outside-only', url: 'https://x.test/' + page + hash, pretendToBeVisual: true});
  const w = dom.window;
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.confirm = () => true;
  const now = Date.now(), H = 3600e3;
  const state = data || {
    version: 1, isOwner: true, open: false,
    settings: {open: false, ai: true, voc: true, cis: true, dailyLimit: 40},
    status: {queue: 2, today: 5, lastError: null, lastRun: now - 60e3, log: [{at: now - 60e3, result: 'ok', detail: 'Новая планета: Зефф', title: 'Флот у Зеффа'}]},
    planets: [{id: 'x-abc', name: 'Зефф', type: 'ice', region: 'outer', near: 'hoth', about: 'Ледяной мир у Хота.', approx: true, ai: true, site: 'voc', postId: 'p9', at: now - H}],
    news: [
      {site: 'voc', postId: 'a1', planet: 'naboo', title: 'Королева Набу в Сенате', at: now - H, method: 'name', url: 'index.html?post=a1', image: 'https://img.test/a.jpg'},
      {site: 'voc', postId: 'p9', planet: 'x-abc', title: 'Флот у Зеффа', at: now - 2 * H, method: 'ai', url: 'index.html?post=p9'},
      {site: 'cis', postId: 'c9', planet: 'x-abc', title: 'Вестник: Зефф наш', at: now - H, method: 'ai', url: 'signal.html#post=c9'},
      {site: 'voc', postId: 'a2', planet: 'ryloth', title: 'Старая новость о Рилоте', at: now - 10 * 24 * H, method: 'name', url: 'javascript:alert(1)', image: 'data:x'}
    ]
  };
  const calls = [];
  let me = user;
  w.VOC_SYNC_CONFIG = {supabase: {url: 'https://db.test', publishableKey: 'k'}};
  w.__VOC_GALAXY_CLOUD__ = () => ({
    identify: async () => me,
    auth: async ({login}) => { calls.push(['auth', login]); me = {key: 'u1', accessRole: 'owner'}; return {user: me}; },
    logout: async () => { calls.push(['logout']); me = null; },
    accessToken: () => 'tok',
    galaxy: async (action, payload) => {
      calls.push([action, JSON.parse(JSON.stringify(payload || {}))]);
      if (fail && action === 'map') { const f = fail(me); if (f) throw f; }
      return JSON.parse(JSON.stringify(state));
    }
  });
  if (upload) { w.VocImageTools = {read: async (file, opts) => upload(file, opts)}; w.VocMediaStorage = (config, auth) => ({uploadPhoto: async () => 'https://db.test/storage/v1/object/public/voc-images/u1/x.webp', auth}); }
  for (const f of ['map-data.js', 'map-lore.js', 'map-fleet.js', 'map-planet.js', 'map-cloud.js', 'map.js']) w.eval(fs.readFileSync(f, 'utf8'));
  const d = w.document;
  const click = node => node.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true}));
  const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));
  return {w, d, calls, state, click, tick, api: w.VocGalaxyMap, planet: id => d.querySelector('.planet[data-id="' + id + '"]')};
}

test('map access: open to everyone with the link — no login; the owner can close it; guests then see «закрыта» and a login form', async () => {
  // Открыта (по умолчанию): гость сразу видит карту, без формы входа и без панели владельца; есть тихий «Вход владельца».
  for (const page of ['map.html', 'map-cis.html']) {
    const site = page === 'map.html' ? 'voc' : 'cis';
    const guest = cloudPage({page, user: null, data: {isOwner: false, open: true, news: [{site, postId: 'a1', planet: 'naboo', title: 'Новость', at: Date.now(), url: 'index.html?post=a1'}], planets: []}});
    await guest.tick(60);
    assert.equal(guest.d.getElementById('gate').hidden, true, page + ': no login gate');
    assert.ok(!guest.d.body.classList.contains('locked'));
    assert.equal(guest.d.getElementById('ownerSection').hidden, true, page + ': no owner panel for guests');
    assert.ok(guest.planet('naboo').classList.contains('has-news'));
    const login = guest.d.getElementById('ownerLogin');
    assert.equal(login.hidden, false, page + ': discreet owner login');
    guest.click(login);
    assert.equal(guest.d.getElementById('gate').hidden, false);
    assert.equal(guest.d.getElementById('gateForm').hidden, false);
    assert.equal(guest.d.getElementById('gateCancel').hidden, false, 'the login form can be closed');
    guest.click(guest.d.getElementById('gateCancel'));
    assert.equal(guest.d.getElementById('gate').hidden, true, 'back to the map');
    guest.w.close();
  }

  // Владелец закрыл карту: гость — «закрыта» и форма входа (для владельца), ничего не утекает.
  const closed = me => me && me.accessRole === 'owner' ? null : new Error('GALAXY_CLOSED');
  const guest = cloudPage({user: null, fail: closed});
  await guest.tick();
  assert.equal(guest.d.getElementById('gate').hidden, false);
  assert.equal(guest.d.getElementById('gateForm').hidden, false, 'login form');
  assert.equal(guest.d.getElementById('gateCancel').hidden, true, 'nothing to go back to');
  assert.ok(guest.d.body.classList.contains('locked'));
  assert.equal(guest.d.querySelectorAll('.planet.has-news').length, 0, 'no news before login');
  assert.match(guest.d.getElementById('gateText').textContent, /закрыта/);
  guest.d.getElementById('gateLogin').value = 'boss';
  guest.d.getElementById('gatePassword').value = 'secret';
  guest.d.getElementById('gateForm').dispatchEvent(new guest.w.Event('submit', {cancelable: true}));
  await guest.tick(60);
  assert.deepEqual(guest.calls.find(c => c[0] === 'auth'), ['auth', 'boss']);
  assert.equal(guest.d.getElementById('gate').hidden, true, 'owner gets in after login');
  assert.equal(guest.d.getElementById('gatePassword').value, '', 'password field cleared');
  guest.w.close();

  const member = cloudPage({user: {key: 'u2', accessRole: 'member'}, fail: closed});
  await member.tick(60);
  assert.equal(member.d.getElementById('gate').hidden, false);
  assert.match(member.d.getElementById('gateText').textContent, /закрыта/);
  assert.equal(member.d.getElementById('gateOut').hidden, false, 'can switch account');
  assert.equal(member.d.querySelectorAll('.planet.has-news').length, 0);
  member.w.close();

  // База ещё без cloud/galaxy.sql: владелец видит карту и подсказку, остальные — нет.
  const missing = () => Object.assign(new Error('GALAXY_NOT_INSTALLED'), {status: 404});
  const owner = cloudPage({fail: missing});
  await owner.tick(60);
  assert.equal(owner.d.getElementById('gate').hidden, true);
  assert.match(owner.d.getElementById('notice').textContent, /cloud\/galaxy\.sql/);
  owner.w.close();
  const other = cloudPage({user: {key: 'u3', accessRole: 'editor'}, fail: missing});
  await other.tick(60);
  assert.equal(other.d.getElementById('gate').hidden, false);
  other.w.close();
});

test('map КНС version: same planets and hyperlanes, red-black page, its own ticker, ONLY its own news (update 97)', async () => {
  const both = [
    {site: 'voc', postId: 'v1', planet: 'utapau', title: 'Республика: бои за Утапау', at: Date.now() - 60e3, url: 'index.html?post=v1'},
    {site: 'cis', postId: 'c1', planet: 'utapau', title: 'Конфедерация: Утапау держится', at: Date.now() - 3600e3, url: 'signal.html#post=c1'}
  ];
  const rep = cloudPage({hash: '#utapau', data: {isOwner: false, open: true, planets: [], news: both}});
  const cis = cloudPage({page: 'map-cis.html', hash: '#utapau', data: {isOwner: false, open: true, planets: [], news: [
    {site: 'voc', postId: 'v1', planet: 'utapau', title: 'Республика: бои за Утапау', at: Date.now() - 60e3, url: 'index.html?post=v1'},
    {site: 'cis', postId: 'c1', planet: 'utapau', title: 'Конфедерация: Утапау держится', at: Date.now() - 3600e3, url: 'signal.html#post=c1'}
  ]}});
  await rep.tick(60); await cis.tick(60);
  assert.equal(cis.api.side, 'cis');
  assert.equal(rep.api.side, 'rep');
  const base = api => JSON.parse(JSON.stringify(api.planets.filter(p => !p.ai).map(p => p.id + ':' + p.lanes.length)));
  assert.equal(base(cis.api).length, 131);
  assert.deepEqual(base(cis.api), base(rep.api), 'identical planets and hyperlanes');
  assert.equal(cis.d.getElementById('mapTitle').textContent, 'Звёздная карта Конфедерации');
  assert.match(cis.d.querySelector('.ticker-label').textContent, /Свободный ГолоНет/);
  assert.doesNotMatch(cis.d.getElementById('ticker').textContent, /\[ПАРЛАМЕНТ\]|\[ХОЛОНЕТ\]|\[ФРОНТ\]/, 'only news in the ticker (update 110)');
  assert.equal(cis.d.querySelectorAll('#ticker .ticker-part:first-child .tk').length, 1, 'КНС: exactly its one news item');
  assert.equal(rep.d.querySelectorAll('#ticker .ticker-part:first-child .tk').length, 1, 'Республика: exactly its one news item');
  assert.doesNotMatch(cis.d.getElementById('stats').textContent, /%/, 'no control in the top bar');
  assert.equal(cis.d.getElementById('miniName').textContent, 'Утапау', 'the selected system is named under the minimap');
  // У каждой версии — только новости своего сайта: КНС — «Вестник», Республика — «Голос». И в бегущей строке тоже.
  assert.deepEqual([...cis.d.querySelectorAll('#panel .news-item a')].map(a => a.textContent), ['Конфедерация: Утапау держится']);
  assert.deepEqual([...rep.d.querySelectorAll('#panel .news-item a')].map(a => a.textContent), ['Республика: бои за Утапау']);
  assert.match(cis.d.getElementById('ticker').textContent, /Утапау держится/);
  assert.doesNotMatch(cis.d.getElementById('ticker').textContent, /бои за Утапау/);
  assert.match(rep.d.getElementById('ticker').textContent, /бои за Утапау/);
  assert.doesNotMatch(rep.d.getElementById('ticker').textContent, /Утапау держится/);
  cis.api.select(null);
  assert.equal(cis.d.getElementById('miniName').textContent, 'Конфедерация');
  rep.api.select(null);
  assert.equal(rep.d.getElementById('miniName').textContent, 'Галактика');
  cis.api.select('felucia');
  assert.match(cis.d.getElementById('panel').textContent, /Фелуция/);
  assert.doesNotMatch(cis.d.getElementById('panel').textContent, /контрол/i, 'no control until an editor sets it');
  rep.w.close(); cis.w.close();
});

test('map news: fresh news marks planets, card lists them with safe links, AI planet appears near its neighbour', async () => {
  const {d, w, api, planet, click, tick} = cloudPage({hash: '#naboo'});
  await tick(60);
  assert.ok(planet('naboo').classList.contains('has-news'));
  assert.equal(planet('naboo').querySelector('.news-badge text').textContent, '1');
  assert.ok(planet('ryloth').classList.contains('had-news'), 'old news is only a faint ring');
  assert.ok(!planet('ryloth').classList.contains('has-news'));
  // Планета от ИИ — рядом с Хотом, помечена как примерная.
  const zeff = api.planets.find(p => p.id === 'x-abc'), hoth = api.planets.find(p => p.id === 'hoth');
  assert.ok(planet('x-abc').classList.contains('ai'));
  assert.ok(Math.hypot(zeff.x - hoth.x, zeff.y - hoth.y) < 160, 'placed near Hoth');
  assert.match(d.querySelector('.plabel[data-id="x-abc"]').textContent, /Зефф/);
  // Карточка Набу (открыта по ссылке): фото, новости, кнопка орбиты.
  const panel = d.getElementById('panel');
  assert.equal(panel.hidden, false);
  assert.ok(d.querySelector('#panelPhoto canvas'), 'planet picture');
  const link = panel.querySelector('.news-item a');
  assert.equal(link.getAttribute('href'), 'index.html?post=a1');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(panel.querySelector('.news-item img').getAttribute('src'), 'https://img.test/a.jpg');
  // Опасные ссылки и data:-картинки не проходят.
  api.select('ryloth');
  assert.equal(panel.querySelector('.news-item a').getAttribute('href'), '#');
  assert.equal(panel.querySelector('.news-item img'), null);
  // Карточка планеты, добавленной по новостям: про ИИ ничего не пишем (обновление 111); владелец видит только правку.
  click(planet('x-abc'));
  assert.doesNotMatch(panel.textContent, /ИИ|✦/);
  assert.match(panel.querySelector('.ai-tools').textContent, /Положение примерное/);
  assert.match(panel.textContent, /Рядом: Хот/);
  assert.equal(panel.querySelector('.news-item a').getAttribute('href'), 'index.html?post=p9');
  assert.doesNotMatch(panel.textContent, /Вестник: Зефф наш/, 'the КНС post is not on the Republic map');
  // Список «Свежие новости» и фильтр «С новостями».
  assert.equal(d.getElementById('newsSection').hidden, false);
  assert.equal(d.querySelectorAll('#newsList .news-item').length, 2, 'only the last 3 days');
  click(d.querySelector('#newsList [data-go="naboo"]'));
  assert.match(panel.textContent, /Набу/);
  click(d.querySelector('#viewFilter [data-show="news"]'));
  assert.ok(!planet('naboo').classList.contains('dim'));
  assert.ok(planet('coruscant').classList.contains('dim'));
  assert.match(d.getElementById('ticker').textContent, /\[НАБУ\] Королева Набу в Сенате/);
  w.close();
});

test('map orbit: spinning planet, facts on the right, buildings below with descriptions; closes with the button and Escape', async () => {
  const {d, w, click, tick} = cloudPage({hash: '#kamino'});
  await tick(60);
  click(d.querySelector('#panel .orbit-btn'));
  const orbit = d.getElementById('orbit');
  assert.equal(orbit.hidden, false);
  assert.equal(d.getElementById('orbitName').textContent, 'Камино');
  assert.ok(d.body.classList.contains('in-orbit'));
  // Справа — данные о планете.
  const info = d.getElementById('orbitInfo').textContent;
  assert.match(info, /каминоанцы/); assert.match(info, /Клонировочные комплексы/);
  assert.doesNotMatch(orbit.textContent, /Доход|Станция, макс|За захват|Особенность|Republic at War|Empire at War/);
  // Внизу — постройки; нажатие показывает описание, повторное — прячет.
  const cards = d.querySelectorAll('#orbitBuild .ob-item');
  assert.equal(cards.length, 4);
  assert.match(cards[0].textContent, /Типока-Сити/);
  assert.ok(cards[1].querySelector('svg path'), 'icon');
  assert.equal(d.getElementById('orbitBuildCount').textContent, '4');
  click(cards[1]);
  assert.equal(cards[1].getAttribute('aria-pressed'), 'true');
  assert.match(d.getElementById('orbitBuildDesc').textContent, /Клонические фабрики\. Здесь выращивают солдат-клонов/);
  click(cards[1]);
  assert.equal(cards[1].getAttribute('aria-pressed'), 'false');
  assert.match(d.getElementById('orbitBuildDesc').textContent, /Нажмите на постройку/);
  // Те же постройки стоят метками на участке поверхности; метка выбирает постройку.
  const pins = d.querySelectorAll('#orbitPins .og-pin');
  assert.equal(pins.length, 4);
  click(pins[2].querySelector('svg') || pins[2]);
  assert.equal(cards[2].getAttribute('aria-pressed'), 'true');
  assert.ok(pins[2].classList.contains('on'));
  click(pins[2]);
  assert.equal(cards[2].getAttribute('aria-pressed'), 'false');
  click(d.getElementById('orbitClose'));
  assert.equal(orbit.hidden, true);
  // Постройка в окне планеты открывает орбиту сразу с её описанием.
  click(d.querySelectorAll('#panel .p-build')[2]);
  assert.equal(orbit.hidden, false);
  assert.match(d.getElementById('orbitBuildDesc').textContent, /Учебные залы/);
  d.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape'}));
  assert.equal(orbit.hidden, true);
  assert.equal(d.getElementById('panel').hidden, false, 'Escape leaves orbit first, card stays');
  w.close();
});

test('map owner tools: settings, unlink a wrong news, fix or delete an AI planet, rescan', async () => {
  const {d, w, calls, click, tick, planet} = cloudPage({hash: '#naboo'});
  await tick(60);
  const own = d.getElementById('ownerSection');
  assert.equal(own.hidden, false);
  assert.match(own.textContent, /в очереди 2, сегодня 5 из 40/);
  const ai = own.querySelector('[data-set="ai"]');
  ai.checked = false;
  ai.dispatchEvent(new w.Event('change', {bubbles: true}));
  await tick(40);
  assert.deepEqual(calls.find(c => c[0] === 'settings'), ['settings', {ai: false}]);
  click(d.querySelector('#panel [data-unlink]'));
  await tick(40);
  assert.deepEqual(calls.find(c => c[0] === 'unlink'), ['unlink', {site: 'voc', postId: 'a1', planet: 'naboo'}]);
  click(planet('x-abc'));
  const form = d.querySelector('#panel .ai-tools');
  form.elements.name.value = 'Зеффа Прайм';
  form.elements.type.value = 'rocky';
  form.dispatchEvent(new w.Event('submit', {cancelable: true}));
  await tick(40);
  const upd = calls.find(c => c[0] === 'planet_update')[1];
  assert.ok(Array.isArray(upd.forms));
  assert.equal(upd.id, 'x-abc');
  assert.equal(upd.name, 'Зеффа Прайм');
  assert.equal(upd.type, 'rocky');
  assert.equal(upd.approx, false, 'saving confirms the position');
  assert.ok(upd.forms.includes('Зеффа Прайм') && upd.forms.includes('ЗЕФФА ПРАЙМ'), 'search forms for the new name');
  click(d.querySelector('#panel .ai-tools .del'));
  await tick(40);
  assert.deepEqual(calls.find(c => c[0] === 'planet_delete'), ['planet_delete', {id: 'x-abc'}]);
  click(own.querySelector('[data-own="rescan"]'));
  await tick(40);
  assert.ok(calls.some(c => c[0] === 'rescan'));
  w.close();

  // Карта открыта всем по ссылке; закрыть — только после подтверждения.
  const sw = cloudPage({data: {isOwner: true, open: true, settings: {open: true, ai: true, voc: true, cis: true, dailyLimit: 40}, status: {queue: 0, today: 0, log: []}, news: [], planets: []}});
  await sw.tick(60);
  const openBox = sw.d.querySelector('#ownerSection [data-set="open"]');
  assert.equal(openBox.checked, true);
  assert.match(openBox.closest('label').textContent, /открыта всем по ссылке/);
  sw.w.confirm = () => false;
  openBox.checked = false;
  openBox.dispatchEvent(new sw.w.Event('change', {bubbles: true}));
  await sw.tick(40);
  assert.equal(openBox.checked, true, 'cancelled — stays open');
  assert.ok(!sw.calls.some(c => c[0] === 'settings'));
  sw.w.confirm = () => true;
  openBox.checked = false;
  openBox.dispatchEvent(new sw.w.Event('change', {bubbles: true}));
  await sw.tick(40);
  assert.deepEqual(sw.calls.find(c => c[0] === 'settings'), ['settings', {open: false}]);
  sw.w.close();

  // Не владелец (карта открыта всем) — никаких инструментов.
  const open = cloudPage({user: null, data: {isOwner: false, open: true, news: [], planets: []}});
  await open.tick(60);
  assert.equal(open.d.getElementById('gate').hidden, true);
  assert.equal(open.d.getElementById('ownerSection').hidden, true);
  open.w.close();
});

test('planet art: every type paints a deterministic picture, globe is safe without canvas', () => {
  const Art = require('../map-planet.js');
  const D = (() => { const ctx = {}; new Function('window', fs.readFileSync('map-data.js', 'utf8'))(ctx); return ctx.VocGalaxyData; })();
  for (const type of Object.keys(D.types)) {
    const a = Art.texture({id: 't-' + type, type}, 64), b = Art.texture({id: 't-' + type, type}, 64);
    assert.equal(a.w, 64); assert.equal(a.h, 32);
    assert.equal(a.col.length, 64 * 32 * 3, type);
    assert.deepEqual(Array.from(a.col.slice(0, 30)), Array.from(b.col.slice(0, 30)), type + ' is the same every time');
    assert.ok(Array.from(a.col).some(v => v > 20), type + ' not black');
    assert.match(Art.atmosphere(type), /^#[0-9a-f]{6}$/i);
  }
  const g = Art.globe(null, Art.texture({id: 'x', type: 'ocean'}, 64), {});
  assert.doesNotThrow(() => { g.start(); g.rotate(0.1, 0.1); g.destroy(); });
  // Маленький шар для значка на карте: без canvas — пустая строка (остаётся нарисованный шар), без ошибок.
  assert.equal(Art.orb({id: 'coruscant', type: 'urban'}, 40), '');
});

test('map owner tools (update 94): add a planet by hand with case forms; ask the AI to search 30 days of news for new worlds', async () => {
  const page = cloudPage();
  const {d, w, calls, click, tick} = page;
  await tick(60);
  const box = d.getElementById('ownerSection');
  assert.equal(box.hidden, false);
  click(box.querySelector('[data-own="add"]'));
  const form = box.querySelector('form.add-planet');
  assert.ok(form, 'the form opens');
  form.elements.name.value = 'форулон';
  form.elements.type.value = 'forest';
  form.elements.region.value = 'mid';
  form.elements.near.value = 'kashyyyk';
  form.elements.about.value = 'Аграрный мир.';
  form.elements.species.value = 'люди';
  form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await tick(60);
  const add = calls.find(c => c[0] === 'planet_add');
  assert.ok(add, 'planet_add sent');
  assert.deepEqual([add[1].name, add[1].type, add[1].region, add[1].near, add[1].about, add[1].species], ['Форулон', 'forest', 'mid', 'kashyyyk', 'Аграрный мир.', 'люди']);
  assert.ok(add[1].forms.includes('Форулоне') && add[1].forms.includes('Форулона'), 'case forms for finding the planet in news');
  assert.equal(box.querySelector('form.add-planet'), null, 'the form closes after saving');
  click(box.querySelector('[data-own="discover"]'));
  await tick(60);
  assert.ok(calls.some(c => c[0] === 'discover'));
  w.close();
});

test('map lore (update 96): every planet has a detailed dossier — story, climate, terrain, population, capital; no game data', () => {
  const win = {};
  new Function('window', fs.readFileSync('map-data.js', 'utf8'))(win);
  const src = fs.readFileSync('map-lore.js', 'utf8');
  new Function('window', src)(win);
  const L = win.VocGalaxyLore, ids = win.VocGalaxyData.planets.map(p => p.id);
  assert.deepEqual(Object.keys(L).sort(), ids.slice().sort(), 'a dossier for each of the 131 planets, no extras');
  for (const id of ids) {
    const v = L[id];
    assert.ok(Array.isArray(v) && v.length === 5 && v.every(t => typeof t === 'string' && t.trim()), id + ': 5 filled fields');
    assert.ok(v[0].length >= 250, id + ': the story is a real paragraph, not a one-liner');
    assert.doesNotMatch(v[0], /<|>/, id + ': plain text');
  }
  assert.doesNotMatch(src, /Republic at War|Empire at War|(^|[^а-яё])мод(а|е|у|ом|ы)?([^а-яё]|$)/i, 'no mention of any game or mod');
  assert.doesNotMatch(src, /контрол|доход|кредитов в|(^|[^а-яё])слот|бонус|захват|уровень (станции|верфи)|population cap|income/i, 'no control, income, slots or bonuses');
  assert.match(L.coruscant[0], /Сенат/);
  assert.match(L.kamino[4], /Типока/);
});

test('map dossier (update 96): a loading-screen style page with the story, facts, buildings; opens from the card and the orbit', async () => {
  const {d, w, planet, click, api} = mapPage();
  click(planet('kamino'));
  const body = d.getElementById('panelBody');
  assert.match(body.querySelector('.p-facts').textContent, /Климат.*Население.*Столица.*Типока/s, 'short facts right in the card');
  click(body.querySelector('.dossier-btn'));
  const box = d.getElementById('dossier');
  assert.equal(box.hidden, false);
  assert.ok(d.body.classList.contains('in-dossier'));
  assert.equal(d.getElementById('dosName').textContent, 'Камино');
  assert.equal(d.getElementById('dosText').textContent, api.lore(api.planets.find(p => p.id === 'kamino')).text);
  const facts = [...d.querySelectorAll('#dosFacts dt')].map(n => n.textContent);
  for (const f of ['Область', 'Климат', 'Рельеф', 'Население', 'Столица', 'Гиперпути']) assert.ok(facts.includes(f), 'fact ' + f);
  assert.ok(d.querySelectorAll('#dosMore .dos-builds li').length >= 3, 'buildings with descriptions');
  assert.match(d.getElementById('dosMore').textContent, /Карт и схем этой системы пока нет/);
  assert.equal(d.querySelector('#dosMore .map-add'), null, 'guests have no upload form');
  assert.doesNotMatch(box.textContent, /контрол|доход|слот|бонус|Republic|Empire/i);
  // «На орбиту» из досье.
  click(d.getElementById('dosOrbit'));
  assert.equal(box.hidden, true);
  assert.equal(d.getElementById('orbit').hidden, false);
  click(d.querySelector('#orbitInfo .oi-dossier'));
  assert.equal(box.hidden, false, 'the dossier opens from the orbit too');
  d.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.equal(box.hidden, true, 'Escape closes the dossier first');
  assert.equal(d.getElementById('orbit').hidden, false, '…and leaves the orbit open');
  // Добавленная по новостям планета без готового досье — рассказ владельца или описание.
  assert.deepEqual(JSON.parse(JSON.stringify(api.lore({id: 'x-new', about: 'Короткое описание.'}))), {text: 'Короткое описание.', climate: '', terrain: '', population: '', capital: ''});
  assert.equal(api.lore({id: 'x-new', about: 'a', lore: 'Длинный рассказ.'}).text, 'Длинный рассказ.');
  w.close();
});

test('map photos (update 96): owner adds several maps per planet (upload or link), guests view them full screen; side filter', async () => {
  const now = Date.now();
  const uploads = [];
  const page = cloudPage({upload: async (file, opts) => {
    uploads.push([file.name, opts.side]);
    return opts.upload(new w0.Blob(['x'], {type: 'image/webp'}));
  }});
  const {d, w, calls, click, tick, state, api} = page;
  var w0 = w;
  await tick(60);
  assert.deepEqual(calls[0], ['map', {side: 'rep'}], 'the map tells the database which version is open');
  click(page.planet('geonosis'));
  const body = d.getElementById('panelBody');
  assert.ok(body.querySelector('.map-add-btn'), 'the owner sees «Добавить карту»');
  click(body.querySelector('.map-add-btn'));
  const form = d.querySelector('#dosMore .map-add');
  assert.ok(form, 'the upload form is in the dossier');
  // Два фото сразу.
  const files = [new w.File(['a'], 'Космопорт.png', {type: 'image/png'}), new w.File(['b'], 'Арена.jpg', {type: 'image/jpeg'})];
  Object.defineProperty(form.elements.files, 'files', {value: files, configurable: true});
  form.elements.title.value = 'Оборона';
  form.elements.note.value = 'Батареи и щит';
  form.elements.side.value = 'rep';
  form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await tick(120);
  const adds = calls.filter(c => c[0] === 'map_add').map(c => c[1]);
  assert.equal(adds.length, 2, 'one record per photo');
  assert.deepEqual(adds.map(a => [a.planet, a.title, a.note, a.side]), [['geonosis', 'Оборона (1)', 'Батареи и щит', 'rep'], ['geonosis', 'Оборона (2)', 'Батареи и щит', 'rep']]);
  assert.ok(adds.every(a => a.url === 'https://db.test/storage/v1/object/public/voc-images/u1/x.webp'), 'stored as a link to the site photo storage');
  assert.deepEqual(uploads, [['Космопорт.png', 2400], ['Арена.jpg', 2400]], 'big side kept for readable map labels');
  // Ссылка вместо файла; не-https отклоняется до базы.
  const form2 = d.querySelector('#dosMore .map-add');
  Object.defineProperty(form2.elements.files, 'files', {value: [], configurable: true});
  form2.elements.url.value = 'http://evil.test/a.png';
  form2.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await tick(30);
  assert.equal(calls.filter(c => c[0] === 'map_add').length, 2, 'plain http is refused');
  form2.elements.url.value = 'https://img.test/plan.jpg';
  form2.elements.title.value = '';
  form2.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await tick(60);
  assert.equal(calls.filter(c => c[0] === 'map_add').pop()[1].url, 'https://img.test/plan.jpg');
  // База вернула карты: миниатюры в карточке и в досье, просмотр на весь экран.
  state.maps = [
    {id: 1, planet: 'geonosis', title: 'Оборона космопорта', note: 'Батареи и щит', url: 'https://img.test/1.jpg', side: 'all'},
    {id: 2, planet: 'geonosis', title: 'Арена', note: '', url: 'https://img.test/2.jpg', side: 'rep'},
    {id: 3, planet: 'geonosis', title: 'Плохая', note: '', url: 'javascript:alert(1)', side: 'all'}
  ];
  await api.apply(JSON.parse(JSON.stringify(state)), null);
  const thumbs = d.querySelectorAll('#dosMore .map-thumb');
  assert.equal(thumbs.length, 2, 'unsafe links are dropped');
  assert.equal(thumbs[0].querySelector('img').getAttribute('src'), 'https://img.test/1.jpg');
  click(thumbs[1]);
  const viewer = d.getElementById('viewer');
  assert.equal(viewer.hidden, false);
  assert.equal(d.getElementById('vwTitle').textContent, 'Арена');
  assert.match(d.getElementById('vwCount').textContent, /Джеонозис · 2 из 2/);
  click(d.getElementById('vwNext'));
  assert.equal(d.getElementById('vwTitle').textContent, 'Оборона космопорта');
  assert.equal(d.querySelector('.vw-note').textContent, 'Батареи и щит');
  click(d.getElementById('vwIn'));
  assert.match(d.getElementById('vwImg').style.transform, /scale\(1\.3/);
  // Владелец правит подпись и удаляет.
  const edit = d.querySelector('.vw-edit');
  edit.elements.title.value = 'Оборона';
  edit.elements.side.value = 'cis';
  edit.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await tick(60);
  assert.deepEqual(calls.filter(c => c[0] === 'map_update').pop()[1], {id: 1, title: 'Оборона', note: 'Батареи и щит', side: 'cis'});
  click(d.querySelector('.vw-edit .del'));
  await tick(60);
  assert.deepEqual(calls.filter(c => c[0] === 'map_delete').pop()[1], {id: 1});
  d.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.equal(viewer.hidden, true, 'Escape closes the viewer first');
  assert.equal(d.getElementById('dossier').hidden, false);
  w.close();
  // Гость: видит карты, но без формы и без правки; КНС-версия просит свои карты.
  const guest = cloudPage({user: null, page: 'map-cis.html', data: {version: 1, isOwner: false, open: true, news: [], planets: [],
    maps: [{id: 5, planet: 'geonosis', title: 'Схема', note: 'Ульи', url: 'https://img.test/5.jpg', side: 'cis'}]}});
  await guest.tick(60);
  assert.deepEqual(guest.calls[0], ['map', {side: 'cis'}]);
  guest.click(guest.planet('geonosis'));
  const gb = guest.d.getElementById('panelBody');
  assert.equal(gb.querySelectorAll('.map-thumb').length, 1);
  assert.equal(gb.querySelector('.map-add-btn'), null);
  assert.equal(gb.querySelector('.map-thumb em'), null, 'guests do not see the visibility badge');
  guest.click(gb.querySelector('.map-thumb'));
  assert.equal(guest.d.querySelector('.vw-edit'), null, 'no edit tools for guests');
  assert.equal(guest.d.querySelector('.vw-note').textContent, 'Ульи');
  guest.w.close();
});

test('map control & fleets (update 97): exact control set by editors, fleet panels with ship silhouettes, editor window, hidden from guests; «find a planet in the news»', async () => {
  const now = Date.now();
  const data = {isOwner: false, open: true, planets: [], news: [], edit: {rep: true, cis: false},
    control: {geonosis: 'cis', kamino: 'rep', bad: 'empire'},
    fleets: [
      {id: 1, planet: 'kamino', side: 'rep', name: 'Открытый круг', note: 'Охрана верфей', visible: 'all', ships: [['venator', 3], ['arc170', 12]]},
      {id: 2, planet: 'geonosis', side: 'cis', name: 'Резерв', note: '', visible: 'cis', ships: [['lucrehulk', 1], ['unknown', 4]]}
    ]};
  const ed = cloudPage({user: {key: 'u5', accessRole: 'editor'}, hash: '#kamino', data});
  await ed.tick(60);
  const {d, api, planet, click, calls, w} = ed;
  assert.ok(planet('kamino').classList.contains('ctl-rep'));
  assert.ok(planet('geonosis').classList.contains('ctl-cis'));
  assert.ok(planet('kamino').classList.contains('fl-rep'));
  assert.ok(planet('geonosis').classList.contains('fl-cis'));
  assert.ok(!planet('naboo').classList.contains('ctl-rep') && !planet('naboo').classList.contains('ctl-cis'));
  assert.deepEqual(JSON.parse(JSON.stringify(api.control)), {geonosis: 'cis', kamino: 'rep'}, 'only known sides');
  // Карточка: контроль, кнопки редакции, плашка флота с силуэтами и «x3».
  const panel = d.getElementById('panel');
  assert.match(panel.textContent, /Контроль: Республика/);
  assert.equal(panel.querySelectorAll('.ctl-set button').length, 5, 'older backend does not offer the unsupported status');
  const fp = panel.querySelector('.fleet-panel.fp-rep');
  assert.ok(fp, 'fleet panel');
  assert.deepEqual([...fp.querySelectorAll('img.ship-img')].map(i => i.getAttribute('src')), ['assets/ships/venator.webp', 'assets/ships/arc170.webp'], 'real ship pictures');
  assert.ok([...fp.querySelectorAll('img.ship-img')].every(i => i.getAttribute('loading') === 'lazy'), 'pictures load only when shown');
  assert.match(fp.textContent, /x3/); assert.match(fp.textContent, /x12/);
  assert.match(fp.textContent, /Открытый круг/);
  assert.doesNotMatch(panel.textContent, /\d+\s*(%|кредит)/i, 'no game numbers');
  // Поставить контроль.
  click(panel.querySelector('.ctl-set [data-ctl=""]'));
  await ed.tick(30);
  assert.deepEqual(calls.find(c => c[0] === 'control_set'), ['control_set', {planet: 'kamino', side: ''}]);
  // Окно флота: только корабли Республики (редакция КНС не дана), ＋/−, сохранение.
  api.select('kamino');
  click(d.querySelector('#panel [data-fadd]'));
  assert.equal(d.getElementById('fleetDlg').hidden, false);
  assert.deepEqual([...d.querySelectorAll('#fleetSides button')].map(b => b.textContent), ['Флот Республики']);
  const rows = [...d.querySelectorAll('#fleetShips .fd-ship')];
  assert.ok(rows.length >= 8 && rows.every(r => r.querySelector('img.ship-img')), 'Republic ship classes with pictures');
  assert.match(d.getElementById('fleetCredit').textContent, /ArmadaNexus-TTS/, 'the model author is credited');
  assert.ok(rows.some(r => /Венатор/.test(r.textContent)));
  assert.ok(!rows.some(r => /Провиденс|Лукрехалк/.test(r.textContent)), 'no КНС ships for a Republic editor');
  const form = d.getElementById('fleetForm');
  form.dispatchEvent(new w.Event('submit', {cancelable: true}));
  assert.equal(calls.some(c => c[0] === 'fleet_add'), false, 'an empty fleet is not sent');
  click(d.querySelector('#fleetShips [data-inc="venator"]'));
  click(d.querySelector('#fleetShips [data-inc="venator"]'));
  click(d.querySelector('#fleetShips [data-inc="pelta"]'));
  click(d.querySelector('#fleetShips [data-dec="pelta"]'));
  click(d.querySelector('#fleetShips [data-inc="laat"]'));
  form.elements.name.value = ' Второй флот ';
  form.dispatchEvent(new w.Event('submit', {cancelable: true}));
  await ed.tick(30);
  assert.deepEqual(calls.find(c => c[0] === 'fleet_add'), ['fleet_add', {side: 'rep', name: 'Второй флот', note: '', visible: 'all', ships: [['venator', 2], ['laat', 1]], planet: 'kamino'}]);
  assert.equal(d.getElementById('fleetDlg').hidden, true, 'closes after saving');
  // Правка существующего флота, Escape закрывает окно.
  click(d.querySelector('#panel [data-fedit="1"]'));
  assert.equal(d.getElementById('fleetForm').elements.name.value, 'Открытый круг');
  assert.equal(d.querySelector('#fleetShips [data-inc="venator"]').previousElementSibling.textContent, '3');
  d.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.equal(d.getElementById('fleetDlg').hidden, true);
  // Флот КНС редакция Республики не правит.
  api.select('geonosis');
  assert.ok(d.querySelector('#panel .fleet-panel.fp-cis'));
  assert.equal(d.querySelector('#panel [data-fedit="2"]'), null);
  assert.match(d.querySelector('#panel .fleet-panel.fp-cis').textContent, /скрыт/);
  // Орбита: плашки флотов сверху, контроль.
  api.select('kamino');
  api.openOrbit(api.planets.find(p => p.id === 'kamino'));
  assert.ok(d.querySelector('#orbitFleets .fleet-panel.fp-rep'));
  assert.ok(d.querySelector('#orbitFleets [data-fadd]'), 'editor can add from the orbit');
  assert.match(d.getElementById('orbitCtl').textContent, /Республика/);
  api.closeOrbit();
  // Фильтры: Республика / КНС / С флотами.
  click(d.querySelector('#viewFilter [data-show="cis"]'));
  assert.ok(!planet('geonosis').classList.contains('dim'));
  assert.ok(planet('kamino').classList.contains('dim'));
  click(d.querySelector('#viewFilter [data-show="fleets"]'));
  assert.ok(!planet('kamino').classList.contains('dim'));
  assert.ok(planet('naboo').classList.contains('dim'));
  ed.w.close();

  // Гость: видит контроль и флоты, но без кнопок.
  const guest = cloudPage({user: null, hash: '#kamino', data: Object.assign({}, data, {edit: null})});
  await guest.tick(60);
  const gp = guest.d.getElementById('panel');
  assert.ok(gp.querySelector('.fleet-panel'));
  assert.equal(gp.querySelector('.ctl-set'), null);
  assert.equal(gp.querySelector('[data-fadd]'), null);
  assert.equal(gp.querySelector('[data-fedit]'), null);
  // Станции и астероиды подписаны как объекты, а не как «каменистая планета».
  guest.api.select('centerpoint-station');
  assert.match(gp.querySelector('.p-type').textContent, /Космическая станция/);
  guest.api.select('roche-asteroids');
  assert.match(gp.querySelector('.p-type').textContent, /Поле астероидов/);
  guest.w.close();

  // Владелец: «Найти планету в новостях» (Форулон) → probe с формами и ask.
  const owner = cloudPage();
  await owner.tick(60);
  const probe = owner.d.querySelector('#ownerSection form.probe');
  assert.ok(probe, 'probe form');
  assert.match(owner.d.getElementById('ownerSection').textContent, /Найти планету в новостях/);
  probe.elements.name.value = 'форулон';
  probe.dispatchEvent(new owner.w.Event('submit', {bubbles: true, cancelable: true}));
  await owner.tick(60);
  const call = owner.calls.find(c => c[0] === 'probe');
  assert.equal(call[1].name, 'Форулон');
  assert.equal(call[1].ask, true);
  assert.ok(call[1].forms.includes('Форулона') && call[1].forms.includes('Форулоне'), 'case forms are sent');
  owner.w.close();
});

test('map objects (update 97): stations, asteroid fields, the Wheel, the Maw and moons are drawn as their own kind, not as plain planets; ship classes are clean', () => {
  const w = {};
  new Function('window', fs.readFileSync('map-fleet.js', 'utf8'))(w);
  const Art = require('../map-planet.js'), S = w.VocGalaxyShips;
  const kind = id => Art.kind({id, name: id, type: 'rocky'});
  assert.equal(kind('centerpoint-station'), 'station');
  assert.equal(kind('roche-asteroids'), 'asteroids');
  assert.equal(kind('polis-massa'), 'asteroids');
  assert.equal(kind('the-wheel'), 'wheel');
  assert.equal(kind('the-maw'), 'maw');
  assert.equal(kind('ringo-vinda'), 'ring');
  assert.equal(kind('naboo'), 'planet');
  assert.ok(Art.extras({id: 'endor', type: 'forest'}).parent, 'Endor is a moon with its host in the sky');
  assert.ok(Art.extras({id: 'geonosis', type: 'desert'}).ring, 'Geonosis has a ring');
  const stub = {width: 0, height: 0, getContext: () => null, addEventListener() {}, removeEventListener() {}, style: {}};
  for (const id of ['naboo', 'endor', 'centerpoint-station', 'roche-asteroids', 'the-wheel', 'the-maw']) {
    const sc = Art.scene(stub, {id, name: id, type: 'rocky'}, {size: 200});
    assert.equal(typeof sc.destroy, 'function', id + ': safe without canvas');
  }
  // Корабли: id, русские названия, обе стороны, силуэты; без цифр.
  const ids = new Set();
  for (const c of S.classes) {
    assert.match(c.id, /^[a-z0-9-]{1,30}$/);
    assert.ok(!ids.has(c.id)); ids.add(c.id);
    assert.ok(['rep', 'cis'].includes(c.side));
    assert.match(c.name, /[А-Яа-яЁё]/);
    assert.ok(/^M/.test(c.d), c.id + ' has a silhouette');
    assert.equal(c.img, 'assets/ships/' + c.id + '.webp');
    const size = fs.statSync(c.img).size;
    assert.ok(size > 2000 && size < 40000, c.id + ': a small real picture (' + size + ' bytes)');
  }
  assert.match(fs.readFileSync('assets/ships/CREDITS.md', 'utf8'), /CC BY-NC-SA 4\.0[\s\S]*spacenavy90|spacenavy90[\s\S]*CC BY-NC-SA 4\.0/, 'licence and author recorded');
  assert.ok(S.classes.filter(c => c.side === 'rep').length >= 8 && S.classes.filter(c => c.side === 'cis').length >= 8);
  const src = fs.readFileSync('map-fleet.js', 'utf8');
  assert.doesNotMatch(src, /Republic at War|Empire at War|(^|[^а-яё])мод(а|е|у|ом|ы)?([^а-яё]|$)|урон|броня|щит \d|стоимост|кредит/i);
});

test('map ships in orbit (update 99): visible fleets fly around the planet — capped per class, big ships first, behind/in front of the planet, stopped on close', async () => {
  const data = {isOwner: false, open: true, planets: [], news: [], edit: null, control: {},
    fleets: [
      {id: 1, planet: 'kamino', side: 'rep', name: 'Охрана', note: '', visible: 'all', ships: [['venator', 7], ['arc170', 40], ['v19', 3], ['pelta', 2]]},
      {id: 2, planet: 'kamino', side: 'rep', name: 'Резерв', note: '', visible: 'all', ships: [['venator', 2], ['unknown', 5], ['laat', 0]]},
      {id: 3, planet: 'kamino', side: 'cis', name: 'Разведка', note: '', visible: 'all', ships: [['munificent', 1], ['vulture', 30]]},
      {id: 4, planet: 'geonosis', side: 'cis', name: 'Армада', note: '', visible: 'all',
        ships: [['providence', 9], ['lucrehulk', 9], ['subjugator', 9], ['recusant', 9], ['munificent', 9], ['tri', 9]]}
    ]};
  const pg = cloudPage({hash: '#kamino', data});
  await pg.tick(60);
  const {d, api} = pg;
  const byIdP = id => api.planets.find(p => p.id === id);
  const fl = api.flyersOf(byIdP('kamino'), false);
  const count = (side, id) => fl.filter(f => f.side === side && f.id === id).length;
  assert.equal(count('rep', 'venator'), 3, 'at most 3 capital ships of a class, even across fleets');
  assert.equal(count('rep', 'pelta'), 2);
  assert.equal(count('rep', 'arc170'), 1, 'fighters: one flight per class');
  assert.equal(count('rep', 'v19'), 1);
  assert.equal(count('rep', 'laat'), 0, 'zero count — nothing flies');
  assert.equal(count('cis', 'munificent'), 1);
  assert.equal(count('cis', 'vulture'), 1);
  assert.ok(fl.every(f => /^assets\/ships\/[a-z0-9]+\.webp$/.test(f.img) && ['big', 'ship', 'small'].includes(f.role)));
  const order = {big: 0, ship: 1, small: 2};
  assert.ok(fl.every((f, i) => !i || order[fl[i - 1].role] <= order[f.role]), 'big ships first');
  // Общий предел: 10, на телефоне 5 — и крупные остаются, а истребители отпадают первыми.
  const many = api.flyersOf(byIdP('geonosis'), false), few = api.flyersOf(byIdP('geonosis'), true);
  assert.equal(many.length, 10);
  assert.equal(few.length, 5);
  assert.ok(few.every(f => f.role === 'big'));
  assert.equal(api.flyersOf(byIdP('naboo'), false).length, 0, 'no fleet — no ships');
  // Слой кораблей досье: есть в обеих версиях карты, мышь проходит насквозь. На орбите (обновление 104) корабли — в рамках флотов.
  for (const page of ['map.html', 'map-cis.html']) {
    const h = fs.readFileSync(page, 'utf8');
    assert.doesNotMatch(h, /id="orbitShips"/);
    assert.match(h, /<canvas id="dosShips" class="ships-fly" aria-hidden="true" hidden><\/canvas>/);
  }
  assert.match(fs.readFileSync('map.css', 'utf8'), /\.ships-fly \{[^}]*pointer-events: none/);
  api.openOrbit(byIdP('kamino'));
  await pg.tick(120);
  assert.ok(d.getElementById('orbitSky'), 'ships hang over the planet on their own canvas');
  assert.ok(api.ships.orbit, 'ships drawn');
  api.closeOrbit();
  assert.equal(api.ships.orbit, null, 'cleared when the orbit closes');
  api.openOrbit(byIdP('naboo'));
  await pg.tick(120);
  assert.equal(api.ships.orbit, null, 'no fleets — no ships');
  assert.match(d.getElementById('orbitFleets').textContent, /флотов нет/);
  api.closeOrbit();
  api.openDossier(byIdP('geonosis'));
  await pg.tick(120);
  assert.ok(api.ships.dossier, 'ships fly in the dossier too');
  assert.equal(d.getElementById('dosShips').hidden, false);
  api.closeDossier();
  assert.equal(api.ships.dossier, null);
  pg.w.close();

  // Рисование (в Node, с поддельным холстом): за планетой корабль обрезается по диску, нос — по ходу движения.
  const Art = require('../map-planet.js');
  const calls = [];
  const ctx = new Proxy({}, {get: (t, k) => k in t ? t[k] : (/create(Linear|Radial)Gradient/.test(k) ? () => ({addColorStop() {}}) : (...a) => calls.push([k, ...a])), set: (t, k, v) => { t[k] = v; return true; }});
  const prevImage = global.Image;
  global.Image = class { set src(v) { this._s = v; this.naturalWidth = 360; this.naturalHeight = 120; if (this.onload) this.onload(); } get src() { return this._s; } };
  const canvas = {width: 600, height: 600, getContext: () => ctx, getBoundingClientRect: () => ({width: 600, height: 600})};
  const fb = Art.flyby(canvas, {ships: [{img: 'assets/ships/x1.webp', role: 'big', side: 'rep'}, {img: 'assets/ships/x2.webp', role: 'small', side: 'cis'}], body: 0.25, seed: 't'});
  assert.equal(fb.count, 4, 'a capital ship + a flight of three fighters');
  let behind = 0, front = 0;
  for (let i = 0; i < 6; i++) {
    calls.length = 0;
    fb.draw();
    const clips = calls.filter(c => c[0] === 'clip').length, imgs = calls.filter(c => c[0] === 'drawImage').length;
    assert.equal(imgs, 4);
    behind += clips; front += imgs - clips;
    await new Promise(r => setTimeout(r, 30));
  }
  assert.ok(front > 0, 'some ships pass in front of the planet');
  assert.ok(calls.some(c => c[0] === 'scale'), 'sprites are flipped / squashed by direction');
  fb.destroy();
  assert.equal(Art.flyby({getContext: () => null}).count, 0, 'no canvas — does nothing');
  if (prevImage === undefined) delete global.Image; else global.Image = prevImage;
  assert.ok(behind > 0, "some ships pass behind the planet (clipped by its disc)");
});

test('map 3D ships (update 100): every class has a 24-view turntable; the view follows the course on the orbit; planet shadow; no blending ghosts', async () => {
  const w = {};
  new Function('window', fs.readFileSync('map-fleet.js', 'utf8'))(w);
  const S = w.VocGalaxyShips, Art = require('../map-planet.js');
  for (const c of S.classes) {
    assert.ok(c.spin, c.id + ': turntable');
    assert.equal(c.spin.src, 'assets/ships/3d/' + c.id + '.webp');
    assert.equal(c.spin.n, 24); assert.equal(c.spin.cols, 6);
    const b = fs.readFileSync(c.spin.src);
    assert.ok(b.length > 20e3 && b.length < 160e3, c.id + ': ' + b.length + ' bytes');
    assert.equal(b.toString('ascii', 0, 4) + b.toString('ascii', 8, 12), 'RIFFWEBP');
    assert.equal(b.toString('ascii', 12, 16), 'VP8X', 'with transparency');
    assert.equal(b.readUIntLE(24, 3) + 1, c.spin.w * 6, c.id + ': 6 views in a row');
    assert.equal(b.readUIntLE(27, 3) + 1, c.spin.h * 4, c.id + ': 4 rows');
    assert.ok(c.spin.len > 0 && c.spin.len <= c.spin.w);
    assert.ok(c.spin.w >= (c.role === 'small' ? 120 : 190), 'sharp enough');
  }
  // Курс: на ближней половине орбиты корабль идёт вправо бортом (кадр 0), справа уходит от нас (кормой к нам, кадр 6),
  // на дальней — влево (кадр 12), слева идёт на нас (носом к нам, кадр 18).
  const fr = a => Art.flyFrame(a, 24).i;
  assert.equal(fr(Math.PI / 2), 0);
  assert.equal(fr(0), 6);
  assert.equal(fr(-Math.PI / 2), 12);
  assert.equal(fr(Math.PI), 18);
  assert.equal(fr(Math.PI / 2 - 0.01), 0, 'nearest view, not the next one');
  assert.ok(Art.flyHeading(-1) >= 0 && Art.flyHeading(10) < Math.PI * 2);
  // Тень: свет слева-спереди-сверху, как у шара. Справа за планетой — тень, слева спереди — свет.
  assert.equal(Art.flyShade(-1.6, 0, 0.5), 1);
  assert.ok(Art.flyShade(1.2, -0.6, -1.4) < 0.4, 'in the planet shadow');
  assert.equal(Art.flyShade(0, 3, -2), 1, 'far above the shadow');
  // Рисование вертушки: из листа берётся ровно один кадр (без двойной картинки), огонь двигателей и след — светом.
  const calls = [], ops = new Set();
  const ctx = new Proxy({}, {get: (t, k) => k in t ? t[k] : (/create(Linear|Radial)Gradient/.test(k) ? () => ({addColorStop() {}}) : (...a) => calls.push([k, ...a])),
    set: (t, k, v) => { if (k === 'globalCompositeOperation') ops.add(v); t[k] = v; return true; }});
  const prevImage = global.Image;
  global.Image = class { set src(v) { this._s = v; this.naturalWidth = 1440; this.naturalHeight = 600; if (this.onload) this.onload(); } get src() { return this._s; } };
  const canvas = {width: 800, height: 800, getContext: () => ctx, getBoundingClientRect: () => ({width: 800, height: 800})};
  const v = S.byId.venator;
  const fb = Art.flyby(canvas, {ships: [{img: v.img, spin: v.spin, role: 'big', side: 'rep'}], body: 0.25, seed: 'spin'});
  calls.length = 0;
  fb.draw(Date.now());
  const img = calls.filter(c => c[0] === 'drawImage');
  assert.equal(img.length, 1, 'one view per ship');
  assert.equal(img[0].length, 10, 'cut from the sheet');
  assert.equal(img[0][4], 240); assert.equal(img[0][5], 150);
  assert.equal(img[0][2] % 240, 0); assert.equal(img[0][3] % 150, 0);
  assert.ok(ops.has('lighter'), 'glowing engines and trail');
  assert.ok(calls.some(c => c[0] === 'quadraticCurveTo'), 'engine trail along the orbit');
  fb.destroy();
  if (prevImage === undefined) delete global.Image; else global.Image = prevImage;
  // Флоты на карте отдают вертушку кораблям, которые летают.
  const pg = cloudPage({hash: '#kamino', data: {isOwner: false, open: true, planets: [], news: [], edit: null, control: {},
    fleets: [{id: 1, planet: 'kamino', side: 'rep', name: 'Охрана', note: '', visible: 'all', ships: [['venator', 1], ['arc170', 5]]}]}});
  await pg.tick(60);
  const fl = pg.api.flyersOf(pg.api.planets.find(p => p.id === 'kamino'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(fl.map(f => f.spin && f.spin.src))), ['assets/ships/3d/venator.webp', 'assets/ships/3d/arc170.webp']);
  pg.w.close();
  assert.match(fs.readFileSync('assets/ships/CREDITS.md', 'utf8'), /3d/, 'turntables credited too');
});

test('map update 101: real week of the year with the year («новый год» on week 1); comfortable menu (close button, backdrop, Escape, section jumps); four sides with the news reason; the orbiting station is named; developer request and Arena chat link for the owner; orbit ships never overlap', async () => {
  const now = Date.now();
  const data = {isOwner: true, open: true, edit: {rep: true, cis: true}, planets: [], news: [],
    settings: {open: true, ai: true, voc: true, cis: true, dailyLimit: 40, chatUrl: 'https://arena.ai/c/chat-1'},
    status: {queue: 0, today: 0, war: 3, warToday: 2, log: [{at: now - 60e3, result: 'control', detail: 'Кашиик: Республика → КНС', title: 'Флот КНС у Кашиика'}]},
    control: {kashyyyk: 'cis', tatooine: 'hutt', utapau: 'neutral', coruscant: 'rep', bad: 'empire'},
    controlWhy: {kashyyyk: 'Флот КНС у Кашиика', ghost: 'x'}, fleets: []};
  const pg = cloudPage({data, hash: '#kashyyyk'});
  await pg.tick(80);
  const {d, api, planet, click, calls, w} = pg;
  // Неделя: настоящий календарь (ISO), год рядом; после 52-й/53-й — снова 1-я с отметкой «новый год».
  const wk = s => JSON.parse(JSON.stringify(api.week(new Date(s).getTime())));
  assert.deepEqual(wk('2026-12-04T12:00:00'), {n: 49, year: 2026, total: 53});
  assert.deepEqual(wk('2026-12-31T12:00:00'), {n: 53, year: 2026, total: 53});
  assert.deepEqual(wk('2027-01-01T12:00:00'), {n: 53, year: 2026, total: 53}, 'Friday 1 January still belongs to the last week');
  assert.deepEqual(wk('2027-01-04T12:00:00'), {n: 1, year: 2027, total: 52});
  assert.deepEqual(wk('2027-12-31T12:00:00'), {n: 52, year: 2027, total: 52});
  const cur = api.week();
  assert.match(d.querySelector('.st-week').textContent, new RegExp('НЕДЕЛЯ: ' + cur.n + '· ' + cur.year));
  // Меню: кнопка открывает, крестик, затемнение и Escape закрывают; быстрые переходы к разделам.
  const side = d.getElementById('side'), back = d.getElementById('sideBack');
  click(d.getElementById('sideToggle'));
  assert.ok(side.classList.contains('open'));
  assert.equal(back.hidden, false);
  assert.deepEqual([...side.querySelectorAll('[data-jump]')].map(b => b.getAttribute('data-jump')), ['newsSection', 'sideShow', 'sideRegions', 'sideTypes']);
  assert.ok([...side.querySelectorAll('[data-jump]')].every(b => d.getElementById(b.getAttribute('data-jump'))));
  click(back);
  assert.ok(!side.classList.contains('open') && back.hidden);
  click(d.getElementById('sideToggle'));
  click(d.getElementById('sideClose'));
  assert.ok(!side.classList.contains('open'));
  click(d.getElementById('sideToggle'));
  assert.equal(d.getElementById('panel').hidden, false);
  d.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.ok(!side.classList.contains('open'), 'Escape closes the menu first');
  assert.equal(d.getElementById('panel').hidden, false, '…and keeps the planet card');
  // Четыре стороны: кольца, фильтры, причина из новости.
  assert.ok(planet('tatooine').classList.contains('ctl-hutt'));
  assert.ok(planet('utapau').classList.contains('ctl-neutral'));
  assert.deepEqual(JSON.parse(JSON.stringify(api.control)), {kashyyyk: 'cis', tatooine: 'hutt', utapau: 'neutral', coruscant: 'rep'});
  const chips = [...d.querySelectorAll('#viewFilter [data-show]')].map(b => b.getAttribute('data-show'));
  for (const k of ['rep', 'cis', 'neutral', 'hutt', 'free']) assert.ok(chips.includes(k), k);
  click(d.querySelector('#viewFilter [data-show="hutt"]'));
  assert.ok(!planet('tatooine').classList.contains('dim') && planet('coruscant').classList.contains('dim'));
  click(d.querySelector('#viewFilter [data-show="hutt"]'));
  const panel = d.getElementById('panel');
  assert.match(panel.textContent, /Контроль: КНС/);
  assert.doesNotMatch(panel.querySelector('.p-ctl').textContent, /новости|ИИ/i);
  assert.deepEqual([...panel.querySelectorAll('.ctl-set button')].map(b => b.getAttribute('data-ctl')), ['rep', 'cis', 'neutral', 'hutt', '']);
  click(panel.querySelector('.ctl-set [data-ctl="hutt"]'));
  await pg.tick(30);
  assert.deepEqual(calls.filter(c => c[0] === 'control_set').pop()[1], {planet: 'kashyyyk', side: 'hutt'});
  // Станция у планеты с верфью — подписана на орбите.
  api.openOrbit(api.planets.find(p => p.id === 'kuat'));
  assert.match(d.getElementById('orbitInfo').textContent, /На орбите.*верф/);
  api.closeOrbit();
  // Владелец: журнал «что поменялось и по какой новости», заявка разработчику (GitHub), ссылка на чат в Арене.
  const own = d.getElementById('ownerSection');
  assert.match(own.textContent, /Сводки о захватах: в очереди 3, сегодня 2/);
  assert.match(own.textContent, /Кашиик: Республика → КНС — «Флот КНС у Кашиика»/);
  assert.equal(own.querySelector('.own-chat').getAttribute('href'), 'https://arena.ai/c/chat-1');
  // Обновление 103: заявка разработчику сохраняется прямо на сайте (без GitHub).
  const req = own.querySelector('form.dev-req');
  req.elements.title.value = '  Добавить   планету Зерон ';
  req.elements.body.value = 'Её назвали в новости';
  req.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await pg.tick(30);
  assert.deepEqual(calls.filter(c => c[0] === 'request_add').pop()[1], {title: 'Добавить планету Зерон', details: 'Её назвали в новости', place: 'карта Республики, планета «Кашиик»'});
  assert.doesNotMatch(fs.readFileSync('map.js', 'utf8'), /issues\/new|Submit new issue/, 'no GitHub round trip any more');
  const chat = own.querySelector('form.chat-url');
  chat.elements.url.value = 'javascript:alert(1)';
  chat.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await pg.tick(20);
  assert.ok(!calls.some(c => c[0] === 'settings'), 'bad link refused');
  d.getElementById('ownerSection').querySelector('form.chat-url').elements.url.value = 'https://arena.ai/c/chat-2';
  d.getElementById('ownerSection').querySelector('form.chat-url').dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  await pg.tick(30);
  assert.deepEqual(calls.filter(c => c[0] === 'settings').pop()[1], {chatUrl: 'https://arena.ai/c/chat-2'});
  w.close();

  // Корабли на орбите не налезают друг на друга: одна скорость на всех, места поделены поровну, соседи — на разных полосах.
  const fw = {};
  new Function('window', fs.readFileSync('map-fleet.js', 'utf8'))(fw);
  const S = fw.VocGalaxyShips.byId, Art = require('../map-planet.js');
  const prevImage = global.Image;
  global.Image = class { set src(v) { this._s = v; this.naturalWidth = 1440; this.naturalHeight = 600; if (this.onload) this.onload(); } get src() { return this._s; } };
  const canvas = {width: 1000, height: 1000, getContext: () => new Proxy({}, {get: () => () => ({addColorStop() {}}), set: () => true}), getBoundingClientRect: () => ({width: 1000, height: 1000})};
  for (const ids of [['venator', 'venator', 'victory', 'acclamator'], ['venator', 'victory', 'arc170', 'v19', 'pelta'],
    ['venator', 'venator', 'venator', 'victory', 'victory', 'acclamator', 'acclamator', 'pelta', 'pelta', 'arquitens'],
    ['providence', 'lucrehulk', 'munificent', 'munificent', 'vulture', 'tri', 'hyena', 'recusant', 'recusant', 'c9979']]) {
    for (const body of [0.25 / 1.7, 0.43 / 1.7]) {
      const fb = Art.flyby(canvas, {ships: ids.map(id => ({img: S[id].img, spin: S[id].spin, role: S[id].role, side: S[id].side})), body, seed: ids.join()});
      let worst = Infinity;
      for (let s = 0; s < 240; s++) {
        const pts = fb.layout(1e6 + s * 350);
        for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
          if (pts[i].unit === pts[j].unit) continue;
          const L = (pts[i].L + pts[j].L) / 2;
          worst = Math.min(worst, Math.max(Math.abs(pts[i].x - pts[j].x) / L, Math.abs(pts[i].y - pts[j].y) / (L * 0.4)));
        }
      }
      fb.destroy();
      assert.ok(worst >= 1, ids.length + ' ships: no overlap (' + worst.toFixed(2) + ')');
    }
  }
  if (prevImage === undefined) delete global.Image; else global.Image = prevImage;
});

test('map update 102: the orbital shipyard is a real 3D station sheet (24 views, credited), soft lights without hard blinking; the minimap moves away from the open menu; news without a picture get a side-coloured badge', () => {
  const src = fs.readFileSync('map-planet.js', 'utf8');
  assert.match(src, /src: 'assets\/stations\/station\.webp', w: 180, h: 216, n: 24, cols: 6/);
  assert.ok(fs.existsSync('assets/stations/station.webp'), 'station sheet exists');
  const buf = fs.readFileSync('assets/stations/station.webp');
  assert.equal(buf.slice(0, 4).toString(), 'RIFF');
  assert.equal(buf.slice(8, 12).toString(), 'WEBP');
  assert.ok(buf.length < 120000, 'station sheet stays light: ' + buf.length);
  const dock = src.slice(src.indexOf('function dock('), src.indexOf('function band('));
  assert.match(dock, /shipImage\(STATION\.src\)/, 'station drawn from the sheet');
  assert.match(dock, /flyShade\(/, 'station darkens in the planet shadow');
  assert.doesNotMatch(dock, /blink|Math\.floor\(Date\.now\(\) \/ \d+\)/, 'no hard blinking');
  assert.match(dock, /Math\.sin\(t \* TAU/, 'the beacon breathes smoothly');
  const credits = fs.readFileSync('assets/ships/CREDITS.md', 'utf8');
  assert.match(credits, /stations\/station\.webp/);
  assert.match(credits, /obstacles_3d\/station/);
  assert.match(credits, /CC BY-NC-SA 4\.0/);
  const css = fs.readFileSync('map.css', 'utf8');
  assert.match(css, /body\.side-open \.mini \{ left: 344px; \}/, 'minimap moves right of the open menu');
  assert.match(css, /\.news-item\.s-cis \.ni-ph/, 'КНС news badge is red');
});

test('map update 103: developer requests live on the site (save, list with statuses, copy for the chat marks them sent, done, delete); planets no longer spin; the orbit opens with a zoom from the map; the fleet stands as a blockade; tiny 3D ships fly around planets on the galaxy map', async () => {
  const now = Date.now();
  const data = {isOwner: true, open: true, edit: {rep: true, cis: true}, planets: [], news: [],
    settings: {open: true, ai: true, voc: true, cis: true, dailyLimit: 40, chatUrl: ''}, status: {queue: 0, today: 0, log: []},
    requests: [{id: 7, title: 'Сделать заявки на сайте', details: 'Без GitHub', place: 'карта Республики', status: 'new', at: now - 60e3},
      {id: 6, title: 'Новая <b>станция</b>', details: '', place: '', status: 'new', at: now - 120e3},
      {id: 5, title: 'Красивее меню', details: '', place: '', status: 'sent', at: now - 86400e3},
      {id: 4, title: 'Убрать пинги', details: '', place: '', status: 'done', at: now - 3 * 86400e3},
      {id: 'x', bad: true}],
    control: {kuat: 'rep', christophsis: 'rep'},
    fleets: [{id: 1, planet: 'kuat', side: 'rep', name: 'Флот', note: '', visible: 'all', ships: [['venator', 2], ['victory', 1], ['arc170', 12], ['pelta', 1]]},
      {id: 2, planet: 'christophsis', side: 'rep', name: 'Флот', note: '', visible: 'all', ships: [['venator', 2]]},
      {id: 3, planet: 'christophsis', side: 'cis', name: 'Блокада', note: '', visible: 'all', ships: [['munificent', 2], ['recusant', 1], ['vulture', 20]]}]};
  const pg = cloudPage({data, hash: '#kuat'});
  await pg.tick(80);
  const {d, w, api, calls, click} = pg;
  const own = () => d.getElementById('ownerSection');
  const items = [...own().querySelectorAll('.req-list .req')];
  assert.equal(items.length, 4, 'broken rows skipped');
  assert.match(items[0].textContent, /Сделать заявки на сайте.*Новая.*Без GitHub/);
  assert.ok(own().querySelector('.req-list').innerHTML.includes('&lt;b&gt;'), 'request text is escaped');
  assert.match(items[2].textContent, /Передана/);
  assert.match(items[3].textContent, /Готово/);
  assert.ok(items[3].classList.contains('req-done'));
  const copyBtn = own().querySelector('[data-req="copy"]');
  assert.match(copyBtn.textContent, /Скопировать для чата \(2\)/);
  let copied = '';
  Object.defineProperty(w.navigator, 'clipboard', {configurable: true, value: {writeText: async t => { copied = t; }}});
  click(copyBtn);
  await pg.tick(40);
  assert.match(copied, /^Заявки с карты Галактики \(2\):\n1\. Сделать заявки на сайте\n {3}Без GitHub\n {3}\(карта Республики\)\n2\. Новая <b>станция<\/b>$/);
  assert.deepEqual(calls.filter(c => c[0] === 'request_status').pop()[1], {ids: [7, 6], status: 'sent'});
  click(own().querySelector('[data-req="done"][data-id="5"]'));
  await pg.tick(30);
  assert.deepEqual(calls.filter(c => c[0] === 'request_status').pop()[1], {id: '5', status: 'done'});
  click(own().querySelector('[data-req="new"][data-id="4"]'));
  await pg.tick(30);
  assert.deepEqual(calls.filter(c => c[0] === 'request_status').pop()[1], {id: '4', status: 'new'});
  w.confirm = () => true;
  click(own().querySelector('[data-req="delete"][data-id="6"]'));
  await pg.tick(30);
  assert.deepEqual(calls.filter(c => c[0] === 'request_delete').pop()[1], {id: '6'});
  data.requests = [];
  pg.state.requests = [];
  click(own().querySelector('[data-req="delete"][data-id="7"]'));
  await pg.tick(30);
  assert.match(own().textContent, /Заявок пока нет/);
  assert.ok(own().querySelector('[data-req="copy"]').disabled);

  // Планеты не крутятся: нет кнопки вращения, шары без вращения и без перетаскивания.
  assert.equal(d.getElementById('orbitSpin'), null);
  for (const f of ['map.html', 'map-cis.html']) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /orbitSpin|тяните, чтобы повернуть/);
  const js = fs.readFileSync('map.js', 'utf8');
  for (const m of js.matchAll(/Art\.scene\([^;]+;/g)) assert.match(m[0], /spin: 0, interactive: false/, m[0]);
  // Приближение: орбита открывается с анимацией из точки планеты на карте.
  api.openOrbit(api.planets.find(p => p.id === 'kuat'));
  await pg.tick(20);
  assert.match(fs.readFileSync('map.css', 'utf8'), /@keyframes orbit-zoom \{ from \{ translate: var\(--zx, 0\) var\(--zy, 0\); scale: 0\.06/);
  assert.match(js, /function zoomFrom\(p\)/);
  assert.match(js, /blockade: true/);
  // Маленькие корабли на общей карте: до трёх, крупные первыми, при двух сторонах — обе.
  const fly = id => JSON.parse(JSON.stringify(api.planets.find(p => p.id === id).flyers.map(f => f.side + ':' + f.id)));
  assert.deepEqual(fly('kuat'), ['rep:venator', 'rep:victory', 'rep:pelta']);
  assert.deepEqual(fly('christophsis'), ['rep:venator', 'cis:recusant', 'cis:munificent']);
  assert.deepEqual(fly('naboo'), []);
  w.close();

  // Блокада: корабли стоят на месте полукругом перед планетой, КНС справа, Республика слева, не налезают друг на друга.
  const Art = require('../map-planet.js');
  const fw = {};
  new Function('window', fs.readFileSync('map-fleet.js', 'utf8'))(fw);
  const S = fw.VocGalaxyShips.byId;
  const prevImage = global.Image;
  global.Image = class { set src(v) { this._s = v; this.naturalWidth = 1440; this.naturalHeight = 600; if (this.onload) this.onload(); } get src() { return this._s; } };
  const canvas = {width: 1000, height: 1000, getContext: () => new Proxy({}, {get: () => () => ({addColorStop() {}}), set: () => true}), getBoundingClientRect: () => ({width: 1000, height: 1000})};
  const ships = ['venator', 'victory', 'munificent', 'recusant', 'pelta', 'vulture'].map((id, i) => ({img: S[id].img, spin: S[id].spin, role: S[id].role, side: i % 2 ? 'cis' : 'rep'}));
  const fb = Art.flyby(canvas, {ships, body: 0.43 / 1.7, seed: 'christophsis', blockade: true});
  const a = fb.layout(Date.now()), b = fb.layout(Date.now() + 20000);
  fb.destroy();
  assert.deepEqual(a.map(p => [Math.round(p.x), Math.round(p.y)]), b.map(p => [Math.round(p.x), Math.round(p.y)]), 'the blockade does not move');
  assert.ok(a.every(p => p.z >= 0), 'all in front of the planet');
  const cisX = a.filter(p => p.side === 'cis').map(p => p.x), repX = a.filter(p => p.side === 'rep').map(p => p.x);
  assert.ok(cisX.length && repX.length && Math.min(...cisX) > Math.max(...repX), 'КНС on the right, Республика on the left');
  const byUnit = {};
  a.forEach(p => { (byUnit[p.unit] = byUnit[p.unit] || []).push(p); });
  const leads = Object.values(byUnit).map(g => g[0]);
  for (let i = 0; i < leads.length; i++) for (let j = i + 1; j < leads.length; j++) {
    const p = leads[i], q = leads[j];
    assert.ok(Math.hypot(p.x - q.x, (p.y - q.y) * 2.2) >= (p.L + q.L) / 2 * 0.8, 'blockade ships keep apart ' + i + '/' + j);
  }
  assert.equal(typeof Art.galaxyShips, 'function');
  assert.equal(Art.galaxyShips({getContext: () => null}).ok, false, 'no canvas — nothing breaks');
  if (prevImage === undefined) delete global.Image; else global.Image = prevImage;
});

test('map update 104–105: the orbit looks like a strategy galaxy screen — the edge of a huge planet behind, the fleet hangs over it as models (no frames), a piece of surface with the buildings in the middle (a city for city worlds), facts on the right; no zoom buttons; buildings only', async () => {
  for (const page of ['map.html', 'map-cis.html']) {
    const h = fs.readFileSync(page, 'utf8');
    for (const id of ['orbitCanvas', 'orbitSky', 'orbitDock', 'orbitFleets', 'orbitGround', 'orbitRidge', 'orbitPins', 'orbitBuild', 'orbitBuildDesc', 'orbitBuildCount', 'orbitInfo']) assert.match(h, new RegExp('id="' + id + '"'), page + ' ' + id);
    assert.doesNotMatch(h, /id="orbitIn"|id="orbitOut"|orbit-ui|orbit-build"/, page + ': no zoom buttons, buildings live under the surface');
    assert.ok(h.indexOf('id="orbitSky"') < h.indexOf('id="orbitGround"') && h.indexOf('id="orbitGround"') < h.indexOf('id="orbitBuild"'), page + ': fleet → surface → buildings');
  }
  const css = fs.readFileSync('map.css', 'utf8'), js = fs.readFileSync('map.js', 'utf8');
  assert.match(css, /#orbitCanvas \{ position: absolute; left: 50%; top: 30%; width: max\(150%, 980px\)/, 'the planet is a huge arc behind');
  assert.match(css, /\.og-slab \{[^}]*rotateX\(56deg\)/, 'surface in perspective');
  assert.match(css, /\.od-st \{[^}]*600% 400%/, 'one frame of the station sheet');
  assert.doesNotMatch(css + js, /fleet-slot|fs-tab|Флот ' \+ \(i \+ 1\)/, 'no fleet frames any more');
  assert.match(js, /bare: true/);
  assert.doesNotMatch(js, /zoomOrbit|orbitScale/);

  const fleets = [1, 2, 3, 4].map(i => ({id: i, planet: 'kuat', side: i === 4 ? 'cis' : 'rep', name: 'Флот ' + i, note: '', visible: 'all', ships: [['venator', 2], ['arc170', 12]]}));
  const base = {open: true, planets: [], news: [], settings: {open: true, ai: true, voc: true, cis: true, dailyLimit: 40}, status: {queue: 0, today: 0, log: []}, control: {kuat: 'rep'}};
  // Гость: подпись флота под кораблями (Республика слева), добавлять нельзя.
  const g = cloudPage({user: null, data: Object.assign({isOwner: false, edit: null, fleets: fleets.slice(0, 1)}, base)});
  await g.tick(60);
  g.api.openOrbit(g.api.planets.find(p => p.id === 'kuat'));
  await g.tick(80);
  const F = g.d.getElementById('orbitFleets');
  assert.equal(F.querySelectorAll('.fl-rep .fleet-panel.fp-rep').length, 1);
  assert.equal(F.querySelector('.fl-cis'), null);
  assert.equal(F.querySelector('[data-fadd]'), null, 'guests cannot add');
  assert.match(F.querySelector('.fp-ship').getAttribute('data-short'), /^Венатор$/);
  assert.ok(g.api.ships.orbit, 'ships hang over the planet');
  // Верфь висит рядом.
  assert.equal(g.d.getElementById('orbitDock').hidden, false);
  assert.match(g.d.getElementById('orbitDock').textContent, /Верф/);
  // Постройки: метки на участке и кружки внизу; ни войск, ни цифр.
  assert.equal(g.d.querySelectorAll('#orbitPins .og-pin').length, g.d.querySelectorAll('#orbitBuild .ob-item').length);
  assert.doesNotMatch(g.d.getElementById('orbit').textContent, /пехот|войск|отряд|танк|Доход|слот|бонус|Empire at War|Republic at War/i);
  g.api.openOrbit(g.api.planets.find(p => p.id === 'naboo'));
  await g.tick(60);
  assert.match(F.textContent, /флотов нет/);
  assert.equal(g.api.ships.orbit, null);
  g.w.close();
  // Редактор: Республика слева, КНС справа, между ними — «+ Флот».
  const e = cloudPage({data: Object.assign({isOwner: true, edit: {rep: true, cis: true}, fleets}, base)});
  await e.tick(60);
  e.api.openOrbit(e.api.planets.find(p => p.id === 'kuat'));
  await e.tick(80);
  const kids = [...e.d.getElementById('orbitFleets').children].map(n => n.className);
  assert.deepEqual(JSON.parse(JSON.stringify(kids)), ['fl-side fl-rep', 'fleet-add-mini', 'fl-side fl-cis']);
  assert.equal(e.d.querySelectorAll('#orbitFleets .fl-rep .fleet-panel').length, 3);
  e.w.close();

  // Рисунки: участок поверхности (цвет по планете, горизонт) и флот над планетой; без холста — не ломается.
  const Art = require('../map-planet.js');
  assert.equal(Art.ground({getContext: () => null}, null, {id: 'x', type: 'desert'}), null);
  assert.equal(Art.skyFleet({getContext: () => null}, [], {}).ok, false);
  const fake = () => {
    const c = {width: 0, height: 0, clientWidth: 0, ops: {}, isConnected: true};
    const ctx = new Proxy({}, {get: (t, k) => k === 'createImageData' || k === 'getImageData' ? (a, b, w, h) => ({data: new Uint8ClampedArray((w || a) * (h || b) * 4)}) :
      k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({addColorStop() {}}) : typeof k === 'string' && /^[a-z]/.test(k) && !/Style|Width|Operation/.test(k) ? () => { c.ops[k] = (c.ops[k] || 0) + 1; } : undefined, set: () => true});
    c.getContext = () => ctx;
    return c;
  };
  const land = fake(), ridge = fake();
  const avg = Art.ground(land, ridge, {id: 'tatooine', type: 'desert'}, 96, 60);
  assert.equal(land.width, 96); assert.equal(ridge.width, 96);
  assert.ok(avg[0] > avg[2], 'desert ground is warm');
  // Городской мир — кварталы и башни (прямоугольники), а не каменный рельеф.
  const city = fake(), sky = fake();
  Art.ground(city, sky, {id: 'coruscant', type: 'urban'}, 160, 100);
  assert.ok(city.ops.fillRect > 200, 'city blocks drawn');
  assert.ok(!city.ops.putImageData, 'no rocky noise on a city world');
  assert.ok(sky.ops.fillRect > 30, 'skyline of towers on the horizon');
  assert.ok(!sky.ops.putImageData, 'no mountains behind a city');
  const woods = fake();
  Art.ground(woods, fake(), {id: 'kashyyyk', type: 'forest'}, 120, 80);
  assert.ok(woods.ops.arc > 20, 'tree crowns in the forest');
  const prevImage = global.Image, prevRaf = global.requestAnimationFrame;
  global.Image = class { set src(v) { this._s = v; this.naturalWidth = 1080; this.naturalHeight = 576; this.complete = true; if (this.onload) this.onload(); } get src() { return this._s; } addEventListener(n, f) { if (n === 'load') f(); } };
  const fw = {};
  new Function('window', fs.readFileSync('map-fleet.js', 'utf8'))(fw);
  const V = fw.VocGalaxyShips.byId.venator, R = fw.VocGalaxyShips.byId.recusant;
  const art = fake();
  const res = Art.skyFleet(art, [{side: 'cis', ships: [{img: R.img, spin: R.spin, role: 'big'}]}, {side: 'rep', ships: [{img: V.img, spin: V.spin, role: 'big'}, {img: V.img, spin: V.spin, role: 'big'}]}], {});
  assert.equal(res.ok, true);
  assert.ok(art.ops.drawImage >= 3, 'every ship drawn');
  res.destroy();
  if (prevImage === undefined) delete global.Image; else global.Image = prevImage;
  if (prevRaf === undefined) delete global.requestAnimationFrame; else global.requestAnimationFrame = prevRaf;
});

test('map update 106: ships in the sky only when the planet has fleets (the sky is wiped on the way out); every planet has its own surface recipe; no floating control badge', async () => {
  const Art = require('../map-planet.js');
  const w = {};
  new Function('window', fs.readFileSync('map-data.js', 'utf8'))(w);
  const planets = w.VocGalaxyData.planets;
  // Рецепт есть у каждой планеты карты, двух одинаковых нет, все слова известны рисовальщику.
  const seen = new Set();
  for (const p of planets) {
    const r = Art.terrains[p.id];
    assert.ok(r, 'recipe for ' + p.id);
    assert.ok(!seen.has(r), 'unique recipe: ' + p.id);
    seen.add(r);
    const t = Art.terrainOf(p), words = r.split(/\s+/).length - 1;
    assert.equal(t.features.reduce((s, f) => s + f[1], 0), words - (p.type === 'urban' && !/\bcity\b|\bdeck\b/.test(r) ? -1 : 0), 'every word is drawn: ' + p.id);
  }
  // Новая планета без рецепта получает рецепт по типу и названию.
  const auto = Art.terrainOf({id: 'new-world', name: 'Новый мир', type: 'rocky'});
  assert.equal(auto.horizon, 'mtn');
  assert.ok(auto.features.length >= 3);
  // Карида — военный полигон: плацы, бункеры, дороги.
  assert.deepEqual(JSON.parse(JSON.stringify(Art.terrainOf({id: 'carida', type: 'rocky'}).features.map(f => f[0]))).filter(x => ['grounds', 'bunkers', 'roads'].includes(x)), ['grounds', 'roads', 'bunkers']);
  // Убранный флот стирает холст — иначе корабли прошлой планеты висят над планетой без флота.
  const fake = () => {
    const c = {width: 100, height: 60, clientWidth: 100, ops: {}, isConnected: true};
    const ctx = new Proxy({}, {get: (t, k) => k === 'createImageData' || k === 'getImageData' ? (a, b, ww, h) => ({data: new Uint8ClampedArray((ww || a) * (h || b) * 4)}) :
      k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({addColorStop() {}}) : typeof k === 'string' && /^[a-z]/.test(k) && !/Style|Width|Operation/.test(k) ? () => { c.ops[k] = (c.ops[k] || 0) + 1; } : undefined, set: () => true});
    c.getContext = () => ctx;
    return c;
  };
  const prevImage = global.Image;
  global.Image = class { set src(v) { this._s = v; this.naturalWidth = 1080; this.naturalHeight = 576; this.complete = true; } get src() { return this._s; } addEventListener(n, f) { if (n === 'load') f(); } };
  const fw = {};
  new Function('window', fs.readFileSync('map-fleet.js', 'utf8'))(fw);
  const V = fw.VocGalaxyShips.byId.venator, sky = fake();
  const res = Art.skyFleet(sky, [{side: 'rep', ships: [{img: V.img, spin: V.spin, role: 'big'}]}], {});
  const before = sky.ops.clearRect || 0;
  res.destroy();
  assert.ok((sky.ops.clearRect || 0) > before, 'destroy wipes the sky');
  if (prevImage === undefined) delete global.Image; else global.Image = prevImage;
  // Участки разные: военный полигон Кариды и пещеры-провалы Утапау рисуются по-разному.
  const a = fake(), b = fake();
  Art.ground(a, fake(), {id: 'carida', type: 'rocky'}, 120, 80);
  Art.ground(b, fake(), {id: 'utapau', type: 'rocky'}, 120, 80);
  assert.notDeepEqual(a.ops, b.ops);
  // В игре: после планеты с флотом у планеты без флота — ни кораблей, ни плашки посреди сцены.
  const js = fs.readFileSync('map.js', 'utf8'), css = fs.readFileSync('map.css', 'utf8');
  assert.match(js, /if \(!groups\.length\) \{[^}]*clearRect/);
  assert.match(css, /\.orbit-ctl \{ display: none !important; \}/);
  const fleets = [{id: 1, planet: 'kuat', side: 'rep', name: 'Флот', note: '', visible: 'all', ships: [['venator', 2]]}];
  const g = cloudPage({user: null, data: {open: true, planets: [], news: [], isOwner: false, edit: null, fleets, settings: {open: true, ai: true, voc: true, cis: true, dailyLimit: 40}, status: {queue: 0, today: 0, log: []}, control: {kuat: 'rep', carida: 'rep'}}});
  await g.tick(60);
  g.api.openOrbit(g.api.planets.find(p => p.id === 'kuat'));
  await g.tick(60);
  assert.ok(g.api.ships.orbit);
  g.api.openOrbit(g.api.planets.find(p => p.id === 'carida'));
  await g.tick(60);
  assert.equal(g.api.ships.orbit, null);
  assert.match(g.d.getElementById('orbitFleets').textContent, /флотов нет/);
  g.w.close();
});

test('map update 107: planets get relief, shine on water and ice and a soft atmosphere; stations, the asteroid field and the black holes are real lit 3D shapes; everything stays safe without a canvas', () => {
  const Art = require('../map-planet.js');
  // У шара есть высота и блеск: вода блестит, у газового гиганта рельефа почти нет.
  const sea = Art.texture({id: 'test-sea', type: 'ocean'}, 64);
  assert.ok(sea.hgt && sea.hgt.length === 64 * 32);
  assert.ok(sea.spec && Math.max(...sea.spec) > 100, 'water shines');
  const gas = Art.texture({id: 'test-gas', type: 'gas'}, 64), rock = Art.texture({id: 'test-rock', type: 'rocky'}, 64);
  assert.ok(gas.bump < rock.bump);
  assert.ok(!rock.spec || Math.max(...rock.spec) < Math.max(...sea.spec));
  // Особые объекты считаются как настоящие тела: у станции есть свет, тень и прозрачный фон вокруг.
  for (const [k, id] of [['station', 'centerpoint-station'], ['wheel', 'the-wheel'], ['ring', 'ringo-vinda'], ['maw', 'the-maw']]) {
    const m = Art.models[k]({id, type: 'rocky'}), px = m.pixel(), out = [0, 0, 0, 0];
    let lit = 0, empty = 0, tones = new Set();
    for (let y = -1; y <= 1; y += 0.1) for (let x = -1; x <= 1; x += 0.1) {
      px(x, y, out, 0.01);
      if (out[3] > 0.5) { lit++; tones.add(Math.round((out[0] + out[1] + out[2]) * 8)); } else empty++;
    }
    assert.ok(lit > 10 && empty > 10, k + ': shape with space around it');
    assert.ok(tones.size > 6, k + ': light and shadow');
  }
  // Без холста (или со «слепым» холстом) ничего не падает.
  for (const id of ['centerpoint-station', 'the-wheel', 'ringo-vinda', 'the-maw', 'roche-asteroids']) {
    const s = Art.scene({getContext: () => null, width: 10, height: 10}, {id, type: 'rocky'}, 200, {});
    assert.equal(typeof s.destroy, 'function');
    s.destroy();
  }
  const blind = {width: 10, height: 10, getContext: () => ({save() {}, restore() {}, clearRect() {}, fillRect() {}})};
  const b = Art.scene(blind, {id: 'the-maw', type: 'dark'}, 240, {});
  b.destroy();
  // Огромное кольцо вместо тени вокруг шара в досье больше не рисуется.
  assert.doesNotMatch(fs.readFileSync('map.css', 'utf8'), /\.dos-art::before \{[^}]*box-shadow/);
});

test('map update 108: every building is a small lit 3D model (on the surface and in the row below; icons until it is ready); the orbital shipyard is an open dock with a ship inside; no endless redraw', () => {
  const Art = require('../map-planet.js');
  const js = fs.readFileSync('map.js', 'utf8'), css = fs.readFileSync('map.css', 'utf8');
  // У каждого значка постройки есть своя модель.
  const icons = [...js.slice(js.indexOf('var ICON = {'), js.indexOf('function icon(')).matchAll(/^\s+(\w+): '/gm)].map(m => m[1]);
  assert.ok(icons.length > 25);
  for (const ic of icons) assert.ok(Art.buildingKinds[ic], 'model for ' + ic);
  // Модель — объём со светом и тенью и пустым фоном вокруг; цвет стен — по планете.
  const look = (m, n) => {
    const px = Art.march(m), out = [0, 0, 0, 0], tones = new Set(); let lit = 0, empty = 0;
    for (let y = -1; y <= 1; y += 2 / n) for (let x = -1; x <= 1; x += 2 / n) { px(x, y, out, 0.01); if (out[3]) { lit++; tones.add(Math.round((out[0] + out[1] + out[2]) / 12)); } else empty++; }
    return {lit, empty, tones: tones.size};
  };
  for (const ic of ['palace', 'temple', 'shield', 'port', 'hive', 'seacity']) {
    const r = look(Art.models.building(ic, {id: 'tatooine', type: 'desert'}), 24);
    assert.ok(r.lit > 40 && r.empty > 40 && r.tones > 8, ic);
  }
  const sand = Art.models.building('palace', {id: 'a', type: 'desert'}), ice = Art.models.building('palace', {id: 'a', type: 'ice'});
  const ps = Art.march(sand), pi = Art.march(ice), o1 = [0, 0, 0, 0], o2 = [0, 0, 0, 0];
  ps(0.05, 0.1, o1, 0.01); pi(0.05, 0.1, o2, 0.01);
  assert.notDeepEqual(o1, o2, 'walls take the colour of the planet');
  const yard = look(Art.models.yard(0.5), 30);
  assert.ok(yard.lit > 60 && yard.tones > 10, 'shipyard dock with a ship');
  // Без холста ничего не падает и ничего не считается.
  assert.equal(Art.building('palace', {id: 'x', type: 'desert'}, 64, () => assert.fail('no canvas')), null);
  assert.equal(Art.yard(0, 64, () => assert.fail('no canvas')), null);
  // Готовая верфь рисуется сразу, расчёт заказывается один раз (иначе сцена перерисовывалась бы без конца).
  const src = fs.readFileSync('map-planet.js', 'utf8'), dock = src.slice(src.indexOf('function dock('), src.indexOf('function yardDraw('));
  assert.match(dock, /spriteReady\('yard:/);
  assert.match(dock, /if \(!spr\) yard\(/);
  // На экране орбиты: модели на участке и в кружках внизу, пока считаются — значки; верфь справа сверху.
  // (с обновления 109 модели на участке рисуются отдельным холстом — см. тест 109)
  assert.match(js, /class="ob-model"/);
  assert.match(js, /Art\.building\(b\.icon, p, mpx/);
  assert.match(js, /Art\.yard\(/);
  assert.match(css, /\.orbit-dock\.ready \.od-cv \{ display: block; \}/);
});

test('map update 109: building models stand straight on the surface (own canvas above the tile, no skew), nearer ones bigger, soft shadow instead of a grey disc; the picked one gets a gold ring; fields, pits and water have ragged edges; the ground shipyard is a slipway with cranes', async () => {
  const Art = require('../map-planet.js');
  const js = fs.readFileSync('map.js', 'utf8'), css = fs.readFileSync('map.css', 'utf8');
  for (const page of ['map.html', 'map-cis.html']) assert.match(fs.readFileSync(page, 'utf8'), /<\/div>(<canvas id="orbitFx"><\/canvas>)?<canvas id="orbitModels"><\/canvas><\/div>/, page);
  assert.match(css, /#orbitModels \{[^}]*pointer-events: none/);
  assert.match(css, /\.og-scale \{[^}]*width: 40px/);
  assert.doesNotMatch(js, /class="og-model"/, 'no more tilted pictures inside the tile');
  // Размер берётся у метки в перспективе, дальние рисуются первыми, тень и кольцо выбора.
  const fn = js.slice(js.indexOf('function drawOrbitModels('), js.indexOf('function pickBuilding('));
  assert.match(fn, /sr\.width \/ zoom \/ 40/);
  assert.match(fn, /list\.sort\(function \(a, b\) \{ return a\.y - b\.y; \}\)/);
  assert.match(fn, /createRadialGradient/);
  assert.match(fn, /if \(m\.on\)/);
  assert.match(js, /function pickBuilding\(i\) \{[\s\S]{0,600}drawOrbitModels\(\);/);
  // Без серого круга: у построек нет площадки, точка «земли» известна.
  assert.ok(Art.buildingFoot > 0.7 && Art.buildingFoot < 0.8);
  const px = Art.march(Art.models.building('palace', {id: 't', type: 'desert'})), out = [0, 0, 0, 0];
  px(0.0, -0.92, out, 0.01);
  assert.equal(out[3], 0, 'empty below the building where the disc used to be');
  // Наземная верфь — стапель с кранами (высокая и широкая).
  const yard = Art.march(Art.models.building('shipyard', {id: 'k', type: 'urban'}));
  let top = -1; for (let y = 1; y > -1 && top < -0.5; y -= 0.02) for (let x = -1; x <= 1; x += 0.02) { yard(x, y, out, 0.01); if (out[3]) { top = y; break; } }
  assert.ok(top > 0.4, 'cranes rise above the ship');
  // На странице: модели появляются, метки остаются кнопками.
  const g = cloudPage({user: null, data: {open: true, planets: [], news: [], isOwner: false, edit: null, fleets: [], settings: {open: true, ai: true, voc: true, cis: true, dailyLimit: 40}, status: {queue: 0, today: 0, log: []}, control: {}}});
  await g.tick(60);
  g.api.openOrbit(g.api.planets.find(p => p.id === 'tatooine'));
  await g.tick(60);
  const pins = g.d.querySelectorAll('#orbitPins .og-pin');
  assert.ok(pins.length >= 3);
  for (const pin of pins) assert.ok(pin.querySelector('.og-scale'), 'scale marker');
  pins[1].querySelector('.og-mark').dispatchEvent(new g.w.MouseEvent('click', {bubbles: true}));
  assert.ok(pins[1].classList.contains('on'));
  g.w.close();
});

test('map update 110: the ticker shows only news of its own side; big forest world Тинель on the Corellian Run (between Кореллия and Бестин) with its dossier, look and terrain; an AI-added «Тинель» is not drawn twice — its news go to the map planet', async () => {
  const win = {};
  new Function('window', fs.readFileSync('map-data.js', 'utf8'))(win);
  const D = win.VocGalaxyData, t = D.planets.find(p => p.id === 'tinnel');
  assert.equal(t.name, 'Тинель');
  assert.equal(t.type, 'forest'); assert.equal(t.region, 'colonies'); assert.equal(t.major, true);
  assert.ok(t.aliases.includes('Тиннел'));
  const lanes = D.lanes.map(l => l.slice().sort().join('|'));
  assert.ok(lanes.includes('corellia|tinnel') && lanes.includes('bestine|tinnel'));
  assert.ok(!lanes.includes('bestine|corellia'), 'the Run now goes through Тинель');
  const near = D.planets.filter(p => p.id !== 'tinnel').map(p => Math.hypot(p.x - t.x, p.y - t.y));
  assert.ok(Math.min(...near) > 90, 'room around it on the map');
  assert.match(fs.readFileSync('map-planet.js', 'utf8'), /tinnel: 'bigtrees trees river village trees'/);
  assert.match(fs.readFileSync('map-lore.js', 'utf8'), /'tinnel': \['Тинель — огромный лесной мир/);
  // На странице: одна точка «Тинель», новости ИИ-дубля — у неё; в бегущей строке — только свои новости.
  const g = cloudPage({hash: '#tinnel', data: {isOwner: false, open: true, planets: [{id: 'x-tinel', name: 'Тинель', type: 'forest', region: 'core', about: 'Старый дубль'}],
    news: [{site: 'voc', postId: 'v9', planet: 'x-tinel', title: 'Республика укрепляет Тинель', at: Date.now() - 60e3, url: 'index.html?post=v9'},
      {site: 'cis', postId: 'c9', planet: 'tinnel', title: 'КНС смотрит на Тинель', at: Date.now() - 90e3, url: 'signal.html#post=c9'}]}});
  await g.tick(60);
  assert.equal(g.api.planets.filter(p => p.name === 'Тинель').length, 1, 'one Тинель on the map');
  assert.equal(g.d.querySelectorAll('.planet[data-id="x-tinel"]').length, 0);
  assert.ok(g.d.querySelector('.planet[data-id="tinnel"]'));
  assert.match(g.d.getElementById('panel').textContent, /Республика укрепляет Тинель/);
  const tk = g.d.getElementById('ticker').textContent;
  assert.match(tk, /\[ТИНЕЛЬ\] Республика укрепляет Тинель/);
  assert.doesNotMatch(tk, /КНС смотрит|Свежих новостей/);
  g.w.close();
});

test('map update 111: no word about AI for planets added from the news — card, label, orbit, dossier, search; the dry dock on the tile is a concrete pit with a ship, a crane and lights', async () => {
  const g = cloudPage({user: null, data: {isOwner: false, open: true, edit: null, control: {}, fleets: [],
    planets: [{id: 'x-abc', name: 'Зефф', type: 'urban', region: 'outer', near: 'hoth', about: 'Город-мир у Хота.', approx: true, ai: true}],
    news: [{site: 'voc', postId: 'v1', planet: 'x-abc', title: 'Флот у Зеффа', at: Date.now() - 60e3, method: 'ai', url: 'index.html?post=v1'}]}});
  await g.tick(60);
  g.api.select('x-abc');
  const node = g.d.querySelector('.planet[data-id="x-abc"]');
  assert.doesNotMatch(node.getAttribute('aria-label'), /ИИ|новостям/);
  assert.equal(node.querySelector('.ai-ring'), null);
  assert.doesNotMatch(g.d.querySelector('.pnames').textContent, /✦/);
  const panel = g.d.getElementById('panel');
  assert.match(panel.textContent, /Зефф/); assert.match(panel.textContent, /Флот у Зеффа/);
  assert.doesNotMatch(panel.textContent, /ИИ|✦|примерное положение|Добавлена/);
  assert.equal(panel.querySelector('.ai-tools'), null, 'guests get no edit form');
  g.api.openOrbit(g.api.planets.find(p => p.id === 'x-abc'));
  assert.doesNotMatch(g.d.getElementById('orbitSub').textContent, /ИИ|новостям/);
  g.w.close();
  const js = fs.readFileSync('map.js', 'utf8');
  assert.doesNotMatch(js, /Добавлена ИИ|добавлена ИИ|добавлена по новостям|Связь нашёл ИИ/);
  assert.doesNotMatch(fs.readFileSync('map.css', 'utf8'), /\.ai-note|\.ai-ring/);
  // Сухой док: котлован, корабль-клин, кран-мост; не две длинные полосы.
  const src = fs.readFileSync('map-planet.js', 'utf8');
  const dock = src.slice(src.indexOf('    docks: function (ctx, W, H, rnd) {'), src.indexOf('    // Учебные плацы'));
  assert.match(dock, /Котлован/); assert.match(dock, /Кран-мост/); assert.match(dock, /createRadialGradient/);
  assert.doesNotMatch(dock, /for \(var i = 0; i < 2; i\+\+\)/);
});

test('map update 112: territories, named trade routes, hot spots and space events from the news, the time machine, the week review, galaxy corners, weather and life on the tile, and a very hidden passage «Вселенная Эхо»', async () => {
  const now = Date.now(), D = 864e5;
  const g = cloudPage({user: null, data: {isOwner: false, open: true, edit: null, fleets: [],
    control: {christophsis: 'rep', geonosis: 'cis', coruscant: 'rep', tatooine: 'hutt'},
    controlLog: [{planet: 'christophsis', prev: 'cis', side: 'rep', at: now - 20 * D}],
    news: [
      {site: 'voc', postId: 'n1', planet: 'christophsis', title: 'Бои за Кристофсис', at: now - 3600e3, method: 'name', url: 'index.html?post=n1'},
      {site: 'voc', postId: 'n2', planet: 'ryloth', title: 'Сражение над Рилотом завершено', at: now - 6 * D, method: 'name', url: 'index.html?post=n2'},
      {site: 'voc', postId: 'n3', planet: 'kamino', title: 'Ионная буря у Камино', at: now - D, method: 'name', url: 'index.html?post=n3'},
      {site: 'voc', postId: 'n4', planet: 'tatooine', title: 'Пиратская засада у Татуина', at: now - 2 * D, method: 'name', url: 'index.html?post=n4'},
      {site: 'voc', postId: 'n5', planet: 'naboo', title: 'Комета над Набу', at: now - 2 * D, method: 'name', url: 'index.html?post=n5'},
      {site: 'voc', postId: 'n6', planet: 'kuat', title: 'Бой у Куата месяц назад', at: now - 25 * D, method: 'name', url: 'index.html?post=n6'}
    ]}});
  await g.tick(80);
  const {d, api, click} = g;
  // Торговые пути: три подписанных пути, их можно скрыть.
  assert.equal(d.querySelectorAll('.trade .tr-line').length, 3);
  const names = [...d.querySelectorAll('.trade-label')].map(n => n.textContent);
  assert.deepEqual(names, ['Перлемианский торговый путь', 'Хайдианский путь', 'Кореллианский путь']);
  click(d.getElementById('tradeOn'));
  assert.ok(d.getElementById('galaxy').classList.contains('no-trade'));
  assert.ok(d.querySelector('.territory'), 'territory layer');
  assert.ok(d.getElementById('terrOn').checked);
  // Горячие точки и события: бой (3 дня) — вспышки, потом обломки; ионная буря, комета, пираты; старое — нет.
  const fx = JSON.parse(JSON.stringify(api.skyFx.map(f => f.p.id + ':' + f.kind))).sort();
  assert.deepEqual(fx, ['christophsis:battle', 'kamino:ion', 'naboo:comet', 'ryloth:debris', 'tatooine:pirate']);
  assert.ok(g.planet('christophsis').classList.contains('hot'));
  api.select('christophsis');
  assert.match(d.getElementById('panel').textContent, /Здесь идут бои/);
  assert.doesNotMatch(d.querySelector('.p-fx').textContent, /новост|ИИ/i);
  api.select('ryloth');
  assert.match(d.getElementById('panel').textContent, /Поле обломков/);
  api.select(null);
  // Машина времени: 4 недели назад Кристофсис был у КНС; «Сегодня» возвращает.
  click(d.getElementById('timeBtn'));
  assert.equal(d.getElementById('timeBar').hidden, false);
  api.setTime(4);
  assert.equal(api.control.christophsis, 'cis');
  assert.ok(g.planet('christophsis').classList.contains('ctl-cis'));
  assert.match(d.getElementById('timeLabel').textContent, /Неделя \d+/);
  api.select('christophsis');
  assert.match(d.getElementById('panel').textContent, /Так было в конце выбранной недели/);
  click(d.getElementById('timeNow'));
  assert.equal(api.control.christophsis, 'rep');
  click(d.getElementById('timeClose'));
  assert.equal(d.getElementById('timeBar').hidden, true);
  api.select(null);
  // Обзор недели: камера летит к главным местам, показывает заголовки; «Стоп» — конец.
  click(d.getElementById('tourBtn'));
  assert.equal(d.getElementById('tour').hidden, false);
  assert.equal(d.getElementById('tourName').textContent, 'Кристофсис');
  assert.match(d.getElementById('tourNews').textContent, /Бои за Кристофсис/);
  click(d.getElementById('tourNext'));
  assert.notEqual(d.getElementById('tourName').textContent, 'Кристофсис');
  click(d.getElementById('tourStop'));
  assert.equal(d.getElementById('tour').hidden, true);
  // Тайник: нигде не виден — ни в поиске, ни в списках; 3 нажатия мало, 4 быстрых в одну точку — переход.
  assert.equal(d.querySelector('.echo'), null);
  assert.doesNotMatch(d.body.textContent, /Эхо/);
  const v = api.view, s = v.fit * v.k, K = 1000 / (3127 / 2);
  const at = {clientX: v.tx + (330 - 3127 / 2) * K * s, clientY: v.ty + (1330 - 3127 / 2) * K * s};
  const tap = (x, y) => d.getElementById('galaxy').dispatchEvent(new g.w.MouseEvent('click', {bubbles: true, clientX: x, clientY: y}));
  for (let i = 0; i < 3; i++) tap(at.clientX, at.clientY);
  assert.equal(d.querySelector('.echo'), null);
  tap(at.clientX + 200, at.clientY);
  tap(at.clientX, at.clientY);
  assert.equal(d.querySelector('.echo'), null, 'a tap elsewhere starts over');
  for (let i = 0; i < 3; i++) tap(at.clientX, at.clientY);
  const echo = d.querySelector('.echo');
  assert.ok(echo, 'the passage appears');
  assert.match(echo.getAttribute('aria-label'), /Вселенная Эхо, Переход в другую вселенную/);
  click(echo);
  const gate = d.getElementById('echoGate');
  assert.equal(gate.hidden, false);
  assert.match(gate.textContent, /Вселенная Эхо/); assert.match(gate.textContent, /другую вселенную/);
  click(gate.querySelector('.eg-back'));
  assert.equal(gate.hidden, true);
  // Погода и жизнь на участке.
  const Art = g.w.VocPlanetArt, P = id => api.planets.find(p => p.id === id);
  const k = (id, meta, icons) => Object.keys(Art.lifeKinds(P(id), meta || null, icons || [])).sort().join(' ');
  assert.match(k('kamino'), /rain/);
  assert.match(k('tatooine', {track: [[0, 0], [1, 1]], lava: []}), /racers.*sand|sand.*racers/);
  assert.match(k('hoth'), /snow/);
  assert.match(k('mustafar', {track: null, lava: [[[0, 0], [1, 1]]]}), /lava/);
  assert.match(k('coruscant', null, ['factory', 'port']), /smoke/);
  assert.match(k('coruscant', null, ['factory', 'port']), /speeders/);
  assert.match(k('coruscant', null, ['factory', 'port']), /transport/);
  api.openOrbit(P('kamino'));
  assert.ok(d.getElementById('orbitFx'));
  api.closeOrbit();
  g.w.close();
  // Код: разные уголки Галактики нарисованы в фоне; ни стрелок флотов, ни портретов героев.
  const js = fs.readFileSync('map.js', 'utf8');
  assert.match(js, /Неизведанные Регионы — цветные туманности/); assert.match(js, /Яркое ядро/); assert.match(js, /Дикий Космос — тёмный/);
  assert.doesNotMatch(js, /портрет|arrow-fleet|fleetArrow/i);
  for (const f of ['map.html', 'map-cis.html']) {
    const h = fs.readFileSync(f, 'utf8');
    assert.match(h, /id="tourBtn"/); assert.match(h, /id="timeBtn"/); assert.match(h, /id="orbitFx"/); assert.match(h, /id="tradeOn"/); assert.match(h, /id="terrOn"/);
    assert.doesNotMatch(h, /Эхо/, 'the secret is not in the page');
  }
});

test('map update 113: new planets (from the news and added by the owner) have their own zone on the map; the owner chooses the side of a planet he adds', async () => {
  const now = Date.now();
  const g = cloudPage({user: {key: 'u1', accessRole: 'owner'}, data: {isOwner: true, open: true, edit: {rep: true, cis: true}, fleets: [],
    settings: {open: true, ai: true, voc: true, cis: true, dailyLimit: 40}, status: {queue: 0, today: 0, lastError: null, lastRun: now, log: []},
    control: {'x-miro': 'cis', 'x-own': 'hutt', coruscant: 'rep'}, controlLog: [],
    planets: [
      {id: 'x-miro', name: 'Миро', type: 'rocky', region: 'outer', near: 'ryloth', approx: true, ai: true, site: 'voc', postId: 'p1', at: now},
      {id: 'x-own', name: 'Своя', type: 'ice', region: 'outer', near: 'hoth', approx: false, ai: true, site: '', postId: '', at: now},
      {id: 'x-none', name: 'Ничья', type: 'ice', region: 'outer', near: 'kamino', approx: false, ai: true, site: '', postId: '', at: now}
    ],
    news: [{site: 'voc', postId: 'p1', planet: 'x-miro', title: 'Бои на Миро', at: now - 3600e3, method: 'ai', url: 'index.html?post=p1'}]}});
  await g.tick(80);
  const {api, d} = g;
  const at = id => { const p = api.planets.find(q => q.id === id); return api.territoryAt(p.x, p.y); };
  assert.ok(api.planets.find(p => p.id === 'x-miro').ai);
  assert.equal(at('x-miro'), 'cis', 'a planet from the news has its zone');
  assert.equal(at('x-own'), 'hutt', 'a planet the owner added has its zone');
  assert.notEqual(at('x-none'), 'cis');
  assert.equal(at('coruscant'), 'rep');
  // Форма «Новая планета»: выбор стороны уходит в planet_add.
  const add = [...d.querySelectorAll('#ownerSection button')].find(b => /Добавить планету/.test(b.textContent));
  if (add) { g.click(add); await g.tick(20); }
  const form = d.querySelector('form.add-planet');
  assert.ok(form, 'the add form');
  assert.deepEqual([...form.elements.side.options].map(o => o.value), ['', 'rep', 'cis', 'neutral', 'hutt', 'none']);
  form.elements.name.value = 'Велмор'; form.elements.side.value = 'neutral';
  form.dispatchEvent(new g.w.Event('submit', {bubbles: true, cancelable: true}));
  await g.tick(40);
  const call = g.calls.find(c => c[0] === 'planet_add');
  assert.equal(call[1].name, 'Велмор');
  assert.equal(call[1].side, 'neutral');
  g.w.close();
});

test('map update 114: the secret link map.html#echo flies to the hidden star and opens the passage «Вселенная Эхо»; without it the passage stays hidden', async () => {
  const data = {isOwner: false, open: true, edit: null, fleets: [], control: {}, controlLog: [], planets: [], news: []};
  const plain = cloudPage({user: null, data});
  await plain.tick(80);
  assert.equal(plain.d.querySelector('.echo'), null, 'hidden by default');
  plain.w.close();
  const g = cloudPage({user: null, data, hash: '#echo'});
  await g.tick(600);
  const portal = g.d.querySelector('.echo');
  assert.ok(portal, 'the portal is open');
  assert.equal(g.w.location.hash, '', 'the secret link is removed from the address');
  g.click(portal);
  assert.equal(g.d.getElementById('echoGate').hidden, false);
  assert.match(g.d.getElementById('echoGate').textContent, /Вселенная Эхо/);
  g.w.close();
});

test('map 115: Echo passage links to the book with attribution and age rating', async () => {
  const g = cloudPage({user: null, data: {isOwner: false, open: true, edit: null, fleets: [], control: {}, controlLog: [], planets: [], news: []}, hash:'#echo'});
  await g.tick(600); g.click(g.d.querySelector('.echo'));
  const gate=g.d.getElementById('echoGate'), link=gate.querySelector('.eg-read');
  assert.equal(link.href,'https://www.litres.ru/book/mikhail-saratnikov-34301884/ekho-kliatva-klona-75130464/');
  assert.equal(link.target,'_blank'); assert.match(link.rel,/noopener/);
  assert.match(gate.textContent,/Михаил Саратников/); assert.match(gate.textContent,/18\+/);
  g.w.close();
});

test('map 116: schematic world sizes on both maps, including moons and newly added gas giants', async () => {
  const data = {isOwner:false, open:true, planets:[
    {id:'x-gas', name:'Облачный мир', type:'gas', region:'outer', near:'hoth'},
    {id:'x-rock', name:'Каменный мир', type:'rocky', region:'outer', near:'hoth'}
  ], news:[], fleets:[], control:{}};
  const radii = [];
  for (const page of ['map.html', 'map-cis.html']) {
    const g = cloudPage({page, user:null, data});
    await g.tick(80);
    const r = id => Number(g.planet(id).querySelector('.orb-base').getAttribute('r'));
    const hit = id => Number(g.planet(id).querySelector('.hit').getAttribute('r'));
    assert.ok(r('bespin') > r('naboo') && r('bespin') > r('coruscant'), 'gas giant is larger than ordinary worlds, even the capital');
    assert.ok(r('naboo') > r('endor') && r('naboo') > r('rishi'), 'small worlds and moons are smaller');
    for (const id of ['endor','yavin-4','nar-shaddaa','pantora','carlac']) assert.ok(r(id) < r('naboo'), id + ' is a small moon');
    assert.equal(r('x-gas'), r('bespin'), 'new gas giant uses the same scale');
    assert.ok(r('x-rock') < r('x-gas'));
    assert.ok(hit('endor') >= 17 && hit('endor') > r('endor'), 'small moons keep a generous target');
    assert.ok(hit('bespin') < r('bespin') + 11, 'large targets do not unnecessarily cover neighbours');
    for (const id of ['endor','bespin','x-gas']) {
      const node=g.planet(id), rad=r(id);
      assert.equal(Number(node.querySelector('.halo').getAttribute('r')), rad+3.5, 'halo follows globe');
      assert.ok(Number(node.querySelector('.orb').getAttribute('width')) > rad*2, 'texture covers globe');
      g.click(node.querySelector('.hit'));
      assert.match(g.d.getElementById('panel').textContent, new RegExp(g.api.planets.find(p=>p.id===id).name));
    }
    const before=r('x-gas');
    g.api.apply({...data, planets:data.planets.map(p=>({...p, about:'updated'}))});
    assert.equal(r('x-gas'),before, 'rebuilding planets keeps the same size');
    g.api.setView(4,100,100,false);
    assert.equal(r('bespin'),14.5, 'zoom keeps relative size');
    radii.push([r('bespin'),r('endor'),r('rishi'),r('x-gas'),r('x-rock')]);
    g.w.close();
  }
  assert.deepEqual(radii[0], radii[1], 'Republic and CIS maps agree');
});

test('map 118: invented worlds show their dossier, original buildings, and owner-editable facts on both maps', async () => {
  const p={id:'x-mor',name:'Моролондия',type:'forest',region:'outer',near:'ryloth',approx:true,ai:true,
    about:'Речные долины и леса.',species:'моролондцы',climate:'Влажный',terrain:'Горы и реки',population:'Моролондцы',capital:'Морол',
    lore:'Моролондия — зелёный мир.\n\nМорол стоит над рекой.',build:[['Террасы Морола','city','Город у реки.'],['Речной порт','port','Порт у воды.']]};
  for (const page of ['map.html','map-cis.html']) {
    const data={isOwner:true,open:true,edit:{rep:true,cis:true},planets:[p],news:[],fleets:[],control:{'x-mor':'neutral'}};
    const g=cloudPage({page,data}); await g.tick(100);
    g.click(g.planet('x-mor'));
    const panel=g.d.getElementById('panel');
    assert.match(panel.textContent,/Морол/); assert.match(panel.textContent,/Влажный/);
    assert.match(panel.textContent,/Террасы Морола/); assert.match(panel.textContent,/Речной порт/);
    const form=panel.querySelector('.ai-tools');
    assert.equal(form.elements.climate.value,'Влажный'); assert.equal(form.elements.capital.value,'Морол');
    form.elements.climate.value='Дождливый'; form.elements.capital.value='Новый Морол';
    form.dispatchEvent(new g.w.Event('submit',{bubbles:true,cancelable:true})); await g.tick(30);
    const payload=g.calls.find(c=>c[0]==='planet_update')[1];
    assert.equal(payload.climate,'Дождливый'); assert.equal(payload.capital,'Новый Морол');
    g.click(panel.querySelector('.dossier-btn')); await g.tick(60);
    assert.match(g.d.getElementById('dossier').textContent,/Горы и реки/);
    assert.match(g.d.getElementById('dossier').textContent,/Морол стоит над рекой/);
    assert.equal(g.d.querySelectorAll('#dosText p').length,2,'two readable paragraphs');
    g.w.close();
  }
});

test('map disputed status on both versions: marker, territory, filter, reason and manual editor action',async()=>{
 for(const page of ['map.html','map-cis.html']){
  const pg=cloudPage({page,hash:'#kamino',data:{open:true,isOwner:true,contestedReady:true,edit:{rep:true,cis:true},planets:[],news:[],fleets:[],control:{kamino:'contested',geonosis:'cis'},controlWhy:{kamino:'Бои на Камино'}}});
  try{
   await pg.tick(100);const {d,click,api,planet,calls}=pg;
   assert.equal(api.control.kamino,'contested');assert.ok(planet('kamino').classList.contains('ctl-contested'));
   assert.equal(api.territoryAt(api.planets.find(p=>p.id==='kamino').x,api.planets.find(p=>p.id==='kamino').y),'contested');
   assert.match(d.getElementById('panel').textContent,/Спорная территория · бои ВАР и КНС/);
   assert.doesNotMatch(d.querySelector('#panel .p-ctl').textContent,/новости|ИИ|Бои на Камино/i);
   assert.equal(d.querySelector('#panel .p-why'),null);
   assert.ok(d.querySelector('#panel [data-ctl="contested"]').getAttribute('aria-pressed')==='true');
   click(d.querySelector('#viewFilter [data-show="contested"]'));assert.ok(!planet('kamino').classList.contains('dim'));assert.ok(planet('geonosis').classList.contains('dim'));
   click(d.querySelector('#panel [data-ctl="cis"]'));await pg.tick(30);
   assert.deepEqual(calls.filter(c=>c[0]==='control_set').pop()[1],{planet:'kamino',side:'cis'});
  }finally{pg.w.close();}
 }
});

test('map structures: both maps add, display and remove faction buildings without disturbing defaults',async()=>{
 for(const page of ['map.html','map-cis.html']){
  const data={open:true,isOwner:true,structuresReady:true,contestedReady:true,edit:{rep:true,cis:true},planets:[],news:[],fleets:[],control:{onderon:'contested'},controlWhy:{onderon:'Условная новость'},structures:[{id:10,planet:'onderon',side:'cis',kind:'fort',name:'',note:''},{id:11,planet:'onderon',side:'rep',kind:'outpost',name:'Север',note:'Связь'}]};
  const pg=cloudPage({page,hash:'#onderon',data});try{
   await pg.tick(80);const {d,api,click,calls}=pg,body=d.getElementById('panelBody');
   assert.match(body.querySelector('.p-ctl').textContent,/Спорная территория · бои ВАР и КНС/);
   assert.doesNotMatch(body.querySelector('.p-ctl').textContent,/новост|ИИ/i);assert.equal(body.querySelector('.p-why'),null);
   assert.match(body.querySelector('.p-builds').textContent,/Форт · КНС/);assert.match(body.querySelector('.p-builds').textContent,/Север · ВАР/);
   assert.ok(body.querySelectorAll('.p-build').length>2,'original buildings remain');
   const f=body.querySelector('.structure-form');f.elements.side.value='rep';f.elements.kind.value='outpost';f.elements.name.value='Альфа';f.elements.note.value='Охрана';
   f.dispatchEvent(new pg.w.Event('submit',{bubbles:true,cancelable:true}));await pg.tick(40);
   assert.deepEqual(calls.find(x=>x[0]==='structure_add')[1],{planet:'onderon',side:'rep',kind:'outpost',name:'Альфа',note:'Охрана'});
   click(d.querySelector('[data-structure-delete="10"]'));await pg.tick(40);
   assert.deepEqual(calls.find(x=>x[0]==='structure_delete')[1],{id:'10'});
   api.openOrbit(api.planets.find(p=>p.id==='onderon'));
   assert.match(d.getElementById('orbitBuild').textContent,/Форт · КНС/);assert.match(d.getElementById('orbitBuild').textContent,/Север · ВАР/);
  }finally{pg.w.close();}
 }
});

test('map structures: editors may manage only their faction; guests cannot edit and old servers stay usable',async()=>{
 const base={open:true,isOwner:false,edit:{rep:true,cis:false},structuresReady:true,planets:[],news:[],fleets:[],control:{},structures:[{id:1,planet:'onderon',side:'rep',kind:'outpost',name:'',note:''},{id:2,planet:'onderon',side:'cis',kind:'fort',name:'',note:''}]};
 for(const [user,data] of [[{key:'rep',accessRole:'editor'},base],[null,{...base,edit:null}],[{key:'rep',accessRole:'editor'},{...base,structuresReady:false,structures:[]}]]){
  const pg=cloudPage({user,data,hash:'#onderon'});try{await pg.tick(60);
   const form=pg.d.querySelector('.structure-form');
   if(data.structuresReady&&user){assert.deepEqual([...form.elements.side.options].map(o=>o.value),['rep']);assert.ok(pg.d.querySelector('[data-structure-delete="1"]'));assert.equal(pg.d.querySelector('[data-structure-delete="2"]'),null);}
   else assert.equal(form,null);
  }finally{pg.w.close();}
 }
});
