// Бот новостей «Голос Корусанта» → Discord. Вставьте ВЕСЬ этот файл в index.ts функции news-bot.
// Собрано из supabase/functions/news-bot (scripts/build-news-bot.py). Не редактируйте вручную.
// Бот новостей: очередь из базы → сообщения в Discord через вебхук (создать / изменить / удалить).
// Без зависимостей: этот же код собирается в cloud/news-bot.ts для вставки в редактор Supabase.
const WEBHOOK = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{15,25}\/[A-Za-z0-9_-]{30,120}$/;
const DEFAULT_LABELS = [
  {id: 'urgent', label: 'ГОРЯЧАЯ НОВОСТЬ'}, {id: 'important', label: 'В ЦЕНТРЕ ВНИМАНИЯ'},
  {id: 'normal', label: 'НОВОСТИ'}, {id: 'bulletin', label: 'СВОДКА РЕДАКЦИИ'}
];
// Шапка над каждой карточкой: «# » — самый крупный заголовок Discord (эмодзи сервера: <a:имя:id> — анимированные).
const HEADER = '# <a:Earthblurple:1309582911938232362>ОЧЕРЕДНОЙ ВЫПУСК ГОЛОСА КОРУСАНТА<a:Earthblurple:1309582911938232362>\n\nГлавные новости Галактики каждый день!';
const COLORS = {urgent: 0xe0473c, important: 0xf0a030, bulletin: 0x6c8ebf};
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…'};

function plain(value) {
  return String(value ?? '')
    .replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div|li|h\d)>/gi, ' ').replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
      if (code[0] === '#') { const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      return ENTITIES[code.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, ' ').trim();
}
function cut(text, limit) {
  const chars = [...String(text || '')];
  return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…';
}
// Discord: @everyone/@here и упоминания из текста поста не должны срабатывать.
const quiet = text => text.replace(/@(everyone|here)/gi, '@\u200b$1');
function imageUrl(value, site) {
  const text = String(value || '').trim();
  if (!text || text.length > 2000 || /^data:/i.test(text) || /\s/.test(text)) return '';
  try { const url = new URL(text, site); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch (_) { return ''; }
}
function sectionLabel(article, navItems) {
  const list = Array.isArray(navItems) ? navItems.filter(n => n && typeof n.label === 'string' && !['main', 'archive'].includes(n.id)) : [];
  const own = list.find(n => n.id === article.sectionId) || list.find(n => n.articleId && n.articleId === article.id);
  return plain(own?.label || article.categoryLine || '');
}
async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Значки меток и рубрик в «газетной полосе». Неизвестные (свои) метки/рубрики получают 📰.
const PRIORITY_ICONS = {urgent: '🔴', important: '🟠', normal: '🔵', bulletin: '📋'};
const SECTION_ICONS = {'core-worlds': '🌐', society: '👥', army: '⚔️', politics: '🏛️', holonet: '📡'};
const V2 = 1 << 15; // IS_COMPONENTS_V2: новый формат сообщений Discord (рамка, разделители, кнопки).
// Текст поста не должен превращаться в разметку Discord (звёздочки, ссылки, упоминания, заголовки).
function escapeMarkdown(text) {
  return String(text || '').replace(/([\\*_~`|\[\]<>])/g, '\\$1').replace(/^(\s*)([#>-]|\d+\.)/, '$1\\$2');
}
function sectionOf(article, navItems) {
  const list = Array.isArray(navItems) ? navItems.filter(n => n && typeof n.label === 'string' && !['main', 'archive'].includes(n.id)) : [];
  return list.find(n => n.id === article.sectionId) || list.find(n => n.articleId && n.articleId === article.id) || null;
}
// Кнопка «на карте» (обновление 94): планета новости с Карты Галактики, иначе — просто карта.
// map: {url, name} от базы; {off: true} — владелец закрыл карту (кнопки нет); нет данных — общая ссылка на карту.
function mapButton(map, site, page = 'map.html') {
  if (map && map.off === true) return null;
  let url = '';
  try {
    const u = new URL(map && typeof map.url === 'string' ? map.url : page, site);
    if (u.protocol === 'https:' && !u.username && !u.password) url = u.href;
  } catch (_) { url = ''; }
  if (!url) return null;
  const name = map && map.name ? cut(plain(map.name), 60) : '';
  return name && /#/.test(url) ? {label: name + ' на карте', url, emoji: '🪐'} : {label: 'Карта Галактики', url, emoji: '🗺️'};
}
const crsTime = ms => { const d = new Date(ms + 3 * 3600e3); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };

// Две формы одной карточки: «газетная полоса» (основная) и классическая (запасная, если Discord не примет новую).
async function buildMessage(id, article, ctx) {
  const site = /^https:\/\//.test(ctx.siteUrl || '') ? ctx.siteUrl : 'https://voice-of-coruscant.github.io/';
  const priorityId = article.newsPriority || (article.aiGenerated ? 'bulletin' : 'normal');
  const labels = Array.isArray(ctx.eventLabels) && ctx.eventLabels.length ? ctx.eventLabels : DEFAULT_LABELS;
  const label = plain((labels.find(l => l && l.id === priorityId) || labels.find(l => l && l.id === 'normal') || DEFAULT_LABELS[2]).label);
  const sectionItem = sectionOf({...article, id}, ctx.navItems);
  const section = sectionLabel({...article, id}, ctx.navItems);
  const link = new URL(site); link.searchParams.set('post', id);
  const color = COLORS[priorityId] ?? 0x3b82f6;
  const title = cut(quiet(plain(article.title)) || 'Без заголовка', 256);
  const lead = cut(quiet(plain(article.lead)), 700);
  const cover = imageUrl(article.bannerImage, site);
  const created = Number(article.createdAt);
  const hasTime = Number.isFinite(created) && created > 0;
  const named = article.bylineMode === 'named' && plain(article.author);
  const byline = named ? cut(quiet(plain(article.author)), 120) : article.bylineMode ? 'Редакция «Голос Корусанта»' : '';
  // Без пингов: никаких @here/@everyone/упоминаний ни в каком посте.
  const allowed = {parse: []};
  const headerText = HEADER;

  const kicker = [label && (PRIORITY_ICONS[priorityId] || '📰') + ' ' + label.toUpperCase(),
    section && (SECTION_ICONS[sectionItem?.id] || '📰') + ' ' + section.toUpperCase()].filter(Boolean).join(' · ');
  const signature = [byline && '✍️ ' + escapeMarkdown(byline), hasTime && '🕒 ' + crsTime(created) + ' по Корусанту'].filter(Boolean).join(' · ');
  const inside = [];
  if (kicker) inside.push({type: 10, content: '-# **' + escapeMarkdown(kicker) + '**'});
  inside.push({type: 10, content: '## ' + escapeMarkdown(title)});
  if (lead) inside.push({type: 10, content: escapeMarkdown(lead)});
  if (cover) inside.push({type: 12, items: [{media: {url: cover}, description: cut(plain(article.title), 1000) || undefined}]});
  inside.push({type: 14, divider: true, spacing: 1});
  if (signature) inside.push({type: 10, content: '-# ' + signature});
  const onMap = mapButton(ctx.map, site);
  const buttons = [{type: 2, style: 5, label: 'Читать на сайте', url: link.href, emoji: {name: '📰'}}];
  if (onMap) buttons.push({type: 2, style: 5, label: onMap.label, url: onMap.url, emoji: {name: onMap.emoji}});
  inside.push({type: 1, components: buttons});
  const body = {flags: V2, components: [{type: 10, content: headerText}, {type: 17, accent_color: color, components: inside}], allowed_mentions: allowed};

  const embed = {title, url: link.href, color, footer: {text: cut(['Голос Корусанта', section, label].filter(Boolean).join(' · '), 2048)}};
  embed.description = (lead ? lead + '\n\n' : '') + '[Читать на сайте →](' + link.href + ')' +
    (onMap ? '\n[' + onMap.emoji + ' ' + escapeMarkdown(onMap.label) + ' →](' + onMap.url + ')' : '');
  if (cover) embed.image = {url: cover};
  if (hasTime) embed.timestamp = new Date(created).toISOString();
  if (named) embed.author = {name: cut('Автор: ' + byline, 256)};
  else if (article.bylineMode) embed.author = {name: 'Материал редакции «Голос Корусанта»'};
  const classic = {content: headerText, embeds: [embed], allowed_mentions: allowed};
  return {body, classic, hash: await sha256(JSON.stringify(body))};
}

// Варианты по порядку: «газетная полоса» → классическая карточка → классическая без обложки.
function variants(message, extra = {}) {
  const list = [{...message.body, ...extra}, {...message.classic, ...extra}];
  if (message.classic.embeds[0].image) {
    const embed = {...message.classic.embeds[0]}; delete embed.image;
    list.push({...message.classic, ...extra, embeds: [embed]});
  }
  return list;
}

function createHandler({supabaseUrl, serviceKey, webhook, fetch: send = globalThis.fetch, limit = 5}) {
  const rpc = async (action, data) => {
    const response = await send(String(supabaseUrl).replace(/\/$/, '') + '/rest/v1/rpc/voc_news_bot', {
      method: 'POST', headers: {apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_action: action, p_data: data})
    });
    const text = await response.text();
    let value = null; try { value = text ? JSON.parse(text) : null; } catch (_) {}
    if (!response.ok) { const error = new Error(value?.message || ('База ответила ' + response.status)); error.status = response.status; throw error; }
    return value;
  };
  const discord = async (method, path, body) => {
    const response = await send(webhook + path, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined});
    let data = null;
    if (response.status !== 204) { try { data = await response.json(); } catch (_) {} }
    return {status: response.status, ok: response.ok, data, retryAfter: Math.ceil(Number(data?.retry_after ?? response.headers?.get?.('retry-after') ?? 0)) || 0};
  };
  const reply = (status, data) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});

  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, {error: 'POST only'});
    let token = '';
    try { token = String((await request.json())?.token || ''); } catch (_) {}
    if (token.length < 32) return reply(401, {error: 'token required'});
    if (!supabaseUrl || !serviceKey) return reply(500, {error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY недоступны'});
    let claim;
    try { claim = await rpc('claim', {token, limit}); }
    catch (error) { return reply(error.status === 400 || /FORBIDDEN/.test(error.message) ? 403 : 502, {error: error.message}); }
    if (!WEBHOOK.test(String(webhook || ''))) {
      // Очередь не теряется: посты уйдут, как только секрет будет добавлен.
      const message = 'Секрет DISCORD_NEWS_WEBHOOK не задан или это не адрес вебхука Discord';
      await rpc('note', {token, error: message}).catch(() => {});
      for (const job of claim?.jobs || []) await rpc('done', {token, articleId: job.articleId, version: job.version, result: 'retry', error: message, retryAfter: 60}).catch(() => {});
      return reply(500, {error: message});
    }
    const results = [];
    let stop = false;
    for (const job of claim?.jobs || []) {
      const done = data => rpc('done', {token, articleId: job.articleId, version: job.version, ...data}).then(() => results.push({id: job.articleId, ...data}));
      if (stop || !claim.enabled) { await done({result: 'retry', error: stop ? 'Discord просит подождать' : 'бот выключен', retryAfter: 30}); continue; }
      try {
        let answer;
        if (job.action === 'ping') {
          answer = await discord('POST', '?wait=true', {content: '✅ Бот новостей «Голос Корусанта» подключён. Это тестовое сообщение — его можно удалить.', allowed_mentions: {parse: []}});
          if (answer.ok) { await done({result: 'skipped', detail: 'тестовое сообщение отправлено'}); continue; }
        } else if (job.action === 'delete' || !job.article || typeof job.article !== 'object') {
          if (!job.messageId) { await done({result: 'deleted', detail: 'сообщения не было'}); continue; }
          answer = await discord('DELETE', '/messages/' + job.messageId);
          // 404: сообщение уже удалено в Discord вручную — тоже готово.
          if (answer.ok || answer.status === 404) { await done({result: 'deleted'}); continue; }
        } else {
          const message = await buildMessage(job.articleId, job.article, {...claim, map: job.map});
          if (job.known && !job.messageId) { await done({result: 'skipped', detail: 'пост был до бота или сообщение удалено вручную'}); continue; }
          if (job.messageId && message.hash === job.sentHash) { await done({result: 'skipped', detail: 'карточка не изменилась'}); continue; }
          const attempt = async (method, path, bodies) => {
            let answer;
            for (const body of bodies) {
              // with_components: без него Discord игнорирует рамку и кнопку у обычного вебхука.
              answer = await discord(method, path + (path.includes('?') ? '&' : '?') + 'with_components=true', body);
              if (answer.status !== 400) break; // 400 — Discord не принял вид; пробуем следующий.
            }
            return answer;
          };
          if (job.messageId) {
            answer = await attempt('PATCH', '/messages/' + job.messageId, variants(message));
            if (answer.ok) { await done({result: 'edited', hash: message.hash}); continue; }
            // Сообщение удалили в Discord вручную: не публиковать заново.
            if (answer.status === 404 && answer.data?.code === 10008) { await done({result: 'forget'}); continue; }
          } else {
            const who = {username: 'Голос Корусанта', avatar_url: new URL('assets/favicon.png', claim.siteUrl || 'https://voice-of-coruscant.github.io/').href};
            answer = await attempt('POST', '?wait=true', variants(message, who));
            if (answer.ok && /^\d{15,25}$/.test(String(answer.data?.id || ''))) { await done({result: 'created', messageId: String(answer.data.id), hash: message.hash}); continue; }
          }
        }
        const problem = answer.status === 429 ? 'Discord: слишком много сообщений подряд'
          : answer.status === 401 || answer.status === 403 || (answer.status === 404 && answer.data?.code === 10015) ? 'Вебхук Discord удалён или недействителен — создайте новый и обновите секрет'
          : 'Discord ответил ' + answer.status + (answer.data?.message ? ': ' + answer.data.message : '');
        if (answer.status === 429 || answer.status === 401 || answer.status === 403 || answer.data?.code === 10015) stop = true;
        await done({result: 'retry', error: problem, retryAfter: answer.retryAfter});
      } catch (error) {
        await done({result: 'retry', error: 'Сеть: ' + String(error?.message || error)}).catch(() => {});
      }
    }
    return reply(200, {processed: results.length, results});
  };
}

// Cron calls this with a private token from the database; Discord webhook URL is the secret DISCORD_NEWS_WEBHOOK.
const handler=createHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 webhook:(Deno.env.get('DISCORD_NEWS_WEBHOOK')||'').trim()
});
Deno.serve(handler);
