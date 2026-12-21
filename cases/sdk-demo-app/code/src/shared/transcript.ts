import type { SDKMessage } from '@qoder-ai/qoder-agent-sdk';
import { stripDsmlTags } from './dsml';

/** 工作台时间线的类型化条目：partial 聚合为流式文本，工具/结果/错误独立成条目。 */
export type ToolUseStatus = 'pending' | 'running' | 'completed';

export type TranscriptItem =
  | { id: string; kind: 'user-text'; text: string; messageId?: string }
  | { id: string; kind: 'assistant-text'; text: string; streaming: boolean; messageId?: string }
  | { id: string; kind: 'tool-use'; toolUseId: string; toolName: string; input: unknown; status: ToolUseStatus }
  | { id: string; kind: 'tool-result'; toolUseId: string; isError: boolean; summary: string }
  | { id: string; kind: 'turn-result'; text: string; isError: boolean }
  | { id: string; kind: 'error'; message: string }
  | { id: string; kind: 'notice'; message: string };

interface ContentBlock {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

function textOf(block: ContentBlock): string | null {
  return typeof block.text === 'string' && block.text.length > 0 ? block.text : null;
}

function summarizeResult(content: unknown): string {
  if (typeof content === 'string') return content;
  try {
    const json = JSON.stringify(content);
    return json.length > 800 ? `${json.slice(0, 800)}…` : json;
  } catch {
    return String(content);
  }
}

function errorTextFromContent(content: unknown): string {
  if (Array.isArray(content)) {
    for (const part of content as ContentBlock[]) {
      if (typeof part === 'object' && part !== null && part.type === 'text' && part.text) {
        return part.text;
      }
    }
  }
  if (typeof content === 'string' && content.length > 0) return content;
  return '执行失败';
}

let seq = 0;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

/**
 * 流式聚合器：把 SDK 消息流转成结构化时间线条目。
 * partial（stream_event）追加到当前流式文本条目；assistant 落定时定稿；
 * tool_use/tool_result 成对条目化；result 与 system 状态转为结果/错误/通知条目。
 */
export class TranscriptAggregator {
  private items: TranscriptItem[] = [];
  private openStream: { id: string; kind: 'assistant-text'; text: string; streaming: boolean; messageId?: string } | null = null;
  private toolInputBuffers = new Map<string, string>();

  constructor(private readonly onUpdate: (items: readonly TranscriptItem[]) => void) {}

  getItems(): readonly TranscriptItem[] {
    return this.items;
  }

  reset(): void {
    this.items = [];
    this.openStream = null;
    this.toolInputBuffers.clear();
    this.onUpdate(this.items);
  }

  /** 回退后本地修剪：移除 index 之后（不含 index）的全部条目。 */
  removeAfterIndex(index: number): void {
    if (index < -1 || index >= this.items.length) return;
    this.items.splice(index + 1);
    this.openStream = null;
    this.toolInputBuffers.clear();
    this.onUpdate(this.items);
  }

  push(msg: SDKMessage): void {
    switch (msg.type) {
      case 'user':
        this.handleUser(msg);
        break;
      case 'assistant':
        this.handleAssistant(msg);
        break;
      case 'stream_event':
        this.handleStreamEvent(msg);
        break;
      case 'tool_progress':
        this.handleToolProgress(msg);
        break;
      case 'result':
        this.handleResult(msg);
        break;
      case 'system':
        this.handleSystem(msg);
        break;
      default:
        break;
    }
    this.onUpdate(this.items);
  }

  private append(item: TranscriptItem): void {
    this.items.push(item);
  }

  private handleUser(msg: Extract<SDKMessage, { type: 'user' }>): void {
    const uuid = (msg as { uuid?: string }).uuid;
    const content = (msg as { message?: { content?: unknown } }).message?.content;
    if (!Array.isArray(content)) return;
    for (const raw of content as ContentBlock[]) {
      const text = textOf(raw);
      if (raw.type === 'text' && text) {
        this.append({ id: nextId('ut'), kind: 'user-text', text, messageId: uuid });
      } else if (raw.type === 'tool_result') {
        const isError = raw.is_error === true;
        this.completeToolUse(raw.tool_use_id ?? '');
        this.append({
          id: nextId('tr'),
          kind: 'tool-result',
          toolUseId: raw.tool_use_id ?? '',
          isError,
          summary: isError ? errorTextFromContent(raw.content) : summarizeResult(raw.content),
        });
      }
    }
  }

  private handleAssistant(msg: Extract<SDKMessage, { type: 'assistant' }>): void {
    const aborted = (msg as { aborted?: boolean }).aborted === true;
    const uuid = (msg as { uuid?: string }).uuid;
    const content = (msg as { message?: { content?: unknown } }).message?.content;
    if (!Array.isArray(content)) return;

    for (const raw of content as ContentBlock[]) {
      if (raw.type === 'text') {
        // 落定文本以 SDK 为准；清洗模型幻觉出的 DSML 标记（工具禁用场景兜底）
        const text = stripDsmlTags(raw.text ?? '');
        if (this.openStream) {
          if (!aborted) this.openStream.text = text; // 落定消息以 SDK 最终文本为准
          this.openStream.messageId = uuid;
          this.openStream.streaming = false;
          this.openStream = null;
        } else if (text.length > 0) {
          this.append({ id: nextId('at'), kind: 'assistant-text', text, streaming: false, messageId: uuid });
        }
      } else if (raw.type === 'tool_use') {
        this.finishOpenStream();
        this.toolInputBuffers.delete(raw.id ?? '');
        this.append({
          id: nextId('tu'),
          kind: 'tool-use',
          toolUseId: raw.id ?? nextId('missing-tool-id'),
          toolName: raw.name ?? 'unknown',
          input: raw.input ?? {},
          status: 'completed',
        });
      }
    }

    const isApiError = (msg as { isApiErrorMessage?: boolean }).isApiErrorMessage === true;
    if (isApiError) {
      const errText =
        (msg as { error?: { message?: string } }).error?.message ??
        errorTextFromContent(content);
      this.append({ id: nextId('err'), kind: 'error', message: errText });
    }
  }

  private handleStreamEvent(msg: Extract<SDKMessage, { type: 'stream_event' }>): void {
    const event = (msg as { event?: { type?: string; delta?: unknown; index?: number } }).event;
    if (!event || event.type !== 'content_block_delta') return;
    const delta = event.delta as { type?: string; text?: string; partial_json?: string };
    if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
      if (!this.openStream) {
        this.openStream = { id: nextId('ats'), kind: 'assistant-text', text: '', streaming: true };
        this.items.push(this.openStream);
      }
      // 对全量累计文本清洗：上一条增量遗留的标签残片在本条增量补充完整后一并剔除
      this.openStream.text = stripDsmlTags(this.openStream.text + delta.text);
    } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
      const key = `block-${event.index ?? 0}`;
      this.toolInputBuffers.set(key, (this.toolInputBuffers.get(key) ?? '') + delta.partial_json);
    }
  }

  private handleToolProgress(msg: Extract<SDKMessage, { type: 'tool_progress' }>): void {
    const { tool_use_id: toolUseId, tool_name: toolName, elapsed_time_seconds: elapsed } = msg as {
      tool_use_id?: string;
      tool_name?: string;
      elapsed_time_seconds?: number;
    };
    const existing = this.items.find(
      (i): i is Extract<TranscriptItem, { kind: 'tool-use' }> =>
        i.kind === 'tool-use' && i.toolUseId === toolUseId,
    );
    if (existing) {
      existing.status = elapsed != null ? 'running' : existing.status;
    } else if (toolName && toolUseId) {
      this.approachOpenStream();
      this.append({
        id: nextId('tu'),
        kind: 'tool-use',
        toolUseId,
        toolName,
        input: {},
        status: elapsed != null ? 'running' : 'pending',
      });
    }
  }

  private handleResult(msg: Extract<SDKMessage, { type: 'result' }>): void {
    this.finishOpenStream();
    if (msg.subtype === 'success') {
      this.append({
        id: nextId('rs'),
        kind: 'turn-result',
        text: stripDsmlTags((msg as { result?: string }).result ?? ''),
        isError: false,
      });
      return;
    }
    // error_during_execution / error_max_turns / error_max_budget_usd
    const errMsg = (msg as { errors?: string[] }).errors;
    const detail = (msg as { error_message?: string }).error_message;
    const message = detail ?? errMsg?.join('；') ?? `查询以错误结束（${msg.subtype}）`;
    this.append({ id: nextId('err'), kind: 'error', message });
  }

  private handleSystem(msg: Extract<SDKMessage, { type: 'system' }>): void {
    if (msg.subtype === 'status') {
      const status = msg as { status?: string };
      if (status.status) {
        this.append({ id: nextId('nt'), kind: 'notice', message: `状态：${status.status}` });
      }
    } else if (msg.subtype === 'init') {
      const version = (msg as { qodercli_version?: string }).qodercli_version;
      this.append({
        id: nextId('nt'),
        kind: 'notice',
        message: `qodercli ${version ?? '未知版本'} 已连接`,
      });
    } else if (msg.subtype === 'permission_denied') {
      this.append({ id: nextId('nt'), kind: 'notice', message: '工具调用被权限策略拒绝' });
    }
  }

  private completeToolUse(toolUseId: string): void {
    if (!toolUseId) return;
    const existing = this.items.find(
      (i): i is Extract<TranscriptItem, { kind: 'tool-use' }> =>
        i.kind === 'tool-use' && i.toolUseId === toolUseId,
    );
    if (existing) existing.status = 'completed';
  }

  private approachOpenStream(): void {
    if (this.openStream && this.openStream.text.length === 0) {
      this.openStream.streaming = false;
      this.openStream = null;
    }
  }

  private finishOpenStream(): void {
    this.approachOpenStream();
    if (this.openStream) {
      this.openStream.streaming = false;
      this.openStream = null;
    }
  }
}