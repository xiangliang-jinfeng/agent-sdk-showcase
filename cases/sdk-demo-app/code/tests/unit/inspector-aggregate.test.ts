import { describe, expect, it } from 'vitest';
import {
  aggregateStreamRuns,
  assembleStreamText,
  groupStreamByType,
  streamDeltaAnyText,
  streamDeltaText,
  streamDeltaType,
  type DisplayItem,
} from '../../src/renderer/src/components/inspector-aggregate';
import type { InspectorEntry } from '../../src/renderer/src/components/inspector-filter';

const label = (d: DisplayItem): string => (d.kind === 'streamAgg' ? 'agg:' + d.count : 'entry:' + d.entry.type);
const labels = (items: DisplayItem[]): string[] => items.map(label);

let seq = 0;
function entry(over: Partial<InspectorEntry> = {}): InspectorEntry {
  seq += 1;
  return {
    seq,
    ts: `2026-12-15T02:00:${String(seq % 60).padStart(2, '0')}.000Z`,
    scope: 'workbench',
    direction: 'in',
    kind: 'message',
    type: 'stream_event',
    raw: {},
    ...over,
  };
}

const delta = (text: string): unknown => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
});
const thinkingDelta = (text: string): unknown => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: text } },
});
const jsonDelta = (partial: unknown): unknown => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: partial } },
});
const nonTextEvent = (eventType: string): unknown => ({
  type: 'stream_event',
  event: { type: eventType, index: 0 },
});

describe('aggregateStreamRuns', () => {
  it('连续 stream_event 折叠为一条聚合（seq 区间、计数、位置）', () => {
    const a = entry({ raw: delta('你') });
    const b = entry({ raw: delta('好') });
    const c = entry({ raw: delta('！') });
    const out = aggregateStreamRuns([a, b, c]);
    expect(out).toHaveLength(1);
    const agg = out[0]!;
    if (agg.kind !== 'streamAgg') throw new Error('应为聚合条目');
    expect(agg.seq).toBe(a.seq);
    expect(agg.lastSeq).toBe(c.seq);
    expect(agg.count).toBe(3);
    expect(agg.children).toEqual([a, b, c]);
  });

  it('非 stream_event 条目断开聚合批次', () => {
    const a = entry({ raw: delta('A') });
    const plain = entry({ type: 'assistant', raw: { whatever: 1 } });
    const b = entry({ raw: delta('B') });
    const out = aggregateStreamRuns([a, plain, b]);
    expect(labels(out)).toEqual(['agg:1', 'entry:assistant', 'agg:1']);
  });

  it('scope / stepId / sessionId 变化即使连续也拆开', () => {
    const a = entry({ raw: delta('a') });
    const b = entry({ raw: delta('b'), scope: 'quick-start' });
    const c = entry({ raw: delta('c'), scope: 'quick-start', stepId: 's2' });
    const d = entry({ raw: delta('d'), scope: 'quick-start', stepId: 's2', sessionId: 'sessX' });
    const out = aggregateStreamRuns([a, b, c, d]);
    expect(out.filter((d) => d.kind === 'streamAgg')).toHaveLength(4);
  });

  it('聚合文本仅拼接 text_delta，跳过其余事件', () => {
    const children = [
      entry({ raw: nonTextEvent('message_start') }),
      entry({ raw: delta('云') }),
      entry({ raw: nonTextEvent('content_block_start') }),
      entry({ raw: delta('上') }),
      entry({ raw: nonTextEvent('message_stop') }),
    ];
    expect(assembleStreamText(children)).toBe('云上');
    expect(streamDeltaText({ event: { type: 'content_block_delta', delta: { type: 'input_json_delta' } } })).toBe('');
    expect(streamDeltaText('不是对象')).toBe('');
  });

  it('无 stream_event 时原样透传且保序', () => {
    const a = entry({ type: 'user' });
    const b = entry({ type: 'assistant' });
    const out = aggregateStreamRuns([a, b]);
    expect(out).toHaveLength(2);
    expect(out[0]!.kind).toBe('entry');
    if (out[0]!.kind === 'entry') expect(out[0]!.entry).toBe(a);
  });

  it('按时间线顺序穿插聚合与普通条目', () => {
    const out = aggregateStreamRuns([
      entry({ type: 'user' }),
      entry({ raw: delta('1') }),
      entry({ raw: delta('2') }),
      entry({ type: 'assistant' }),
      entry({ type: 'result' }),
      entry({ raw: delta('3') }),
    ]);
    expect(labels(out)).toEqual([
      'entry:user',
      'agg:2',
      'entry:assistant',
      'entry:result',
      'agg:1',
    ]);
  });

  it('聚合条目透出 stepId 供场景步骤高亮与定位', () => {
    const a = entry({ raw: delta('x'), stepId: 'step-3' });
    const agg = aggregateStreamRuns([a])[0]!;
    if (agg.kind === 'streamAgg') expect(agg.stepId).toBe('step-3');
    else throw new Error('应为聚合条目');
  });

  it('skip 谓词：透明条目不输出且不打断聚合批次', () => {
    const a = entry({ raw: delta('1') });
    const hidden = entry({ type: 'assistant', raw: { type: 'assistant' } });
    const b = entry({ raw: delta('2') });
    const keep = entry({ type: 'result', raw: { type: 'result' } });
    const out = aggregateStreamRuns([a, hidden, b, keep], { skip: (e) => e.type === 'assistant' });
    expect(labels(out)).toEqual(['agg:2', 'entry:result']);
    const agg = out[0]!;
    if (agg.kind !== 'streamAgg') throw new Error('应为聚合条目');
    expect(agg.children).toEqual([a, b]);
    expect(agg.text).toBe('12');
  });

  it('skip 谓词默认不生效：无谓词时非 stream 条目照常断开', () => {
    const a = entry({ raw: delta('1') });
    const hidden = entry({ type: 'assistant', raw: { type: 'assistant' } });
    const b = entry({ raw: delta('2') });
    const out = aggregateStreamRuns([a, hidden, b]);
    expect(labels(out)).toEqual(['agg:1', 'entry:assistant', 'agg:1']);
  });
});

describe('groupStreamByType 按 delta 类型分类聚合', () => {
  it('thinking_delta 与 text_delta 各自成组，组序按首现先后、组内保持时间线顺序', () => {
    const children = [
      entry({ raw: thinkingDelta('思考一') }),
      entry({ raw: thinkingDelta('思考二') }),
      entry({ raw: delta('答') }),
      entry({ raw: thinkingDelta('补充思考') }),
      entry({ raw: delta('案') }),
    ];
    const groups = groupStreamByType(children);
    expect(groups.map((g) => g.type)).toEqual(['thinking_delta', 'text_delta']);
    expect(groups[0]!.count).toBe(3);
    expect(groups[0]!.text).toBe('思考一思考二补充思考');
    expect(groups[1]!.count).toBe(2);
    expect(groups[1]!.text).toBe('答案');
    expect(groups[0]!.items.map((i) => i.seq)).toEqual([children[0]!.seq, children[1]!.seq, children[3]!.seq]);
    expect(groups[1]!.items.map((i) => i.seq)).toEqual([children[2]!.seq, children[4]!.seq]);
  });

  it('非 content_block_delta 事件归入 other 组；无 delta 文本的组 text 为空串', () => {
    const children = [
      entry({ raw: nonTextEvent('message_start') }),
      entry({ raw: jsonDelta('{"cmd"') }),
      entry({ raw: jsonDelta(': "ls"}') }),
      entry({ raw: nonTextEvent('message_stop') }),
    ];
    const groups = groupStreamByType(children);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.type).toBe('other');
    expect(groups[0]!.count).toBe(2);
    expect(groups[0]!.text).toBe('');
    expect(groups[1]!.type).toBe('input_json_delta');
    expect(groups[1]!.count).toBe(2);
    expect(groups[1]!.text).toBe('');
  });

  it('单一类型只有一组；streamDeltaType 解析 delta 类型', () => {
    const children = [entry({ raw: delta('a') }), entry({ raw: delta('b') })];
    const groups = groupStreamByType(children);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.type).toBe('text_delta');
    expect(streamDeltaType(delta('x'))).toBe('text_delta');
    expect(streamDeltaType(thinkingDelta('x'))).toBe('thinking_delta');
    expect(streamDeltaType(nonTextEvent('message_start'))).toBe('');
    expect(streamDeltaType('不是对象')).toBe('');
    expect(streamDeltaAnyText(thinkingDelta('想一点'))).toBe('想一点');
    expect(streamDeltaAnyText(jsonDelta('{}'))).toBe('');
  });

  it('聚合条目携带 groups：与 children 总数一致且类型计数正确', () => {
    const children = [
      entry({ raw: thinkingDelta('想') }),
      entry({ raw: delta('A') }),
      entry({ raw: delta('B') }),
      entry({ raw: nonTextEvent('content_block_start') }),
    ];
    const out = aggregateStreamRuns(children);
    expect(out).toHaveLength(1);
    const agg = out[0]!;
    if (agg.kind !== 'streamAgg') throw new Error('应为聚合条目');
    expect(agg.groups.map((g) => `${g.type}:${g.count}`)).toEqual(['thinking_delta:1', 'text_delta:2', 'other:1']);
    expect(agg.groups.reduce((s, g) => s + g.count, 0)).toBe(agg.count);
  });
});