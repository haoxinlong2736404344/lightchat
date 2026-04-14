# 轻聊（Web + 微信小程序）

当前仓库包含两个端：

- Web 端：`Socket.IO`（目录 `public/`，服务 `server.js`）
- 微信小程序端：原生 `WebSocket`（目录 `miniprogram/`，服务 `mp-server.js`）

## 1) 安装依赖

```bash
npm install
```

## 2) 启动 Web 版本（保留）

```bash
npm start
```

浏览器访问：`http://localhost:3000`

## 3) 启动微信小程序后端

```bash
npm run start:mp
```

默认端口：`3100`

提供接口：

- `GET /api/users?me=xxx`：在线联系人（含头像与昵称）
- `GET /api/history?me=xxx&peer=xxx`：会话历史（含撤回状态）
- `GET /api/profile?username=xxx`：查询资料
- `POST /api/profile`：更新资料（持久化到 SQLite）
- `GET /api/health`：服务健康检查
- `WS /ws`：实时消息通道

数据库文件：`light-chat.db`（自动创建）

## 4) 在微信开发者工具运行

1. 打开微信开发者工具，导入当前项目根目录。
2. 确认项目识别到 `project.config.json`，`miniprogramRoot` 为 `miniprogram/`。
3. 编译后进入登录页，输入昵称即可聊天。

## 5) 地址配置说明

小程序连接地址在 `miniprogram/utils/config.js`，支持按环境自动切换：

- `ENV_CONFIG.develop`：开发版（本地调试）
- `ENV_CONFIG.trial`：体验版（测试环境）
- `ENV_CONFIG.release`：正式版（生产环境）

发布前至少需要把 `trial` 和 `release` 的域名改成你自己的 HTTPS/WSS 域名。

代码内已内置保护：在 `trial/release` 环境下，如果仍是 `example.com` 或不是 `https/wss`，会在进入聊天页时直接提示并阻止继续请求。

如果你用真机调试，`develop` 里不能直接用 `127.0.0.1`，请改成你电脑在局域网里的 IP（例如 `192.168.x.x`），并确保手机与电脑在同一网络。

另外建议：

- 开发者工具中先勾选“不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书”
- 先访问 `http://你的地址:3100/api/health`，返回 `ok: true` 再打开小程序聊天页

## 当前限制

- 历史消息仍为内存缓存，重启后丢失
- 只支持在线私聊
- 暂未实现好友关系、群聊、文件、语音视频

## 已实现增强

- 会话置顶（长按联系人切换置顶）
- 消息撤回（长按自己发送且 2 分钟内的消息）
- 头像昵称持久化（SQLite）
- 在线状态/自动重连/未读角标/最近消息预览
