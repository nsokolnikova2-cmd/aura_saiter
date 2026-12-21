// Боевые вылеты из Discord → черновики новостей. Бот только читает два канала. Вставьте ВЕСЬ этот файл в index.ts функции bv-reader.
// Собрано из supabase/functions/bv-reader (scripts/build-news-bot.py). Не редактируйте вручную.
// Боевые вылеты (БВ) из Discord → черновики новостей. Edge Function bv-reader. Версия 1.
// Бот ТОЛЬКО ЧИТАЕТ два канала Discord (REST API, без вебхуков и без постоянного подключения):
//   • «инфа о БВ» (#ивент_мероприятия) — сводка перед вылетом: операция, планета, обстановка, задачи;
//   • «итоги БВ» (#вылеты) — итог по пунктам [1]…[10]: дата и номер, операция, кто вёл, … итог, потери, планета.
// По каждому новому итогу ИИ пишет ЧЕРНОВИК: для «Голоса Корусанта» (в ИИ-редакцию) и версию для «Вестника КНС».
// Сам бот ничего не пишет в Discord, никого не пингует, ничего не публикует — публикует редактор.
// Ключ бота — секрет DISCORD_BOT_TOKEN в Supabase. ИИ — тот же Cloudflare Worker, что у ИИ-редакции.
// Без ИИ черновик собирается по шаблону из пунктов итога — тест работает и без ИИ.
// Без зависимостей: этот же код собирается в cloud/bv-reader.ts для вставки в редактор Supabase.

const FIELDS = {
  1: 'Дата и номер вылета',
  2: 'Операция',
  3: 'Кто проводил (подразделение | звание | позывной)',
  4: 'Командование',
  5: 'Участники',
  6: 'Противник / третьи силы',
  7: 'Итог',
  8: 'Потери',
  9: 'Планета',
  10: 'Примечание'
};

const cut = (text, limit) => { const chars = [...String(text || '')]; return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…'; };
const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();
const empty = v => !v || /^[-–—\s.]*$/.test(v);

// Текст сообщения Discord без разметки, упоминаний, эмодзи и ссылок. Строки сохраняются.
function cleanDiscord(text) {
  return String(text || '')
    .replace(/<a?:[A-Za-z0-9_~]+:\d+>/g, '')          // свои эмодзи сервера
    .replace(/<(@[!&]?|#)\d+>/g, '')                  // упоминания людей, ролей, каналов
    .replace(/<t:\d+(:[a-zA-Z])?>/g, '')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/@(everyone|here)/g, '')
    .replace(/\|\|/g, '')
    .replace(/(\*\*|__|~~|`{1,3})/g, '')
    .replace(/^\s*#{1,3}\s+/gm, '')
    .replace(/^\s*>+\s?/gm, '')
    .replace(/^-#\s*/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Весь текст сообщения: сам текст плюс встроенные карточки (embed), если сводку постит бот.
function messageText(message) {
  const parts = [String(message?.content || '')];
  for (const e of Array.isArray(message?.embeds) ? message.embeds : []) {
    if (e?.title) parts.push(String(e.title));
    if (e?.description) parts.push(String(e.description));
    for (const f of Array.isArray(e?.fields) ? e.fields : []) parts.push(String(f?.name || '') + '\n' + String(f?.value || ''));
  }
  return parts.filter(Boolean).join('\n');
}

// Итог вылета: строки «[1] …» или «1. …». Нужны хотя бы операция и итог (пункты 2 и 7).
function parseResult(text) {
  const fields = {};
  for (const line of cleanDiscord(text).split('\n')) {
    const m = line.match(/^\s*(?:\[(\d{1,2})\]|(\d{1,2})[.)])\s*(.*)$/);
    if (!m) continue;
    const n = Number(m[1] || m[2]);
    if (n >= 1 && n <= 10 && !(n in fields)) fields[n] = m[3].trim();
  }
  if (Object.keys(fields).length < 6 || empty(fields[2]) || empty(fields[7])) return null;
  const head = fields[1] || '';
  const date = (head.match(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/) || [''])[0];
  const number = ((head.match(/(?:№|No|N)\s*\.?\s*(\d{1,5})/i) || head.match(/\|\s*(\d{1,5})\s*$/) || [])[1]) || '';
  const out = {date, number, operation: fields[2], result: fields[7], planet: empty(fields[9]) ? '' : fields[9], fields: {}};
  for (const [n, v] of Object.entries(fields)) if (!empty(v)) out.fields[n] = cut(v, 300);
  return out;
}

// Сводка перед вылетом: «[ОПЕРАЦИЯ: "Меж двух огней"]», «Планета: Йотх | Внешнее кольцо | …».
// Строки вне ролевой игры ([NRP], проводящий, карта, пинги) выбрасываются.
function parseBriefing(text) {
  const clean = cleanDiscord(text);
  const op = clean.match(/ОПЕРАЦИЯ\s*[:\-–]?\s*["«“„']?\s*([^"»”\]\n]{2,80})/i);
  const planet = clean.match(/Планета\s*[:\-–]\s*([^|\n]{2,40})/i);
  if (!op && !planet) return null;
  const body = clean.split('\n')
    .filter(line => !/\bN?RP\]|^\s*\[?NRP|Проводящ|Карта\s*:|Пинг|steamcommunity|Приложены|брифинг|RISE OF THE REPUBLIC/i.test(line))
    .filter(line => !/^[\s=━─_*-]{3,}$/.test(line))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return {operation: op ? op[1].trim().replace(/[\s"»”]+$/, '') : '', planet: planet ? planet[1].trim() : '', text: cut(body, 3500)};
}

// Сводка к итогу: то же название операции (раньше итога, не старше 21 дня), иначе та же планета (не старше 7 дней).
function matchBriefing(result, briefings) {
  const at = Number(result.at) || Date.now();
  const list = (briefings || []).filter(b => Number(b.at) <= at + 600e3 && Number(b.at) >= at - 21 * 864e5)
    .map(b => ({...b, parsed: b.parsed || parseBriefing(b.content)})).filter(b => b.parsed)
    .sort((a, b) => Number(b.at) - Number(a.at));
  const op = norm(result.parsed.operation);
  const byName = op && list.find(b => { const name = norm(b.parsed.operation); return name && (name === op || name.includes(op) || op.includes(name)); });
  if (byName) return byName;
  const planet = norm(result.parsed.planet).split(' ')[0];
  return (planet && list.find(b => Number(b.at) >= at - 7 * 864e5 && norm(b.parsed.planet).split(' ')[0] === planet)) || null;
}

const won = r => /побед|успех|выполн/i.test(r) && !/не\s*выполн|провал|пораж/i.test(r);
const lost = r => /пораж|провал|не\s*выполн|отступ/i.test(r);

// Черновик без ИИ — только факты из пунктов итога.
function templateDraft(job) {
  const p = job.parsed, f = p.fields, planet = p.planet || (job.briefing?.planet || '').split('|')[0].trim();
  const where = planet ? ' на планете ' + planet : '';
  const outcome = won(p.result) ? 'победой Республики' : lost(p.result) ? 'неудачей' : 'итогом «' + p.result + '»';
  const title = cut('Операция «' + p.operation + '»' + where + ' завершилась ' + outcome, 170);
  const lead = cut((p.date ? p.date + ' ' : '') + 'силы Великой армии Республики провели операцию «' + p.operation + '»' + where + '. Итог: ' + p.result.toLowerCase() + '.', 700);
  const paras = [];
  if (f[3]) paras.push('Операцию проводили: ' + f[3] + '.');
  if (f[4]) paras.push('Командование: ' + f[4] + '.');
  if (f[5]) paras.push('В вылете участвовали: ' + f[5] + '.');
  if (f[6]) paras.push('Противник и третьи силы: ' + f[6] + '.');
  if (f[8]) paras.push('Потери: ' + f[8].toLowerCase() + '.');
  if (job.briefing?.text) {
    const s = job.briefing.text.match(/СИТУАЦИОННЫЙ ОБЗОР[^\n]*\n+([^\n]{20,})/i);
    if (s) paras.push(cut(s[1], 900));
  }
  if (f[10]) paras.push(f[10]);
  if (!paras.length) paras.push('Подробности операции уточняются.');
  const cisTitle = cut(won(p.result) ? 'Республика снова трубит о «победе»' + where : 'Провал Республики' + where, 170);
  const cisLead = cut('Голонет Республики называет операцию «' + p.operation + '» ' + (won(p.result) ? 'успехом, но о цене этой «победы» молчит.' : 'рядовым эпизодом. Свободные системы знают правду.'), 700);
  const cisBody = [won(p.result) ? 'Пропаганда Корусанта снова выдаёт желаемое за действительное.' : 'Солдаты-клоны вновь отступили перед силами свободных систем.',
    f[8] ? 'Даже по их собственным сводкам потери — ' + f[8].toLowerCase() + '.' : 'О потерях Республика предпочитает не говорить.'].join('\n\n');
  return {voc: {title, lead, paragraphs: paras.slice(0, 8)}, cis: {title: cisTitle, lead: cisLead, body: cisBody}, method: 'template'};
}

const PROMPT = `Ты — редакция двух голоновостных изданий ролевого мира «Звёздных войн» (эпоха Войны клонов).
Тебе дают итог боевого вылета (пункты) и, если есть, сводку перед вылетом. Напиши ДВЕ новости об ЭТОМ событии.
1) "voc" — «Голос Корусанта», официальное издание Республики: заголовок, лид (1–2 предложения) и 3–5 абзацев.
   Тон — военная сводка Республики, уважительно к солдатам и командирам.
2) "cis" — «Вестник Независимых Систем», пропаганда Конфедерации о ТОМ ЖЕ событии: заголовок, лид и 2–3 абзаца в "body"
   (абзацы разделяй пустой строкой). Если Республика победила — ставь под сомнение цену и честность «победы»;
   если проиграла — подавай как успех свободных систем.
Правила:
• Только факты из данных: операция, планета, кто проводил, командиры, участники, противник, итог, потери. Ничего не выдумывай:
  ни чисел потерь, ни имён, ни событий, которых нет в данных. Неизвестное просто не упоминай.
• Позывные, подразделения и звания пиши как в данных (Guard, Ghost, Army, SLT, Mar…), можно пояснить: «отряд Ghost».
• Никогда не упоминай Discord, сервер, игроков, ивент, РП/NRP, брифинг, пинги, «проводящего», карту, скриншоты.
• Пиши по-русски, грамотно, прошедшим временем. Название планеты — как в данных, склоняй по-русски.
Ответ — только JSON: {"voc":{"title":"…","lead":"…","paragraphs":["…","…"]},"cis":{"title":"…","lead":"…","body":"…"}}`;

const text = (v, min, max) => { const s = String(v ?? '').replace(/<[^>]*>/g, '').replace(/\s+\n/g, '\n').trim(); return [...s].length >= min ? cut(s, max) : ''; };

// Проверка ответа ИИ; негодная часть заменяется шаблоном.
function bvAnswer(value, job) {
  const base = templateDraft(job);
  const out = {voc: base.voc, cis: base.cis, method: 'template'};
  const v = value?.voc, c = value?.cis;
  const paras = Array.isArray(v?.paragraphs) ? v.paragraphs.map(p => text(p, 1, 2400)).filter(Boolean).slice(0, 10) : [];
  if (text(v?.title, 3, 170) && text(v?.lead, 5, 780) && paras.length) { out.voc = {title: text(v.title, 3, 170), lead: text(v.lead, 5, 780), paragraphs: paras}; out.method = 'ai'; }
  if (text(c?.title, 3, 170) && text(c?.lead, 1, 780) && text(c?.body, 1, 6000)) { out.cis = {title: text(c.title, 3, 170), lead: text(c.lead, 1, 780), body: text(c.body, 1, 6000)}; out.method = 'ai'; }
  const banned = /discord|дискорд|\bnrp\b|\bрп\b|ивент|игрок|брифинг|сервер/i;
  if (banned.test(JSON.stringify(out.voc))) out.voc = base.voc;
  if (banned.test(JSON.stringify(out.cis))) out.cis = base.cis;
  return out;
}

function createBvHandler({supabaseUrl, serviceKey, botToken, workerUrl, workerSecret, freeTierConfirmed, fetch: send = globalThis.fetch}) {
  let worker = '';
  try { const u = new URL(workerUrl); if (u.protocol === 'https:' && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname) && !u.port && !u.username && !u.password) worker = u.origin + '/generate'; } catch (_) {}
  const aiReady = worker && String(workerSecret || '').length >= 32 && freeTierConfirmed === 'true';
  const rpc = async (action, data) => {
    const response = await send(String(supabaseUrl).replace(/\/$/, '') + '/rest/v1/rpc/voc_bv', {
      method: 'POST', headers: {apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_action: action, p_data: data})
    });
    const body = await response.text();
    let value = null; try { value = body ? JSON.parse(body) : null; } catch (_) {}
    if (!response.ok) { const error = new Error(value?.message || ('База ответила ' + response.status)); error.status = response.status; throw error; }
    return value;
  };
  // Последние сообщения канала. Только чтение (GET). Ошибки — понятным языком.
  const readChannel = async (channel) => {
    const response = await send('https://discord.com/api/v10/channels/' + channel + '/messages?limit=30', {
      method: 'GET', headers: {Authorization: 'Bot ' + botToken, 'User-Agent': 'DiscordBot (https://voice-of-coruscant.github.io, 1)'}
    });
    const body = await response.text();
    let value = null; try { value = body ? JSON.parse(body) : null; } catch (_) {}
    if (response.ok && Array.isArray(value)) return value;
    const code = value?.code;
    const error = new Error(response.status === 401 ? 'Discord не принял ключ бота: проверьте секрет DISCORD_BOT_TOKEN (Reset Token → вставить заново)'
      : code === 50001 || response.status === 403 ? 'У бота нет доступа к каналу ' + channel + ': добавьте бота на сервер и разрешите «Просмотр канала» и «Читать историю сообщений»'
      : code === 10003 || response.status === 404 ? 'Канал ' + channel + ' не найден: проверьте ID канала'
      : response.status === 429 ? 'Discord просит подождать' : 'Discord ответил ' + response.status);
    error.stop = response.status === 401;
    throw error;
  };
  const ask = async (input) => {
    const response = await send(worker, {method: 'POST', redirect: 'error', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + workerSecret},
      body: JSON.stringify({system: PROMPT, prompt: JSON.stringify(input)}), signal: AbortSignal.timeout(90000)});
    if (!response.ok) {
      const error = Error(response.status === 429 ? 'Квота ИИ на сегодня исчерпана или слишком много запросов' : 'ИИ ответил ' + response.status);
      error.retryAfter = response.status === 429 ? 1800 : 600;
      throw error;
    }
    const data = await response.json();
    const raw = String(data?.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const match = raw.match(/\{[\s\S]*\}/);
    try { return JSON.parse(match ? match[0] : raw); } catch (_) { throw Error('ИИ вернул не JSON'); }
  };
  const reply = (status, data) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});
  const pack = (m, kind) => ({id: String(m.id), kind, content: cut(messageText(m), 6000), author: cut(m.author?.global_name || m.author?.username || '', 80),
    at: Date.parse(m.timestamp) || Date.now(), edited: m.edited_timestamp ? Date.parse(m.edited_timestamp) : null});

  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, {error: 'POST only'});
    let token = '';
    try { token = String((await request.json())?.token || ''); } catch (_) {}
    if (token.length < 32) return reply(401, {error: 'token required'});
    if (!supabaseUrl || !serviceKey) return reply(500, {error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY недоступны'});
    let claim;
    try { claim = await rpc('claim', {token}); }
    catch (error) { return reply(error.status === 400 ? 403 : 502, {error: error.message}); }
    if (!claim?.enabled) return reply(200, {ok: true, skipped: 'off'});
    if (String(botToken || '').length < 50) {
      const message = 'Нет ключа бота: добавьте секрет DISCORD_BOT_TOKEN в Supabase → Edge Functions → Secrets';
      await rpc('note', {token, error: message}).catch(() => {});
      return reply(200, {ok: false, error: message});
    }
    // 1. Читаем оба канала и отдаём сообщения базе (она сама решает, что новое).
    const messages = [];
    const errors = [];
    for (const [kind, channel] of [['briefing', claim.briefingChannel], ['result', claim.resultChannel]]) {
      if (!/^\d{15,25}$/.test(String(channel || ''))) continue;
      try {
        const list = await readChannel(channel);
        const packed = list.filter(m => !m.author?.bot || kind === 'briefing').map(m => pack(m, kind));
        if (list.length && packed.every(m => !m.content.trim()))
          errors.push('Discord отдаёт сообщения без текста: включите у бота «Message Content Intent» (Developer Portal → Bot)');
        messages.push(...packed.filter(m => m.content.trim()));
      } catch (error) {
        errors.push(error.message);
        if (error.stop) break;
      }
    }
    for (const m of messages) {
      if (m.kind === 'result') { const parsed = parseResult(m.content); if (parsed) m.parsed = parsed; else m.kind = 'other'; }
      else { const parsed = parseBriefing(m.content); if (parsed) m.parsed = parsed; else m.kind = 'other'; }
    }
    let ingest;
    try { ingest = await rpc('ingest', {token, messages: messages.filter(m => m.kind !== 'other'), error: errors.join(' · ')}); }
    catch (error) { return reply(502, {error: error.message}); }
    // 2. Пишем черновики по новым итогам.
    const jobs = Array.isArray(ingest?.jobs) ? ingest.jobs : [];
    const briefings = Array.isArray(ingest?.briefings) ? ingest.briefings : [];
    const results = [];
    for (const job of jobs) {
      const full = {...job, parsed: job.parsed || parseResult(job.content)};
      if (!full.parsed) { await rpc('done', {token, id: job.id, result: 'skipped', reason: 'не похоже на итог вылета'}).catch(() => {}); continue; }
      const brief = matchBriefing(full, briefings);
      full.briefing = brief ? {id: brief.id, ...brief.parsed} : null;
      let draft;
      try {
        if (!aiReady) draft = templateDraft(full);
        else {
          const input = {итог: Object.fromEntries(Object.entries(full.parsed.fields).map(([n, v]) => [FIELDS[n] || n, v])),
            сводка_перед_вылетом: full.briefing ? cut(full.briefing.text, 3000) : 'нет'};
          draft = bvAnswer(await ask(input), full);
        }
        await rpc('done', {token, id: job.id, result: 'ok', briefingId: full.briefing?.id || null, method: draft.method,
          planet: full.parsed.planet || (full.briefing?.planet || '').split('|')[0].trim(), operation: full.parsed.operation, number: full.parsed.number,
          voc: draft.voc, cis: draft.cis});
        results.push({id: job.id, method: draft.method});
      } catch (error) {
        await rpc('done', {token, id: job.id, result: 'retry', reason: cut(error.message || String(error), 300), retryAfter: error.retryAfter || 600}).catch(() => {});
        results.push({id: job.id, error: error.message});
        if (error.retryAfter >= 1800) break;
      }
    }
    return reply(200, {ok: !errors.length, read: messages.length, results, errors});
  };
}

// Cron calls this with a private token from the database. Discord: read-only bot token (secret DISCORD_BOT_TOKEN).
// AI = the same Cloudflare Worker secrets as ai-editor / shadow-ai / galaxy-ai (optional: without them — template drafts).
const handler=createBvHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 botToken:Deno.env.get('DISCORD_BOT_TOKEN'),
 workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),
 workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED')
});
Deno.serve(handler);
