import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MarketCatalogError,
  loadMarketplace,
  resolvePayloadDir,
  type MarketplaceItem,
} from '../../src/main/sdk/marketplace/catalog';

let root: string;

function makeItem(overrides: Partial<MarketplaceItem> = {}): MarketplaceItem {
  return {
    id: 'item-1',
    type: 'skill',
    name: '演示 Skill',
    version: '1.0.0',
    description: 'desc',
    sdkApis: ['q.reloadSkills()'],
    demoNotes: ['note'],
    payloadDir: 'skills/item-1',
    ...overrides,
  };
}

/** 在 root 下写入 catalog；files 里列出的 payloadDir 才会建目录并写入对应文件。 */
function writeCatalog(items: unknown[], files: Record<string, string[]> = {}): void {
  for (const item of items as { payloadDir?: string }[]) {
    const wanted = item.payloadDir ? files[item.payloadDir] : undefined;
    if (!wanted || !item.payloadDir) continue;
    const dir = join(root, item.payloadDir);
    mkdirSync(dir, { recursive: true });
    for (const file of wanted) {
      writeFileSync(join(dir, file), '{}');
    }
  }
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ schemaVersion: 1, items }));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'marketplace-catalog-'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('loadMarketplace 正常加载', () => {
  it('加载三类商品齐全的内置目录', () => {
    writeCatalog(
      [
        makeItem({ id: 'greeter', type: 'plugin', payloadDir: 'plugins/greeter' }),
        makeItem({ id: 'standup', type: 'skill', payloadDir: 'skills/standup' }),
        makeItem({ id: 'calc', type: 'mcp-config', payloadDir: 'mcp-configs/calc' }),
      ],
      {
        'plugins/greeter': ['plugin.json'],
        'skills/standup': ['SKILL.md'],
        'mcp-configs/calc': ['payload.json'],
      },
    );

    const { items, errors } = loadMarketplace(root);
    expect(errors).toEqual([]);
    expect(items.map((i) => i.id)).toEqual(['greeter', 'standup', 'calc']);
    expect(items[0]).toMatchObject({
      type: 'plugin',
      name: '演示 Skill',
      sdkApis: ['q.reloadSkills()'],
      payloadDir: 'plugins/greeter',
    });
    expect(resolvePayloadDir(root, items[0])).toBe(join(root, 'plugins/greeter'));
  });
});

describe('loadMarketplace 目录级报错（抛出）', () => {
  it('catalog.json 缺失时抛 MarketCatalogError', () => {
    expect(() => loadMarketplace(root)).toThrow(MarketCatalogError);
  });

  it('catalog.json 不是合法 JSON 时抛出', () => {
    writeFileSync(join(root, 'catalog.json'), '{oops');
    expect(() => loadMarketplace(root)).toThrow(MarketCatalogError);
  });

  it('schema 非法（非法类型 / 缺字段）时抛出并给出路径', () => {
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ schemaVersion: 1, items: [{ id: 'x', type: 'unknown' }] }),
    );
    expect(() => loadMarketplace(root)).toThrow(/items\.0\.type: Invalid enum value/);

    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ schemaVersion: 2, items: [] }),
    );
    expect(() => loadMarketplace(root)).toThrow(/schemaVersion/);
  });
});

describe('loadMarketplace 商品级报错（跳过并记录）', () => {
  it('payload 目录缺失：记录错误并跳过该商品，其余商品保留', () => {
    writeCatalog(
      [
        makeItem({ id: 'bad', payloadDir: 'skills/bad' }),
        makeItem({ id: 'good', payloadDir: 'skills/good' }),
      ],
      { 'skills/good': ['SKILL.md'] },
    );

    const { items, errors } = loadMarketplace(root);
    expect(items.map((i) => i.id)).toEqual(['good']);
    expect(errors).toEqual([
      { id: 'bad', message: 'payload 目录不存在: skills/bad' },
    ]);
  });

  it('缺少类型必需文件：skill 缺 SKILL.md 记录错误', () => {
    writeCatalog([makeItem({ id: 'skill1', payloadDir: 'skills/skill1' })]);
    // payload 目录建了但没有 SKILL.md
    mkdirSync(join(root, 'skills/skill1'), { recursive: true });

    const { items, errors } = loadMarketplace(root);
    expect(items).toEqual([]);
    expect(errors).toEqual([
      { id: 'skill1', message: '缺少必需文件 SKILL.md: skills/skill1' },
    ]);
  });

  it('payloadDir 越出市场根目录记录错误', () => {
    writeCatalog([makeItem({ id: 'evil', payloadDir: '../evil' })]);

    const { items, errors } = loadMarketplace(root);
    expect(items).toEqual([]);
    expect(errors[0]).toMatchObject({
      id: 'evil',
      message: expect.stringContaining('越出了市场根目录'),
    });
  });

  it('商品 id 重复：第二条记录错误', () => {
    const m = makeItem({ payloadDir: 'skills/dup' });
    writeCatalog([m, { ...m }], { 'skills/dup': ['SKILL.md'] });

    const { items, errors } = loadMarketplace(root);
    expect(items.map((i) => i.id)).toEqual(['item-1']);
    expect(errors).toEqual([{ id: 'item-1', message: '商品 id 在目录中重复' }]);
  });
});