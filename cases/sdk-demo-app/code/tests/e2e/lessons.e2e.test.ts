/**
 * 八课端到端套件：真实 startDaemon（qodercliAuth 借用本机 CLI 登录态）+ 真实查询，
 * 走应用真实的 ScenarioLoader / ScenarioRunner / 步骤模块 / MessageTap 全链路。
 * 运行前置：本机 qodercli 已登录（`qodercli status` 可见账号），否则查询无凭据可用。
 * 独立于 `npm test`（unit 套件不触发）；运行：`npm run test:e2e`。
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  qodercliAuth,
  shutdownDaemon,
  startDaemon,
  type Daemon,
} from '@qoder-ai/qoder-agent-sdk';
import { MessageTap, type InspectorEntry } from '../../src/main/sdk/message-tap';
import { SessionManager } from '../../src/main/sdk/session-manager';
// 导入即注册全部内置步骤模块
import '../../src/main/sdk/scenario/modules';
import { listStepModuleNames } from '../../src/main/sdk/scenario/step-modules';
import { ScenarioLoader } from '../../src/main/sdk/scenario/scenario-loader';
import { ScenarioRunner } from '../../src/main/sdk/scenario/scenario-runner';
import type { ScenarioDefinition } from '../../src/shared/scenario';

const scenariosDir = join(__dirname, '..', '..', 'scenarios');

const tmpDirs: string[] = [];

let daemon: Daemon;

beforeAll(async () => {
  daemon = await startDaemon({
    auth: qodercliAuth(),
    initializeTimeoutMs: 30_000,
    stderr: (data) => console.log('[e2e][daemon]', data.trimEnd()),
  });
}, 180_000);

afterAll(async () => {
  await daemon.stop().catch(() => undefined);
  await shutdownDaemon().catch(() => undefined);
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface LessonRun {
  base: string;
  scenario: ScenarioDefinition;
  runner: ScenarioRunner;
  entries: () => InspectorEntry[];
}

function prepare(id: string): LessonRun {
  const base = mkdtempSync(join(tmpdir(), 'sdk-lesson-e2e-'));
  tmpDirs.push(base);
  const lines: string[] = [];
  const tap = new MessageTap({
    logDir: join(base, 'logs'),
    batchIntervalMs: 0,
    writeLine: (_file, line) => lines.push(line),
  });
  const runner = new ScenarioRunner({
    sandboxRoot: join(base, 'sandbox'),
    tap,
    sessions: new SessionManager(),
    getDaemon: () => daemon,
    autoAdvanceDelayMs: 100,
  });
  const loaded = new ScenarioLoader({
    builtInDir: scenariosDir,
    userDir: null,
    knownModules: listStepModuleNames(),
  }).load();
  expect(loaded.errors).toEqual([]);
  const scenario = loaded.scenarios.find((s) => s.id === id);
  expect(scenario, `场景 ${id} 应可加载`).toBeDefined();
  return {
    base,
    scenario: scenario!,
    runner,
    entries: () => {
      tap.flush();
      return lines.map((l) => JSON.parse(l) as InspectorEntry);
    },
  };
}

async function runToCompletion(run: LessonRun): Promise<void> {
  run.runner.start(run.scenario, { auth: qodercliAuth(), playback: 'auto' });
  const deadline = Date.now() + 240_000;
  while (run.runner.phase !== 'done' && run.runner.phase !== 'paused') {
    if (Date.now() > deadline) {
      throw new Error(`场景 ${run.scenario.id} 在 240s 内未结束（phase=${run.runner.phase}）`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const state = run.runner.getState();
  const failed = state.steps.filter((s) => s.status !== 'success');
  expect(
    run.runner.phase,
    `场景 ${run.scenario.id} 应执行完成，失败步骤：${failed.map((s) => `${s.stepId}(${s.status}): ${s.error ?? ''}`).join('；')}`,
  ).toBe('done');
  expect(state.steps.map((s) => s.status)).toEqual(
    state.steps.map(() => 'success'),
  );
}

describe('八课端到端（真实凭据 · qodercliAuth）', () => {
  it('1. quick-start：首次查询 + resume 续接', async () => {
    const run = prepare('quick-start');
    await runToCompletion(run);
    const state = run.runner.getState();
    expect(state.steps[1]!.summary).toContain('续接');
    const messages = run
      .entries()
      .filter((e) => e.kind === 'message' && e.direction === 'in' && e.scope === 'quick-start');
    expect(messages.length).toBeGreaterThan(0);
    // 两步骤各自有消息（stepId 覆盖两个步骤）
    expect(new Set(messages.map((m) => m.stepId))).toEqual(
      new Set(['first-query', 'follow-up']),
    );
  });

  it('2. streaming：text_delta 流式增量统计', async () => {
    const run = prepare('streaming');
    await runToCompletion(run);
    const state = run.runner.getState();
    // 统计是步骤的教学目标：summary 前缀保留场景文案，统计内容随其后
    expect(state.steps[0]!.summary).toContain('首次流式查询完成');
    expect(state.steps[0]!.summary).toContain('个文本增量');
    expect(state.steps[1]!.summary).toContain('增量统计完成');
    expect(state.steps[1]!.summary).toContain('个文本增量');
    // 检查器应采集到 stream_event（text_delta）消息
    const entries = run.entries();
    const deltas = entries.filter(
      (e) => e.type === 'stream_event' && JSON.stringify(e.raw).includes('text_delta'),
    );
    expect(deltas.length).toBeGreaterThan(0);
  });

  it('3. tools-permissions：三模式四步（自动批准/白名单/询问拒绝/询问放行）', async () => {
    const run = prepare('tools-permissions');
    await runToCompletion(run);
    const state = run.runner.getState();
    expect(state.steps[2]!.summary).toContain('拒绝');
    expect(state.steps[3]!.summary).toContain('批准');
    // 权限请求应进入检查器（canUseTool 条目）
    const approvalEntries = run.entries().filter((e) => e.api === 'canUseTool');
    expect(approvalEntries.length).toBeGreaterThan(0);
  });

  it('4. hooks：PreToolUse 拦截拒绝与放行', async () => {
    const run = prepare('hooks');
    await runToCompletion(run);
    const hookEntries = run.entries().filter(
      (e) => e.api === 'options.hooks.PreToolUse' && e.kind === 'message',
    );
    expect(hookEntries.length).toBeGreaterThan(0);
    const decisions = new Set(
      hookEntries.map((e) =>
        e.raw && typeof e.raw === 'object'
          ? ((e.raw as { decision?: string }).decision ?? '')
          : '',
      ),
    );
    expect(decisions).toEqual(new Set(['deny', 'allow']));
  });

  it('5. mcp：进程内计算器 add/multiply 工具调用', async () => {
    const run = prepare('mcp');
    await runToCompletion(run);
    const state = run.runner.getState();
    expect(state.steps[0]!.summary).toBe('add 工具调用成功');
    expect(state.steps[1]!.summary).toBe('multiply 工具调用成功');
    // tool_use 往返：检查器可见带 mcp__sdk-calculator__ 前缀的工具调用
    const entries = run.entries();
    const toolUses = entries.filter((e) => JSON.stringify(e.raw).includes('mcp__sdk-calculator__'));
    expect(toolUses.length).toBeGreaterThan(0);
  });

  it('6. session-management：建立/枚举/历史/fork 续问/rewind 五步', async () => {
    const run = prepare('session-management');
    await runToCompletion(run);
    const state = run.runner.getState();
    expect(state.steps.map((s) => s.summary)).toEqual([
      '会话已建立并记住主题',
      '会话枚举完成',
      '会话历史读取完成',
      'fork 分支续问成功',
      '会话回退完成',
    ]);
  });

  it('7. byok：模型目录 / 提供商目录 / 校验（api_key 绝不入日志）', async () => {
    const run = prepare('byok');
    await runToCompletion(run);
    const state = run.runner.getState();
    expect(state.steps[0]!.summary).toBe('模型目录读取完成');
    expect(state.steps[1]!.summary).toBe('BYOK 提供商目录读取完成');
    expect(state.steps[2]!.summary).toContain('校验调用完成');
    // 安全红线：占位 api_key 不得出现在检查器任何一条记录里
    const rawLines = run.entries().map((e) => JSON.stringify(e));
    expect(rawLines.join('\n')).not.toContain('sk-demo-placeholder');
    const providersLine = run.entries().find(
      (e) => e.api === 'daemon.getByokConfig()',
    );
    expect(providersLine).toBeDefined();
  });

  it('8. control-interrupt：建立会话/setModel/interrupt/abortController 四步', async () => {
    const run = prepare('control-interrupt');
    await runToCompletion(run);
    const summaries = run.runner.getState().steps.map((s) => s.summary ?? '').join(' ');
    expect(summaries).toMatch(/setModel/);
    expect(summaries).toMatch(/打断|interrupt/);
    expect(summaries).toMatch(/停止/);
    // 沙箱 cwd 隔离：场景专属目录确已建立
    expect(existsSync(join(run.base, 'sandbox', 'control-interrupt'))).toBe(true);
  });
});
