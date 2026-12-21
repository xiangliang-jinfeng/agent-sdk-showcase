import type { InspectorEntry } from './inspector-filter';

/**
 * 流式响应聚合：时间线上连续的 stream_event 消息折叠为一条「流式聚合」条目，
 * 展开可见拼接后的流式文本与逐条原始返回。聚合只影响显示，原始条目与
 * NDJSON 落盘不动。分组边界：非 stream_event 条目、scope/stepId/sessionId 变化。
 * skip 谓词命中的条目为「透明」：既不输出也不打断聚合批次
 * （用于主流程视图中被收窄隐藏的冗余响应，如 assistant/command_lifecycle，
 * 使一轮请求恰好折叠为一条流式聚合）。
 */
/** 流式聚合内按 delta 类型（thinking_delta / text_delta / …）分类的一组子条目。 */
export interface StreamTypeGroup {
  /** delta.type；无 delta 的非文本事件归入 'other'。 */
  type: string;
  count: number;
  /** 该类型拼接后的增量文本（delta 携带 text 字段的类型，如 text_delta / thinking_delta；其余为空串）。 */
  text: string;
  /** 组内子条目，按时间线顺序。 */
  items: InspectorEntry[];
}

export interface StreamAggItem {
  kind: 'streamAgg';
  scope: string;
  stepId?: string;
  sessionId?: string;
  /** 首条 seq（时间线插入位置与展开/折叠 key）。 */
  seq: number;
  /** 末条 seq（显示 seq 区间）。 */
  lastSeq: number;
  ts: string;
  lastTs: string;
  children: InspectorEntry[];
  /** 拼接后的流式文本（仅 text_delta）。 */
  text: string;
  count: number;
  /** 按 delta 类型分类的聚合（首现顺序）。 */
  groups: StreamTypeGroup[];
}

export type DisplayItem = { kind: 'entry'; entry: InspectorEntry } | StreamAggItem;

function deltaOf(raw: unknown): { type?: unknown; text?: unknown; thinking?: unknown } | null {
  const event = (raw as { event?: unknown })?.event;
  if (!event || typeof event !== 'object') return null;
  if ((event as { type?: unknown }).type !== 'content_block_delta') return null;
  const delta = (event as { delta?: unknown }).delta;
  if (!delta || typeof delta !== 'object') return null;
  return delta as { type?: unknown; text?: unknown; thinking?: unknown };
}

/** 提取 stream_event 的 delta 类型（如 text_delta / thinking_delta；非 delta 事件为空串）。 */
export function streamDeltaType(raw: unknown): string {
  const t = deltaOf(raw)?.type;
  return typeof t === 'string' ? t : '';
}

/** 提取 stream_event 的 text_delta 增量文本（非文本事件为空串）。 */
export function streamDeltaText(raw: unknown): string {
  if (deltaOf(raw)?.type !== 'text_delta') return '';
  const text = deltaOf(raw)?.text;
  return typeof text === 'string' ? text : '';
}

/** 提取任意 delta（text_delta 的 text / thinking_delta 的 thinking 等）携带的文本增量；无则空串。 */
export function streamDeltaAnyText(raw: unknown): string {
  const d = deltaOf(raw);
  if (!d) return '';
  if (typeof d.text === 'string' && d.text !== '') return d.text;
  return typeof d.thinking === 'string' ? d.thinking : '';
}

export function assembleStreamText(children: InspectorEntry[]): string {
  return children.map((e) => streamDeltaText(e.raw)).join('');
}

/** 把流式子条目按 delta 类型分类聚合，组序按首现先后，组内保持时间线顺序。 */
export function groupStreamByType(children: InspectorEntry[]): StreamTypeGroup[] {
  const order: string[] = [];
  const byType = new Map<string, StreamTypeGroup>();
  for (const e of children) {
    const type = streamDeltaType(e.raw) || 'other';
    let g = byType.get(type);
    if (!g) {
      g = { type, count: 0, text: '', items: [] };
      byType.set(type, g);
      order.push(type);
    }
    g.count += 1;
    g.items.push(e);
  }
  for (const t of order) {
    const g = byType.get(t)!;
    g.text = g.items.map((i) => streamDeltaAnyText(i.raw)).join('');
  }
  return order.map((t) => byType.get(t)!);
}

function buildAgg(children: InspectorEntry[]): StreamAggItem {
  const first = children[0]!;
  const last = children[children.length - 1]!;
  return {
    kind: 'streamAgg',
    scope: first.scope,
    stepId: first.stepId,
    sessionId: first.sessionId,
    seq: first.seq,
    lastSeq: last.seq,
    ts: first.ts,
    lastTs: last.ts,
    children,
    text: assembleStreamText(children),
    count: children.length,
    groups: groupStreamByType(children),
  };
}

export function aggregateStreamRuns(
  entries: InspectorEntry[],
  opts: { skip?: (e: InspectorEntry) => boolean } = {},
): DisplayItem[] {
  const skip = opts.skip ?? ((): boolean => false);
  const out: DisplayItem[] = [];
  let run: InspectorEntry[] = [];
  const flush = (): void => {
    if (run.length > 0) {
      out.push(buildAgg(run));
      run = [];
    }
  };
  for (const e of entries) {
    if (skip(e)) continue;
    if (e.type !== 'stream_event') {
      flush();
      out.push({ kind: 'entry', entry: e });
      continue;
    }
    const head = run[0];
    if (head && (head.scope !== e.scope || head.stepId !== e.stepId || head.sessionId !== e.sessionId)) {
      flush();
    }
    run.push(e);
  }
  flush();
  return out;
}