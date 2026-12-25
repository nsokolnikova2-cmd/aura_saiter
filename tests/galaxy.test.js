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
    // В рубрике нет планеты — планета из заголовка; «подкрепление с Камино» в тексте — мимоходом, не считается.
    'p-war': {id: 'p-war', createdAt: now - 3600e3, title: 'Бои на Кристофсисе продолжаются', lead: 'Клоны удерживают кристальные кварталы.', categoryLine: 'ВОЙНА | ВНЕШНЕЕ КОЛЬЦО', bannerImage: 'assets/banner-coruscant.jpg', paragraphs: ['<b>КРИСТОФСИС</b> — третий день штурма. Подкрепление пришло с Камино.']},
    // Планета в рубрике — главное, даже если текст называет другие миры.
    'p-capital': {id: 'p-capital', createdAt: now - 7200e3, title: 'Сенат заседал всю ночь', lead: 'Делегаты Набу и Альдераана спорили до утра.', categoryLine: 'ПОЛИТИКА | КОРУСАНТ', bannerImage: 'data:image/png;base64,AAA', paragraphs: ['Делегаты Импресс Теты потребовали защиты.']},
    // Рубрика по умолчанию «… | КОРУСАНТ», а заголовок называет другую планету — значит, новость про неё (обновление 90).
    'p-default': {id: 'p-default', createdAt: now - 3000e3, title: 'Генерал Кеноби высадился на Утапау', lead: 'Бои идут в карстовых городах.', categoryLine: 'НОВОСТИ | КОРУСАНТ', paragraphs: ['Сенат на Корусанте ждёт доклада.']},
    'p-deep': {id: 'p-deep', createdAt: now - 7300e3, title: 'Делегаты Импресс Теты потребовали защиты', lead: '', categoryLine: 'ПОЛИТИКА | СЕНАТ', paragraphs: []},
    // Ни рубрика, ни заголовок, ни лид — одна планета, которую текст называет чаще всего.
    'p-body': {id: 'p-body', createdAt: now - 5000e3, title: 'Новый набор добровольцев', lead: 'Призыв объявлен во всех секторах.', categoryLine: 'ОБЩЕСТВО | АРМИЯ', paragraphs: ['Новобранцев отправят на Камино. По данным штаба, на Камино уже готовы казармы.', 'Часть экипировки привезут с Рилота.']},
    'p-old': {id: 'p-old', createdAt: now - 40 * 864e5, title: 'Старая новость о Набу', lead: '', paragraphs: []},
    // Планета не названа нигде — это работа для ИИ (выбрать одну из карты).
    'p-senate': {id: 'p-senate', createdAt: now - 600e3, title: 'В здании Сената прошло ночное заседание', lead: 'Канцлер выступил с речью.', categoryLine: 'ПОЛИТИКА | СЕНАТ', paragraphs: ['Делегаты спорили до утра.']},
    'p-quiet': {id: 'p-quiet', createdAt: now - 900e3, title: 'Дроиды высадились на Зероне', lead: 'Малоизвестный мир атакован.', categoryLine: 'ВОЙНА | ФРОНТ', paragraphs: ['Жители Зерона просят помощи.']}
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

test('galaxy: the map is open to everyone by default, only the owner can close it; known planets are found by name in every case, on both sites; drafts and old posts are skipped', async () => {
  const db = await database();
  const guestMap = await call(db, null, 'map');
  assert.equal(guestMap.open, true, 'open by link for everyone');
  assert.equal(guestMap.isOwner, false);
  assert.equal(guestMap.settings, null, 'guests get no owner settings');
  assert.equal(guestMap.status, null, 'guests get no owner status');
  assert.ok((await call(db, member, 'map')).news.length > 0);
  await assert.rejects(call(db, member, 'settings', {open: false}), /GALAXY_OWNER_REQUIRED/);
  const map = await call(db, owner, 'map');
  assert.equal(map.isOwner, true);
  assert.equal(map.open, true);
  assert.deepEqual(links(map, 'utapau'), ['voc:p-default'], 'default «… | КОРУСАНТ» rubric, another planet in the title — the title planet');
  assert.equal(map.news.find(n => n.postId === 'p-default').method, 'name');
  assert.deepEqual(links(map, 'christophsis'), ['voc:p-war'], 'no planet in the rubric — the planet from the title');
  assert.deepEqual(links(map, 'coruscant'), ['voc:p-capital'], 'upper-case rubric line «ПОЛИТИКА | КОРУСАНТ»');
  assert.equal(map.news.find(n => n.planet === 'coruscant').method, 'tag');
  assert.deepEqual(links(map, 'naboo'), [], 'the rubric planet wins over planets named in the lead (and the 40-day-old post is skipped)');
  assert.deepEqual(links(map, 'alderaan'), []);
  assert.deepEqual(links(map, 'empress-teta'), ['voc:p-deep'], '«Импресс Теты» in the title');
  assert.deepEqual(links(map, 'teth'), [], '«Импресс Теты» must not also give «Тет»');
  assert.deepEqual(links(map, 'kamino'), ['voc:p-body'], 'mentioned in passing in p-war — not attached; the most named planet of p-body');
  assert.deepEqual(links(map, 'ryloth'), [], 'only ONE planet from the body text');
  assert.deepEqual(links(map, 'kashyyyk'), ['cis:cis-1'], 'КНС post, «у Кашиика», «над Кашииком»');
  assert.deepEqual(links(map, 'tatooine'), [], 'draft');
  for (const n of map.news) assert.equal(map.news.filter(x => x.site === n.site && x.postId === n.postId).length, 1, 'one planet per post here: ' + n.postId);
  const war = map.news.find(n => n.postId === 'p-war');
  assert.equal(war.url, 'index.html?post=p-war');
  assert.equal(war.image, 'https://voice-of-coruscant.github.io/assets/banner-coruscant.jpg');
  assert.equal(map.news.find(n => n.postId === 'p-capital').image, '', 'embedded data: images are not copied');
  assert.equal(map.news.find(n => n.postId === 'cis-1').url, 'signal.html#post=cis-1');
  assert.equal(map.status.queue, 9, 'all publications await AI review');

  // Закрыть — видит только владелец; снова открыть.
  await call(db, owner, 'settings', {open: false});
  await assert.rejects(call(db, null, 'map'), /GALAXY_CLOSED/);
  await assert.rejects(call(db, member, 'map'), /GALAXY_CLOSED/);
  assert.equal((await call(db, owner, 'map')).open, false);
  await call(db, owner, 'settings', {open: true});
  assert.ok((await call(db, null, 'map')).news.length > 0);

  // Правка и удаление публикаций подтягиваются.
  await db.exec("update public.voc_room set state=jsonb_set(state,'{articles,p-war,title}','\"Кристофсис: штурм отбит\"'),state_revision=state_revision+1 where id=1");
  await db.exec("update public.voc_room set state=state #- '{articles,p-capital}',state_revision=state_revision+1 where id=1");
  await db.exec("update public.voc_shadow_posts set status='draft' where id='cis-1'");
  await db.exec("update public.voc_room set state=jsonb_set(state,'{articles,p-body,categoryLine}','\"ОБЩЕСТВО | РИЛОТ\"'),state_revision=state_revision+1 where id=1");
  const after = await call(db, owner, 'map');
  assert.equal(after.news.find(n => n.postId === 'p-war').title, 'Кристофсис: штурм отбит');
  assert.deepEqual(links(after, 'ryloth'), ['voc:p-body'], 'the editor changed the rubric planet — the post moved');
  assert.deepEqual(links(after, 'kamino'), []);
  assert.ok(!after.news.some(n => n.postId === 'p-capital' || n.postId === 'cis-1'));

  // «Не про эту планету» — связь убирается и при повторной проверке не возвращается.
  await call(db, owner, 'unlink', {site: 'voc', postId: 'p-war', planet: 'christophsis'});
  await call(db, owner, 'rescan');
  assert.deepEqual(links(await call(db, owner, 'map'), 'christophsis'), []);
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

test('galaxy-ai: cron, review of all news, named-world validation and planet links', async () => {
  const db = await database();
  await db.exec('select voc_private.galaxy_tick()');
  const calls = (await db.query('select url,body from net.calls')).rows;
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /functions\/v1\/galaxy-ai$/);
  assert.equal(calls[0].body.token, await token(db));

  const {createGalaxyHandler} = await load();
  const asked = [];
  const answers = {
    'В здании Сената прошло ночное заседание': {known: ['Неведомая', 'Корусант', 'Чандрила']},
    'Дроиды высадились на Зероне': {known: [], new: [{name: 'Зерон', type: 'desert', region: 'outer', near: 'Рилот'}]}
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
      const request = JSON.parse(options.body);
      // Военные сводки (версия 8) проверяются отдельным тестом.
      if (request.system === mod.PROMPT_WAR) return {ok: true, status: 200, json: async () => ({text: '{"control":[],"fleets":[]}'})};
      assert.match(request.system, /"new"/, 'AI checks each post for new worlds');
      const input = JSON.parse(request.prompt);
      asked.push(input);
      assert.ok(input.known.includes('Корусант') && input.known.includes('Раксус Прайм') && input.known.length >= 107);
      return {ok: true, status: 200, json: async () => ({text: '```json\n' + JSON.stringify(answers[input.title] || {known: []}) + '\n```'})};
    }});
  for (let i=0;i<4;i++) { const res = await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: await token(db)})})); assert.equal(res.status, 200); }
  assert.ok(asked.some(x => x.title === 'В здании Сената прошло ночное заседание'));
  assert.ok(asked.some(x => x.title === 'Дроиды высадились на Зероне'));
  const map = await call(db, owner, 'map');
  assert.deepEqual(map.planets.map(p=>p.name), ['Зерон'], 'named world is added');
  assert.deepEqual(links(map, 'coruscant').sort(), ['voc:p-capital', 'voc:p-senate']);
  assert.equal(map.news.find(n => n.postId === 'p-senate').method, 'ai');
  assert.deepEqual(links(map, 'chandrila'), [], 'AI gives one planet only');
  assert.ok(map.news.some(n => n.postId === 'p-quiet'), 'new world is linked to its news');
  assert.equal(map.status.queue, 0);
  assert.equal(map.status.today, 9);

  // Старая версия функции galaxy-ai (до обновления) ещё присылает «новые планеты» — база их не принимает.
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,p-later}','{"id":"p-later","createdAt":${now - 60e3},"title":"Конвой прибыл","lead":"","categoryLine":"ОБЩЕСТВО | ГУМАНИТАРКА","paragraphs":[]}'::jsonb),state_revision=state_revision+1 where id=1`);
  await call(db, owner, 'map');
  const secret = await token(db);
  await db.exec('set role service_role');
  await db.query("select public.voc_galaxy('done',$1::jsonb)", [JSON.stringify({token: secret, site: 'voc', postId: 'p-later', result: 'ok', known: [], planets: [{name: 'Фантазия', type: 'ice', forms: ['Фантазия']}]})]);
  await db.exec('reset role');
  assert.deepEqual((await call(db, owner, 'map')).planets.map(p=>p.name), ['Зерон']);

  // Если редактор потом указал планету в рубрике — связь от ИИ заменяется на неё.
  await db.exec("update public.voc_room set state=jsonb_set(state,'{articles,p-senate,categoryLine}','\"ПОЛИТИКА | ЧАНДРИЛА\"'),state_revision=state_revision+1 where id=1");
  const moved = await call(db, owner, 'map');
  assert.deepEqual(links(moved, 'chandrila'), ['voc:p-senate']);
  assert.deepEqual(links(moved, 'coruscant'), ['voc:p-capital']);
  await assert.rejects(call(db, null, 'claim', {token: 'x'.repeat(40)}), /GALAXY_FORBIDDEN/);
});

test('galaxy: named worlds get descriptions, invented names are refused, bots get a map link', async () => {
  const db = await database();
  await call(db, owner, 'map');
  const installed = (await db.query('select rules,new_from from voc_private.galaxy_config')).rows[0];
  assert.equal(installed.rules, 12);
  assert.ok(installed.new_from, 'new planets only from the moment of install');
  // Как будто версию 4 поставили три часа назад: все тестовые публикации — «новые».
  await db.exec("update voc_private.galaxy_config set new_from=now()-interval '3 hours'");
  await call(db, owner, 'rescan');
  const {createGalaxyHandler} = await load();
  const asked = [];
  const answers = {
    'Дроиды высадились на Зероне': {known: [], new: [{name: 'Зерон', type: 'desert', region: 'outer', near: 'Рилот', about: 'Сухой мир у торговых путей.', species: 'люди, тви\'леки'}]},
    'В здании Сената прошло ночное заседание': {known: ['Корусант'], new: [{name: 'Республика', type: 'urban'}]},
    'Бои на Кристофсисе продолжаются': {known: ['Кристофсис'], new: [{name: 'Фантазия', type: 'ice', region: 'deep'}]},
    'Новый набор добровольцев': {known: [], new: [{name: 'Камино', type: 'ocean'}]}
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
      const request = JSON.parse(options.body);
      // Военные сводки (версия 8) проверяются отдельным тестом.
      if (request.system === mod.PROMPT_WAR) return {ok: true, status: 200, json: async () => ({text: '{"control":[],"fleets":[]}'})};
      assert.match(request.system, /"new"/, 'new publications: the AI may name a new world');
      const input = JSON.parse(request.prompt);
      asked.push(input.title);
      return {ok: true, status: 200, json: async () => ({text: JSON.stringify(answers[input.title] || {known: []})})};
    }});
  for (let i = 0; i < 4; i++) {
    const res = await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: await token(db)})}));
    assert.equal(res.status, 200);
  }

  assert.ok(asked.includes('Бои на Кристофсисе продолжаются'), 'known rubric does not hide other worlds');
  assert.ok(asked.includes('Дроиды высадились на Зероне'));
  assert.ok(asked.includes('Сенат заседал всю ночь'), 'rubric is also reviewed');
  const map = await call(db, owner, 'map');
  assert.equal(map.planets.length, 1, 'only the world named in the news is added');
  const zeron = map.planets[0];
  assert.equal(zeron.name, 'Зерон');
  assert.match(zeron.id, /^x-[0-9a-f]{10}$/);
  assert.deepEqual([zeron.type, zeron.region, zeron.near, zeron.approx, zeron.site, zeron.postId], ['desert', 'outer', 'ryloth', true, 'voc', 'p-quiet']);
  assert.equal(zeron.about, 'Сухой мир у торговых путей.');
  assert.equal(zeron.species, 'люди, тви\'леки');
  assert.deepEqual(links(map, zeron.id), ['voc:p-quiet']);
  assert.deepEqual(links(map, 'coruscant').sort(), ['voc:p-capital', 'voc:p-senate']);
  assert.deepEqual(links(map, 'christophsis'), ['voc:p-war']);
  assert.ok(map.status.log.some(l => l.detail === 'Новая планета: Зерон'));
  // Следующая новость про Зерон встаёт на него сама, без ИИ.
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,p-next}','{"id":"p-next","createdAt":${Date.now() - 60e3},"title":"Гуманитарный конвой прибыл на Зерон","lead":"","categoryLine":"ОБЩЕСТВО | ЗЕРОН","paragraphs":[]}'::jsonb),state_revision=state_revision+1 where id=1`);
  const next = await call(db, owner, 'map');
  assert.deepEqual(links(next, zeron.id), ['voc:p-next', 'voc:p-quiet']);
  assert.equal(next.news.find(n => n.postId === 'p-next').method, 'tag');
  // Ссылка «на карте» для ботов Discord: планета новости, общая карта или ничего (карта закрыта).
  const link = async (site, id) => (await db.query('select voc_private.galaxy_map_link($1,$2) v', [site, id])).rows[0].v;
  assert.deepEqual(await link('voc', 'p-quiet'), {url: 'https://voice-of-coruscant.github.io/map.html#' + zeron.id, planet: zeron.id, name: 'Зерон'});
  assert.deepEqual(await link('cis', 'cis-1'), {url: 'https://voice-of-coruscant.github.io/map-cis.html#kashyyyk', planet: 'kashyyyk', name: 'Кашиик'});
  assert.deepEqual(await link('voc', 'p-missing'), {url: 'https://voice-of-coruscant.github.io/map.html'});
  await call(db, owner, 'settings', {open: false});
  assert.deepEqual(await link('voc', 'p-quiet'), {off: true});
  await call(db, owner, 'settings', {open: true});
  // Лимит новых планет в сутки.
  await db.exec("update voc_private.galaxy_config set new_daily=1");
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,p-far}','{"id":"p-far","createdAt":${Date.now() - 30e3},"title":"Беженцы с Аргуса","lead":"","categoryLine":"ОБЩЕСТВО","paragraphs":[]}'::jsonb),state_revision=state_revision+1 where id=1`);
  await call(db, owner, 'map');
  const secret = await token(db);
  await db.exec('set role service_role');
  // Название, которого нет в новости, база не принимает, даже если его прислали напрямую.
  await db.query("select public.voc_galaxy('done',$1::jsonb)", [JSON.stringify({token: secret, site: 'voc', postId: 'p-far', result: 'ok', known: [], planets: [{name: 'Фантазия', type: 'ice', forms: ['Фантазия']}]})]);
  await db.query("select public.voc_galaxy('done',$1::jsonb)", [JSON.stringify({token: secret, site: 'voc', postId: 'p-far', result: 'ok', known: [], planets: [{name: 'Аргус', type: 'ice', forms: ['Аргус', 'Аргуса']}]})]);
  await db.exec('reset role');
  assert.equal((await call(db, owner, 'map')).planets.length, 1, 'daily limit');
  // Владелец дописывает жителей и подтверждает место.
  await call(db, owner, 'planet_update', {id: zeron.id, species: 'фермеры', approx: false});
  const fixed = (await call(db, owner, 'map')).planets[0];
  assert.deepEqual([fixed.species, fixed.approx], ['фермеры', false]);
  // Повторная установка не трогает новые планеты и дату начала.
  await db.exec(galaxySql);
  assert.equal((await call(db, owner, 'map')).planets.length, 1);
});

test('galaxy v5: older posts of the last 30 days are searched once for unknown worlds (Форулон, Йорх); the owner can add a planet by hand', async () => {
  const db = await database();
  const day = 864e5;
  const put = async (id, post) => db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,${id}}','${JSON.stringify({id, ...post})}'::jsonb),state_revision=state_revision+1 where id=1`);
  await put('p-forulon', {createdAt: now - 10 * day, title: 'Беженцы с Форулона прибыли на Корусант', lead: 'Лагерь развернули у космопорта.', categoryLine: 'ОБЩЕСТВО | КОРУСАНТ', paragraphs: ['Корабли с Форулона садятся каждый час.']});
  await put('p-yorh', {createdAt: now - 12 * day, title: 'Тяжёлые бои за космопорт', lead: 'Клоны закрепились.', categoryLine: 'ВОЙНА | ЙОРХ', paragraphs: ['Штурм продолжается.']});
  await put('p-plain', {createdAt: now - 9 * day, title: 'Сенат принял бюджет', lead: 'Голосование заняло час.', categoryLine: 'ПОЛИТИКА | СЕНАТ', paragraphs: ['Сенаторы спорили у трибуны.']});
  await put('p-ancient', {createdAt: now - 40 * day, title: 'Беженцы с Аргуса', lead: '', categoryLine: 'ОБЩЕСТВО', paragraphs: []});
  await call(db, owner, 'map');
  // Как будто база была на версии 4 — устанавливаем версию 5 поверх.
  await db.exec("update voc_private.galaxy_config set rules=4,new_from=now()-interval '1 hour'; update voc_private.galaxy_seen set ai='done' where ai='queued'");
  await db.exec(galaxySql);
  const queued = (await db.query("select post_id from voc_private.galaxy_seen where ai='queued' and force_new order by post_id")).rows.map(r => r.post_id);
  for (const id of ['p-forulon','p-yorh','p-ancient']) assert.ok(queued.includes(id), 'migration rechecks ' + id);
  assert.ok((await call(db, owner, 'map')).status.log.some(l => /Поиск новых планет в публикациях за 30 дней: в очереди ИИ — 2/.test(l.detail)));
  const {createGalaxyHandler} = await load();
  const modes = {};
  const answers = {
    'Беженцы с Форулона прибыли на Корусант': {known: ['Корусант'], new: [{name: 'Форулон', type: 'rocky', region: 'mid', near: 'Кашиик', about: 'Аграрный мир Среднего Кольца.', species: 'люди'}]},
    'Тяжёлые бои за космопорт': {known: [], new: [{name: 'Йорх', type: 'ice', region: 'outer', near: 'Хот', about: 'Холодный мир на краю Внешнего Кольца.', species: ''}]}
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
      const request = JSON.parse(options.body), input = JSON.parse(request.prompt);
      modes[input.title] = /"new"/.test(request.system);
      return {ok: true, status: 200, json: async () => ({text: JSON.stringify(answers[input.title] || {known: []})})};
    }});
  for (let i = 0; i < 6; i++) await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: await token(db)})}));
  assert.equal(modes['Беженцы с Форулона прибыли на Корусант'], true, 'old post searched for a new world');
  const map = await call(db, owner, 'map');
  const byName = Object.fromEntries(map.planets.map(p => [p.name, p]));
  assert.deepEqual(Object.keys(byName).sort(), ['Йорх', 'Форулон']);
  assert.deepEqual([byName['Форулон'].near, byName['Форулон'].about, byName['Форулон'].species], ['kashyyyk', 'Аграрный мир Среднего Кольца.', 'люди']);
  assert.deepEqual(links(map, byName['Форулон'].id), ['voc:p-forulon']);
  assert.deepEqual(links(map, byName['Йорх'].id), ['voc:p-yorh'], 'the rubric planet — the post stands on it');
  assert.equal(map.news.find(n => n.postId === 'p-forulon').method, 'name', 'default КОРУСАНТ rubric + the title names the new world — the post moves to it');
  // Второй раз те же публикации не спрашиваются.
  assert.equal((await call(db, owner, 'discover')).queued, 0);
  // Владелец добавляет планету сам — новости, где она названа, сразу на ней.
  await put('p-vorz', {createdAt: now - 5 * day, title: 'Караван ушёл на Ворзин', lead: '', categoryLine: 'ОБЩЕСТВО', paragraphs: ['На Ворзине ждут грузы.']});
  await call(db, owner, 'map');
  await assert.rejects(call(db, member, 'planet_add', {name: 'Ворзин'}), /GALAXY_OWNER_REQUIRED/);
  await assert.rejects(call(db, owner, 'planet_add', {name: 'Корусант'}), /GALAXY_DUPLICATE/);
  await assert.rejects(call(db, owner, 'planet_add', {name: 'ворзин'}), /GALAXY_INVALID/);
  const added = await call(db, owner, 'planet_add', {name: 'Ворзин', type: 'forest', region: 'outer', near: 'ryloth', about: 'Лесной мир.', species: 'ворзины', forms: ['Ворзин', 'Ворзина', 'Ворзину', 'Ворзине', 'Ворзином']});
  assert.equal(added.links, 1);
  const after = await call(db, owner, 'map');
  const vorz = after.planets.find(p => p.name === 'Ворзин');
  assert.deepEqual([vorz.type, vorz.near, vorz.approx, vorz.species], ['forest', 'ryloth', false, 'ворзины']);
  assert.deepEqual(links(after, vorz.id), ['voc:p-vorz']);
  await call(db, owner, 'settings', {ai: false});
  await assert.rejects(call(db, owner, 'discover'), /GALAXY_AI_OFF/);
  // Повторная установка не запускает поиск заново.
  await db.exec(galaxySql);
  assert.ok((await db.query("select count(*)::int n from voc_private.galaxy_seen where force_new")).rows[0].n > 0, 'paused work remains queued');
});

test('galaxy v2 install: planets invented by the AI and old «every planet in the text» links are cleaned once; owner-confirmed planets stay', async () => {
  const db = await database();
  await call(db, owner, 'map');
  await db.exec(`insert into voc_private.galaxy_planets(id,name,forms,approx) values('x-fake','Буревестник','{"Буревестник","Буревестника"}',true),('x-ok','Зерон','{"Зерон","Зероне"}',false);
    insert into voc_private.galaxy_news(site,post_id,planet_id,method) values('voc','p-war','x-fake','ai'),('voc','p-war','kamino','name');
    update voc_private.galaxy_config set rules=1;`);
  await db.exec(galaxySql);
  const map = await call(db, owner, 'map');
  assert.deepEqual(map.planets.map(p => p.name), ['Зерон'], 'invented planet removed, confirmed one kept');
  assert.deepEqual(links(map, 'kamino'), ['voc:p-body']);
  assert.deepEqual(links(map, 'x-ok'), ['voc:p-quiet'], 'the confirmed planet is found by name');
  assert.deepEqual(links(map, 'christophsis'), ['voc:p-war']);
  assert.ok(map.status.log.some(l => /пересобрана/.test(l.detail)));
  // Повторная установка ничего не ломает.
  await db.exec(galaxySql);
  assert.deepEqual(links(await call(db, owner, 'map'), 'christophsis'), ['voc:p-war']);
  // Владелец правит и удаляет свою планету.
  await call(db, owner, 'planet_update', {id: 'x-ok', region: 'mid', about: 'Подтверждено редакцией.'});
  assert.equal((await call(db, owner, 'map')).planets[0].region, 'mid');
  await assert.rejects(call(db, owner, 'planet_update', {id: 'x-ok', name: 'Корусант'}), /GALAXY_DUPLICATE/);
  await call(db, owner, 'planet_delete', {id: 'x-ok'});
  const gone = await call(db, owner, 'map');
  assert.ok(!gone.planets.length && !links(gone, 'x-ok').length);
});

test('galaxy v3 install: the map opens to everyone once, links are rebuilt with the «default КОРУСАНТ rubric» rule; a later close by the owner stays', async () => {
  const db = await database();
  await call(db, owner, 'map');
  // Как было после обновления 89: карта закрыта, новость с рубрикой по умолчанию висит на Корусанте.
  await db.exec(`update voc_private.galaxy_config set rules=2,open=false;
    delete from voc_private.galaxy_news where post_id='p-default';
    insert into voc_private.galaxy_news(site,post_id,planet_id,method) values('voc','p-default','coruscant','tag');`);
  await db.exec(galaxySql);
  const map = await call(db, null, 'map');
  assert.equal(map.open, true, 'v3 opens the map by link');
  assert.deepEqual(links(map, 'utapau'), ['voc:p-default']);
  assert.ok(!links(map, 'coruscant').includes('voc:p-default'), 'the wrong Корусант link is gone');
  const own = await call(db, owner, 'map');
  assert.ok(own.status.log.some(l => /открыта всем по ссылке/.test(l.detail)), 'the owner sees the v3 note in the log');
  // Владелец закрыл — повторная установка не открывает снова.
  await call(db, owner, 'settings', {open: false});
  await db.exec(galaxySql);
  await assert.rejects(call(db, null, 'map'), /GALAXY_CLOSED/);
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
  assert.equal(map.status.queue, 9, 'jobs wait instead of failing');
  await call(db, owner, 'settings', {ai: false});
  assert.equal((await call(db, owner, 'map')).status.queue, 9, 'pausing does not discard jobs');
  await db.exec('delete from net.calls; select voc_private.galaxy_tick()');
  assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n, 0);
});

test('galaxy-ai answer check: a new world only for new publications, only if named in the news, never a general word or a known planet', async () => {
  const {galaxyAnswer} = await load();
  const known = [{name: 'Рилот', forms: ['Рилот', 'Рилоте']}, {name: 'Корусант', forms: ['Корусант', 'Корусанте']}];
  const job = {mode: 'new', tag: 'ВОЙНА | ФРОНТ', title: 'Дроиды высадились на Зероне', lead: '', text: 'Жители Зерона просят помощи.'};
  const zeron = {name: 'Зерон', type: 'desert', region: 'outer', near: 'Рилоте', about: 'Сухой мир.', species: 'люди'};
  const ok = galaxyAnswer({known: [], new: [zeron]}, job, known);
  assert.equal(ok.planets.length, 1);
  assert.deepEqual([ok.planets[0].name, ok.planets[0].near, ok.planets[0].about, ok.planets[0].species], ['Зерон', 'Рилот', 'Сухой мир.', 'люди']);
  assert.ok(ok.planets[0].forms.includes('Зероне'));
  assert.deepEqual(galaxyAnswer({known: [], new: [zeron]}, {...job, mode: 'pick'}, known).planets, [], 'old publications: no new planets');
  assert.deepEqual(galaxyAnswer({known: [], new: [{name: 'Фантазия'}]}, job, known).planets, [], 'not named in the news');
  assert.deepEqual(galaxyAnswer({known: [], new: [{name: 'Республика'}]}, {...job, text: 'Республика ответит.'}, known).planets, [], 'general word');
  const dup = galaxyAnswer({known: [], new: [{name: 'Корусант'}]}, {...job, text: 'На Корусанте тихо.'}, known);
  assert.deepEqual([dup.known, dup.planets], [['Корусант'], []], 'a known planet is not added twice');
  assert.deepEqual(galaxyAnswer({known: [], new: [{name: 'Зер'}]}, job, known).planets, [], 'a piece of a word is not a name');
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

test('galaxy v6: the owner adds several maps (photos) per planet with captions and a visible side; guests only see them; added planets keep a long dossier', async () => {
  const db = await database();
  await call(db, owner, 'map');
  // Только владелец, только https, только существующая планета, до 12 на планету.
  await assert.rejects(call(db, member, 'map_add', {planet: 'geonosis', url: 'https://img.test/a.jpg'}), /GALAXY_OWNER_REQUIRED/);
  await assert.rejects(call(db, null, 'map_add', {planet: 'geonosis', url: 'https://img.test/a.jpg'}), /GALAXY_LOGIN/);
  await assert.rejects(call(db, owner, 'map_add', {planet: 'geonosis', url: 'http://img.test/a.jpg'}), /GALAXY_BAD_IMAGE/);
  await assert.rejects(call(db, owner, 'map_add', {planet: 'geonosis', url: 'javascript:alert(1)'}), /GALAXY_BAD_IMAGE/);
  await assert.rejects(call(db, owner, 'map_add', {planet: 'no-such', url: 'https://img.test/a.jpg'}), /GALAXY_NOT_FOUND/);
  const a = await call(db, owner, 'map_add', {planet: 'geonosis', url: 'https://img.test/a.jpg', title: '<b>Оборона</b> космопорта', note: 'Батареи', side: 'all'});
  const b = await call(db, owner, 'map_add', {planet: 'geonosis', url: 'https://img.test/b.jpg', title: 'Ульи', side: 'cis'});
  await call(db, owner, 'map_add', {planet: 'kamino', url: 'https://img.test/c.jpg', title: 'Типока', side: 'rep'});
  await call(db, owner, 'map_add', {planet: 'naboo', url: 'https://img.test/d.jpg', side: 'whatever'});
  const mine = await call(db, owner, 'map', {side: 'rep'});
  assert.equal(mine.maps.length, 4, 'the owner sees every map on both versions');
  const geo = mine.maps.filter(m => m.planet === 'geonosis');
  assert.deepEqual(geo.map(m => [m.title, m.note, m.side]), [['Оборона космопорта', 'Батареи', 'all'], ['Ульи', '', 'cis']], 'tags stripped, several per planet');
  assert.equal(mine.maps.find(m => m.planet === 'naboo').side, 'all', 'unknown side → both versions');
  // Гости видят общие карты и карты своей версии.
  const rep = await call(db, null, 'map', {side: 'rep'});
  assert.deepEqual(rep.maps.map(m => m.title).sort(), ['', 'Оборона космопорта', 'Типока'].sort());
  const cis = await call(db, member, 'map', {side: 'cis'});
  assert.deepEqual(cis.maps.map(m => m.title).sort(), ['', 'Оборона космопорта', 'Ульи'].sort());
  assert.deepEqual((await call(db, null, 'map')).maps.map(m => m.title).sort(), rep.maps.map(m => m.title).sort(), 'no side → the Republic version');
  // Правка подписи и видимости, удаление.
  await call(db, owner, 'map_update', {id: a.id, title: 'Щит', note: '', side: 'rep'});
  await assert.rejects(call(db, member, 'map_update', {id: a.id, title: 'x'}), /GALAXY_OWNER_REQUIRED/);
  let m = (await call(db, owner, 'map')).maps.find(x => x.id === a.id);
  assert.deepEqual([m.title, m.note, m.side], ['Щит', '', 'rep']);
  assert.equal((await call(db, null, 'map', {side: 'cis'})).maps.some(x => x.id === a.id), false);
  await call(db, owner, 'map_delete', {id: b.id});
  await assert.rejects(call(db, owner, 'map_delete', {id: b.id}), /GALAXY_NOT_FOUND/);
  for (let i = 0; i < 11; i++) await call(db, owner, 'map_add', {planet: 'kamino', url: 'https://img.test/k' + i + '.jpg'});
  await assert.rejects(call(db, owner, 'map_add', {planet: 'kamino', url: 'https://img.test/k99.jpg'}), /GALAXY_MAPS_LIMIT/);
  // Добавленная планета: длинное досье владельца; карты уходят вместе с ней.
  const added = await call(db, owner, 'planet_add', {name: 'Ворзин', type: 'forest', region: 'outer', near: 'ryloth', about: 'Лесной мир.',
    lore: 'Ворзин — лесной мир.\n\nВторой абзац <script>x</script> истории.', forms: ['Ворзин', 'Ворзина', 'Ворзину', 'Ворзине', 'Ворзином']});
  let vorz = (await call(db, owner, 'map')).planets.find(p => p.name === 'Ворзин');
  assert.equal(vorz.lore, 'Ворзин — лесной мир.\n\nВторой абзац script>x/script> истории.', 'paragraphs kept, no HTML');
  await call(db, owner, 'planet_update', {id: vorz.id, lore: 'Новый рассказ.'});
  vorz = (await call(db, owner, 'map')).planets.find(p => p.name === 'Ворзин');
  assert.equal(vorz.lore, 'Новый рассказ.');
  await call(db, owner, 'map_add', {planet: vorz.id, url: 'https://img.test/v.jpg'});
  await call(db, owner, 'planet_delete', {id: vorz.id});
  assert.equal((await db.query("select count(*)::int n from voc_private.galaxy_maps where planet_id=$1", [vorz.id])).rows[0].n, 0);
  assert.ok(added);
  // Таблица закрыта от прямого доступа; повторная установка карты не теряет.
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from voc_private.galaxy_maps'), /permission denied/);
  await db.exec('reset role');
  const before = (await call(db, owner, 'map')).maps.length;
  await db.exec(galaxySql);
  assert.equal((await call(db, owner, 'map')).maps.length, before);
});

test('galaxy v7: each map version shows only its own news; editors set exact control and fleets (only their side); hidden fleets; «find a planet in the news» re-asks the AI with a hint and saves a dossier', async () => {
  const db = await database();
  const repEd = 'c3333333-3333-4333-8333-333333333333', cisEd = 'd4444444-4444-4444-8444-444444444444';
  await db.query('insert into auth.users values($1),($2)', [repEd, cisEd]);
  await db.query("insert into public.voc_profiles(id,username,is_admin) values($1,'Редактор',false),($2,'Редактор КНС',false)", [repEd, cisEd]);
  await db.query("update public.voc_profiles set access_role='editor' where id=$1", [repEd]);
  await db.query('insert into voc_private.shadow_editors(user_id,added_by) values($1,$2)', [cisEd, owner]);
  // Новости: Республика — только «Голос», КНС — только «Вестник»; старые страницы без side получают обе.
  const all = await call(db, owner, 'map');
  assert.ok(all.news.some(n => n.site === 'voc') && all.news.some(n => n.site === 'cis'));
  const rep = await call(db, null, 'map', {side: 'rep'}), cis = await call(db, null, 'map', {side: 'cis'});
  assert.ok(rep.news.length > 0 && rep.news.every(n => n.site === 'voc'));
  assert.ok(cis.news.length > 0 && cis.news.every(n => n.site === 'cis'));
  assert.equal(rep.edit, null, 'guests cannot edit');
  assert.equal((await call(db, member, 'map', {side: 'rep'})).edit, null, 'ordinary members cannot edit');
  assert.deepEqual((await call(db, repEd, 'map', {side: 'rep'})).edit, {rep: true, cis: false});
  assert.deepEqual((await call(db, cisEd, 'map', {side: 'cis'})).edit, {rep: false, cis: true});
  assert.deepEqual((await call(db, owner, 'map', {side: 'cis'})).edit, {rep: true, cis: true});
  // Контроль: точное значение от редакции.
  await assert.rejects(call(db, member, 'control_set', {planet: 'geonosis', side: 'cis'}), /GALAXY_EDITOR_REQUIRED/);
  await assert.rejects(call(db, null, 'control_set', {planet: 'geonosis', side: 'cis'}), /GALAXY_LOGIN|GALAXY_EDITOR_REQUIRED/);
  await assert.rejects(call(db, repEd, 'control_set', {planet: 'geonosis', side: 'empire'}), /GALAXY_INVALID/);
  await assert.rejects(call(db, repEd, 'control_set', {planet: 'no-such', side: 'rep'}), /GALAXY_NOT_FOUND/);
  await call(db, cisEd, 'control_set', {planet: 'geonosis', side: 'cis'});
  await call(db, repEd, 'control_set', {planet: 'kamino', side: 'rep'});
  await call(db, repEd, 'control_set', {planet: 'naboo', side: 'rep'});
  await call(db, owner, 'control_set', {planet: 'naboo', side: ''});
  const ctl = (await call(db, null, 'map', {side: 'cis'})).control;
  assert.deepEqual([ctl.geonosis, ctl.kamino, ctl.naboo], ['cis', 'rep', undefined], 'cleared by the owner — no side (version 8 lore stays elsewhere)');
  // Флоты: редакция — только своей стороны.
  await assert.rejects(call(db, repEd, 'fleet_add', {planet: 'geonosis', side: 'cis', ships: [['providence', 1]]}), /GALAXY_SIDE_FORBIDDEN/);
  await assert.rejects(call(db, member, 'fleet_add', {planet: 'kamino', side: 'rep', ships: [['venator', 1]]}), /GALAXY_EDITOR_REQUIRED/);
  await assert.rejects(call(db, repEd, 'fleet_add', {planet: 'kamino', side: 'rep', ships: []}), /GALAXY_FLEET_EMPTY/);
  await assert.rejects(call(db, repEd, 'fleet_add', {planet: 'kamino', side: 'rep', ships: [['Bad Id!', 2]]}), /GALAXY_FLEET_EMPTY/);
  const open = await call(db, repEd, 'fleet_add', {planet: 'kamino', side: 'rep', name: '<b>Открытый</b> круг', note: 'Охрана верфей', visible: 'all',
    ships: [['venator', 3], ['arc170', 2000], ['pelta', 0], ['acclamator', 2]]});
  const secret = await call(db, cisEd, 'fleet_add', {planet: 'geonosis', side: 'cis', name: 'Резерв', visible: 'cis', ships: [['lucrehulk', 1], ['vulture', 40]]});
  const shown = await call(db, cisEd, 'fleet_add', {planet: 'geonosis', side: 'cis', name: 'Охрана', visible: 'whatever', ships: [['munificent', 2]]});
  let f = (await call(db, owner, 'map')).fleets.find(x => x.id === open.id);
  assert.deepEqual([f.planet, f.side, f.name, f.note, f.visible, f.ships], ['kamino', 'rep', 'Открытый круг', 'Охрана верфей', 'all', [['venator', 3], ['arc170', 999], ['acclamator', 2]]],
    'tags stripped, counts 1..999, zero rows dropped');
  assert.equal((await call(db, owner, 'map')).fleets.find(x => x.id === shown.id).visible, 'all', 'unknown visibility → both versions');
  // Видимость: скрытый флот КНС видят только карта КНС, её редакция и владелец.
  // Флоты по канону (версия 8) здесь не считаются — только добавленные в тесте.
  const lore = new Set(all.fleets.map(x => x.id));
  assert.ok(all.fleets.some(x => x.planet === 'kamino' && x.side === 'rep') && all.fleets.some(x => x.planet === 'geonosis' && x.side === 'cis'), 'lore fleets');
  const ids = list => list.fleets.filter(x => !lore.has(x.id)).map(x => x.id).sort((a, b) => a - b);
  assert.deepEqual(ids(await call(db, null, 'map', {side: 'rep'})), [open.id, shown.id].sort((a, b) => a - b));
  assert.deepEqual(ids(await call(db, repEd, 'map', {side: 'rep'})), [open.id, shown.id].sort((a, b) => a - b));
  assert.equal(ids(await call(db, null, 'map', {side: 'cis'})).length, 3);
  assert.equal(ids(await call(db, cisEd, 'map', {side: 'rep'})).length, 3, 'the side editor sees its hidden fleets on either version');
  assert.equal(ids(await call(db, owner, 'map', {side: 'rep'})).length, 3);
  // Правка и удаление — только своей стороны.
  await assert.rejects(call(db, repEd, 'fleet_update', {id: secret.id, name: 'x'}), /GALAXY_SIDE_FORBIDDEN/);
  await assert.rejects(call(db, repEd, 'fleet_delete', {id: secret.id}), /GALAXY_SIDE_FORBIDDEN/);
  await call(db, cisEd, 'fleet_update', {id: secret.id, planet: 'raxus', name: 'Резерв Ракса', visible: 'all', ships: [['providence', 2]]});
  f = (await call(db, null, 'map', {side: 'rep'})).fleets.find(x => x.id === secret.id);
  assert.deepEqual([f.planet, f.name, f.ships], ['raxus', 'Резерв Ракса', [['providence', 2]]]);
  await call(db, owner, 'fleet_delete', {id: shown.id});
  await assert.rejects(call(db, owner, 'fleet_delete', {id: shown.id}), /GALAXY_NOT_FOUND/);
  for (let i = 0; i < 6; i++) await call(db, repEd, 'fleet_add', {planet: 'kamino', side: 'rep', ships: [['laat', 1]]});
  await assert.rejects(call(db, repEd, 'fleet_add', {planet: 'kamino', side: 'rep', ships: [['laat', 1]]}), /GALAXY_FLEETS_LIMIT/);
  // Таблицы закрыты от прямого доступа.
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from voc_private.galaxy_fleets'), /permission denied/);
  await assert.rejects(db.query('select * from voc_private.galaxy_control'), /permission denied/);
  await db.exec('reset role');

  // «Найти планету в новостях»: Форулон, о котором ИИ уже спрашивали (asked_new), — читается ещё раз с подсказкой.
  const day = 864e5;
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,p-forulon}','${JSON.stringify({id: 'p-forulon', createdAt: now - 20 * day,
    title: 'Беженцы прибыли на Корусант', lead: 'Корабли идут с Форулона.', categoryLine: 'ОБЩЕСТВО | КОРУСАНТ', paragraphs: ['На Форулоне неспокойно.']})}'::jsonb),state_revision=state_revision+1 where id=1`);
  await call(db, owner, 'map');
  await db.exec("update voc_private.galaxy_seen set ai='done',asked_new=true,force_new=false where post_id='p-forulon'");
  await assert.rejects(call(db, repEd, 'probe', {name: 'Форулон'}), /GALAXY_OWNER_REQUIRED/);
  await assert.rejects(call(db, owner, 'probe', {name: 'Республика'}), /GALAXY_INVALID/);
  assert.equal((await call(db, owner, 'probe', {name: 'Камино'})).known, 'kamino');
  const look = await call(db, owner, 'probe', {name: 'Форулон', forms: ['Форулон', 'Форулона', 'Форулону', 'Форулоне', 'Форулоном']});
  assert.deepEqual([look.found, look.queued, look.posts.map(p => p.postId)], [1, 0, ['p-forulon']], 'without ask — just a look');
  assert.equal((await db.query("select ai from voc_private.galaxy_seen where post_id='p-forulon'")).rows[0].ai, 'done');
  assert.equal((await call(db, owner, 'probe', {name: 'Зурбаран'})).found, 0);
  const asked = await call(db, owner, 'probe', {name: 'форулон', forms: ['Форулон', 'Форулона', 'Форулону', 'Форулоне', 'Форулоном'], ask: true});
  assert.deepEqual([asked.name, asked.found, asked.queued], ['Форулон', 1, 1]);
  const row = (await db.query("select ai,force_new,hint from voc_private.galaxy_seen where post_id='p-forulon'")).rows[0];
  assert.deepEqual([row.ai, row.force_new, row.hint], ['queued', true, 'Форулон']);
  const {createGalaxyHandler} = await load();
  let seen = null;
  const handler = createGalaxyHandler({supabaseUrl: 'https://project.supabase.co', serviceKey: 'service', workerUrl: 'https://ai.example.workers.dev', workerSecret: 'x'.repeat(40), freeTierConfirmed: 'true',
    fetch: async (url, options) => {
      if (url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_galaxy')) {
        const body = JSON.parse(options.body);
        await db.exec('set role service_role');
        try { const r = (await db.query('select public.voc_galaxy($1,$2::jsonb) r', [body.p_action, JSON.stringify(body.p_data)])).rows[0].r; return {ok: true, status: 200, text: async () => JSON.stringify(r)}; }
        catch (error) { return {ok: false, status: 400, text: async () => JSON.stringify({message: error.message})}; }
        finally { await db.exec('reset role'); }
      }
      const request = JSON.parse(options.body);
      // Военные сводки (версия 8) проверяются отдельным тестом.
      if (request.system === mod.PROMPT_WAR) return {ok: true, status: 200, json: async () => ({text: '{"control":[],"fleets":[]}'})};
      const input = JSON.parse(request.prompt);
      if (input.hint) seen = {system: request.system, input};
      return {ok: true, status: 200, json: async () => ({text: JSON.stringify({known: [], new: [{name: 'Форулон', type: 'rocky', region: 'mid', near: 'Кашиик',
        about: 'Аграрный мир.', species: 'люди', lore: 'Форулон — тихий аграрный мир.\n\nОттуда бегут беженцы.'}]})})};
    }});
  const tk = await token(db);
  await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: tk})}));
  assert.equal(seen.input.hint, 'Форулон', 'the AI is told which name to look for');
  assert.match(seen.system, /lore/);
  const after = await call(db, owner, 'map', {side: 'rep'});
  const forulon = after.planets.find(p => p.name === 'Форулон');
  assert.ok(forulon, 'the planet is added');
  assert.equal(forulon.lore, 'Форулон — тихий аграрный мир.\n\nОттуда бегут беженцы.', 'the AI dossier is saved');
  assert.equal((await db.query("select hint from voc_private.galaxy_seen where post_id='p-forulon'")).rows[0].hint, '', 'the hint is used once');
  assert.ok(after.status.log.some(l => /Поиск планеты «Форулон»/.test(l.detail)));
  // Удаление планеты убирает её контроль и флоты.
  await call(db, owner, 'control_set', {planet: forulon.id, side: 'rep'});
  await call(db, owner, 'fleet_add', {planet: forulon.id, side: 'rep', ships: [['venator', 1]]});
  await call(db, owner, 'planet_delete', {id: forulon.id});
  const gone = await call(db, owner, 'map');
  assert.equal(gone.control[forulon.id], undefined);
  assert.equal(gone.fleets.some(x => x.planet === forulon.id), false);
  // ИИ выключен — поиск с «ask» отказывает понятной ошибкой.
  await call(db, owner, 'settings', {ai: false});
  await assert.rejects(call(db, owner, 'probe', {name: 'Форулон', forms: ['Форулон', 'Форулона'], ask: true}), /GALAXY_AI_OFF/);
  // Повторная установка ничего не теряет.
  const ctlBefore = gone.control, flBefore = gone.fleets.length;
  await db.exec(galaxySql);
  const again = await call(db, owner, 'map');
  assert.deepEqual(again.control, ctlBefore);
  assert.equal(again.fleets.length, flBefore);
});

test('galaxy v8: sides by lore (Республика, КНС, нейтралы, хатты и пираты) and lore fleets; the AI reads war news and changes the owner of a planet named in the news; a later manual fix wins, an older news never overrides a newer one; every change is logged with the news title', async () => {
  const db = await database();
  const repEd = 'c3333333-3333-4333-8333-333333333333';
  await db.query('insert into auth.users values($1)', [repEd]);
  await db.query("insert into public.voc_profiles(id,username,is_admin,access_role) values($1,'Редактор',false,'editor')", [repEd]);
  let map = await call(db, owner, 'map');
  assert.deepEqual([map.control.coruscant, map.control.geonosis, map.control.utapau, map.control.tatooine, map.control.florrum, map.control.dagobah],
    ['rep', 'cis', 'neutral', 'hutt', 'hutt', undefined], 'lore sides; unclear worlds stay without a side');
  assert.deepEqual(map.controlWhy, {}, 'lore has no news reason');
  assert.ok(map.fleets.some(f => f.planet === 'coruscant' && f.side === 'rep') && map.fleets.some(f => f.planet === 'raxus' && f.side === 'cis'));
  // Только военные сводки идут на проверку ИИ.
  const queued = (await db.query("select post_id from voc_private.galaxy_seen where war='queued' order by post_id")).rows.map(r => r.post_id);
  assert.ok(queued.includes('cis-1') && queued.includes('p-war'), queued.join());
  assert.ok(!queued.includes('p-senate') && !queued.includes('p-capital'), 'politics are not war news');
  assert.ok(map.status.war > 0);
  // Новые стороны может ставить и редакция.
  await call(db, repEd, 'control_set', {planet: 'bespin', side: 'hutt'});
  await assert.rejects(call(db, repEd, 'control_set', {planet: 'bespin', side: 'pirates'}), /GALAXY_INVALID/);
  // Ручная правка после новости сильнее этой новости.
  await call(db, repEd, 'control_set', {planet: 'christophsis', side: 'rep'});
  await call(db, owner, 'fleet_add', {planet: 'geonosis', side: 'cis', name: 'Резерв редакции', ships: [['providence', 1]]});
  await db.exec('update voc_private.galaxy_seen set ai=\'done\' where ai=\'queued\'');
  await db.exec('delete from net.calls');
  await db.exec('select voc_private.galaxy_tick()');
  assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n, 1, 'the cron wakes the AI for war news too');

  const {createGalaxyHandler, PROMPT_WAR, warAnswer} = await load();
  const answers = {
    'Флот КНС у Кашиика': {control: [{planet: 'Кашиик', side: 'cis', why: 'господство дроидов'}, {planet: 'Татуин', side: 'rep'}, {planet: 'Камино', side: 'empire'}],
      fleets: [{planet: 'Кашиик', side: 'cis', action: 'arrive', name: 'Ударная группа', ships: [['lucrehulk', 2], ['xwing', 3]]}, {planet: 'Неведомая', side: 'rep', action: 'leave'}]},
    'Бои на Кристофсисе продолжаются': {control: [{planet: 'Кристофсис', side: 'cis'}], fleets: []}
  };
  const asked = [];
  const handler = createGalaxyHandler({supabaseUrl: 'https://project.supabase.co', serviceKey: 'service', workerUrl: 'https://ai.example.workers.dev', workerSecret: 'x'.repeat(40), freeTierConfirmed: 'true',
    fetch: async (url, options) => {
      if (url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_galaxy')) {
        const body = JSON.parse(options.body);
        await db.exec('set role service_role');
        try { const row = (await db.query('select public.voc_galaxy($1,$2::jsonb) r', [body.p_action, JSON.stringify(body.p_data)])).rows[0].r; return {ok: true, status: 200, text: async () => JSON.stringify(row)}; }
        catch (error) { return {ok: false, status: 400, text: async () => JSON.stringify({message: error.message})}; }
        finally { await db.exec('reset role'); }
      }
      const request = JSON.parse(options.body);
      assert.equal(request.system, PROMPT_WAR);
      const input = JSON.parse(request.prompt);
      asked.push(input.title);
      assert.ok(input.ships.cis.includes('lucrehulk') && input.known.includes('Кашиик'));
      return {ok: true, status: 200, json: async () => ({text: JSON.stringify(answers[input.title] || {control: [], fleets: []})})};
    }});
  for (let i = 0; i < 4; i++) await handler(new Request('https://f.test', {method: 'POST', body: JSON.stringify({token: await token(db)})}));
  assert.equal(asked[0], 'Флот КНС у Кашиика', 'fresh news first');
  assert.ok(asked.includes('Бои на Кристофсисе продолжаются'));
  map = await call(db, owner, 'map');
  assert.equal(map.status.war, 0);
  assert.equal(map.control.kashyyyk, 'cis', 'captured by the news');
  assert.equal(map.controlWhy.kashyyyk, 'Флот КНС у Кашиика');
  assert.equal(map.control.tatooine, 'hutt', 'a planet not named in the news is refused');
  assert.equal(map.control.christophsis, 'rep', 'a later manual fix wins over an earlier news');
  assert.equal(map.control.bespin, 'hutt');
  const kf = map.fleets.filter(f => f.planet === 'kashyyyk' && f.side === 'cis');
  assert.deepEqual(kf.map(f => [f.name, f.ships, f.note]), [['Ударная группа', [['lucrehulk', 2]], 'Флот КНС у Кашиика']], 'unknown ship classes dropped');
  assert.ok(map.status.log.some(l => l.detail === 'Кашиик: Республика → КНС' && l.title === 'Флот КНС у Кашиика'), JSON.stringify(map.status.log));
  assert.ok(map.status.log.some(l => l.detail === 'Флот КНС у планеты Кашиик'));
  // Более старая новость не перебивает более новую; уход флота убирает флоты по канону и по новостям, флоты редакции остаются.
  const secret = await token(db);
  await db.exec('set role service_role');
  await db.query("select public.voc_galaxy('war',$1::jsonb)", [JSON.stringify({token: secret, site: 'voc', postId: 'p-body', result: 'ok', control: [{planet: 'Кашиик', side: 'rep'}]})]);
  await db.query("select public.voc_galaxy('war',$1::jsonb)", [JSON.stringify({token: secret, site: 'cis', postId: 'cis-1', result: 'ok', fleets: [{planet: 'Джеонозис', side: 'cis', action: 'leave'}]})]);
  await db.exec('reset role');
  map = await call(db, owner, 'map');
  assert.equal(map.control.kashyyyk, 'cis', 'older news ignored');
  assert.deepEqual(map.fleets.filter(f => f.planet === 'geonosis').map(f => f.name), ['Резерв редакции']);
  // Редакция может всё вернуть руками.
  await call(db, repEd, 'control_set', {planet: 'kashyyyk', side: 'rep'});
  map = await call(db, null, 'map', {side: 'rep'});
  assert.equal(map.control.kashyyyk, 'rep');
  assert.equal(map.controlWhy.kashyyyk, undefined);
  // Проверка ответа ИИ в самой функции.
  const known = [{name: 'Кашиик', forms: ['Кашиика', 'Кашииком']}, {name: 'Татуин', forms: []}];
  const checked = warAnswer({control: [{planet: 'Кашиик', side: 'hutt'}, {planet: 'Кашиик', side: 'cis'}, {planet: 'Татуин', side: 'cis'}],
    fleets: [{planet: 'Кашиик', side: 'neutral', action: 'arrive'}, {planet: 'Кашиик', side: 'rep', action: 'leave', ships: ['venator', ['providence', 2]]}]},
  {title: 'Хатты взяли Кашиик', lead: '', text: 'Над Кашииком флаги картеля.'}, known);
  assert.deepEqual(checked, {control: [{planet: 'Кашиик', side: 'hutt', why: ''}], fleets: [{planet: 'Кашиик', side: 'rep', action: 'leave', name: '', ships: [['venator', 1]]}]});
  // Повторная установка не возвращает стороны по канону поверх изменений.
  await db.exec(galaxySql);
  assert.equal((await call(db, owner, 'map')).control.kashyyyk, 'rep');
  // Ссылка на чат с разработчиком: ставит только владелец, только https, видит только владелец.
  await assert.rejects(call(db, repEd, 'settings', {chatUrl: 'https://arena.ai/c/x'}), /GALAXY_OWNER_REQUIRED/);
  await call(db, owner, 'settings', {chatUrl: 'https://arena.ai/c/abc-123'});
  assert.equal((await call(db, owner, 'map')).settings.chatUrl, 'https://arena.ai/c/abc-123');
  await call(db, owner, 'settings', {chatUrl: 'javascript:alert(1)'});
  assert.equal((await call(db, owner, 'map')).settings.chatUrl, 'https://arena.ai/c/abc-123', 'bad links ignored');
  await call(db, owner, 'settings', {open: true});
  assert.equal((await call(db, owner, 'map')).settings.chatUrl, 'https://arena.ai/c/abc-123', 'other settings keep the link');
  await call(db, owner, 'settings', {chatUrl: ''});
  assert.equal((await call(db, owner, 'map')).settings.chatUrl, '');
  assert.equal((await call(db, repEd, 'map')).settings, null);
});

test('galaxy v9: developer requests live in the map database — only the owner adds, sees, marks (one or several at once) and deletes them; guests and editors never see them', async () => {
  const db = await database();
  const repEd = 'c4444444-4444-4444-8444-444444444444';
  await db.query('insert into auth.users values($1)', [repEd]);
  await db.query("insert into public.voc_profiles(id,username,is_admin,access_role) values($1,'Редактор',false,'editor')", [repEd]);
  assert.deepEqual((await call(db, owner, 'map')).requests, []);
  await assert.rejects(call(db, repEd, 'request_add', {title: 'Хочу'}), /GALAXY_OWNER_REQUIRED/);
  await assert.rejects(call(db, null, 'request_add', {title: 'Хочу'}), /GALAXY_LOGIN/);
  await assert.rejects(call(db, owner, 'request_add', {title: '   '}), /GALAXY_BAD_DATA/);
  const a = await call(db, owner, 'request_add', {title: '  Заявки   на сайте ', details: 'Без GitHub', place: 'карта Республики'});
  const b = await call(db, owner, 'request_add', {title: 'Станция' + 'ы'.repeat(200), details: 'x'.repeat(3000)});
  const c = await call(db, owner, 'request_add', {title: 'Меню'});
  let list = (await call(db, owner, 'map')).requests;
  assert.deepEqual(list.map(q => q.id), [c.id, b.id, a.id], 'newest first');
  assert.equal(list[2].title, 'Заявки на сайте');
  assert.equal(list[2].details, 'Без GitHub');
  assert.equal(list[2].place, 'карта Республики');
  assert.equal(list[2].status, 'new');
  assert.equal(list[1].title.length, 120);
  assert.equal(list[1].details.length, 2000);
  assert.equal((await call(db, repEd, 'map')).requests, null, 'editors do not see requests');
  assert.equal((await call(db, null, 'map')).requests, null, 'guests do not see requests');
  await call(db, owner, 'request_status', {ids: [a.id, b.id], status: 'sent'});
  await call(db, owner, 'request_status', {id: c.id, status: 'done'});
  list = (await call(db, owner, 'map')).requests;
  assert.deepEqual(list.map(q => [q.id, q.status]), [[b.id, 'sent'], [a.id, 'sent'], [c.id, 'done']], 'open first, done last');
  await assert.rejects(call(db, owner, 'request_status', {id: a.id, status: 'lost'}), /GALAXY_BAD_DATA/);
  await assert.rejects(call(db, owner, 'request_status', {ids: ['1; drop table x'], status: 'done'}), /GALAXY_NOT_FOUND/);
  await assert.rejects(call(db, repEd, 'request_status', {id: a.id, status: 'done'}), /GALAXY_OWNER_REQUIRED/);
  await assert.rejects(call(db, repEd, 'request_delete', {id: a.id}), /GALAXY_OWNER_REQUIRED/);
  await call(db, owner, 'request_delete', {id: a.id});
  await assert.rejects(call(db, owner, 'request_delete', {id: a.id}), /GALAXY_NOT_FOUND/);
  assert.deepEqual((await call(db, owner, 'map')).requests.map(q => q.id), [b.id, c.id]);
});

test('galaxy update 110: a world the AI added earlier (Тинель) and that is now on the map is merged into the map planet — its news, fleets, maps and side move over, the extra record is removed; re-running changes nothing', async () => {
  const db = await database({withShadow: false});
  const cat = (await db.query("select id,name,region from voc_private.galaxy_catalog where id='tinnel'")).rows;
  assert.deepEqual(JSON.parse(JSON.stringify(cat)), [{id: 'tinnel', name: 'Тинель', region: 'colonies'}]);
  await db.exec(`insert into voc_private.galaxy_planets(id,name,type,forms) values('x-tinel','Тинель','forest','{"Тинель","Тинеля"}'),('x-tinnel4','Тиннел IV','forest','{}');
    insert into voc_private.galaxy_news(site,post_id,planet_id,title) values('voc','t1','x-tinel','Флот у Тинеля'),('voc','t2','x-tinel','Дубль'),('voc','t2','tinnel','Дубль'),('cis','t3','x-tinnel4','Вестник о Тиннеле');
    insert into voc_private.galaxy_fleets(planet_id,side,name) values('x-tinel','rep','Охрана Тинеля');
    insert into voc_private.galaxy_maps(planet_id,title,url) values('x-tinel','Схема','https://example.com/a.png');
    insert into voc_private.galaxy_control(planet_id,side) values('x-tinel','rep');`);
  await db.exec(galaxySql);
  await db.exec(galaxySql);
  const q = async sql => JSON.parse(JSON.stringify((await db.query(sql)).rows));
  assert.deepEqual(await q("select id from voc_private.galaxy_planets where id like 'x-tin%'"), [], 'no second Тинель');
  assert.deepEqual(await q("select site,post_id,planet_id from voc_private.galaxy_news where post_id like 't_' order by post_id"),
    [{site: 'voc', post_id: 't1', planet_id: 'tinnel'}, {site: 'voc', post_id: 't2', planet_id: 'tinnel'}, {site: 'cis', post_id: 't3', planet_id: 'tinnel'}]);
  assert.deepEqual(await q("select planet_id from voc_private.galaxy_fleets where name='Охрана Тинеля'"), [{planet_id: 'tinnel'}]);
  assert.deepEqual(await q("select planet_id from voc_private.galaxy_maps where title='Схема'"), [{planet_id: 'tinnel'}]);
  assert.deepEqual(await q("select side from voc_private.galaxy_control where planet_id='tinnel'"), [{side: 'rep'}]);
  // Новость о Тинеле теперь сразу находит планету карты по имени.
  assert.deepEqual(await q("select planet from voc_private.galaxy_rank('Бои в лесах Тинеля продолжаются')"), [{planet: 'tinnel'}]);
});

test('galaxy update 112: every change of side goes into a history (by the editors, cleared, new) and both map versions get it as controlLog for the time machine; the lore start is not a change; re-running keeps it', async () => {
  const db = await database();
  const q = async sql => JSON.parse(JSON.stringify((await db.query(sql)).rows));
  assert.deepEqual(await q('select count(*)::int n from voc_private.galaxy_control_log'), [{n: 0}], 'the canon start is not a change of side');
  await call(db, owner, 'control_set', {planet: 'christophsis', side: 'cis'});
  await call(db, owner, 'control_set', {planet: 'christophsis', side: 'cis'});
  await call(db, owner, 'control_set', {planet: 'christophsis', side: 'rep'});
  await call(db, owner, 'control_set', {planet: 'naboo', side: ''});
  await call(db, owner, 'control_set', {planet: 'hoth', side: 'rep'});
  const rep = (await call(db, null, 'map', {side: 'rep'})).controlLog, cis = (await call(db, null, 'map', {side: 'cis'})).controlLog;
  assert.deepEqual(rep.map(h => [h.planet, h.prev, h.side]),
    [['hoth', '', 'rep'], ['naboo', 'rep', ''], ['christophsis', 'cis', 'rep'], ['christophsis', 'rep', 'cis']], 'the same side twice is one change');
  assert.ok(rep.every(h => typeof h.at === 'number' && Math.abs(Date.now() - h.at) < 600e3));
  assert.deepEqual(cis, rep, 'the history is the same on both map versions');
  await db.exec(galaxySql);
  assert.deepEqual(await q('select count(*)::int n from voc_private.galaxy_control_log'), [{n: 4}]);
  const sql = fs.readFileSync('cloud/galaxy.sql', 'utf8');
  assert.match(sql, /create trigger galaxy_control_track after insert or update or delete on voc_private\.galaxy_control/);
  assert.match(sql, /'версия',14\)/);
});

test('galaxy update 113: «Бои на Миро» under the default «… | КОРУСАНТ» rubric, «атаковал Миро», «Миро атакован» — the AI is asked about a new world; new planets (from the news or added by the owner) get a side and so a zone on the map; older ones get the side of their neighbour once', async () => {
  const db = await database();
  const q = async (sql, args) => JSON.parse(JSON.stringify((await db.query(sql, args)).rows));
  const cand = async src => (await q('select voc_private.galaxy_candidates($1::jsonb) c', [JSON.stringify(src)]))[0].c;
  assert.deepEqual(await cand({title: 'Флот КНС атаковал Миро', lead: '', body: ''}), ['Миро'], 'no preposition — still a candidate');
  assert.deepEqual(await cand({title: 'Миро атакован', lead: '', body: ''}), ['Миро']);
  assert.deepEqual(await cand({title: 'Новости', lead: 'Жители Миро просят помощи.', body: ''}), ['Миро']);
  assert.deepEqual(await cand({title: 'Сенат принял бюджет', lead: 'Сенаторы спорили у трибуны.', body: ''}), [], 'ordinary news stays out');
  await db.exec("update voc_private.galaxy_config set new_from=now()-interval '1 day'");
  const put = async (id, post) => db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,${id}}','${JSON.stringify({id, ...post})}'::jsonb),state_revision=state_revision+1 where id=1`);
  await put('p-miro', {createdAt: Date.now() - 60e3, title: 'Бои на Миро', lead: 'Клоны высадились у столицы.', categoryLine: 'НОВОСТИ | КОРУСАНТ', paragraphs: ['Миро держится третий день.']});
  await put('p-kor', {createdAt: Date.now() - 50e3, title: 'Сенат принял бюджет', lead: 'Сенаторы спорили у трибуны.', categoryLine: 'ПОЛИТИКА | КОРУСАНТ', paragraphs: []});
  await call(db, owner, 'map');
  assert.deepEqual(await q("select post_id,ai from voc_private.galaxy_seen where post_id in ('p-miro','p-kor') order by 1"),
    [{post_id: 'p-kor', ai: 'queued'}, {post_id: 'p-miro', ai: 'queued'}], 'the default rubric no longer hides a new world from the AI');
  const secret = await token(db);
  await db.exec('set role service_role');
  await db.query("select public.voc_galaxy('done',$1::jsonb)", [JSON.stringify({token: secret, site: 'voc', postId: 'p-miro', result: 'ok', known: [],
    planets: [{name: 'Миро', type: 'rocky', region: 'outer', near: 'Рилот', side: 'cis', forms: ['Миро']}]})]);
  await db.exec('reset role');
  let map = await call(db, null, 'map', {side: 'rep'});
  const miro = map.planets.find(p => p.name === 'Миро');
  assert.ok(miro, 'Миро is on the map');
  assert.equal(map.control[miro.id], 'cis', 'the side from the news — a zone on the map');
  assert.deepEqual(links(map, miro.id), ['voc:p-miro']);
  assert.ok(map.controlLog.some(h => h.planet === miro.id && h.side === 'cis'), 'the time machine knows it');
  // ИИ не знает стороны — как у соседа.
  await put('p-vel', {createdAt: Date.now() - 40e3, title: 'Беженцы с Велмора', lead: '', categoryLine: 'ОБЩЕСТВО', paragraphs: []});
  await call(db, owner, 'map');
  await db.exec('set role service_role');
  await db.query("select public.voc_galaxy('done',$1::jsonb)", [JSON.stringify({token: secret, site: 'voc', postId: 'p-vel', result: 'ok', known: [],
    planets: [{name: 'Велмор', type: 'ice', near: 'Татуин', side: 'empire', forms: ['Велмор', 'Велмора']}]})]);
  await db.exec('reset role');
  map = await call(db, owner, 'map');
  const vel = map.planets.find(p => p.name === 'Велмор');
  assert.equal(map.control[vel.id], 'hutt', 'unknown side — the side of the neighbour (Татуин)');
  // Владелец добавляет планету: выбранная сторона, «как у соседа» или «ничей».
  const a = (await call(db, owner, 'planet_add', {name: 'Альфа', near: 'kamino', side: 'neutral'})).id;
  const b = (await call(db, owner, 'planet_add', {name: 'Бета', near: 'kamino'})).id;
  const c = (await call(db, owner, 'planet_add', {name: 'Гамма', near: 'kamino', side: 'none'})).id;
  const d = (await call(db, owner, 'planet_add', {name: 'Дельта'})).id;
  map = await call(db, owner, 'map');
  assert.deepEqual([map.control[a], map.control[b], map.control[c], map.control[d]], ['neutral', 'rep', undefined, undefined]);
  await call(db, owner, 'planet_delete', {id: a});
  assert.deepEqual(await q('select count(*)::int n from voc_private.galaxy_control where planet_id=$1', [a]), [{n: 0}], 'the zone goes with the planet');
  // Планеты, добавленные до версии 11, получают сторону соседа один раз.
  await db.exec("update voc_private.galaxy_config set rules=8");
  await db.query('delete from voc_private.galaxy_control where planet_id=$1', [b]);
  await db.exec(galaxySql);
  map = await call(db, owner, 'map');
  assert.equal(map.control[b], 'rep');
  assert.equal(map.control[d], undefined, 'no neighbour — stays without a zone');
  assert.equal(map.control[miro.id], 'cis', 're-running keeps the news side');
  assert.equal((await q('select rules from voc_private.galaxy_config'))[0].rules, 12);
});

test('galaxy-ai update 113: the AI is asked whose a new world is; only rep / cis / neutral / hutt pass', async () => {
  const {galaxyAnswer} = await load();
  const known = [{name: 'Рилот', forms: ['Рилот', 'Рилоте']}];
  const job = {mode: 'new', tag: 'НОВОСТИ | КОРУСАНТ', title: 'Бои на Миро', lead: '', text: 'Миро держится.'};
  const miro = {name: 'Миро', type: 'rocky', region: 'outer', near: 'Рилот'};
  assert.equal(galaxyAnswer({known: [], new: [{...miro, side: 'cis'}]}, job, known).planets[0].side, 'cis');
  assert.equal(galaxyAnswer({known: [], new: [{...miro, side: 'empire'}]}, job, known).planets[0].side, '');
  assert.equal(galaxyAnswer({known: [], new: [miro]}, job, known).planets[0].side, '');
  const src = fs.readFileSync('supabase/functions/galaxy-ai/handler.mjs', 'utf8');
  assert.match(src, /"lore":"…","side":"…"\}\]\}`/);
});

test('galaxy 115: every publication is queued, including archived and previously processed; several worlds survive the daily cap', async () => {
  const db = await database({withShadow: false});
  await call(db, owner, 'map');
  let old = (await db.query("select * from voc_private.galaxy_seen where post_id='p-old'")).rows[0];
  assert.ok(old, 'archived news is scanned');
  assert.equal(old.ai, 'queued');
  // Migration rechecks already-processed articles once, and rerunning SQL keeps the queue intact.
  await db.exec("update voc_private.galaxy_seen set ai='done',asked_new=true where post_id='p-old'; update voc_private.galaxy_config set rules=9");
  await db.exec(galaxySql);
  old = (await db.query("select * from voc_private.galaxy_seen where post_id='p-old'")).rows[0];
  assert.equal(old.ai, 'queued'); assert.equal(old.force_new, true);
  await db.exec(galaxySql);
  assert.equal((await db.query("select ai from voc_private.galaxy_seen where post_id='p-old'")).rows[0].ai, 'queued');
  const article = {id:'p-two', createdAt:now - 60e3, title:'Флот у Миро и Зерона', categoryLine:'НОВОСТИ | КОРУСАНТ', paragraphs:['Миро и Зерон обсуждают мир.']};
  await db.query("update public.voc_room set state=jsonb_set(state,'{articles,p-two}',$1::jsonb),state_revision=state_revision+1 where id=1", [JSON.stringify(article)]);
  await db.exec("update voc_private.galaxy_config set new_daily=1; select voc_private.galaxy_scan()");
  const key = await token(db);
  const planets = [{name:'Миро',forms:['Миро'],side:'cis'}, {name:'Зерон',forms:['Зерон','Зерона'],side:'rep'}];
  await db.query("select public.voc_galaxy('done',$1::jsonb)",[JSON.stringify({token:key,site:'voc',postId:'p-two',result:'ok',planets})]);
  let row=(await db.query("select ai,pending_planets,not_before from voc_private.galaxy_seen where post_id='p-two'")).rows[0];
  assert.equal(row.ai,'queued'); assert.equal(row.pending_planets.length,1);
  assert.equal(row.pending_planets[0].name,'Зерон'); assert.ok(new Date(row.not_before)>new Date());
  await call(db, owner, 'settings', {ai:false});
  assert.deepEqual((await db.query("select pending_planets from voc_private.galaxy_seen where post_id='p-two'")).rows[0].pending_planets, row.pending_planets, 'pausing AI keeps deferred worlds');
  await call(db, owner, 'settings', {ai:true});
  await db.exec("update voc_private.galaxy_config set daily_limit=1");
  const exhausted=(await db.query("select public.voc_galaxy('claim',$1::jsonb) r",[JSON.stringify({token:key})])).rows[0].r;
  assert.equal(exhausted.jobs.length,0, 'a deferred AI response counts toward the daily request limit');
  await db.exec("update voc_private.galaxy_config set daily_limit=40");
  assert.deepEqual((await db.query("select name from voc_private.galaxy_planets order by name")).rows.map(x=>x.name),['Миро']);
  // Next day: processing the saved response doesn't need another AI request.
  await db.exec("update voc_private.galaxy_planets set created_at=now()-interval '1 day'; update voc_private.galaxy_seen set not_before=now()-interval '1 minute' where post_id='p-two'; update voc_private.galaxy_seen set ai='done' where post_id<>'p-two'; update voc_private.galaxy_seen set war='done'");
  const {createGalaxyHandler}=await load(); let aiCalls=0;
  const handler=createGalaxyHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'service',workerUrl:'https://ai.example.workers.dev',workerSecret:'x'.repeat(40),freeTierConfirmed:'true',fetch:async(url, options)=>{
    if(!url.includes('/rest/v1/rpc/voc_galaxy')) { aiCalls++; throw Error('AI should not be called'); }
    const body=JSON.parse(options.body); const result=(await db.query('select public.voc_galaxy($1,$2::jsonb) r',[body.p_action,JSON.stringify(body.p_data)])).rows[0].r;
    return {ok:true,status:200,text:async()=>JSON.stringify(result)};
  }});
  await handler(new Request('https://f.test',{method:'POST',body:JSON.stringify({token:key})}));
  row=(await db.query("select ai,pending_planets from voc_private.galaxy_seen where post_id='p-two'")).rows[0];
  assert.equal(row.ai,'done'); assert.deepEqual(row.pending_planets,[]); assert.equal(aiCalls,0);
  assert.deepEqual((await db.query("select name from voc_private.galaxy_planets order by name")).rows.map(x=>x.name),['Зерон','Миро']);
  await db.close();
});

test('galaxy-ai 115: extracts multiple named worlds and rejects duplicates and inventions', async () => {
  const {galaxyAnswer,PROMPT_NEW}=await load();
  const result=galaxyAnswer({new:[{name:'Миро'},{name:'Зерон'},{name:'Миро'},{name:'Выдумка'}]},
    {mode:'new',title:'Миро и Зерон',text:''},[]);
  assert.deepEqual(result.planets.map(p=>p.name),['Миро','Зерон']);
  assert.match(PROMPT_NEW,/все прямо названные/);
});

test('galaxy 117: screenshot news is relocated to the confirmed worlds; Riit is a city on Ryloth, not Abafar or a planet', async () => {
  const db = await database({withShadow:false});
  const articles = {
    mor:{id:'mor',createdAt:now-60e3,title:'Свобода над Моролондией: партизаны вытеснили силы КНС из ключевых секторов',categoryLine:'НОВОСТИ | АБАФАР',paragraphs:[]},
    rot:{id:'rot',createdAt:now-120e3,title:'Удар во тьме: 2-я секториальная армия очистила Ротур от сил КНС',categoryLine:'НОВОСТИ | АБАФАР',paragraphs:[]},
    por:{id:'por',createdAt:now-180e3,title:'Тень раздора: Поровон на пороге гражданского конфликта',categoryLine:'НОВОСТИ | АБАФАР',paragraphs:[]},
    lan:{id:'lan',createdAt:now-240e3,title:'Новый рассвет: Ланет официально присоединяется к Галактической Республике',categoryLine:'НОВОСТИ | АБАФАР',paragraphs:[]},
    rit:{id:'rit',createdAt:now-300e3,title:'Битва за Риит: Столкновение в добывающем секторе',categoryLine:'НОВОСТИ | АБАФАР',paragraphs:[]},
    unrelated:{id:'unrelated',createdAt:now-360e3,title:'Конфликт в неизвестном секторе',categoryLine:'ОБЩЕСТВО',paragraphs:[]},
    genuine:{id:'genuine',createdAt:now-420e3,title:'Шахты Абафара работают',categoryLine:'НОВОСТИ',paragraphs:[]}
  };
  for (const [id,article] of Object.entries(articles))
    await db.query('update public.voc_room set state=jsonb_set(state,$1::text[],$2::jsonb),state_revision=state_revision+1 where id=1', [['articles',id],JSON.stringify(article)]);
  // An existing owner-created world must not be duplicated or overwritten.
  await db.exec("insert into voc_private.galaxy_planets(id,name,forms,about,approx) values ('x-owner','Поровон',array['Поровон','Поровона'],'Оставить описание',false)");
  await db.exec("select voc_private.galaxy_scan()");
  // Simulate the earlier incorrect automatic associations and an invented city-world.
  await db.exec("insert into voc_private.galaxy_planets(id,name,forms,site,post_id,approx) values ('x-riit','Риит',array['Риит','Риита'],'voc','rit',true)");
  await db.exec("insert into voc_private.galaxy_control(planet_id,side,source) values('x-riit','cis','news')");
  await db.exec("insert into voc_private.galaxy_planets(id,name,forms,site,post_id,approx) values ('x-rit-manual','Рит',array['Рит'],'voc','rit',true); insert into voc_private.galaxy_control(planet_id,side,source) values('x-rit-manual','rep','manual')");
  await db.exec("insert into voc_private.galaxy_news(site,post_id,planet_id,method,title) values ('voc','unrelated','abafar','ai','Конфликт в неизвестном секторе'),('voc','rit','x-riit','ai','Битва за Риит') on conflict do nothing; update voc_private.galaxy_config set rules=10");
  await db.exec(galaxySql);
  const names=Object.fromEntries((await db.query("select id,name,about from voc_private.galaxy_planets")).rows.map(p=>[p.name,p]));
  for (const name of ['Моролондия','Ротур','Поровон','Ланет']) assert.ok(names[name],name);
  assert.equal(names['Поровон'].id,'x-owner'); assert.equal(names['Поровон'].about,'Оставить описание');
  assert.equal(names['Риит'],undefined,'unconfirmed city-world removed');
  assert.ok(names['Рит'], 'city-world with manual owner data is preserved for review');
  const map=await call(db, owner, 'map');
  assert.deepEqual(links(map,names['Моролондия'].id), ['voc:mor']);
  assert.deepEqual(links(map,names['Ротур'].id), ['voc:rot']);
  assert.deepEqual(links(map,names['Поровон'].id), ['voc:por']);
  assert.deepEqual(links(map,names['Ланет'].id), ['voc:lan']);
  assert.ok(links(map,'ryloth').includes('voc:rit'));
  assert.deepEqual(links(map,'abafar'), ['voc:genuine']);
  const secret=await token(db);
  await db.query("select public.voc_galaxy('done',$1::jsonb)",[JSON.stringify({token:secret,site:'voc',postId:'unrelated',result:'ok',known:['Абафар'],planets:[]})]);
  assert.deepEqual(links(await call(db,owner,'map'),'abafar'), ['voc:genuine'], 'future AI guesses cannot recreate wrong links');
  await call(db,owner,'unlink',{site:'voc',postId:'rot',planet:names['Ротур'].id});
  await db.exec("update voc_private.galaxy_config set rules=10");
  await db.exec(galaxySql);
  assert.deepEqual(links(await call(db,owner,'map'),names['Ротур'].id), [], 'owner-hidden links stay hidden after repair');
  assert.equal((await db.query("select count(*)::int n from voc_private.galaxy_planets where name='Поровон'")).rows[0].n,1);
  assert.ok(links(await call(db,owner,'map'),'ryloth').includes('voc:rit'));
  await db.close();
});

test('galaxy 117: city names are never proposed as new planets and an unrelated person is not a city match', async () => {
  const {galaxyAnswer}=await load();
  for (const city of ['Рит','Риит']) {
    const out=galaxyAnswer({known:[],new:[{name:city}]},{mode:'new',title:'Битва за '+city},[]);
    assert.deepEqual(out.planets,[]);
  }
  const db=await database({withShadow:false});
  assert.equal((await db.query("select voc_private.galaxy_city($1::jsonb) city",[JSON.stringify({title:'Рита рассказывает о работе'})])).rows[0].city,'');
  assert.equal((await db.query("select voc_private.galaxy_city($1::jsonb) city",[JSON.stringify({title:'Город Рит освобождён'})])).rows[0].city,'ryloth');
  assert.deepEqual((await db.query("select voc_private.galaxy_pick($1::jsonb) p",[JSON.stringify({title:'Бои на Набу',body:'Город Риит прислал помощь.'})])).rows[0].p.ids,['naboo'], 'passing mention of a city cannot override a different planet in the headline');
  await db.close();
});

test('galaxy 118: new-world profiles fill placeholders, preserve existing work, and keep editable facts and zones', async () => {
  const db=await database({withShadow:false});
  // Reproduce worlds created before this upgrade, including owner edits and an AI-written dossier.
  await db.exec(`alter table voc_private.galaxy_planets disable trigger galaxy_profile_insert;
    alter table voc_private.galaxy_planets disable trigger galaxy_profile_control;
    insert into voc_private.galaxy_planets(id,name,about,forms,approx,site,lore) values
      ('x-mor','Моролондия','Мир из новостей. Местоположение на карте пока приблизительное.',array['Моролондия','Моролондии'],true,'',''),
      ('x-rot','Ротур','Мир из новостей. Местоположение на карте пока приблизительное.',array['Ротур','Ротура'],true,'',''),
      ('x-por','Поровон','Владелец написал описание',array['Поровон'],false,'','Моя собственная история.'),
      ('x-lan','Ланет','Другое описание',array['Ланет'],true,'voc','Существующее досье не заменять.');
    insert into voc_private.galaxy_control(planet_id,side,source) values ('x-mor','cis','manual'),('x-rot','cis','news');
    alter table voc_private.galaxy_planets enable trigger galaxy_profile_insert;
    alter table voc_private.galaxy_planets enable trigger galaxy_profile_control;
    update voc_private.galaxy_config set rules=11;`);
  await db.exec(galaxySql);
  const p=Object.fromEntries((await db.query("select * from voc_private.galaxy_planets where id like 'x-%'")).rows.map(x=>[x.name,x]));
  assert.equal(p['Моролондия'].type,'forest'); assert.equal(p['Моролондия'].near,'ryloth'); assert.equal(p['Моролондия'].approx,true);
  assert.match(p['Моролондия'].lore,/Моролондцы/); assert.match(p['Моролондия'].lore,/\n\n/); assert.equal(p['Моролондия'].capital,'Морол');
  assert.equal(p['Ротур'].type,'dark'); assert.equal(p['Ротур'].region,'expansion'); assert.equal(p['Ротур'].near,'umbara');
  assert.equal(p['Ротур'].capital,'Тален-Рот'); assert.ok(p['Ротур'].build.length>=3);
  assert.equal(p['Поровон'].about,'Владелец написал описание'); assert.equal(p['Поровон'].lore,'Моя собственная история.'); assert.equal(p['Поровон'].capital,'');
  assert.equal(p['Ланет'].lore,'Существующее досье не заменять.'); assert.equal(p['Ланет'].capital,'', 'do not attach conflicting fictional facts to an existing dossier');
  const ctl=(await call(db,owner,'map')).control; assert.equal(ctl['x-mor'],'cis'); assert.equal(ctl['x-rot'],'cis'); assert.equal(ctl['x-lan'],'rep'); assert.equal(ctl['x-por'],undefined);
  // Worlds created later get the same defaults; an AI war result may replace the tentative zone.
  await db.exec("insert into voc_private.galaxy_planets(id,name,forms,approx) values ('x-miro-later','Миро',array['Миро'],true)");
  const miro=(await db.query("select * from voc_private.galaxy_planets where id='x-miro-later'")).rows[0];
  assert.match(miro.lore,/Мирен/); assert.equal(miro.type,'crystal'); assert.equal(miro.capital,'Мирен');
  assert.equal((await call(db,owner,'map')).control['x-miro-later'],'neutral');
  // Owner can edit the new structured facts; an SQL reinstall must not overwrite them.
  await call(db,owner,'planet_update',{id:'x-mor',climate:'Новый климат',capital:'Новая столица',population:'Население по редакции',terrain:'Новый рельеф',approx:false});
  await db.exec(galaxySql);
  const fixed=(await db.query("select * from voc_private.galaxy_planets where id='x-mor'")).rows[0];
  assert.equal(fixed.climate,'Новый климат'); assert.equal(fixed.capital,'Новая столица'); assert.equal(fixed.terrain,'Новый рельеф'); assert.equal(fixed.approx,false);
  assert.equal((await call(db,owner,'map')).control['x-mor'],'cis');
  await db.close();
});

test('galaxy 118: a news control for a new profiled planet supersedes its provisional lore zone', async () => {
  const db=await database({withShadow:false});
  await db.exec("insert into voc_private.galaxy_planets(id,name,forms,approx,site,type,about) values ('x-por-custom','Поровон',array['Поровон'],true,'voc','gas','Газовый гигант по новости')");
  const preserved=(await db.query("select * from voc_private.galaxy_planets where id='x-por-custom'")).rows[0];
  assert.equal(preserved.about,'Газовый гигант по новости'); assert.equal(preserved.type,'gas');
  assert.equal(preserved.lore,''); assert.equal(preserved.climate,'', 'do not invent contradictory details on a customised world');
  const article={id:'new-miro',createdAt:now-60000,title:'Бои на Миро',categoryLine:'ВОЙНА',paragraphs:['Миро обороняется.']};
  await db.query("update public.voc_room set state=jsonb_set(state,'{articles,new-miro}',$1::jsonb),state_revision=state_revision+1 where id=1",[JSON.stringify(article)]);
  await call(db,owner,'map'); const key=await token(db);
  await db.query("select public.voc_galaxy('done',$1::jsonb)",[JSON.stringify({token:key,site:'voc',postId:'new-miro',result:'ok',planets:[{name:'Миро',side:'cis',forms:['Миро']}]})]);
  const map=await call(db,owner,'map'); const miro=map.planets.find(p=>p.name==='Миро');
  assert.ok(miro); assert.equal(map.control[miro.id],'cis');
  assert.equal((await db.query('select source from voc_private.galaxy_control where planet_id=$1',[miro.id])).rows[0].source,'news');
  await db.close();
});

test('galaxy contested: strict AI evidence, editorial control, chronological updates, no queue reset and repeatable targeted SQL', async () => {
  const {warAnswer, PROMPT_WAR} = await load();
  assert.match(PROMPT_WAR, /contested/); assert.match(PROMPT_WAR, /прошл/);
  const known = [{name:'Кристофсис',forms:['Кристофсисе']},{name:'Набу',forms:[]}];
  const proposal = {control:[{planet:'Кристофсис',side:'contested'}],fleets:[]};
  assert.equal(warAnswer(proposal,{title:'Бои на Кристофсисе',text:'Клоны Республики сражаются с дроидами КНС.'},known).control[0].side,'contested');
  assert.equal(warAnswer(proposal,{title:'Бои на Кристофсисе',text:'Клоны Республики сражаются с пиратами.'},known).control.length,0);
  assert.equal(warAnswer(proposal,{title:'Кристофсис',text:'Клоны и дроиды потребовали переговоры.'},known).control.length,0);
  assert.equal(warAnswer(proposal,{title:'Кашиик',text:'Республика и КНС ведут бои.'},known).control.length,0);
  const db=await database();try{
    // Windows SQL Editor inserts CRLF line endings into the original function bodies.
    await db.exec(fs.readFileSync('tests/fixtures/galaxy-contested-v14.sql','utf8').replace(/\n/g,'\r\n'));
    await call(db,owner,'map');
    const sql=fs.readFileSync('cloud/galaxy-contested.sql','utf8');
    const snap=async()=> (await db.query(`select
      (select jsonb_agg(to_jsonb(t) order by planet_id) from voc_private.galaxy_control t) control,
      (select jsonb_agg(to_jsonb(t) order by site,post_id) from voc_private.galaxy_seen t) seen,
      (select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_fleets t) fleets,
      (select to_jsonb(t) from voc_private.galaxy_config t) config`)).rows[0];
    const before=await snap();await db.exec(sql.replace(/\n/g,'\r\n'));await db.exec(sql);assert.deepEqual(await snap(),before,'upgrade must not alter existing rows, with CRLF and LF');
    assert.equal((await db.query("select voc_private.galaxy_warlike('{\"title\":\"На Кристофсисе идут бои\"}'::jsonb) v")).rows[0].v,true);
    await assert.rejects(call(db,member,'control_set',{planet:'christophsis',side:'contested'}),/GALAXY_EDITOR_REQUIRED/);
    await call(db,owner,'control_set',{planet:'christophsis',side:'contested'});
    assert.equal((await call(db,null,'map',{side:'cis'})).control.christophsis,'contested');
    assert.equal((await call(db,null,'map',{side:'rep'})).control.christophsis,'contested');
    assert.equal((await db.query("select side from voc_private.galaxy_control_log where planet_id='christophsis' order by id desc limit 1")).rows[0].side,'contested');
    const secret=await token(db);
    const war=async(post,side)=>{await db.exec('set role service_role');try{return await db.query("select public.voc_galaxy('war',$1::jsonb)",[JSON.stringify({token:secret,site:'voc',postId:post,result:'ok',control:[{planet:'Кристофсис',side}]})]);}finally{await db.exec('reset role');}};
    await war('p-war','cis');assert.equal((await call(db,null,'map')).control.christophsis,'contested','news older than manual edit cannot overwrite it');
    await db.exec("update voc_private.galaxy_seen set posted_at=now()+interval '1 minute' where post_id='p-war'; update voc_private.galaxy_seen set posted_at=now()+interval '3 minute' where post_id='p-body'; update voc_private.galaxy_seen set posted_at=now()+interval '2 minute' where post_id='p-default'");
    await war('p-war','contested');await war('p-body','contested');await war('p-default','cis');
    assert.equal((await call(db,null,'map')).control.christophsis,'contested','a newer confirmation blocks a stale intervening report');
    await db.exec("update voc_private.galaxy_seen set posted_at=now()+interval '4 minute' where post_id='p-default'");
    await war('p-default','cis');assert.equal((await call(db,null,'map')).control.christophsis,'cis','later conclusive result replaces disputed status');
    await db.exec(sql);assert.equal((await call(db,null,'map')).control.christophsis,'cis');
  }finally{await db.close();}
});

test('galaxy contested upgrade refuses unknown function versions without altering control or queue', async()=>{
 const db=await database();try{
  await db.exec("create or replace function voc_private.galaxy_warlike(p_src jsonb) returns boolean language sql immutable set search_path='' as $$select false$$;");
  const before=(await db.query('select count(*)::int n from voc_private.galaxy_control')).rows[0].n;
  await assert.rejects(db.exec(fs.readFileSync('cloud/galaxy-contested.sql','utf8')),/GALAXY_CONTESTED_REQUIRES_VERSION_14/);
  await db.exec('rollback');assert.equal((await db.query('select count(*)::int n from voc_private.galaxy_control')).rows[0].n,before);
 }finally{await db.close();}
});

test('galaxy contested flows from a new battle article through galaxy-ai and the RPC to both maps',async()=>{
 const db=await database();try{
  const post={id:'p-battle',createdAt:Date.now()-1000,title:'Бои на Кристофсисе продолжаются',lead:'ВАР и КНС сражаются за планету.',categoryLine:'ВОЙНА | КРИСТОФСИС',paragraphs:['Клоны отражают атаки дроидов. Итог боя ещё не известен.']};
  await db.query("update public.voc_room set state=jsonb_set(state,'{articles,p-battle}',$1::jsonb),state_revision=state_revision+1 where id=1",[JSON.stringify(post)]);
  await call(db,owner,'map');
  await db.exec("update voc_private.galaxy_seen set ai='done',war=case when post_id='p-battle' then 'queued' else 'done' end");
  const {createGalaxyHandler,PROMPT_WAR}=await load();let asked=0;
  const handler=createGalaxyHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'service',workerUrl:'https://ai.example.workers.dev',workerSecret:'x'.repeat(40),freeTierConfirmed:'true',
   fetch:async(url,opts)=>{
    if(url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_galaxy')){
     const body=JSON.parse(opts.body);await db.exec('set role service_role');
     try{const row=(await db.query('select public.voc_galaxy($1,$2::jsonb) r',[body.p_action,JSON.stringify(body.p_data)])).rows[0].r;return {ok:true,status:200,text:async()=>JSON.stringify(row)};}
     finally{await db.exec('reset role');}
    }
    const request=JSON.parse(opts.body);assert.equal(request.system,PROMPT_WAR);assert.match(JSON.parse(request.prompt).title,/Кристофсисе/);asked++;
    return {ok:true,status:200,json:async()=>({text:JSON.stringify({control:[{planet:'Кристофсис',side:'contested',why:'Идёт сражение'}],fleets:[]})})};
   }});
  await handler(new Request('https://f.test',{method:'POST',body:JSON.stringify({token:await token(db)})}));
  assert.equal(asked,1);const rep=await call(db,null,'map',{side:'rep'}),cis=await call(db,null,'map',{side:'cis'});
  assert.equal(rep.control.christophsis,'contested');assert.equal(cis.control.christophsis,'contested');assert.equal(rep.controlWhy.christophsis,post.title);
 }finally{await db.close();}
});

test('galaxy structures: repeatable targeted migration preserves data, manual additions and faction permissions',async()=>{
 const db=await database();try{
  // Start with exactly the installed contested RPC, using Windows line endings.
  const previous=fs.readFileSync('cloud/galaxy-contested.sql','utf8').match(/create or replace function public\.voc_galaxy\(p_action text,p_data jsonb default '\{\}'\)[\s\S]*?\bas \$\$[\s\S]*?\$\$;/i)[0];
  await db.exec(previous.replace(/\n/g,'\r\n'));await db.exec('drop table voc_private.galaxy_structures');
  await call(db,owner,'map');await call(db,owner,'control_set',{planet:'onderon',side:'contested'});
  const snapshot=async()=> (await db.query(`select (select jsonb_agg(to_jsonb(t) order by planet_id) from voc_private.galaxy_control t) control,
   (select jsonb_agg(to_jsonb(t) order by site,post_id) from voc_private.galaxy_seen t) seen,
   (select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_fleets t) fleets,
   (select to_jsonb(t) from voc_private.galaxy_config t) config`)).rows[0];
  const before=await snapshot(),upgrade=fs.readFileSync('cloud/galaxy-structures.sql','utf8');
  await db.exec(upgrade.replace(/\n/g,'\r\n'));await db.exec(upgrade);assert.deepEqual(await snapshot(),before);
  const rep='c3333333-3333-4333-8333-333333333333';await db.query('insert into auth.users values($1)',[rep]);
  await db.query("insert into public.voc_profiles(id,username,is_admin,access_role) values($1,'Редактор',false,'editor')",[rep]);
  await assert.rejects(call(db,null,'structure_add',{planet:'onderon',side:'rep',kind:'outpost'}),/GALAXY_LOGIN/);
  await assert.rejects(call(db,member,'structure_add',{planet:'onderon',side:'rep',kind:'outpost'}),/GALAXY_EDITOR_REQUIRED/);
  await assert.rejects(call(db,rep,'structure_add',{planet:'onderon',side:'cis',kind:'fort'}),/GALAXY_SIDE_FORBIDDEN/);
  await assert.rejects(call(db,owner,'structure_add',{planet:'unknown-planet',side:'rep',kind:'outpost'}),/GALAXY_NOT_FOUND/);
  await assert.rejects(call(db,owner,'structure_add',{planet:'onderon',side:'rep',kind:'bogus'}),/GALAXY_INVALID/);
  const b=await call(db,rep,'structure_add',{planet:'onderon',side:'rep',kind:'outpost',name:'<b>Север</b>',note:'Связь'});
  const cis='d4444444-4444-4444-8444-444444444444';await db.query('insert into auth.users values($1)',[cis]);
  await db.query("insert into public.voc_profiles(id,username,is_admin,access_role) values($1,'Редактор КНС',false,'member')",[cis]);
  await db.query('insert into voc_private.shadow_editors(user_id,added_by) values($1,$2)',[cis,owner]);
  const c=await call(db,cis,'structure_add',{planet:'onderon',side:'cis',kind:'fort'});
  await assert.rejects(call(db,cis,'structure_add',{planet:'onderon',side:'rep',kind:'base'}),/GALAXY_SIDE_FORBIDDEN/);
  for(const side of ['rep','cis']){const map=await call(db,null,'map',{side});assert.equal(map.control.onderon,'contested');assert.equal(map.structuresReady,true);assert.deepEqual(map.structures.filter(x=>x.planet==='onderon').map(x=>[x.id,x.side,x.kind,x.name]),[[b.id,'rep','outpost','Север'],[c.id,'cis','fort','']]);}
  await assert.rejects(call(db,rep,'structure_delete',{id:c.id}),/GALAXY_SIDE_FORBIDDEN/);
  await assert.rejects(call(db,cis,'structure_delete',{id:b.id}),/GALAXY_SIDE_FORBIDDEN/);
  await call(db,rep,'structure_delete',{id:b.id});
  await db.exec(upgrade);assert.equal((await call(db,owner,'map')).structures.find(x=>x.id===c.id).kind,'fort','rerun preserves manual buildings');
  for(let i=0;i<7;i++)await call(db,owner,'structure_add',{planet:'onderon',side:'rep',kind:'base'});
  await assert.rejects(call(db,owner,'structure_add',{planet:'onderon',side:'rep',kind:'base'}),/GALAXY_STRUCTURES_LIMIT/);
  assert.equal((await call(db,owner,'map')).structures.filter(x=>x.planet==='onderon').length,8);
 }finally{await db.close();}
});

test('galaxy structures migration rejects unknown RPC and rolls back',async()=>{
 const db=await database();try{
  await db.exec("create or replace function public.voc_galaxy(p_action text,p_data jsonb default '{}') returns jsonb language sql as $$select '{}'::jsonb$$;");
  await assert.rejects(db.exec(fs.readFileSync('cloud/galaxy-structures.sql','utf8')),/GALAXY_STRUCTURES_REQUIRES_CONTESTED_VERSION/);
  await db.exec('rollback');
 }finally{await db.close();}
});

test('galaxy provider-limit retry guard preserves all work, records attempts and does not lose news after four 429s',async()=>{
 const db=await database();try{
  await call(db,owner,'map');const secret=await token(db);
  // Install the previous worker definition to exercise the migration realistically.
  const previous=fs.readFileSync('cloud/galaxy-structures.sql','utf8').match(/create or replace function public\.voc_galaxy\(p_action text,p_data jsonb default '\{\}'\)[\s\S]*?\bas \$\$[\s\S]*?\$\$;/i)[0];
  await db.exec(previous);
  await db.exec("update voc_private.galaxy_seen set ai='done',war='done',locked_until=null,war_lock=null;update voc_private.galaxy_seen set ai='queued',war='queued',attempts=4,war_tries=4,force_new=true where site='voc' and post_id='p-quiet'");
  const snap=async()=>(await db.query("select (select jsonb_agg(to_jsonb(t) order by site,post_id) from voc_private.galaxy_seen t) seen,(select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_planets t) planets,(select to_jsonb(t) from voc_private.galaxy_config t) config,(select to_jsonb(t) from public.voc_room t) room")).rows[0];
  const before=await snap(),sql=fs.readFileSync('cloud/galaxy-provider-retry.sql','utf8');await db.exec(sql);await db.exec(sql);assert.deepEqual(await snap(),before);
  const reason='Квота ИИ на сегодня исчерпана или слишком много запросов';
  for(let i=0;i<6;i++){
   await call(db,null,'done',{token:secret,site:'voc',postId:'p-quiet',result:'retry',reason,retryAfter:1800});
   await call(db,null,'war',{token:secret,site:'voc',postId:'p-quiet',result:'retry',reason,retryAfter:1800});
  }
  const row=(await db.query("select ai,war,attempts,war_tries,force_new,extract(epoch from not_before-now())::float8 s,extract(epoch from war_after-now())::float8 w from voc_private.galaxy_seen where site='voc' and post_id='p-quiet'")).rows[0];
  assert.equal(row.ai,'queued');assert.equal(row.war,'queued');assert.equal(row.attempts,4);assert.equal(row.war_tries,4);assert.equal(row.force_new,true);assert.ok(row.s>25&&row.s<=30);assert.ok(row.w>25&&row.w<=30);
  await call(db,null,'done',{token:secret,site:'voc',postId:'p-quiet',result:'retry',reason:'other problem',retryAfter:600});
  assert.equal((await db.query("select ai from voc_private.galaxy_seen where post_id='p-quiet'")).rows[0].ai,'failed');
 }finally{await db.close();}
});

test('galaxy provider-limit patch rejects busy and unknown installed functions atomically',async()=>{
 const db=await database();try{
  await call(db,owner,'map');const sql=fs.readFileSync('cloud/galaxy-provider-retry.sql','utf8');
  await db.exec("update voc_private.galaxy_seen set locked_until=now()+interval '1 minute' where post_id='p-quiet'");
  await assert.rejects(db.exec(sql),/GALAXY_RETRY_BUSY/);await db.exec('rollback');
  await db.exec("update voc_private.galaxy_seen set locked_until=null");
  const f=(await db.query("select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) as f")).rows[0].f;
  await db.exec(f.replace('/* GALAXY_PROVIDER_RETRY_NEWS */','/* altered implementation */'));
  const before=(await db.query("select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) as f")).rows[0].f;
  await assert.rejects(db.exec(sql),/GALAXY_RETRY_VERSION/);await db.exec('rollback');
  assert.equal((await db.query("select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) as f")).rows[0].f,before);
 }finally{await db.close();}
});

test('single site-wide report diagnoses galaxy queue and limits without revealing news or changing records',async()=>{
 const db=await database();try{
  await call(db,owner,'map');
  await db.exec("update voc_private.galaxy_config set token='SECRET_TOKEN',endpoint='SECRET_URL',last_error='SECRET_ERROR'");
  await db.exec("update voc_private.galaxy_seen set ai='failed',error='Квота ИИ на сегодня исчерпана или слишком много запросов' where post_id='p-quiet'");
  const snap=async()=>(await db.query("select (select jsonb_agg(to_jsonb(t) order by site,post_id) from voc_private.galaxy_seen t) seen,(select to_jsonb(t) from voc_private.galaxy_config t) config,(select to_jsonb(t) from public.voc_room t) room")).rows[0];
  const before=await snap();await db.exec('begin read only');const sql=fs.readFileSync('docs/site-complete-readonly-diagnostic.sql','utf8');
  const result=(await db.query(sql)).rows[0].diagnostic;await db.exec('rollback');assert.deepEqual(await snap(),before);
  assert.equal(result.galaxy_news.settings.last_error_category,'OTHER');assert.equal(result.galaxy_news.news_last_30_days.failed_provider_limit,1);
  assert.ok(result.galaxy_news.recent.length>0);assert.doesNotMatch(JSON.stringify(result),/SECRET|Зерон|p-quiet/);
 }finally{await db.close();}
});

test('map retries real claims after repeated provider 429s and then creates the named planet without changing the news',async()=>{
 const db=await database();try{
  await call(db,owner,'map');const secret=await token(db);
  await db.exec("update voc_private.galaxy_seen set ai='done',war='done',locked_until=null,war_lock=null;update voc_private.galaxy_seen set ai='queued',not_before=now()-interval '1 second',attempts=0 where post_id='p-quiet'");
  const before=(await db.query("select state->'articles'->'p-quiet' a from public.voc_room where id=1")).rows[0].a;
  for(let i=0;i<6;i++){
   await db.exec("update voc_private.galaxy_seen set not_before=now()-interval '1 second' where post_id='p-quiet'");
   const c=await call(db,null,'claim',{token:secret});assert.equal(c.jobs.length,1);assert.equal(c.jobs[0].postId,'p-quiet');
   await call(db,null,'done',{token:secret,site:'voc',postId:'p-quiet',result:'retry',reason:'Квота ИИ на сегодня исчерпана или слишком много запросов',retryAfter:1800});
   const r=(await db.query("select ai,attempts from voc_private.galaxy_seen where post_id='p-quiet'")).rows[0];assert.equal(r.ai,'queued');assert.equal(r.attempts,i+1);
  }
  await db.exec("update voc_private.galaxy_seen set not_before=now()-interval '1 second' where post_id='p-quiet'");
  const c=await call(db,null,'claim',{token:secret});assert.equal(c.jobs[0].postId,'p-quiet');
  await call(db,null,'done',{token:secret,site:'voc',postId:'p-quiet',result:'ok',known:[],planets:[{name:'Зерон',forms:['Зерон','Зероне','Зерона'],type:'rocky'}]});
  assert.equal((await db.query("select count(*)::int n from voc_private.galaxy_planets where name='Зерон'")).rows[0].n,1);
  assert.equal((await db.query("select ai from voc_private.galaxy_seen where post_id='p-quiet'")).rows[0].ai,'done');
  assert.deepEqual((await db.query("select state->'articles'->'p-quiet' a from public.voc_room where id=1")).rows[0].a,before);
 }finally{await db.close();}
});

test('one combined map repair and site diagnostic installs guarded fix and reports state without altering data',async()=>{
 const db=await database();try{
  await call(db,owner,'map');const previous=fs.readFileSync('cloud/galaxy-structures.sql','utf8').match(/create or replace function public\.voc_galaxy\(p_action text,p_data jsonb default '\{\}'\)[\s\S]*?\bas \$\$[\s\S]*?\$\$;/i)[0];
  await db.exec(previous);await db.exec("update voc_private.galaxy_config set token='SECRET_TOKEN',endpoint='SECRET_URL',last_error='SECRET_ERROR'");
  const snap=async()=>(await db.query("select (select jsonb_agg(to_jsonb(t) order by site,post_id) from voc_private.galaxy_seen t) seen,(select to_jsonb(t) from voc_private.galaxy_config t) config,(select to_jsonb(t) from public.voc_room t) room")).rows[0];
  const before=await snap(),bundle=fs.readFileSync('docs/galaxy-repair-and-site-diagnostic.txt','utf8');
  assert.ok(bundle.includes(fs.readFileSync('cloud/galaxy-provider-retry.sql','utf8')));
  assert.ok(bundle.includes(fs.readFileSync('docs/site-complete-readonly-diagnostic.sql','utf8')));
  const out=await db.exec(bundle);
  const result=out.at(-1).rows[0].diagnostic;assert.deepEqual(await snap(),before);assert.equal(result.galaxy_news.provider_retry_30s_installed,true);
  assert.doesNotMatch(JSON.stringify(result),/SECRET|Зерон|p-quiet/);
 }finally{await db.close();}
});

test('Ressul city diagnostic is read-only and reports links, conflicts and edited content safely', async () => {
  const db=await database();
  try {
    await call(db, owner, 'map');
    await db.exec(`insert into voc_private.galaxy_planets(id,name,site,post_id,approx,capital) values
      ('test-ressul','Рессул','voc','p-quiet',true,'Рессул-Нова'),
      ('test-capital','Рессул-Нова','voc','p-quiet',true,'');
      insert into voc_private.galaxy_news(site,post_id,planet_id,title,method) values
      ('voc','p-quiet','test-ressul','first title','ai'),
      ('voc','p-quiet','test-capital','different title','ai');
      insert into voc_private.galaxy_hidden(site,post_id,planet_id) values ('voc','p-quiet','test-ressul');
      insert into voc_private.galaxy_maps(planet_id,title,url) values ('test-capital','private title','https://example.test/map');
      update voc_private.galaxy_seen set pending_planets='[{"name":"Рессул-Нова"}]'::jsonb where site='voc' and post_id='p-quiet';`);
    const sql=fs.readFileSync('docs/galaxy-ressul-readonly-diagnostic.txt','utf8');
    const snapshot=async()=> (await db.query(`select jsonb_build_object(
      'planets',(select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_planets t),
      'news',(select jsonb_agg(to_jsonb(t) order by site,post_id,planet_id) from voc_private.galaxy_news t),
      'hidden',(select jsonb_agg(to_jsonb(t) order by site,post_id,planet_id) from voc_private.galaxy_hidden t),
      'maps',(select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_maps t),
      'seen',(select jsonb_agg(to_jsonb(t) order by site,post_id) from voc_private.galaxy_seen t),
      'config',(select to_jsonb(t) from voc_private.galaxy_config t where id=1)) as state`)).rows[0].state;
    const before=await snapshot();
    await db.exec('begin read only');
    const result=(await db.query(sql)).rows[0].result;
    await db.exec('commit');
    assert.deepEqual(await snapshot(),before);
    assert.equal(result.entries.planet[0].capital,'ressul_nova');
    assert.equal(result.entries.city[0].maps,1);
    assert.equal(result.shared_news_links,1);
    assert.equal(result.shared_news_links_with_different_metadata,1);
    assert.equal(result.planet_hidden_but_city_linked,1);
    assert.equal(result.pending_ai_answers_mentioning_city,1);
    const visible=JSON.stringify(result);
    for (const secret of ['first title','different title','private title','example.test','test-ressul','p-quiet']) assert.equal(visible.includes(secret),false);
  } finally { await db.close(); }
});

test('city filter migration preserves existing data and blocks new and deferred capitals without blocking known planets', async () => {
  const db=await database();
  try {
    await call(db,owner,'map');
    const f=(await db.query("select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) f")).rows[0].f;
    await db.exec(f.replace('          continue when voc_private.galaxy_block_city(v_name); /* GALAXY_BLOCK_CITY_V1 */\n',''));
    await db.exec('drop function voc_private.galaxy_block_city(text)');
    await db.exec(`insert into voc_private.galaxy_planets(id,name,site,post_id,approx,capital) values
      ('x-real','Рессул','voc','p-quiet',false,'Рессул-Нова');
      insert into voc_private.galaxy_fleets(planet_id,side,name) values ('x-real','rep','retained one'),('x-real','cis','retained two');
      insert into voc_private.galaxy_control(planet_id,side,source) values ('x-real','contested','manual');
      insert into voc_private.galaxy_news(site,post_id,planet_id,title,method) values ('voc','p-quiet','x-real','retained','ai');
      update voc_private.galaxy_seen set pending_planets='[{"name":"Рессул-Нова"}]'::jsonb where site='voc' and post_id='p-quiet';`);
    const snap=async()=> (await db.query(`select jsonb_build_object(
      'planets',(select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_planets t),
      'news',(select jsonb_agg(to_jsonb(t) order by site,post_id,planet_id) from voc_private.galaxy_news t),
      'hidden',(select jsonb_agg(to_jsonb(t) order by site,post_id,planet_id) from voc_private.galaxy_hidden t),
      'fleets',(select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_fleets t),
      'control',(select jsonb_agg(to_jsonb(t) order by planet_id) from voc_private.galaxy_control t),
      'history',(select jsonb_agg(to_jsonb(t) order by id) from voc_private.galaxy_control_log t),
      'seen',(select jsonb_agg(to_jsonb(t) order by site,post_id) from voc_private.galaxy_seen t),
      'config',(select to_jsonb(t) from voc_private.galaxy_config t where id=1)) as x`)).rows[0].x;
    const before=await snap(),sql=fs.readFileSync('cloud/galaxy-city-filter.sql','utf8');
    assert.equal(fs.readFileSync('docs/galaxy-city-filter.txt','utf8'),sql);
    const installed=(await db.exec(sql)).at(-1).rows[0].result;
    assert.equal(installed.city_is_blocked,true);assert.deepEqual(await snap(),before);
    await db.exec(sql);assert.deepEqual(await snap(),before);
    const def=(await db.query("select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) f")).rows[0].f;
    assert.match(def,/GALAXY_PROVIDER_RETRY_NEWS/);assert.match(def,/GALAXY_BLOCK_CITY_V1/);
    const block=async name=>(await db.query('select voc_private.galaxy_block_city($1) v',[name])).rows[0].v;
    assert.equal(await block('Рессул-Нова'),true);assert.equal(await block('Рессул Нова'),true);
    assert.equal(await block('Мирен'),true,'capital from known profiles');
    assert.equal(await block('Рессул'),false);assert.equal(await block('Корусант'),false);
    assert.equal(await block('Зерон'),false,'ordinary new world');
    await db.exec("insert into voc_private.galaxy_planets(id,name,approx) values ('x-miren','Мирен',false)");
    assert.equal(await block('Мирен'),false,'already known planet with same name remains usable');
    const article={id:'city-job',createdAt:Date.now()-60000,title:'На Рессул-Нова и Зерон',lead:'Рессул-Нова — столица Рессула',categoryLine:'НОВОСТИ',paragraphs:[]};
    await db.query("update public.voc_room set state=jsonb_set(state,'{articles,city-job}',$1::jsonb),state_revision=state_revision+1 where id=1",[JSON.stringify(article)]);
    await call(db,owner,'map');
    const key=await token(db);
    await db.query("select public.voc_galaxy('done',$1::jsonb)",[JSON.stringify({token:key,site:'voc',postId:'city-job',result:'ok',planets:[{name:'Рессул-Нова',forms:['Рессул-Нова']},{name:'Зерон',forms:['Зерон']}]})]);
    assert.equal((await db.query("select count(*)::int n from voc_private.galaxy_planets where lower(name)='рессул-нова'")).rows[0].n,0);
    assert.equal((await db.query("select count(*)::int n from voc_private.galaxy_planets where name='Зерон'")).rows[0].n,1);
    // The same server-side check also handles a saved AI response released later.
    await db.exec("update voc_private.galaxy_seen set ai='queued',pending_planets='[{\"name\":\"Рессул-Нова\",\"forms\":[\"Рессул-Нова\"]}]'::jsonb where post_id='city-job'");
    const deferred=(await db.query("select pending_planets from voc_private.galaxy_seen where post_id='city-job'")).rows[0].pending_planets;
    await db.query("select public.voc_galaxy('done',$1::jsonb)",[JSON.stringify({token:key,site:'voc',postId:'city-job',result:'ok',planets:deferred})]);
    assert.equal((await db.query("select count(*)::int n from voc_private.galaxy_planets where lower(name)='рессул-нова'")).rows[0].n,0);
    await db.exec("update voc_private.galaxy_seen set locked_until=now()+interval '1 minute' where post_id='city-job'");
    await assert.rejects(db.exec(sql),/GALAXY_CITY_BUSY/);await db.exec('rollback');
    await db.exec("update voc_private.galaxy_seen set locked_until=null where post_id='city-job'");
    const modified=(await db.query("select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) f")).rows[0].f;
    await db.exec(modified.replace('          continue when voc_private.galaxy_pattern(v_forms) is null','          continue when true'));
    await assert.rejects(db.exec(sql),/GALAXY_CITY_VERSION/);await db.exec('rollback');
  } finally {await db.close();}
});
