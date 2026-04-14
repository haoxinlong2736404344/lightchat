const { getRuntimeConfig } = require("./utils/config");
const runtimeConfig = getRuntimeConfig();

App({
  globalData: {
    appName: runtimeConfig.appName,
    envVersion: runtimeConfig.envVersion,
    backendReady: runtimeConfig.backendReady,
    backendIssue: runtimeConfig.backendIssue,
    username: "",
    socket: null,
    baseHttp: runtimeConfig.baseHttp,
    baseWs: runtimeConfig.baseWs,
  },
});
