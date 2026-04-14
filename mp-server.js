const express = require("express");
const http = require("http");
const path = require("path");
const Database = require("better-sqlite3");
const { WebSocketServer } = require("ws");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

const PORT = process.env.MP_PORT || 3100;
const RECALL_WINDOW_MS = 2 * 60 * 1000;
const MAX_HISTORY_PER_CONVERSATION = 100;

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const dbPath = path.join(__dirname, "light-chat.db");
const db = new Database(dbPath);
db.exec(`
  CREATE TABLE IF NOT EXISTS profiles (
    username TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    avatar TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

const stmtGetProfile = db.prepare(
  "SELECT username, display_name as displayName, avatar, updated_at as updatedAt FROM profiles WHERE username = ?"
);
const stmtUpsertProfile = db.prepare(`
  INSERT INTO profiles (username, display_name, avatar, updated_at)
  VALUES (@username, @displayName, @avatar, @updatedAt)
  ON CONFLICT(username) DO UPDATE SET
    display_name = excluded.display_name,
    avatar = excluded.avatar,
    updated_at = excluded.updated_at
`);

const clients = new Map();
const messages = new Map();

function nowTs() {
  return Date.now();
}

function normalizeUsername(raw) {
  return String(raw || "").trim();
}

function normalizeDisplayName(raw, fallback) {
  const text = String(raw || "").trim();
  return text || fallback;
}

function normalizeAvatar(raw, fallback) {
  const text = String(raw || "").trim();
  return text || fallback;
}

function isValidUsername(username) {
  return !!username && username.length <= 20;
}

function isValidDisplayName(displayName) {
  return !!displayName && displayName.length <= 20;
}

function isValidAvatar(avatar) {
  return !!avatar && avatar.length <= 4;
}

function generateDefaultAvatar(seed) {
  const avatars = ["😀", "😎", "🤖", "🐼", "🦊", "🐯", "🐧", "🐳", "🐱", "🐶"];
  let hash = 0;
  for (const ch of seed) {
    hash += ch.charCodeAt(0);
  }
  return avatars[hash % avatars.length];
}

function getProfile(username) {
  return stmtGetProfile.get(username) || null;
}

function getOrCreateProfile(username) {
  const existing = getProfile(username);
  if (existing) {
    return existing;
  }
  const next = {
    username,
    displayName: username,
    avatar: generateDefaultAvatar(username),
    updatedAt: nowTs(),
  };
  stmtUpsertProfile.run(next);
  return next;
}

function saveProfile(username, displayName, avatar) {
  const next = {
    username,
    displayName: normalizeDisplayName(displayName, username),
    avatar: normalizeAvatar(avatar, generateDefaultAvatar(username)),
    updatedAt: nowTs(),
  };
  stmtUpsertProfile.run(next);
  return getProfile(username);
}

function getConversationKey(a, b) {
  return [a, b].sort((x, y) => x.localeCompare(y)).join("::");
}

function safeSend(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function findClientByUsername(username) {
  for (const [ws, user] of clients.entries()) {
    if (user.username === username) {
      return { ws, user };
    }
  }
  return null;
}

function onlineUsersPayload(excludeUsername = "") {
  return Array.from(clients.values())
    .filter((x) => x.username && x.username !== excludeUsername)
    .map((x) => ({
      username: x.username,
      displayName: x.displayName,
      avatar: x.avatar,
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function broadcastUsers() {
  for (const [ws, user] of clients.entries()) {
    safeSend(ws, {
      type: "users_update",
      users: onlineUsersPayload(user.username),
    });
  }
}

function resolveUserView(username) {
  const online = findClientByUsername(username);
  if (online) {
    return {
      username: online.user.username,
      displayName: online.user.displayName,
      avatar: online.user.avatar,
    };
  }
  const profile = getOrCreateProfile(username);
  return {
    username: profile.username,
    displayName: profile.displayName,
    avatar: profile.avatar,
  };
}

function toWireMessage(entry) {
  const fromUser = resolveUserView(entry.from);
  const toUser = resolveUserView(entry.to);
  return {
    type: "private_message",
    id: entry.id,
    from: entry.from,
    fromDisplayName: fromUser.displayName,
    fromAvatar: fromUser.avatar,
    to: entry.to,
    toDisplayName: toUser.displayName,
    toAvatar: toUser.avatar,
    content: entry.content,
    recalled: !!entry.recalled,
    recalledAt: entry.recalledAt || 0,
    timestamp: entry.timestamp,
  };
}

function saveMessage(from, to, content) {
  const key = getConversationKey(from, to);
  const history = messages.get(key) || [];
  const item = {
    id: `${nowTs()}-${Math.random().toString(36).slice(2, 10)}`,
    from,
    to,
    content,
    timestamp: nowTs(),
    recalled: false,
    recalledAt: 0,
  };
  history.push(item);
  if (history.length > MAX_HISTORY_PER_CONVERSATION) {
    history.shift();
  }
  messages.set(key, history);
  return item;
}

function findMessage(from, to, messageId) {
  const key = getConversationKey(from, to);
  const history = messages.get(key) || [];
  const idx = history.findIndex((x) => x.id === messageId);
  if (idx < 0) {
    return null;
  }
  return { key, idx, entry: history[idx], history };
}

function recallMessage(from, to, messageId) {
  const found = findMessage(from, to, messageId);
  if (!found) {
    return { ok: false, message: "未找到消息" };
  }
  if (found.entry.from !== from) {
    return { ok: false, message: "只能撤回自己发送的消息" };
  }
  if (found.entry.recalled) {
    return { ok: false, message: "消息已撤回" };
  }
  if (nowTs() - found.entry.timestamp > RECALL_WINDOW_MS) {
    return { ok: false, message: "超过撤回时限（2分钟）" };
  }
  found.history[found.idx] = {
    ...found.entry,
    recalled: true,
    recalledAt: nowTs(),
    content: "",
  };
  messages.set(found.key, found.history);
  return { ok: true, entry: found.history[found.idx] };
}

app.get("/api/users", (req, res) => {
  const me = normalizeUsername(req.query.me);
  res.json({
    ok: true,
    users: onlineUsersPayload(me),
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "light-chat-mini-server",
    port: PORT,
    now: nowTs(),
  });
});

app.get("/api/history", (req, res) => {
  const me = normalizeUsername(req.query.me);
  const peer = normalizeUsername(req.query.peer);

  if (!me || !peer) {
    res.status(400).json({ ok: false, message: "缺少 me 或 peer 参数" });
    return;
  }

  const key = getConversationKey(me, peer);
  res.json({
    ok: true,
    messages: (messages.get(key) || []).map(toWireMessage),
  });
});

app.get("/api/profile", (req, res) => {
  const username = normalizeUsername(req.query.username);
  if (!username) {
    res.status(400).json({ ok: false, message: "缺少 username 参数" });
    return;
  }
  const profile = getOrCreateProfile(username);
  res.json({ ok: true, profile });
});

app.post("/api/profile", (req, res) => {
  const body = req.body || {};
  const username = normalizeUsername(body.username);
  const displayName = String(body.displayName || "").trim();
  const avatar = String(body.avatar || "").trim();

  if (!isValidUsername(username)) {
    res.status(400).json({ ok: false, message: "用户名不合法" });
    return;
  }
  if (!isValidDisplayName(displayName)) {
    res.status(400).json({ ok: false, message: "昵称长度需在1-20之间" });
    return;
  }
  if (!isValidAvatar(avatar)) {
    res.status(400).json({ ok: false, message: "头像建议1-4个字符" });
    return;
  }

  const profile = saveProfile(username, displayName, avatar);
  for (const [ws, user] of clients.entries()) {
    if (user.username === username) {
      clients.set(ws, {
        ...user,
        displayName: profile.displayName,
        avatar: profile.avatar,
      });
      safeSend(ws, { type: "profile_updated", profile });
    }
  }
  broadcastUsers();
  res.json({ ok: true, profile });
});

app.use((error, req, res, next) => {
  if (error && error.type === "entity.parse.failed") {
    res.status(400).json({ ok: false, message: "JSON 请求体格式错误" });
    return;
  }
  next(error);
});

wss.on("connection", (ws) => {
  clients.set(ws, { username: "", displayName: "", avatar: "" });

  ws.on("message", (buffer) => {
    let payload;
    try {
      payload = JSON.parse(String(buffer));
    } catch (error) {
      safeSend(ws, { type: "error", message: "消息格式错误" });
      return;
    }

    if (payload.type === "login") {
      const username = normalizeUsername(payload.username);
      if (!isValidUsername(username)) {
        safeSend(ws, { type: "login_error", message: "昵称不合法（1-20字）" });
        return;
      }

      const duplicate = Array.from(clients.values()).some(
        (x) => x.username === username
      );
      if (duplicate) {
        safeSend(ws, { type: "login_error", message: "账号已在线，请稍后重试" });
        return;
      }

      const profile = getOrCreateProfile(username);
      clients.set(ws, {
        username,
        displayName: profile.displayName,
        avatar: profile.avatar,
      });
      safeSend(ws, {
        type: "login_success",
        username,
        profile,
        users: onlineUsersPayload(username),
      });
      broadcastUsers();
      return;
    }

    const me = clients.get(ws);
    if (!me || !me.username) {
      safeSend(ws, { type: "error", message: "请先登录" });
      return;
    }

    if (payload.type === "private_message") {
      const to = normalizeUsername(payload.to);
      const content = String(payload.content || "").trim();

      if (!to || !content) {
        safeSend(ws, { type: "error", message: "消息参数不完整" });
        return;
      }

      const target = findClientByUsername(to);
      if (!target) {
        safeSend(ws, { type: "error", message: "对方不在线" });
        return;
      }

      const saved = saveMessage(me.username, to, content);
      const wireMessage = toWireMessage(saved);
      safeSend(ws, wireMessage);
      safeSend(target.ws, wireMessage);
      return;
    }

    if (payload.type === "recall_message") {
      const to = normalizeUsername(payload.to);
      const messageId = String(payload.messageId || "").trim();
      if (!to || !messageId) {
        safeSend(ws, { type: "error", message: "撤回参数不完整" });
        return;
      }
      const result = recallMessage(me.username, to, messageId);
      if (!result.ok) {
        safeSend(ws, { type: "error", message: result.message });
        return;
      }
      const target = findClientByUsername(to);
      const recalledEvent = {
        type: "message_recalled",
        messageId,
        from: me.username,
        to,
        recalledAt: result.entry.recalledAt,
      };
      safeSend(ws, recalledEvent);
      if (target) {
        safeSend(target.ws, recalledEvent);
      }
    }
  });

  ws.on("close", () => {
    clients.delete(ws);
    broadcastUsers();
  });
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Mini program chat server: http://localhost:${PORT}`);
});
