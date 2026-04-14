const app = getApp();

function formatTime(timestamp) {
  const date = new Date(timestamp);
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${hour}:${minute}`;
}

function previewFromMessage(message, myUsername) {
  if (message.recalled) {
    return message.from === myUsername ? "你撤回了一条消息" : "对方撤回了一条消息";
  }
  return message.content || "";
}

function isDomainCheckError(err) {
  return /url not in domain list|合法域名|not in domain/i.test(
    String(err?.errMsg || "")
  );
}

Page({
  data: {
    username: "",
    myDisplayName: "",
    myAvatar: "",
    connected: false,
    reconnecting: false,
    users: [],
    activePeer: "",
    activePeerDisplayName: "",
    messages: [],
    messageInput: "",
    scrollTop: 0,
    profileModalVisible: false,
    draftDisplayName: "",
    draftAvatar: "",
  },

  onLoad() {
    const username = app.globalData.username;
    if (!username) {
      wx.redirectTo({ url: "/pages/login/login" });
      return;
    }
    if (!app.globalData.backendReady) {
      wx.showModal({
        title: "后端域名未配置",
        content: `${app.globalData.backendIssue}\n请先修改 miniprogram/utils/config.js 后再编译。`,
        showCancel: false,
        success: () => {
          wx.redirectTo({ url: "/pages/login/login" });
        },
      });
      return;
    }

    this.setData({ username });
    this.conversations = {};
    this.userMeta = {};
    this.onlineUsersMap = {};
    this.profileCache = {};
    this.reconnectTimer = null;
    this.reconnectCount = 0;
    this.maxReconnect = 6;
    this.manualClose = false;
    this.pinnedStorageKey = `lightchat_pinned_${username}`;
    this.pinnedUsers = new Set(wx.getStorageSync(this.pinnedStorageKey) || []);
    this.checkServerAndConnect();
  },

  onUnload() {
    this.manualClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const socket = app.globalData.socket;
    if (socket) {
      socket.close();
      app.globalData.socket = null;
    }
  },

  checkServerAndConnect() {
    wx.request({
      url: `${app.globalData.baseHttp}/api/health`,
      timeout: 2500,
      success: () => {
        this.connectSocket();
      },
      fail: (err) => {
        if (isDomainCheckError(err)) {
          wx.showModal({
            title: "域名校验拦截",
            content:
              "请在开发者工具中关闭“校验合法域名”，或在小程序后台配置 request/socket 合法域名后重新编译。",
            showCancel: false,
          });
          return;
        }
        wx.showModal({
          title: "无法连接服务",
          content: `请先启动命令 npm run start:mp，并检查地址 ${app.globalData.baseHttp}`,
          showCancel: false,
        });
      },
    });
  },

  cacheProfile(profile) {
    if (!profile || !profile.username) {
      return;
    }
    this.profileCache[profile.username] = {
      username: profile.username,
      displayName: profile.displayName || profile.username,
      avatar: profile.avatar || "🙂",
    };
  },

  getProfile(username) {
    if (username === this.data.username) {
      return {
        username,
        displayName: this.data.myDisplayName || this.data.username,
        avatar: this.data.myAvatar || "🙂",
      };
    }
    return (
      this.onlineUsersMap[username] ||
      this.profileCache[username] || {
        username,
        displayName: username,
        avatar: "🙂",
      }
    );
  },

  buildUserCards() {
    const profiles = Object.values(this.onlineUsersMap);
    return profiles
      .map((user) => {
        const meta = this.userMeta[user.username] || {
          unread: 0,
          lastText: "",
          lastAt: 0,
          pinned: false,
        };
        const pinned = this.pinnedUsers.has(user.username);
        this.userMeta[user.username] = { ...meta, pinned };
        return {
          username: user.username,
          displayName: user.displayName,
          avatar: user.avatar,
          unread: meta.unread || 0,
          lastText: meta.lastText || "",
          lastAt: meta.lastAt || 0,
          pinned,
        };
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) {
          return a.pinned ? -1 : 1;
        }
        if ((a.lastAt || 0) !== (b.lastAt || 0)) {
          return (b.lastAt || 0) - (a.lastAt || 0);
        }
        return a.displayName.localeCompare(b.displayName);
      });
  },

  refreshUserCards() {
    const users = this.buildUserCards();
    this.setData({ users });
  },

  setOnlineUsers(users) {
    const next = {};
    (users || []).forEach((item) => {
      const user = {
        username: item.username,
        displayName: item.displayName || item.username,
        avatar: item.avatar || "🙂",
      };
      if (!user.username || user.username === this.data.username) {
        return;
      }
      next[user.username] = user;
      this.cacheProfile(user);
    });
    this.onlineUsersMap = next;
    const activeStillOnline =
      !this.data.activePeer || !!this.onlineUsersMap[this.data.activePeer];
    if (!activeStillOnline) {
      this.setData({
        activePeer: "",
        activePeerDisplayName: "",
        messages: [],
      });
    } else if (this.data.activePeer) {
      const profile = this.getProfile(this.data.activePeer);
      this.setData({
        activePeerDisplayName: profile.displayName,
      });
    }
    this.refreshUserCards();
  },

  updatePeerMeta(peer, patch) {
    const old = this.userMeta[peer] || {
      unread: 0,
      lastText: "",
      lastAt: 0,
      pinned: this.pinnedUsers.has(peer),
    };
    this.userMeta[peer] = {
      ...old,
      ...patch,
    };
  },

  setConversation(peer, list) {
    this.conversations[peer] = list || [];
    const last = this.conversations[peer][this.conversations[peer].length - 1];
    if (last) {
      this.updatePeerMeta(peer, {
        lastText: previewFromMessage(last, this.data.username),
        lastAt: last.timestamp || Date.now(),
      });
    }
  },

  appendConversation(peer, message) {
    const list = this.conversations[peer] || [];
    list.push(message);
    if (list.length > 100) {
      list.shift();
    }
    this.conversations[peer] = list;
    this.updatePeerMeta(peer, {
      lastText: previewFromMessage(message, this.data.username),
      lastAt: message.timestamp || Date.now(),
    });
  },

  normalizeMessage(item) {
    const fromProfile = this.getProfile(item.from);
    const toProfile = this.getProfile(item.to);
    return {
      id: item.id || `${item.timestamp || Date.now()}_${Math.random()}`,
      from: item.from,
      to: item.to,
      fromDisplayName: item.fromDisplayName || fromProfile.displayName,
      toDisplayName: item.toDisplayName || toProfile.displayName,
      fromAvatar: item.fromAvatar || fromProfile.avatar,
      toAvatar: item.toAvatar || toProfile.avatar,
      content: item.content || "",
      recalled: !!item.recalled,
      recalledAt: item.recalledAt || 0,
      timestamp: item.timestamp || Date.now(),
      timeText: formatTime(item.timestamp || Date.now()),
    };
  },

  savePinnedUsers() {
    wx.setStorageSync(this.pinnedStorageKey, Array.from(this.pinnedUsers));
  },

  togglePinPeer(peer) {
    if (!peer) {
      return;
    }
    if (this.pinnedUsers.has(peer)) {
      this.pinnedUsers.delete(peer);
    } else {
      this.pinnedUsers.add(peer);
    }
    this.savePinnedUsers();
    this.updatePeerMeta(peer, { pinned: this.pinnedUsers.has(peer) });
    this.refreshUserCards();
  },

  scheduleReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.manualClose) {
      return;
    }

    if (this.reconnectCount >= this.maxReconnect) {
      wx.showToast({
        title: "连接中断，请返回重试",
        icon: "none",
      });
      return;
    }

    this.reconnectCount += 1;
    this.setData({ reconnecting: true });
    const wait = Math.min(1500 * this.reconnectCount, 6000);

    this.reconnectTimer = setTimeout(() => {
      this.connectSocket();
    }, wait);
  },

  connectSocket() {
    const socket = wx.connectSocket({
      url: app.globalData.baseWs,
    });

    app.globalData.socket = socket;

    socket.onOpen(() => {
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.reconnectCount = 0;
      this.setData({
        connected: true,
        reconnecting: false,
      });
      socket.send({
        data: JSON.stringify({
          type: "login",
          username: this.data.username,
        }),
      });
      this.fetchUsers();
    });

    socket.onMessage((res) => {
      this.handleSocketMessage(res.data);
    });

    socket.onClose(() => {
      this.setData({ connected: false });
      this.scheduleReconnect();
    });

    socket.onError((err) => {
      if (isDomainCheckError(err)) {
        wx.showToast({
          title: "域名校验阻止了连接",
          icon: "none",
        });
      }
      this.setData({ connected: false });
    });
  },

  fetchUsers() {
    wx.request({
      url: `${app.globalData.baseHttp}/api/users`,
      method: "GET",
      data: { me: this.data.username },
      success: (res) => {
        this.setOnlineUsers(res.data?.users || []);
      },
    });
  },

  handleSocketMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch (error) {
      return;
    }

    if (message.type === "login_error") {
      wx.showModal({
        title: "登录失败",
        content: message.message || "昵称不可用",
        showCancel: false,
        success: () => {
          wx.redirectTo({ url: "/pages/login/login" });
        },
      });
      return;
    }

    if (message.type === "login_success") {
      const profile = message.profile || {
        username: this.data.username,
        displayName: this.data.username,
        avatar: "🙂",
      };
      this.cacheProfile(profile);
      this.setData({
        myDisplayName: profile.displayName,
        myAvatar: profile.avatar,
        draftDisplayName: profile.displayName,
        draftAvatar: profile.avatar,
      });
      this.setOnlineUsers(message.users || []);
      return;
    }

    if (message.type === "profile_updated") {
      const profile = message.profile || {};
      this.cacheProfile(profile);
      if (profile.username === this.data.username) {
        this.setData({
          myDisplayName: profile.displayName || this.data.myDisplayName,
          myAvatar: profile.avatar || this.data.myAvatar,
          draftDisplayName: profile.displayName || this.data.draftDisplayName,
          draftAvatar: profile.avatar || this.data.draftAvatar,
        });
      }
      this.refreshUserCards();
      return;
    }

    if (message.type === "users_update") {
      this.setOnlineUsers(message.users || []);
      return;
    }

    if (message.type === "private_message") {
      this.cacheProfile({
        username: message.from,
        displayName: message.fromDisplayName,
        avatar: message.fromAvatar,
      });
      this.cacheProfile({
        username: message.to,
        displayName: message.toDisplayName,
        avatar: message.toAvatar,
      });
      const peer =
        message.from === this.data.username ? message.to : message.from;
      if (!this.onlineUsersMap[peer]) {
        this.onlineUsersMap[peer] = this.getProfile(peer);
      }

      const normalized = this.normalizeMessage(message);
      this.appendConversation(peer, normalized);

      if (peer !== this.data.activePeer && message.from !== this.data.username) {
        const unread = (this.userMeta[peer]?.unread || 0) + 1;
        this.updatePeerMeta(peer, { unread });
        this.refreshUserCards();
        return;
      }

      if (peer === this.data.activePeer) {
        const next = this.conversations[peer] || [];
        this.setData({
          messages: next,
          scrollTop: next.length * 999,
        });
      }
      this.refreshUserCards();
      return;
    }

    if (message.type === "message_recalled") {
      const peer =
        message.from === this.data.username ? message.to : message.from;
      const list = this.conversations[peer] || [];
      const idx = list.findIndex((x) => x.id === message.messageId);
      if (idx < 0) {
        return;
      }
      const old = list[idx];
      list[idx] = {
        ...old,
        recalled: true,
        recalledAt: message.recalledAt || Date.now(),
        content: "",
      };
      this.conversations[peer] = list;
      const last = list[list.length - 1];
      if (last) {
        this.updatePeerMeta(peer, {
          lastText: previewFromMessage(last, this.data.username),
          lastAt: last.timestamp,
        });
      }
      if (peer === this.data.activePeer) {
        this.setData({
          messages: list,
        });
      }
      this.refreshUserCards();
      return;
    }

    if (message.type === "error") {
      wx.showToast({
        title: message.message || "操作失败",
        icon: "none",
      });
    }
  },

  selectPeer(event) {
    const peer = event.currentTarget.dataset.user;
    this.updatePeerMeta(peer, { unread: 0 });
    this.setData({
      activePeer: peer,
      activePeerDisplayName: this.getProfile(peer).displayName,
      messages: this.conversations[peer] || [],
    });
    this.refreshUserCards();
    this.loadHistory(peer);
  },

  onUserLongPress(event) {
    const peer = event.currentTarget.dataset.user;
    if (!peer) {
      return;
    }
    const pinned = this.pinnedUsers.has(peer);
    wx.showActionSheet({
      itemList: [pinned ? "取消置顶" : "置顶会话"],
      success: () => {
        this.togglePinPeer(peer);
      },
    });
  },

  loadHistory(peer) {
    wx.request({
      url: `${app.globalData.baseHttp}/api/history`,
      method: "GET",
      data: {
        me: this.data.username,
        peer,
      },
      success: (res) => {
        const messages = (res.data?.messages || []).map((item) =>
          this.normalizeMessage(item)
        );
        this.setConversation(peer, messages);
        this.updatePeerMeta(peer, { unread: 0 });

        this.setData({
          messages: this.conversations[peer] || [],
          scrollTop: messages.length * 999,
        });
        this.refreshUserCards();
      },
    });
  },

  onInputMessage(event) {
    this.setData({
      messageInput: event.detail.value,
    });
  },

  sendMessage() {
    const socket = app.globalData.socket;
    const content = this.data.messageInput.trim();
    if (!socket || !this.data.activePeer || !content) {
      if (!this.data.connected) {
        wx.showToast({
          title: "当前离线，发送失败",
          icon: "none",
        });
      }
      return;
    }

    socket.send({
      data: JSON.stringify({
        type: "private_message",
        to: this.data.activePeer,
        content,
      }),
    });

    this.setData({
      messageInput: "",
    });
  },

  onMessageLongPress(event) {
    const messageId = event.currentTarget.dataset.id;
    const from = event.currentTarget.dataset.from;
    const recalled = !!event.currentTarget.dataset.recalled;
    const timestamp = Number(event.currentTarget.dataset.timestamp || 0);
    if (!messageId || from !== this.data.username || recalled) {
      return;
    }
    if (Date.now() - timestamp > 2 * 60 * 1000) {
      wx.showToast({
        title: "仅支持2分钟内撤回",
        icon: "none",
      });
      return;
    }
    wx.showActionSheet({
      itemList: ["撤回消息"],
      success: () => {
        const socket = app.globalData.socket;
        if (!socket || !this.data.activePeer) {
          return;
        }
        socket.send({
          data: JSON.stringify({
            type: "recall_message",
            to: this.data.activePeer,
            messageId,
          }),
        });
      },
    });
  },

  openProfileModal() {
    this.setData({
      profileModalVisible: true,
      draftDisplayName: this.data.myDisplayName || this.data.username,
      draftAvatar: this.data.myAvatar || "🙂",
    });
  },

  closeProfileModal() {
    this.setData({
      profileModalVisible: false,
    });
  },

  onDisplayNameInput(event) {
    this.setData({ draftDisplayName: event.detail.value });
  },

  onAvatarInput(event) {
    this.setData({ draftAvatar: event.detail.value });
  },

  saveProfile() {
    const displayName = (this.data.draftDisplayName || "").trim();
    const avatar = (this.data.draftAvatar || "").trim();
    if (!displayName || displayName.length > 20) {
      wx.showToast({
        title: "昵称需1-20个字符",
        icon: "none",
      });
      return;
    }
    if (!avatar || avatar.length > 4) {
      wx.showToast({
        title: "头像建议1-4个字符",
        icon: "none",
      });
      return;
    }
    wx.request({
      url: `${app.globalData.baseHttp}/api/profile`,
      method: "POST",
      data: {
        username: this.data.username,
        displayName,
        avatar,
      },
      success: (res) => {
        if (!res.data?.ok) {
          wx.showToast({
            title: res.data?.message || "保存失败",
            icon: "none",
          });
          return;
        }
        const profile = res.data.profile;
        this.cacheProfile(profile);
        this.setData({
          myDisplayName: profile.displayName,
          myAvatar: profile.avatar,
          profileModalVisible: false,
        });
        this.refreshUserCards();
        wx.showToast({
          title: "资料已保存",
          icon: "success",
        });
      },
      fail: () => {
        wx.showToast({
          title: "保存失败",
          icon: "none",
        });
      },
    });
  },
});
