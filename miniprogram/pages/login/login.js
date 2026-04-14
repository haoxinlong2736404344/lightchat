const app = getApp();

Page({
  data: {
    appName: app.globalData.appName,
    username: "",
  },

  onInput(event) {
    this.setData({
      username: event.detail.value,
    });
  },

  onEnter() {
    this.goChat();
  },

  goChat() {
    const name = this.data.username.trim();
    if (!name) {
      wx.showToast({
        title: "昵称不能为空",
        icon: "none",
      });
      return;
    }

    app.globalData.username = name;
    wx.redirectTo({
      url: "/pages/chat/chat",
    });
  },
});
