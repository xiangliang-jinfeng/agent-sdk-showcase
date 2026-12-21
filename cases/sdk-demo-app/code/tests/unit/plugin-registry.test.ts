import { describe, expect, it, vi } from 'vitest';
import type {
  InstallPluginResult,
  PluginDetails,
  PluginValidationReport,
  Query,
  SDKControlReloadPluginsResponse,
  UninstallPluginResult,
} from '@qoder-ai/qoder-agent-sdk';
import { PluginRegistry, type PluginSdkClient } from '../../src/main/sdk/extensions/plugin-registry';

function makeClient(): PluginSdkClient & {
  validate: ReturnType<typeof vi.fn>;
  list: ReturnType<typeof vi.fn>;
  install: ReturnType<typeof vi.fn>;
  uninstall: ReturnType<typeof vi.fn>;
  enable: ReturnType<typeof vi.fn>;
  disable: ReturnType<typeof vi.fn>;
} {
  return {
    validate: vi.fn(async () => ({ valid: true }) as PluginValidationReport),
    list: vi.fn(async () => [] as PluginDetails[]),
    install: vi.fn(async () => ({ pluginId: 'p-1', version: '1.0.0', path: '/x' }) as InstallPluginResult),
    uninstall: vi.fn(
      async () => ({ pluginId: 'p-1', fullyRemoved: true, reverseDependents: [] }) as UninstallPluginResult,
    ),
    enable: vi.fn(async () => undefined),
    disable: vi.fn(async () => undefined),
  };
}

describe('PluginRegistry 顶层操作', () => {
  it('安装透传 path 与 scope/cwd', async () => {
    const client = makeClient();
    const registry = new PluginRegistry(client);

    const result = await registry.install('/plugins/demo', { scope: 'project', cwd: '/work' });

    expect(client.install).toHaveBeenCalledWith('/plugins/demo', { scope: 'project', cwd: '/work' });
    expect(result.pluginId).toBe('p-1');
  });

  it('安装缺省 scope 时不补全（缺省语义留给 SDK）', async () => {
    const client = makeClient();
    const registry = new PluginRegistry(client);

    await registry.install('/plugins/demo');

    expect(client.install).toHaveBeenCalledWith('/plugins/demo', {});
  });

  it('卸载返回 reverseDependents 并透传 keepData', async () => {
    const client = makeClient();
    client.uninstall.mockResolvedValue({
      pluginId: 'p-1',
      fullyRemoved: false,
      reverseDependents: ['p-2'],
    } as UninstallPluginResult);
    const registry = new PluginRegistry(client);

    const result = await registry.uninstall('p-1', { keepData: true, scope: 'user' });

    expect(client.uninstall).toHaveBeenCalledWith('p-1', { keepData: true, scope: 'user' });
    expect(result.reverseDependents).toEqual(['p-2']);
  });

  it('启停分别调用 enable/disable 并透传 scope', async () => {
    const client = makeClient();
    const registry = new PluginRegistry(client);

    await registry.enable('p-1', { scope: 'local' });
    await registry.disable('p-1', { scope: 'local' });

    expect(client.enable).toHaveBeenCalledWith('p-1', { scope: 'local' });
    expect(client.disable).toHaveBeenCalledWith('p-1', { scope: 'local' });
  });

  it('validate 仅在 daemon 就绪时透传句柄', async () => {
    const client = makeClient();
    const registry = new PluginRegistry(client);
    const daemon = { state: 'ready', supportsCapability: () => false, validatePlugins: async () => [] };

    await registry.validate('/plugins/demo', { daemon: daemon as never });
    expect(client.validate).toHaveBeenCalledWith('/plugins/demo', { daemon });

    await registry.validate('/plugins/demo', { daemon: null });
    expect(client.validate).toHaveBeenLastCalledWith('/plugins/demo', {});
  });
});

describe('PluginRegistry 会话级操作', () => {
  it('q.listPlugins 清单原样返回', async () => {
    const registry = new PluginRegistry(makeClient());
    const details = [{ id: 'p-1', version: '1.0.0', enabled: true }] as PluginDetails[];
    const q = { listPlugins: vi.fn(async () => details) } as unknown as Query;

    await expect(registry.listInSession(q)).resolves.toBe(details);
    expect(q.listPlugins).toHaveBeenCalled();
  });

  it('无运行中会话时给出明确错误', async () => {
    const registry = new PluginRegistry(makeClient());

    expect(() => registry.listInSession(null)).toThrow(/不在运行中/);
    await expect(registry.reloadInSession(null)).rejects.toThrow(/不在运行中/);
  });

  it('reload 响应含 error_count 时原样透传（加载失败路径）', async () => {
    const registry = new PluginRegistry(makeClient());
    const response = { commands: [], agents: [], plugins: [], mcpServers: [], error_count: 2 } as SDKControlReloadPluginsResponse;
    const q = { reloadPlugins: vi.fn(async () => response) } as unknown as Query;

    const result = await registry.reloadInSession(q, ['p-1', 'p-2']);

    expect(q.reloadPlugins).toHaveBeenCalledWith({ pluginIds: ['p-1', 'p-2'] });
    expect(result.error_count).toBe(2);
  });

  it('reload 因传输关闭失败时附带多轮控制会话提示', async () => {
    const registry = new PluginRegistry(makeClient());
    const q = {
      reloadPlugins: vi.fn(async () => {
        throw new Error('Transport is not ready or has been closed');
      }),
    } as unknown as Query;

    await expect(registry.reloadInSession(q)).rejects.toThrow(/多轮控制会话/);
  });

  it('reload 非传输类错误原样抛出', async () => {
    const registry = new PluginRegistry(makeClient());
    const q = {
      reloadPlugins: vi.fn(async () => {
        throw new Error('manifest 校验失败');
      }),
    } as unknown as Query;

    await expect(registry.reloadInSession(q)).rejects.toThrow('manifest 校验失败');
  });
});
