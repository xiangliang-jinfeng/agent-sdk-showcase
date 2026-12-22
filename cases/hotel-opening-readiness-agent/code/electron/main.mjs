import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

import { app, BrowserWindow, ipcMain, nativeImage, safeStorage, shell } from "electron";

import { createAgentError } from "../lib/agent/protocol.mjs";
import { sendRobotMarkdown, validateRobotConfig } from "../lib/dingtalk/robot.mjs";
import { getRuntimeStatus, runOpeningWorkflow } from "../lib/agent/qoder-runtime.mjs";
import { exportAgentDocument } from "./document-export.mjs";

const electronDirectory = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(electronDirectory, "..");
const preloadPath = path.join(electronDirectory, "preload.cjs");
const activeRuns = new Map();
let mainWindow;
let serverProcess;
const dingTalkConfigVersion = 1;

function getAppIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app-icon.png")
    : path.join(appRoot, "build", "icon.png");
}

function applyDesktopIcon() {
  if (process.platform !== "darwin" || !app.dock) return;
  const icon = nativeImage.createFromPath(getAppIconPath());
  if (!icon.isEmpty()) app.dock.setIcon(icon);
}

function dingTalkConfigPath() {
  return path.join(app.getPath("userData"), "dingtalk-robot.json");
}

function encryptConfigValue(value) {
  if (!value) return null;
  if (!safeStorage.isEncryptionAvailable()) throw new Error("系统安全存储暂不可用，无法保存钉钉密钥。");
  return safeStorage.encryptString(value).toString("base64");
}

function decryptConfigValue(value) {
  if (!value || typeof value !== "string") return "";
  if (!safeStorage.isEncryptionAvailable()) throw new Error("系统安全存储暂不可用，无法读取钉钉密钥。");
  return safeStorage.decryptString(Buffer.from(value, "base64"));
}

async function readStoredDingTalkConfig() {
  try {
    const stored = JSON.parse(await readFile(dingTalkConfigPath(), "utf8"));
    if (stored?.version !== dingTalkConfigVersion) return null;
    const config = validateRobotConfig({
      token: decryptConfigValue(stored.token),
      secret: decryptConfigValue(stored.secret),
    });
    return {
      ...config,
      source: "local",
      updatedAt: typeof stored.updatedAt === "string" ? stored.updatedAt : "",
      lastTestedAt: typeof stored.lastTestedAt === "string" ? stored.lastTestedAt : "",
      lastSentAt: typeof stored.lastSentAt === "string" ? stored.lastSentAt : "",
    };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function readEffectiveDingTalkConfig() {
  const stored = await readStoredDingTalkConfig();
  if (stored) return stored;
  const token = process.env.DINGTALK_WEBHOOK_TOKEN?.trim() ?? "";
  if (!token) return null;
  return {
    ...validateRobotConfig({ token, secret: process.env.DINGTALK_WEBHOOK_SECRET }),
    source: "environment",
    updatedAt: "",
    lastTestedAt: "",
    lastSentAt: "",
  };
}

function dingTalkStatus(config) {
  if (!config) return {
    configured: false,
    connected: false,
    signed: false,
    source: "none",
    tokenHint: "",
    lastTestedAt: "",
    message: "尚未配置钉钉群机器人",
  };
  return {
    configured: true,
    connected: Boolean(config.lastTestedAt || config.source === "environment"),
    signed: Boolean(config.secret),
    source: config.source,
    tokenHint: `•••• ${config.token.slice(-4)}`,
    lastTestedAt: config.lastTestedAt,
    message: config.lastTestedAt
      ? "钉钉群机器人已连接"
      : config.source === "environment"
        ? "钉钉群机器人由环境变量提供"
        : "配置已保存，等待发送测试消息",
  };
}

async function persistDingTalkConfig(config) {
  const file = dingTalkConfigPath();
  const temporaryFile = `${file}.tmp`;
  const stored = {
    version: dingTalkConfigVersion,
    token: encryptConfigValue(config.token),
    secret: encryptConfigValue(config.secret),
    updatedAt: config.updatedAt,
    lastTestedAt: config.lastTestedAt,
    lastSentAt: config.lastSentAt,
  };
  await writeFile(temporaryFile, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryFile, file);
}

async function saveDingTalkConfig(payload) {
  const existing = await readEffectiveDingTalkConfig();
  const submittedToken = typeof payload?.webhook === "string" ? payload.webhook.trim() : "";
  const submittedSecret = typeof payload?.secret === "string" ? payload.secret.trim() : "";
  const config = validateRobotConfig({
    token: submittedToken || existing?.token || "",
    secret: payload?.clearSecret ? "" : submittedSecret || existing?.secret || "",
  });
  const changed = config.token !== existing?.token || config.secret !== existing?.secret;
  const next = {
    ...config,
    source: "local",
    updatedAt: new Date().toISOString(),
    lastTestedAt: changed ? "" : existing?.lastTestedAt || "",
    lastSentAt: existing?.lastSentAt || "",
  };
  await persistDingTalkConfig(next);
  return dingTalkStatus(next);
}

async function sendWithSavedDingTalkConfig(message, testing = false) {
  const config = await readEffectiveDingTalkConfig();
  if (!config) throw new Error("请先在智能体中心配置钉钉群机器人。");
  const result = await sendRobotMarkdown(config, message);
  if (config.source === "local") {
    const now = new Date().toISOString();
    await persistDingTalkConfig({
      ...config,
      lastTestedAt: testing ? now : config.lastTestedAt || now,
      lastSentAt: now,
    });
  }
  return result;
}

for (const name of [".env.agent.local", ".env.local", ".env"]) {
  try {
    process.loadEnvFile(path.join(appRoot, name));
    break;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const probe = () => {
      const request = http.get(url, (response) => {
        response.resume();
        if ((response.statusCode ?? 500) < 500) return resolve();
        retry();
      });
      request.setTimeout(1_500, () => request.destroy());
      request.once("error", retry);
    };
    const retry = () => {
      if (Date.now() >= deadline) return reject(new Error("应用服务启动超时。"));
      setTimeout(probe, 250);
    };
    probe();
  });
}

async function startPackagedServer() {
  const resourceRoot = path.join(process.resourcesPath, "app-server");
  const relativeServerRoot = readFileSync(path.join(resourceRoot, "server-path.txt"), "utf8").trim() || ".";
  const serverRoot = path.resolve(resourceRoot, relativeServerRoot);
  const serverEntry = path.join(serverRoot, "server.js");
  const port = await reservePort();

  serverProcess = spawn(process.execPath, [serverEntry], {
    cwd: serverRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      NODE_ENV: "production",
    },
    stdio: "inherit",
  });

  serverProcess.once("exit", (code) => {
    if (code && !app.isQuitting) console.error(`AUREVIA app server exited with code ${code}.`);
  });

  const url = `http://127.0.0.1:${port}`;
  await waitForServer(url);
  return url;
}

function createWindow(startUrl) {
  const allowedOrigin = new URL(startUrl).origin;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: "#f4f2ee",
    title: "AUREVIA Opening Intelligence",
    icon: getAppIconPath(),
    frame: process.platform !== "darwin",
    trafficLightPosition: process.platform === "darwin" ? { x: 18, y: 16 } : undefined,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform === "darwin") mainWindow.setWindowButtonVisibility(true);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && new URL(url).origin !== allowedOrigin) void shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin === allowedOrigin) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => { mainWindow = undefined; });
  void mainWindow.loadURL(startUrl);
}

function sendToRenderer(sender, requestId, event) {
  if (sender.isDestroyed()) return;
  sender.send("aurevia-opening:agent-event", { requestId, ...event });
}

async function requestJson(startUrl, pathname, init) {
  const response = await fetch(new URL(pathname, startUrl), init);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error(payload?.error || `本地业务资源请求失败（${response.status}）。`);
  }
  return payload;
}

function startAgentWorkflow(sender, payload, startUrl) {
  if (!payload || typeof payload !== "object") throw new Error("Agent 任务格式无效。");
  const prompt = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
  const question = typeof payload.question === "string" ? payload.question.trim() : "";
  if (!prompt || !question) throw new Error("Agent 任务描述不能为空。");
  if (prompt.length > 30_000 || question.length > 2_000) throw new Error("Agent 任务描述过长。");

  const requestId = randomUUID();
  const abortController = new AbortController();
  activeRuns.set(requestId, abortController);

  setTimeout(() => {
    void (async () => {
      let context;
      try {
        context = await requestJson(startUrl, "/api/agent/context", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question,
            activeView: payload.agentContext?.activeView,
            projectId: payload.agentContext?.projectId,
          }),
          signal: abortController.signal,
        });
      } catch (error) {
        sendToRenderer(sender, requestId, abortController.signal.aborted
          ? createAgentError("本次 Agent 任务已停止。", "agent_cancelled")
          : createAgentError(error));
        return;
      }

      await runOpeningWorkflow({
        prompt,
        context,
        workRoot: path.join(app.getPath("userData"), "agent-work"),
        abortController,
        onEvent: (event) => sendToRenderer(sender, requestId, event),
      }).catch(() => {});
    })().finally(() => activeRuns.delete(requestId));
  }, 0);

  return { requestId };
}

function registerAgentIpc(startUrl) {
  ipcMain.handle("aurevia-opening:get-runtime-status", () => getRuntimeStatus({
    workRoot: path.join(app.getPath("userData"), "agent-work"),
  }));
  ipcMain.handle("aurevia-opening:get-agent-resources", () => requestJson(startUrl, "/api/agent/resources"));
  ipcMain.handle("aurevia-opening:run-agent", (event, payload) => startAgentWorkflow(event.sender, payload, startUrl));
  ipcMain.handle("aurevia-opening:cancel-agent", (_event, requestId) => {
    const controller = activeRuns.get(requestId);
    if (!controller) return { cancelled: false };
    controller.abort();
    activeRuns.delete(requestId);
    return { cancelled: true };
  });
  ipcMain.handle("aurevia-opening:dingtalk-status", async () => dingTalkStatus(await readEffectiveDingTalkConfig()));
  ipcMain.handle("aurevia-opening:dingtalk-save", (_event, payload) => saveDingTalkConfig(payload));
  ipcMain.handle("aurevia-opening:dingtalk-test", async () => {
    const testedAt = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long", timeStyle: "medium" }).format(new Date());
    await sendWithSavedDingTalkConfig({
      title: "AUREVIA Opening Intelligence · 连接测试",
      markdown: `### AUREVIA Opening Intelligence 已连接\n\n钉钉群机器人配置测试成功。\n\n> 测试时间：${testedAt}\n> 后续 Agent 输出仍需用户点击确认后才会发送。`,
    }, true);
    return {
      ...(dingTalkStatus(await readEffectiveDingTalkConfig())),
      sent: true,
      message: "测试消息已发送到钉钉群",
    };
  });
  ipcMain.handle("aurevia-opening:dingtalk-send", (_event, payload) => sendWithSavedDingTalkConfig({
    title: payload?.title,
    markdown: payload?.markdown,
  }));
  ipcMain.handle("aurevia-opening:dingtalk-disconnect", async () => {
    await rm(dingTalkConfigPath(), { force: true });
    return dingTalkStatus(await readEffectiveDingTalkConfig());
  });
  ipcMain.handle("aurevia-opening:export-agent-document", (_event, payload) => exportAgentDocument(payload, mainWindow));
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    applyDesktopIcon();
    const startUrl = process.env.ELECTRON_START_URL || await startPackagedServer();
    registerAgentIpc(startUrl);
    createWindow(startUrl);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(startUrl);
    });
  }).catch((error) => {
    console.error(error);
    app.quit();
  });
}

app.on("before-quit", () => {
  app.isQuitting = true;
  for (const controller of activeRuns.values()) controller.abort();
  activeRuns.clear();
  if (serverProcess && !serverProcess.killed) serverProcess.kill("SIGTERM");
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
