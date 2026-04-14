const socket = io();

const loginModal = document.getElementById("loginModal");
const usernameInput = document.getElementById("usernameInput");
const loginBtn = document.getElementById("loginBtn");
const loginError = document.getElementById("loginError");

const meName = document.getElementById("meName");
const userList = document.getElementById("userList");
const chatTitle = document.getElementById("chatTitle");
const messagesEl = document.getElementById("messages");
const messageInput = document.getElementById("messageInput");
const sendBtn = document.getElementById("sendBtn");

let me = "";
let activePeer = null;
let onlineUsers = [];
const localConversations = new Map();

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderMessages(items) {
  messagesEl.innerHTML = "";

  if (!activePeer) {
    return;
  }

  items.forEach((item) => {
    const isMe = item.from === me;
    const bubble = document.createElement("div");
    bubble.className = `bubble ${isMe ? "me" : "peer"}`;
    bubble.innerHTML = `
      <div>${item.content}</div>
      <div class="bubble-meta">${isMe ? "我" : item.from} · ${formatTime(item.timestamp)}</div>
    `;
    messagesEl.appendChild(bubble);
  });

  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function getCurrentConversation() {
  if (!activePeer) {
    return [];
  }
  return localConversations.get(activePeer.username) || [];
}

function setCurrentConversation(items) {
  if (!activePeer) {
    return;
  }
  localConversations.set(activePeer.username, items);
}

function renderUserList() {
  userList.innerHTML = "";

  onlineUsers.forEach((user) => {
    if (user.username === me) {
      return;
    }

    const li = document.createElement("li");
    li.className = `user-item ${
      activePeer?.socketId === user.socketId ? "active" : ""
    }`;
    li.textContent = user.username;
    li.addEventListener("click", () => selectPeer(user));
    userList.appendChild(li);
  });
}

function selectPeer(user) {
  activePeer = user;
  chatTitle.textContent = `与 ${user.username} 聊天中`;
  messageInput.disabled = false;
  sendBtn.disabled = false;
  renderUserList();

  socket.emit("load-conversation", { withSocketId: user.socketId }, (res) => {
    if (!res?.ok) {
      chatTitle.textContent = res?.message || "无法加载会话";
      return;
    }
    setCurrentConversation(res.messages || []);
    renderMessages(getCurrentConversation());
  });
}

function appendMessage(message) {
  const peerName = message.from === me ? message.to : message.from;
  const list = localConversations.get(peerName) || [];
  list.push(message);
  localConversations.set(peerName, list);

  if (activePeer?.username === peerName) {
    renderMessages(list);
  }
}

function doLogin() {
  const username = usernameInput.value.trim();
  loginError.textContent = "";

  socket.emit("login", { username }, (res) => {
    if (!res?.ok) {
      loginError.textContent = res?.message || "登录失败";
      return;
    }

    me = res.username;
    meName.textContent = me;
    loginModal.classList.add("hidden");
  });
}

function doSendMessage() {
  const content = messageInput.value.trim();
  if (!content || !activePeer) {
    return;
  }

  socket.emit(
    "private-message",
    { toSocketId: activePeer.socketId, content },
    (res) => {
      if (!res?.ok) {
        chatTitle.textContent = res?.message || "发送失败";
        return;
      }
      messageInput.value = "";
      messageInput.focus();
    }
  );
}

loginBtn.addEventListener("click", doLogin);
usernameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    doLogin();
  }
});

sendBtn.addEventListener("click", doSendMessage);
messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    doSendMessage();
  }
});

socket.on("online-users", (users) => {
  onlineUsers = users || [];

  if (
    activePeer &&
    !onlineUsers.some((user) => user.socketId === activePeer.socketId)
  ) {
    activePeer = null;
    chatTitle.textContent = "联系人已离线，请重新选择";
    messageInput.disabled = true;
    sendBtn.disabled = true;
    messagesEl.innerHTML = "";
  }

  renderUserList();
});

socket.on("private-message", (message) => {
  appendMessage(message);
});
