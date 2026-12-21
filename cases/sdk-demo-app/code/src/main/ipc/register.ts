import { EventEmitter } from 'node:events';
import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { writeFileSync } from 'node:fs';
import type { ZodSchema } from 'zod';
import {
  IPC_CHANNELS,
  credentialSaveSchema,
  inspectorBacklogSchema,
  inspectorClearSchema,
  inspectorExportSchema,
  mcpConfigDraftSchema,
  mcpConfigKeySchema,
  mcpConfigSetEnabledSchema,
  mcpConfigUpdateSchema,
  mcpOAuthStartSchema,
  mcpOAuthSubmitSchema,
  mcpReloadServersSchema,
  marketplaceInstallSchema,
  marketplaceTargetSchema,
  permissionDecideSchema,
  permissionModeSchema,
  pluginInstallSchema,
  pluginToggleSchema,
  pluginsListSchema,
  pluginsReloadSchema,
  pluginUninstallSchema,
  pluginValidateSchema,
  rewindSchema,
  scenarioPlaybackSchema,
  scenarioStartSchema,
  sessionIdSchema,
  sessionSendSchema,
  setAllowlistSchema,
  skillCreateSchema,
  skillSetOverrideSchema,
  skillTargetSchema,
  skillUpdateSchema,
  switchModelSchema,
} from '../../shared/ipc';
import { createAccessTokenAuth, createServiceAccountKeyAuth } from '../sdk/auth';
import { ChatSession, type ChatPriority } from '../sdk/chat-session';
import { CredentialStore } from '../sdk/credential-store';
import { McpRegistry } from '../sdk/extensions/mcp-registry';
import { PluginRegistry } from '../sdk/extensions/plugin-registry';
import { SkillRegistry } from '../sdk/extensions/skill-registry';
import { MarketplaceService } from '../sdk/marketplace/service';
import { MessageTap, sanitizeScopeName } from '../sdk/message-tap';
import { ModelManager } from '../sdk/model-manager';
import { PermissionDecisionChannel } from '../sdk/permissions';
import { ScenarioLoader } from '../sdk/scenario/scenario-loader';
import { ScenarioRunner } from '../sdk/scenario/scenario-runner';
import { SessionManager } from '../sdk/session-manager';
import { SdkService } from '../sdk/SdkService';
import { resolveSlashCapabilities } from './slash-capabilities';

export interface IpcDeps {
  sdk: SdkService;
  credentials: CredentialStore;
  chat: ChatSession;
  permission: PermissionDecisionChannel;
  models: ModelManager;
  sessions: SessionManager;
  plugins: PluginRegistry;
  skills: SkillRegistry;
  mcp: McpRegistry;
  marketplace: MarketplaceService;
  inspectorHub: EventEmitter;
  tap: MessageTap;
  scenarioLoader: ScenarioLoader;
  scenarioRunner: ScenarioRunner;
  getWindow: () => BrowserWindow | null;
}

export function registerIpc(deps: IpcDeps): void {
  const { getWindow, tap } = deps;

  function guarded<T>(
    handler: (payload: T, event: IpcMainInvokeEvent) => unknown,
    schema?: ZodSchema<T>,
  ): (event: IpcMainInvokeEvent, payload: unknown) => unknown {
    return (event, payload) => {
      // 通道白名单：只接受本应用窗口的请求
      const win = getWindow();
      if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw new Error('未授权的 IPC 调用方');
      }
      const parsed = schema ? schema.parse(payload) : (payload as T);
      return handler(parsed, event);
    };
  }

  const broadcast = <K extends keyof typeof IPC_CHANNELS.events>(
    channel: (typeof IPC_CHANNELS.events)[K],
    payload: unknown,
  ): void => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  };

  ipcMain.handle(IPC_CHANNELS.ping, () => 'pong');

  // —— 凭据操作：渲染进程只见别名清单，secret 单向流入后仅落加密文件 ——
  ipcMain.handle(IPC_CHANNELS.credentialsList, guarded(() => deps.credentials.list()));
  ipcMain.handle(
    IPC_CHANNELS.credentialsSave,
    guarded((dto) => {
      const auth =
        dto.kind === 'serviceAccount'
          ? createServiceAccountKeyAuth(dto.secret)
          : createAccessTokenAuth(dto.secret);
      return deps.credentials.save(dto.alias, auth);
    }, credentialSaveSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.credentialsRemove,
    guarded((dto) => deps.credentials.remove(dto.alias), credentialSaveSchema.pick({ alias: true })),
  );

  // —— 会话命令：发送（含优先级 next/now）进入长生命周期聊天通道 ——
  // 通道未打开时先 open（认证/daemon 对齐一次），此后消息由 SDK 按 priority 原生调度。
  let chatResume: string | undefined;
  ipcMain.handle(
    IPC_CHANNELS.sessionsSend,
    guarded(async (dto) => {
      const auth = dto.auth
        ? dto.auth.kind === 'serviceAccount'
          ? createServiceAccountKeyAuth(dto.auth.secret)
          : createAccessTokenAuth(dto.auth.secret)
        : dto.alias
          ? deps.credentials.load(dto.alias)
          : null;
      if (!auth) {
        throw new Error(`无法解析凭据（别名 ${dto.alias ?? '?'} 不存在或解密失败）`);
      }
      const priority: ChatPriority = dto.priority ?? 'next';
      // 恢复目标变化（新建/恢复/分叉会话）时关闭旧通道，避免消息落入上一会话
      if (deps.chat.isOpen && (dto.resume ?? undefined) !== chatResume) {
        await deps.chat.close();
      }
      if (!deps.chat.isOpen) {
        // daemon 绑定查询以 startDaemon() 的 auth 为准：先对齐 daemon 凭据（不一致时重启）
        const daemon = await deps.sdk.ensureDaemon(auth);
        deps.chat.open({
          auth,
          daemon,
          model: dto.model,
          resume: dto.resume,
          forkSession: dto.forkSession,
          cwd: dto.cwd,
          maxTurns: dto.maxTurns,
          canUseTool: deps.permission.canUseTool,
          // 扩展配置在会话建立时注入：MCP 配置库 + Skill 可见性覆盖
          mcpServers: deps.mcp.sdkConfigs(),
          settings: deps.skills.settingsFragment(),
        });
        chatResume = dto.resume;
      }
      tap.record(dto, {
        scope: 'workbench',
        direction: 'out',
        api: priority === 'now' ? 'query(插话 now)' : 'query()',
        sessionId: dto.resume,
      });
      deps.chat.push({ text: dto.prompt, priority });
      return { status: 'queued' as const, priority };
    }, sessionSendSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.sessionsClose,
    guarded(async () => {
      tap.record({ action: 'close' }, { scope: 'workbench', direction: 'out', kind: 'lifecycle', api: 'chat.close()' });
      await deps.chat.close();
      chatResume = undefined;
      return { status: 'closed' as const };
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.sessionInterrupt,
    guarded(async () => {
      tap.record({ action: 'interrupt' }, { scope: 'workbench', direction: 'out', api: 'query.interrupt()' });
      const stillQueued = await deps.chat.interrupt();
      return { status: 'interrupted' as const, stillQueued: stillQueued.length };
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.sessionRewind,
    guarded(async (dto) => {
      tap.record({ action: 'rewind', ...dto }, { scope: 'workbench', direction: 'out', api: 'query.rewind()' });
      const result = await deps.sessions.rewind(deps.chat.getQuery(), dto.messageId, dto.scope);
      return result;
    }, rewindSchema),
  );

  // —— 权限审批 ——
  ipcMain.handle(
    IPC_CHANNELS.permissionSetMode,
    guarded((mode) => {
      tap.record({ setMode: mode }, { scope: 'workbench', direction: 'out', api: 'canUseTool(模式)' });
      deps.permission.setMode(mode);
      return { mode };
    }, permissionModeSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.permissionSetAllowlist,
    guarded((dto) => {
      tap.record({ setAllowlist: dto.toolNames }, { scope: 'workbench', direction: 'out', api: 'canUseTool(允许列表)' });
      deps.permission.setAllowlist(dto.toolNames);
      return { allowlist: deps.permission.getAllowlist() };
    }, setAllowlistSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.permissionDecide,
    guarded((dto) => {
      tap.record({ decision: dto.behavior, id: dto.id }, { scope: 'workbench', direction: 'out', api: 'canUseTool(裁决)' });
      const accepted = deps.permission.decide(dto.id, {
        behavior: dto.behavior,
        message: dto.message,
      });
      return { accepted };
    }, permissionDecideSchema),
  );

  // —— 模型 ——
  ipcMain.handle(IPC_CHANNELS.modelsList, guarded(() => deps.models.refresh(deps.sdk.getDaemon())));
  ipcMain.handle(
    IPC_CHANNELS.modelsSwitch,
    guarded(async (dto) => {
      tap.record({ model: dto.model }, { scope: 'workbench', direction: 'out', api: 'query.setModel()' });
      const q = deps.chat.getQuery();
      if (q) {
        await deps.models.switchModel(q, dto.model);
      }
      return { model: dto.model };
    }, switchModelSchema),
  );

  // —— 会话管理 ——
  ipcMain.handle(IPC_CHANNELS.sessionsList, guarded(() => deps.sessions.list()));
  ipcMain.handle(IPC_CHANNELS.sessionsFork, guarded((dto) => deps.sessions.fork(dto.sessionId), sessionIdSchema));
  ipcMain.handle(IPC_CHANNELS.sessionsHistory, guarded((dto) => deps.sessions.history(dto.sessionId), sessionIdSchema));
  ipcMain.handle(IPC_CHANNELS.sessionsRemove, guarded((dto) => deps.sessions.remove(dto.sessionId), sessionIdSchema));

  // —— 检查器（数据源 = MessageTap） ——
  const subscribed = new Set<number>();
  ipcMain.handle(
    IPC_CHANNELS.inspectorSubscribe,
    guarded((_, event) => {
      subscribed.add(event.sender.id);
      return { subscribed: true };
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.inspectorUnsubscribe,
    guarded((_, event) => {
      subscribed.delete(event.sender.id);
      return { subscribed: false };
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.inspectorBacklog,
    guarded((dto) => tap.backlog(dto.limit), inspectorBacklogSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.inspectorExport,
    guarded(async (dto) => {
      const text = tap.exportScope(dto.scope);
      if (!text) {
        throw new Error(`scope "${dto.scope}" 暂无日志可导出`);
      }
      const win = getWindow();
      const result = win
        ? await dialog.showSaveDialog(win, {
            title: '导出原始消息日志（NDJSON）',
            defaultPath: `${sanitizeScopeName(dto.scope)}.ndjson`,
            filters: [{ name: 'NDJSON', extensions: ['ndjson'] }],
          })
        : { canceled: true as const, filePath: undefined };
      if (result.canceled || !result.filePath) {
        return { exported: false, path: null, lineCount: 0 };
      }
      writeFileSync(result.filePath, text, 'utf-8');
      return { exported: true, path: result.filePath, lineCount: text.trim().split('\n').length };
    }, inspectorExportSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.inspectorClear,
    guarded((dto) => {
      // 清空事件本身也随目标来源一并清除，保证清空后无残留条目
      tap.record(
        { action: 'clear' },
        { scope: dto.scope ?? 'inspector', direction: 'out', kind: 'lifecycle', api: 'clear()' },
      );
      return tap.clearScope(dto.scope ?? null);
    }, inspectorClearSchema),
  );
  // —— 扩展管理：Plugin ——
  ipcMain.handle(
    IPC_CHANNELS.pluginsValidate,
    guarded(async (dto) => {
      const report = await deps.plugins.validate(dto.path, { daemon: deps.sdk.getDaemon() });
      tap.record(
        { path: dto.path, valid: report.valid, errorCount: report.summary.errorCount },
        { scope: 'extensions', direction: 'out', api: 'validatePlugin()' },
      );
      return report;
    }, pluginValidateSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.pluginsList,
    guarded(async (dto) => {
      const plugins = await deps.plugins.list(dto);
      tap.record({ count: plugins.length }, { scope: 'extensions', direction: 'out', api: 'listPlugins()' });
      return plugins;
    }, pluginsListSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.pluginsInstall,
    guarded(async (dto) => {
      tap.record(
        { path: dto.path, scope: dto.scope },
        { scope: 'extensions', direction: 'out', api: 'installPlugin()' },
      );
      return deps.plugins.install(dto.path, { scope: dto.scope, cwd: dto.cwd });
    }, pluginInstallSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.pluginsUninstall,
    guarded(async (dto) => {
      tap.record(
        { pluginId: dto.pluginId, keepData: dto.keepData },
        { scope: 'extensions', direction: 'out', api: 'uninstallPlugin()' },
      );
      return deps.plugins.uninstall(dto.pluginId, {
        scope: dto.scope,
        cwd: dto.cwd,
        keepData: dto.keepData,
      });
    }, pluginUninstallSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.pluginsToggle,
    guarded(async (dto) => {
      tap.record(
        { pluginId: dto.pluginId, enabled: dto.enabled },
        { scope: 'extensions', direction: 'out', api: 'enablePlugin()/disablePlugin()' },
      );
      if (dto.enabled) {
        await deps.plugins.enable(dto.pluginId, { scope: dto.scope, cwd: dto.cwd });
      } else {
        await deps.plugins.disable(dto.pluginId, { scope: dto.scope, cwd: dto.cwd });
      }
      return { pluginId: dto.pluginId, enabled: dto.enabled };
    }, pluginToggleSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.pluginsSessionList,
    guarded(async () => {
      const plugins = await deps.plugins.listInSession(deps.chat.getQuery());
      tap.record({ count: plugins.length }, { scope: 'extensions', direction: 'out', api: 'q.listPlugins()' });
      return plugins;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.pluginsSessionReload,
    guarded(async (dto) => {
      tap.record(
        { pluginIds: dto.pluginIds },
        { scope: 'extensions', direction: 'out', api: 'q.reloadPlugins()' },
      );
      return deps.plugins.reloadInSession(deps.chat.getQuery(), dto.pluginIds);
    }, pluginsReloadSchema),
  );

  // —— 扩展管理：Skill（文件 CRUD + 会话级发现/刷新） ——
  ipcMain.handle(IPC_CHANNELS.skillsListDirs, guarded(() => deps.skills.listDirs()));
  ipcMain.handle(
    IPC_CHANNELS.skillsDiscover,
    guarded(async () => {
      const skills = await deps.skills.discover();
      tap.record({ count: skills.length }, { scope: 'extensions', direction: 'out', api: 'skill.discover()' });
      return skills;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.skillsCreate,
    guarded(async (dto) => {
      const result = await deps.skills.create(dto.dirId, dto.name, dto.content);
      tap.record(
        { dirId: dto.dirId, name: dto.name },
        { scope: 'extensions', direction: 'out', api: 'skill.create()' },
      );
      return result;
    }, skillCreateSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.skillsRead,
    guarded((dto) => deps.skills.read(dto.dirId, dto.name), skillTargetSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.skillsUpdate,
    guarded(async (dto) => {
      const result = await deps.skills.update(dto.dirId, dto.name, dto.content);
      tap.record(
        { dirId: dto.dirId, name: dto.name },
        { scope: 'extensions', direction: 'out', api: 'skill.update()' },
      );
      return result;
    }, skillUpdateSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.skillsRemove,
    guarded(async (dto) => {
      await deps.skills.remove(dto.dirId, dto.name);
      tap.record(
        { dirId: dto.dirId, name: dto.name },
        { scope: 'extensions', direction: 'out', api: 'skill.remove()' },
      );
      return { removed: true };
    }, skillTargetSchema),
  );
  ipcMain.handle(IPC_CHANNELS.skillsListOverrides, guarded(() => deps.skills.getOverrides()));
  ipcMain.handle(
    IPC_CHANNELS.skillsSetOverride,
    guarded((dto) => {
      tap.record(
        { name: dto.name, state: dto.state },
        { scope: 'extensions', direction: 'out', api: 'skill.skillOverrides' },
      );
      return deps.skills.setOverride(dto.name, dto.state);
    }, skillSetOverrideSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.skillsSessionList,
    guarded(async () => {
      const skills = await deps.skills.listFromSession(deps.chat.getQuery());
      tap.record({ count: skills.length }, { scope: 'extensions', direction: 'out', api: 'q.initializationResult()' });
      return skills;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.skillsSessionReload,
    guarded(async () => {
      tap.record({}, { scope: 'extensions', direction: 'out', api: 'q.reloadSkills()' });
      return deps.skills.reloadFromSession(deps.chat.getQuery());
    }),
  );

  // —— 扩展管理：MCP（配置库 + 运行期变更 + 状态 + OAuth） ——
  ipcMain.handle(IPC_CHANNELS.mcpConfigList, guarded(() => deps.mcp.list()));
  ipcMain.handle(
    IPC_CHANNELS.mcpConfigCreate,
    guarded((dto) => {
      const created = deps.mcp.create(dto);
      tap.record(
        { configKey: dto.name, kind: dto.kind },
        { scope: 'extensions', direction: 'out', api: 'mcp.config.create()' },
      );
      return created;
    }, mcpConfigDraftSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpConfigUpdate,
    guarded((dto) => {
      const updated = deps.mcp.update(dto.configKey, dto.draft);
      tap.record(
        { configKey: dto.configKey, kind: dto.draft.kind },
        { scope: 'extensions', direction: 'out', api: 'mcp.config.update()' },
      );
      return updated;
    }, mcpConfigUpdateSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpConfigRemove,
    guarded((dto) => {
      deps.mcp.remove(dto.configKey);
      tap.record({ configKey: dto.configKey }, { scope: 'extensions', direction: 'out', api: 'mcp.config.remove()' });
      return { removed: true };
    }, mcpConfigKeySchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpConfigSetEnabled,
    guarded((dto) => {
      const updated = deps.mcp.setEnabled(dto.configKey, dto.enabled);
      tap.record(
        { configKey: dto.configKey, enabled: dto.enabled },
        { scope: 'extensions', direction: 'out', api: 'mcp.config.setEnabled()' },
      );
      return updated;
    }, mcpConfigSetEnabledSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpStatusList,
    guarded(async () => {
      const statuses = await deps.mcp.statusFromSession(deps.chat.getQuery());
      tap.record({ count: statuses.length }, { scope: 'extensions', direction: 'out', api: 'q.mcp.listServers()' });
      return statuses;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpApplyConfigs,
    guarded(async () => {
      tap.record({ action: 'apply-configs' }, { scope: 'extensions', direction: 'out', api: 'q.mcp.configureServers()' });
      return deps.mcp.applyConfigsInSession(deps.chat.getQuery());
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpReloadServers,
    guarded(async (dto) => {
      tap.record(dto, { scope: 'extensions', direction: 'out', api: 'q.mcp.reloadServers()' });
      return deps.mcp.reloadInSession(deps.chat.getQuery(), dto);
    }, mcpReloadServersSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpOAuthStart,
    guarded(async (dto) => {
      const result = await deps.mcp.startOAuth(deps.chat.getQuery(), dto.serverName, dto.redirectUri);
      // authUrl 是授权入口不是密钥，但 host 侧仍只记状态（requiresUserAction），不落 URL 细节
      tap.record(
        { serverName: dto.serverName, requiresUserAction: result.requiresUserAction },
        { scope: 'extensions', direction: 'out', api: 'q.mcpAuthenticate()' },
      );
      return result;
    }, mcpOAuthStartSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.mcpOAuthSubmit,
    guarded(async (dto) => {
      await deps.mcp.submitOAuthCallback(deps.chat.getQuery(), dto.serverName, dto.callbackUrl);
      tap.record(
        { serverName: dto.serverName },
        { scope: 'extensions', direction: 'out', api: 'q.mcpSubmitOAuthCallbackUrl()' },
      );
      return { submitted: true };
    }, mcpOAuthSubmitSchema),
  );

  // —— 斜杠菜单能力快照（工作台输入框敲 / 弹出）：技能/插件/MCP 优先会话实时清单，
  //    会话未启动或会话面不可用时回退本地清单（技能目录 / 插件全局清单 / 持久化 MCP 配置），
  //    命令仅会话初始化结果提供（组装逻辑见 slash-capabilities.ts） ——
  ipcMain.handle(
    IPC_CHANNELS.slashCapabilities,
    guarded(async () => {
      const result = await resolveSlashCapabilities({
        getQuery: () => deps.chat.getQuery(),
        skills: deps.skills,
        plugins: deps.plugins,
        mcp: deps.mcp,
      });
      tap.record(
        {
          queryAvailable: result.queryAvailable,
          counts: {
            skills: result.skills.length,
            plugins: result.plugins.length,
            mcp: result.mcp.length,
            commands: result.commands.length,
          },
        },
        { scope: 'workbench', direction: 'out', api: 'slash.capabilities()' },
      );
      return result;
    }),
  );

  // —— 市场（随应用分发的离线商品目录；安装动作复用三个 Registry） ——
  ipcMain.handle(
    IPC_CHANNELS.marketplaceCatalog,
    guarded(() => {
      const result = deps.marketplace.catalog();
      tap.record(
        { count: result.items.length, errorCount: result.errors.length },
        { scope: 'marketplace', direction: 'out', api: 'marketplace.catalog()' },
      );
      return result;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.marketplaceStatuses,
    guarded(async () => {
      const statuses = await deps.marketplace.statuses();
      tap.record({ count: statuses.length }, { scope: 'marketplace', direction: 'out', api: 'marketplace.statuses()' });
      return statuses;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.marketplaceInstall,
    guarded(async (dto) => {
      tap.record(
        { itemId: dto.itemId, scope: dto.scope ?? null, skillDirId: dto.skillDirId ?? null },
        { scope: 'marketplace', direction: 'out', api: 'marketplace.install()' },
      );
      return deps.marketplace.install(dto.itemId, {
        scope: dto.scope,
        skillDirId: dto.skillDirId,
      });
    }, marketplaceInstallSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.marketplaceUninstall,
    guarded(async (dto) => {
      tap.record({ itemId: dto.itemId }, { scope: 'marketplace', direction: 'out', api: 'marketplace.uninstall()' });
      return deps.marketplace.uninstall(dto.itemId);
    }, marketplaceTargetSchema),
  );

  // —— 场景引擎 ——
  ipcMain.handle(IPC_CHANNELS.scenariosList, guarded(() => deps.scenarioLoader.load()));
  ipcMain.handle(
    IPC_CHANNELS.scenarioStart,
    guarded(async (dto) => {
      const scenario = deps.scenarioLoader.load().scenarios.find((s) => s.id === dto.scenarioId);
      if (!scenario) {
        throw new Error(`场景 "${dto.scenarioId}" 不存在（可能是定义文件未通过校验，见目录页错误提示）`);
      }
      const auth = dto.auth
        ? dto.auth.kind === 'serviceAccount'
          ? createServiceAccountKeyAuth(dto.auth.secret)
          : createAccessTokenAuth(dto.auth.secret)
        : dto.alias
          ? deps.credentials.load(dto.alias)
          : null;
      if (!auth) {
        throw new Error(`无法解析凭据（别名 ${dto.alias ?? '?'} 不存在或解密失败）`);
      }
      // 场景步骤同样走 daemon 绑定：先把 daemon 对齐到场景凭据
      await deps.sdk.ensureDaemon(auth);
      tap.record(
        { scenarioId: dto.scenarioId, playback: dto.playback ?? 'manual' },
        { scope: dto.scenarioId, direction: 'out', api: 'scenario.start()', kind: 'lifecycle' },
      );
      deps.scenarioRunner.start(scenario, {
        auth,
        model: dto.model,
        playback: dto.playback ?? 'manual',
      });
      return deps.scenarioRunner.getState();
    }, scenarioStartSchema),
  );
  ipcMain.handle(
    IPC_CHANNELS.scenarioNext,
    guarded(() => {
      deps.scenarioRunner.next();
      return deps.scenarioRunner.getState();
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.scenarioRetry,
    guarded(() => {
      deps.scenarioRunner.retry();
      return deps.scenarioRunner.getState();
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.scenarioSkip,
    guarded(() => {
      deps.scenarioRunner.skip();
      return deps.scenarioRunner.getState();
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.scenarioStop,
    guarded(() => {
      deps.scenarioRunner.stop();
      return deps.scenarioRunner.getState();
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.scenarioSetPlayback,
    guarded((mode) => {
      deps.scenarioRunner.setPlayback(mode);
      return deps.scenarioRunner.getState();
    }, scenarioPlaybackSchema),
  );

  deps.inspectorHub.on('batch', (batch: unknown[]) => {
    for (const id of subscribed) {
      const contents = deps.getWindow()?.webContents;
      if (contents && contents.id === id && !contents.isDestroyed()) {
        contents.send(IPC_CHANNELS.events.inspectorBatch, batch);
      }
    }
  });

  // —— 主进程 → 渲染进程推送 ——
  deps.chat.on('message', (msg) => broadcast(IPC_CHANNELS.events.sessionMessage, msg));
  deps.chat.on('turnStatus', (status) => broadcast(IPC_CHANNELS.events.sessionStatus, status));
  deps.chat.on('error', (error) =>
    broadcast(IPC_CHANNELS.events.appError, {
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  deps.permission.events.on('request', (request) =>
    broadcast(IPC_CHANNELS.events.approvalRequest, request),
  );
  deps.permission.events.on('withdrawn', (withdrawn) =>
    broadcast(IPC_CHANNELS.events.approvalWithdrawn, withdrawn),
  );
  deps.scenarioRunner.on('message', (payload) => broadcast(IPC_CHANNELS.events.scenarioMessage, payload));
  deps.scenarioRunner.on('state', (state) => broadcast(IPC_CHANNELS.events.scenarioState, state));
  deps.scenarioRunner.on('error', (message) => broadcast(IPC_CHANNELS.events.scenarioError, { message }));
}