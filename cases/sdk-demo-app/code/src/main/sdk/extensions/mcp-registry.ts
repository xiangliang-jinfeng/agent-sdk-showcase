import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  McpAuthResult,
  McpConfigureServersInput,
  McpConfigureServersResult,
  McpServerConfig,
  McpServerListing,
  McpServerStatus,
  Query,
} from '@qoder-ai/qoder-agent-sdk';
import type { SecretCipher } from '../credential-store';
import { isSensitiveKey, REDACTED_MARK } from '../message-tap';

/** q.mcp.reloadServers() 的响应类型（McpReloadResult 未从包根导出，按返回类型派生）。 */
export type SessionMcpReloadResult = Awaited<ReturnType<Query['mcp']['reloadServers']>>;

export type McpConfigKind = 'stdio' | 'sse' | 'http';

/** spec 定义的六态；SDK 报告的其余状态原样透传（如实呈现）。 */
export const SPEC_MCP_STATES = [
  'pending',
  'connecting',
  'connected',
  'failed',
  'needs-auth',
  'disabled',
] as const;

export interface McpConfigDraft {
  kind: McpConfigKind;
  /** server 名 = SDK 配置键（`servers` 记录里的 key）。 */
  name: string;
  enabled?: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  timeout?: number;
}

/** 持久化形态：敏感键值以密文存 secretsEnc（前缀 env:/header:），其余明文。 */
export interface StoredMcpConfig {
  configKey: string;
  kind: McpConfigKind;
  name: string;
  enabled: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  timeout?: number;
  secretsEnc?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

/** 面向渲染进程的脱敏视图（密钥字段一律 [REDACTED]）。 */
export type RedactedMcpConfig = Omit<StoredMcpConfig, 'secretsEnc'> & {
  env?: Record<string, string>;
  headers?: Record<string, string>;
  hasSecrets: boolean;
};

export interface McpStatusView {
  serverName: string;
  serverId: string;
  status: McpServerStatus['status'];
  /** spec 六态归类：六态名或 'other'（SDK 扩展状态如实透传）。 */
  bucket: (typeof SPEC_MCP_STATES)[number] | 'other';
  error?: string;
  serverInfo?: { name: string; version: string };
}

export class InvalidMcpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMcpConfigError';
  }
}

export class McpConfigNotFoundError extends Error {
  constructor(public readonly configKey: string) {
    super(`MCP 配置 "${configKey}" 不存在`);
    this.name = 'McpConfigNotFoundError';
  }
}

export class McpConfigExistsError extends Error {
  constructor(public readonly configKey: string) {
    super(`MCP 配置 "${configKey}" 已存在，请改用编辑`);
    this.name = 'McpConfigExistsError';
  }
}

function assertValidDraft(draft: McpConfigDraft): void {
  if (!draft.name.trim() || draft.name.includes('/')) {
    throw new InvalidMcpConfigError('MCP server 名称不得为空且不含 "/"');
  }
  if (draft.kind === 'stdio' && !draft.command?.trim()) {
    throw new InvalidMcpConfigError('stdio 配置必须提供 command');
  }
  if ((draft.kind === 'sse' || draft.kind === 'http') && !draft.url?.trim()) {
    throw new InvalidMcpConfigError(`${draft.kind} 配置必须提供 url`);
  }
}

/** spec 六态归类：六态按名归类，SDK 扩展状态归 'other'（值原样透传）。 */
export function describeMcpStatus(status: McpServerStatus['status']): McpStatusView['bucket'] {
  return (SPEC_MCP_STATES as readonly string[]).includes(status) ? (status as McpStatusView['bucket']) : 'other';
}

/**
 * MCP 配置管理服务层（ExtensionService 的第三层适配）：
 * - 基本路径：stdio/sse/http 配置 CRUD 本地持久化（敏感键值加密、UI 脱敏），
 *   会话启动时以 `options.mcpServers` 注入；
 * - 进阶路径：运行期间经会话级 `q.mcp.configureServers()`（replace/set_enabled）
 *   与 `q.mcp.reloadServers()` 热生效（daemon 级 editServers 语义在 UI 边界标注呈现）；
 * - 状态拉取：`q.mcp.listServers()`（六态归类 + SDK 扩展状态原样透传）；
 * - OAuth：宿主驱动 `q.mcpAuthenticate()` → 回调经 `q.mcpSubmitOAuthCallbackUrl()` 闭环。
 */
export class McpRegistry {
  private entries: StoredMcpConfig[] = [];

  constructor(
    private readonly options: {
      configFile: string;
      cipher: SecretCipher;
    },
  ) {
    this.entries = this.load();
  }

  // —— 配置库 CRUD（基本路径） ——

  list(): RedactedMcpConfig[] {
    return this.entries.map((entry) => this.redact(entry));
  }

  get(configKey: string): RedactedMcpConfig {
    const entry = this.entries.find((e) => e.configKey === configKey);
    if (!entry) throw new McpConfigNotFoundError(configKey);
    return this.redact(entry);
  }

  create(draft: McpConfigDraft): RedactedMcpConfig {
    assertValidDraft(draft);
    if (this.entries.some((e) => e.configKey === draft.name)) {
      throw new McpConfigExistsError(draft.name);
    }
    const now = new Date().toISOString();
    const entry: StoredMcpConfig = {
      configKey: draft.name,
      kind: draft.kind,
      name: draft.name,
      enabled: draft.enabled ?? true,
      createdAt: now,
      updatedAt: now,
      ...this.splitSecrets(draft),
    };
    this.entries.push(entry);
    this.save();
    return this.redact(entry);
  }

  update(configKey: string, draft: McpConfigDraft): RedactedMcpConfig {
    assertValidDraft(draft);
    const index = this.entries.findIndex((e) => e.configKey === configKey);
    if (index < 0) throw new McpConfigNotFoundError(configKey);
    if (draft.name !== configKey && this.entries.some((e) => e.configKey === draft.name)) {
      throw new McpConfigExistsError(draft.name);
    }
    const prev = this.entries[index];
    const entry: StoredMcpConfig = {
      ...prev,
      configKey: draft.name,
      kind: draft.kind,
      name: draft.name,
      enabled: draft.enabled ?? prev.enabled,
      updatedAt: new Date().toISOString(),
      // 整体替换明文/密文字段：编辑视为全量重写
      command: undefined,
      args: undefined,
      env: undefined,
      url: undefined,
      headers: undefined,
      timeout: undefined,
      secretsEnc: undefined,
      ...this.splitSecrets(draft, prev.secretsEnc),
    };
    this.entries[index] = entry;
    this.save();
    return this.redact(entry);
  }

  remove(configKey: string): void {
    const index = this.entries.findIndex((e) => e.configKey === configKey);
    if (index < 0) throw new McpConfigNotFoundError(configKey);
    this.entries.splice(index, 1);
    this.save();
  }

  setEnabled(configKey: string, enabled: boolean): RedactedMcpConfig {
    const entry = this.entries.find((e) => e.configKey === configKey);
    if (!entry) throw new McpConfigNotFoundError(configKey);
    entry.enabled = enabled;
    entry.updatedAt = new Date().toISOString();
    this.save();
    return this.redact(entry);
  }

  /** 会话启动注入用：启用项解密为 SDK 配置（基本路径的出口），server 名作 key。 */
  sdkConfigs(): Record<string, McpServerConfig> {
    const out: Record<string, McpServerConfig> = {};
    for (const entry of this.entries) {
      if (!entry.enabled) continue;
      const env = this.mergeSecrets(entry.env ?? {}, entry.secretsEnc ?? {}, 'env:');
      const headers = this.mergeSecrets(entry.headers ?? {}, entry.secretsEnc ?? {}, 'header:');
      out[entry.name] =
        entry.kind === 'stdio'
          ? {
              type: 'stdio',
              command: entry.command!,
              args: entry.args,
              env: Object.keys(env).length > 0 ? env : undefined,
              timeout: entry.timeout,
            }
          : {
              type: entry.kind,
              url: entry.url!,
              headers: Object.keys(headers).length > 0 ? headers : undefined,
              timeout: entry.timeout,
            };
    }
    return out;
  }

  // —— 运行期变更（进阶路径，经多轮控制会话执行） ——

  configureInSession(q: Query | null, input: McpConfigureServersInput): Promise<McpConfigureServersResult> {
    if (!q) throw new Error('会话不在运行中，无法执行运行时 MCP 配置变更');
    return q.mcp.configureServers(input);
  }

  /** 把当前配置库（含新增/修改/删除/启停）整体热应用到运行中会话。 */
  async applyConfigsInSession(q: Query | null): Promise<McpConfigureServersResult> {
    if (!q) throw new Error('会话不在运行中，无法执行运行时 MCP 配置变更');
    return q.mcp.configureServers({ op: 'replace', servers: this.sdkConfigs() });
  }

  async reloadInSession(
    q: Query | null,
    options?: { plugins?: boolean; serverIds?: string[] },
  ): Promise<SessionMcpReloadResult> {
    if (!q) throw new Error('会话不在运行中，无法刷新 MCP 服务器');
    try {
      return await q.mcp.reloadServers(options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/transport/i.test(message)) {
        throw new Error(`${message}（会话传输已关闭：请经多轮控制会话执行刷新，或在会话运行期间操作）`);
      }
      throw error;
    }
  }

  // —— 状态拉取 ——

  async statusFromSession(q: Query | null): Promise<McpStatusView[]> {
    if (!q) throw new Error('会话不在运行中，无法拉取 MCP 状态');
    const { servers } = await q.mcp.listServers();
    return servers.map((server: McpServerListing) => ({
      serverName: server.serverName,
      serverId: server.serverId,
      status: server.status,
      bucket: describeMcpStatus(server.status),
      error: server.error,
      serverInfo: server.serverInfo,
    }));
  }

  // —— OAuth 宿主驱动 ——

  async startOAuth(
    q: Query | null,
    serverName: string,
    redirectUri?: string,
  ): Promise<McpAuthResult> {
    if (!q) throw new Error('会话不在运行中，无法发起 MCP OAuth');
    return q.mcpAuthenticate(serverName, redirectUri);
  }

  async submitOAuthCallback(q: Query | null, serverName: string, callbackUrl: string): Promise<void> {
    if (!q) throw new Error('会话不在运行中，无法提交 MCP OAuth 回调');
    await q.mcpSubmitOAuthCallbackUrl(serverName, callbackUrl);
  }

  // —— 内部：敏感键拆分 / 合并 / 脱敏 / 持久化 ——

  /** 拆分敏感键：值为 [REDACTED] 占位且原密文存在时保留原密文（编辑回显语义）。 */
  private splitSecrets(
    draft: McpConfigDraft,
    prevSecretsEnc?: Record<string, string>,
  ): Partial<StoredMcpConfig> {
    const env: Record<string, string> = {};
    const headers: Record<string, string> = {};
    const secretsEnc: Record<string, string> = {};
    const keepOrEncrypt = (prefix: string, key: string, value: string): string => {
      const slot = `${prefix}:${key}`;
      if (value === REDACTED_MARK && prevSecretsEnc?.[slot]) {
        return prevSecretsEnc[slot];
      }
      return this.encrypt(value);
    };
    for (const [key, value] of Object.entries(draft.env ?? {})) {
      if (isSensitiveKey(key)) secretsEnc[`env:${key}`] = keepOrEncrypt('env', key, value);
      else env[key] = value;
    }
    for (const [key, value] of Object.entries(draft.headers ?? {})) {
      if (isSensitiveKey(key)) secretsEnc[`header:${key}`] = keepOrEncrypt('header', key, value);
      else headers[key] = value;
    }
    return {
      command: draft.command,
      args: draft.args,
      url: draft.url,
      timeout: draft.timeout,
      ...(Object.keys(env).length > 0 ? { env } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...(Object.keys(secretsEnc).length > 0 ? { secretsEnc } : {}),
    };
  }

  private encrypt(plain: string): string {
    if (!this.options.cipher.isAvailable()) {
      throw new InvalidMcpConfigError('系统加密不可用（safeStorage），无法保存含密钥的 MCP 配置');
    }
    return this.options.cipher.encrypt(plain).toString('base64');
  }

  private mergeSecrets(
    plain: Record<string, string>,
    secretsEnc: Record<string, string>,
    prefix: string,
  ): Record<string, string> {
    const out = { ...plain };
    for (const [key, value] of Object.entries(secretsEnc)) {
      if (key.startsWith(prefix)) {
        out[key.slice(prefix.length)] = this.options.cipher.decrypt(Buffer.from(value, 'base64'));
      }
    }
    return out;
  }

  private redact(entry: StoredMcpConfig): RedactedMcpConfig {
    const { secretsEnc, ...rest } = entry;
    const env = { ...(entry.env ?? {}) };
    const headers = { ...(entry.headers ?? {}) };
    for (const key of Object.keys(secretsEnc ?? {})) {
      const sep = key.indexOf(':');
      const target = sep > 0 && key.slice(0, sep) === 'header' ? headers : env;
      target[key.slice(sep + 1)] = REDACTED_MARK;
    }
    return {
      ...rest,
      ...(Object.keys(env).length > 0 ? { env } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      hasSecrets: Object.keys(secretsEnc ?? {}).length > 0,
    };
  }

  private load(): StoredMcpConfig[] {
    try {
      if (!existsSync(this.options.configFile)) return [];
      const raw = JSON.parse(readFileSync(this.options.configFile, 'utf-8')) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter(
        (item): item is StoredMcpConfig =>
          !!item && typeof item === 'object' && typeof (item as StoredMcpConfig).configKey === 'string',
      );
    } catch {
      return [];
    }
  }

  private save(): void {
    mkdirSync(dirname(this.options.configFile), { recursive: true });
    const tmp = `${this.options.configFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.entries, null, 2), 'utf-8');
    renameSync(tmp, this.options.configFile);
  }
}
