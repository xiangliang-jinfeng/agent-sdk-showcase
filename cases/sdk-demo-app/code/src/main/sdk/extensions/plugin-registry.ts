import {
  disablePlugin,
  enablePlugin,
  installPlugin,
  listPlugins,
  uninstallPlugin,
  validatePlugin,
  type InstallPluginOptions,
  type InstallPluginResult,
  type ListPluginsOptions,
  type PluginDetails,
  type PluginScope,
  type PluginToggleOptions,
  type PluginValidationDaemon,
  type PluginValidationReport,
  type Query,
  type SDKControlReloadPluginsResponse,
  type UninstallPluginOptions,
  type UninstallPluginResult,
  type ValidatePluginOptions,
} from '@qoder-ai/qoder-agent-sdk';

/** Plugin 管理依赖的最小 SDK 面：单测注入替身，生产实现即 SDK 顶层函数。 */
export interface PluginSdkClient {
  validate(path: string, opts?: ValidatePluginOptions): Promise<PluginValidationReport>;
  list(opts?: ListPluginsOptions): Promise<PluginDetails[]>;
  install(path: string, opts?: InstallPluginOptions): Promise<InstallPluginResult>;
  uninstall(id: string, opts?: UninstallPluginOptions): Promise<UninstallPluginResult>;
  enable(id: string, opts?: PluginToggleOptions): Promise<void>;
  disable(id: string, opts?: PluginToggleOptions): Promise<void>;
}

const defaultClient: PluginSdkClient = {
  validate: validatePlugin,
  list: listPlugins,
  install: installPlugin,
  uninstall: uninstallPlugin,
  enable: enablePlugin,
  disable: disablePlugin,
};

/**
 * Plugin 管理服务层（ExtensionService 的第一层适配）：
 * 顶层封装 SDK 全局插件 API（validate/list/install/uninstall/enable/disable，
 * scope 只透传不补全，缺省语义留给 SDK），会话级透传 q.listPlugins() /
 * q.reloadPlugins()（含 error_count 原样返回给 UI）。
 */
export class PluginRegistry {
  constructor(private readonly client: PluginSdkClient = defaultClient) {}

  validate(
    path: string,
    options: { daemon?: PluginValidationDaemon | null; signal?: AbortSignal } = {},
  ): Promise<PluginValidationReport> {
    const opts: ValidatePluginOptions = {};
    if (options.daemon) opts.daemon = options.daemon;
    if (options.signal) opts.signal = options.signal;
    return this.client.validate(path, opts);
  }

  list(options: { cwd?: string } = {}): Promise<PluginDetails[]> {
    const opts: ListPluginsOptions = {};
    if (options.cwd) opts.cwd = options.cwd;
    return this.client.list(opts);
  }

  install(
    path: string,
    options: { scope?: PluginScope; cwd?: string } = {},
  ): Promise<InstallPluginResult> {
    const opts: InstallPluginOptions = {};
    if (options.scope) opts.scope = options.scope;
    if (options.cwd) opts.cwd = options.cwd;
    return this.client.install(path, opts);
  }

  uninstall(
    pluginId: string,
    options: { scope?: PluginScope; cwd?: string; keepData?: boolean } = {},
  ): Promise<UninstallPluginResult> {
    const opts: UninstallPluginOptions = {};
    if (options.scope) opts.scope = options.scope;
    if (options.cwd) opts.cwd = options.cwd;
    if (options.keepData) opts.keepData = options.keepData;
    return this.client.uninstall(pluginId, opts);
  }

  enable(pluginId: string, options: { scope?: PluginScope; cwd?: string } = {}): Promise<void> {
    const opts: PluginToggleOptions = {};
    if (options.scope) opts.scope = options.scope;
    if (options.cwd) opts.cwd = options.cwd;
    return this.client.enable(pluginId, opts);
  }

  disable(pluginId: string, options: { scope?: PluginScope; cwd?: string } = {}): Promise<void> {
    const opts: PluginToggleOptions = {};
    if (options.scope) opts.scope = options.scope;
    if (options.cwd) opts.cwd = options.cwd;
    return this.client.disable(pluginId, opts);
  }

  listInSession(q: Query | null): Promise<PluginDetails[]> {
    if (!q) {
      throw new Error('会话不在运行中，无法读取会话级插件清单');
    }
    return q.listPlugins();
  }

  /** 会话级重载：SDK 响应中的 error_count 原样透传（加载失败的插件由 UI 呈现）。 */
  async reloadInSession(q: Query | null, pluginIds?: string[]): Promise<SDKControlReloadPluginsResponse> {
    if (!q) {
      throw new Error('会话不在运行中，无法重载插件');
    }
    try {
      return await q.reloadPlugins(pluginIds && pluginIds.length > 0 ? { pluginIds } : undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 单轮查询在 result 后关闭传输，控制面调用会以 Transport 错误失败：
      // 提示演示者改用多轮控制会话（与应用内 setModel/rewind 同款已知坑）
      if (/transport/i.test(message)) {
        throw new Error(`${message}（会话传输已关闭：请经多轮控制会话执行重载，或在会话运行期间操作）`);
      }
      throw error;
    }
  }
}
