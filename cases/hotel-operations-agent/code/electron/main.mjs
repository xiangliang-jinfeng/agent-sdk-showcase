import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

import { app, BrowserWindow, ipcMain, shell } from "electron";

import { createAgentError } from "../lib/agent/protocol.mjs";
import { getRuntimeStatus, runHotelWorkflow } from "../lib/agent/agent-sdk-runtime.mjs";

const electronDirectory = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(electronDirectory, "..");
const preloadPath = path.join(electronDirectory, "preload.cjs");
const activeRuns = new Map();
let mainWindow;
let serverProcess;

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
    if (code && !app.isQuitting) console.error(`Hotel AI Workspace server exited with code ${code}.`);
  });

  const url = `http://127.0.0.1:${port}`;
  await waitForServer(url);
  return url;
}

function createWindow(startUrl) {
  const allowedOrigin = new URL(startUrl).origin;
  const developmentIcon = app.isPackaged ? undefined : path.join(appRoot, "build/icon.png");
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: "#f4f2ee",
    title: "Hotel AI Workspace",
    icon: developmentIcon,
    frame: process.platform !== "darwin",
    trafficLightPosition: process.platform === "darwin" ? { x: 18, y: 16 } : undefined,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform === "darwin") {
    mainWindow.setWindowButtonVisibility(true);
    if (developmentIcon) app.dock.setIcon(developmentIcon);
  }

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
  sender.send("hotel-workspace:agent-event", { requestId, ...event });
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
            businessId: payload.agentContext?.businessId,
          }),
          signal: abortController.signal,
        });
      } catch (error) {
        sendToRenderer(sender, requestId, abortController.signal.aborted
          ? createAgentError("本次 Agent 任务已停止。", "agent_cancelled")
          : createAgentError(error));
        return;
      }

      await runHotelWorkflow({
        prompt,
        context,
        abortController,
        onEvent: (event) => sendToRenderer(sender, requestId, event),
      }).catch(() => {});
    })().finally(() => activeRuns.delete(requestId));
  }, 0);

  return { requestId };
}

function registerAgentIpc(startUrl) {
  ipcMain.handle("hotel-workspace:get-runtime-status", () => getRuntimeStatus());
  ipcMain.handle("hotel-workspace:get-agent-resources", () => requestJson(startUrl, "/api/agent/resources"));
  ipcMain.handle("hotel-workspace:run-agent", (event, payload) => startAgentWorkflow(event.sender, payload, startUrl));
  ipcMain.handle("hotel-workspace:cancel-agent", (_event, requestId) => {
    const controller = activeRuns.get(requestId);
    if (!controller) return { cancelled: false };
    controller.abort();
    activeRuns.delete(requestId);
    return { cancelled: true };
  });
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
