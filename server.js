const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const { handleSyncRequest, getHub } = require("./api/sync");

const PORT = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
const HOST = "0.0.0.0";
const ROOT_DIR = __dirname;
const DATA_DIR = process.env.VOC_DATA_DIR || ROOT_DIR;
fs.mkdirSync(DATA_DIR, { recursive: true });
const STATE_FILE = path.join(ROOT_DIR, "state.json");
const RUNTIME_FILE = path.join(DATA_DIR, ".runtime-sync.json");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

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

const ALLOWED_FILES = new Set(["/favicon.svg", "/ai.html", "/ai-page.js", "/ai.css", "/suggest.html", "/suggest-page.js", "/suggest.css", "/editorial.html", "/editorial-page.js", "/workflow.css", "/index.html", "/styles.css", "/app.js", "/state.json", "/sync-config.js", "/build.json", "/discord-config.js", "/cloud/discord-app.sql", "/cloud/DISCORD-APP.md", "/cloud/profiles.sql", "/cloud/storage.sql", "/cloud/discord.sql", "/cloud/COMMUNITY.md"]);
const ALLOWED_PREFIXES = ["/assets/", "/vendor/"];

// HTTP and WebSocket MUST share the very same hub, including tombstones and cursors.
const hub = getHub();
try {
  if (fs.existsSync(RUNTIME_FILE)) {
    const saved = JSON.parse(fs.readFileSync(RUNTIME_FILE, "utf8"));
    Object.assign(hub, saved);
    hub.presence = {}; // sockets from a previous process are no longer online
  } else {
    const legacy = path.join(DATA_DIR, "visits-runtime.json");
    if (fs.existsSync(legacy)) Object.assign(hub, JSON.parse(fs.readFileSync(legacy, "utf8")));
  }
} catch (err) {
  // Never silently start an empty writable room after losing/corrupting durable state.
  console.error("Cannot restore sync store:", err.message);
  process.exit(1);
}

function snapshot() {
  return { type: "init", state: hub.state, accounts: hub.accounts, chat: hub.chat,
    discussions: hub.discussions, deletedChatIds: hub.deletedChatIds, deletedDiscIds: hub.deletedDiscIds,
    revisions: hub.revisions, visits: hub.visits, votes: hub.votes, presence: Object.values(hub.presence) };
}

const syncHooks = {
  onRuntimeChanged: () => {
    // Atomic replacement; acknowledge HTTP/WS only AFTER the data has been written.
    const tmp = RUNTIME_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(hub), "utf8");
    fs.renameSync(tmp, RUNTIME_FILE);
    broadcast(null, snapshot(), null);
  }
};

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

  if (pathname === "/sync-config.js") {
    res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" });
    const config = fs.readFileSync(path.join(ROOT_DIR, "sync-config.js"), "utf8");
    res.end(config + '\nif (!window.VOC_SYNC_CONFIG.relayUrl && !window.VOC_SYNC_CONFIG.supabase?.url) window.VOC_SYNC_CONFIG.authoritative = true;');
    return;
  }

  if (pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, clients: wss.clients.size }));
    return;
  }

  if (pathname === "/api/sync") {
    handleSyncRequest(req, res, syncHooks).catch((err) => {
      console.error("Sync failed:", err.message);
      if (!res.headersSent) res.writeHead(503);
      res.end(JSON.stringify({ ok: false, error: "Sync unavailable" }));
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

  if (normalized === "/state.json" && hub.state) {
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(hub.state));
    return;
  }

  const filePath = normalized.startsWith("/assets/uploads/")
    ? path.join(UPLOADS_DIR, path.basename(normalized)) : path.join(ROOT_DIR, normalized);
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
    if (client !== excludeWs && client.readyState === 1 && (channel === null || meta.channel === channel)) {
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

  ws.send(JSON.stringify(snapshot()));

  ws.on("message", async (rawBuf) => {
    let pkt;
    try { pkt = JSON.parse(rawBuf.toString()); } catch (_) { return; }
    if (!pkt || typeof pkt !== "object") return;
    if (pkt.type === "presence" && pkt.user && pkt.user.id) {
      clientMeta.set(ws, Object.assign({}, pkt.user, { channel }));
      if (pkt.offline) delete hub.presence[pkt.user.id];
      else hub.presence[pkt.user.id] = Object.assign({}, pkt.user, { lastSeen: Date.now() });
      broadcast(null, pkt, ws);
      return;
    }
    try {
      // Same reducer, deduplication, deletion rules and persistence as POST /api/sync.
      await handleSyncRequest({ method: "POST", body: { events: [pkt] } }, {
        setHeader() {},
        end(raw) {
          const result = JSON.parse(raw);
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: "sync_ack", msgId: pkt.msgId, ok: result.ok }));
        }
      }, syncHooks);
    } catch (err) {
      console.error("WS sync failed:", err.message);
    }
  });

  ws.on("close", () => {
    const meta = clientMeta.get(ws);
    clientMeta.delete(ws);
    if (meta && meta.id) {
      const stillConnected = Array.from(clientMeta.values()).some(
        (m) => m.channel === channel && m.id === meta.id
      );
      if (!stillConnected) {
        delete hub.presence[meta.id];
        broadcast(null, { type: "presence", user: { id: meta.id }, offline: true }, null);
      }
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`VOICE OF CORUSCANT Server listening on http://${HOST}:${server.address().port}`);
});
