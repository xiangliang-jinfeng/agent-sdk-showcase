import type { Query } from '@qoder-ai/qoder-agent-sdk';
import type { SlashCapabilitiesDto } from '../../shared/ipc';

/** 斜杠能力快照的会话面/本地面依赖（register.ts 注入三个 Registry；单测注入替身）。 */
export interface SlashCapabilitiesSources {
  getQuery(): Query | null;
  skills: {
    listFromSession(q: Query | null): Promise<Array<{ name: string; description?: string; source?: string }>>;
    discover(): Promise<Array<{ name: string; description?: string; dirKind: string }>>;
  };
  plugins: {
    listInSession(q: Query | null): Promise<Array<{ name: string; displayName?: string; description?: string }>>;
    list(): Promise<Array<{ name: string; displayName?: string; description?: string }>>;
  };
  mcp: {
    statusFromSession(q: Query | null): Promise<Array<{ serverName: string; status: string }>>;
    list(): Array<{ name: string; enabled: boolean }>;
  };
}

const NO_QUERY = new Error('会话未启动');

/**
 * 组装斜杠菜单能力快照：技能/插件/MCP 优先取会话实时清单，会话未启动或会话面
 * 不可用（调用失败或清单为空）时回退本地清单——技能目录扫描 / 插件全局清单 /
 * 持久化 MCP 配置；命令仅由会话初始化结果提供（无会话为空）。逐类回退保证
 * 会话前、会话已结束（传输关闭）时菜单仍可列出条目并支持搜索。
 */
export async function resolveSlashCapabilities(s: SlashCapabilitiesSources): Promise<SlashCapabilitiesDto> {
  const q = s.getQuery();
  const [skillsR, pluginsR, mcpR, commandsR] = await Promise.allSettled([
    q ? s.skills.listFromSession(q) : Promise.reject(NO_QUERY),
    q ? s.plugins.listInSession(q) : Promise.reject(NO_QUERY),
    q ? s.mcp.statusFromSession(q) : Promise.reject(NO_QUERY),
    q ? (async () => (await q.initializationResult()).commands ?? [])() : Promise.reject(NO_QUERY),
  ]);
  const value = <T>(r: PromiseSettledResult<T>): T => (r.status === 'fulfilled' ? r.value : ([] as unknown as T));
  const sessionSkills = value(skillsR);
  const sessionPlugins = value(pluginsR);
  const sessionMcp = value(mcpR);
  const skills =
    sessionSkills.length > 0
      ? sessionSkills.map((x) => ({ name: x.name, description: x.description, source: x.source }))
      : await localSkills(s);
  const plugins =
    sessionPlugins.length > 0
      ? sessionPlugins.map((p) => ({ name: p.name, displayName: p.displayName, description: p.description }))
      : await localPlugins(s);
  const mcp =
    sessionMcp.length > 0
      ? sessionMcp.map((m) => ({ serverName: m.serverName, status: m.status }))
      : s.mcp.list().map((c) => ({ serverName: c.name, status: c.enabled ? 'configured' : 'disabled' }));
  const commands = value(commandsR).map((c) => ({
    name: c.name,
    description: c.description,
    argumentHint: c.argumentHint,
  }));
  return { queryAvailable: q !== null, skills, plugins, mcp, commands };
}

async function localSkills(s: SlashCapabilitiesSources): Promise<SlashCapabilitiesDto['skills']> {
  try {
    return (await s.skills.discover()).map((d) => ({ name: d.name, description: d.description, source: d.dirKind }));
  } catch {
    return [];
  }
}

async function localPlugins(s: SlashCapabilitiesSources): Promise<SlashCapabilitiesDto['plugins']> {
  try {
    return (await s.plugins.list()).map((p) => ({ name: p.name, displayName: p.displayName, description: p.description }));
  } catch {
    return [];
  }
}