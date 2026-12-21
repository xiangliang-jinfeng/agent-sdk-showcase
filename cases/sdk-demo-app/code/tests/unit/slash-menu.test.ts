import { describe, expect, it } from 'vitest';
import type { SlashCapabilitiesDto } from '../../src/shared/ipc';
import {
  applySlashInsert,
  buildCapItems,
  filterItems,
  parseSlashQuery,
  recentItems,
  type CapItem,
} from '../../src/renderer/src/workbench/slash-menu';

const dto = (over: Partial<SlashCapabilitiesDto> = {}): SlashCapabilitiesDto => ({
  queryAvailable: true,
  skills: [
    { name: 'openspec', description: 'OpenSpec 工作流起点' },
    { name: 'plugin:qoder-helper', description: '产品咨询助手' },
  ],
  plugins: [{ name: 'demo-plugin', displayName: '演示插件', description: '打包示例能力' }],
  mcp: [{ serverName: 'filesystem', status: 'connected' }],
  commands: [{ name: 'compact', description: '压缩上下文', argumentHint: '[keep]' }],
  ...over,
});

const item = (id: string, category: CapItem['category'], title = id, hint?: string): CapItem => ({
  id,
  category,
  title,
  hint,
});

describe('buildCapItems（能力快照展平）', () => {
  it('四类能力展开为带类别徽标字段的条目', () => {
    const items = buildCapItems(dto());
    expect(items).toHaveLength(5);
    expect(items[0]).toMatchObject({ id: 'skills:openspec', category: 'skills', title: 'openspec', hint: 'OpenSpec 工作流起点' });
    expect(items[2]).toMatchObject({ id: 'plugins:demo-plugin', category: 'plugins', title: '演示插件' });
    expect(items[3]).toMatchObject({ id: 'mcp:filesystem', category: 'mcp', title: 'filesystem', hint: 'connected' });
    // 命令优先展示 argumentHint 作次级说明
    expect(items[4]).toMatchObject({ id: 'commands:compact', category: 'commands', hint: '[keep]' });
  });

  it('能力快照为空时返回空清单', () => {
    expect(buildCapItems(null)).toEqual([]);
    expect(buildCapItems(dto({ skills: [], plugins: [], mcp: [], commands: [] }))).toEqual([]);
  });
});

describe('parseSlashQuery（/ 引导片段解析）', () => {
  it('光标左侧最近的 / 之后为非空白文本时返回片段', () => {
    expect(parseSlashQuery('/ope', 4)).toEqual({ start: 0, query: 'ope' });
    expect(parseSlashQuery('前面文字 /abc', 9)).toEqual({ start: 5, query: 'abc' });
    expect(parseSlashQuery('多个/片段/后面', 7)).toEqual({ start: 5, query: '后' });
  });

  it('恰好输入 /（空查询）也返回片段，用于打开菜单', () => {
    expect(parseSlashQuery('/a', 1)).toEqual({ start: 0, query: '' });
    expect(parseSlashQuery('你好 /', 4)).toEqual({ start: 3, query: '' });
    expect(parseSlashQuery('a/b', 2)).toEqual({ start: 1, query: '' });
  });

  it('/ 之后含空白或光标之前无 / 时返回 null', () => {
    expect(parseSlashQuery('/a b', 4)).toBeNull();
    expect(parseSlashQuery('没有斜杠', 4)).toBeNull();
  });
});

describe('filterItems（搜索过滤）', () => {
  const items = [
    item('skills:openspec', 'skills', 'openspec', 'OpenSpec 工作流起点'),
    item('skills:flova', 'skills', 'flova', '媒体生成'),
    item('commands:compact', 'commands', 'compact', '[keep]'),
  ];

  it('空查询返回全部，非空按标题或说明不区分大小写过滤', () => {
    expect(filterItems(items, '')).toEqual(items);
    expect(filterItems(items, 'open').map((i) => i.id)).toEqual(['skills:openspec']);
    expect(filterItems(items, 'OPEN').map((i) => i.id)).toEqual(['skills:openspec']);
    expect(filterItems(items, '媒体').map((i) => i.id)).toEqual(['skills:flova']);
    expect(filterItems(items, '[keep]').map((i) => i.id)).toEqual(['commands:compact']);
  });

  it('无匹配返回空数组', () => {
    expect(filterItems(items, '不存在')).toEqual([]);
  });
});

describe('applySlashInsert（/ 片段替换与光标定位）', () => {
  it('/query 替换为 /title 加尾随空格，光标落在其后', () => {
    const q = parseSlashQuery('/ope', 4)!;
    const out = applySlashInsert('/ope', q, item('skills:openspec', 'skills', 'openspec'));
    expect(out).toEqual({ text: '/openspec ', cursor: 10 });
  });

  it('片段在文本中部时保留前后文', () => {
    const q = parseSlashQuery('请用 /flo', 7)!;
    const out = applySlashInsert('请用 /flo', q, item('skills:flova', 'skills', 'flova'));
    expect(out).toEqual({ text: '请用 /flova ', cursor: 10 });
  });
});

describe('recentItems（最近使用投影）', () => {
  it('按 id 顺序投影并丢弃已不存在的条目', () => {
    const items = [item('skills:a', 'skills', 'a'), item('commands:b', 'commands', 'b')];
    expect(recentItems(['commands:b', 'skills:a', 'skills:gone'], items).map((i) => i.id)).toEqual([
      'commands:b',
      'skills:a',
    ]);
  });
});