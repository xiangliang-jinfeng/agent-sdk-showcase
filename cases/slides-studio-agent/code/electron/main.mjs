import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  shell,
} from "electron";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const electronDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(electronDir, "..");
const appName = "Qoder Slides Studio";

app.setName(appName);
app.setAppUserModelId("com.qoder.slidesstudio");
app.setPath("userData", path.join(app.getPath("appData"), appName));

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

let mainWindow = null;
let splashWindow = null;
let runnerProcess = null;
let uiServer = null;
let runnerPort = null;
let uiPort = null;
let dataRoot = null;
let isQuitting = false;
let servicesReady = false;
const pendingSlideFiles = [];

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  process.stdout.write(line);
  const logDir = path.join(app.getPath("userData"), "logs");
  void mkdir(logDir, { recursive: true })
    .then(() => writeFile(path.join(logDir, "desktop.log"), line, { flag: "a" }))
    .catch(() => undefined);
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForRunner(port, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, { cache: "no-store" });
      if (response.ok) return response.json();
    } catch {
      // The process is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("本地 Slides 引擎启动超时。");
}

function desktopPaths() {
  const packaged = app.isPackaged;
  const resourcesRoot = packaged ? process.resourcesPath : projectRoot;
  const artifactNodeModules = packaged
    ? path.join(process.resourcesPath, "presentation-runtime", "node_modules")
    : process.env.RUNTIME_NODE_MODULES;
  const runtimeBin = packaged
    ? path.join(process.resourcesPath, "presentation-runtime")
    : process.env.RUNTIME_BIN_DIR;
  const seedPptx = packaged
    ? path.join(process.resourcesPath, "seed", "Qoder-Product-Presentation-7.1.pptx")
    : process.env.SLIDE_STUDIO_SEED_PPTX
      ? path.resolve(process.env.SLIDE_STUDIO_SEED_PPTX)
      : path.resolve(projectRoot, "../.comparison/Qoder-Product-Presentation-7.1.pptx");
  const seedAgenticHtml = packaged
    ? path.join(process.resourcesPath, "seed", "Qoder-Agentic-Software-Delivery-13-Core.html")
    : process.env.SLIDE_STUDIO_SEED_AGENTIC_HTML
      ? path.resolve(process.env.SLIDE_STUDIO_SEED_AGENTIC_HTML)
      : path.resolve(projectRoot, "seed/Qoder-Agentic-Software-Delivery-13-Core.html");

  return {
    artifactNodeModules,
    icon: path.join(projectRoot, "build", "icon.png"),
    resourcesRoot,
    runner: path.join(projectRoot, "runner", "server.mjs"),
    runtimeBin,
    seedPptx,
    seedAgenticHtml,
    splash: path.join(electronDir, "splash.html"),
    uiDist: path.join(projectRoot, "dist"),
  };
}

async function migrateDevelopmentLibrary(targetRoot) {
  const targetIndex = path.join(targetRoot, "library", "index.json");
  if (existsSync(targetIndex)) return;
  const legacyWorkspace = path.join(app.getPath("appData"), "Qoder Slide Studio", "workspace");
  if (existsSync(path.join(legacyWorkspace, "library", "index.json"))) {
    log("Migrating the legacy Qoder Slide Studio workspace into Application Support.");
    await cp(legacyWorkspace, targetRoot, { recursive: true, errorOnExist: false });
    return;
  }
  if (app.isPackaged) return;
  const projectData = path.join(projectRoot, ".slide-studio");
  if (!existsSync(projectData)) return;
  log("Migrating the project-local slide library into Application Support.");
  await cp(projectData, targetRoot, { recursive: true, errorOnExist: false });
}

function qoderCliPath() {
  if (process.env.QODERCLI_PATH && existsSync(process.env.QODERCLI_PATH)) return process.env.QODERCLI_PATH;
  const candidates = [
    path.join(os.homedir(), ".local", "bin", "qodercli"),
    path.join(os.homedir(), ".qoder", "entry", "qoder"),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

async function startServices() {
  const paths = desktopPaths();
  if (!existsSync(paths.uiDist)) throw new Error("缺少桌面 UI 构建，请先运行 npm run build。");
  const pptxRuntimeReady = Boolean(
    paths.artifactNodeModules
    && existsSync(path.join(paths.artifactNodeModules, "@oai", "artifact-tool")),
  );
  if (!pptxRuntimeReady) log("PPTX 转 HTML 运行时不可用；HTML 导入与组装仍可使用。");

  dataRoot = path.join(app.getPath("userData"), "workspace");
  await mkdir(dataRoot, { recursive: true });
  await migrateDevelopmentLibrary(dataRoot);

  [uiPort, runnerPort] = await Promise.all([reservePort(), reservePort()]);
  const { startProdServer } = await import("vinext/server/prod-server");
  uiServer = await startProdServer({
    host: "127.0.0.1",
    port: uiPort,
    outDir: paths.uiDist,
    purpose: appName,
    silent: true,
  });

  const extraPath = [
    path.join(os.homedir(), ".local", "bin"),
    path.join(os.homedir(), ".qoder", "entry"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ].join(path.delimiter);
  const runnerEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    PATH: `${extraPath}${path.delimiter}${process.env.PATH ?? ""}`,
    ...(pptxRuntimeReady ? {
      RUNTIME_NODE: process.execPath,
      RUNTIME_NODE_MODULES: paths.artifactNodeModules,
      RUNTIME_BIN_DIR: paths.runtimeBin,
    } : {}),
    SLIDE_STUDIO_AGENT_CWD: app.getPath("userData"),
    SLIDE_STUDIO_DATA_DIR: dataRoot,
    SLIDE_STUDIO_DEVICE_ID: "qoder-slides-studio-desktop",
    SLIDE_STUDIO_DEVICE_NAME: `${os.hostname()} · Desktop App`,
    SLIDE_STUDIO_ELECTRON_BINARY: process.execPath,
    SLIDE_STUDIO_RUNNER_PORT: String(runnerPort),
    SLIDE_STUDIO_UI_ORIGINS: `http://127.0.0.1:${uiPort}`,
    ...(existsSync(paths.seedPptx) ? { SLIDE_STUDIO_SEED_PPTX: paths.seedPptx } : {}),
    ...(existsSync(paths.seedAgenticHtml) ? { SLIDE_STUDIO_SEED_AGENTIC_HTML: paths.seedAgenticHtml } : {}),
    ...(qoderCliPath() ? { QODERCLI_PATH: qoderCliPath() } : {}),
  };

  runnerProcess = spawn(process.execPath, [paths.runner], {
    cwd: app.getPath("userData"),
    env: runnerEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  runnerProcess.stdout.on("data", (chunk) => log(`[runner] ${String(chunk).trim()}`));
  runnerProcess.stderr.on("data", (chunk) => log(`[runner:error] ${String(chunk).trim()}`));
  runnerProcess.once("exit", (code, signal) => {
    log(`Runner exited (${code ?? signal ?? "unknown"}).`);
    runnerProcess = null;
    if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
  });

  const health = await waitForRunner(runnerPort);
  servicesReady = true;
  log(`Services ready: UI ${uiPort}, Runner ${runnerPort}, SDK ${health.sdkVersion ?? "unknown"}.`);
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 500,
    height: 330,
    frame: false,
    resizable: false,
    center: true,
    show: false,
    backgroundColor: "#080b09",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void splashWindow.loadFile(desktopPaths().splash);
  splashWindow.once("ready-to-show", () => splashWindow?.show());
}

async function readWindowState() {
  const fallback = { width: 1500, height: 940 };
  try {
    const value = JSON.parse(await readFile(path.join(app.getPath("userData"), "window-state.json"), "utf8"));
    if (Number.isFinite(value.width) && Number.isFinite(value.height)) return value;
  } catch {
    // First launch.
  }
  return fallback;
}

async function saveWindowState(window) {
  if (!window || window.isDestroyed()) return;
  const bounds = window.isMaximized() ? window.getNormalBounds() : window.getBounds();
  await writeFile(
    path.join(app.getPath("userData"), "window-state.json"),
    `${JSON.stringify({ ...bounds, maximized: window.isMaximized() }, null, 2)}\n`,
  ).catch(() => undefined);
}

function isLocalAppUrl(target) {
  try {
    const url = new URL(target);
    return url.hostname === "127.0.0.1" && Number(url.port) === uiPort;
  } catch {
    return false;
  }
}

async function createMainWindow() {
  if (!servicesReady || mainWindow) return;
  const state = await readWindowState();
  const icon = nativeImage.createFromPath(desktopPaths().icon);
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    ...(Number.isFinite(state.x) && Number.isFinite(state.y) ? { x: state.x, y: state.y } : {}),
    minWidth: 1120,
    minHeight: 720,
    show: false,
    title: appName,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 22 },
    backgroundColor: "#080907",
    icon,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  if (state.maximized) mainWindow.maximize();

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!isLocalAppUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isLocalAppUrl(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });
  mainWindow.once("ready-to-show", () => {
    splashWindow?.close();
    splashWindow = null;
    mainWindow?.show();
  });
  mainWindow.on("close", () => void saveWindowState(mainWindow));
  mainWindow.on("closed", () => { mainWindow = null; });

  const target = new URL(`http://127.0.0.1:${uiPort}/`);
  target.searchParams.set("desktop", "1");
  target.searchParams.set("runnerPort", String(runnerPort));
  await mainWindow.loadURL(target.href);
}

async function importSlideFile(filePath) {
  if (!runnerPort || !/\.(?:pptx|html?)$/i.test(filePath) || !existsSync(filePath)) return;
  const bytes = await readFile(filePath);
  const isHtml = /\.html?$/i.test(filePath);
  const response = await fetch(`http://127.0.0.1:${runnerPort}/library/decks`, {
    method: "POST",
    headers: {
      "content-type": isHtml ? "text/html; charset=utf-8" : "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "x-file-name": encodeURIComponent(path.basename(filePath)),
    },
    body: bytes,
  });
  if (!response.ok) throw new Error((await response.json()).error ?? "Slides 文件导入失败。");
  setTimeout(() => mainWindow?.reload(), 400);
}

async function chooseSlideFiles() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "导入到 Qoder Slides Studio",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Slides", extensions: ["pptx", "html", "htm"] }],
  });
  if (result.canceled) return;
  for (const filePath of result.filePaths) await importSlideFile(filePath);
}

function installMenu() {
  const template = [
    {
      label: appName,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "文件",
      submenu: [
        { label: "导入 PPTX / HTML…", accelerator: "CmdOrCtrl+O", click: () => void chooseSlideFiles() },
        { label: "打开本地素材目录", click: () => void shell.openPath(dataRoot) },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { label: "编辑", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    { label: "显示", submenu: [{ role: "reload" }, { role: "forceReload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { label: "窗口", submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function boot() {
  createSplashWindow();
  if (process.platform === "darwin" && app.dock) app.dock.setIcon(desktopPaths().icon);
  app.setAboutPanelOptions({
    applicationName: appName,
    applicationVersion: app.getVersion(),
    copyright: "Qoder · Local-first presentation workspace",
    iconPath: desktopPaths().icon,
  });
  await startServices();
  installMenu();
  await createMainWindow();
  for (const filePath of pendingSlideFiles.splice(0)) await importSlideFile(filePath);
}

function queueSlideFilesFromArgs(args) {
  for (const value of args) {
    if (/\.(?:pptx|html?)$/i.test(value) && existsSync(value)) pendingSlideFiles.push(path.resolve(value));
  }
  if (servicesReady) {
    for (const filePath of pendingSlideFiles.splice(0)) void importSlideFile(filePath);
  }
}

function stopServices() {
  isQuitting = true;
  if (runnerProcess && !runnerProcess.killed) runnerProcess.kill("SIGTERM");
  runnerProcess = null;
  uiServer?.server?.close();
  uiServer = null;
}

app.on("second-instance", (_event, argv) => {
  queueSlideFilesFromArgs(argv);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("open-file", (event, filePath) => {
  event.preventDefault();
  queueSlideFilesFromArgs([filePath]);
});

app.on("activate", () => {
  if (!mainWindow && servicesReady) void createMainWindow();
});

app.on("before-quit", stopServices);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

queueSlideFilesFromArgs(process.argv.slice(1));
if (hasSingleInstanceLock) {
  app.whenReady().then(boot).catch((error) => {
    log(error instanceof Error ? error.stack ?? error.message : String(error));
    splashWindow?.close();
    dialog.showErrorBox(`${appName} 无法启动`, error instanceof Error ? error.message : String(error));
    stopServices();
    app.quit();
  });
}
