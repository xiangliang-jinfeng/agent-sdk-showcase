import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Options,
  Query,
  SDKControlInterruptResponse,
  SDKMessage,
} from '@qoder-ai/qoder-agent-sdk';
import { MessageTap, type InspectorEntry } from '../../src/main/sdk/message-tap';
import { SessionExecutor, type QueryFactory } from '../../src/main/sdk/session-executor';
import type { SessionManager } from '../../src/main/sdk/session-manager';
import { registerStepModule, type StepContext } from '../../src/main/sdk/scenario/step-modules';
import { ScenarioRunner } from '../../src/main/sdk/scenario/scenario-runner';
import type { ScenarioDefinition } from '../../src/shared/scenario';
import '../../src/main/sdk/scenario/modules/run-query-step';

const PAT = 'pat_fixture_token';

function message(msg: Partial<SDKMessage> & { type: string }): SDKMessage {
  return {
    uuid: 'u-1',
    session_id: 's-1',
    parent_tool_use_id: null,
    ...msg,
  } as SDKMessage;
}

function initMsg(): SDKMessage {
  return message({ type: 'system', subtype: 'init' });
}

function assistantMsg(text: string): SDKMessage {
  return message({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });
}

function resultMsg(): SDKMessage {
  return message({ type: 'result', subtype: 'success', result: 'ok', is_error: false, duration_ms: 1 });
}

/** 可编程 QueryFactory：每次调用从脚本取消息；脚本耗尽后完成，可注入错误。 */
function makeFactory(
  script: () => { messages: SDKMessage[]; error?: Error },
  capturedOptions: Options[],
  goalBudgets: (number | null | undefined)[] = [],
): QueryFactory {
  return ({ options }) => {
    capturedOptions.push(options);
    const { messages, error } = script();
    const gen = async function* (): AsyncGenerator<SDKMessage, void> {
      yield* messages;
      if (error) throw error;
    };
    const q = gen() as Query;
    q.interrupt = async (): Promise<SDKControlInterruptResponse | undefined> => undefined;
    q.setGoal = async (params?: { creditsBudget?: number | null }): Promise<null> => {
      goalBudgets.push(params?.creditsBudget);
      return null;
    };
    return q;
  };
}

function scenario(overrides: Partial<ScenarioDefinition> = {}): ScenarioDefinition {
  return {
    id: 'demo-run',
    title: '执行器测试',
    goal: '验证执行器',
    apis: ['query()'],
    steps: [
      {
        id: 'step-1',
        title: '第一步',
        narration: '讲解',
        module: 'run-query-step',
        params: { prompt: '你好' },
        code: 'sdk.query({ prompt });',
        annotations: [],
      },
      {
        id: 'step-2',
        title: '第二步',
        narration: '讲解二',
        module: 'run-query-step',
        params: { prompt: '继续' },
        code: 'sdk.query({ prompt });',
        annotations: [],
      },
    ],
    ...overrides,
  };
}

function fixtureAuth() {
  return { type: 'accessToken' as const, accessToken: PAT };
}

const stubSessions = {
  list: vi.fn(),
  info: vi.fn(),
  fork: vi.fn(),
  history: vi.fn(),
  remove: vi.fn(),
  resumeOptions: vi.fn(),
  rewind: vi.fn(),
} as unknown as SessionManager;

interface Harness {
  runner: ScenarioRunner;
  tap: MessageTap;
  entries: () => InspectorEntry[];
  capturedOptions: Options[];
  goalBudgets: (number | null | undefined)[];
  sandboxRoot: string;
  script: { current: () => { messages: SDKMessage[]; error?: Error } };
  createExecutor: ReturnType<typeof vi.fn>;
}

const tmpDirs: string[] = [];

function setup(overrides: { autoDelay?: number; playback?: 'manual' | 'auto' } = {}): Harness {
  const base = mkdtempSync(join(tmpdir(), 'scenario-runner-'));
  tmpDirs.push(base);
  const sandboxRoot = join(base, 'demo-sandbox');
  const logDir = join(base, 'logs');
  const lines: string[] = [];
  const tap = new MessageTap({
    logDir,
    batchIntervalMs: 0,
    writeLine: (_file, line) => lines.push(line),
  });
  const capturedOptions: Options[] = [];
  const goalBudgets: (number | null | undefined)[] = [];
  const script = { current: () => ({ messages: [initMsg(), assistantMsg('你好'), resultMsg()] }) };
  const createExecutor = vi.fn(
    () => new SessionExecutor(makeFactory(() => script.current(), capturedOptions, goalBudgets)),
  );
  const runner = new ScenarioRunner({
    sandboxRoot,
    tap,
    sessions: stubSessions,
    getDaemon: () => null,
    autoAdvanceDelayMs: overrides.autoDelay ?? 1500,
    createExecutor,
  });
  return {
    runner,
    tap,
    entries: () => lines.map((l) => JSON.parse(l) as InspectorEntry),
    capturedOptions,
    goalBudgets,
    sandboxRoot,
    script,
    createExecutor,
  };
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('ScenarioRunner 执行', () => {
  it('手动模式逐步推进：开始即执行第一步，之后每步成功后才可触发下一步', async () => {
    const h = setup();
    h.runner.start(scenario(), { auth: fixtureAuth() });
    expect(h.createExecutor).toHaveBeenCalledTimes(1);

    // 开始即执行第一步（手动模式只控制步间是否自动推进）
    await vi.waitFor(() => expect(h.runner.getState().steps[0]!.status).toBe('success'));
    expect(h.runner.getState().steps[1]!.status).toBe('pending');
    expect(h.runner.phase).toBe('running');

    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'));
    expect(h.runner.getState().steps.map((s) => s.status)).toEqual(['success', 'success']);
    expect(h.runner.getState().steps[1]!.summary).toBe('查询完成');
  });

  it('自动播放：步间停顿后顺序执行至结束', async () => {
    const h = setup({ autoDelay: 10 });
    h.runner.start(scenario(), { auth: fixtureAuth(), playback: 'auto' });
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'), { timeout: 3000 });
    expect(h.runner.getState().steps.map((s) => s.status)).toEqual(['success', 'success']);
  });

  it('沙箱 cwd、步骤级 maxTurns 透传进查询选项，预算经 Goal API 应用', async () => {
    const h = setup();
    const def = scenario({ steps: [scenario().steps[0]!] });
    def.steps[0]!.maxTurns = 4;
    def.steps[0]!.maxBudgetUsd = 0.5;
    h.runner.start(def, { auth: fixtureAuth() });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'));

    expect(h.capturedOptions[0]).toMatchObject({
      maxTurns: 4,
      cwd: join(h.sandboxRoot, 'demo-run'),
    });
    expect(h.goalBudgets).toEqual([0.5]);
    expect(existsSync(join(h.sandboxRoot, 'demo-run'))).toBe(true);
  });

  it('CLI 不支持 goal_v1 时声明了预算的步骤明确失败', async () => {
    const h = setup();
    const def = scenario({ steps: [scenario().steps[0]!] });
    def.steps[0]!.maxBudgetUsd = 1;
    // 用无 setGoal 的查询替换工厂
    const bareFactory: QueryFactory = ({ options }) => {
      h.capturedOptions.push(options);
      const gen = async function* (): AsyncGenerator<SDKMessage, void> {
        yield initMsg();
        yield resultMsg();
      };
      const q = gen() as Query;
      q.interrupt = async (): Promise<SDKControlInterruptResponse | undefined> => undefined;
      return q;
    };
    h.createExecutor.mockImplementation(() => new SessionExecutor(bareFactory));

    h.runner.start(def, { auth: fixtureAuth() });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('paused'));
    expect(h.runner.getState().steps[0]!.error).toContain('goal_v1');
  });

  it('后续步骤自动续接上一步捕获的会话 id', async () => {
    const h = setup();
    h.script.current = () => ({
      messages: [
        message({ type: 'system', subtype: 'init', session_id: 's-42' }),
        assistantMsg('x'),
        resultMsg(),
      ].map((m) => ({ ...m, session_id: 's-42' })),
    });
    h.runner.start(scenario(), { auth: fixtureAuth(), playback: 'auto' });
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'), { timeout: 3000 });
    expect(h.capturedOptions[1]!.resume).toBe('s-42');
  });

  it('消息以场景 scope 与步骤 stepId 进入 tap（检查器关联）', async () => {
    const h = setup();
    h.runner.start(scenario(), { auth: fixtureAuth(), playback: 'auto' });
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'), { timeout: 3000 });
    h.tap.flush();

    const entries = h.entries();
    const lifecycle = entries.filter(
      (e) =>
        e.kind === 'lifecycle' &&
        e.raw &&
        typeof e.raw === 'object' &&
        'stepId' in (e.raw as Record<string, unknown>),
    );
    expect(lifecycle.map((e) => `${e.stepId}:${(e.raw as { status: string }).status}`)).toEqual([
      'step-1:running',
      'step-1:success',
      'step-2:running',
      'step-2:success',
    ]);
    const messages = entries.filter((e) => e.kind === 'message' && e.direction === 'in');
    expect(messages.length).toBeGreaterThan(0);
    for (const entry of messages) {
      expect(entry.scope).toBe('demo-run');
      expect(['step-1', 'step-2']).toContain(entry.stepId);
    }
  });
});

describe('ScenarioRunner 失败与恢复', () => {
  it('步骤失败即暂停并报错，重试成功后完成', async () => {
    const h = setup();
    let attempt = 0;
    h.script.current = () => {
      attempt += 1;
      return attempt === 1
        ? { messages: [initMsg()], error: new Error('第一次失败') }
        : { messages: [initMsg(), assistantMsg('ok'), resultMsg()] };
    };
    const errors: string[] = [];
    h.runner.on('error', (e) => errors.push(e));

    h.runner.start(scenario({ steps: [scenario().steps[0]!] }), { auth: fixtureAuth() });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('paused'));
    expect(h.runner.getState().steps[0]!.status).toBe('failure');
    expect(h.runner.getState().steps[0]!.error).toContain('第一次失败');
    // 执行器错误 + 步骤失败各通知一次
    expect(errors).toHaveLength(2);
    expect(errors[1]).toContain('第一次失败');

    h.runner.retry();
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'));
    expect(h.runner.getState().steps[0]!.status).toBe('success');
  });

  it('失败后跳过当前步骤，可继续推进后续步骤', async () => {
    const h = setup();
    h.script.current = () => ({ messages: [], error: new Error('总失败') });
    const def = scenario();
    h.runner.start(def, { auth: fixtureAuth() });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('paused'));

    h.runner.skip();
    expect(h.runner.getState().steps[0]!.status).toBe('skipped');
    expect(h.runner.phase).toBe('running');

    // 后续步骤恢复正常脚本
    h.script.current = () => ({ messages: [initMsg(), assistantMsg('ok'), resultMsg()] });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'));
    expect(h.runner.getState().steps.map((s) => s.status)).toEqual(['skipped', 'success']);
  });

  it('stop 中止运行并回到 idle', async () => {
    const h = setup();
    h.runner.start(scenario(), { auth: fixtureAuth() });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.getState().steps[0]!.status).toBe('running'));
    h.runner.stop();
    expect(h.runner.phase).toBe('idle');
    expect(h.runner.getState().steps).toEqual([]);
  });
});

describe('ScenarioRunner 隔离性', () => {
  it('每次运行新建专属执行器与权限通道（默认逐次询问，比工作台更严格）', async () => {
    const h = setup();
    const modes: string[] = [];
    const resumes: (string | undefined)[] = [];
    registerStepModule('test-inspect-step', {
      api: 'test',
      run: async (ctx: StepContext) => {
        modes.push(ctx.permission.getMode());
        resumes.push(ctx.resume);
        return { ok: true, summary: 'inspected' };
      },
    });
    const def = scenario({ steps: [scenario().steps[0]!] });
    def.steps[0]!.module = 'test-inspect-step';

    h.runner.start(def, { auth: fixtureAuth() });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'));
    expect(modes).toEqual(['ask']);
    expect(resumes).toEqual([undefined]);

    // 第二次运行：全新的执行器与权限通道（lastSessionId 不残留）
    h.runner.start(def, { auth: fixtureAuth() });
    h.runner.next();
    await vi.waitFor(() => expect(h.runner.phase).toBe('done'));
    expect(h.createExecutor).toHaveBeenCalledTimes(2);
    expect(modes).toEqual(['ask', 'ask']);
    expect(resumes).toEqual([undefined, undefined]);
  });
});