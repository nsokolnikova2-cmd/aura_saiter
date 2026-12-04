const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const { handleSyncRequest, getHub } = require("./api/sync");

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const ROOT_DIR = __dirname;
const STATE_FILE = path.join(ROOT_DIR, "state.json");
const RUNTIME_FILE = path.join(ROOT_DIR, "visits-runtime.json");
const UPLOADS_DIR = path.join(ROOT_DIR, "assets", "uploads");

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "video/ogg"
};

const ALLOWED_FILES = new Set(["/index.html", "/styles.css", "/app.js", "/state.json"]);
const ALLOWED_PREFIXES = ["/assets/", "/vendor/"];

let currentState = null;
try {
  currentState = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
} catch (err) {
  console.error("Failed to read state.json:", err.message);
  currentState = {};
}

let runtimeStore = {
  accounts: {},
  chat: [],
  discussions: [],
  visits: [],
  revisions: [],
  votes: {}
};

try {
  if (fs.existsSync(RUNTIME_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(RUNTIME_FILE, "utf8"));
    runtimeStore = Object.assign(runtimeStore, parsed);
  }
} catch (_) {}

let stateSaveTimer = null;
let runtimeSaveTimer = null;

function persistState(nextState) {
  currentState = nextState;
  clearTimeout(stateSaveTimer);
  stateSaveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(STATE_FILE, JSON.stringify(currentState, null, 2), "utf8");
    } catch (e) {
      console.error("Error writing state.json:", e.message);
    }
  }, 250);
}

function persistRuntime() {
  clearTimeout(runtimeSaveTimer);
  runtimeSaveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(RUNTIME_FILE, JSON.stringify(runtimeStore, null, 2), "utf8");
    } catch (e) {
      console.error("Error writing runtime store:", e.message);
    }
  }, 350);
}

function mergeById(existingArr, incomingArr, maxItems, sortAsc) {
  const map = new Map();
  (existingArr || []).forEach((item) => {
    if (item && item.id) map.set(item.id, item);
  });
  (incomingArr || []).forEach((item) => {
    if (item && item.id) {
      const prev = map.get(item.id);
      map.set(item.id, prev ? Object.assign({}, prev, item) : item);
    }
  });
  const list = Array.from(map.values()).sort((a, b) =>
    sortAsc ? (a.ts || 0) - (b.ts || 0) : (b.ts || 0) - (a.ts || 0)
  );
  return sortAsc ? list.slice(-maxItems) : list.slice(0, maxItems);
}

function isUserBanned(senderId, accountKey) {
  const banned = (currentState && currentState.bannedUsers) || {};
  if (senderId && banned[senderId]) return true;
  if (accountKey && banned["acc:" + accountKey.toLowerCase()]) return true;
  return false;
}

const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  let pathname = decodeURIComponent(parsedUrl.pathname);

  if (pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, clients: wss.clients.size }));
    return;
  }

  if (pathname === "/api/sync") {
    const hub = getHub();
    if (currentState && (Number(currentState.updatedAt) || 0) > hub.stateTs) {
      hub.state = currentState;
      hub.stateTs = Number(currentState.updatedAt);
    }
    handleSyncRequest(req, res, {
      onStateCommit: (nextSt) => {
        persistState(nextSt);
        broadcast("voc_holonet_v4_republic_2026_12", { type: "state_commit", state: nextSt }, null);
      },
      onRuntimeChanged: (h) => {
        runtimeStore.accounts = h.accounts;
        runtimeStore.chat = h.chat;
        runtimeStore.discussions = h.discussions;
        runtimeStore.revisions = h.revisions;
        runtimeStore.visits = h.visits;
        runtimeStore.votes = h.votes;
        persistRuntime();
      }
    });
    return;
  }

  if (pathname === "/api/upload" && req.method === "POST") {
    let body = "";
    let size = 0;
    const MAX_BYTES = 22 * 1024 * 1024; // до 22 МБ для видео/фото
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        req.destroy();
        return;
      }
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      try {
        const payload = JSON.parse(body);
        const dataUrl = String(payload.dataUrl || "");
        const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+|video\/(?:mp4|webm|ogg));base64,(.+)$/);
        if (!match) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "Неподдерживаемый формат файла" }));
          return;
        }
        const mime = match[1];
        const b64 = match[2];
        let ext = ".bin";
        if (mime.includes("jpeg") || mime.includes("jpg")) ext = ".jpg";
        else if (mime.includes("png")) ext = ".png";
        else if (mime.includes("webp")) ext = ".webp";
        else if (mime.includes("gif")) ext = ".gif";
        else if (mime.includes("mp4")) ext = ".mp4";
        else if (mime.includes("webm")) ext = ".webm";
        else if (mime.includes("ogg")) ext = ".ogg";

        const fileName = `media_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`;
        const outPath = path.join(UPLOADS_DIR, fileName);
        fs.writeFileSync(outPath, Buffer.from(b64, "base64"));
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, url: `assets/uploads/${fileName}` }));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Ошибка загрузки" }));
      }
    });
    return;
  }

  if (pathname === "/") {
    pathname = "/index.html";
  }

  const normalized = path.posix.normalize(pathname);
  const isAllowed =
    ALLOWED_FILES.has(normalized) ||
    ALLOWED_PREFIXES.some((prefix) => normalized.startsWith(prefix));

  if (!isAllowed || normalized.includes("..")) {
    if (!path.extname(normalized)) {
      fs.readFile(path.join(ROOT_DIR, "index.html"), (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(data);
      });
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  if (normalized === "/state.json" && currentState) {
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(currentState));
    return;
  }

  const filePath = path.join(ROOT_DIR, normalized);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": ext === ".html" || ext === ".json" || ext === ".js" || ext === ".css" ? "no-cache" : "public, max-age=3600"
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
const clientMeta = new Map();

function getPresenceList(channel) {
  const map = new Map();
  for (const [, meta] of clientMeta.entries()) {
    if (meta.channel === channel && meta.id) {
      map.set(meta.id, meta);
    }
  }
  return Array.from(map.values());
}

function broadcast(channel, pkt, excludeWs) {
  const raw = JSON.stringify(pkt);
  for (const [client, meta] of clientMeta.entries()) {
    if (client !== excludeWs && client.readyState === 1 && meta.channel === channel) {
      client.send(raw);
    }
  }
}

server.on("upgrade", (req, socket, head) => {
  const parsed = new URL(req.url || "/ws", `http://${req.headers.host || "localhost"}`);
  if (parsed.pathname !== "/ws") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.channel = parsed.searchParams.get("channel") || "default";
    wss.emit("connection", ws);
  });
});

wss.on("connection", (ws) => {
  const channel = ws.channel || "default";
  clientMeta.set(ws, { id: null, channel });

  ws.send(
    JSON.stringify({
      type: "init",
      state: currentState,
      accounts: runtimeStore.accounts,
      chat: runtimeStore.chat,
      discussions: runtimeStore.discussions,
      visits: runtimeStore.visits,
      revisions: runtimeStore.revisions,
      votes: runtimeStore.votes,
      presence: getPresenceList(channel)
    })
  );

  ws.on("message", (rawBuf) => {
    let pkt;
    try {
      pkt = JSON.parse(rawBuf.toString());
    } catch (_) {
      return;
    }
    if (!pkt || typeof pkt !== "object") return;

    if (pkt.type === "presence" && pkt.user && pkt.user.id) {
      if (pkt.offline) {
        clientMeta.delete(ws);
      } else {
        clientMeta.set(ws, Object.assign({}, pkt.user, { channel }));
      }
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "visit_entry" && pkt.entry && pkt.entry.id) {
      runtimeStore.visits = mergeById(runtimeStore.visits, [pkt.entry], 120, false);
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "visits_clear") {
      runtimeStore.visits = [];
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "account_register" && pkt.account && pkt.account.key) {
      const k = String(pkt.account.key).toLowerCase();
      if (!runtimeStore.accounts[k]) {
        runtimeStore.accounts[k] = pkt.account;
        persistRuntime();
      }
      broadcast(channel, { type: "accounts_sync", accounts: runtimeStore.accounts, msgId: pkt.msgId }, null);
    } else if (pkt.type === "chat_msg" && pkt.message && pkt.message.id) {
      if (isUserBanned(pkt.message.senderId, pkt.message.accountKey)) return;
      runtimeStore.chat = mergeById(runtimeStore.chat, [pkt.message], 100, true);
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "chat_delete" && pkt.id) {
      runtimeStore.chat = runtimeStore.chat.filter((m) => m.id !== pkt.id);
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "disc_msg" && pkt.comment && pkt.comment.id) {
      if (isUserBanned(pkt.comment.senderId, pkt.comment.accountKey)) return;
      runtimeStore.discussions = mergeById(runtimeStore.discussions, [pkt.comment], 150, true);
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "disc_delete" && pkt.id) {
      runtimeStore.discussions = runtimeStore.discussions.filter((c) => c.id !== pkt.id);
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "revision_add" && pkt.revision && pkt.revision.id) {
      runtimeStore.revisions = mergeById(runtimeStore.revisions, [pkt.revision], 40, false);
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "state_live") {
      if (pkt.state && pkt.state.articles) {
        currentState = pkt.state;
      }
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "state_commit") {
      if (pkt.state && pkt.state.articles) {
        persistState(pkt.state);
      }
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "vote" && pkt.pollId && pkt.voterId) {
      if (!runtimeStore.votes[pkt.pollId]) runtimeStore.votes[pkt.pollId] = {};
      if (pkt.choice === "left" || pkt.choice === "right") {
        runtimeStore.votes[pkt.pollId][pkt.voterId] = pkt.choice;
      } else {
        delete runtimeStore.votes[pkt.pollId][pkt.voterId];
      }
      persistRuntime();
      broadcast(channel, pkt, ws);
    } else if (pkt.type === "votes_reset" && pkt.pollId) {
      runtimeStore.votes[pkt.pollId] = {};
      persistRuntime();
      broadcast(channel, pkt, ws);
    }
  });

  ws.on("close", () => {
    const meta = clientMeta.get(ws);
    clientMeta.delete(ws);
    if (meta && meta.id) {
      if (meta.visitId) {
        const v = runtimeStore.visits.find((x) => x.id === meta.visitId);
        if (v && !v.leftAt) {
          v.leftAt = Date.now();
          persistRuntime();
          broadcast(channel, { type: "visit_entry", entry: v }, null);
        }
      }
      const stillConnected = Array.from(clientMeta.values()).some(
        (m) => m.channel === channel && m.id === meta.id
      );
      if (!stillConnected) {
        broadcast(channel, { type: "presence", user: { id: meta.id }, offline: true }, null);
      }
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`VOICE OF CORUSCANT Server listening on http://${HOST}:${PORT}`);
});
