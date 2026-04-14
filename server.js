const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, "public")));

const onlineUsers = new Map();
const messages = new Map();

function getConversationKey(a, b) {
  return [a, b].sort((x, y) => x.localeCompare(y)).join("::");
}

function buildOnlineUsersPayload() {
  return Array.from(onlineUsers.entries())
    .map(([socketId, user]) => ({ socketId, username: user.username }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

function getConversationHistory(userA, userB) {
  const key = getConversationKey(userA, userB);
  return messages.get(key) || [];
}

function saveMessage(from, to, content) {
  const key = getConversationKey(from, to);
  const history = messages.get(key) || [];

  history.push({
    from,
    to,
    content,
    timestamp: Date.now(),
  });

  if (history.length > 100) {
    history.shift();
  }

  messages.set(key, history);
}

io.on("connection", (socket) => {
  socket.on("login", ({ username }, callback) => {
    const trimmed = String(username || "").trim();

    if (!trimmed) {
      callback?.({ ok: false, message: "昵称不能为空" });
      return;
    }

    const duplicate = Array.from(onlineUsers.values()).some(
      (user) => user.username === trimmed
    );

    if (duplicate) {
      callback?.({ ok: false, message: "昵称已存在，请换一个" });
      return;
    }

    onlineUsers.set(socket.id, { username: trimmed });
    callback?.({ ok: true, username: trimmed });
    io.emit("online-users", buildOnlineUsersPayload());
  });

  socket.on("private-message", ({ toSocketId, content }, callback) => {
    const sender = onlineUsers.get(socket.id);
    const receiver = onlineUsers.get(toSocketId);
    const messageText = String(content || "").trim();

    if (!sender) {
      callback?.({ ok: false, message: "请先登录" });
      return;
    }

    if (!receiver) {
      callback?.({ ok: false, message: "对方已离线" });
      return;
    }

    if (!messageText) {
      callback?.({ ok: false, message: "消息不能为空" });
      return;
    }

    const payload = {
      fromSocketId: socket.id,
      from: sender.username,
      toSocketId,
      to: receiver.username,
      content: messageText,
      timestamp: Date.now(),
    };

    saveMessage(sender.username, receiver.username, messageText);
    socket.emit("private-message", payload);
    io.to(toSocketId).emit("private-message", payload);
    callback?.({ ok: true });
  });

  socket.on("load-conversation", ({ withSocketId }, callback) => {
    const me = onlineUsers.get(socket.id);
    const peer = onlineUsers.get(withSocketId);

    if (!me) {
      callback?.({ ok: false, message: "请先登录" });
      return;
    }

    if (!peer) {
      callback?.({ ok: false, message: "对方不在线，无法读取会话" });
      return;
    }

    const history = getConversationHistory(me.username, peer.username);
    callback?.({
      ok: true,
      messages: history,
      peer: { socketId: withSocketId, username: peer.username },
    });
  });

  socket.on("disconnect", () => {
    onlineUsers.delete(socket.id);
    io.emit("online-users", buildOnlineUsersPayload());
  });
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`LightChat web server running at http://localhost:${PORT}`);
});
