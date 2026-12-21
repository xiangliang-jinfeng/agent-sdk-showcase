import { describe, expect, it } from 'vitest';
import type { SDKMessage } from '@qoder-ai/qoder-agent-sdk';
import { TranscriptAggregator } from '../../src/shared/transcript';
import type { TranscriptItem } from '../../src/shared/transcript';

const sysInit = {
  type: 'system',
  subtype: 'init',
  qodercli_version: '1.0.0',
} as unknown as SDKMessage;

const status = (s: string) =>
  ({ type: 'system', subtype: 'status', status: s }) as unknown as SDKMessage;

const userText = (text: string) =>
  ({ type: 'user', message: { content: [{ type: 'text', text }] } }) as unknown as SDKMessage;

const userToolResult = (toolUseId: string, content: unknown, isError = false) =>
  ({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: isError }] },
  }) as unknown as SDKMessage;

const streamDelta = (text: string, index = 0) =>
  ({
    type: 'stream_event',
    event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } },
  }) as unknown as SDKMessage;

const assistantText = (text: string, aborted = false) =>
  ({
    type: 'assistant',
    aborted,
    message: { content: [{ type: 'text', text }] },
  }) as unknown as SDKMessage;

const assistantToolUse = (id: string, name: string, input: unknown) =>
  ({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] },
  }) as unknown as SDKMessage;

const toolProgress = (tool_use_id: string, tool_name: string, elapsed_time_seconds?: number) =>
  ({ type: 'tool_progress', tool_use_id, tool_name, elapsed_time_seconds }) as unknown as SDKMessage;

const resultSuccess = (result: string) =>
  ({ type: 'result', subtype: 'success', result, is_error: false }) as unknown as SDKMessage;

const resultError = (subtype: string, detail?: { errors?: string[]; error_message?: string }) =>
  ({
    type: 'result',
    subtype,
    is_error: true,
    ...detail,
  }) as unknown as SDKMessage;

const ofKind = <K extends TranscriptItem['kind']>(items: readonly TranscriptItem[], kind: K) =>
  items.filter((i): i is Extract<TranscriptItem, { kind: K }> => i.kind === kind);

describe('TranscriptAggregator', () => {
  it('正常流：partial 聚合为流式文本，工具调用/结果/轮次结果条目化', () => {
    const snapshots: TranscriptItem[][] = [];
    const agg = new TranscriptAggregator((items) => snapshots.push(structuredClone([...items])));

    agg.push(sysInit);
    agg.push(userText('帮我查一下天气'));
    agg.push(streamDelta('今天'));
    agg.push(streamDelta('天气晴。'));
    agg.push(assistantText('今天天气晴。'));
    agg.push(assistantToolUse('tu_1', 'get_weather', { city: '杭州' }));
    agg.push(toolProgress('tu_1', 'get_weather', 2.5));
    agg.push(userToolResult('tu_1', '晴，18°C'));
    agg.push(resultSuccess('查询完成。'));

    const items = agg.getItems();
    expect(items.map((i) => i.kind)).toEqual([
      'notice',
      'user-text',
      'assistant-text',
      'tool-use',
      'tool-result',
      'turn-result',
    ]);

    const streamed = ofKind(items, 'assistant-text')[0];
    expect(streamed.text).toBe('今天天气晴。');
    expect(streamed.streaming).toBe(false);

    // partial 期间应为流式条目且文本逐步累积
    const duringStream = snapshots.find((s) => ofKind(s, 'assistant-text').length === 1);
    expect(duringStream).toBeDefined();
    const midway = ofKind(duringStream!, 'assistant-text')[0];
    expect(midway.streaming).toBe(true);
    expect(midway.text).toContain('今天');

    const toolUse = ofKind(items, 'tool-use')[0];
    expect(toolUse.toolUseId).toBe('tu_1');
    expect(toolUse.toolName).toBe('get_weather');
    expect(toolUse.input).toEqual({ city: '杭州' });
    expect(toolUse.status).toBe('completed');

    // tool_progress 出现时状态为 running
    const afterProgress = snapshots.findLast(
      (s) => ofKind(s, 'tool-use').length === 1 && ofKind(s, 'tool-result').length === 0,
    );
    expect(ofKind(afterProgress!, 'tool-use')[0].status).toBe('running');

    const toolResult = ofKind(items, 'tool-result')[0];
    expect(toolResult.toolUseId).toBe('tu_1');
    expect(toolResult.isError).toBe(false);
    expect(toolResult.summary).toContain('晴');

    const turn = ofKind(items, 'turn-result')[0];
    expect(turn.text).toBe('查询完成。');
    expect(turn.isError).toBe(false);
  });

  it('中断流：aborted assistant 定稿已收 partial 且不产生错误条目', () => {
    const agg = new TranscriptAggregator(() => {});
    agg.push(userText('开始一个长任务'));
    agg.push(streamDelta('正在执行'));
    agg.push(assistantText('', true));

    const items = agg.getItems();
    expect(items.map((i) => i.kind)).toEqual(['user-text', 'assistant-text']);
    const streamed = ofKind(items, 'assistant-text')[0];
    expect(streamed.text).toBe('正在执行');
    expect(streamed.streaming).toBe(false);
    expect(ofKind(items, 'error')).toHaveLength(0);
  });

  it('中断流：无 openStream 时 aborted 不产生空文本条目', () => {
    const agg = new TranscriptAggregator(() => {});
    agg.push(userText('hi'));
    agg.push(assistantText('', true));

    const items = agg.getItems();
    expect(items.map((i) => i.kind)).toEqual(['user-text']);
  });

  it('错误流：工具结果 is_error 与 result 错误子类型均条目化', () => {
    const agg = new TranscriptAggregator(() => {});
    agg.push(userText('删除生产库'));
    agg.push(streamDelta('正在'));
    agg.push(assistantText('正在删除生产库'));
    agg.push(assistantToolUse('tu_2', 'drop_database', { name: 'prod' }));
    agg.push(
      userToolResult('tu_2', [{ type: 'text', text: '权限不足：生产库禁止删除' }], true),
    );
    agg.push(
      resultError('error_during_execution', {
        errors: ['E1 工具拒绝', 'E2 权限不足'],
        error_message: '查询因权限不足中止',
      }),
    );

    const items = agg.getItems();
    expect(items.map((i) => i.kind)).toEqual([
      'user-text',
      'assistant-text',
      'tool-use',
      'tool-result',
      'error',
    ]);

    const toolResult = ofKind(items, 'tool-result')[0];
    expect(toolResult.isError).toBe(true);
    expect(toolResult.summary).toContain('权限不足');

    const err = ofKind(items, 'error')[0];
    expect(err.message).toBe('查询因权限不足中止');

    const toolUse = ofKind(items, 'tool-use')[0];
    expect(toolUse.status).toBe('completed');
  });

  it('错误流：无 error_message 时拼接 errors 数组，二者皆无时给出兜底', () => {
    const agg = new TranscriptAggregator(() => {});
    agg.push(resultError('error_max_turns', { errors: ['达到轮次上限', '已停止'] }));
    agg.push(resultError('error_max_budget_usd'));

    const items = agg.getItems();
    const errs = ofKind(items, 'error');
    expect(errs[0].message).toBe('达到轮次上限；已停止');
    expect(errs[1].message).toContain('error_max_budget_usd');
  });

  it('reset 清空条目并回调空列表', () => {
    const snapshots: TranscriptItem[][] = [];
    const agg = new TranscriptAggregator((items) => snapshots.push([...items]));
    agg.push(userText('hello'));
    expect(agg.getItems().length).toBeGreaterThan(0);

    agg.reset();
    expect(agg.getItems()).toHaveLength(0);
    expect(snapshots.at(-1)).toHaveLength(0);

    // reset 后仍可继续聚合
    agg.push(streamDelta('新会话'));
    expect(ofKind(agg.getItems(), 'assistant-text')[0].text).toBe('新会话');
  });

  it('status 与 permission_denied 转为通知条目', () => {
    const agg = new TranscriptAggregator(() => {});
    agg.push(status('等待用户输入'));
    agg.push({ type: 'system', subtype: 'permission_denied' } as unknown as SDKMessage);

    const items = agg.getItems();
    const notices = ofKind(items, 'notice');
    expect(notices[0].message).toBe('状态：等待用户输入');
    expect(notices[1].message).toBe('工具调用被权限策略拒绝');
  });

  it('模型幻觉出的 DSML 标记文本在转写中清洗', () => {
    // 真实形态：<｜\uFF5C\uFF5C DSML \uFF5C\uFF5C ...>（双竖线包裹的 DSML 标签）
    const tag = (name: string) => `\uFF5C\uFF5CDSML\uFF5C\uFF5C${name}`;
    const agg = new TranscriptAggregator(() => {});

    // 标签被增量切分：open 标签头在第一条 delta、尾在第二条，闭合标签在落定消息里
    agg.push(streamDelta(`我先看看目录。<${tag(' ')}call`));
    agg.push(streamDelta(`s>`));
    agg.push(streamDelta(`<${tag(' ')}invoke name="Bash">`));
    agg.push(streamDelta(`ls -la`));
    agg.push(assistantText(`我先看看目录。<${tag(' ')}calls><${tag(' ')}invoke name="Bash">ls -la</${tag(' ')}invoke></${tag(' ')}calls>`));

    const texts = ofKind(agg.getItems(), 'assistant-text');
    expect(texts).toHaveLength(1);
    expect(texts[0].text).toBe('我先看看目录。ls -la');

    // result 转发文本同样清洗
    agg.push(resultSuccess(`结论<${tag(' ')}invoke >`));
    const results = ofKind(agg.getItems(), 'turn-result');
    expect(results.at(-1)!.text).toBe('结论');
  });
});