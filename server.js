const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const ROOT_DIR = __dirname;
const STATE_FILE = path.join(ROOT_DIR, "state.json");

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
  ".ico": "image/x-icon"
};

// Разрешённые статические пути (чтобы не отдавать server.js, .git и т.д.)
const ALLOWED_FILES = new Set(["/index.html", "/styles.css", "/app.js", "/state.json"]);
const ALLOWED_PREFIXES = ["/assets/", "/vendor/"];

let currentState = null;
try {
  currentState = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
} catch (_) {
  currentState = null;
}

const roomStates = new Map();
const roomVotes = new Map();
let saveTimer = null;

function isCustomRoom(channel) {
  return String(channel || "").startsWith("voc-holonet-room-");
}

function getChannelState(channel) {
  if (isCustomRoom(channel)) {
    return roomStates.get(channel) || currentState;
  }
  return currentState;
}

function setChannelState(channel, nextState, shouldPersistDisk) {
  if (isCustomRoom(channel)) {
    roomStates.set(channel, nextState);
    return;
  }
  currentState = nextState;
  if (shouldPersistDisk) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        fs.writeFileSync(STATE_FILE, JSON.stringify(currentState, null, 2), "utf8");
      } catch (err) {
        console.error("Failed to save state.json:", err.message);
      }
    }, 250);
  }
}

function getChannelVotes(channel) {
  if (!roomVotes.has(channel)) roomVotes.set(channel, {});
  return roomVotes.get(channel);
}

const server = http.createServer((req, res) => {
  // Разрешаем любые хосты и встраивание в Live Preview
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

  if (pathname === "/api/state" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(currentState || {}));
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
    // SPA fallback на index.html для любых чистых ссылок
    if (!path.extname(normalized)) {
      const indexFile = path.join(ROOT_DIR, "index.html");
      fs.readFile(indexFile, (err, data) => {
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
    const cacheHeader =
      ext === ".jpg" || ext === ".png" || ext === ".webp"
        ? "public, max-age=3600"
        : "no-cache";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": cacheHeader
    });
    res.end(data);
  });
});

// WebSocket сервер для мгновенной синхронизации правок и участников
const wss = new WebSocketServer({ noServer: true });
const clientMeta = new Map(); // ws -> { id, name, isEditor, channel }

function getPresenceList(channel) {
  const map = new Map();
  for (const [, meta] of clientMeta.entries()) {
    if (meta.channel === channel && meta.id) {
      map.set(meta.id, {
        id: meta.id,
        name: meta.name || "Гость",
        isEditor: Boolean(meta.isEditor)
      });
    }
  }
  return Array.from(map.values());
}

function broadcastToChannel(channel, payloadObj, excludeWs) {
  const raw = JSON.stringify(payloadObj);
  for (const [client, meta] of clientMeta.entries()) {
    if (client !== excludeWs && client.readyState === 1 && meta.channel === channel) {
      client.send(raw);
    }
  }
}

server.on("upgrade", (request, socket, head) => {
  const parsed = new URL(request.url || "/ws", `http://${request.headers.host || "localhost"}`);
  if (parsed.pathname !== "/ws") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    ws.channel = parsed.searchParams.get("channel") || "default";
    wss.emit("connection", ws, request);
  });
});

wss.on("connection", (ws) => {
  const channel = ws.channel || "default";
  clientMeta.set(ws, { id: null, name: "Гость", isEditor: false, channel });

  // Сразу отправляем актуальное состояние, голоса и онлайн-список
  ws.send(
    JSON.stringify({
      type: "init",
      state: getChannelState(channel),
      votes: getChannelVotes(channel),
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
        clientMeta.set(ws, {
          id: pkt.user.id,
          name: String(pkt.user.name || "Гость").slice(0, 32),
          isEditor: Boolean(pkt.user.isEditor),
          channel
        });
      }
      broadcastToChannel(channel, pkt, ws);
    } else if (pkt.type === "state_live") {
      if (pkt.state && pkt.state.articles) {
        setChannelState(channel, pkt.state, false);
      }
      broadcastToChannel(channel, pkt, ws);
    } else if (pkt.type === "state_commit") {
      if (pkt.state && pkt.state.articles) {
        setChannelState(channel, pkt.state, true);
      }
      broadcastToChannel(channel, pkt, ws);
    } else if (pkt.type === "vote" && pkt.voterId) {
      const votes = getChannelVotes(channel);
      if (pkt.choice === "left" || pkt.choice === "right") {
        votes[pkt.voterId] = pkt.choice;
      } else {
        delete votes[pkt.voterId];
      }
      broadcastToChannel(channel, pkt, ws);
    } else if (pkt.type === "votes_reset") {
      roomVotes.set(channel, {});
      broadcastToChannel(channel, pkt, ws);
    }
  });

  ws.on("close", () => {
    const meta = clientMeta.get(ws);
    clientMeta.delete(ws);
    if (meta && meta.id) {
      // Проверяем, не осталось ли другой вкладки того же пользователя
      const stillHere = Array.from(clientMeta.values()).some(
        (m) => m.channel === channel && m.id === meta.id
      );
      if (!stillHere) {
        broadcastToChannel(
          channel,
          {
            type: "presence",
            user: { id: meta.id, name: meta.name, isEditor: false },
            offline: true
          },
          null
        );
      }
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`VOICE OF CORUSCANT HoloNet Server listening on http://${HOST}:${PORT}`);
});
