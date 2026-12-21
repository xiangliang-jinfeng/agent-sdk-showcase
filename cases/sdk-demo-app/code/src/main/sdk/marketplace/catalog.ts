import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const itemSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['plugin', 'skill', 'mcp-config']),
  name: z.string().min(1),
  version: z.string().min(1),
  description: z.string(),
  sdkApis: z.array(z.string()),
  demoNotes: z.array(z.string()),
  payloadDir: z.string().min(1),
});

const catalogSchema = z.object({
  schemaVersion: z.literal(1),
  items: z.array(itemSchema),
});

export type MarketplaceItem = z.infer<typeof itemSchema>;

/** 目录内单条商品的加载错误：商品被跳过，其余商品照常返回。 */
export interface MarketplaceItemError {
  id: string;
  message: string;
}

export interface MarketplaceLoadResult {
  items: MarketplaceItem[];
  errors: MarketplaceItemError[];
}

/** catalog.json 本身不可读/非法（整个市场不可用，直接抛出）。 */
export class MarketCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarketCatalogError';
  }
}

/** 各类商品的必需文件（缺一即视为商品不完整）。 */
const REQUIRED_FILES: Record<MarketplaceItem['type'], string> = {
  plugin: 'plugin.json',
  skill: 'SKILL.md',
  'mcp-config': 'payload.json',
};

export function resolvePayloadDir(rootDir: string, item: MarketplaceItem): string {
  const payloadDir = resolve(rootDir, item.payloadDir);
  // 防止 payloadDir 越出市场根目录（内置目录只含可信商品，仍做防御性校验）
  if (payloadDir !== rootDir && !payloadDir.startsWith(rootDir + '/')) {
    throw new MarketCatalogError(
      `商品 "${item.id}" 的 payloadDir 越出了市场根目录: ${item.payloadDir}`,
    );
  }
  return payloadDir;
}

/**
 * 市场目录加载器：读取内置目录中的 catalog.json（schemaVersion 1）。
 * 目录文件缺失或 JSON/zod 校验失败抛 MarketCatalogError；
 * 单条商品的 payload 目录或必需文件缺失只记录错误并跳过该商品。
 */
export function loadMarketplace(rootDir: string): MarketplaceLoadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(rootDir, 'catalog.json'), 'utf-8'));
  } catch (error) {
    throw new MarketCatalogError(
      `市场目录读取失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const result = catalogSchema.safeParse(parsed);
  if (!result.success) {
    throw new MarketCatalogError(
      `市场目录结构非法: ${result.error.issues
        .map((i) => `${i.path.join('.') || '(根)'}: ${i.message}`)
        .join('；')}`,
    );
  }

  const items: MarketplaceItem[] = [];
  const errors: MarketplaceItemError[] = [];
  const seenIds = new Set<string>();
  for (const item of result.data.items) {
    if (seenIds.has(item.id)) {
      errors.push({ id: item.id, message: '商品 id 在目录中重复' });
      continue;
    }
    seenIds.add(item.id);
    let payloadDir: string;
    try {
      payloadDir = resolvePayloadDir(rootDir, item);
    } catch (error) {
      errors.push({ id: item.id, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (!existsSync(payloadDir)) {
      errors.push({ id: item.id, message: `payload 目录不存在: ${item.payloadDir}` });
      continue;
    }
    const required = REQUIRED_FILES[item.type];
    if (!existsSync(join(payloadDir, required))) {
      errors.push({ id: item.id, message: `缺少必需文件 ${required}: ${item.payloadDir}` });
      continue;
    }
    items.push(item);
  }

  return { items, errors };
}