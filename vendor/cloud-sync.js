/* Supabase HTTPS transport. No SDK/CDN dependency; credentials never enter the shared room. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.VocCloudSync = factory;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCloud(config, hooks, env) {
  'use strict';
  const url = new URL(config.url);
  if (url.protocol !== 'https:' || !config.publishableKey) throw new Error('Нужны HTTPS Project URL и публичный ключ Supabase');
  if (/^sb_secret_/.test(config.publishableKey)) throw new Error('Секретный ключ нельзя использовать в браузере');
  if (config.publishableKey.split('.').length === 3) {
    try {
      const part = config.publishableKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded = typeof atob === 'function' ? atob(part) : Buffer.from(part, 'base64').toString();
      if (JSON.parse(decoded).role === 'service_role') throw new Error('SERVICE_ROLE_FORBIDDEN');
    } catch (err) { if (err.message === 'SERVICE_ROLE_FORBIDDEN') throw new Error('Нужен anon, не service_role ключ'); }
  }
  env = env || { fetch: (...args) => fetch(...args), storage: localStorage, now: () => Date.now() };
  const base = url.origin;
  const prefix = 'voc_cloud_' + url.hostname;
  function read(key, fallback) { try { return JSON.parse(env.storage.getItem(prefix + key)) || fallback; } catch (_) { return fallback; } }
  function write(key, value) { env.storage.setItem(prefix + key, JSON.stringify(value)); }
  let session = read('_session', null), user = null, queue = [], working = false, initialized = false;
  let stateRevision = 0, revision = -1, conflict = false, deferredState = false, generation = 0;
  const allowed = new Set(['state_commit','state_live','chat_msg','chat_delete','disc_msg','disc_delete','vote','votes_reset']);
  const status = (text, ok) => hooks.status && hooks.status(text, Boolean(ok));
  function persist() { if (user) write('_outbox_' + user.key, queue); }
  async function request(path, body, token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      // Publishable keys identify the app through apikey; they are NOT user JWTs.
      // Legacy anon JWTs are supported, but never send sb_publishable_ as a Bearer token.
      const headers = { apikey: config.publishableKey, 'Content-Type':'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      else if (config.publishableKey.split('.').length === 3) headers.Authorization = 'Bearer ' + config.publishableKey;
      const response = await env.fetch(base + path, {
        method: 'POST', headers,
        body: JSON.stringify(body), signal: controller.signal
      });
      const data = response.status === 204 ? null : await response.json();
      if (!response.ok) {
        const error = new Error(data.msg || data.message || data.error_description || data.error || 'Ошибка облачного сервиса');
        error.status = response.status;
        throw error;
      }
      return data;
    } finally { clearTimeout(timer); }
  }
  async function token() {
    if (!session) return null;
    if (Number(session.expires_at) * 1000 < env.now() + 60000) {
      try {
        const next = await request('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token });
        session = next; write('_session', session);
      } catch (err) {
        if (err.status === 400 || err.status === 401) {
          session = null; user = null; queue = []; write('_session', null); hooks.user(null);
        }
        throw err;
      }
    }
    return session.access_token;
  }
  async function rpc(name, params, authenticated) {
    const access = authenticated ? await token() : null;
    if (authenticated && !access) throw new Error('Войдите в облачный аккаунт');
    return request('/rest/v1/rpc/' + name, params, access);
  }
  async function profile(username, role) {
    user = await rpc('voc_me', { p_username: username || session.user?.user_metadata?.username, p_role: role || session.user?.user_metadata?.role || 'Гражданин' }, true);
    queue = read('_outbox_' + user.key, []);
    hooks.user(user);
    return user;
  }
  function deliver(snapshot) {
    if (snapshot.cloudRevision === revision && !deferredState) return;
    revision = snapshot.cloudRevision;
    const applied = hooks.snapshot(snapshot);
    deferredState = applied === false;
    if (!deferredState) stateRevision = snapshot.stateRevision;
    initialized = true;
  }
  async function pull() {
    const snapshot = await rpc('voc_snapshot', {p_since: deferredState ? -1 : revision}, false);
    if (snapshot && snapshot.unchanged) return;
    if (!snapshot || typeof snapshot.stateRevision !== 'number') throw new Error('Выполните cloud/schema.sql в SQL Editor');
    deliver(snapshot);
  }
  async function sync() {
    if (working) return;
    working = true;
    try {
      if (session && !user) await profile();
      if (!initialized) await pull();
      if (user && !conflict) {
        while (queue.length) {
          const entry = queue[0];
          const activeGeneration = generation;
          const result = await rpc('voc_apply', { p_event: entry.packet, p_expected: entry.base }, true);
          if (generation !== activeGeneration) return;
          if (!result.ok || result.msgId !== entry.packet.msgId) throw new Error('Нет подтверждения сохранения');
          queue = queue.filter((item) => item.packet.msgId !== entry.packet.msgId);
          // Later edits from this client were based on its own unconfirmed edit, not a competing writer.
          if (entry.packet.type.startsWith('state_')) {
            for (const next of queue) if (next.base === entry.base) next.base = result.stateRevision;
            stateRevision = result.stateRevision;
          }
          persist();
        }
      }
      await pull();
      status(conflict ? 'Конфликт публикации: копия сохранена на устройстве. Скачайте её перед сбросом очереди.' : 'Облачная база подключена · ' + (queue.length ? 'в очереди: ' + queue.length : 'сохранение подтверждено'), !conflict);
    } catch (err) {
      if (err.message.includes('STATE_CONFLICT')) conflict = true;
      status(conflict ? 'Конфликт публикации. Скачайте локальную копию; серверную версию не перезаписываем.' : 'Облако: ' + err.message + (queue.length ? ' · изменения остаются в очереди' : ''), false);
    } finally { working = false; }
  }
  return {
    async start() {
      if (session) {
        try { await profile(); } catch (err) { status(err.message, false); }
      }
      await sync();
    },
    sync,
    async auth({ email, password, username, role, register }) {
      if (register) {
        const result = await request('/auth/v1/signup', { email, password, data: { username, role } });
        if (!result.access_token) return { confirmationRequired: true };
        session = result;
      } else session = await request('/auth/v1/token?grant_type=password', { email, password });
      generation++;
      write('_session', session);
      conflict = false;
      await profile(username, role);
      await sync();
      return { user };
    },
    async logout() {
      const access = session?.access_token;
      generation++;
      session = null; user = null; queue = []; conflict = false;
      write('_session', null); hooks.user(null);
      if (access) try { await request('/auth/v1/logout', {}, access); } catch (_) { /* local logout still completes */ }
    },
    send(packet) {
      if (!allowed.has(packet.type)) return;
      if (!user) { status('Войдите в облачный аккаунт. Изменение не отправлено.', false); return; }
      if (!initialized && packet.type.startsWith('state_')) { status('Дождитесь загрузки облачной базы перед редактированием', false); return; }
      const copy = JSON.parse(JSON.stringify(packet));
      // Draft live events are coalesced, but never replace a committed publication.
      if (copy.type === 'state_live') queue = queue.filter((item, index) => (working && index === 0) || item.packet.type !== 'state_live');
      queue.push({ packet: copy, base: stateRevision }); persist();
      status('Облако: отправка…', false);
      void sync();
    },
    exportPending() { return JSON.stringify(queue, null, 2); },
    discardPending() { if (working) return Promise.resolve(); generation++; queue = []; persist(); conflict = false; revision = -1; initialized = false; return sync(); },
    get ready() { return initialized; }
  };
});
