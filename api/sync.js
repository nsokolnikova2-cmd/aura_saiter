const fs = require("fs");
const path = require("path");

function loadStaticInitialState() {
  const candidates = [
    path.join(process.cwd(), "state.json"),
    path.join(__dirname, "..", "state.json")
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, "utf8"));
      }
    } catch (_) {}
  }
  return { version: 4, updatedAt: 1764852000000, articles: {}, postOrder: [] };
}

function getHub() {
  if (!global.__VOC_LIVE_HUB__) {
    const init = loadStaticInitialState();
    global.__VOC_LIVE_HUB__ = {
      state: init,
      stateTs: Number(init.updatedAt) || 1764852000000,
      accounts: {},
      accTs: 1,
      chat: [],
      deletedChatIds: {},
      chatTs: 1,
      discussions: [],
      deletedDiscIds: {},
      discTs: 1,
      revisions: [],
      revTs: 1,
      visits: [],
      visitsClearedAt: 0,
      visitTs: 1,
      votes: {},
      voteTs: 1,
      presence: {}
    };
  }
  return global.__VOC_LIVE_HUB__;
}

function mergeById(existingArr, incomingArr, tombstones, maxItems, sortAsc) {
  const map = new Map();
  const dead = tombstones || {};
  (existingArr || []).forEach((item) => {
    if (item && item.id && !dead[item.id]) map.set(item.id, item);
  });
  (incomingArr || []).forEach((item) => {
    if (item && item.id && !dead[item.id]) {
      const prev = map.get(item.id);
      map.set(item.id, prev ? Object.assign({}, prev, item) : item);
    }
  });
  const list = Array.from(map.values()).sort((a, b) =>
    sortAsc ? (a.ts || 0) - (b.ts || 0) : (b.ts || 0) - (a.ts || 0)
  );
  return sortAsc ? list.slice(-maxItems) : list.slice(0, maxItems);
}

function isUserBanned(stateObj, senderId, accountKey) {
  const banned = (stateObj && stateObj.bannedUsers) || {};
  if (senderId && banned[senderId]) return true;
  if (accountKey && banned["acc:" + String(accountKey).toLowerCase()]) return true;
  return false;
}

function prunePresence(hub) {
  const now = Date.now();
  for (const id of Object.keys(hub.presence)) {
    if (now - (hub.presence[id].lastSeen || 0) > 30000) {
      delete hub.presence[id];
    }
  }
}

function readJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === "string" && req.body.length > 0) {
    try {
      return Promise.resolve(JSON.parse(req.body));
    } catch (_) {
      return Promise.resolve({});
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    const MAX = 8 * 1024 * 1024;
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes <= MAX) chunks.push(chunk);
    });
    req.on("end", () => {
      if (bytes > MAX) return reject(new Error("Sync request exceeds 8 MiB"));
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (err) { reject(err); }
    });
    req.on("error", reject);
  });
}

async function handleSyncRequest(req, res, hooks) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  let body = {};
  if (req.method === "POST") {
    body = await readJsonBody(req);
  } else {
    const parsedUrl = new URL(req.url || "/api/sync", "http://localhost");
    body = {
      since: {
        stateTs: Number(parsedUrl.searchParams.get("stateTs")) || 0,
        accTs: Number(parsedUrl.searchParams.get("accTs")) || 0,
        chatTs: Number(parsedUrl.searchParams.get("chatTs")) || 0,
        discTs: Number(parsedUrl.searchParams.get("discTs")) || 0,
        revTs: Number(parsedUrl.searchParams.get("revTs")) || 0,
        visitTs: Number(parsedUrl.searchParams.get("visitTs")) || 0,
        voteTs: Number(parsedUrl.searchParams.get("voteTs")) || 0
      }
    };
  }

  const hub = getHub();
  const now = Math.max(Date.now(), (Number(hub.clock) || 0) + 1);
  hub.clock = now;
  hub.processedIds = hub.processedIds || [];
  const processed = new Set(hub.processedIds);
  prunePresence(hub);


  // 1. Обновление онлайн-присутствия отправителя
  if (body.presence && body.presence.id) {
    if (body.presenceOffline) {
      delete hub.presence[body.presence.id];
    } else {
      hub.presence[body.presence.id] = Object.assign({}, body.presence, { lastSeen: now });
    }
  }

  // 2. Обработка пакета событий (events array или одиночный event)
  const events = Array.isArray(body.events)
    ? body.events
    : body.event
    ? [body.event]
    : [];

  let accountConflict = false;

  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    if (ev.msgId && processed.has(ev.msgId)) continue;
    if (ev.msgId) {
      processed.add(ev.msgId);
      hub.processedIds.push(ev.msgId);
      if (hub.processedIds.length > 4000) hub.processedIds.shift();
    }

    if (ev.type === "visit_entry" && ev.entry && ev.entry.id) {
      if ((ev.entry.ts || now) >= hub.visitsClearedAt) {
        hub.visits = mergeById(hub.visits, [ev.entry], null, 120, false);
        hub.visitTs = now;
      }
    } else if (ev.type === "visits_clear") {
      hub.visits = [];
      hub.visitsClearedAt = now;
      hub.visitTs = now;
    } else if (ev.type === "account_register" && ev.account && ev.account.key) {
      const k = String(ev.account.key).toLowerCase();
      if (hub.accounts[k] && hub.accounts[k].passHash !== ev.account.passHash) {
        accountConflict = true;
      } else {
        hub.accounts[k] = ev.account;
        hub.accTs = now;
      }
    } else if (ev.type === "chat_msg" && ev.message && ev.message.id) {
      if (!isUserBanned(hub.state, ev.message.senderId, ev.message.accountKey)) {
        hub.chat = mergeById(hub.chat, [ev.message], hub.deletedChatIds, 120, true);
        hub.chatTs = now;
      }
    } else if (ev.type === "chat_delete" && ev.id) {
      hub.deletedChatIds[ev.id] = now;
      hub.chat = hub.chat.filter((m) => m.id !== ev.id);
      hub.chatTs = now;
    } else if (ev.type === "disc_msg" && ev.comment && ev.comment.id) {
      if (!isUserBanned(hub.state, ev.comment.senderId, ev.comment.accountKey)) {
        hub.discussions = mergeById(hub.discussions, [ev.comment], hub.deletedDiscIds, 160, true);
        hub.discTs = now;
      }
    } else if (ev.type === "disc_delete" && ev.id) {
      hub.deletedDiscIds[ev.id] = now;
      hub.discussions = hub.discussions.filter((c) => c.id !== ev.id);
      hub.discTs = now;
    } else if ((ev.type === "state_live" || ev.type === "state_commit") && ev.state && ev.state.articles) {
      if (Number(ev.state.version || 0) >= 4) {
        const incomingTs = Number(ev.state.updatedAt) || now;
        if (incomingTs >= Number(hub.state.updatedAt || 0)) {
          hub.state = ev.state;
          hub.stateTs = incomingTs;
          if (ev.type === "state_commit" && hooks && typeof hooks.onStateCommit === "function") {
            hooks.onStateCommit(hub.state);
          }
        }
      }
    } else if (ev.type === "revision_add" && ev.revision && ev.revision.id) {
      hub.revisions = mergeById(hub.revisions, [ev.revision], null, 35, false);
      hub.revTs = now;
    } else if (ev.type === "vote" && ev.pollId && ev.voterId) {
      if (!hub.votes[ev.pollId]) hub.votes[ev.pollId] = {};
      if (typeof ev.choice === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(ev.choice)) {
        hub.votes[ev.pollId][ev.voterId] = ev.choice;
      } else {
        delete hub.votes[ev.pollId][ev.voterId];
      }
      hub.voteTs = now;
    } else if (ev.type === "votes_reset" && ev.pollId) {
      hub.votes[ev.pollId] = {};
      hub.voteTs = now;
    } else if (ev.type === "hydrate") {
      const beforeChat = JSON.stringify([hub.chat, hub.deletedChatIds]);
      const beforeDisc = JSON.stringify([hub.discussions, hub.deletedDiscIds]);
      // Самовосстановление после холодного старта инстанса
      if (ev.deletedChatIds && typeof ev.deletedChatIds === "object") {
        Object.assign(hub.deletedChatIds, ev.deletedChatIds);
      }
      if (ev.deletedDiscIds && typeof ev.deletedDiscIds === "object") {
        Object.assign(hub.deletedDiscIds, ev.deletedDiscIds);
      }
      if (ev.state && ev.state.articles && Number(ev.state.version || 0) >= 4) {
        if ((Number(ev.state.updatedAt) || 0) > hub.stateTs) {
          hub.state = ev.state;
          hub.stateTs = Number(ev.state.updatedAt);
          if (hooks && typeof hooks.onStateCommit === "function") {
            hooks.onStateCommit(hub.state);
          }
        }
      }
      if (ev.accounts && typeof ev.accounts === "object") {
        let added = false;
        for (const [k, acc] of Object.entries(ev.accounts)) {
          if (acc && acc.key && !hub.accounts[k.toLowerCase()]) {
            hub.accounts[k.toLowerCase()] = acc;
            added = true;
          }
        }
        if (added) hub.accTs = now;
      }
      if (Array.isArray(ev.chat) && ev.chat.length) {
        hub.chat = mergeById(hub.chat, ev.chat, hub.deletedChatIds, 120, true);
      }
      if (Array.isArray(ev.discussions) && ev.discussions.length) {
        hub.discussions = mergeById(hub.discussions, ev.discussions, hub.deletedDiscIds, 160, true);
      }
      if (Array.isArray(ev.revisions) && ev.revisions.length) {
        const before = hub.revisions.length;
        hub.revisions = mergeById(hub.revisions, ev.revisions, null, 35, false);
        if (hub.revisions.length !== before) hub.revTs = now;
      }
      hub.chat = mergeById(hub.chat, [], hub.deletedChatIds, 120, true);
      hub.discussions = mergeById(hub.discussions, [], hub.deletedDiscIds, 160, true);
      if (JSON.stringify([hub.chat, hub.deletedChatIds]) !== beforeChat) hub.chatTs = now;
      if (JSON.stringify([hub.discussions, hub.deletedDiscIds]) !== beforeDisc) hub.discTs = now;
    }
  }

  if (hooks && typeof hooks.onRuntimeChanged === "function" && events.length > 0) {
    hooks.onRuntimeChanged(hub);
  }

  // 3. Проверка, есть ли у клиента более свежие данные после холодного старта
  let requestHydrate = false;
  if (body.known && typeof body.known === "object") {
    const k = body.known;
    if (
      (Number(k.stateTs) || 0) > hub.stateTs ||
      (Number(k.accCount) || 0) > Object.keys(hub.accounts).length ||
      (Number(k.chatCount) || 0) > hub.chat.length + Object.keys(hub.deletedChatIds).length ||
      (Number(k.discCount) || 0) > hub.discussions.length + Object.keys(hub.deletedDiscIds).length
    ) {
      requestHydrate = true;
    }
  }

  // 4. Формирование компактного дельта-ответа
  const since = body.since || {};
  const resp = {
    ok: true,
    serverNow: now,
    accountConflict,
    requestHydrate,
    meta: {
      stateTs: hub.stateTs,
      accTs: hub.accTs,
      chatTs: hub.chatTs,
      discTs: hub.discTs,
      revTs: hub.revTs,
      visitTs: hub.visitTs,
      voteTs: hub.voteTs
    },
    presence: Object.values(hub.presence),
    deletedChatIds: hub.deletedChatIds,
    deletedDiscIds: hub.deletedDiscIds
  };

  if (!since.stateTs || hub.stateTs > Number(since.stateTs)) {
    resp.state = hub.state;
  }
  if (!since.accTs || hub.accTs > Number(since.accTs)) {
    resp.accounts = hub.accounts;
  }
  if (!since.chatTs || hub.chatTs > Number(since.chatTs)) {
    resp.chat = hub.chat;
  }
  if (!since.discTs || hub.discTs > Number(since.discTs)) {
    resp.discussions = hub.discussions;
  }
  if (!since.revTs || hub.revTs > Number(since.revTs)) {
    resp.revisions = hub.revisions;
  }
  if (!since.visitTs || hub.visitTs > Number(since.visitTs)) {
    resp.visits = hub.visits;
    resp.visitsClearedAt = hub.visitsClearedAt;
  }
  if (!since.voteTs || hub.voteTs > Number(since.voteTs)) {
    resp.votes = hub.votes;
  }

  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(resp));
}

module.exports = function vercelHandler(req, res) {
  return handleSyncRequest(req, res, null);
};
module.exports.handleSyncRequest = handleSyncRequest;
module.exports.getHub = getHub;
