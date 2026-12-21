import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Query, SDKControlReloadSkillsResponse } from '@qoder-ai/qoder-agent-sdk';
import {
  InvalidSkillNameError,
  parseSkillFrontmatter,
  SkillExistsError,
  SkillNotFoundError,
  SkillRegistry,
  type SkillDir,
} from '../../src/main/sdk/extensions/skill-registry';

const SKILL_MD = `---
name: demo-skill
description: 演示技能
---
# Demo
`;

let root: string;
let userDir: string;
let projectDir: string;
let registry: SkillRegistry;
const dirs: SkillDir[] = [];

function makeRegistry(): SkillRegistry {
  return new SkillRegistry({
    dirsProvider: async () => dirs,
    overridesFile: join(root, 'skill-overrides.json'),
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skill-registry-'));
  userDir = join(root, 'user');
  projectDir = join(root, 'project');
  dirs.splice(
    0,
    dirs.length,
    { id: 'user', kind: 'user', label: '用户目录', path: userDir },
    { id: 'project', kind: 'project', label: '项目目录', path: projectDir },
  );
  registry = makeRegistry();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SKILL.md 文件 CRUD', () => {
  it('创建写入 <dir>/<name>/SKILL.md，重复创建报 SkillExistsError', async () => {
    const { path } = await registry.create('user', 'demo-skill', SKILL_MD);

    expect(path).toBe(join(userDir, 'demo-skill', 'SKILL.md'));
    expect(readFileSync(path, 'utf-8')).toBe(SKILL_MD);
    await expect(registry.create('user', 'demo-skill', SKILL_MD)).rejects.toBeInstanceOf(SkillExistsError);
  });

  it('非法技能名被拒（路径穿越与分隔符）', async () => {
    await expect(registry.create('user', '../evil', 'x')).rejects.toBeInstanceOf(InvalidSkillNameError);
    await expect(registry.create('user', 'a/b', 'x')).rejects.toBeInstanceOf(InvalidSkillNameError);
  });

  it('未知目录 id 报错', async () => {
    await expect(registry.create('nope', 'demo', 'x')).rejects.toThrow(/未知技能目录/);
  });

  it('读取不存在的技能报 SkillNotFoundError', async () => {
    await expect(registry.read('user', 'ghost')).rejects.toBeInstanceOf(SkillNotFoundError);
    await expect(registry.update('user', 'ghost', 'x')).rejects.toBeInstanceOf(SkillNotFoundError);
    await expect(registry.remove('user', 'ghost')).rejects.toBeInstanceOf(SkillNotFoundError);
  });

  it('编辑覆盖内容，删除清理 SKILL.md 与空目录', async () => {
    await registry.create('user', 'demo-skill', SKILL_MD);
    await registry.update('user', 'demo-skill', 'v2');

    expect(readFileSync(join(userDir, 'demo-skill', 'SKILL.md'), 'utf-8')).toBe('v2');

    await registry.remove('user', 'demo-skill');
    expect(existsSync(join(userDir, 'demo-skill'))).toBe(false);
  });

  it('删除时技能目录含其它文件则保留目录', async () => {
    await registry.create('user', 'demo-skill', SKILL_MD);
    writeFileSync(join(userDir, 'demo-skill', 'notes.txt'), 'keep');

    await registry.remove('user', 'demo-skill');
    expect(existsSync(join(userDir, 'demo-skill', 'SKILL.md'))).toBe(false);
    expect(existsSync(join(userDir, 'demo-skill', 'notes.txt'))).toBe(true);
  });
});

describe('发现清单', () => {
  it('扫描全部目录，返回 frontmatter 名称/描述与来源', async () => {
    await registry.create('user', 'alpha', '---\nname: alpha\ndescription: A\n---\n');
    await registry.create('project', 'beta', '---\nname: beta\ndescription: B\n---\n');
    const noFmDir = join(userDir, 'no-frontmatter');
    mkdirSync(noFmDir, { recursive: true });
    writeFileSync(join(noFmDir, 'SKILL.md'), 'plain body');

    const found = await registry.discover();

    expect(found.map((s) => s.name).sort()).toEqual(['alpha', 'beta', 'no-frontmatter']);
    const alpha = found.find((s) => s.name === 'alpha')!;
    expect(alpha.description).toBe('A');
    expect(alpha.dirId).toBe('user');
    expect(alpha.path).toBe(join(userDir, 'alpha', 'SKILL.md'));
  });

  it('override=off 的技能从发现清单隐藏', async () => {
    await registry.create('user', 'hidden', '---\nname: hidden\n---\nbody');
    registry.setOverride('hidden', 'off');

    const found = await registry.discover();
    expect(found).toHaveLength(0);
  });

  it('override 状态随条目透出（供 UI 标注）', async () => {
    await registry.create('user', 'lite', '---\nname: lite\n---\nbody');
    registry.setOverride('lite', 'name-only');

    const found = await registry.discover();
    expect(found[0].override).toBe('name-only');
  });
});

describe('skillOverrides 持久化', () => {
  it('设置/清除并落盘，重启实例后仍生效', async () => {
    registry.setOverride('a', 'off');
    registry.setOverride('b', 'on');
    registry.setOverride('a', null);

    const reloaded = makeRegistry();
    expect(reloaded.getOverrides()).toEqual({ b: 'on' });
  });

  it('损坏的持久化文件回退为空清单', () => {
    writeFileSync(join(root, 'skill-overrides.json'), '{broken');
    expect(makeRegistry().getOverrides()).toEqual({});
  });

  it('settingsFragment 只在存在覆盖时携带 skillOverrides', () => {
    expect(registry.settingsFragment()).toEqual({});
    registry.setOverride('a', 'name-only');
    expect(registry.settingsFragment()).toEqual({ skillOverrides: { a: 'name-only' } });
  });
});

describe('会话级清单与刷新', () => {
  it('listFromSession 透传初始化结果 skills', async () => {
    const skills = [{ name: 's1', description: 'd', source: 'user' }];
    const q = { initializationResult: vi.fn(async () => ({ skills })) } as unknown as Query;

    await expect(registry.listFromSession(q)).resolves.toEqual(skills);
  });

  it('reloadFromSession 透传 reloadSkills 响应', async () => {
    const response = { skills: [{ name: 's1', description: '', argumentHint: '' }] } as SDKControlReloadSkillsResponse;
    const q = { reloadSkills: vi.fn(async () => response) } as unknown as Query;

    await expect(registry.reloadFromSession(q)).resolves.toBe(response);
  });

  it('无运行中会话时给出明确错误', async () => {
    await expect(registry.listFromSession(null)).rejects.toThrow(/不在运行中/);
    await expect(registry.reloadFromSession(null)).rejects.toThrow(/不在运行中/);
  });

  it('reload 因传输关闭失败时附带多轮控制会话提示', async () => {
    const q = {
      reloadSkills: vi.fn(async () => {
        throw new Error('Transport is not ready or has been closed');
      }),
    } as unknown as Query;

    await expect(registry.reloadFromSession(q)).rejects.toThrow(/多轮控制会话/);
  });
});

describe('frontmatter 解析', () => {
  it('解析 name/description，缺失字段返回空', () => {
    expect(parseSkillFrontmatter('---\nname: x\ndescription: "y z"\n---\nbody')).toEqual({
      name: 'x',
      description: 'y z',
    });
    expect(parseSkillFrontmatter('no frontmatter')).toEqual({});
    expect(parseSkillFrontmatter('---\nname: only\n---')).toEqual({ name: 'only' });
  });

  it('read 返回内容与修改时间', async () => {
    await registry.create('user', 'demo', SKILL_MD);
    const result = await registry.read('user', 'demo');
    expect(result.content).toBe(SKILL_MD);
    expect(result.modifiedAt).toBeTruthy();
    expect(readdirSync(join(userDir, 'demo'))).toContain('SKILL.md');
  });
});
