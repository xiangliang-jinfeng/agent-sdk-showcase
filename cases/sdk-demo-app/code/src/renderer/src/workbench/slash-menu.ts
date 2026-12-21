import type { SlashCapabilitiesDto } from '../../../shared/ipc';

/** 斜杠菜单类别：技能 / 插件 / MCP 连接器 / CLI 命令（与「最近使用」并列）。 */
export type CapCategory = 'skills' | 'plugins' | 'mcp' | 'commands';

export const CAP_CATEGORIES: Array<{ id: CapCategory; label: string }> = [
  { id: 'skills', label: '技能' },
  { id: 'plugins', label: '插件' },
  { id: 'mcp', label: '连接器' },
  { id: 'commands', label: '命令' },
];

/** 菜单条目：来自会话能力快照的展平项。 */
export interface CapItem {
  id: string;
  category: CapCategory;
  /** 展示标题（技能名 / 插件显示名 / 连接器名 / 命令名）。 */
  title: string;
  /** 次级说明（描述或参数提示）。 */
  hint?: string;
}

/** 会话能力快照展平为菜单条目（分类携带，供 tabs 与徽标使用）。 */
export function buildCapItems(dto: SlashCapabilitiesDto | null): CapItem[] {
  if (!dto) return [];
  return [
    ...dto.skills.map((s) => ({
      id: `skills:${s.name}`,
      category: 'skills' as const,
      title: s.name,
      hint: s.description,
    })),
    ...dto.plugins.map((p) => ({
      id: `plugins:${p.name}`,
      category: 'plugins' as const,
      title: p.displayName ?? p.name,
      hint: p.description,
    })),
    ...dto.mcp.map((m) => ({
      id: `mcp:${m.serverName}`,
      category: 'mcp' as const,
      title: m.serverName,
      hint: m.status,
    })),
    ...dto.commands.map((c) => ({
      id: `commands:${c.name}`,
      category: 'commands' as const,
      title: c.name,
      hint: c.argumentHint ?? c.description,
    })),
  ];
}

export interface SlashQuery {
  /** draft 中 '/' 的位置。 */
  start: number;
  /** '/' 之后至光标的查询文本（不含 '/'）。 */
  query: string;
}

/**
 * 解析 draft 中光标左侧最近的 '/' 引导的查询片段：
 * '/' 之后到光标之间不允许空白（空白表示已结束引导），否则返回 null。
 */
export function parseSlashQuery(draft: string, cursor: number): SlashQuery | null {
  const before = draft.slice(0, cursor);
  const slash = before.lastIndexOf('/');
  if (slash < 0) return null;
  const query = before.slice(slash + 1);
  if (/\s/.test(query)) return null;
  return { start: slash, query };
}

/** 按查询过滤：标题或说明包含关键词（忽略大小写）；空查询返回全部。 */
export function filterItems(items: CapItem[], query: string): CapItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (i) => i.title.toLowerCase().includes(q) || (i.hint ?? '').toLowerCase().includes(q),
  );
}

/** 将 '/' 引导片段替换为所选条目的 `/title `，返回新 draft 与光标位置。 */
export function applySlashInsert(draft: string, q: SlashQuery, item: CapItem): { text: string; cursor: number } {
  const replacement = `/${item.title} `;
  const text = draft.slice(0, q.start) + replacement + draft.slice(q.start + 1 + q.query.length);
  return { text, cursor: q.start + replacement.length };
}

/** 最近使用 id 序列投影回条目（已不存在的条目丢弃）。 */
export function recentItems(recentIds: string[], items: CapItem[]): CapItem[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return recentIds.map((id) => byId.get(id)).filter((i): i is CapItem => Boolean(i));
}