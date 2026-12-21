import type { InspectorEntry } from './inspector-filter';

/**
 * 调用条目「真实代码视图」：把 tap 捕获的运行时参数融合进主进程实际执行的
 * SDK 调用代码骨架，供检查器以代码片段（而非裸参数 JSON）讲解接口与传参。
 * 只渲染主进程中确定执行的语句，字段缺失时不虚构。
 */
export interface CodeToken {
  text: string;
  className?: 'comment' | 'kw' | 'str' | 'hl';
}

export interface CodeLine {
  tokens: CodeToken[];
  highlight?: boolean;
}

export type CodeSnippet = CodeLine[];

const p = (text: string): CodeToken => ({ text });
const c = (text: string): CodeToken => ({ text, className: 'comment' });
const k = (text: string): CodeToken => ({ text, className: 'kw' });
const s = (text: string): CodeToken => ({ text, className: 'str' });
const h = (text: string): CodeToken => ({ text, className: 'hl' });
const line = (tokens: CodeToken[], highlight = false): CodeLine => ({ tokens, highlight });

const strOf = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** query() / query(插话 now)：长会话通道 + 本次 push 的用户消息。 */
function querySnippet(raw: Record<string, unknown>, priority: 'next' | 'now'): CodeSnippet {
  const prompt = strOf(raw.prompt);
  const alias = strOf(raw.alias);
  const model = strOf(raw.model);
  const lines: CodeSnippet = [
    line([c('// 发起查询：includePartialMessages 让 SDK 逐块推送 stream_event')]),
    line([k('const '), p('q = query({')]),
    line([p('  prompt: channel,'), c('  // 常开用户消息通道（AsyncIterable，长会话）')]),
    line([p('  options: {')]),
  ];
  if (alias) lines.push(line([p('    auth: '), s(JSON.stringify(alias)), c('  // 凭据：渲染层只见别名，密钥不出主进程')]));
  if (model) lines.push(line([p('    model: '), s(JSON.stringify(model)), c('  // 当前会话模型')]));
  lines.push(
    line([p('    includePartialMessages: '), h('true'), c('  // ← 逐块推送 stream_event')], true),
    line([p('  },')]),
    line([p('});')]),
    line([p('channel.push(userMessage(')]),
    line([p('  '), s(JSON.stringify(prompt ?? '')), c('  // ← 本次发送的 prompt')]),
    line([
      p('  { priority: '),
      s(`'${priority}'`),
      p(' },'),
      c(priority === 'now' ? '  // now = 立即插话，打断当前轮' : '  // next = 排队，当前轮结束后处理'),
    ]),
    line([p('));')]),
  );
  return lines;
}

/** canUseTool(裁决)：渲染层审批后经 IPC 回填决策。 */
function decideSnippet(raw: Record<string, unknown>): CodeSnippet {
  const behavior = strOf(raw.decision) === 'deny' ? 'deny' : 'allow';
  return [
    line([c('// 权限审批：canUseTool 回调悬挂的工具请求在渲染层按下裁决')]),
    line([p('permissions.decide(id, {')]),
    line([
      p(`  behavior: `),
      s(`'${behavior}'`),
      c(behavior === 'allow' ? '  // ← 本次裁决：放行' : '  // ← 本次裁决：拒绝（默认拒绝口径）'),
    ]),
    line([p('});')]),
  ];
}

function setModelSnippet(raw: Record<string, unknown>): CodeSnippet | null {
  const model = strOf(raw.model);
  if (!model) return null;
  return [line([p('q.setModel('), s(JSON.stringify(model)), p(');'), c('  // 会话运行中切换模型')])];
}

const INTERRUPT_SNIPPET: CodeSnippet = [
  line([k('await '), p('q.interrupt();'), c('  // 打断当前轮；返回 { still_queued: [...] }')]),
];

/** rewind：回退到上一条用户消息重来（scope/messageId 由会话模块解析）。 */
function rewindSnippet(raw: Record<string, unknown>): CodeSnippet {
  const lines: CodeSnippet = [line([k('await '), p('q.rewind();'), c('  // 回退到上一条用户消息，重跑')])];
  const scope = strOf(raw.scope);
  if (scope) lines.push(line([c(`// 回退目标：${scope}${strOf(raw.messageId) ? `（消息 ${String(raw.messageId)}）` : ''}`)]));
  return lines;
}

/** 生成调用代码；无模板（如自定场景步骤）返回 null，UI 回退裸参数 JSON。 */
export function renderCallSnippet(entry: InspectorEntry): CodeSnippet | null {
  if (entry.direction !== 'out') return null;
  const raw = (entry.raw ?? {}) as Record<string, unknown>;
  switch (entry.api) {
    case 'query()':
      return querySnippet(raw, 'next');
    case 'query(插话 now)':
      return querySnippet(raw, 'now');
    case 'canUseTool(裁决)':
      return decideSnippet(raw);
    case 'query.setModel()':
      return setModelSnippet(raw);
    case 'query.interrupt()':
      return INTERRUPT_SNIPPET;
    case 'query.rewind()':
      return rewindSnippet(raw);
    default:
      return null;
  }
}

/** 供单测断言：把片段平铺为纯文本。 */
export function flattenCode(snippet: CodeSnippet): string {
  return snippet.map((l) => l.tokens.map((t) => t.text).join('')).join('\n');
}