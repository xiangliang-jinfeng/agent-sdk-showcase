import { describe, expect, it, vi } from 'vitest';
import type { Query } from '@qoder-ai/qoder-agent-sdk';
import { resolveSlashCapabilities, type SlashCapabilitiesSources } from '../../src/main/ipc/slash-capabilities';

const fakeQuery = (over: Partial<{ commands: unknown[]; failInit: boolean }> = {}): Query => {
  const q = {
    initializationResult: vi.fn(async () => {
      if (over.failInit) throw new Error('传输已关闭');
      return { commands: over.commands ?? [{ name: 'compact', description: '压缩上下文', argumentHint: '[keep]' }] };
    }),
  };
  return q as unknown as Query;
};

function sources(over: Partial<SlashCapabilitiesSources> = {}): SlashCapabilitiesSources {
  const sessionSkills = vi.fn(async () => [{ name: 's1', description: '会话技能', source: 'plugin' }]);
  const sessionPlugins = vi.fn(async () => [{ name: 'p1', displayName: '会话插件', description: 'd' }]);
  const sessionMcp = vi.fn(async () => [{ serverName: 'm1', status: 'connected' }]);
  return {
    getQuery: () => null,
    skills: {
      listFromSession: sessionSkills,
      discover: vi.fn(async () => [
        { name: 'openspec', description: 'OpenSpec 工作流起点', dirKind: 'user' },
        { name: 'demo', description: '', dirKind: 'project' },
      ]),
    },
    plugins: {
      listInSession: sessionPlugins,
      list: vi.fn(async () => [{ name: 'demo-plugin', displayName: '演示插件', description: '打包示例' }]),
    },
    mcp: {
      statusFromSession: sessionMcp,
      list: vi.fn(() => [
        { name: 'filesystem', enabled: true },
        { name: 'memory', enabled: false },
      ]),
    },
    ...over,
  };
}

describe('resolveSlashCapabilities（斜杠能力快照组装）', () => {
  it('会话未启动：四类回退本地清单，命令为空，会话面方法不被调用', async () => {
    const s = sources();
    const out = await resolveSlashCapabilities(s);
    expect(out.queryAvailable).toBe(false);
    expect(out.skills).toEqual([
      { name: 'openspec', description: 'OpenSpec 工作流起点', source: 'user' },
      { name: 'demo', description: '', source: 'project' },
    ]);
    expect(out.plugins).toEqual([{ name: 'demo-plugin', displayName: '演示插件', description: '打包示例' }]);
    expect(out.mcp).toEqual([
      { serverName: 'filesystem', status: 'configured' },
      { serverName: 'memory', status: 'disabled' },
    ]);
    expect(out.commands).toEqual([]);
    expect(s.skills.listFromSession).not.toHaveBeenCalled();
    expect(s.plugins.listInSession).not.toHaveBeenCalled();
    expect(s.mcp.statusFromSession).not.toHaveBeenCalled();
  });

  it('会话清单非空：优先会话实时清单，本地清单不被调用', async () => {
    const s = sources({ getQuery: () => fakeQuery() });
    const out = await resolveSlashCapabilities(s);
    expect(out.queryAvailable).toBe(true);
    expect(out.skills).toEqual([{ name: 's1', description: '会话技能', source: 'plugin' }]);
    expect(out.plugins).toEqual([{ name: 'p1', displayName: '会话插件', description: 'd' }]);
    expect(out.mcp).toEqual([{ serverName: 'm1', status: 'connected' }]);
    expect(out.commands).toEqual([{ name: 'compact', description: '压缩上下文', argumentHint: '[keep]' }]);
    expect(s.skills.discover).not.toHaveBeenCalled();
    expect(s.plugins.list).not.toHaveBeenCalled();
  });

  it('会话面不可用（调用全部失败）：逐类回退本地清单，命令为空', async () => {
    const s = sources({
      getQuery: () => fakeQuery({ failInit: true }),
      skills: { ...sources().skills, listFromSession: vi.fn(async () => { throw new Error('传输已关闭'); }) },
      plugins: { ...sources().plugins, listInSession: vi.fn(async () => { throw new Error('传输已关闭'); }) },
      mcp: { ...sources().mcp, statusFromSession: vi.fn(async () => { throw new Error('传输已关闭'); }) },
    });
    const out = await resolveSlashCapabilities(s);
    expect(out.queryAvailable).toBe(true);
    expect(out.skills.map((x) => x.name)).toEqual(['openspec', 'demo']);
    expect(out.plugins.map((p) => p.displayName)).toEqual(['演示插件']);
    expect(out.mcp.map((m) => m.serverName)).toEqual(['filesystem', 'memory']);
    expect(out.commands).toEqual([]);
  });

  it('会话清单为空数组：同样回退本地（保证菜单始终有内容可列可搜）', async () => {
    const s = sources({
      getQuery: () => fakeQuery(),
      skills: { ...sources().skills, listFromSession: vi.fn(async () => []) },
      plugins: { ...sources().plugins, listInSession: vi.fn(async () => []) },
      mcp: { ...sources().mcp, statusFromSession: vi.fn(async () => []) },
    });
    const out = await resolveSlashCapabilities(s);
    expect(out.skills.map((x) => x.name)).toEqual(['openspec', 'demo']);
    expect(out.plugins).toHaveLength(1);
    expect(out.mcp).toHaveLength(2);
  });

  it('本地回退自身失败：对应类别为空数组且整体不抛错', async () => {
    const s = sources({
      skills: { ...sources().skills, discover: vi.fn(async () => { throw new Error('目录不可读'); }) },
      plugins: { ...sources().plugins, list: vi.fn(async () => { throw new Error('daemon 未就绪'); }) },
    });
    const out = await resolveSlashCapabilities(s);
    expect(out.skills).toEqual([]);
    expect(out.plugins).toEqual([]);
    expect(out.mcp).toHaveLength(2);
  });
});