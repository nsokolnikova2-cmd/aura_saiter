/* Live notifications/presence only. SQL RPC remains the sole authority for shared content. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.VocCloudLive = factory;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createLive(config, hooks, env) {
  'use strict';
  env = env || { RealtimeClient: VocRealtime.RealtimeClient, setTimeout, clearTimeout };
  let client = null, channel = null, connected = false, timer = null, stopped = false;
  let identity = config.identity;
  const notify = () => {
    // Treat public broadcasts as untrusted invalidation hints, never as content or permissions.
    if (timer || stopped) return;
    timer = env.setTimeout(() => { timer = null; if (!stopped) hooks.refresh(); }, 80);
  };
  function list() {
    if (!connected || !channel) { hooks.presence([], false); return; }
    const users = new Map();
    for (const metas of Object.values(channel.presenceState())) {
      if (!Array.isArray(metas)) continue;
      for (const meta of metas) {
        if (typeof meta.id !== 'string' || meta.id.length > 128) continue;
        const id = typeof meta.accountId === 'string' && meta.accountId.length > 0 && meta.accountId.length <= 128 ? meta.accountId : meta.visitorId;
        if (typeof id !== 'string' || id.length > 128 || !id) continue;
        // Presence labels are self-reported, not a verified authorization badge.
        const user = { id: meta.id, visitorId: id, name: String(meta.name || 'Гость').slice(0, 40), role: 'Участник', isEditor: false, lastSeen: Date.now() };
        users.set(id, user);
      }
    }
    hooks.presence(Array.from(users.values()), true);
  }
  async function track() {
    if (!connected || !channel || !identity) return;
    try {
      await channel.track({ id: config.sessionId, visitorId: config.visitorId,
        accountId: identity.key || '', name: identity.username || config.guestName || 'Гость' });
    } catch (_) { /* subscription failure is reported via its state callback */ }
  }
  return {
    start() {
      if (client || stopped) return;
      try {
        client = new env.RealtimeClient(new URL('/realtime/v1', config.url).href.replace(/^https:/, 'wss:'), {
          params: { apikey: config.publishableKey },
          accessToken: hooks.token,
          heartbeatIntervalMs: 15000
        });
        channel = client.channel('voc-live-v1', { config: { broadcast: { self: false, ack: true }, presence: { key: config.sessionId }, private: false } });
        channel.on('broadcast', { event: 'refresh' }, notify);
        channel.on('presence', { event: 'sync' }, list);
        channel.subscribe((state) => {
          connected = state === 'SUBSCRIBED';
          if (connected) { void track(); notify(); }
          else hooks.presence([], false);
        });
      } catch (_) { hooks.presence([], false); }
    },
    identity(next) { identity = next || {}; void track(); },
    authChanged() { if (client) void client.setAuth().catch(() => {}); },
    committed() {
      if (connected && channel) void channel.send({ type: 'broadcast', event: 'refresh', payload: {} }).catch(() => {});
    },
    stop() {
      stopped = true; connected = false;
      if (timer) env.clearTimeout(timer);
      timer = null;
      if (client) void client.disconnect().catch(() => {});
      client = null; channel = null; hooks.presence([], false);
    },
    get connected() { return connected; }
  };
});
