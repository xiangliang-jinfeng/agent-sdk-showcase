import { z } from 'zod';
import type {
  ScenarioMessageEventPayload,
  ScenarioStateSnapshot,
} from './scenario';

/** IPC 通道清单：preload 白名单只暴露声明过的通道名。 */
export const IPC_CHANNELS = {
  ping: 'app:ping',
  credentialsList: 'credentials:list',
  credentialsSave: 'credentials:save',
  credentialsRemove: 'credentials:remove',
  sessionsSend: 'sessions:send',
  sessionsClose: 'sessions:close',
  sessionInterrupt: 'session:interrupt',
  sessionRewind: 'session:rewind',
  permissionSetMode: 'permission:set-mode',
  permissionSetAllowlist: 'permission:set-allowlist',
  permissionDecide: 'permission:decide',
  modelsList: 'models:list',
  modelsSwitch: 'models:switch',
  sessionsList: 'sessions:list',
  sessionsFork: 'sessions:fork',
  sessionsHistory: 'sessions:history',
  sessionsRemove: 'sessions:remove',
  inspectorSubscribe: 'inspector:subscribe',
  inspectorUnsubscribe: 'inspector:unsubscribe',
  inspectorBacklog: 'inspector:backlog',
  inspectorExport: 'inspector:export',
  inspectorClear: 'inspector:clear',
  scenariosList: 'scenario:list',
  scenarioStart: 'scenario:start',
  scenarioNext: 'scenario:next',
  scenarioRetry: 'scenario:retry',
  scenarioSkip: 'scenario:skip',
  scenarioStop: 'scenario:stop',
  scenarioSetPlayback: 'scenario:set-playback',
  pluginsValidate: 'plugins:validate',
  pluginsList: 'plugins:list',
  pluginsInstall: 'plugins:install',
  pluginsUninstall: 'plugins:uninstall',
  pluginsToggle: 'plugins:toggle',
  pluginsSessionList: 'plugins:session-list',
  pluginsSessionReload: 'plugins:session-reload',
  skillsListDirs: 'skills:list-dirs',
  skillsDiscover: 'skills:discover',
  skillsCreate: 'skills:create',
  skillsRead: 'skills:read',
  skillsUpdate: 'skills:update',
  skillsRemove: 'skills:remove',
  skillsListOverrides: 'skills:list-overrides',
  skillsSetOverride: 'skills:set-override',
  skillsSessionList: 'skills:session-list',
  skillsSessionReload: 'skills:session-reload',
  mcpConfigList: 'mcp:config-list',
  mcpConfigCreate: 'mcp:config-create',
  mcpConfigUpdate: 'mcp:config-update',
  mcpConfigRemove: 'mcp:config-remove',
  mcpConfigSetEnabled: 'mcp:config-set-enabled',
  mcpStatusList: 'mcp:status-list',
  mcpApplyConfigs: 'mcp:apply-configs',
  mcpReloadServers: 'mcp:reload-servers',
  mcpOAuthStart: 'mcp:oauth-start',
  mcpOAuthSubmit: 'mcp:oauth-submit',
  slashCapabilities: 'slash:capabilities',
  marketplaceCatalog: 'marketplace:catalog',
  marketplaceStatuses: 'marketplace:statuses',
  marketplaceInstall: 'marketplace:install',
  marketplaceUninstall: 'marketplace:uninstall',
  events: {
    sessionMessage: 'events:session-message',
    sessionStatus: 'events:session-status',
    approvalRequest: 'events:approval-request',
    approvalWithdrawn: 'events:approval-withdrawn',
    inspectorBatch: 'events:inspector-batch',
    appError: 'events:app-error',
    scenarioMessage: 'events:scenario-message',
    scenarioState: 'events:scenario-state',
    scenarioError: 'events:scenario-error',
  },
} as const;

export const credentialSaveSchema = z.object({
  alias: z.string().trim().min(1).max(64),
  kind: z.enum(['accessToken', 'serviceAccount']),
  secret: z.string().min(1),
});
export type CredentialSaveDto = z.infer<typeof credentialSaveSchema>;

/** 消息优先级：next = 当前轮完成后排队处理（默认，SDK 在安全边界注入）；now = 插话打断当前轮。 */
export type ChatPriority = 'next' | 'now';

export const sessionSendSchema = z
  .object({
    prompt: z.string().min(1),
    priority: z.enum(['next', 'now']).optional(),
    alias: z.string().trim().min(1).optional(),
    auth: z
      .object({
        kind: z.enum(['accessToken', 'serviceAccount']),
        secret: z.string().min(1),
      })
      .optional(),
    model: z.string().optional(),
    resume: z.string().optional(),
    forkSession: z.boolean().optional(),
    cwd: z.string().optional(),
    maxTurns: z.number().int().positive().optional(),
  })
  .refine((d) => d.alias !== undefined || d.auth !== undefined, {
    message: 'alias 与 auth 至少提供其一',
  });
export type SessionSendDto = z.infer<typeof sessionSendSchema>;
export interface SessionSendResult {
  status: 'queued';
  priority: ChatPriority;
}

export const rewindSchema = z.object({
  messageId: z.string().min(1),
  scope: z.enum(['conversation', 'files', 'both']).optional(),
});
export type RewindDto = z.infer<typeof rewindSchema>;

export const permissionModeSchema = z.enum(['auto-approve', 'allowlist', 'ask']);
export type PermissionModeDto = z.infer<typeof permissionModeSchema>;

export const setAllowlistSchema = z.object({
  toolNames: z.array(z.string().trim().min(1)).max(200),
});
export type SetAllowlistDto = z.infer<typeof setAllowlistSchema>;

export const permissionDecideSchema = z.object({
  id: z.string().uuid(),
  behavior: z.enum(['allow', 'deny']),
  message: z.string().optional(),
});
export type PermissionDecideDto = z.infer<typeof permissionDecideSchema>;

export const switchModelSchema = z.object({ model: z.string().trim().min(1) });
export type SwitchModelDto = z.infer<typeof switchModelSchema>;

export const sessionIdSchema = z.object({ sessionId: z.string().trim().min(1) });
export type SessionIdDto = z.infer<typeof sessionIdSchema>;

export const inspectorBacklogSchema = z.object({
  limit: z.number().int().min(1).max(5000).optional(),
});
export type InspectorBacklogDto = z.infer<typeof inspectorBacklogSchema>;

export const inspectorExportSchema = z.object({ scope: z.string().trim().min(1) });
export type InspectorExportDto = z.infer<typeof inspectorExportSchema>;

export const inspectorClearSchema = z.object({
  /** 不传 = 清空全部来源；传 scope = 只清该来源。 */
  scope: z.string().trim().min(1).optional(),
});
export type InspectorClearDto = z.infer<typeof inspectorClearSchema>;

export const scenarioStartSchema = z
  .object({
    scenarioId: z.string().trim().min(1),
    alias: z.string().trim().min(1).optional(),
    auth: z
      .object({
        kind: z.enum(['accessToken', 'serviceAccount']),
        secret: z.string().min(1),
      })
      .optional(),
    model: z.string().optional(),
    playback: z.enum(['manual', 'auto']).optional(),
  })
  .refine((d) => d.alias !== undefined || d.auth !== undefined, {
    message: 'alias 与 auth 至少提供其一',
  });
export type ScenarioStartDto = z.infer<typeof scenarioStartSchema>;

export const scenarioPlaybackSchema = z.enum(['manual', 'auto']);
export type ScenarioPlaybackDto = z.infer<typeof scenarioPlaybackSchema>;

export const pluginScopeSchema = z.enum(['user', 'project', 'local']);
export type PluginScopeDto = z.infer<typeof pluginScopeSchema>;

export const pluginValidateSchema = z.object({
  path: z.string().trim().min(1),
});
export type PluginValidateDto = z.infer<typeof pluginValidateSchema>;

export const pluginsListSchema = z.object({
  cwd: z.string().trim().min(1).optional(),
});
export type PluginsListDto = z.infer<typeof pluginsListSchema>;

export const pluginInstallSchema = z.object({
  path: z.string().trim().min(1),
  scope: pluginScopeSchema.optional(),
  cwd: z.string().trim().min(1).optional(),
});
export type PluginInstallDto = z.infer<typeof pluginInstallSchema>;

export const pluginUninstallSchema = z.object({
  pluginId: z.string().trim().min(1),
  scope: pluginScopeSchema.optional(),
  cwd: z.string().trim().min(1).optional(),
  keepData: z.boolean().optional(),
});
export type PluginUninstallDto = z.infer<typeof pluginUninstallSchema>;

export const pluginToggleSchema = z.object({
  pluginId: z.string().trim().min(1),
  enabled: z.boolean(),
  scope: pluginScopeSchema.optional(),
  cwd: z.string().trim().min(1).optional(),
});
export type PluginToggleDto = z.infer<typeof pluginToggleSchema>;

export const pluginsReloadSchema = z.object({
  pluginIds: z.array(z.string().trim().min(1)).max(100).optional(),
});
export type PluginsReloadDto = z.infer<typeof pluginsReloadSchema>;

export const skillTargetSchema = z.object({
  dirId: z.string().trim().min(1),
  name: z.string().trim().min(1),
});
export type SkillTargetDto = z.infer<typeof skillTargetSchema>;

export const skillCreateSchema = skillTargetSchema.extend({
  content: z.string().min(1),
});
export type SkillCreateDto = z.infer<typeof skillCreateSchema>;

export const skillUpdateSchema = skillTargetSchema.extend({
  content: z.string().min(1),
});
export type SkillUpdateDto = z.infer<typeof skillUpdateSchema>;

export const skillOverrideStateSchema = z.enum(['on', 'name-only', 'user-invocable-only', 'off']);

export const skillSetOverrideSchema = z.object({
  name: z.string().trim().min(1),
  state: skillOverrideStateSchema.nullable(),
});
export type SkillSetOverrideDto = z.infer<typeof skillSetOverrideSchema>;

const stringRecordSchema = z.record(z.string());

export const mcpConfigDraftSchema = z
  .object({
    kind: z.enum(['stdio', 'sse', 'http']),
    name: z.string().trim().min(1),
    enabled: z.boolean().optional(),
    command: z.string().trim().min(1).optional(),
    args: z.array(z.string()).optional(),
    env: stringRecordSchema.optional(),
    url: z.string().trim().min(1).optional(),
    headers: stringRecordSchema.optional(),
    timeout: z.number().int().positive().optional(),
  })
  .refine((d) => d.kind !== 'stdio' || !!d.command?.trim(), {
    message: 'stdio 配置必须提供 command',
  })
  .refine((d) => d.kind === 'stdio' || !!d.url?.trim(), {
    message: 'sse/http 配置必须提供 url',
  });
export type McpConfigDraftDto = z.infer<typeof mcpConfigDraftSchema>;

export const mcpConfigUpdateSchema = z.object({
  configKey: z.string().trim().min(1),
  draft: mcpConfigDraftSchema,
});
export type McpConfigUpdateDto = z.infer<typeof mcpConfigUpdateSchema>;

export const mcpConfigKeySchema = z.object({ configKey: z.string().trim().min(1) });
export type McpConfigKeyDto = z.infer<typeof mcpConfigKeySchema>;

export const mcpConfigSetEnabledSchema = z.object({
  configKey: z.string().trim().min(1),
  enabled: z.boolean(),
});
export type McpConfigSetEnabledDto = z.infer<typeof mcpConfigSetEnabledSchema>;

export const mcpOAuthStartSchema = z.object({
  serverName: z.string().trim().min(1),
  redirectUri: z.string().trim().min(1).optional(),
});
export type McpOAuthStartDto = z.infer<typeof mcpOAuthStartSchema>;

export const mcpOAuthSubmitSchema = z.object({
  serverName: z.string().trim().min(1),
  callbackUrl: z.string().trim().min(1),
});
export type McpOAuthSubmitDto = z.infer<typeof mcpOAuthSubmitSchema>;

/** 斜杠菜单能力快照：技能 / 插件 / MCP 连接器 / CLI 命令（会话未启动时全部为空）。 */
export interface SlashCapabilitiesDto {
  queryAvailable: boolean;
  skills: Array<{ name: string; description?: string; source?: string }>;
  plugins: Array<{ name: string; displayName?: string; description?: string }>;
  mcp: Array<{ serverName: string; status: string }>;
  commands: Array<{ name: string; description?: string; argumentHint?: string }>;
}

export const mcpReloadServersSchema = z.object({
  plugins: z.boolean().optional(),
  serverIds: z.array(z.string().trim().min(1)).max(100).optional(),
});
export type McpReloadServersDto = z.infer<typeof mcpReloadServersSchema>;

export const marketplaceTargetSchema = z.object({
  itemId: z.string().trim().min(1),
});
export type MarketplaceTargetDto = z.infer<typeof marketplaceTargetSchema>;

export const marketplaceInstallSchema = marketplaceTargetSchema.extend({
  scope: pluginScopeSchema.optional(),
  skillDirId: z.string().trim().min(1).optional(),
});
export type MarketplaceInstallDto = z.infer<typeof marketplaceInstallSchema>;

/** 主进程推送事件类型（全部可 JSON 序列化）。 */
export interface SessionMessageEvent {
  channel: typeof IPC_CHANNELS.events.sessionMessage;
  payload: unknown;
}

export interface SessionStatusEvent {
  channel: typeof IPC_CHANNELS.events.sessionStatus;
  payload: 'idle' | 'running' | 'interrupted' | 'completed' | 'failed';
}

export interface ApprovalRequestEvent {
  channel: typeof IPC_CHANNELS.events.approvalRequest;
  payload: { id: string; toolName: string; input: Record<string, unknown> };
}

export interface ApprovalWithdrawnEvent {
  channel: typeof IPC_CHANNELS.events.approvalWithdrawn;
  payload: { id: string; reason: 'timeout' | 'aborted' };
}

export interface AppErrorEvent {
  channel: typeof IPC_CHANNELS.events.appError;
  payload: { message: string };
}

export interface ScenarioMessageEvent {
  channel: typeof IPC_CHANNELS.events.scenarioMessage;
  payload: ScenarioMessageEventPayload;
}

export interface ScenarioStateEvent {
  channel: typeof IPC_CHANNELS.events.scenarioState;
  payload: ScenarioStateSnapshot;
}

export interface ScenarioErrorEvent {
  channel: typeof IPC_CHANNELS.events.scenarioError;
  payload: { message: string };
}

export type MainToRendererEvent =
  | SessionMessageEvent
  | SessionStatusEvent
  | ApprovalRequestEvent
  | ApprovalWithdrawnEvent
  | AppErrorEvent
  | ScenarioMessageEvent
  | ScenarioStateEvent
  | ScenarioErrorEvent
  | { channel: typeof IPC_CHANNELS.events.inspectorBatch; payload: unknown[] };