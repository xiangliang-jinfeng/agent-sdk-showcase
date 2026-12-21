import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  Query,
  SDKControlReloadSkillsResponse,
  SkillOverrideState,
} from '@qoder-ai/qoder-agent-sdk';

export interface SkillDir {
  id: string;
  kind: 'user' | 'project' | 'plugin';
  label: string;
  /** SKILL.md 所在容器目录：技能以 `<dir>/<name>/SKILL.md` 布局。 */
  path: string;
}

export interface DiscoveredSkill {
  name: string;
  description?: string;
  dirId: string;
  dirKind: SkillDir['kind'];
  /** SKILL.md 的绝对路径。 */
  path: string;
  override?: SkillOverrideState;
  /** 最后修改时间（ISO 字符串），供 UI 展示。 */
  modifiedAt?: string;
}

export interface SkillFrontmatter {
  name?: string;
  description?: string;
}

/** 技能名白名单：目录名只允许常规字符，杜绝路径穿越。 */
const SKILL_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

export class InvalidSkillNameError extends Error {
  constructor(public readonly name: string) {
    super(`技能名 "${name}" 非法：只允许字母、数字与 . _ -，且不得包含路径分隔符`);
    this.name = 'InvalidSkillNameError';
  }
}

export class SkillNotFoundError extends Error {
  constructor(public readonly dirId: string, public readonly name: string) {
    super(`目录 "${dirId}" 中不存在技能 "${name}"（缺少 SKILL.md）`);
    this.name = 'SkillNotFoundError';
  }
}

export class SkillExistsError extends Error {
  constructor(public readonly dirId: string, public readonly name: string) {
    super(`目录 "${dirId}" 中已存在技能 "${name}"，请改用编辑或先删除`);
    this.name = 'SkillExistsError';
  }
}

/** 从 SKILL.md 头部 YAML frontmatter 提取 name/description（宽松解析，失败不报错）。 */
export function parseSkillFrontmatter(content: string): SkillFrontmatter {
  const match = content.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const fields: SkillFrontmatter = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^(name|description)\s*:\s*(.+?)\s*$/);
    if (!kv) continue;
    const value = kv[2].replace(/^["']|["']$/g, '');
    if (kv[1] === 'name') fields.name = value;
    else fields.description = value;
  }
  return fields;
}

/**
 * Skill 文件管理服务层（ExtensionService 的第二层适配）：
 * SDK 对 Skill 没有增删改 API，官方管理模式即文件系统操作——对 user/project/plugin
 * 目录中 `<name>/SKILL.md` 做 CRUD，再经 `q.reloadSkills()` 让变更在会话中生效。
 * skillOverrides（on / name-only / user-invocable-only / off）由应用本地持久化，
 * 会话启动时经 `settings.skillOverrides` 注入 SDK（off 从发现清单隐藏）。
 */
export class SkillRegistry {
  private overrides: Record<string, SkillOverrideState>;

  constructor(
    private readonly options: {
      /** 技能容器目录清单（user/project/plugin），由装配层按运行环境解析。 */
      dirsProvider: () => Promise<SkillDir[]>;
      /** skillOverrides 持久化文件路径（应用托管，不动用户真实 settings.json）。 */
      overridesFile: string;
    },
  ) {
    this.overrides = this.loadOverrides();
  }

  async listDirs(): Promise<SkillDir[]> {
    return this.options.dirsProvider();
  }

  private async resolveDir(dirId: string): Promise<SkillDir> {
    const dir = (await this.listDirs()).find((d) => d.id === dirId);
    if (!dir) {
      throw new Error(`未知技能目录 "${dirId}"（可用：${(await this.listDirs()).map((d) => d.id).join(', ') || '无'}）`);
    }
    return dir;
  }

  private skillDir(dir: SkillDir, name: string): string {
    if (!SKILL_NAME_PATTERN.test(name) || name === '.' || name === '..') {
      throw new InvalidSkillNameError(name);
    }
    return join(dir.path, name);
  }

  private skillFile(dir: SkillDir, name: string): string {
    return join(this.skillDir(dir, name), 'SKILL.md');
  }

  async create(dirId: string, name: string, content: string): Promise<{ path: string }> {
    const dir = await this.resolveDir(dirId);
    const file = this.skillFile(dir, name);
    if (existsSync(file)) {
      throw new SkillExistsError(dirId, name);
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf-8');
    return { path: file };
  }

  async read(dirId: string, name: string): Promise<{ path: string; content: string; modifiedAt?: string }> {
    const dir = await this.resolveDir(dirId);
    const file = this.skillFile(dir, name);
    if (!existsSync(file)) {
      throw new SkillNotFoundError(dirId, name);
    }
    const stat = statSync(file);
    return { path: file, content: readFileSync(file, 'utf-8'), modifiedAt: stat.mtime.toISOString() };
  }

  async update(dirId: string, name: string, content: string): Promise<{ path: string }> {
    const dir = await this.resolveDir(dirId);
    const file = this.skillFile(dir, name);
    if (!existsSync(file)) {
      throw new SkillNotFoundError(dirId, name);
    }
    writeFileSync(file, content, 'utf-8');
    return { path: file };
  }

  /** 删除技能：移除 SKILL.md；技能目录因此变空时一并清理。 */
  async remove(dirId: string, name: string): Promise<void> {
    const dir = await this.resolveDir(dirId);
    const skillDir = this.skillDir(dir, name);
    const file = join(skillDir, 'SKILL.md');
    if (!existsSync(file)) {
      throw new SkillNotFoundError(dirId, name);
    }
    rmSync(file);
    try {
      if (existsSync(skillDir) && readdirSync(skillDir).length === 0) {
        rmSync(skillDir, { recursive: true });
      }
    } catch {
      // 空目录清理尽力而为：残留空目录不影响发现逻辑（无 SKILL.md 即无技能）
    }
  }

  /** 发现清单：扫描全部容器目录的 `<name>/SKILL.md`；override=off 的技能按规范隐藏。 */
  async discover(): Promise<DiscoveredSkill[]> {
    const found: DiscoveredSkill[] = [];
    for (const dir of await this.listDirs()) {
      let entries: string[] = [];
      try {
        entries = existsSync(dir.path) ? readdirSync(dir.path) : [];
      } catch {
        continue;
      }
      for (const entry of entries) {
        const file = join(dir.path, entry, 'SKILL.md');
        if (!existsSync(file)) continue;
        try {
          const frontmatter = parseSkillFrontmatter(readFileSync(file, 'utf-8'));
          const name = frontmatter.name ?? entry;
          const override = this.overrides[name];
          if (override === 'off') continue;
          found.push({
            name,
            description: frontmatter.description,
            dirId: dir.id,
            dirKind: dir.kind,
            path: file,
            override,
            modifiedAt: statSync(file).mtime.toISOString(),
          });
        } catch {
          // 单个技能读取失败不影响其余条目
        }
      }
    }
    return found.sort((a, b) => a.name.localeCompare(b.name));
  }

  getOverrides(): Record<string, SkillOverrideState> {
    return { ...this.overrides };
  }

  /** 设置或清除（state=null）覆盖；立即持久化。 */
  setOverride(name: string, state: SkillOverrideState | null): Record<string, SkillOverrideState> {
    if (state === null) {
      delete this.overrides[name];
    } else {
      this.overrides[name] = state;
    }
    this.saveOverrides();
    return this.getOverrides();
  }

  /** 会话启动注入片段：options.settings 的 skillOverrides 部分。 */
  settingsFragment(): { skillOverrides?: Record<string, SkillOverrideState> } {
    const overrides = this.getOverrides();
    return Object.keys(overrides).length > 0 ? { skillOverrides: overrides } : {};
  }

  /** 主会话可用清单：来自会话初始化结果（name/description/source）。 */
  async listFromSession(q: Query | null): Promise<Array<{ name: string; description?: string; source?: string }>> {
    if (!q) {
      throw new Error('会话不在运行中，无法读取会话级技能清单');
    }
    const init = await q.initializationResult();
    return init.skills ?? [];
  }

  /** 会话级刷新：文件变更经 reload 生效，响应原样透传。 */
  async reloadFromSession(q: Query | null): Promise<SDKControlReloadSkillsResponse> {
    if (!q) {
      throw new Error('会话不在运行中，无法重载技能');
    }
    try {
      return await q.reloadSkills();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/transport/i.test(message)) {
        throw new Error(`${message}（会话传输已关闭：请经多轮控制会话执行重载，或在会话运行期间操作）`);
      }
      throw error;
    }
  }

  private loadOverrides(): Record<string, SkillOverrideState> {
    try {
      if (!existsSync(this.options.overridesFile)) return {};
      const raw = JSON.parse(readFileSync(this.options.overridesFile, 'utf-8')) as unknown;
      const record: Record<string, SkillOverrideState> = {};
      if (raw && typeof raw === 'object') {
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
          if (value === 'on' || value === 'name-only' || value === 'user-invocable-only' || value === 'off') {
            record[key] = value;
          }
        }
      }
      return record;
    } catch {
      return {};
    }
  }

  private saveOverrides(): void {
    mkdirSync(dirname(this.options.overridesFile), { recursive: true });
    const tmp = `${this.options.overridesFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.overrides, null, 2), 'utf-8');
    renameSync(tmp, this.options.overridesFile);
  }
}
