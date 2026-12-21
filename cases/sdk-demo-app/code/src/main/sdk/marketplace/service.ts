import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PluginScope } from '@qoder-ai/qoder-agent-sdk';
import type { McpConfigDraft, McpRegistry } from '../extensions/mcp-registry';
import type { PluginRegistry } from '../extensions/plugin-registry';
import type { SkillRegistry } from '../extensions/skill-registry';
import {
  loadMarketplace,
  resolvePayloadDir,
  type MarketplaceItem,
  type MarketplaceLoadResult,
} from './catalog';

export interface MarketplaceServiceOptions {
  /** 市场根目录（随应用分发：开发态仓库 marketplace/，打包态 resources/marketplace）。 */
  rootDir: string;
  plugins: PluginRegistry;
  skills: SkillRegistry;
  mcp: McpRegistry;
}

export interface MarketplaceItemStatus {
  itemId: string;
  installed: boolean;
  /** 已装位置/版本等简短说明（未安装为空串）。 */
  detail?: string;
}

export interface MarketplaceInstallOptions {
  scope?: PluginScope;
  /** skill 商品的目标技能目录（缺省为演示项目目录 'project'）。 */
  skillDirId?: string;
}

/**
 * 市场服务层：随应用分发的离线商品目录 + 安装/卸载动作。
 * 商品与 payload 全部来自内置目录（目录加载器负责 zod 校验、路径穿越防御与
 * 必需文件检查），安装动作复用三个 Registry——plugin → validatePlugin/installPlugin、
 * skill → SKILL.md 复制到选定 skills 目录、mcp-config → 写入 MCP 配置库。
 * mcp-config payload 中 ${payloadDir} 占位符在安装时替换为实际 payload 绝对路径
 * （打包态 resources 路径与开发态仓库路径不同）。
 */
export class MarketplaceService {
  constructor(private readonly opts: MarketplaceServiceOptions) {}

  catalog(): MarketplaceLoadResult {
    return loadMarketplace(this.opts.rootDir);
  }

  private item(itemId: string): MarketplaceItem {
    const found = loadMarketplace(this.opts.rootDir).items.find((i) => i.id === itemId);
    if (!found) {
      throw new Error(`市场商品 "${itemId}" 不存在（或未通过目录校验）`);
    }
    return found;
  }

  /** 逐个核对三类落点，得出每件商品的已装状态。 */
  async statuses(): Promise<MarketplaceItemStatus[]> {
    const items = loadMarketplace(this.opts.rootDir).items;
    const out: MarketplaceItemStatus[] = [];
    for (const item of items) {
      try {
        out.push(await this.statusOf(item));
      } catch {
        // 单个落点核对失败按未安装呈现，不阻断整页
        out.push({ itemId: item.id, installed: false });
      }
    }
    return out;
  }

  private async statusOf(item: MarketplaceItem): Promise<MarketplaceItemStatus> {
    if (item.type === 'plugin') {
      const plugins = await this.opts.plugins.list();
      const found = plugins.find((p) => p.id === item.id) ?? plugins.find((p) => p.name === item.id);
      return found
        ? { itemId: item.id, installed: true, detail: `v${found.version} · ${found.scope}` }
        : { itemId: item.id, installed: false };
    }
    if (item.type === 'skill') {
      for (const dir of await this.opts.skills.listDirs()) {
        if (existsSync(join(dir.path, item.id, 'SKILL.md'))) {
          return { itemId: item.id, installed: true, detail: dir.label };
        }
      }
      return { itemId: item.id, installed: false };
    }
    const entry = this.opts.mcp.list().find((c) => c.configKey === item.id);
    return entry
      ? { itemId: item.id, installed: true, detail: entry.enabled ? '已启用' : '已停用' }
      : { itemId: item.id, installed: false };
  }

  async install(
    itemId: string,
    options: MarketplaceInstallOptions = {},
  ): Promise<MarketplaceItemStatus> {
    const item = this.item(itemId);
    const payloadDir = resolvePayloadDir(this.opts.rootDir, item);
    if (item.type === 'plugin') {
      await this.opts.plugins.install(payloadDir, { scope: options.scope });
    } else if (item.type === 'skill') {
      const content = readFileSync(join(payloadDir, 'SKILL.md'), 'utf-8');
      const dirId = options.skillDirId ?? 'project';
      await this.opts.skills.create(dirId, item.id, content);
    } else {
      const draft = JSON.parse(
        readFileSync(join(payloadDir, 'payload.json'), 'utf-8'),
      ) as McpConfigDraft;
      if (draft.args) {
        draft.args = draft.args.map((a) => a.replaceAll('${payloadDir}', payloadDir));
      }
      this.opts.mcp.create(draft);
    }
    return this.statusOf(item);
  }

  async uninstall(itemId: string): Promise<MarketplaceItemStatus> {
    const item = this.item(itemId);
    if (item.type === 'plugin') {
      const plugins = await this.opts.plugins.list();
      const found = plugins.find((p) => p.id === item.id) ?? plugins.find((p) => p.name === item.id);
      if (!found) return { itemId, installed: false };
      await this.opts.plugins.uninstall(found.id, { scope: found.scope as PluginScope });
    } else if (item.type === 'skill') {
      const dir = (await this.opts.skills.listDirs()).find((d) =>
        existsSync(join(d.path, item.id, 'SKILL.md')),
      );
      if (!dir) return { itemId, installed: false };
      await this.opts.skills.remove(dir.id, item.id);
    } else if (this.opts.mcp.list().some((c) => c.configKey === item.id)) {
      this.opts.mcp.remove(item.id);
    }
    return this.statusOf(item);
  }
}