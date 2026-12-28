const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = parseInt(process.env.PORT || "8080", 10);
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // 4 MB safety guard for large canvas / scrapbook PNGs

// Load web client HTML files once on startup (with fallback message if missing)
function readHtmlFile(filename, fallback) {
  const full = path.join(PUBLIC_DIR, filename);
  if (fs.existsSync(full)) {
    return fs.readFileSync(full, "utf8");
  }
  return fallback;
}

const INDEX_HTML = readHtmlFile(
  "index.html",
  "<html><body style='font-family:sans-serif;background:#101728;color:#FFF2D7;padding:24px'><h1>Backseat Brush</h1><p>WebClient/index.html not found in public/.</p></body></html>"
);
const VIEWER_HTML = readHtmlFile(
  "viewer.html",
  "<html><body style='font-family:sans-serif;background:#101728;color:#FFF2D7;padding:24px'><h1>Backseat Brush Viewer</h1><p>viewer.html not found in public/.</p></body></html>"
);

// Active rooms: roomCode -> { code, hostWs, clients: Map<clientId, ws>, createdAt }
const rooms = new Map();

function safeSend(ws, data) {
  if (ws && ws.readyState === 1) {
    try {
      ws.send(data);
    } catch (_) {}
  }
}

function normalizeCode(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}

// HTTP Server (serves phone/browser companion UI + health check)
const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptimeSec: Math.floor(process.uptime()) }));
    return;
  }

  if (url.pathname === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }

  const html = url.pathname === "/viewer" ? VIEWER_HTML : INDEX_HTML;
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache"
  });
  res.end(html);
});

// WebSocket Server (handles BOTH Unity Host `/host?code=XXXX` and Phone/Browser Clients `/`)
const wss = new WebSocketServer({ server, maxPayload: MAX_PAYLOAD_BYTES });

wss.on("connection", (ws, req) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });

  if (url.pathname === "/host") {
    handleHostConnection(ws, url);
  } else {
    handlePlayerConnection(ws);
  }
});

function handleHostConnection(ws, url) {
  const code = normalizeCode(url.searchParams.get("code"));
  if (!code || code.length < 3) {
    safeSend(ws, JSON.stringify({ relay: "error", message: "Missing or invalid room code." }));
    ws.close(1008, "Invalid room code");
    return;
  }

  // If a previous host socket existed for this same code (e.g. fast reconnect), replace cleanly
  const existing = rooms.get(code);
  let room;
  if (existing) {
    try {
      if (existing.hostWs && existing.hostWs !== ws) {
        existing.hostWs._replaced = true;
        existing.hostWs.close(1000, "Replaced by reconnecting host");
      }
    } catch (_) {}
    existing.hostWs = ws;
    room = existing;
  } else {
    room = { code, hostWs: ws, clients: new Map(), createdAt: Date.now() };
    rooms.set(code, room);
  }

  console.log(`[Relay] Host registered room ${code} (active rooms: ${rooms.size})`);
  safeSend(ws, JSON.stringify({ relay: "host_ready", code }));

  ws.on("message", (rawData) => {
    let msg;
    try {
      msg = JSON.parse(rawData.toString("utf8"));
    } catch {
      return;
    }

    if (msg.relay === "ping") {
      safeSend(ws, JSON.stringify({ relay: "pong" }));
      return;
    }

    if (msg.relay === "send" && msg.to && typeof msg.payload === "string") {
      const target = room.clients.get(msg.to);
      if (target) safeSend(target, msg.payload);
      return;
    }

    if (msg.relay === "broadcast" && typeof msg.payload === "string") {
      for (const clientWs of room.clients.values()) {
        safeSend(clientWs, msg.payload);
      }
      return;
    }
  });

  ws.on("close", () => {
    if (ws._replaced) return;
    const current = rooms.get(code);
    if (current && current.hostWs === ws) {
      for (const clientWs of current.clients.values()) {
        safeSend(clientWs, JSON.stringify({ type: "join_error", message: "Host closed the room." }));
        try {
          clientWs.close(1000, "Host disconnected");
        } catch (_) {}
      }
      rooms.delete(code);
      console.log(`[Relay] Host closed room ${code} (active rooms: ${rooms.size})`);
    }
  });
}

function handlePlayerConnection(ws) {
  const clientId = "rly_" + crypto.randomBytes(4).toString("hex");
  let joinedRoomCode = null;

  ws.on("message", (rawData) => {
    const rawStr = rawData.toString("utf8");
    let parsed;
    try {
      parsed = JSON.parse(rawStr);
    } catch {
      return;
    }

    // Answer keepalive pings locally without waking Unity unnecessarily
    if (parsed.type === "ping") {
      safeSend(ws, JSON.stringify({ type: "pong" }));
      return;
    }

    // First join message binds this phone/browser client to the requested room
    if (parsed.type === "join") {
      const code = normalizeCode(parsed.roomCode);
      const room = rooms.get(code);
      if (!room || !room.hostWs || room.hostWs.readyState !== 1) {
        safeSend(
          ws,
          JSON.stringify({
            type: "join_error",
            message: "Room not found! Check the 4-letter code and make sure the host is in the lobby."
          })
        );
        return;
      }

      if (joinedRoomCode && joinedRoomCode !== code) {
        const oldRoom = rooms.get(joinedRoomCode);
        if (oldRoom) oldRoom.clients.delete(clientId);
      }

      joinedRoomCode = code;
      room.clients.set(clientId, ws);
      safeSend(room.hostWs, JSON.stringify({ relay: "client_msg", from: clientId, payload: rawStr }));
      return;
    }

    // Forward all other gameplay messages straight to the room's Unity host
    if (joinedRoomCode) {
      const room = rooms.get(joinedRoomCode);
      if (room && room.hostWs && room.hostWs.readyState === 1) {
        safeSend(room.hostWs, JSON.stringify({ relay: "client_msg", from: clientId, payload: rawStr }));
      }
    }
  });

  ws.on("close", () => {
    if (!joinedRoomCode) return;
    const room = rooms.get(joinedRoomCode);
    if (room) {
      room.clients.delete(clientId);
      if (room.hostWs && room.hostWs.readyState === 1) {
        safeSend(room.hostWs, JSON.stringify({ relay: "client_left", from: clientId }));
      }
    }
  });
}

// Keepalive ping every 25s so Render / Railway / Fly.io proxies never drop idle WebSockets
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      try {
        ws.terminate();
      } catch (_) {}
      return;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch (_) {}
  });
}, 25000);

wss.on("close", () => clearInterval(heartbeat));

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[Backseat Brush Relay] Listening on http://0.0.0.0:${PORT}`);
});
