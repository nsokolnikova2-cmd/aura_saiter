'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');
const cut = text => text.slice(0, text.indexOf('-- SCHEDULER-BEGIN'));
const shadowSql = cut(fs.readFileSync('cloud/shadow.sql', 'utf8'));
const galaxyAll = fs.readFileSync('cloud/galaxy.sql', 'utf8');
const galaxySql = cut(galaxyAll);
const owner = 'a1111111-1111-4111-8111-111111111111';
const member = 'b2222222-2222-4222-8222-222222222222';
let mod; const load = async () => mod ||= await import('../supabase/functions/galaxy-ai/handler.mjs');
const now = Date.now();

async function database({withShadow = true} = {}) {
  const db = new PGlite();
  await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  await db.exec(fs.readFileSync('cloud/schema.sql', 'utf8'));
  await db.query('insert into auth.users values($1),($2)', [owner, member]);
  await db.query("insert into public.voc_profiles(id,username,is_admin) values($1,'Dofri Sanders',true),($2,'Участник',false)", [owner, member]);
  await db.exec(fs.readFileSync('cloud/roles.sql', 'utf8'));
  const state = JSON.parse(fs.readFileSync('state.json', 'utf8'));
  state.discussionTopicsInitialized = true;
  state.articles = {
    'p-war': {id: 'p-war', createdAt: now - 3600e3, title: 'Бои на Кристофсисе продолжаются', lead: 'Клоны удерживают кристальные кварталы.', categoryLine: 'ВОЙНА | ВНЕШНЕЕ КОЛЬЦО', bannerImage: 'assets/banner-coruscant.jpg', paragraphs: ['<b>КРИСТОФСИС</b> — третий день штурма. Подкрепление пришло с Камино.']},
    'p-capital': {id: 'p-capital', createdAt: now - 7200e3, title: 'Сенат заседал всю ночь', lead: 'Столица не спит.', categoryLine: 'ПОЛИТИКА | КОРУСАНТ', bannerImage: 'data:image/png;base64,AAA', paragraphs: ['Делегаты Импресс Теты потребовали защиты.']},
    'p-old': {id: 'p-old', createdAt: now - 40 * 864e5, title: 'Старая новость о Набу', lead: '', paragraphs: []},
    'p-new-world': {id: 'p-new-world', createdAt: now - 600e3, title: 'Дроиды высадились на Зероне', lead: 'Малоизвестный мир Зерон у Рилота атакован.', paragraphs: ['Жители Зерона просят помощи.']}
  };
  await db.query('update public.voc_room set state=$1::jsonb,state_revision=state_revision+1 where id=1', [JSON.stringify(state)]);
  await db.exec("create schema net;create table net.calls(url text,body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.calls values(url,body) returning 1::bigint$$;");
  if (withShadow) {
    await db.exec(shadowSql);
    await db.exec('update voc_private.shadow_config set daily_enabled=false,ai_enabled=false');
    await db.exec("insert into public.voc_shadow_posts(id,rubric,title,lead,body) values('cis-1','win','Флот КНС у Кашиика','Вуки отступают.','Над Кашииком господство дроидов.')");
    await db.exec("insert into public.voc_shadow_posts(id,rubric,title,status) values('cis-draft','win','Черновик про Татуин','draft')");
  }
  await db.exec(galaxySql);
  return db;
}
async function call(db, uid, action, data = {}) {
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid || '']);
  try { return (await db.query('select public.voc_galaxy($1,$2::jsonb) r', [action, JSON.stringify(data)])).rows[0].r; }
  finally { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub','',false)"); }
}
const token = async db => (await db.query('select token from voc_private.galaxy_config')).rows[0].token;
const links = (map, planet) => map.news.filter(n => n.planet === planet).map(n => n.site + ':' + n.postId).sort();

test('galaxy SQL: the catalog block matches map-data.js (run node scripts/build-galaxy.mjs after editing planets)', async () => {
  const {catalogBlock} = await import('../scripts/build-galaxy.mjs');
  assert.equal(galaxyAll.match(/-- CATALOG-BEGIN[\s\S]*?-- CATALOG-END/)[0], catalogBlock());
  assert.match(galaxyAll, /cron\.schedule\('voc-galaxy'/);
  assert.doesNotMatch(galaxySql, /update public\.voc_room|insert into public\.voc_shadow_posts|update public\.voc_shadow_posts|delete from public\./, 'news of both sites are only read');
});

test('galaxy: only the owner opens the map; known planets are found by name in every case, on both sites; drafts and old posts are skipped', async () => {
  const db = await database();
  await assert.rejects(call(db, null, 'map'), /GALAXY_CLOSED/);
  await assert.rejects(call(db, member, 'map'), /GALAXY_CLOSED/);
  await assert.rejects(call(db, member, 'settings', {open: true}), /GALAXY_OWNER_REQUIRED/);
  const map = await call(db, owner, 'map');
  assert.equal(map.isOwner, true);
  assert.equal(map.open, false);
  assert.deepEqual(links(map, 'christophsis'), ['voc:p-war']);
  assert.deepEqual(links(map, 'kamino'), ['voc:p-war'], 'genitive «с Камино» in the body');
  assert.deepEqual(links(map, 'coruscant'), ['voc:p-capital'], 'upper-case rubric line «ПОЛИТИКА | КОРУСАНТ»');
  assert.deepEqual(links(map, 'empress-teta'), ['voc:p-capital'], '«Импресс Теты»');
  assert.deepEqual(links(map, 'teth'), [], '«Импресс Теты» must not also give «Тет»');
  assert.deepEqual(links(map, 'kashyyyk'), ['cis:cis-1'], 'КНС post, «у Кашиика», «над Кашииком»');
  assert.deepEqual(links(map, 'naboo'), [], 'older than 14 days');
  assert.deepEqual(links(map, 'tatooine'), [], 'draft');
  const war = map.news.find(n => n.postId === 'p-war');
  assert.equal(war.url, 'index.html?post=p-war');
  assert.equal(war.image, 'https://voice-of-coruscant.github.io/assets/banner-coruscant.jpg');
  assert.equal(map.news.find(n => n.postId === 'p-capital').image, '', 'embedded data: images are not copied');
  assert.equal(map.news.find(n => n.postId === 'cis-1').url, 'signal.html#post=cis-1');
  assert.ok(map.status.queue >= 3, 'fresh posts wait for the AI');

  // Открыть для всех — и снова закрыть.
  await call(db, owner, 'settings', {open: true});
  const pub = await call(db, null, 'map');
  assert.equal(pub.isOwner, false);
  assert.equal(pub.settings, null);
  assert.ok(pub.news.length > 0);
  await call(db, owner, 'settings', {open: false});
  await assert.rejects(call(db, member, 'map'), /GALAXY_CLOSED/);

  // Правка и удаление публикаций подтягиваются.
  await db.exec("update public.voc_room set state=jsonb_set(state,'{articles,p-war,title}','\"Кристофсис: штурм отбит\"'),state_revision=state_revision+1 where id=1");
  await db.exec("update public.voc_room set state=state #- '{articles,p-capital}',state_revision=state_revision+1 where id=1");
  await db.exec("update public.voc_shadow_posts set status='draft' where id='cis-1'");
  const after = await call(db, owner, 'map');
  assert.equal(after.news.find(n => n.postId === 'p-war').title, 'Кристофсис: штурм отбит');
  assert.ok(!after.news.some(n => n.postId === 'p-capital' || n.postId === 'cis-1'));

  // «Не про эту планету» — связь убирается и при повторной проверке не возвращается.
  await call(db, owner, 'unlink', {site: 'voc', postId: 'p-war', planet: 'kamino'});
  await call(db, owner, 'rescan');
  assert.deepEqual(links(await call(db, owner, 'map'), 'kamino'), []);
  // Новости КНС можно не показывать.
  await call(db, owner, 'settings', {cis: false});
  await db.exec("update public.voc_shadow_posts set status='published' where id='cis-1'");
  assert.ok(!(await call(db, owner, 'map')).news.some(n => n.site === 'cis'));
});

test('galaxy: works without the КНС site installed', async () => {
  const db = await database({withShadow: false});
  const map = await call(db, owner, 'map');
  assert.deepEqual(links(map, 'christophsis'), ['voc:p-war']);
});

test('galaxy-ai: the cron wakes the function only when there is work; AI links indirect mentions and puts a NEW planet on the map near a known one', async () => {
  const db = await database();
  await db.exec('select voc_private.galaxy_tick()');
  const calls = (await db.query('select url,body from net.calls')).rows;
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /functions\/v1\/galaxy-ai$/);
  assert.equal(calls[0].body.token, await token(db));

  const {createGalaxyHandler, planetForms} = await load();
  const asked = [];
  const answers = {
    'Дроиды высадились на Зероне': {known: ['Рилот'], new: [{name: 'Зерон', type: 'desert', region: 'outer', near: 'Рилот', about: 'Малоизвестный мир у Рилота.'}, {name: 'Фантазия', type: 'ice'}]},
    'Сенат заседал всю ночь': {known: ['Корусант', 'Чандрила', 'Неведомая'], new: []},
    'Флот КНС у Кашиика': {known: [], new: [{name: 'Кашиик', type: 'forest'}]}
  };
  const handler = createGalaxyHandler({supabaseUrl: 'https://project.supabase.co', serviceKey: 'service', workerUrl: 'https://ai.example.workers.dev', workerSecret: 'x'.repeat(40), freeTierConfirmed: 'true',
    fetch: async (url, options) => {
      if (url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_galaxy')) {
        const body = JSON.parse(options.body);
        await db.exec('set role service_role');
        try { const row = (await db.query('select public.voc_galaxy($1,$2::jsonb) r', [body.p_action, JSON.stringify(body.p_data)])).rows[0].r; return {ok: true, status: 200, text: async () => JSON.stringify(row)}; }
        catch (error) { return {ok: false, status: 400, text: async () => JSON.stringify({message: error.message})}; }
        finally { await db.exec('reset role'); }
      }
      const input = JSON.parse(JSON.parse(options.body).prompt);
      asked.push(input);
      assert.ok(input.known.includes('Корусант') && input.known.length >= 69);
      return {ok: true, status: 200, json: async () => ({text: '```json\n' + JSON.stringify(answers[input.title] || {known: [], new: []}) + '\n```'})};
    }});
  const res = await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: await token(db)})}));
  assert.equal(res.status, 200);
  assert.equal(asked.length, 3, 'three fresh posts in one run');
  await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: await token(db)})}));
  assert.equal(asked.length, 4, 'the rest on the next wake-up');
  const map = await call(db, owner, 'map');
  const zeron = map.planets.find(p => p.name === 'Зерон');
  assert.ok(zeron, 'new planet added');
  assert.equal(zeron.near, 'ryloth');
  assert.equal(zeron.type, 'desert');
  assert.equal(zeron.approx, true);
  assert.ok(!map.planets.some(p => p.name === 'Фантазия'), 'a planet that is not in the text is ignored');
  assert.ok(!map.planets.some(p => p.name === 'Кашиик'), 'a known planet is never duplicated');
  assert.deepEqual(links(map, zeron.id), ['voc:p-new-world']);
  assert.deepEqual(links(map, 'ryloth'), ['voc:p-new-world']);
  assert.equal(map.news.find(n => n.planet === 'ryloth').method, 'name', 'named in the text — found without AI');
  assert.deepEqual(links(map, 'chandrila'), ['voc:p-capital'], 'indirect mention understood by AI');
  assert.equal(map.news.find(n => n.planet === 'chandrila').method, 'ai');
  assert.equal(map.status.queue, 0);
  assert.equal(map.status.today, 4);
  assert.ok(map.status.log.some(l => /Зерон/.test(l.detail)));
  assert.ok(planetForms('Зерон').includes('Зероне'));

  // Позже в другой новости «Зерон» находится уже по названию, без ИИ.
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,p-later}','{"id":"p-later","createdAt":${now - 60e3},"title":"Гуманитарный конвой прибыл на Зерон","lead":"","paragraphs":[]}'::jsonb),state_revision=state_revision+1 where id=1`);
  assert.deepEqual(links(await call(db, owner, 'map'), zeron.id), ['voc:p-later', 'voc:p-new-world']);

  // Владелец правит и удаляет планету ИИ.
  await call(db, owner, 'planet_update', {id: zeron.id, region: 'mid', approx: false, about: 'Подтверждено редакцией.'});
  const fixed = (await call(db, owner, 'map')).planets.find(p => p.id === zeron.id);
  assert.equal(fixed.region, 'mid');
  assert.equal(fixed.approx, false);
  await assert.rejects(call(db, owner, 'planet_update', {id: zeron.id, name: 'Корусант'}), /GALAXY_DUPLICATE/);
  await call(db, owner, 'planet_delete', {id: zeron.id});
  const gone = await call(db, owner, 'map');
  assert.ok(!gone.planets.length && !links(gone, zeron.id).length);
  await assert.rejects(call(db, null, 'claim', {token: 'x'.repeat(40)}), /GALAXY_FORBIDDEN/);
});

test('galaxy-ai: without AI secrets jobs are postponed with a clear message; AI off stops the queue', async () => {
  const db = await database();
  await call(db, owner, 'map');
  const {createGalaxyHandler} = await load();
  const handler = createGalaxyHandler({supabaseUrl: 'https://project.supabase.co', serviceKey: 'service', workerUrl: '', workerSecret: '', freeTierConfirmed: '',
    fetch: async (url, options) => {
      const body = JSON.parse(options.body);
      await db.exec('set role service_role');
      try { const row = (await db.query('select public.voc_galaxy($1,$2::jsonb) r', [body.p_action, JSON.stringify(body.p_data)])).rows[0].r; return {ok: true, status: 200, text: async () => JSON.stringify(row)}; }
      finally { await db.exec('reset role'); }
    }});
  await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: await token(db)})}));
  const map = await call(db, owner, 'map');
  assert.match(map.status.lastError, /ИИ не настроен/);
  assert.ok(map.status.queue >= 3, 'jobs wait instead of failing');
  await call(db, owner, 'settings', {ai: false});
  assert.equal((await call(db, owner, 'map')).status.queue, 0);
  await db.exec('delete from net.calls; select voc_private.galaxy_tick()');
  assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n, 0);
});

test('planet name forms: every case of the last word, numbers kept, indeclinable names untouched', async () => {
  const {planetForms} = await load();
  assert.deepEqual(planetForms('Корусант').slice(0, 5), ['Корусант', 'Корусанта', 'Корусанту', 'Корусанте', 'Корусантом']);
  assert.ok(planetForms('Кореллия').includes('Кореллии'));
  assert.ok(planetForms('Нал Хатта').includes('Нал Хатте'));
  assert.ok(planetForms('Явин 4').includes('Явине 4'));
  assert.ok(planetForms('Кессель').includes('Кесселе'));
  assert.ok(planetForms('Корусант').includes('КОРУСАНТЕ'));
  assert.deepEqual(planetForms('Камино'), ['Камино', 'КАМИНО']);
  assert.deepEqual(planetForms('<script>'), []);
});
