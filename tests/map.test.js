'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const {JSDOM} = require('jsdom');

function mapPage(hash = '') {
  const html = fs.readFileSync('map.html', 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, {runScripts: 'outside-only', url: 'https://x.test/map.html' + hash, pretendToBeVisual: true});
  const w = dom.window;
  w.eval(fs.readFileSync('map-data.js', 'utf8'));
  w.eval(fs.readFileSync('map.js', 'utf8'));
  const d = w.document;
  const planet = id => d.querySelector('.planet[data-id="' + id + '"]');
  const click = node => node.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true}));
  return {w, d, planet, click, api: w.VocGalaxyMap};
}

test('map page: a hidden, fully separate site — noindex, no links to it, no shared scripts or cloud', () => {
  const html = fs.readFileSync('map.html', 'utf8');
  assert.match(html, /<meta name="robots" content="noindex,nofollow,noarchive">/);
  const scripts = [...html.matchAll(/<script[^>]*src="([^"?]+)/g)].map(m => m[1]);
  assert.deepEqual(scripts, ['map-data.js', 'map.js'], 'only its own scripts');
  const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"?]+)/g)].map(m => m[1]);
  assert.deepEqual(styles, ['map.css'], 'only its own styles');
  for (const file of ['map.html', 'map.js', 'map-data.js']) {
    const src = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /app\.js|cloud-sync|sync-config|supabase|VocCloud|localStorage|fetch\(/i, file + ' must not touch the main site or the cloud');
    assert.doesNotMatch(src, /http:\/\/(?!www\.w3\.org)/, file + ' loads nothing over plain http');
  }
  // Ни одна другая страница сайта не ссылается на карту.
  for (const file of fs.readdirSync('.').filter(f => /\.(html|js)$/.test(f) && !/^map(-data)?\.(html|js)$/.test(f))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /map\.html|map-data\.js|map\.js|map\.css/, file + ' must not link to the hidden map');
  }
  for (const dir of ['vendor']) for (const file of fs.readdirSync(dir)) {
    assert.doesNotMatch(fs.readFileSync(dir + '/' + file, 'utf8'), /map\.html/, dir + '/' + file);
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
