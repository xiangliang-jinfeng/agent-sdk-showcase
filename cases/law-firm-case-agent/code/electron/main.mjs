import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { app, BrowserWindow, ipcMain, shell } from "electron";

import {
  getChinaCaseProviderStatus,
  getCourtListenerStatus,
  searchCourtListenerCases,
} from "../lib/agent/courtlistener.mjs";
import {
  createDingTalkWebhookConfiguration,
  getDingTalkWebhookStatus,
  sendDingTalkWebhookMessage,
} from "../lib/agent/dingtalk-webhook.mjs";
import { getRuntimeStatus, runLawyerWorkflow } from "../lib/agent/qoder-runtime.mjs";
import { createWorkspaceStore } from "../lib/agent/workspace-store.mjs";

const electronDirectory = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(electronDirectory, "..");

try {
  process.loadEnvFile(path.join(appRoot, ".env.local"));
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

const developmentUrl = process.env.ELECTRON_START_URL || process.env.LVSHU_APP_URL || null;
const rendererFile = path.join(appRoot, "renderer-dist/index.html");
const rendererUrl = pathToFileURL(rendererFile).href;
const desktopIconPath = path.join(appRoot, "build", "icon.png");
const activeRuns = new Map();
let mainWindow;
let workspaceStore;
let dingTalkSessionConfiguration;

app.setName("律枢");

function agentProjectRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "agent-project")
    : appRoot;
}

function sendToRenderer(sender, requestId, event) {
  if (sender.isDestroyed()) return;
  sender.send("lvshu:agent-event", { requestId, ...event });
}

function startWorkflow(sender, payload) {
  const requestId = randomUUID();
  const abortController = new AbortController();
  activeRuns.set(requestId, abortController);

  setTimeout(() => {
    void runLawyerWorkflow({
      workflow: payload.workflow,
      matterId: payload.matterId,
      userPrompt: payload.prompt,
      actorName: payload.actorName,
      documentTypes: payload.documentTypes,
      outputRoot: path.join(app.getPath("userData"), "drafts"),
      projectRoot: agentProjectRoot(),
      workspaceStore,
      abortController,
      onEvent: (event) => sendToRenderer(sender, requestId, event),
    })
      .catch(() => {})
      .finally(() => activeRuns.delete(requestId));
  }, 0);

  return { requestId };
}

function registerIpc() {
  ipcMain.handle("lvshu:get-runtime-status", () => getRuntimeStatus({
    outputRoot: path.join(app.getPath("userData"), "drafts"),
  }));
  ipcMain.handle("lvshu:get-workspace", () => workspaceStore.getWorkspace());
  ipcMain.handle("lvshu:create-client", (_event, payload) => workspaceStore.createClient(payload));
  ipcMain.handle("lvshu:create-matter", (_event, payload) => workspaceStore.createMatter(payload));
  ipcMain.handle("lvshu:import-matter-materials", (_event, matterId, materials) => workspaceStore.importMatterMaterials(matterId, materials));
  ipcMain.handle("lvshu:create-lead", (_event, payload) => workspaceStore.createLead(payload));
  ipcMain.handle("lvshu:update-work-item", (_event, workItemId, patch) => workspaceStore.updateWorkItem(workItemId, patch));
  ipcMain.handle("lvshu:get-legal-providers", () => ({
    providers: [getCourtListenerStatus(), getChinaCaseProviderStatus()],
  }));
  ipcMain.handle("lvshu:search-legal-cases", async (_event, payload) => {
    const result = await searchCourtListenerCases(payload);
    await workspaceStore.recordKnowledgeSearch({
      query: result.query,
      provider: result.provider,
      resultCount: result.resultCount,
    });
    return result;
  });
  ipcMain.handle("lvshu:get-dingtalk-webhook-status", () => getDingTalkWebhookStatus(
    dingTalkSessionConfiguration ? { configuration: dingTalkSessionConfiguration } : undefined,
  ));
  ipcMain.handle("lvshu:configure-dingtalk-webhook", (_event, payload) => {
    dingTalkSessionConfiguration = createDingTalkWebhookConfiguration(payload);
    return getDingTalkWebhookStatus({ configuration: dingTalkSessionConfiguration });
  });
  ipcMain.handle("lvshu:send-dingtalk-webhook", (_event, payload) => sendDingTalkWebhookMessage(
    payload,
    dingTalkSessionConfiguration ? { configuration: dingTalkSessionConfiguration } : undefined,
  ));
  ipcMain.handle("lvshu:run-workflow", (event, payload) => startWorkflow(event.sender, payload));
  ipcMain.handle("lvshu:cancel", (_event, requestId) => {
    const controller = activeRuns.get(requestId);
    if (!controller) return { cancelled: false };
    controller.abort();
    activeRuns.delete(requestId);
    return { cancelled: true };
  });
}

function createWindow() {
  const allowedOrigin = developmentUrl ? new URL(developmentUrl).origin : null;
  mainWindow = new BrowserWindow({
    width: 1512,
    height: 982,
    minWidth: 1080,
    minHeight: 720,
    title: "律枢 · 本地律师 Agent 工作台",
    icon: desktopIconPath,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: "#f4f6f8",
    show: false,
    webPreferences: {
      preload: path.join(electronDirectory, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && (!allowedOrigin || new URL(url).origin !== allowedOrigin)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = allowedOrigin ? new URL(url).origin === allowedOrigin : url === rendererUrl;
    if (allowed) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.on("closed", () => { mainWindow = undefined; });

  const loadRenderer = developmentUrl
    ? mainWindow.loadURL(developmentUrl)
    : mainWindow.loadFile(rendererFile);
  void loadRenderer.catch((error) => {
    console.error("无法加载律枢本地界面：", error);
    app.quit();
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

  app.whenReady().then(() => {
    if (!app.isPackaged && process.platform === "darwin" && app.dock) app.dock.setIcon(desktopIconPath);
    workspaceStore = createWorkspaceStore(path.join(app.getPath("userData"), "data"));
    registerIpc();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((error) => {
    console.error(error);
    app.quit();
  });
}

app.on("before-quit", () => {
  for (const controller of activeRuns.values()) controller.abort();
  activeRuns.clear();
  void workspaceStore?.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
