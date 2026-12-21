import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpConfigureServersInput, McpConfigureServersResult, Query } from '@qoder-ai/qoder-agent-sdk';
import type { SecretCipher } from '../../src/main/sdk/credential-store';
import {
  describeMcpStatus,
  InvalidMcpConfigError,
  McpConfigExistsError,
  McpConfigNotFoundError,
  McpRegistry,
  SPEC_MCP_STATES,
} from '../../src/main/sdk/extensions/mcp-registry';
import { REDACTED_MARK } from '../../src/main/sdk/message-tap';

/** 测试替身：base64 往返模拟 safeStorage 加密。 */
const fakeCipher: SecretCipher = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(plain, 'utf-8'),
  decrypt: (ciphertext) => ciphertext.toString('utf-8'),
};

let root: string;
let configFile: string;
let registry: McpRegistry;

function makeRegistry(): McpRegistry {
  return new McpRegistry({ configFile, cipher: fakeCipher });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcp-registry-'));
  configFile = join(root, 'mcp-config.json');
  registry = makeRegistry();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const STDIO_DRAFT = {
  kind: 'stdio' as const,
  name: 'local-calc',
  command: 'node',
  args: ['calc.js'],
  env: { TOKEN: 'super-secret', LANG: 'zh_CN' },
};

const SSE_DRAFT = {
  kind: 'sse' as const,
  name: 'remote-api',
  url: 'https://mcp.example.com/sse',
  headers: { Authorization: 'Bearer abc', 'X-Request-Id': 'plain-1' },
  timeout: 5000,
};

describe('MCP 配置库 CRUD（基本路径）', () => {
  it('创建/列出/读取，敏感键值加密落盘且列表脱敏', () => {
    const created = registry.create(STDIO_DRAFT);

    expect(created.env).toEqual({ TOKEN: REDACTED_MARK, LANG: 'zh_CN' });
    expect(created.hasSecrets).toBe(true);

    // 落盘文件不含明文密钥
    const onDisk = readFileSync(configFile, 'utf-8');
    expect(onDisk).not.toContain('super-secret');
    expect(onDisk).toContain('secretsEnc');

    const listed = registry.list();
    expect(listed).toHaveLength(1);
    expect(listed[0].env?.TOKEN).toBe(REDACTED_MARK);
  });

  it('sdkConfigs 解密还原为注入配置，仅含启用项', () => {
    registry.create(STDIO_DRAFT);
    registry.create({ ...SSE_DRAFT, enabled: false });

    const configs = registry.sdkConfigs();
    expect(Object.keys(configs)).toEqual(['local-calc']);
    expect(configs['local-calc']).toMatchObject({
      type: 'stdio',
      command: 'node',
      args: ['calc.js'],
    });
    expect((configs['local-calc'] as { env?: Record<string, string> }).env).toEqual({
      TOKEN: 'super-secret',
      LANG: 'zh_CN',
    });
  });

  it('sse 配置解密 headers 且透传 timeout', () => {
    registry.create(SSE_DRAFT);
    const config = registry.sdkConfigs()['remote-api'];
    expect(config).toMatchObject({ type: 'sse', url: 'https://mcp.example.com/sse', timeout: 5000 });
    expect((config as { headers?: Record<string, string> }).headers).toEqual({
      Authorization: 'Bearer abc',
      'X-Request-Id': 'plain-1',
    });
  });

  it('重复创建与未知配置报对应错误', () => {
    registry.create(STDIO_DRAFT);
    expect(() => registry.create(STDIO_DRAFT)).toThrow(McpConfigExistsError);
    expect(() => registry.get('ghost')).toThrow(McpConfigNotFoundError);
    expect(() => registry.update('ghost', STDIO_DRAFT)).toThrow(McpConfigNotFoundError);
    expect(() => registry.remove('ghost')).toThrow(McpConfigNotFoundError);
  });

  it('编辑全量重写（密钥字段被移除后不再残留）', () => {
    registry.create(STDIO_DRAFT);
    registry.update('local-calc', {
      kind: 'stdio',
      name: 'local-calc',
      command: 'node',
      args: ['calc.js'],
      env: { LANG: 'en_US' },
    });

    const onDisk = readFileSync(configFile, 'utf-8');
    expect(onDisk).not.toContain('TOKEN');
    expect(registry.sdkConfigs()['local-calc']).toMatchObject({ type: 'stdio' });
    expect((registry.sdkConfigs()['local-calc'] as { env?: Record<string, string> }).env).toEqual({ LANG: 'en_US' });
  });

  it('编辑回显 [REDACTED] 占位保留原密文，改新值则重新加密', () => {
    registry.create(STDIO_DRAFT);
    const cipherTextBefore = (JSON.parse(readFileSync(configFile, 'utf-8')) as Array<{ secretsEnc?: Record<string, string> }>)[0]
      .secretsEnc?.['env:TOKEN'];

    // 占位保留：值仍是 [REDACTED] → 密文不变
    registry.update('local-calc', { ...STDIO_DRAFT, env: { TOKEN: REDACTED_MARK, LANG: 'zh_CN' } });
    expect((registry.sdkConfigs()['local-calc'] as { env?: Record<string, string> }).env?.TOKEN).toBe('super-secret');
    const afterKeep = (JSON.parse(readFileSync(configFile, 'utf-8')) as Array<{ secretsEnc?: Record<string, string> }>)[0]
      .secretsEnc?.['env:TOKEN'];
    expect(afterKeep).toBe(cipherTextBefore);

    // 改新值 → 重新加密
    registry.update('local-calc', { ...STDIO_DRAFT, env: { TOKEN: 'rotated', LANG: 'zh_CN' } });
    expect((registry.sdkConfigs()['local-calc'] as { env?: Record<string, string> }).env?.TOKEN).toBe('rotated');
    const afterRotate = (JSON.parse(readFileSync(configFile, 'utf-8')) as Array<{ secretsEnc?: Record<string, string> }>)[0]
      .secretsEnc?.['env:TOKEN'];
    expect(afterRotate).not.toBe(cipherTextBefore);
    expect(readFileSync(configFile, 'utf-8')).not.toContain('rotated');
  });

  it('删除与启停', () => {
    registry.create(STDIO_DRAFT);
    registry.setEnabled('local-calc', false);
    expect(Object.keys(registry.sdkConfigs())).toHaveLength(0);

    registry.setEnabled('local-calc', true);
    registry.remove('local-calc');
    expect(registry.list()).toHaveLength(0);
  });

  it('配置变更对已生成的注入快照无影响（下次会话建立时生效语义）', () => {
    registry.create(STDIO_DRAFT);
    const snapshot = registry.sdkConfigs();

    registry.update('local-calc', { ...STDIO_DRAFT, env: { TOKEN: 'rotated' } });

    expect(Object.keys(snapshot)).toEqual(['local-calc']);
    expect((snapshot['local-calc'] as { env?: Record<string, string> }).env?.TOKEN).toBe('super-secret');
    expect((registry.sdkConfigs()['local-calc'] as { env?: Record<string, string> }).env?.TOKEN).toBe('rotated');
  });

  it('非法草稿被拒（stdio 缺 command、sse 缺 url、名称含 /）', () => {
    expect(() => registry.create({ kind: 'stdio', name: 'x', command: '' })).toThrow(InvalidMcpConfigError);
    expect(() => registry.create({ kind: 'sse', name: 'x', url: '' })).toThrow(InvalidMcpConfigError);
    expect(() => registry.create({ kind: 'http', name: 'a/b', url: 'http://x' })).toThrow(InvalidMcpConfigError);
  });

  it('重启实例后配置持久化保留', () => {
    registry.create(SSE_DRAFT);
    const reloaded = makeRegistry();
    expect(reloaded.list()).toHaveLength(1);
    expect((reloaded.sdkConfigs()['remote-api'] as { headers?: Record<string, string> }).headers?.Authorization).toBe(
      'Bearer abc',
    );
  });

  it('损坏的持久化文件回退为空清单', () => {
    writeFileSync(configFile, '{broken');
    expect(makeRegistry().list()).toEqual([]);
  });
});

describe('状态映射（六态归类 + SDK 扩展状态透传）', () => {
  it('spec 六态各归其类', () => {
    for (const state of SPEC_MCP_STATES) {
      expect(describeMcpStatus(state)).toBe(state);
    }
  });

  it('SDK 扩展状态如实透传为 other', () => {
    expect(describeMcpStatus('disconnected')).toBe('other');
    expect(describeMcpStatus('auth_required')).toBe('other');
    expect(describeMcpStatus('blocked')).toBe('other');
  });

  it('statusFromSession 透传 listing 字段', async () => {
    const q = {
      mcp: {
        listServers: vi.fn(async () => ({
          servers: [
            {
              serverId: 'session:x',
              serverName: 'x',
              status: 'needs-auth',
              error: 'auth required',
              serverInfo: { name: 'x', version: '1.0' },
            },
          ],
        })),
      },
    } as unknown as Query;

    const views = await registry.statusFromSession(q);
    expect(views[0]).toEqual({
      serverName: 'x',
      serverId: 'session:x',
      status: 'needs-auth',
      bucket: 'needs-auth',
      error: 'auth required',
      serverInfo: { name: 'x', version: '1.0' },
    });
  });
});

describe('运行期变更（进阶路径）', () => {
  it('configureInSession 透传输入', async () => {
    const input: McpConfigureServersInput = { op: 'replace', servers: {} };
    const configureServers = vi.fn(async () => ({ added: [], removed: [], errors: {} }));
    const q = { mcp: { configureServers } } as unknown as Query;

    await registry.configureInSession(q, input);
    expect(configureServers).toHaveBeenCalledWith(input);
  });

  it('applyConfigsInSession 以当前配置库构建 replace 载荷（热生效）', async () => {
    registry.create(STDIO_DRAFT);
    registry.create({ ...SSE_DRAFT, enabled: false });
    const configureServers = vi.fn<(input: McpConfigureServersInput) => Promise<McpConfigureServersResult>>(
      async () => ({ added: [], removed: [], errors: {} }),
    );
    const q = { mcp: { configureServers } } as unknown as Query;

    await registry.applyConfigsInSession(q);
    const input = configureServers.mock.calls[0][0] as { op: 'replace'; servers: Record<string, unknown> };
    expect(input.op).toBe('replace');
    expect(Object.keys(input.servers)).toEqual(['local-calc']);
    expect((input.servers['local-calc'] as { env?: Record<string, string> }).env?.TOKEN).toBe('super-secret');
  });

  it('reloadInSession 透传选项并在传输关闭时给出多轮控制会话提示', async () => {
    const reloadServers = vi.fn(async () => ({ added: [], removed: [], errors: {} }));
    const q = { mcp: { reloadServers } } as unknown as Query;
    await registry.reloadInSession(q, { serverIds: ['a'] });
    expect(reloadServers).toHaveBeenCalledWith({ serverIds: ['a'] });

    const dead = {
      mcp: {
        reloadServers: vi.fn(async () => {
          throw new Error('Transport is not ready or has been closed');
        }),
      },
    } as unknown as Query;
    await expect(registry.reloadInSession(dead)).rejects.toThrow(/多轮控制会话/);
  });

  it('无运行中会话时运行期操作明确报错', async () => {
    expect(() => registry.configureInSession(null, { op: 'replace', servers: {} })).toThrow(/不在运行中/);
    await expect(registry.applyConfigsInSession(null)).rejects.toThrow(/不在运行中/);
    await expect(registry.reloadInSession(null)).rejects.toThrow(/不在运行中/);
    await expect(registry.statusFromSession(null)).rejects.toThrow(/不在运行中/);
  });
});

describe('OAuth 宿主驱动', () => {
  it('startOAuth 透传 serverName 与 redirectUri', async () => {
    const mcpAuthenticate = vi.fn(async () => ({ requiresUserAction: true, authUrl: 'https://auth' }));
    const q = { mcpAuthenticate } as unknown as Query;

    const result = await registry.startOAuth(q, 'remote-api', 'qoder-demo://oauth');
    expect(mcpAuthenticate).toHaveBeenCalledWith('remote-api', 'qoder-demo://oauth');
    expect(result.authUrl).toBe('https://auth');
  });

  it('submitOAuthCallback 闭环提交回调地址', async () => {
    const mcpSubmitOAuthCallbackUrl = vi.fn(async () => undefined);
    const q = { mcpSubmitOAuthCallbackUrl } as unknown as Query;

    await registry.submitOAuthCallback(q, 'remote-api', 'qoder-demo://oauth?code=1');
    expect(mcpSubmitOAuthCallbackUrl).toHaveBeenCalledWith('remote-api', 'qoder-demo://oauth?code=1');
  });
});
