const APP_NAME = "轻聊";

// 按小程序环境自动切换：
// - develop: 开发版（开发者工具/本地调试）
// - trial: 体验版（提审前内测）
// - release: 正式版（线上）
const ENV_CONFIG = {
  develop: {
    // 开发者工具里可用 127.0.0.1；真机调试请改成电脑局域网 IP。
    baseHttp: "http://127.0.0.1:3100",
    baseWs: "ws://127.0.0.1:3100/ws",
  },
  trial: {
    // TODO: 改成你的测试环境 HTTPS/WSS 域名
    baseHttp: "https://test-chat.example.com",
    baseWs: "wss://test-chat.example.com/ws",
  },
  release: {
    // TODO: 改成你的正式环境 HTTPS/WSS 域名
    baseHttp: "https://chat.example.com",
    baseWs: "wss://chat.example.com/ws",
  },
};

function getEnvVersion() {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion || "develop";
  } catch (error) {
    return "develop";
  }
}

function isPlaceholderDomain(url) {
  return /example\.com/i.test(String(url || ""));
}

function validateRuntimeConfig(envVersion, config) {
  if (envVersion === "develop") {
    return { ready: true, reason: "" };
  }

  const baseHttp = String(config.baseHttp || "");
  const baseWs = String(config.baseWs || "");

  if (!baseHttp.startsWith("https://")) {
    return { ready: false, reason: "trial/release 的 baseHttp 必须是 https://" };
  }
  if (!baseWs.startsWith("wss://")) {
    return { ready: false, reason: "trial/release 的 baseWs 必须是 wss://" };
  }
  if (isPlaceholderDomain(baseHttp) || isPlaceholderDomain(baseWs)) {
    return { ready: false, reason: "trial/release 仍是示例域名，请改成你的真实域名" };
  }

  return { ready: true, reason: "" };
}

function getRuntimeConfig() {
  const envVersion = getEnvVersion();
  const envConfig = ENV_CONFIG[envVersion] || ENV_CONFIG.develop;
  const validation = validateRuntimeConfig(envVersion, envConfig);
  return {
    appName: APP_NAME,
    envVersion,
    baseHttp: envConfig.baseHttp,
    baseWs: envConfig.baseWs,
    backendReady: validation.ready,
    backendIssue: validation.reason,
  };
}

module.exports = {
  APP_NAME,
  ENV_CONFIG,
  getRuntimeConfig,
};
