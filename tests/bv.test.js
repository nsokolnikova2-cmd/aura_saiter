'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');
const cut = text => text.split('-- SCHEDULER-BEGIN')[0];
const bvAll = fs.readFileSync('cloud/bv.sql', 'utf8');
const owner = 'a1111111-1111-4111-8111-111111111111';
const BRIEF = '123456789012345671', RES = '123456789012345672';
let mod; const load = async () => mod ||= await import('../supabase/functions/bv-reader/handler.mjs');

// Как в ваших каналах (скриншоты): сводка перед вылетом и два итога в двух форматах.
const briefingText = '**▬▬▬▬▬▬▬▬▬▬**\n# RISE OF THE REPUBLIC\n[ ОПЕРАЦИЯ: "Меж двух огней" ]\n**▬▬▬▬▬▬▬▬▬▬**\n🔷 КОМАНДНЫЙ ЦЕНТР 🔷\nКомандир Операции: На брифинге\nФормирование: Guard и Ghost\nНачало брифинга: 19:50\n🔷 ЛОКАЦИЯ & СРЕДА 🔷\nПланета: Йотх | Внешнее кольцо | Система Юмхарат\nФракция: Нейтральная\n🔷 СИТУАЦИОННЫЙ ОБЗОР 🔷\nПланета Йотх находится на пересечении множества торговых путей, из-за чего имеет высокую стратегическую ценность.\n🔷 ЗАДАЧИ 🔷\n-Переманить губернатора на сторону ВАР\n[NRP]\nПроводящий: <@111111111111111111>\nКарта: https://steamcommunity.com/sharedfiles/filedetails/?id=1\n<@&222222222222222222>';
const result205 = '1. 19.12.2026 | №205\n2. Меж двух огней\n3. Army | BG | Edin\n4. Ghost | SLT | Mar, Ghost | LT | Aquilon\n5. Guard/Ghost\n6. Наемники (полетели как отряд), Muunilist-10\n7. Победа\n8. Низкие\n9. Йотх\n10. -';
const result204 = '[1] 18.12.2026 | No204\n[2] Возвращение\n[3] Guard | CO |Fox\n[4] Jedi | JCOM |Adi Galia  / SOB | MAJ |RC-09\n[5] ВСЕ\n[6] -\n[7]  Победа\n[8] Средние\n[9] Риши\n[10] -';

test('БВ: итоги в обоих форматах, сводка без строк вне игры, сводка находится по названию операции', async () => {
  const {parseResult, parseBriefing, matchBriefing, templateDraft} = await load();
  const r = parseResult(result205);
  assert.equal(r.number, '205'); assert.equal(r.date, '19.12.2026'); assert.equal(r.operation, 'Меж двух огней');
  assert.equal(r.result, 'Победа'); assert.equal(r.planet, 'Йотх'); assert.ok(!('10' in r.fields), '«-» пропускается');
  const r2 = parseResult(result204);
  assert.equal(r2.number, '204'); assert.equal(r2.planet, 'Риши'); assert.equal(r2.fields[8], 'Средние'); assert.ok(!('6' in r2.fields));
  assert.equal(parseResult('Всем спасибо за вылет!'), null);
  assert.equal(parseResult('1. 19.12\n2. -\n3. a\n4. b\n5. c\n6. d\n7. Победа'), null, 'без названия операции — не итог');
  const b = parseBriefing(briefingText);
  assert.equal(b.operation, 'Меж двух огней'); assert.equal(b.planet, 'Йотх');
  assert.doesNotMatch(b.text, /NRP|Проводящ|steamcommunity|брифинг|<@|RISE OF/);
  assert.match(b.text, /торговых путей/);
  const now = Date.now();
  const list = [{id: 'b0', content: '[ ОПЕРАЦИЯ: "Возвращение" ]\nПланета: Риши', at: now - 3 * 864e5}, {id: 'b1', content: briefingText, at: now - 3600e3}];
  assert.equal(matchBriefing({at: now, parsed: r}, list).id, 'b1');
  assert.equal(matchBriefing({at: now, parsed: r2}, list).id, 'b0');
  assert.equal(matchBriefing({at: now, parsed: {...r, operation: 'Другая', planet: 'Йотх'}}, list).id, 'b1', 'по планете');
  assert.equal(matchBriefing({at: now, parsed: {...r, operation: 'Другая', planet: 'Татуин'}}, list), null);
  const t = templateDraft({parsed: r, briefing: b});
  assert.match(t.voc.title, /«Меж двух огней».*Йотх.*победой/);
  assert.ok(t.voc.paragraphs.some(p => /Muunilist-10/.test(p)));
  assert.doesNotMatch(JSON.stringify(t), /NRP|Discord|ивент|брифинг/i);
});

async function database() {
  const db = new PGlite();
  await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  await db.exec(fs.readFileSync('cloud/schema.sql', 'utf8'));
  await db.query('insert into auth.users values($1)', [owner]);
  await db.query("insert into public.voc_profiles(id,username,is_admin) values($1,'Dofri Sanders',true)", [owner]);
  await db.exec(fs.readFileSync('cloud/roles.sql', 'utf8'));
  const state = JSON.parse(fs.readFileSync('state.json', 'utf8'));
  state.discussionTopicsInitialized = true;
  await db.query('update public.voc_room set state=$1::jsonb,state_revision=state_revision+1 where id=1', [JSON.stringify(state)]);
  await db.exec(cut(fs.readFileSync('cloud/ai-editor.sql', 'utf8')));
  await db.exec(cut(fs.readFileSync('cloud/shadow.sql', 'utf8')));
  await db.exec("create schema net;create table net.calls(url text,body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.calls values(url,body) returning 1::bigint$$;");
  await db.exec(cut(bvAll));
  return db;
}
const token = async db => (await db.query('select token from voc_private.bv_config')).rows[0].token;

// Поддельные Discord и ИИ: функция работает целиком, как в Supabase, но без сети.
function fakeNet(db, {discord, ai = null}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push([String(url), init.method || 'GET', init.headers?.Authorization || '']);
    if (String(url).includes('/rest/v1/rpc/voc_bv')) {
      const {p_action, p_data} = JSON.parse(init.body);
      await db.exec('set role service_role');
      try { const v = (await db.query('select public.voc_bv($1,$2::jsonb) r', [p_action, JSON.stringify(p_data)])).rows[0].r; return new Response(JSON.stringify(v), {status: 200}); }
      catch (e) { return new Response(JSON.stringify({message: e.message}), {status: 400}); }
      finally { await db.exec('reset role'); }
    }
    if (String(url).startsWith('https://discord.com/api/v10/channels/')) {
      assert.equal(init.method, 'GET', 'бот только читает');
      const id = String(url).split('/channels/')[1].split('/')[0];
      const r = discord(id);
      return new Response(JSON.stringify(r.body), {status: r.status || 200});
    }
    if (String(url).includes('workers.dev')) return new Response(JSON.stringify({text: JSON.stringify(ai)}), {status: 200});
    throw Error('unexpected ' + url);
  };
  return {fetch, calls};
}
const msg = (id, content, minutesAgo, extra = {}) => ({id, content, timestamp: new Date(Date.now() - minutesAgo * 60e3).toISOString(), edited_timestamp: null, author: {username: 'Yablochko'}, embeds: [], ...extra});
const run = async (handler, db) => {
  const res = await handler(new Request('https://x/functions/v1/bv-reader', {method: 'POST', body: JSON.stringify({token: await token(db)})}));
  return {status: res.status, data: await res.json()};
};

test('БВ: бот читает два канала → черновик в ИИ-редакции «Голоса» и черновик КНС; ничего не публикуется; повторно не пишет', async () => {
  const db = await database();
  try {
    const {createBvHandler} = await load();
    // Без каналов будильник молчит; с каналами — будит функцию.
    await db.exec('select voc_private.bv_tick()');
    assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n, 0);
    await db.exec(`update voc_private.bv_config set briefing_channel='${BRIEF}',result_channel='${RES}'`);
    await db.exec('select voc_private.bv_tick()');
    assert.match((await db.query('select url from net.calls')).rows[0].url, /\/functions\/v1\/bv-reader$/);
    // Чужим — нельзя.
    for (const role of ['anon', 'authenticated']) { await db.exec('set role ' + role); await assert.rejects(db.query("select public.voc_bv('claim','{}')"), /permission denied/); await db.exec('reset role'); }
    await db.exec('set role service_role'); await assert.rejects(db.query(`select public.voc_bv('claim','{"token":"${'x'.repeat(40)}"}')`), /BV_FORBIDDEN/); await db.exec('reset role');

    const channels = {
      [BRIEF]: [msg('900000000000000001', briefingText, 300, {author: {username: 'Yablochko'}})],
      [RES]: [msg('900000000000000003', result205, 60), msg('900000000000000004', 'Всем спасибо за вылет!', 50), msg('900000000000000005', result204, 2),
        msg('900000000000000002', result204.replace('No204', 'No150'), 60 * 24 * 10)]
    };
    const before = (await db.query('select state_revision from public.voc_room')).rows[0].state_revision;
    const ai = {voc: {title: 'Победа на Йотхе: операция «Меж двух огней» завершена', lead: 'Отряды Guard и Ghost выполнили задачи на Йотхе.', paragraphs: ['Операцию провёл Army BG Edin.', 'Потери низкие.']},
      cis: {title: 'Йотх: цена республиканской «победы»', lead: 'Голонет снова молчит о главном.', body: 'Первый абзац.\n\nВторой абзац.'}};
    const net = fakeNet(db, {discord: id => ({body: channels[id]}), ai});
    const handler = createBvHandler({supabaseUrl: 'https://db.test', serviceKey: 'service', botToken: 'B'.repeat(70), workerUrl: 'https://ai.voc.workers.dev', workerSecret: 's'.repeat(40), freeTierConfirmed: 'true', fetch: net.fetch});
    const res = await run(handler, db);
    assert.equal(res.status, 200); assert.equal(res.data.ok, true);
    assert.deepEqual(res.data.results.map(r => r.method), ['ai'], 'только №205: №204 ещё правят (2 минуты), №150 старый, «спасибо» — не итог');
    assert.ok(net.calls.filter(c => c[0].includes('discord.com')).every(c => c[1] === 'GET' && c[2] === 'Bot ' + 'B'.repeat(70)));

    const item = (await db.query("select * from voc_private.ai_items where kind='assistant'")).rows;
    assert.equal(item.length, 1);
    assert.equal(item[0].status, 'draft'); assert.equal(item[0].owner_id, owner);
    assert.equal(item[0].body.title, ai.voc.title); assert.equal(item[0].body.planet, 'Йотх');
    assert.equal(item[0].presentation.sectionId, 'army');
    assert.match(item[0].notes, /№205/);
    const cis = (await db.query("select * from public.voc_shadow_posts where id like 'bv-%'")).rows;
    assert.equal(cis.length, 1); assert.equal(cis[0].status, 'draft', 'КНС — только черновик'); assert.equal(cis[0].rubric, 'shame', 'победа Республики → «Позор Республики»');
    assert.equal(cis[0].title, ai.cis.title);
    assert.equal((await db.query('select state_revision from public.voc_room')).rows[0].state_revision, before, 'на сайте «Голоса» ничего не опубликовано');
    const row = (await db.query("select * from voc_private.bv_messages where id='900000000000000003'")).rows[0];
    assert.equal(row.briefing_id, '900000000000000001'); assert.equal(row.state, 'done');

    // Повторный запуск не пишет второй черновик; №204 подходит, когда правки закончились.
    await run(handler, db);
    assert.equal((await db.query("select count(*)::int n from voc_private.ai_items where kind='assistant'")).rows[0].n, 1);
    await db.exec("update voc_private.bv_messages set not_before=now()-interval '1 second' where id='900000000000000005'");
    const third = await run(handler, db);
    assert.deepEqual(third.data.results.map(r => r.method), ['ai']);
    assert.equal((await db.query("select count(*)::int n from voc_private.ai_items where kind='assistant'")).rows[0].n, 2);
    const status = (await db.query('select voc_private.bv_status() s')).rows[0].s;
    assert.equal(status['черновиков_сделано'], 2); assert.equal(status['ошибка'], null);
    // Повторная установка ничего не теряет.
    await db.exec(cut(bvAll));
    assert.equal((await db.query('select result_channel from voc_private.bv_config')).rows[0].result_channel, RES);
    assert.equal((await db.query("select count(*)::int n from voc_private.bv_messages where state='done'")).rows[0].n, 2);
  } finally { await db.close(); }
});

test('БВ: без ИИ — черновик по шаблону; понятные ошибки Discord (ключ, доступ, Message Content Intent)', async () => {
  const db = await database();
  try {
    const {createBvHandler} = await load();
    await db.exec(`update voc_private.bv_config set result_channel='${RES}',site_cis=false`);
    const make = (discord, botToken = 'B'.repeat(70)) => createBvHandler({supabaseUrl: 'https://db.test', serviceKey: 'service', botToken, workerUrl: '', workerSecret: '', freeTierConfirmed: '', fetch: fakeNet(db, {discord}).fetch});
    const err = async () => (await db.query('select last_error from voc_private.bv_config')).rows[0].last_error;
    await run(make(() => ({body: []}), ''), db);
    assert.match(await err(), /DISCORD_BOT_TOKEN/);
    await run(make(() => ({status: 401, body: {message: '401: Unauthorized', code: 0}})), db);
    assert.match(await err(), /не принял ключ бота/);
    await run(make(() => ({status: 403, body: {message: 'Missing Access', code: 50001}})), db);
    assert.match(await err(), /нет доступа к каналу/);
    await run(make(() => ({body: [msg('900000000000000009', '', 30)]})), db);
    assert.match(await err(), /Message Content Intent/);
    const res = await run(make(() => ({body: [msg('900000000000000003', result205, 60)]})), db);
    assert.deepEqual(res.data.results.map(r => r.method), ['template']);
    assert.equal(await err(), '');
    const item = (await db.query("select body from voc_private.ai_items where kind='assistant'")).rows[0].body;
    assert.match(item.title, /Меж двух огней/);
    assert.equal((await db.query("select count(*)::int n from public.voc_shadow_posts where id like 'bv-%'")).rows[0].n, 0, 'КНС выключен');
  } finally { await db.close(); }
});

test('БВ: ответ ИИ проверяется — без слов вне игры, негодная часть заменяется шаблоном; бандл и инструкция на месте', async () => {
  const {bvAnswer, parseResult, PROMPT} = await load();
  const job = {parsed: parseResult(result205), briefing: null};
  const a = bvAnswer({voc: {title: 'Ивент на сервере Discord прошёл', lead: 'Игроки довольны.', paragraphs: ['x']}, cis: {title: 'ok title', lead: 'lead', body: 'body'}}, job);
  assert.match(a.voc.title, /Меж двух огней/, 'слова вне игры → шаблон');
  assert.equal(a.cis.title, 'ok title');
  assert.equal(bvAnswer(null, job).method, 'template');
  assert.match(PROMPT, /Ничего не выдумывай/);
  const {execFileSync} = require('node:child_process'); const before = fs.readFileSync('cloud/bv-reader.ts', 'utf8');
  execFileSync('python3', ['scripts/build-news-bot.py']); assert.equal(fs.readFileSync('cloud/bv-reader.ts', 'utf8'), before, 'run python3 scripts/build-news-bot.py');
  assert.match(bvAll, /cron\.schedule\('voc-bv'/);
  const guide = fs.readFileSync('cloud/BV-DISCORD.md', 'utf8');
  for (const s of ['DISCORD_BOT_TOKEN', 'Message Content Intent', 'cloud/bv.sql', 'cloud/bv-reader.ts', 'bv-reader', 'Verify JWT', 'bv_status', 'Read Message History']) assert.ok(guide.includes(s), s);
});
