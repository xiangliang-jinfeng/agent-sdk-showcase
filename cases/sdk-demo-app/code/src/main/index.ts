import { app, BrowserWindow } from 'electron';
import { EventEmitter } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { registerIpc } from './ipc/register';
import { ChatSession } from './sdk/chat-session';
import { CredentialStore } from './sdk/credential-store';
import { electronCipher } from './sdk/electron-cipher';
import { McpRegistry } from './sdk/extensions/mcp-registry';
import { PluginRegistry } from './sdk/extensions/plugin-registry';
import { SkillRegistry, type SkillDir } from './sdk/extensions/skill-registry';
import { MarketplaceService } from './sdk/marketplace/service';
import { MessageTap } from './sdk/message-tap';
import { ModelManager } from './sdk/model-manager';
import { PermissionDecisionChannel } from './sdk/permissions';
import { ScenarioLoader } from './sdk/scenario/scenario-loader';
import { ScenarioRunner } from './sdk/scenario/scenario-runner';
import { listStepModuleNames } from './sdk/scenario/modules';
import { SessionManager } from './sdk/session-manager';
import { SdkService } from './sdk/SdkService';

// 打包态使用独立用户数据目录（productName「Qoder SDK Demo」），与开发态
// sdk-demo-app 互不相通：安装版首次启动即全新状态，不会读入开发环境保存的
// 任何凭据/配置/日志。必须在下方任何 getPath('userData') 调用前执行。
if (app.isPackaged) {
  app.setName('Qoder SDK Demo');
}

// 打包态 CLI：asar 内二进制无法 spawn，SDK bundled CLI 由 extraResources 解包到
// resources/_bundled，此处作为默认路径显式传给 startDaemon（见组 9 打包配置）
const sdkService = new SdkService(
  app.isPackaged ? join(process.resourcesPath, '_bundled', 'qodercli') : undefined,
);
// 工作台聊天通道（长生命周期多轮查询）；场景引擎各自创建独立 SessionExecutor
const chat = new ChatSession();
const permission = new PermissionDecisionChannel();
const models = new ModelManager();
const sessions = new SessionManager();
const plugins = new PluginRegistry();
const skills = new SkillRegistry({
  // 技能容器目录：用户目录（Qoder 全局配置目录）+ 演示项目目录（userData 内，打包态可写）
  // + 已安装插件声明的 skills 目录。插件目录由 SDK listPlugins 动态提供。
  dirsProvider: async (): Promise<SkillDir[]> => {
    const qoderHome = process.env['QODER_CONFIG_DIR'] ?? join(homedir(), '.qoder');
    const dirs: SkillDir[] = [
      { id: 'user', kind: 'user', label: '用户目录', path: join(qoderHome, 'skills') },
      {
        id: 'project',
        kind: 'project',
        label: '演示项目目录',
        path: join(app.getPath('userData'), 'demo-project', '.qoder', 'skills'),
      },
    ];
    try {
      for (const plugin of await plugins.list()) {
        const skillsPath = join(plugin.path, 'skills');
        if (existsSync(skillsPath)) {
          dirs.push({
            id: `plugin:${plugin.id}`,
            kind: 'plugin',
            label: `插件 ${plugin.name}`,
            path: skillsPath,
          });
        }
      }
    } catch {
      // 插件清单拉取失败不影响技能目录视图（user/project 仍可用）
    }
    return dirs;
  },
  overridesFile: join(app.getPath('userData'), 'skill-overrides.json'),
});
const mcp = new McpRegistry({
  configFile: join(app.getPath('userData'), 'mcp-config.json'),
  cipher: electronCipher,
});
// 市场目录：开发态取仓库 marketplace/（含目录 JSON 与商品 payload），打包态取
// resources/marketplace（extraResources，见组 9 打包配置）
const marketplace = new MarketplaceService({
  rootDir: app.isPackaged ? join(process.resourcesPath, 'marketplace') : join(app.getAppPath(), 'marketplace'),
  plugins,
  skills,
  mcp,
});
const inspectorHub = new EventEmitter();
const tap = new MessageTap({
  logDir: join(app.getPath('userData'), 'logs'),
});
const credentials = new CredentialStore({
  dir: join(app.getPath('userData')),
  cipher: electronCipher,
});
// 场景定义目录：开发态取仓库 scenarios/，打包态取 resources/scenarios（extraResources，见组 9）
const scenarioLoader = new ScenarioLoader({
  builtInDir: app.isPackaged
    ? join(process.resourcesPath, 'scenarios')
    : join(app.getAppPath(), 'scenarios'),
  userDir: join(app.getPath('userData'), 'scenarios'),
  knownModules: listStepModuleNames(),
});
const scenarioRunner = new ScenarioRunner({
  sandboxRoot: join(app.getPath('userData'), 'demo-sandbox'),
  tap,
  sessions,
  getDaemon: () => sdkService.getDaemon(),
});

// 服务层统一 tap：SDK 消息/生命周期/宿主调用全部经此采集，
// 100ms 批量转发给已订阅的检查器 UI（NDJSON 由 tap 内部落盘）
tap.events.on('batch', (batch) => inspectorHub.emit('batch', batch));

function wireTap(): void {
  chat.on('message', (msg) => {
    const sessionId = (msg as { session_id?: unknown }).session_id;
    tap.record(msg, {
      scope: 'workbench',
      direction: 'in',
      api: 'query()',
      ...(typeof sessionId === 'string' ? { sessionId } : {}),
    });
  });
  chat.on('turnStatus', (status) => {
    tap.record({ status }, { scope: 'workbench', direction: 'in', api: 'query()', kind: 'lifecycle' });
  });
  permission.events.on('request', (request) => {
    tap.record(request, { scope: 'workbench', direction: 'in', api: 'canUseTool' });
  });
  sdkService.events.on('lifecycle', (event) => {
    tap.record(event, { scope: 'workbench', direction: 'in', api: 'startDaemon', kind: 'lifecycle' });
  });
}

let mainWindow: BrowserWindow | null = null;
let quitAfterShutdown = false;

wireTap();

registerIpc({
  sdk: sdkService,
  chat,
  permission,
  models,
  sessions,
  plugins,
  skills,
  mcp,
  marketplace,
  inspectorHub,
  tap,
  credentials,
  scenarioLoader,
  scenarioRunner,
  getWindow: () => mainWindow,
});

// 预热 daemon：冷启动时渲染进程会在 daemon 就绪前拉取模型清单，
// 若有已存凭据则提前把 daemon 对齐到位，避免演示开场模型列表报错。
void (async () => {
  const first = credentials.list()[0];
  if (!first) return;
  const auth = credentials.load(first.alias);
  if (!auth) return;
  try {
    await sdkService.ensureDaemon(auth);
  } catch (error) {
    console.error('[sdk-demo-app] 预热 daemon 失败:', error);
  }
})();

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: 'Qoder Agent SDK 演示台',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    console.log('[sdk-demo-app] 窗口已创建并可见');
  });

  mainWindow.webContents.on('did-finish-load', () => {
    // env 门控的 IPC 冒烟探针：验证 preload 桥可用且渲染进程无 Node 能力
    if (process.env['SDK_DEMO_IPC_PROBE'] && mainWindow) {
      void mainWindow.webContents
        .executeJavaScript(
          `(async () => {
            const pong = await window.sdkDemo.ping();
            return { pong, nodeLeak: typeof require !== 'undefined' };
          })()`,
        )
        .then((result: unknown) => {
          console.log(`[sdk-demo-app][probe] ${JSON.stringify(result)}`);
        });
    }
    // env 门控的截图探针：渲染完成后落盘 PNG 供视觉核对；第二张为折叠检查器后的状态
    if (process.env['SDK_DEMO_SHOT'] && mainWindow) {
      const target = process.env['SDK_DEMO_SHOT'];
      const collapsedTarget = target.replace(/\.png$/, '-collapsed.png');
      setTimeout(() => {
        const win = mainWindow;
        if (!win) return;
        win.webContents
          .capturePage()
          .then((image) => {
            writeFileSync(target, image.toPNG());
            console.log(`[sdk-demo-app][shot] ${target}`);
            return win.webContents.executeJavaScript(
              `(() => {
                const btn = [...document.querySelectorAll('button')].find(b => b.textContent === '收起');
                if (btn) { btn.click(); return true; }
                return false;
              })()`,
            );
          })
          .then((collapsed: unknown) => {
            if (!collapsed) return;
            setTimeout(() => {
              void win.webContents
                .capturePage()
                .then((image) => {
                  writeFileSync(collapsedTarget, image.toPNG());
                  console.log(`[sdk-demo-app][shot] ${collapsedTarget}`);
                })
                .catch((error: unknown) => {
                  console.error('[sdk-demo-app][shot] 折叠态截图失败:', error);
                });
            }, 500);
          })
          // 交互步骤探针：SDK_DEMO_SHOT_STEPS=[{"click":"认证设置","suffix":"-auth"}]，
          // 依次点击指定文本按钮，每步 400ms 后截图（验证面板/弹层可见性）
          .then(() => {
            const rawSteps = process.env['SDK_DEMO_SHOT_STEPS'];
            if (!rawSteps) return;
            let steps: { click: string; suffix: string; wait?: number }[] = [];
            try {
              steps = JSON.parse(rawSteps) as { click: string; suffix: string; wait?: number }[];
            } catch {
              console.error('[sdk-demo-app][shot] SDK_DEMO_SHOT_STEPS JSON 解析失败');
              return;
            }
            let chain = Promise.resolve();
            for (const step of steps) {
              chain = chain
                .then(async () => {
                  const win2 = mainWindow;
                  if (!win2) return;
                  const clicked = (await win2.webContents.executeJavaScript(
                    `(() => {
                      const buttons = [...document.querySelectorAll('button')];
                      // 优先精确匹配（如「重试」按钮 vs 标题含「重试」的场景卡片），再退回包含匹配
                      const btn = buttons.find(b => b.textContent === ${JSON.stringify(step.click)}) ??
                        buttons.find(b => (b.textContent ?? '').includes(${JSON.stringify(step.click)}));
                      if (btn) { btn.click(); return true; }
                      return false;
                    })()`,
                  )) as boolean;
                  if (!clicked) {
                    console.error(`[sdk-demo-app][shot] 未找到按钮: ${step.click}`);
                    return;
                  }
                })
                // 异步生效的交互（如 daemon 重启、真实查询）用 wait 拉长观察窗口
                .then(() => new Promise((r) => setTimeout(r, step.wait ?? 400)))
                .then(async () => {
                  const win2 = mainWindow;
                  if (!win2) return;
                  const image = await win2.webContents.capturePage();
                  const shot = target.replace(/\.png$/, `${step.suffix}.png`);
                  writeFileSync(shot, image.toPNG());
                  console.log(`[sdk-demo-app][shot] ${shot}`);
                });
            }
          })
          .catch((error: unknown) => {
            console.error('[sdk-demo-app][shot] 失败:', error);
          });
      }, 1500);
    }
  });

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

// daemon 随应用生命周期启停：退出时统一收尾聊天通道 + shutdownDaemon，避免残留 CLI/worker 进程
app.on('before-quit', (event) => {
  if (quitAfterShutdown || !sdkService.isReady) return;
  quitAfterShutdown = true;
  event.preventDefault();
  scenarioRunner.stop();
  void chat
    .close()
    .catch(() => undefined)
    .finally(() => sdkService.shutdown())
    .finally(() => tap.destroy())
    .finally(() => app.quit());
});

app.whenReady().then(async () => {
  // env 门控的凭据播种探针：SDK_DEMO_SEED_PAT=<alias>:<PAT>（仅演示/验证用；
  // PAT 只进入 safeStorage 加密存储，日志只记录别名）
  const seedSpec = process.env['SDK_DEMO_SEED_PAT'];
  if (seedSpec) {
    const sep = seedSpec.indexOf(':');
    if (sep > 0) {
      try {
        credentials.save(seedSpec.slice(0, sep), {
          type: 'accessToken',
          accessToken: seedSpec.slice(sep + 1),
        });
        console.log(`[sdk-demo-app][seed] 已播种凭据别名: ${seedSpec.slice(0, sep)}`);
      } catch (error) {
        console.error('[sdk-demo-app][seed] 播种失败:', error);
      }
    }
  }
  createWindow();
  await sdkService.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});