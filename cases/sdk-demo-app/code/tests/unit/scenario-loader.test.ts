import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { ScenarioLoader } from '../../src/main/sdk/scenario/scenario-loader';

const VALID = {
  id: 'demo-one',
  title: '演示一',
  goal: '教学目标',
  apis: ['query()'],
  steps: [
    {
      id: 'step-1',
      title: '第一步',
      narration: '讲解文案',
      module: 'run-query-step',
      params: { prompt: '你好' },
      code: 'const q = sdk.query({ prompt });',
      annotations: [{ token: 'sdk.query(', text: '发起一次查询' }],
    },
  ],
};

const dirs: string[] = [];

function makeDirs(): { builtIn: string; user: string } {
  const base = mkdtempSync(join(tmpdir(), 'scenario-loader-'));
  dirs.push(base);
  const builtIn = join(base, 'builtin');
  const user = join(base, 'user');
  mkdirSync(builtIn);
  mkdirSync(user);
  return { builtIn, user };
}

function load(builtIn: string | null, user: string | null, knownModules?: string[]) {
  return new ScenarioLoader({ builtInDir: builtIn, userDir: user, knownModules }).load();
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('ScenarioLoader', () => {
  it('加载合法场景定义', () => {
    const { builtIn, user } = makeDirs();
    writeFileSync(join(builtIn, 'demo-one.json'), JSON.stringify(VALID));
    const result = load(builtIn, user, ['run-query-step']);
    expect(result.errors).toEqual([]);
    expect(result.scenarios).toHaveLength(1);
    expect(result.scenarios[0]).toMatchObject({ id: 'demo-one', title: '演示一' });
    expect(result.scenarios[0]!.steps[0]!.annotations[0]!.text).toBe('发起一次查询');
  });

  it('用户目录新增场景文件即可出现在目录中（无需改代码）', () => {
    const { builtIn, user } = makeDirs();
    writeFileSync(join(builtIn, 'a.json'), JSON.stringify(VALID));
    expect(load(builtIn, user, ['run-query-step']).scenarios).toHaveLength(1);
    // 新增一个用户自定义场景
    const extra = { ...VALID, id: 'extra-one', title: '新增场景' };
    writeFileSync(join(user, 'extra-one.json'), JSON.stringify(extra));
    const result = load(builtIn, user, ['run-query-step']);
    expect(result.errors).toEqual([]);
    expect(result.scenarios.map((s) => s.id)).toEqual(['demo-one', 'extra-one']);
  });

  it('目录不存在时返回空结果而非报错', () => {
    expect(load('/nonexistent-dir-a', '/nonexistent-dir-b')).toEqual({ scenarios: [], errors: [] });
  });

  it('非法 JSON 只影响该文件并给出文件名', () => {
    const { builtIn, user } = makeDirs();
    writeFileSync(join(builtIn, 'bad.json'), '{oops');
    writeFileSync(join(builtIn, 'good.json'), JSON.stringify(VALID));
    const result = load(builtIn, user, ['run-query-step']);
    expect(result.scenarios.map((s) => s.id)).toEqual(['demo-one']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.file).toContain('bad.json');
    expect(result.errors[0]!.message).toContain('JSON');
  });

  it('结构非法（缺字段）给出可读的字段级错误', () => {
    const { builtIn, user } = makeDirs();
    writeFileSync(join(builtIn, 'incomplete.json'), JSON.stringify({ id: 'x', title: '无步骤' }));
    const result = load(builtIn, user, ['run-query-step']);
    expect(result.scenarios).toEqual([]);
    expect(result.errors[0]!.message).toContain('goal');
    expect(result.errors[0]!.message).toContain('steps');
  });

  it('注解 token 未出现在代码中即拒绝（注解与实际代码一致）', () => {
    const { builtIn, user } = makeDirs();
    const bad = structuredClone(VALID);
    bad.steps[0]!.annotations[0]!.token = 'sdk.stream(';
    writeFileSync(join(builtIn, 'bad-annotation.json'), JSON.stringify(bad));
    const result = load(builtIn, user, ['run-query-step']);
    expect(result.scenarios).toEqual([]);
    expect(result.errors[0]!.message).toContain('sdk.stream(');
    expect(result.errors[0]!.message).toContain('未出现在代码');
  });

  it('引用未注册模块即拒绝并列出可用模块', () => {
    const { builtIn, user } = makeDirs();
    writeFileSync(join(builtIn, 'bad-module.json'), JSON.stringify(VALID));
    const result = load(builtIn, user, ['run-hook-step']);
    expect(result.scenarios).toEqual([]);
    expect(result.errors[0]!.message).toContain('run-query-step');
    expect(result.errors[0]!.message).toContain('run-hook-step');
  });

  it('步骤 id 场景内重复即拒绝', () => {
    const { builtIn, user } = makeDirs();
    const bad = structuredClone(VALID);
    bad.steps.push({ ...bad.steps[0]! });
    writeFileSync(join(builtIn, 'dup-step.json'), JSON.stringify(bad));
    const result = load(builtIn, user, ['run-query-step']);
    expect(result.scenarios).toEqual([]);
    expect(result.errors[0]!.message).toContain('重复');
  });

  it('用户目录同 id 覆盖内置定义并记录提示', () => {
    const { builtIn, user } = makeDirs();
    writeFileSync(join(builtIn, 'demo-one.json'), JSON.stringify(VALID));
    writeFileSync(join(user, 'demo-one.json'), JSON.stringify({ ...VALID, title: '用户改写版' }));
    const result = load(builtIn, user, ['run-query-step']);
    expect(result.scenarios).toHaveLength(1);
    expect(result.scenarios[0]!.title).toBe('用户改写版');
    expect(result.errors[0]!.message).toContain('覆盖');
  });
});