const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const wire = require('../vendor/sync-wire');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const initial = JSON.parse(fs.readFileSync(path.join(__dirname, '../state.json')));

function client(host = 'site.github.io', store = new Map(), config = {}, cloudFactory) {
  const location = { hostname: host, protocol: 'https:', host, search: '' };
  const element = { hidden: true, classList: { toggle() {} }, dataset: {} };
  const ctx = vm.createContext({
    console, URL, URLSearchParams, Intl, Date, Math, Buffer, AbortController,
    location, navigator: { userAgent: 'test' },
    window: { location, VocPortal: require("../vendor/portal-model"), VocSyncWire: wire, VOC_SYNC_CONFIG: config, VocCloudSync: cloudFactory, addEventListener() {} },
    localStorage: { getItem: (key) => store.get(key), setItem: (key, val) => store.set(key, val) },
    sessionStorage: { getItem() { return null; } },
    document: { readyState: 'loading', addEventListener() {}, getElementById: () => element },
    setTimeout: () => 1, clearTimeout() {}, setInterval() {},
    fetch: async () => { throw new Error('offline'); }
  });
  let src = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  src = src.replace('  if (document.readyState === "loading") {', `
    globalThis.fullRenders = 0;
    renderAll = () => { globalThis.fullRenders++; };
    renderChat = renderDiscussions = renderPoll = renderPresenceUI = renderHistoryModal = () => {};
    globalThis.client = {
      sendPacket, handleIncomingPacket, syncWithApiHub, queueApiEvent, publishChatSnapshotMqtt, connectNetworking,
      get state() { return state; }, get chat() { return chatMessages; }, get queue() { return pendingApiEvents; },
      seed(s) { state = normalizeState(s); },
      chatSeed(c) { chatMessages = c; },
      attach(c) { mqttClients.push(c); }
    };
  if (document.readyState === "loading") {`);
  vm.runInContext(src, ctx);
  ctx.client.seed(initial);
  return { api: ctx.client, ctx, store };
}

test('wire: multi-megabyte Unicode, shuffled/duplicate/missing chunks, integrity', () => {
  const pkt = { type: 'state_commit', state: { text: 'Новости 🌌 "\\'.repeat(100000) } };
  const frames = wire.frame(pkt).map(JSON.parse);
  assert.ok(frames.length > 140, 'large images must not hit old 140-chunk ceiling');
  for (const frame of frames) assert.ok(Buffer.byteLength(JSON.stringify(frame)) < 7000);
  const rx = wire.receiver();
  for (const frame of frames.slice(1).reverse()) { assert.equal(rx.push(frame), null); rx.push(frame); }
  assert.deepEqual(rx.push(frames[0]), pkt);
  const corrupt = wire.receiver();
  frames[0].chunk = 'AAAA' + frames[0].chunk.slice(4);
  let result;
  for (const f of frames) result = corrupt.push(f);
  assert.equal(result, null);
});

test('two isolated app clients: chat, >140 chunks publication, full history, deletion', () => {
  const a = client(), b = client();
  function link(from, to) {
    const cli = { connected: true, publish(topic, raw) {
      to.api.handleIncomingPacket(JSON.parse(raw), null);
    } };
    from.api.attach(cli);
  }
  link(a, b); link(b, a);
  const chat = Array.from({ length: 120 }, (_, i) => ({ id: `m${i}`, text: 'Привет '.repeat(80), ts: i }));
  a.api.chatSeed(chat);
  a.api.publishChatSnapshotMqtt();
  assert.equal(b.api.chat.length, 120, 'history must not be trimmed to fit one packet');
  b.api.sendPacket({ type: 'chat_msg', message: { id: 'reply', text: 'Ответ', ts: Date.now() } }, 'events', false);
  assert.equal(a.api.chat.at(-1).text, 'Ответ');
  const publication = structuredClone(initial);
  publication.updatedAt = Date.now() + 100;
  publication.articles['large'] = { id: 'large', title: 'Новый выпуск', paragraphs: ['Новость'], bannerImage: 'data:image/jpeg;base64,' + 'A'.repeat(900000) };
  publication.postOrder.unshift('large');
  a.api.sendPacket({ type: 'state_commit', state: publication }, 'state', true);
  assert.equal(b.api.state.articles.large.bannerImage.length, 900023);
  a.api.sendPacket({ type: 'chat_delete', id: 'm119' }, 'events', false);
  assert.ok(!b.api.chat.some((m) => m.id === 'm119'));
  a.api.publishChatSnapshotMqtt(); // stale snapshot cannot resurrect deleted messages
  assert.ok(!b.api.chat.some((m) => m.id === 'm119'));
});

test('HTTP outbox survives failure, retries same id, removes only confirmed batch', async () => {
  const c = client('node.example');
  c.api.queueApiEvent({ type: 'chat_msg', msgId: 'offline-message', message: { id: 'm' } });
  await c.api.syncWithApiHub(false);
  assert.equal(c.api.queue.length, 1);
  assert.equal(JSON.parse(c.store.get('voc_outbox_v1')).length, 1);
  const reloaded = client('node.example', c.store);
  assert.equal(reloaded.api.queue[0].msgId, 'offline-message');
  let sent;
  c.ctx.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    c.api.queueApiEvent({ type: 'chat_msg', msgId: 'during-request', message: { id: 'm2' } });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  await c.api.syncWithApiHub(false);
  assert.equal(sent.events[0].msgId, 'offline-message');
  assert.equal(c.api.queue.length, 1);
  assert.equal(c.api.queue[0].msgId, 'during-request');
});

async function launch(dataDir) {
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: '0', VOC_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe']
  });
  // server supports ephemeral port for isolated integration tests
  const [buf] = await once(proc.stdout, 'data');
  const match = buf.toString().match(/:(\d+)/);
  assert.ok(match, buf.toString());
  return { proc, url: `http://127.0.0.1:${match[1]}`, ws: `ws://127.0.0.1:${match[1]}/ws` };
}
async function socket(url) {
  const ws = new WebSocket(url);
  const messages = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw)));
  await once(ws, 'open');
  await until(() => messages.length);
  return { ws, messages };
}
async function until(check) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail('timed out waiting for sync');
}
async function stop(proc) { proc.kill(); await once(proc, 'exit'); }

test('one durable hub: WS→HTTP, HTTP→WS, dedup, tombstones, restart/late join', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voc-sync-'));
  let srv = await launch(dataDir);
  const sockets = [];
  t.after(async () => { sockets.forEach((s) => s.close()); if (srv.proc.exitCode === null) await stop(srv.proc); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const a = await socket(srv.ws), b = await socket(srv.ws);
  sockets.push(a.ws, b.ws);
  const post = async (events) => (await fetch(srv.url + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }) })).json();
  const message = { type: 'chat_msg', msgId: 'exactly-once', message: { id: 'ws-chat', text: 'WS → HTTP', ts: Date.now() } };
  a.ws.send(JSON.stringify(message));
  await until(() => b.messages.some((p) => p.chat?.some((m) => m.id === 'ws-chat')));
  let response = await post([message]); // replay over other channel, not a second message
  assert.equal(response.chat.filter((m) => m.id === 'ws-chat').length, 1);
  const pub = structuredClone(initial);
  pub.updatedAt = Date.now() + 10;
  pub.articles['new-post'] = { title: 'Из HTTP всем', paragraphs: [] };
  pub.postOrder.unshift('new-post');
  await post([{ type: 'state_commit', msgId: 'publication', state: pub }]);
  await until(() => b.messages.some((p) => p.state?.articles['new-post']));
  await post([{ type: 'chat_delete', msgId: 'delete', id: 'ws-chat' }]);
  a.ws.send(JSON.stringify({ ...message, msgId: 'stale-replay' }));
  await until(() => a.messages.some((p) => p.type === 'sync_ack' && p.msgId === 'stale-replay'));
  response = await post([]);
  assert.equal(response.chat.length, 0);
  assert.ok(response.deletedChatIds['ws-chat']);
  a.ws.close(); b.ws.close();
  await stop(srv.proc);
  srv = await launch(dataDir);
  const late = await socket(srv.ws); sockets.push(late.ws);
  assert.equal(late.messages[0].state.articles['new-post'].title, 'Из HTTP всем');
  assert.ok(late.messages[0].deletedChatIds['ws-chat']);
  assert.equal(late.messages[0].chat.length, 0);
});


test('no session-only relay URL is shipped', () => {
  const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  const config = fs.readFileSync(path.join(__dirname, '../sync-config.js'), 'utf8');
  assert.ok(!app.includes('e2b.app'));
  assert.ok(!config.includes('e2b.app'));
});


test('cloud UI: a chat update does not rebuild the article or embedded documents', async () => {
  let hooks;
  const factory = (_config, callbacks) => { hooks = callbacks; return {start:async()=>{},ready:true}; };
  const c=client('site.github.io',new Map(),{supabase:{url:'https://project.supabase.co',publishableKey:'sb_publishable_test'}},factory);
  c.api.connectNetworking();
  hooks.snapshot({state:initial,chat:[],discussions:[],votes:{}});
  const before=c.ctx.fullRenders;
  hooks.snapshot({state:initial,chat:[{id:'from-another-user',text:'Привет',ts:1}],discussions:[],votes:{}});
  assert.equal(c.ctx.fullRenders,before,'chat must not recreate the article/doc iframes');
  const changed=structuredClone(initial); changed.siteTitle='Новый заголовок'; changed.updatedAt++;
  hooks.snapshot({state:changed,chat:[],discussions:[],votes:{}});
  assert.equal(c.ctx.fullRenders,before+1,'a real publication update must still rerender');
});
