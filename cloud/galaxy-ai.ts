// ИИ карты Галактики (map.html): находит в новостях планеты и ставит новые на карту. Вставьте ВЕСЬ этот файл в index.ts функции galaxy-ai.
// Собрано из supabase/functions/galaxy-ai (scripts/build-news-bot.py). Не редактируйте вручную.
// Карта Галактики (map.html) ↔ новости сайтов. Edge Function galaxy-ai.
// База сама находит в новостях знакомые планеты по названию (во всех падежах). Эта функция — второй шаг:
// ИИ читает свежую новость и говорит, (1) о какой планете она, если название прямо не написано
// («столица Республики», «мир вуки»), и (2) есть ли в ней НОВАЯ планета, которой нет на карте, — тогда
// ИИ прикидывает её тип, регион и ближайшую известную планету, а карта ставит её туда с пометкой «примерно».
// ИИ — тот же Cloudflare Worker, что у ИИ-редакции (секреты CLOUDFLARE_AI_URL / CLOUDFLARE_AI_SECRET).
// Без зависимостей: этот же код собирается в cloud/galaxy-ai.ts для вставки в редактор Supabase.

const TYPES = ['urban', 'desert', 'ocean', 'volcano', 'ice', 'forest', 'gas', 'crystal', 'dark', 'swamp', 'rocky'];
const REGIONS = ['deep', 'core', 'colonies', 'inner', 'expansion', 'mid', 'outer', 'unknown'];

// Падежные формы названия планеты: «Корусант» → Корусанта, Корусанту, Корусанте, Корусантом…
// Склоняется последнее слово («Нал Хатта» → «Нал Хатте»); если оно — число, то предпоследнее («Явин 4» → «Явине 4»).
function planetForms(name) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  if (!clean || !/^[А-ЯЁA-Z0-9][А-Яа-яЁёA-Za-z0-9 -]{0,40}$/.test(clean)) return [];
  const words = clean.split(' ');
  let idx = words.length - 1;
  if (/^\d+$/.test(words[idx]) && idx > 0) idx--;
  const word = words[idx];
  const out = new Set([clean]);
  const put = variant => { const w = words.slice(); w[idx] = variant; out.add(w.join(' ')); };
  const low = word.toLowerCase();
  const stem = (n) => word.slice(0, word.length - n);
  const hush = /[гкхжшчщ]$/.test(stem(1).toLowerCase());
  const sibil = /[жшчщц]$/.test(stem(1).toLowerCase());
  if (!/[а-яё]$/.test(low)) {
    // латиница и цифры не склоняются
  } else if (/ия$/.test(low)) {
    ['ии', 'ию', 'ией'].forEach(e => put(stem(2) + e));
  } else if (/я$/.test(low)) {
    ['и', 'е', 'ю', 'ей'].forEach(e => put(stem(1) + e));
  } else if (/а$/.test(low)) {
    [hush ? 'и' : 'ы', 'е', 'у', sibil ? 'ей' : 'ой'].forEach(e => put(stem(1) + e));
  } else if (/й$/.test(low)) {
    ['я', 'ю', 'е', 'ем'].forEach(e => put(stem(1) + e));
  } else if (/ь$/.test(low)) {
    ['я', 'ю', 'е', 'ем'].forEach(e => put(stem(1) + e));
  } else if (/[бвгджзклмнпрстфхцчшщ]$/.test(low)) {
    ['а', 'у', 'е', /[жшчщц]$/.test(low) ? 'ем' : 'ом'].forEach(e => put(word + e));
  }
  // о, у, ю, и, э, е на конце — не склоняется (Камино, Набу, Утапау, Лола Сайю).
  // Плюс те же формы ЗАГЛАВНЫМИ: в рубрике «ОБЩЕСТВО | КОРУСАНТ» и в подзаголовках.
  const list = [...out];
  return [...new Set(list.concat(list.map(f => f.toUpperCase())))].filter(f => /^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$/.test(f));
}

const plain = value => String(value ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const cut = (text, limit) => { const chars = [...String(text || '')]; return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…'; };
const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();

const PROMPT = `Ты — картограф ролевого мира «Звёздных войн» (эпоха Войн клонов). Тебе дают новость сайта и список планет, которые уже есть на карте ("known").
Задача — понять, К КАКИМ ПЛАНЕТАМ относится новость.
1. "known": названия планет из списка known, о которых новость, — даже если планета названа не прямо (например «столица Республики» = Корусант, «родина вуки» = Кашиик, «клонировочные комплексы» = Камино). Только если ты уверен. Пиши названия ТОЧНО как в списке known.
2. "new": планеты, системы или луны, которые В ТЕКСТЕ НОВОСТИ НАЗВАНЫ ПРЯМО, но которых НЕТ в списке known. Не придумывай планеты, не бери имена людей, кораблей, городов и организаций.
   Для каждой новой планеты: "name" — как в тексте, в именительном падеже; "type" — один из: urban, desert, ocean, volcano, ice, forest, gas, crystal, dark, swamp, rocky;
   "region" — один из: deep (Глубокое Ядро), core (Центральные Миры), colonies (Колонии), inner (Внутреннее Кольцо), expansion (Регион Экспансии), mid (Среднее Кольцо), outer (Внешнее Кольцо), unknown (Неизведанные Регионы);
   "near" — ближайшая планета из known, если можешь прикинуть по канону или тексту, иначе пусто; "about" — одно короткое предложение о планете по тексту новости.
   Если сведений мало — прикинь правдоподобно по канону «Звёздных войн» и по тексту.
Если новость не о конкретных планетах — верни пустые списки.
Ответ — только JSON: {"known":["…"],"new":[{"name":"…","type":"…","region":"…","near":"…","about":"…"}]}`;

// Проверка ответа ИИ: только знакомые названия, новые — только реально упомянутые в тексте.
function galaxyAnswer(value, job, known) {
  if (!value || typeof value !== 'object') throw Error('AI_INVALID');
  const text = norm([job.title, job.lead, job.text].join(' '));
  const knownByNorm = new Map();
  for (const p of known || []) {
    for (const f of [p.name].concat(p.forms || [])) knownByNorm.set(norm(f), p.name);
  }
  const outKnown = [];
  for (const n of Array.isArray(value.known) ? value.known.slice(0, 6) : []) {
    const hit = knownByNorm.get(norm(plain(n)));
    if (hit && !outKnown.includes(hit)) outKnown.push(hit);
  }
  const outNew = [];
  for (const p of Array.isArray(value.new) ? value.new.slice(0, 4) : []) {
    if (!p || typeof p !== 'object') continue;
    const name = cut(plain(p.name).replace(/[«»"]/g, ''), 40);
    if (!/^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$/.test(name)) continue;
    if (knownByNorm.has(norm(name))) { const k = knownByNorm.get(norm(name)); if (!outKnown.includes(k)) outKnown.push(k); continue; }
    // Защита от выдумок: название (хотя бы его основа) должно встречаться в тексте новости.
    const base = norm(name).split(' ').map(w => w.slice(0, Math.max(3, w.length - 2)));
    if (!base.every(w => new RegExp('(^| )' + w.replace(/[^а-яa-z0-9]/g, '')).test(text))) continue;
    if (outNew.some(x => norm(x.name) === norm(name))) continue;
    const near = knownByNorm.get(norm(plain(p.near))) || '';
    outNew.push({
      name, type: TYPES.includes(p.type) ? p.type : 'rocky', region: REGIONS.includes(p.region) ? p.region : (near ? '' : 'outer'),
      near, about: cut(plain(p.about), 300), forms: planetForms(name)
    });
    if (outNew.length >= 2) break;
  }
  return {known: outKnown, planets: outNew};
}

function createGalaxyHandler({supabaseUrl, serviceKey, workerUrl, workerSecret, freeTierConfirmed, fetch: send = globalThis.fetch}) {
  let worker = '';
  try { const u = new URL(workerUrl); if (u.protocol === 'https:' && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname) && !u.port && !u.username && !u.password) worker = u.origin + '/generate'; } catch (_) {}
  const ready = worker && String(workerSecret || '').length >= 32 && freeTierConfirmed === 'true';
  const rpc = async (action, data) => {
    const response = await send(String(supabaseUrl).replace(/\/$/, '') + '/rest/v1/rpc/voc_galaxy', {
      method: 'POST', headers: {apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_action: action, p_data: data})
    });
    const text = await response.text();
    let value = null; try { value = text ? JSON.parse(text) : null; } catch (_) {}
    if (!response.ok) { const error = new Error(value?.message || ('База ответила ' + response.status)); error.status = response.status; throw error; }
    return value;
  };
  const ask = async (input) => {
    const response = await send(worker, {method: 'POST', redirect: 'error', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + workerSecret},
      body: JSON.stringify({system: PROMPT, prompt: JSON.stringify(input)}), signal: AbortSignal.timeout(90000)});
    if (!response.ok) {
      const error = Error(response.status === 429 ? 'Квота ИИ на сегодня исчерпана или слишком много запросов' : [401, 403, 404].includes(response.status) ? 'Нет доступа к ИИ (проверьте Worker и секреты CLOUDFLARE_AI_*)' : 'ИИ ответил ' + response.status);
      error.retryAfter = response.status === 429 ? 1800 : [401, 403, 404].includes(response.status) ? 3600 : 0; error.stop = Boolean(error.retryAfter);
      throw error;
    }
    const data = await response.json();
    const text = String(data?.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const match = text.match(/\{[\s\S]*\}/);
    try { return JSON.parse(match ? match[0] : text); } catch (_) { throw Error('ИИ вернул не JSON'); }
  };
  const reply = (status, data) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});

  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, {error: 'POST only'});
    let token = '';
    try { token = String((await request.json())?.token || ''); } catch (_) {}
    if (token.length < 32) return reply(401, {error: 'token required'});
    if (!supabaseUrl || !serviceKey) return reply(500, {error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY недоступны'});
    let claim;
    try { claim = await rpc('claim', {token}); }
    catch (error) { return reply(error.status === 400 ? 403 : 502, {error: error.message}); }
    const jobs = Array.isArray(claim?.jobs) ? claim.jobs : [];
    if (!jobs.length) return reply(200, {ok: true, jobs: 0});
    if (!ready) {
      const message = 'ИИ не настроен: нужны секреты CLOUDFLARE_AI_URL, CLOUDFLARE_AI_SECRET и CLOUDFLARE_FREE_TIER_CONFIRMED=true (как у ИИ-редакции)';
      await rpc('note', {token, error: message}).catch(() => {});
      for (const job of jobs) await rpc('done', {token, site: job.site, postId: job.postId, result: 'retry', reason: message, retryAfter: 3600}).catch(() => {});
      return reply(200, {ok: false, error: message});
    }
    const known = Array.isArray(claim.known) ? claim.known : [];
    const names = known.map(p => p.name);
    const results = [];
    for (const job of jobs) {
      const done = data => rpc('done', {token, site: job.site, postId: job.postId, ...data}).then(() => results.push({id: job.postId, ...data}));
      try {
        const answer = galaxyAnswer(await ask({title: plain(job.title), lead: plain(job.lead), text: cut(plain(job.text), 5000), known: names}), job, known);
        await done({result: 'ok', known: answer.known, planets: answer.planets});
      } catch (error) {
        await done({result: error.stop ? 'retry' : 'failed', reason: cut(error.message || String(error), 300), retryAfter: error.retryAfter || 600}).catch(() => {});
        if (error.stop) break;
      }
    }
    return reply(200, {ok: true, results});
  };
}

// Cron calls this with a private token from the database. AI = the same Cloudflare Worker secrets as ai-editor / shadow-ai.
const handler=createGalaxyHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),
 workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED')
});
Deno.serve(handler);
