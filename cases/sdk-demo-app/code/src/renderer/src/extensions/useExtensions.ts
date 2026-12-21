import { useCallback, useEffect, useState } from 'react';
import type { McpConfigDraftDto } from '../../../shared/ipc';
import type { SkillOverrideState } from '@qoder-ai/qoder-agent-sdk';

export function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// —— Plugin 视图类型 ——

export interface PluginResourceView {
  name: string;
  description?: string;
  argumentHint?: string;
  color?: string;
  type?: string;
  event?: string;
  matcher?: string;
}

export interface PluginView {
  id: string;
  name: string;
  source: string;
  version: string;
  scope: string;
  enabled: boolean;
  canDisable: boolean;
  displayName?: string;
  description?: string;
  path?: string;
  resources?: {
    skills: PluginResourceView[];
    agents: PluginResourceView[];
    mcpServers: PluginResourceView[];
    commands: PluginResourceView[];
    hooks: PluginResourceView[];
  };
}

export interface PluginValidationView {
  valid: boolean;
  summary: { errorCount: number; warningCount: number; componentCount: number };
  target?: { inputPath: string; resolvedPath: string };
  diagnostics: Array<{ severity: 'error' | 'warning'; code: string; message: string; phase: string }>;
}

export interface UninstallResultView {
  pluginId: string;
  fullyRemoved: boolean;
  reverseDependents: string[];
}

export interface ReloadPluginsView {
  commands: Array<{ name: string; description?: string }>;
  agents: Array<{ name: string; description?: string }>;
  plugins: Array<{ name: string; path: string; source?: string }>;
  mcpServers: Array<{ name?: string; serverName?: string; status: string }>;
  error_count?: number;
}

// —— Skill 视图类型 ——

export interface SkillDirView {
  id: string;
  kind: 'user' | 'project' | 'plugin';
  label: string;
  path: string;
}

export interface SkillView {
  name: string;
  description?: string;
  dirId: string;
  dirKind: SkillDirView['kind'];
  path: string;
  override?: SkillOverrideState;
  modifiedAt?: string;
}

export interface SessionSkillView {
  name: string;
  description?: string;
  source?: string;
}

// —— MCP 视图类型 ——

export interface McpConfigView {
  configKey: string;
  kind: 'stdio' | 'sse' | 'http';
  name: string;
  enabled: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  timeout?: number;
  hasSecrets: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface McpStatusView {
  serverName: string;
  serverId: string;
  status: string;
  bucket: 'pending' | 'connecting' | 'connected' | 'failed' | 'needs-auth' | 'disabled' | 'other';
  error?: string;
  serverInfo?: { name: string; version: string };
}

export interface McpOAuthView {
  requiresUserAction?: boolean;
  authUrl?: string;
  expiresAt?: string;
  cancelled?: boolean;
  reason?: string;
  credentialsDeleted?: boolean;
}

/**
 * 扩展管理页状态：三类扩展的清单、操作与错误提示。
 * 全部 SDK 调用经 preload 白名单 IPC 进入 main 进程。
 */
export function useExtensions(): {
  // 通用
  busy: boolean;
  appError: string | null;
  notice: string | null;
  setNotice: (text: string | null) => void;
  dismissError: () => void;
  // Plugin
  plugins: PluginView[];
  refreshPlugins: () => Promise<void>;
  validatePlugin: (path: string) => Promise<PluginValidationView | null>;
  installPlugin: (path: string, scope: string) => Promise<void>;
  uninstallPlugin: (pluginId: string, scope: string, keepData: boolean) => Promise<UninstallResultView | null>;
  togglePlugin: (pluginId: string, scope: string, enabled: boolean) => Promise<void>;
  sessionPlugins: PluginView[];
  refreshSessionPlugins: () => Promise<void>;
  reloadPlugins: (pluginIds?: string[]) => Promise<ReloadPluginsView | null>;
  // Skill
  skillDirs: SkillDirView[];
  skills: SkillView[];
  skillOverrides: Record<string, SkillOverrideState>;
  refreshSkills: () => Promise<void>;
  createSkill: (dirId: string, name: string, content: string) => Promise<void>;
  readSkill: (dirId: string, name: string) => Promise<{ content: string } | null>;
  updateSkill: (dirId: string, name: string, content: string) => Promise<void>;
  removeSkill: (dirId: string, name: string) => Promise<void>;
  setSkillOverride: (name: string, state: SkillOverrideState | null) => Promise<void>;
  sessionSkills: SessionSkillView[];
  refreshSessionSkills: () => Promise<void>;
  reloadSkills: () => Promise<SessionSkillView[] | null>;
  // MCP
  mcpConfigs: McpConfigView[];
  refreshMcpConfigs: () => Promise<void>;
  createMcpConfig: (draft: McpConfigDraftDto) => Promise<void>;
  updateMcpConfig: (configKey: string, draft: McpConfigDraftDto) => Promise<void>;
  removeMcpConfig: (configKey: string) => Promise<void>;
  setMcpEnabled: (configKey: string, enabled: boolean) => Promise<void>;
  mcpStatuses: McpStatusView[];
  refreshMcpStatuses: () => Promise<void>;
  applyMcpConfigs: () => Promise<void>;
  reloadMcpServers: (serverIds?: string[]) => Promise<void>;
  startMcpOAuth: (serverName: string) => Promise<McpOAuthView | null>;
  submitMcpOAuthCallback: (serverName: string, callbackUrl: string) => Promise<void>;
} {
  const [busy, setBusy] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [plugins, setPlugins] = useState<PluginView[]>([]);
  const [sessionPlugins, setSessionPlugins] = useState<PluginView[]>([]);

  const [skillDirs, setSkillDirs] = useState<SkillDirView[]>([]);
  const [skills, setSkills] = useState<SkillView[]>([]);
  const [skillOverrides, setSkillOverrides] = useState<Record<string, SkillOverrideState>>({});
  const [sessionSkills, setSessionSkills] = useState<SessionSkillView[]>([]);

  const [mcpConfigs, setMcpConfigs] = useState<McpConfigView[]>([]);
  const [mcpStatuses, setMcpStatuses] = useState<McpStatusView[]>([]);

  const run = useCallback(async <T,>(op: () => Promise<T>, errorPrefix: string): Promise<T | null> => {
    setBusy(true);
    try {
      return await op();
    } catch (error) {
      setAppError(`${errorPrefix}：${errText(error)}`);
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  // —— Plugin ——
  const refreshPlugins = useCallback(async () => {
    const list = await run(async () => (await window.sdkDemo.plugins.list({})) as PluginView[], '插件清单读取失败');
    if (list) setPlugins(list);
  }, [run]);

  const refreshSessionPlugins = useCallback(async () => {
    const list = await run(async () => (await window.sdkDemo.plugins.sessionList()) as PluginView[], '会话级插件清单读取失败');
    if (list) setSessionPlugins(list);
  }, [run]);

  const validatePlugin = useCallback(
    async (path: string) =>
      run(async () => (await window.sdkDemo.plugins.validate({ path })) as PluginValidationView, '插件校验失败'),
    [run],
  );

  const installPlugin = useCallback(
    async (path: string, scope: string) => {
      await run(
        async () =>
          window.sdkDemo.plugins.install({ path, scope: scope as 'user' | 'project' | 'local' }),
        '插件安装失败',
      );
      await refreshPlugins();
    },
    [run, refreshPlugins],
  );

  const uninstallPlugin = useCallback(
    async (pluginId: string, scope: string, keepData: boolean) => {
      const result = await run(
        async () =>
          window.sdkDemo.plugins.uninstall({
            pluginId,
            scope: scope as 'user' | 'project' | 'local',
            keepData,
          }),
        '插件卸载失败',
      );
      await refreshPlugins();
      return result as UninstallResultView | null;
    },
    [run, refreshPlugins],
  );

  const togglePlugin = useCallback(
    async (pluginId: string, scope: string, enabled: boolean) => {
      await run(
        async () =>
          window.sdkDemo.plugins.toggle({ pluginId, scope: scope as 'user' | 'project' | 'local', enabled }),
        enabled ? '插件启用失败' : '插件停用失败',
      );
      await refreshPlugins();
      setNotice(enabled ? '已启用：会话内需触发插件重载后生效。' : '已停用：会话内需触发插件重载后移除。');
    },
    [run, refreshPlugins],
  );

  const reloadPlugins = useCallback(
    async (pluginIds?: string[]) =>
      run(
        async () =>
          (await window.sdkDemo.plugins.sessionReload({ pluginIds })) as ReloadPluginsView,
        '插件重载失败',
      ),
    [run],
  );

  // —— Skill ——
  const refreshSkills = useCallback(async () => {
    const [dirs, discovered, overrides] = await Promise.all([
      window.sdkDemo.skills.listDirs() as Promise<SkillDirView[]>,
      window.sdkDemo.skills.discover() as Promise<SkillView[]>,
      window.sdkDemo.skills.listOverrides() as Promise<Record<string, SkillOverrideState>>,
    ]);
    setSkillDirs(dirs);
    setSkills(discovered);
    setSkillOverrides(overrides);
  }, []);

  const createSkill = useCallback(
    async (dirId: string, name: string, content: string) => {
      await run(async () => window.sdkDemo.skills.create({ dirId, name, content }), '新建 Skill 失败');
      await refreshSkills();
    },
    [run, refreshSkills],
  );

  const readSkill = useCallback(
    async (dirId: string, name: string) =>
      run(
        async () => (await window.sdkDemo.skills.read({ dirId, name })) as { content: string },
        '读取 Skill 失败',
      ),
    [run],
  );

  const updateSkill = useCallback(
    async (dirId: string, name: string, content: string) => {
      await run(async () => window.sdkDemo.skills.update({ dirId, name, content }), '保存 Skill 失败');
      await refreshSkills();
    },
    [run, refreshSkills],
  );

  const removeSkill = useCallback(
    async (dirId: string, name: string) => {
      await run(async () => window.sdkDemo.skills.remove({ dirId, name }), '删除 Skill 失败');
      await refreshSkills();
    },
    [run, refreshSkills],
  );

  const setSkillOverride = useCallback(
    async (name: string, state: SkillOverrideState | null) => {
      const next = await run(
        async () =>
          (await window.sdkDemo.skills.setOverride({ name, state })) as Record<string, SkillOverrideState>,
        '设置 Skill 可见性失败',
      );
      if (next) setSkillOverrides(next);
      await refreshSkills();
    },
    [run, refreshSkills],
  );

  const refreshSessionSkills = useCallback(async () => {
    const list = await run(
      async () => (await window.sdkDemo.skills.sessionList()) as SessionSkillView[],
      '主会话可用 Skill 读取失败',
    );
    if (list) setSessionSkills(list);
  }, [run]);

  const reloadSkills = useCallback(
    async () =>
      run(
        async () => {
          const result = (await window.sdkDemo.skills.sessionReload()) as { skills: SessionSkillView[] };
          setSessionSkills(result.skills ?? []);
          return result.skills ?? [];
        },
        'Skill 重载失败',
      ),
    [run],
  );

  // —— MCP ——
  const refreshMcpConfigs = useCallback(async () => {
    const list = await run(async () => (await window.sdkDemo.mcp.configList()) as McpConfigView[], 'MCP 配置读取失败');
    if (list) setMcpConfigs(list);
  }, [run]);

  const createMcpConfig = useCallback(
    async (draft: McpConfigDraftDto) => {
      await run(async () => window.sdkDemo.mcp.configCreate(draft), 'MCP 配置创建失败');
      await refreshMcpConfigs();
    },
    [run, refreshMcpConfigs],
  );

  const updateMcpConfig = useCallback(
    async (configKey: string, draft: McpConfigDraftDto) => {
      await run(async () => window.sdkDemo.mcp.configUpdate({ configKey, draft }), 'MCP 配置保存失败');
      await refreshMcpConfigs();
    },
    [run, refreshMcpConfigs],
  );

  const removeMcpConfig = useCallback(
    async (configKey: string) => {
      await run(async () => window.sdkDemo.mcp.configRemove({ configKey }), 'MCP 配置删除失败');
      await refreshMcpConfigs();
    },
    [run, refreshMcpConfigs],
  );

  const setMcpEnabled = useCallback(
    async (configKey: string, enabled: boolean) => {
      await run(async () => window.sdkDemo.mcp.configSetEnabled({ configKey, enabled }), 'MCP 启停失败');
      await refreshMcpConfigs();
    },
    [run, refreshMcpConfigs],
  );

  const refreshMcpStatuses = useCallback(async () => {
    const list = await run(async () => (await window.sdkDemo.mcp.statusList()) as McpStatusView[], 'MCP 状态拉取失败');
    if (list) setMcpStatuses(list);
  }, [run]);

  const applyMcpConfigs = useCallback(async () => {
    await run(async () => window.sdkDemo.mcp.applyConfigs(), 'MCP 热生效失败');
    setNotice('已向运行中会话提交 replace 配置（q.mcp.configureServers），随后可刷新状态与服务器。');
  }, [run]);

  const reloadMcpServers = useCallback(
    async (serverIds?: string[]) => {
      await run(async () => window.sdkDemo.mcp.reloadServers({ serverIds }), 'MCP 服务器刷新失败');
    },
    [run],
  );

  const startMcpOAuth = useCallback(
    async (serverName: string) =>
      run(
        async () => (await window.sdkDemo.mcp.oauthStart({ serverName })) as McpOAuthView,
        'MCP OAuth 发起失败',
      ),
    [run],
  );

  const submitMcpOAuthCallback = useCallback(
    async (serverName: string, callbackUrl: string) => {
      await run(async () => window.sdkDemo.mcp.oauthSubmit({ serverName, callbackUrl }), 'MCP OAuth 回调提交失败');
      setNotice('OAuth 回调已提交，状态列表应转为 connected。');
    },
    [run],
  );

  useEffect(() => {
    void refreshPlugins();
    void refreshSkills();
    void refreshMcpConfigs();
  }, [refreshPlugins, refreshSkills, refreshMcpConfigs]);

  return {
    busy,
    appError,
    notice,
    setNotice,
    dismissError: () => setAppError(null),
    plugins,
    refreshPlugins,
    validatePlugin,
    installPlugin,
    uninstallPlugin,
    togglePlugin,
    sessionPlugins,
    refreshSessionPlugins,
    reloadPlugins,
    skillDirs,
    skills,
    skillOverrides,
    refreshSkills,
    createSkill,
    readSkill,
    updateSkill,
    removeSkill,
    setSkillOverride,
    sessionSkills,
    refreshSessionSkills,
    reloadSkills,
    mcpConfigs,
    refreshMcpConfigs,
    createMcpConfig,
    updateMcpConfig,
    removeMcpConfig,
    setMcpEnabled,
    mcpStatuses,
    refreshMcpStatuses,
    applyMcpConfigs,
    reloadMcpServers,
    startMcpOAuth,
    submitMcpOAuthCallback,
  };
}
