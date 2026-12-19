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
    assert.deepEqual(scripts, ['sync-config.js', 'vendor/cloud-sync.js', 'map-data.js', 'map-planet.js', 'map-cloud.js', 'map.js'], page);
    const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"?]+)/g)].map(m => m[1]);
    assert.deepEqual(styles, css, page + ': only its own styles');
  }
  for (const file of ['map.html', 'map-cis.html', 'map.js', 'map-data.js', 'map-planet.js', 'map-cloud.js']) {
    const src = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /app\.js|signal-page|cantina\.js|localStorage|fetch\(|voc_room|voc_snapshot|\.send\(/i, file + ' must not touch the main site');
    assert.doesNotMatch(src, /http:\/\/(?!www\.w3\.org)/, file + ' loads nothing over plain http');
  }
  // Карта и 3D-шар ничего не знают об облаке — связь только через map-cloud.js и общий транспорт.
  for (const file of ['map.js', 'map-data.js', 'map-planet.js']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /cloud-sync|sync-config|supabase|VocCloudSync/i, file);
  }
  assert.match(fs.readFileSync('map-cloud.js', 'utf8'), /client\.galaxy\(/, 'map talks to the database only through voc_galaxy');
  // Ни одна другая страница сайта не ссылается на карту.
  for (const file of fs.readdirSync('.').filter(f => /\.(html|js)$/.test(f) && !/^map(-data|-planet|-cloud|-cis)?\.(html|js)$/.test(f))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /map\.html|map-cis|map-data\.js|map\.js|map\.css|map-planet|map-cloud/, file + ' must not link to the hidden map');
  }
  for (const dir of ['vendor']) for (const file of fs.readdirSync(dir)) {
    assert.doesNotMatch(fs.readFileSync(dir + '/' + file, 'utf8'), /map\.html|map-cis/, dir + '/' + file);
  }
});

test('map data: every planet has a known type and region, control in percent, routes go through real systems', () => {
  const ctx = {window: {}};
  new Function('window', fs.readFileSync('map-data.js', 'utf8'))(ctx.window);
  const D = ctx.window.VocGalaxyData;
  assert.equal(Object.keys(D.types).length, 11);
  const regions = new Set(D.regions.map(r => r.id));
  const ids = new Set();
  for (const p of D.planets) {
    assert.ok(!ids.has(p.id), 'duplicate ' + p.id); ids.add(p.id);
    assert.ok(D.types[p.type], p.id + ' type');
    assert.ok(regions.has(p.region), p.id + ' region');
    assert.ok(typeof p.a === 'number' || /^[A-W]-\d{1,2}$/.test(p.grid), p.id + ' position');
    assert.ok(p.r > 0 && p.r < 1, p.id + ' radius');
    const c = p.control || {};
    assert.ok((c.rep || 0) + (c.cis || 0) <= 100, p.id + ' control');
  }
  assert.ok(D.planets.length >= 60);
  for (const name of ['Корусант', 'Джеонозис', 'Камино', 'Мандалор', 'Татуин', 'Набу', 'Кашиик', 'Экзегол']) {
    assert.ok(D.planets.some(p => p.name === name), name);
  }
  for (const r of D.routes) for (const id of r.path) assert.ok(ids.has(id), r.id + ' → ' + id);
  assert.ok(D.ticker.length >= 8 && D.ticker.every(t => t.length === 2 && t[0] && t[1]));
});

test('map page: planets render with type dot and faction glow, click opens the card, filters dim others, search finds systems', () => {
  const {w, d, planet, click, api} = mapPage();
  assert.equal(d.querySelectorAll('.planet').length, api.planets.length);
  assert.match(planet('coruscant').getAttribute('class'), /side-rep/);
  assert.match(planet('geonosis').getAttribute('class'), /side-cis/);
  assert.match(planet('kashyyyk').getAttribute('class'), /side-contested/);
  assert.match(planet('tatooine').getAttribute('class'), /side-none/);
  assert.equal(planet('kashyyyk').querySelectorAll('.aura').length, 2, 'contested glow is split between both sides');

  click(planet('kashyyyk'));
  const panel = d.getElementById('panel');
  assert.equal(panel.hidden, false);
  assert.match(panel.textContent, /Кашиик/);
  assert.match(panel.textContent, /Спорная система/);
  assert.match(panel.textContent, /РЕП 50%/);
  assert.match(panel.textContent, /КНС 50%/);
  assert.equal(w.location.hash, '#kashyyyk', 'link to a planet can be shared');
  click(panel.querySelector('.close'));
  assert.equal(panel.hidden, true);

  click(d.querySelector('#factionFilter [data-side="cis"]'));
  assert.ok(planet('coruscant').classList.contains('dim'));
  assert.ok(!planet('geonosis').classList.contains('dim'));
  click(d.querySelector('#factionFilter [data-side="all"]'));
  assert.ok(!planet('coruscant').classList.contains('dim'));

  click(d.querySelector('#typeList [data-type="ocean"]'));
  assert.ok(!planet('kamino').classList.contains('dim'));
  assert.ok(planet('tatooine').classList.contains('dim'));
  click(d.querySelector('#typeList [data-type="ocean"]'));

  click(d.querySelector('#routeList [data-route="corellian-run"]'));
  assert.ok(!planet('tatooine').classList.contains('dim'));
  assert.ok(planet('kamino').classList.contains('dim'));
  click(d.querySelector('#routeList [data-route="corellian-run"]'));
  assert.ok(!planet('kamino').classList.contains('dim'));

  const search = d.getElementById('search');
  search.value = 'наб';
  search.dispatchEvent(new w.Event('input', {bubbles: true}));
  const hit = d.querySelector('#searchResults [data-id="naboo"]');
  assert.ok(hit);
  click(hit);
  assert.match(panel.textContent, /Набу/);
  assert.match(panel.textContent, /Под контролем Республики/);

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
  assert.match(parts[0].textContent, /\[ВОЙНА\]/);
  w.close();
});

// Облако карты подменяется (как __VOC_CANTINA_CLOUD__ в кантине): страница, вход и связь с новостями — без сети.
function cloudPage({user = {key: 'u1', accessRole: 'owner'}, fail = null, data = null, hash = '', page = 'map.html'} = {}) {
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
    planets: [{id: 'x-abc', name: 'Зефф', type: 'ice', region: 'outer', near: 'hoth', about: 'Ледяной мир у Хота.', approx: true, ai: true, site: 'cis', postId: 'p9', at: now - H}],
    news: [
      {site: 'voc', postId: 'a1', planet: 'naboo', title: 'Королева Набу в Сенате', at: now - H, method: 'name', url: 'index.html?post=a1', image: 'https://img.test/a.jpg'},
      {site: 'cis', postId: 'p9', planet: 'x-abc', title: 'Флот у Зеффа', at: now - 2 * H, method: 'ai', url: 'signal.html#post=p9'},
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
    galaxy: async (action, payload) => {
      calls.push([action, JSON.parse(JSON.stringify(payload || {}))]);
      if (fail && action === 'map') { const f = fail(me); if (f) throw f; }
      return JSON.parse(JSON.stringify(state));
    }
  });
  for (const f of ['map-data.js', 'map-planet.js', 'map-cloud.js', 'map.js']) w.eval(fs.readFileSync(f, 'utf8'));
  const d = w.document;
  const click = node => node.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true}));
  const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));
  return {w, d, calls, state, click, tick, api: w.VocGalaxyMap, planet: id => d.querySelector('.planet[data-id="' + id + '"]')};
}

test('map access: open to everyone with the link — no login; the owner can close it; guests then see «закрыта» and a login form', async () => {
  // Открыта (по умолчанию): гость сразу видит карту, без формы входа и без панели владельца; есть тихий «Вход владельца».
  for (const page of ['map.html', 'map-cis.html']) {
    const guest = cloudPage({page, user: null, data: {isOwner: false, open: true, news: [{site: 'voc', postId: 'a1', planet: 'naboo', title: 'Новость', at: Date.now(), url: 'index.html?post=a1'}], planets: []}});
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

test('map КНС version: same planets and percent, red-black page, «Конфедерация» first, its own ticker, КНС news first', async () => {
  const rep = cloudPage({hash: '#utapau'});
  const cis = cloudPage({page: 'map-cis.html', hash: '#utapau', data: {isOwner: false, open: true, planets: [], news: [
    {site: 'voc', postId: 'v1', planet: 'utapau', title: 'Республика: бои за Утапау', at: Date.now() - 60e3, url: 'index.html?post=v1'},
    {site: 'cis', postId: 'c1', planet: 'utapau', title: 'Конфедерация: Утапау держится', at: Date.now() - 3600e3, url: 'signal.html#post=c1'}
  ]}});
  await rep.tick(60); await cis.tick(60);
  assert.equal(cis.api.side, 'cis');
  assert.equal(rep.api.side, 'rep');
  const base = api => JSON.parse(JSON.stringify(api.planets.filter(p => !p.ai).map(p => p.id + ':' + p.ctl.rep + '/' + p.ctl.cis)));
  assert.equal(base(cis.api).length, 78);
  assert.deepEqual(base(cis.api), base(rep.api), 'identical planets and control');
  assert.equal(cis.d.getElementById('mapTitle').textContent, 'Звёздная карта Конфедерации');
  assert.match(cis.d.querySelector('.ticker-label').textContent, /Свободный ГолоНет/);
  assert.match(cis.d.getElementById('ticker').textContent, /\[ПАРЛАМЕНТ\]/, 'its own ticker');
  assert.doesNotMatch(cis.d.getElementById('ticker').textContent, /\[ХОЛОНЕТ\]/);
  assert.match(cis.d.querySelector('#stats .st').textContent, /КНС/, 'КНС first in the counters');
  assert.match(rep.d.querySelector('#stats .st').textContent, /РЕП/);
  const chips = [...cis.d.querySelectorAll('#factionFilter .chip')].map(c => c.getAttribute('data-side'));
  assert.deepEqual(chips.slice(0, 3), ['all', 'cis', 'rep']);
  assert.match(cis.d.querySelector('#factionFilter [data-side="cis"]').textContent, /Конфедерация/);
  // КНС-новость выше, хотя республиканская свежее; у Республики наоборот (свой сайт первым).
  assert.deepEqual([...cis.d.querySelectorAll('#panel .news-item a')].map(a => a.textContent), ['Конфедерация: Утапау держится', 'Республика: бои за Утапау']);
  cis.api.select('felucia');
  assert.match(cis.d.getElementById('panel').textContent, /Свободная система Конфедерации/);
  assert.match(cis.d.querySelector('#panel .ctl-legend span').textContent, /КНС 80%/, 'КНС first in the control bar');
  rep.api.select('felucia');
  assert.match(rep.d.getElementById('panel').textContent, /Под контролем КНС/);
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
  assert.match(planet('x-abc').textContent, /Зефф/);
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
  // Карточка планеты от ИИ.
  click(planet('x-abc'));
  assert.match(panel.textContent, /Добавлена ИИ по новостям/);
  assert.match(panel.textContent, /примерное положение/);
  assert.match(panel.textContent, /Рядом: Хот/);
  assert.equal(panel.querySelector('.news-item a').getAttribute('href'), 'signal.html#post=p9');
  // Список «Свежие новости» и фильтр «С новостями».
  assert.equal(d.getElementById('newsSection').hidden, false);
  assert.equal(d.querySelectorAll('#newsList .news-item').length, 2, 'only the last 3 days');
  click(d.querySelector('#newsList [data-go="naboo"]'));
  assert.match(panel.textContent, /Набу/);
  click(d.querySelector('#factionFilter [data-side="news"]'));
  assert.ok(!planet('naboo').classList.contains('dim'));
  assert.ok(planet('coruscant').classList.contains('dim'));
  assert.match(d.getElementById('ticker').textContent, /\[НАБУ\] Королева Набу в Сенате/);
  w.close();
});

test('map orbit: the planet opens full screen, closes with the button and Escape', async () => {
  const {d, w, click, tick} = cloudPage({hash: '#kamino'});
  await tick(60);
  click(d.querySelector('#panel .orbit-btn'));
  const orbit = d.getElementById('orbit');
  assert.equal(orbit.hidden, false);
  assert.equal(d.getElementById('orbitName').textContent, 'Камино');
  assert.ok(d.body.classList.contains('in-orbit'));
  click(d.getElementById('orbitIn'));
  assert.match(d.getElementById('orbitCanvas').style.transform, /scale\(1\.25/);
  click(d.getElementById('orbitClose'));
  assert.equal(orbit.hidden, true);
  click(d.querySelector('#panel .orbit-btn'));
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
});
