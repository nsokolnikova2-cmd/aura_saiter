// ИИ карты Галактики (map.html): угадывает планету, только если в новости её нет ни в рубрике, ни в тексте. Новых планет не добавляет. Вставьте ВЕСЬ этот файл в index.ts функции galaxy-ai.
// Собрано из supabase/functions/galaxy-ai (scripts/build-news-bot.py). Не редактируйте вручную.
// Карта Галактики (map.html) ↔ новости сайтов. Edge Function galaxy-ai. Версия 8.
// Планету новости определяет база: сначала строка рубрики («ПОЛИТИКА | КОРУСАНТ»), потом заголовок,
// лид и текст. ИИ зовут, когда планета не нашлась совсем (он выбирает ОДНУ планету из карты, например
// «столица Республики» = Корусант), а у новых публикаций (mode: 'new', после установки версии 4) — ещё и когда
// рубрика не называет известную планету: тогда ИИ может предложить ОДИН новый мир, но только прямо названный
// в самой новости. Выдуманные названия, общие слова и повторы известных планет отбрасываются (здесь и в базе).
// Версия 8: военные сводки (база отбирает их по словам «захват», «освобождение», «флот»…) ИИ читает ещё раз и сообщает,
// какая планета сменила хозяина (Республика, КНС, нейтралы, хатты и пираты) и какой флот пришёл к планете или ушёл.
// Принимаются только планеты карты, прямо названные в новости; изменения база пишет в журнал вместе с заголовком новости.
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
// Досье: те же правила, но абзацы (пустая строка между ними) сохраняются.
const paragraphs = value => String(value ?? '').split(/\n\s*\n/).map(plain).filter(Boolean).slice(0, 6).join('\n\n');
const cut = (text, limit) => { const chars = [...String(text || '')]; return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…'; };
const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();

const PROMPT = `Ты — картограф ролевого мира «Звёздных войн» (эпоха конца Войны клонов). Тебе дают новость сайта и список планет карты ("known").
В новости ни одна планета не названа прямо. Определи, НА КАКОЙ ОДНОЙ ПЛАНЕТЕ из списка known происходят события, если это понятно косвенно
(например «столица Республики», «здание Сената», «Храм джедаев» = Корусант; «родина вуки» = Кашиик; «клонировочные комплексы» = Камино).
Пиши название ТОЧНО как в списке known. Не придумывай новых планет. Если не уверен или новость не про конкретное место — верни пустой список.
Ответ — только JSON: {"known":["…"]}`;

// Новые публикации (mode: 'new'): ИИ может предложить новый мир, если он прямо назван в новости.
const PROMPT_NEW = `Ты — картограф ролевого мира «Звёздных войн» (эпоха конца Войны клонов). Тебе дают новость сайта (рубрика "tag", заголовок, лид, текст)
и список планет карты ("known"). Определи, НА КАКОЙ ОДНОЙ ПЛАНЕТЕ происходят главные события новости.
1. Если это планета из known (даже названная косвенно: «столица Республики», «здание Сената» = Корусант; «родина вуки» = Кашиик) — верни её в "known",
   ТОЧНО как в списке.
2. Найди все прямо названные в новости планеты, луны и звёздные системы, которых нет в known, даже если они упомянуты мимоходом. Верни каждую в "new" (до 12), главный мир первым. Для каждой:
   "name" — в именительном падеже, как в тексте; "type" — один из: urban, desert, ocean, volcano, ice, forest, gas, crystal, dark, swamp, rocky;
   "region" — один из: deep (Глубокое Ядро), core (Центральные Миры), colonies (Колонии), inner (Внутреннее Кольцо), expansion (Регион Экспансии),
   mid (Среднее Кольцо), outer (Внешнее Кольцо), unknown (Неизведанные Регионы);
   "near" — ближайшая планета из known (по канону «Звёздных войн» или по тексту);
   "about" — одно-два коротких предложения: что это за мир (по тексту новости и канону, без событий новости);
   "species" — кто там живёт, коротко (если неизвестно — пусто);
   "lore" — подробное досье мира для экрана планеты: 3–5 предложений о природе, городах, жителях и истории мира
   (по канону «Звёздных войн», если мир известен, иначе — по тексту новости; без событий самой новости, без цифр и игровых данных);
   "side" — чей это мир сейчас: rep (Республика), cis (Конфедерация, КНС, сепаратисты), neutral (нейтральный), hutt (хатты, пираты, преступный мир);
   сначала по самой новости (кто там стоит, кто его захватил или освободил), если в новости не сказано — по канону эпохи Войны клонов;
   если не знаешь — пустая строка.
Если есть "hint" — владелец карты сообщает, что в новости названа планета с таким названием: проверь её в первую очередь.
Рит (Риит) — город на Рилоте, а Рессул-Нова — столица планеты Рессул, не планеты. Не бери имена людей, кораблей, городов, баз, организаций и областей (Внешнее Кольцо, Ядро, Республика, Сенат). Не придумывай названий, которых нет в новости.
Если не уверен или новость не про конкретное место — верни пустые списки.
Ответ — только JSON: {"known":["…"],"new":[{"name":"…","type":"…","region":"…","near":"…","about":"…","species":"…","lore":"…","side":"…"}]}`;

// Версия 8: захваты, освобождения и флоты. Классы кораблей — как в map-fleet.js.
const SHIPS = {
  rep: {venator: 'Венатор', victory: 'Виктория', acclamator: 'Аккламатор', arquitens: 'Арквитенс', pelta: 'Пелта', consular: 'Консульский крейсер',
    laat: 'канонерки LAAT', arc170: 'истребители ARC-170', v19: 'истребители V-19', ywing: 'бомбардировщики Y-wing', eta2: 'перехватчики джедаев'},
  cis: {providence: 'Провиденс', lucrehulk: 'Лукрехалк', subjugator: 'Субъюгатор', recusant: 'Рекьюзант', munificent: 'Мунификант',
    hardcell: 'Хардселл', c9979: 'десантные C-9979', vulture: 'дроиды-истребители «Стервятник»', tri: 'дроиды-истребители «Три»', hyena: 'бомбардировщики «Гиена»'}
};
const SIDES = ['rep', 'cis', 'neutral', 'hutt'];
const PROMPT_WAR = `Ты — штабной картограф ролевого мира «Звёздных войн» (Война клонов). Тебе дают новость сайта (\"source\" — чей это сайт),
список планет карты (\"known\") и классы кораблей (\"ships\").
1. \"control\": планеты, где сейчас явно продолжаются бои ВАР и КНС, либо которые по новости ТОЧНО СМЕНИЛИ хозяина: захвачены, освобождены, сдались, перешли на другую сторону, объявили нейтралитет,
   оказались под властью хаттов или пиратов. \"side\" — новый хозяин: rep (Республика), cis (КНС, Конфедерация, сепаратисты, дроиды),
   neutral (нейтральный мир), hutt (хатты, пираты, преступные синдикаты), contested (идёт сражение ВАР / клонов Республики с войсками КНС / дроидами, исход ещё не установлен). \"why\" — коротко, по новости.
   contested НЕ означает победу, захват или нейтралитет; не ставь его из-за простого прибытия обоих флотов, угрозы, учений или прошлой битвы.
   Если новость ясно сообщает о завершении боёв и о том, кто контролирует планету, укажи победившую сторону; если контроль неясен, не меняй его.
2. \"fleets\": флоты, которые по новости ПРИБЫЛИ к планете (\"action\":\"arrive\") или УШЛИ, отступили, разбиты у планеты (\"action\":\"leave\").
   \"side\" — rep или cis; \"name\" — название флота, если оно есть в новости; \"ships\" — [[класс, количество]] только из списка ships
   и только если корабли названы в новости (количество — как в новости, иначе 1).
Бери только текущие или свершившиеся события, прямо описанные в новости. Для contested нужны текущие незавершённые бои обеих сторон; угрозы, планы, слухи, прошлые войны и сравнения не считаются.
Планету пиши ТОЧНО как в списке known; она должна быть названа в новости. Ничего не придумывай. Нет таких событий — пустые списки.
Ответ — только JSON: {\"control\":[{\"planet\":\"…\",\"side\":\"…\",\"why\":\"…\"}],\"fleets\":[{\"planet\":\"…\",\"side\":\"…\",\"action\":\"…\",\"name\":\"…\",\"ships\":[[\"…\",1]]}]}`;

// Проверка военной сводки: только планеты карты, названные в самой новости; стороны и классы кораблей — из списка.
function warAnswer(value, job, known) {
  if (!value || typeof value !== 'object') throw Error('AI_INVALID');
  const byNorm = new Map();
  for (const p of known || []) for (const f of [p.name].concat(p.forms || [])) byNorm.set(norm(f), p);
  const text = ' ' + norm([job?.title, job?.lead, job?.text].join(' ')) + ' ';
  const planet = name => {
    const p = byNorm.get(norm(plain(name)));
    return p && [p.name].concat(p.forms || []).some(f => text.includes(' ' + norm(f) + ' ')) ? p.name : '';
  };
  const out = {control: [], fleets: []};
  const seen = new Set();
  for (const c of Array.isArray(value.control) ? value.control.slice(0, 4) : []) {
    if (!c || typeof c !== 'object' || !(SIDES.includes(c.side) || c.side === 'contested')) continue;
    // Evidence gate in addition to the model: both factions and fighting must appear
    // in the article. The model still decides whether the battle is current and unresolved.
    if (c.side === 'contested' && !(/(?:(?:^| )бо(?:й|и|я|ю|ев)|битв|сражени|штурм|атак|наступлен|оборон|вторжени)/.test(text)
      && /(?:республик|(?:^| )вар(?: |$)|клон|джеда)/.test(text)
      && /(?:кнс|конфедерац|сепарат|дроид)/.test(text))) continue;
    const name = planet(c.planet);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.control.push({planet: name, side: c.side, why: cut(plain(c.why), 200)});
  }
  for (const f of Array.isArray(value.fleets) ? value.fleets.slice(0, 4) : []) {
    if (!f || typeof f !== 'object' || !['rep', 'cis'].includes(f.side) || !['arrive', 'leave'].includes(f.action)) continue;
    const name = planet(f.planet);
    if (!name) continue;
    const ships = [];
    for (const row of Array.isArray(f.ships) ? f.ships.slice(0, 16) : []) {
      const id = Array.isArray(row) ? String(row[0] || '') : String(row || '');
      const n = Array.isArray(row) ? Math.round(Number(row[1]) || 1) : 1;
      if (SHIPS[f.side][id] && !ships.some(s => s[0] === id)) ships.push([id, Math.min(Math.max(n, 1), 999)]);
    }
    out.fleets.push({planet: name, side: f.side, action: f.action, name: cut(plain(f.name), 60), ships});
  }
  return out;
}

// Общие слова — не планеты.
const NOT_PLANETS = new Set(['республика', 'галактическая республика', 'конфедерация', 'кнс', 'галактика', 'сенат', 'ядро', 'кольцо',
  'внешнее кольцо', 'среднее кольцо', 'внутреннее кольцо', 'глубокое ядро', 'центральные миры', 'колонии', 'неизведанные регионы',
  'регион экспансии', 'фронт', 'орден', 'орден джедаев', 'империя', 'флот', 'армия', 'голонет', 'холонет', 'столица', 'система', 'планета', 'рит', 'риит']);

// Проверка ответа ИИ: одна планета из списка карты; новый мир — только у новых публикаций и только если он
// прямо назван в новости (рубрика, заголовок, лид или текст) в одной из падежных форм.
function galaxyAnswer(value, job, known) {
  if (!value || typeof value !== 'object') throw Error('AI_INVALID');
  const knownByNorm = new Map();
  for (const p of known || []) {
    for (const f of [p.name].concat(p.forms || [])) knownByNorm.set(norm(f), p.name);
  }
  const out = {known: [], planets: []};
  for (const n of Array.isArray(value.known) ? value.known.slice(0, 3) : []) {
    const hit = knownByNorm.get(norm(plain(n)));
    if (hit) { out.known = [hit]; break; }
  }
  if (job?.mode !== 'new') return out;
  const text = ' ' + norm([job.tag, job.title, job.lead, job.text].join(' ')) + ' ';
  for (const p of Array.isArray(value.new) ? value.new.slice(0, 12) : []) {
    if (!p || typeof p !== 'object') continue;
    const name = cut(plain(p.name).replace(/[«»"]/g, ''), 40);
    if (!/^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$/.test(name) || NOT_PLANETS.has(norm(name))) continue;
    if (knownByNorm.has(norm(name))) { if (!out.known.length) out.known = [knownByNorm.get(norm(name))]; continue; }
    const forms = planetForms(name);
    // Защита от выдумок: название должно стоять в новости отдельным словом.
    if (!forms.some(f => text.includes(' ' + norm(f) + ' '))) continue;
    if (out.planets.some(q => norm(q.name) === norm(name))) continue;
    const near = knownByNorm.get(norm(plain(p.near))) || '';
    out.planets.push({
      name, type: TYPES.includes(p.type) ? p.type : 'rocky', region: REGIONS.includes(p.region) ? p.region : '',
      near, about: cut(plain(p.about), 300), species: cut(plain(p.species), 60), lore: cut(paragraphs(p.lore), 1200), forms,
      side: SIDES.includes(p.side) ? p.side : ''
    });
  }
  return out;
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
  const ask = async (input, system = PROMPT) => {
    const response = await send(worker, {method: 'POST', redirect: 'error', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + workerSecret},
      body: JSON.stringify({system, prompt: JSON.stringify(input)}), signal: AbortSignal.timeout(90000)});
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
    const war = Array.isArray(claim?.war) ? claim.war : [];
    if (!jobs.length && !war.length) return reply(200, {ok: true, jobs: 0});
    if (!ready) {
      const message = 'ИИ не настроен: нужны секреты CLOUDFLARE_AI_URL, CLOUDFLARE_AI_SECRET и CLOUDFLARE_FREE_TIER_CONFIRMED=true (как у ИИ-редакции)';
      await rpc('note', {token, error: message}).catch(() => {});
      for (const job of jobs) await rpc('done', {token, site: job.site, postId: job.postId, result: 'retry', reason: message, retryAfter: 3600}).catch(() => {});
      for (const job of war) await rpc('war', {token, site: job.site, postId: job.postId, result: 'retry', reason: message, retryAfter: 3600}).catch(() => {});
      return reply(200, {ok: false, error: message});
    }
    const known = Array.isArray(claim.known) ? claim.known : [];
    const names = known.map(p => p.name);
    const results = [];
    let stopped = false;
    for (const job of jobs) {
      const done = data => rpc('done', {token, site: job.site, postId: job.postId, ...data}).then(() => results.push({id: job.postId, ...data}));
      try {
        // Не теряем найденные миры при суточном лимите: база сохранила остаток, повторный вызов ИИ не нужен.
        if (Array.isArray(job.pending) && job.pending.length) {
          await done({result: 'ok', known: [], planets: job.pending});
          continue;
        }
        const fresh = job.mode === 'new';
        const input = {title: plain(job.title), lead: plain(job.lead), text: cut(plain(job.text), 5000), known: names};
        if (fresh) input.tag = plain(job.tag);
        if (fresh && job.hint) input.hint = cut(plain(job.hint), 40);
        const answer = galaxyAnswer(await ask(input, fresh ? PROMPT_NEW : PROMPT), job, known);
        await done({result: 'ok', known: answer.known, planets: answer.planets});
      } catch (error) {
        await done({result: error.stop ? 'retry' : 'failed', reason: cut(error.message || String(error), 300), retryAfter: error.retryAfter || 600}).catch(() => {});
        if (error.stop) { stopped = true; break; }
      }
    }
    // Версия 8: военные сводки — кто захватил или освободил планету, какой флот пришёл или ушёл.
    const ships = {rep: Object.keys(SHIPS.rep), cis: Object.keys(SHIPS.cis)};
    for (const job of war) {
      const send = data => rpc('war', {token, site: job.site, postId: job.postId, ...data});
      if (stopped) { await send({result: 'retry', reason: 'ИИ занят', retryAfter: 1800}).catch(() => {}); continue; }
      try {
        const input = {source: job.site === 'cis' ? 'Вестник Независимых Систем (КНС)' : 'Голос Корусанта (Республика)',
          title: plain(job.title), lead: plain(job.lead), text: cut(plain(job.text), 5000), known: names, ships};
        const answer = warAnswer(await ask(input, PROMPT_WAR), job, known);
        await send({result: 'ok', control: answer.control, fleets: answer.fleets});
        results.push({id: job.postId, war: answer});
      } catch (error) {
        await send({result: error.stop ? 'retry' : 'failed', reason: cut(error.message || String(error), 300), retryAfter: error.retryAfter || 600}).catch(() => {});
        if (error.stop) stopped = true;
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
