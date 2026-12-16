// ИИ-перехват «Перехваченные данные». Вставьте ВЕСЬ этот файл в index.ts функции shadow-ai.
// Собрано из supabase/functions/shadow-ai (scripts/build-news-bot.py). Не редактируйте вручную.
// ИИ-перехват для теневой страницы «Перехваченные данные»: новая публикация «Голоса Корусанта»
// → проверка темы → ИИ переписывает в пользу КНС → публикация (фото остаётся от оригинала).
// ИИ — тот же Cloudflare Worker, что у ИИ-редакции (секреты CLOUDFLARE_AI_URL / CLOUDFLARE_AI_SECRET).
// Без зависимостей: этот же код собирается в cloud/shadow-ai.ts для вставки в редактор Supabase.
const PROMPT = `Ты — служба пропаганды Конфедерации Независимых Систем (КНС) в ролевой игре по «Звёздным войнам» (эпоха Войн клонов).
Ты перехватил передачу официального республиканского канала «Голос Корусанта» и переписываешь её для теневого канала КНС «Перехваченные данные».

1. Сначала реши, связана ли новость с войной, армией, флотом, боями, политикой, Сенатом, Канцлером, властью, мятежами, беженцами или последствиями войны.
   Культура, спорт, быт, искусство, наука, мода, погода — НЕ связаны: ответь {"related":false,"reason":"кратко почему"}.
2. Если связана — перепиши новость ЗЛО и язвительно, как пропаганда КНС:
   • издевайся над поражениями Республики: позор, бегство, провал; высмеивай ложь и «бодрые» формулировки республиканских СМИ;
   • успехи Республики подавай как показуху и пропаганду, победу, купленную кровью клонов, скрытую цену и тёмные мотивы Сената и Канцлера;
   • Конфедерацию прославляй: стойкость, превосходство, правота; клонов и простых граждан Республики показывай жертвами решений Сената;
   • пиши коротко и хлёстко: риторические вопросы, сарказм, презрение к «республиканской машине лжи»;
   • СОХРАНЯЙ факты оригинала: места, имена, события и их итог. НЕ выдумывай новых потерь, чисел, имён, цитат и событий;
   • без мата, без оскорблений реальных людей и народов, без призывов к насилию в реальном мире — это только игра.
3. Заголовок — до 120 знаков, броский; лид — 1–2 предложения; текст — 3–5 абзацев.
4. Рубрика: "win" — победа или успех КНС; "shame" — позор, провал или ложь Республики; "tx" — перехваченная передача, разоблачение.
Ответ — только JSON: {"related":true,"rubric":"…","title":"…","lead":"…","paragraphs":["…","…"]}`;
const FORCE_NOTE = '\nТеневой редактор сам выбрал эту новость: считай её связанной и перепиши в любом случае (related = true).';

const TOPICS = {
  war: {name: 'война и армия', sections: ['army'], labels: /АРМИ|ВОЙН|ФРОНТ|ФЛОТ/, re: /арми|войн|(?:^|[^а-яё])фронт|операци|бригад|флот|битв|осад|штурм|отступ|клон|солдат|ветеран|оборон|сепаратист|конфедерац|кнс|сад(?:$|[^а-яё])|вар(?:$|[^а-яё])|джед|генерал|адмирал|крейсер|венатор|плен/i},
  politics: {name: 'политика и власть', sections: ['politics'], labels: /ПОЛИТИК|СЕНАТ/, re: /сенат|канцлер|губернатор|мятеж|присоедин|конфликт|политик|выбор|правительств|закон|санкци|протест|митинг|переворот/i},
  aftermath: {name: 'беженцы и последствия войны', sections: [], labels: /^$/, re: /беженц|эвакуац|госпитал|раненых|разрушен|блокад|голод|гуманитар/i}
};
const plain = value => String(value ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const cut = (text, limit) => { const chars = [...String(text || '')]; return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…'; };

// Дешёвый предфильтр без ИИ: экономит бесплатную квоту — к ИИ уходят только подходящие новости.
function prefilter(article, label, topics) {
  const on = Object.entries(TOPICS).filter(([id]) => (topics || []).includes(id));
  if (!on.length) return {related: false, reason: 'все темы ИИ-перехвата выключены'};
  if (/КРИМИНАЛ/.test(label || '')) return {related: false, reason: 'криминал — не война и не политика'};
  for (const [, t] of on) if (t.sections.includes(article.sectionId) || t.labels.test(label || '')) return {related: true, topic: t.name};
  const text = plain(article.title) + ' ' + plain(article.lead) + ' ' + plain((article.paragraphs || []).slice(0, 2).join(' '));
  for (const [, t] of on) if (t.re.test(text)) return {related: true, topic: t.name};
  return {related: false, reason: 'не про войну и политику (' + String(label || 'другое').toLowerCase() + ')'};
}

// Проверка ответа ИИ: только ожидаемые поля и разумные длины.
function shadowPost(value) {
  if (!value || typeof value !== 'object') throw Error('AI_INVALID');
  if (value.related === false) return {related: false, reason: cut(plain(value.reason) || 'ИИ: не по теме', 200)};
  const paragraphs = (Array.isArray(value.paragraphs) ? value.paragraphs : String(value.body || value.text || '').split(/\n\s*\n/))
    .map(p => plain(p)).filter(Boolean).slice(0, 8).map(p => cut(p, 1500));
  const title = cut(plain(value.title).replace(/^#+\s*/, '').replace(/^["«]|["»]$/g, ''), 160);
  const lead = cut(plain(value.lead), 600);
  if ([...title].length < 5 || !paragraphs.length) throw Error('AI_INVALID');
  return {related: true, post: {rubric: ['win', 'shame', 'tx'].includes(value.rubric) ? value.rubric : 'shame', title, lead, body: paragraphs.join('\n\n')}};
}

function createShadowHandler({supabaseUrl, serviceKey, workerUrl, workerSecret, freeTierConfirmed, fetch: send = globalThis.fetch}) {
  let worker = '';
  try { const u = new URL(workerUrl); if (u.protocol === 'https:' && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname) && !u.port && !u.username && !u.password) worker = u.origin + '/generate'; } catch (_) {}
  const ready = worker && String(workerSecret || '').length >= 32 && freeTierConfirmed === 'true';
  const rpc = async (action, data) => {
    const response = await send(String(supabaseUrl).replace(/\/$/, '') + '/rest/v1/rpc/voc_shadow', {
      method: 'POST', headers: {apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_action: action, p_data: data})
    });
    const text = await response.text();
    let value = null; try { value = text ? JSON.parse(text) : null; } catch (_) {}
    if (!response.ok) { const error = new Error(value?.message || ('База ответила ' + response.status)); error.status = response.status; throw error; }
    return value;
  };
  const ask = async (job) => {
    const article = job.article;
    const input = {title: plain(article.title), lead: plain(article.lead), label: job.label || '',
      text: cut((article.paragraphs || []).map(plain).filter(Boolean).join('\n\n'), 6000)};
    const response = await send(worker, {method: 'POST', redirect: 'error', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + workerSecret},
      body: JSON.stringify({system: PROMPT + (job.force ? FORCE_NOTE : ''), prompt: JSON.stringify(input)}), signal: AbortSignal.timeout(90000)});
    if (!response.ok) {
      const error = Error(response.status === 429 ? 'Квота ИИ на сегодня исчерпана или слишком много запросов' : [401, 403, 404].includes(response.status) ? 'Нет доступа к ИИ (проверьте Worker и секреты CLOUDFLARE_AI_*)' : 'ИИ ответил ' + response.status);
      error.retryAfter = response.status === 429 ? 1800 : [401, 403, 404].includes(response.status) ? 3600 : 0; error.stop = Boolean(error.retryAfter);
      throw error;
    }
    const data = await response.json();
    const text = String(data?.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let parsed; try { parsed = JSON.parse(text); } catch (_) { throw Error('ИИ вернул не JSON'); }
    try { return shadowPost(parsed); } catch (_) { throw Error('ИИ вернул неполный текст'); }
  };
  const reply = (status, data) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});

  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, {error: 'POST only'});
    let token = '';
    try { token = String((await request.json())?.token || ''); } catch (_) {}
    if (token.length < 32) return reply(401, {error: 'token required'});
    if (!supabaseUrl || !serviceKey) return reply(500, {error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY недоступны'});
    let claim;
    try { claim = await rpc('ai_claim', {token}); }
    catch (error) { return reply(/FORBIDDEN/.test(error.message) ? 403 : 502, {error: error.message}); }
    const jobs = Array.isArray(claim?.jobs) ? claim.jobs : [];
    if (jobs.length && !ready) {
      const message = 'ИИ не настроен: нужны секреты CLOUDFLARE_AI_URL, CLOUDFLARE_AI_SECRET и CLOUDFLARE_FREE_TIER_CONFIRMED=true (как у ИИ-редакции)';
      await rpc('ai_note', {token, error: message}).catch(() => {});
      for (const job of jobs) await rpc('ai_done', {token, articleId: job.articleId, result: 'retry', reason: message, retryAfter: 1800}).catch(() => {});
      return reply(500, {error: message});
    }
    const results = [];
    let stop = null;
    for (const job of jobs) {
      const done = data => rpc('ai_done', {token, articleId: job.articleId, ...data}).then(() => results.push({id: job.articleId, ...data}));
      try {
        if (stop) { await done({result: 'retry', reason: stop.message, retryAfter: stop.retryAfter}); continue; }
        if (!job.article || typeof job.article !== 'object') { await done({result: 'skipped', reason: 'публикацию удалили с сайта'}); continue; }
        const check = job.force ? {related: true, topic: 'выбрано редактором'} : prefilter(job.article, job.label, claim.topics);
        if (!check.related) { await done({result: 'skipped', reason: check.reason}); continue; }
        const answer = await ask(job);
        if (!answer.related) { await done({result: 'skipped', reason: 'ИИ: ' + answer.reason}); continue; }
        await done({result: 'published', reason: check.topic, post: answer.post});
      } catch (error) {
        if (error.stop) stop = error;
        await done({result: 'retry', reason: String(error?.message || error), retryAfter: error.retryAfter || 0}).catch(() => {});
      }
    }
    return reply(200, {processed: results.length, results});
  };
}

// Cron calls this with a private token from the database. AI = the same Cloudflare Worker secrets as ai-editor.
const handler=createShadowHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),
 workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED')
});
Deno.serve(handler);
