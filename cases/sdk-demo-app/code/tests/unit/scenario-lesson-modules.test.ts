import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Options,
  Query,
  SDKControlInterruptResponse,
  SDKMessage,
} from '@qoder-ai/qoder-agent-sdk';
import { MessageTap } from '../../src/main/sdk/message-tap';
import { PermissionDecisionChannel } from '../../src/main/sdk/permissions';
import { SessionExecutor, type QueryFactory } from '../../src/main/sdk/session-executor';
import type { SessionManager } from '../../src/main/sdk/session-manager';
import { stepModuleRegistry, type StepContext } from '../../src/main/sdk/scenario/step-modules';
import type { ScenarioDefinition } from '../../src/shared/scenario';
import '../../src/main/sdk/scenario/modules';

const PAT = 'pat_fixture_token';

function message(msg: Partial<SDKMessage> & { type: string }): SDKMessage {
  return {
    uuid: 'u-1',
    session_id: 's-1',
    parent_tool_use_id: null,
    ...msg,
  } as SDKMessage;
}

const initMsg = (): SDKMessage => message({ type: 'system', subtype: 'init' });
const resultMsg = (): SDKMessage =>
  message({ type: 'result', subtype: 'success', result: 'ok', is_error: false, duration_ms: 1 });
const assistantMsg = (text: string): SDKMessage =>
  message({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
const textDeltaMsg = (text: string, index = 0): SDKMessage =>
  message({
    type: 'stream_event',
    event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } },
  });

function scriptedQuery(messages: SDKMessage[], error?: Error): Query {
  const gen = async function* (): AsyncGenerator<SDKMessage, void> {
    yield* messages;
    if (error) throw error;
  };
  const q = gen() as Query;
  q.interrupt = async (): Promise<SDKControlInterruptResponse | undefined> => undefined;
  q.setModel = vi.fn(async () => undefined);
  q.setGoal = vi.fn(async () => null);
  q.rewind = vi.fn(async () => ({
    status: 'success' as const,
    targetUserMessageId: 'u-1',
    scope: 'conversation' as const,
    removedMessageIds: ['a-1'],
  }));
  return q;
}

interface FactoryRecorder {
  options: Options[];
  script: () => { messages: SDKMessage[]; error?: Error };
}

function makeFactory(r: FactoryRecorder): QueryFactory {
  return ({ options }) => {
    r.options.push(options);
    const { messages, error } = r.script();
    return scriptedQuery(messages, error);
  };
}

const tmpDirs: string[] = [];

interface Harness {
  ctx: StepContext;
  tap: MessageTap;
  lines: string[];
  recorder: FactoryRecorder;
  executor: SessionExecutor;
  permission: PermissionDecisionChannel;
  scenarios: () => unknown[];
}

function scenarioDef(): ScenarioDefinition {
  return {
    id: 'lesson-test',
    title: '课程模块测试',
    goal: '验证课程步骤模块',
    apis: ['query()'],
    steps: [
      {
        id: 'step-1',
        title: '第一步',
        narration: '讲解',
        module: 'run-query-step',
        params: {},
        code: 'query();',
        annotations: [],
      },
    ],
  };
}

function fixtureAuth() {
  return { type: 'accessToken' as const, accessToken: PAT };
}

function setup(
  overrides: {
    sessions?: Partial<SessionManager>;
    daemon?: unknown;
    resume?: string;
    stepParams?: Record<string, unknown>;
    script?: () => { messages: SDKMessage[]; error?: Error };
    createQuery?: QueryFactory;
  } = {},
): Harness {
  const base = mkdtempSync(join(tmpdir(), 'lesson-modules-'));
  tmpDirs.push(base);
  const lines: string[] = [];
  const tap = new MessageTap({
    logDir: join(base, 'logs'),
    batchIntervalMs: 0,
    writeLine: (_file, line) => lines.push(line),
  });
  const recorder: FactoryRecorder = {
    options: [],
    script: overrides.script ?? (() => ({ messages: [initMsg(), assistantMsg('ok'), resultMsg()] })),
  };
  const executor = new SessionExecutor(makeFactory(recorder));
  const permission = new PermissionDecisionChannel();
  const sessions = overrides.sessions as SessionManager;
  const scenario = scenarioDef();
  const step = { ...scenario.steps[0]!, params: overrides.stepParams ?? {} };
  const ctx: StepContext = {
    scenario,
    step,
    sandboxDir: join(base, 'demo-sandbox', scenario.id),
    auth: fixtureAuth(),
    daemon: (overrides.daemon ?? null) as StepContext['daemon'],
    executor,
    permission,
    sessions,
    tap,
    resume: overrides.resume,
    signal: new AbortController().signal,
    createQuery: overrides.createQuery,
  };
  return {
    ctx,
    tap,
    lines,
    recorder,
    executor,
    permission,
    scenarios: () => lines.map((l) => JSON.parse(l)),
  };
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const module = (name: string) => {
  const m = stepModuleRegistry.get(name);
  if (!m) throw new Error(`模块 ${name} 未注册`);
  return m;
};

describe('streaming-step', () => {
  it('统计 text_delta 增量并汇报字符数', async () => {
    const h = setup({
      stepParams: { prompt: '讲一段话' },
      script: () => ({
        messages: [
          initMsg(),
          assistantMsg('开头'),
          textDeltaMsg('你好'),
          textDeltaMsg('世界'),
          textDeltaMsg('！'),
          resultMsg(),
        ],
      }),
    });
    const outcome = await module('streaming-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('3 个文本增量');
    expect(outcome.summary).toContain('5 字符');
  });

  it('非 text_delta 事件不计入统计', async () => {
    const h = setup({
      stepParams: { prompt: '讲一段话' },
      script: () => ({
        messages: [
          initMsg(),
          message({
            type: 'stream_event',
            event: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } },
          }),
          textDeltaMsg('只有我'),
          resultMsg(),
        ],
      }),
    });
    const outcome = await module('streaming-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('1 个文本增量');
  });

  it('查询失败时返回错误', async () => {
    const h = setup({
      stepParams: { prompt: '讲一段话' },
      script: () => ({ messages: [initMsg()], error: new Error('网络断开') }),
    });
    const outcome = await module('streaming-step').run(h.ctx);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain('网络断开');
  });

  it('默认禁用全部内置工具与 MCP 能力（tools: [] + strictMcpConfig + 禁网关工具），模型只做纯文本输出', async () => {
    const h = setup({
      stepParams: { prompt: '讲一段话' },
      script: () => ({
        messages: [initMsg(), assistantMsg('ok'), textDeltaMsg('嗨'), resultMsg()],
      }),
    });
    await module('streaming-step').run(h.ctx);
    const options = h.recorder.options[0]!;
    expect(options.tools).toEqual([]);
    // MCP 能力整体关闭：阻断全局发现 + 禁用网关工具，规避宿主机器上
    // 用户级 MCP servers 被模型当作搜索渠道调用
    expect(options.strictMcpConfig).toBe(true);
    expect(options.mcpServers).toEqual({});
    for (const tool of ['mcp_call', 'mcp_get', 'mcp_list']) {
      expect(options.disallowedTools).toContain(tool);
    }
    // 追加系统提示，预防模型以文本形式「演」工具调用
    const sp = options.systemPrompt;
    expect(sp).toBeTruthy();
    expect(typeof sp === 'object' && 'append' in sp && typeof sp.append === 'string' && sp.append.length > 0).toBe(true);
  });

  it('params.tools 可覆盖为白名单', async () => {
    const h = setup({
      stepParams: { prompt: '讲一段话', tools: ['Read'] },
      script: () => ({
        messages: [initMsg(), assistantMsg('ok'), textDeltaMsg('嗨'), resultMsg()],
      }),
    });
    await module('streaming-step').run(h.ctx);
    expect(h.recorder.options[0]!.tools).toEqual(['Read']);
  });

  it('params.summary 仅作前缀，统计内容始终输出', async () => {
    const h = setup({
      stepParams: { prompt: '讲一段话', summary: '增量统计完成' },
      script: () => ({
        messages: [
          initMsg(),
          textDeltaMsg('你好'),
          textDeltaMsg('世界'),
          resultMsg(),
        ],
      }),
    });
    const outcome = await module('streaming-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('增量统计完成：收到 2 个文本增量');
    expect(outcome.summary).toContain('4 字符');
  });

  it('模型幻觉出的 DSML 标记文本不计入统计，末段预览干净', async () => {
    const tag = (name: string) => `\uFF5C\uFF5CDSML\uFF5C\uFF5C${name}`;
    const h = setup({
      stepParams: { prompt: '讲一段话' },
      script: () => ({
        messages: [
          initMsg(),
          textDeltaMsg(`第一步：它是什么。`),
          textDeltaMsg(`我先看看目录。<${tag(' ')}calls>`),
          textDeltaMsg(`<${tag(' ')}invoke name="Bash">ls</${tag(' ')}invoke></${tag(' ')}calls>`),
          resultMsg(),
        ],
      }),
    });
    const outcome = await module('streaming-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    // deltas 按原生条数统计（教学点），chars 与末段预览按清洗后文本
    expect(outcome.summary).toContain('收到 3 个文本增量');
    expect(outcome.summary).toContain('18 字符');
    expect(outcome.summary).not.toContain('DSML');
    expect(outcome.summary).toContain('末段：「第一步：它是什么。我先看看目录。ls」');
  });
});

describe('tools-permission-step', () => {
  it('自动批准模式：canUseTool 与 mcpServers 进入查询选项', async () => {
    const h = setup({
      stepParams: { prompt: '算一下', mode: 'auto-approve' },
    });
    const outcome = await module('tools-permission-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    const options = h.recorder.options[0]!;
    expect(typeof options.canUseTool).toBe('function');
    expect(options.mcpServers).toHaveProperty('sdk-demo-tools');
    expect(h.permission.getMode()).toBe('auto-approve');
    await expect(
      (options.canUseTool as (t: string, i: unknown, o: unknown) => Promise<{ behavior: string }>)(
        'add_numbers',
        {},
        { signal: new AbortController().signal },
      ),
    ).resolves.toEqual({ behavior: 'allow' });
  });

  it('允许列表模式：白名单生效', async () => {
    const h = setup({
      stepParams: {
        prompt: '算一下',
        mode: 'allowlist',
        allowlist: ['add_numbers'],
      },
    });
    await module('tools-permission-step').run(h.ctx);
    expect(h.permission.getAllowlist()).toEqual(['add_numbers']);
    expect(h.permission.getMode()).toBe('allowlist');
  });

  it('逐次询问模式：脚本化裁决按队列消费（拒绝路径）', async () => {
    const h = setup({
      stepParams: {
        prompt: '算一下',
        mode: 'ask',
        decisions: [{ tool: 'add_numbers', behavior: 'deny', message: '演示拒绝' }],
      },
    });
    const requests: string[] = [];
    h.permission.events.on('request', (r) => requests.push(r.toolName));
    const outcome = await module('tools-permission-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    const decision = await h.permission.canUseTool(
      'add_numbers',
      {},
      { signal: new AbortController().signal, toolUseID: 't-1' },
    );
    expect(decision).toEqual({ behavior: 'deny', message: '演示拒绝' });
    expect(requests).toEqual(['add_numbers']);
  });

  it('非法模式参数直接报错', async () => {
    const h = setup({ stepParams: { prompt: 'x', mode: 'bogus' } });
    await expect(module('tools-permission-step').run(h.ctx)).rejects.toThrow('params.mode');
  });
});

describe('hooks-demo-step', () => {
  it('PreToolUse 钩子写入 options 且拦截事件进 tap，deny 裁决正确', async () => {
    const h = setup({
      stepParams: { prompt: '算一下', decision: 'deny' },
    });
    const outcome = await module('hooks-demo-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    const hooks = h.recorder.options[0]!.hooks!;
    expect(hooks.PreToolUse).toHaveLength(1);
    const matcher = hooks.PreToolUse![0]!;
    expect(matcher.matcher).toBe('*');

    const callback = matcher.hooks[0]!;
    const output = await callback(
      { hook_event_name: 'PreToolUse', tool_name: 'add_numbers', tool_use_id: 't-9', tool_input: {}, session_id: 's-1', transcript_path: '/tmp/x.jsonl', cwd: '/tmp' },
      't-9',
      { signal: new AbortController().signal },
    );
    const specific = (output as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput;
    expect(specific.permissionDecision).toBe('deny');

    h.tap.flush();
    const entries = h.scenarios() as Array<{ api: string; stepId: string; raw: Record<string, unknown> }>;
    const hookEntries = entries.filter((e) => e.api === 'options.hooks.PreToolUse');
    expect(hookEntries.length).toBeGreaterThan(0);
    expect(hookEntries[0]!.raw.toolName).toBe('add_numbers');
  });

  it('allow 裁决放行', async () => {
    const h = setup({
      stepParams: { prompt: '算一下', decision: 'allow' },
    });
    const outcome = await module('hooks-demo-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    const callback = h.recorder.options[0]!.hooks!.PreToolUse![0]!.hooks[0]!;
    const output = await callback(
      { hook_event_name: 'PreToolUse', tool_name: 'echo', tool_use_id: 't-9', tool_input: {}, session_id: 's-1', transcript_path: '/tmp/x.jsonl', cwd: '/tmp' },
      't-9',
      { signal: new AbortController().signal },
    );
    expect(
      (output as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision,
    ).toBe('allow');
  });
});

describe('mcp-calculator-step', () => {
  it('sdk-calculator 挂进 mcpServers，审批自动批准', async () => {
    const h = setup({
      stepParams: { prompt: '用计算器算一下' },
    });
    const outcome = await module('mcp-calculator-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(h.recorder.options[0]!.mcpServers).toHaveProperty('sdk-calculator');
    expect(h.permission.getMode()).toBe('auto-approve');
  });
});

describe('session-apis-step', () => {
  const stubSessions = () =>
    ({
      list: vi.fn(async () => [
        { sessionId: 'a', summary: '第一会话' },
        { sessionId: 'b', summary: '第二会话' },
      ]),
      history: vi.fn(async () => [
        { type: 'user', uuid: 'u-1' },
        { type: 'assistant', uuid: 'a-1' },
        { type: 'assistant', uuid: 'a-2' },
      ]),
      fork: vi.fn(async () => ({ sessionId: 'forked-1' })),
      remove: vi.fn(),
      info: vi.fn(),
    }) as unknown as SessionManager;

  it('list：枚举会话并汇报数量', async () => {
    const h = setup({ stepParams: { op: 'list' }, sessions: stubSessions() });
    const outcome = await module('session-apis-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('2 个会话');
    expect(outcome.summary).toContain('第一会话');
  });

  it('history：统计消息类型分布', async () => {
    const h = setup({
      stepParams: { op: 'history' },
      sessions: stubSessions(),
      resume: 's-1',
    });
    const outcome = await module('session-apis-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('3 条消息');
    expect(outcome.summary).toContain('user×1');
    expect(outcome.summary).toContain('assistant×2');
  });

  it('history 无会话 id 时报错', async () => {
    const h = setup({ stepParams: { op: 'history' }, sessions: stubSessions() });
    await expect(module('session-apis-step').run(h.ctx)).rejects.toThrow('需要会话 id');
  });

  it('fork + 续问：resume 指向 fork 出的新会话', async () => {
    const h = setup({
      stepParams: {
        op: 'fork',
        forkTitle: '演示分支',
        continuePrompt: '复述主题',
      },
      sessions: stubSessions(),
      resume: 's-origin',
    });
    const outcome = await module('session-apis-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(h.recorder.options[0]!.resume).toBe('forked-1');
    expect(outcome.summary).toContain('forked-1'.slice(0, 8));
  });

  it('rewind：经多轮控制会话回退到第一条 user 消息，结果进摘要与 tap', async () => {
    const h = setup({
      stepParams: { op: 'rewind' },
      sessions: stubSessions(),
      resume: 's-1',
    });
    const outcome = await module('session-apis-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('success');
    expect(outcome.summary).toContain('移除 1 条消息');
    // 控制会话查询 resume 目标会话（而非上一查询实例）
    expect(h.recorder.options.at(-1)!.resume).toBe('s-1');
    h.tap.flush();
    const entries = h.scenarios() as Array<{ api: string; raw: Record<string, unknown> }>;
    const rewindEntries = entries.filter((e) => e.api === 'query.rewind()');
    expect(rewindEntries).toHaveLength(1);
    expect(rewindEntries[0]!.raw.targetUserMessageId).toBe('u-1');
  });
});

describe('byok-step', () => {
  const daemonStub = () => ({
    getModels: vi.fn(async () => [
      { value: 'qoder-pro', displayName: 'Qoder Pro', isDefault: true, source: 'system' },
      { value: 'gpt-4o-mini', displayName: 'GPT-4o mini', source: 'user' },
    ]),
    getByokConfig: vi.fn(async () => [
      { key: 'openai', display_name: 'OpenAI', connection_mode: 'server_proxy', api_key_url: 'https://x' },
      { key: 'deepseek', display_name: 'DeepSeek', connection_mode: 'client_direct', api_key_url: 'https://y' },
    ]),
    validateByokModel: vi.fn(async () => false),
  });

  it('models：汇报总数与默认模型', async () => {
    const h = setup({ stepParams: { op: 'models' }, daemon: daemonStub() });
    const outcome = await module('byok-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('2 个模型');
    expect(outcome.summary).toContain('Qoder Pro');
    expect(outcome.summary).toContain('BYOK/组织模型 1 个');
  });

  it('providers：列出提供商目录', async () => {
    const h = setup({ stepParams: { op: 'providers' }, daemon: daemonStub() });
    const outcome = await module('byok-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('2 家');
    expect(outcome.summary).toContain('openai');
    expect(outcome.summary).toContain('deepseek');
  });

  it('validate：api_key 不进入摘要与检查器', async () => {
    const h = setup({
      stepParams: { op: 'validate', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-secret-demo' },
      daemon: daemonStub(),
    });
    const outcome = await module('byok-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('未通过');
    expect(outcome.summary).not.toContain('sk-secret-demo');
    h.tap.flush();
    for (const line of h.lines) {
      expect(line).not.toContain('sk-secret-demo');
    }
  });

  it('daemon 未就绪时明确报错', async () => {
    const h = setup({ stepParams: { op: 'models' }, daemon: null });
    await expect(module('byok-step').run(h.ctx)).rejects.toThrow('daemon 未就绪');
  });
});

describe('control-interrupt-step', () => {
  it('setModel：经多轮控制会话调用并自动选模型', async () => {
    const h = setup({
      stepParams: { op: 'setModel' },
      resume: 's-1',
      daemon: {
        getModels: vi.fn(async () => [
          { value: 'model-a', displayName: 'A', isDefault: true },
          { value: 'model-b', displayName: 'B' },
        ]),
      },
    });
    const outcome = await module('control-interrupt-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain("setModel('model-b')");
    const q = h.executor.getQuery()!;
    expect((q.setModel as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith('model-b');
  });

  it('setModel 无会话 id 时报错', async () => {
    const h = setup({ stepParams: { op: 'setModel', model: 'm' } });
    const outcome = await module('control-interrupt-step').run(h.ctx);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain('无会话可换模型');
  });

  it('interrupt：afterMs 后打断长查询，状态 interrupted', async () => {
    const h = setup({
      stepParams: { op: 'interrupt', prompt: '输出 100 个数', afterMs: 40 },
    });
    // 长查询脚本：直到宿主 abort 才停
    const gen = async function* (signal: AbortSignal): AsyncGenerator<SDKMessage, void> {
      yield initMsg();
      while (!signal.aborted) {
        yield assistantMsg('数');
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const factory: QueryFactory = ({ options }) => {
      h.recorder.options.push(options);
      const q = gen(options.abortController!.signal) as Query;
      q.interrupt = async (): Promise<SDKControlInterruptResponse | undefined> => undefined;
      return q;
    };
    h.executor = new SessionExecutor(factory);
    h.ctx.executor = h.executor;
    const outcome = await module('control-interrupt-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('interrupt() 打断');
    expect(h.executor.status).toBe('interrupted');
  });

  it('abortController：直连工厂注入，abort 后消息流终止并汇报条数', async () => {
    const captured: Options[] = [];
    const gen = async function* (signal: AbortSignal): AsyncGenerator<SDKMessage, void> {
      yield initMsg();
      while (!signal.aborted) {
        yield assistantMsg('数');
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const factory: QueryFactory = ({ options }) => {
      captured.push(options);
      const q = gen(options.abortController!.signal) as Query;
      return q;
    };
    const h = setup({
      stepParams: { op: 'abortController', prompt: '输出 100 个数', afterMs: 40 },
      createQuery: factory,
    });
    const outcome = await module('control-interrupt-step').run(h.ctx);
    expect(outcome.ok).toBe(true);
    expect(outcome.summary).toContain('abortController.abort()');
    expect(captured[0]!.abortController!.signal.aborted).toBe(true);
  });
});
