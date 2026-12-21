import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type CredentialSaveDto,
  type MainToRendererEvent,
  type McpConfigDraftDto,
  type McpConfigKeyDto,
  type McpConfigSetEnabledDto,
  type McpConfigUpdateDto,
  type McpOAuthStartDto,
  type McpOAuthSubmitDto,
  type McpReloadServersDto,
  type MarketplaceInstallDto,
  type MarketplaceTargetDto,
  type PermissionDecideDto,
  type PermissionModeDto,
  type PluginInstallDto,
  type PluginsListDto,
  type PluginsReloadDto,
  type PluginToggleDto,
  type PluginUninstallDto,
  type PluginValidateDto,
  type RewindDto,
  type ScenarioPlaybackDto,
  type ScenarioStartDto,
  type SessionIdDto,
  type SessionSendDto,
  type SetAllowlistDto,
  type SkillCreateDto,
  type SkillSetOverrideDto,
  type SkillTargetDto,
  type SkillUpdateDto,
  type SlashCapabilitiesDto,
  type SwitchModelDto,
} from '../shared/ipc';

function subscribe(channel: string, callback: (payload: unknown) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: unknown): void => {
    callback(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  ping: (): Promise<string> => ipcRenderer.invoke(IPC_CHANNELS.ping),

  credentials: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.credentialsList),
    save: (dto: CredentialSaveDto) => ipcRenderer.invoke(IPC_CHANNELS.credentialsSave, dto),
    remove: (alias: string) => ipcRenderer.invoke(IPC_CHANNELS.credentialsRemove, { alias }),
  },

  session: {
    /** 发送一条消息（priority：默认 next 排队；now = 插话打断当前轮）。 */
    send: (dto: SessionSendDto) => ipcRenderer.invoke(IPC_CHANNELS.sessionsSend, dto),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.sessionsClose),
    interrupt: () => ipcRenderer.invoke(IPC_CHANNELS.sessionInterrupt),
    rewind: (dto: RewindDto) => ipcRenderer.invoke(IPC_CHANNELS.sessionRewind, dto),
    onMessage: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.sessionMessage }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.sessionMessage, cb as (p: unknown) => void),
    onStatus: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.sessionStatus }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.sessionStatus, cb as (p: unknown) => void),
    onError: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.appError }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.appError, cb as (p: unknown) => void),
  },

  permission: {
    setMode: (mode: PermissionModeDto) => ipcRenderer.invoke(IPC_CHANNELS.permissionSetMode, mode),
    setAllowlist: (dto: SetAllowlistDto) => ipcRenderer.invoke(IPC_CHANNELS.permissionSetAllowlist, dto),
    decide: (dto: PermissionDecideDto) => ipcRenderer.invoke(IPC_CHANNELS.permissionDecide, dto),
    onRequest: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.approvalRequest }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.approvalRequest, cb as (p: unknown) => void),
    onWithdrawn: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.approvalWithdrawn }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.approvalWithdrawn, cb as (p: unknown) => void),
  },

  models: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.modelsList),
    switch: (dto: SwitchModelDto) => ipcRenderer.invoke(IPC_CHANNELS.modelsSwitch, dto),
  },

  sessions: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.sessionsList),
    fork: (dto: SessionIdDto) => ipcRenderer.invoke(IPC_CHANNELS.sessionsFork, dto),
    history: (dto: SessionIdDto) => ipcRenderer.invoke(IPC_CHANNELS.sessionsHistory, dto),
    remove: (dto: SessionIdDto) => ipcRenderer.invoke(IPC_CHANNELS.sessionsRemove, dto),
  },

  plugins: {
    validate: (dto: PluginValidateDto) => ipcRenderer.invoke(IPC_CHANNELS.pluginsValidate, dto),
    list: (dto?: PluginsListDto) => ipcRenderer.invoke(IPC_CHANNELS.pluginsList, dto ?? {}),
    install: (dto: PluginInstallDto) => ipcRenderer.invoke(IPC_CHANNELS.pluginsInstall, dto),
    uninstall: (dto: PluginUninstallDto) => ipcRenderer.invoke(IPC_CHANNELS.pluginsUninstall, dto),
    toggle: (dto: PluginToggleDto) => ipcRenderer.invoke(IPC_CHANNELS.pluginsToggle, dto),
    sessionList: () => ipcRenderer.invoke(IPC_CHANNELS.pluginsSessionList),
    sessionReload: (dto?: PluginsReloadDto) => ipcRenderer.invoke(IPC_CHANNELS.pluginsSessionReload, dto ?? {}),
  },

  skills: {
    listDirs: () => ipcRenderer.invoke(IPC_CHANNELS.skillsListDirs),
    discover: () => ipcRenderer.invoke(IPC_CHANNELS.skillsDiscover),
    create: (dto: SkillCreateDto) => ipcRenderer.invoke(IPC_CHANNELS.skillsCreate, dto),
    read: (dto: SkillTargetDto) => ipcRenderer.invoke(IPC_CHANNELS.skillsRead, dto),
    update: (dto: SkillUpdateDto) => ipcRenderer.invoke(IPC_CHANNELS.skillsUpdate, dto),
    remove: (dto: SkillTargetDto) => ipcRenderer.invoke(IPC_CHANNELS.skillsRemove, dto),
    listOverrides: () => ipcRenderer.invoke(IPC_CHANNELS.skillsListOverrides),
    setOverride: (dto: SkillSetOverrideDto) => ipcRenderer.invoke(IPC_CHANNELS.skillsSetOverride, dto),
    sessionList: () => ipcRenderer.invoke(IPC_CHANNELS.skillsSessionList),
    sessionReload: () => ipcRenderer.invoke(IPC_CHANNELS.skillsSessionReload),
  },

  mcp: {
    configList: () => ipcRenderer.invoke(IPC_CHANNELS.mcpConfigList),
    configCreate: (dto: McpConfigDraftDto) => ipcRenderer.invoke(IPC_CHANNELS.mcpConfigCreate, dto),
    configUpdate: (dto: McpConfigUpdateDto) => ipcRenderer.invoke(IPC_CHANNELS.mcpConfigUpdate, dto),
    configRemove: (dto: McpConfigKeyDto) => ipcRenderer.invoke(IPC_CHANNELS.mcpConfigRemove, dto),
    configSetEnabled: (dto: McpConfigSetEnabledDto) => ipcRenderer.invoke(IPC_CHANNELS.mcpConfigSetEnabled, dto),
    statusList: () => ipcRenderer.invoke(IPC_CHANNELS.mcpStatusList),
    applyConfigs: () => ipcRenderer.invoke(IPC_CHANNELS.mcpApplyConfigs),
    reloadServers: (dto?: McpReloadServersDto) => ipcRenderer.invoke(IPC_CHANNELS.mcpReloadServers, dto ?? {}),
    oauthStart: (dto: McpOAuthStartDto) => ipcRenderer.invoke(IPC_CHANNELS.mcpOAuthStart, dto),
    oauthSubmit: (dto: McpOAuthSubmitDto) => ipcRenderer.invoke(IPC_CHANNELS.mcpOAuthSubmit, dto),
  },

  marketplace: {
    catalog: () => ipcRenderer.invoke(IPC_CHANNELS.marketplaceCatalog),
    statuses: () => ipcRenderer.invoke(IPC_CHANNELS.marketplaceStatuses),
    install: (dto: MarketplaceInstallDto) => ipcRenderer.invoke(IPC_CHANNELS.marketplaceInstall, dto),
    uninstall: (dto: MarketplaceTargetDto) => ipcRenderer.invoke(IPC_CHANNELS.marketplaceUninstall, dto),
  },

  slash: {
    capabilities: (): Promise<SlashCapabilitiesDto> => ipcRenderer.invoke(IPC_CHANNELS.slashCapabilities),
  },

  inspector: {
    subscribe: () => ipcRenderer.invoke(IPC_CHANNELS.inspectorSubscribe),
    unsubscribe: () => ipcRenderer.invoke(IPC_CHANNELS.inspectorUnsubscribe),
    backlog: (limit?: number) => ipcRenderer.invoke(IPC_CHANNELS.inspectorBacklog, { limit }),
    exportNdjson: (scope: string) => ipcRenderer.invoke(IPC_CHANNELS.inspectorExport, { scope }),
    clear: (scope?: string) => ipcRenderer.invoke(IPC_CHANNELS.inspectorClear, { scope }),
    onBatch: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.inspectorBatch }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.inspectorBatch, cb as (p: unknown) => void),
  },

  scenario: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.scenariosList),
    start: (dto: ScenarioStartDto) => ipcRenderer.invoke(IPC_CHANNELS.scenarioStart, dto),
    next: () => ipcRenderer.invoke(IPC_CHANNELS.scenarioNext),
    retry: () => ipcRenderer.invoke(IPC_CHANNELS.scenarioRetry),
    skip: () => ipcRenderer.invoke(IPC_CHANNELS.scenarioSkip),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.scenarioStop),
    setPlayback: (mode: ScenarioPlaybackDto) => ipcRenderer.invoke(IPC_CHANNELS.scenarioSetPlayback, mode),
    onMessage: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.scenarioMessage }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.scenarioMessage, cb as (p: unknown) => void),
    onState: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.scenarioState }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.scenarioState, cb as (p: unknown) => void),
    onError: (cb: (payload: Extract<MainToRendererEvent, { channel: typeof IPC_CHANNELS.events.scenarioError }>['payload']) => void) =>
      subscribe(IPC_CHANNELS.events.scenarioError, cb as (p: unknown) => void),
  },
};

export type PreloadApi = typeof api;

contextBridge.exposeInMainWorld('sdkDemo', api);