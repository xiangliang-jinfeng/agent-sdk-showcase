import { EventEmitter } from 'node:events';
import {
  query as sdkQuery,
  type AuthOptions,
  type CanUseTool,
  type Daemon,
  type Options,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from '@qoder-ai/qoder-agent-sdk';
import { UserMessageChannel, userMessage } from './session-executor';

export type ChatPriority = 'next' | 'now';

/** 轮次级状态：聊天通道长期存续，'running'/'completed' 按 pending 轮次计数翻转。 */
export type ChatTurnStatus = 'running' | 'completed' | 'interrupted' | 'failed';

export interface ChatOpenInput {
  auth?: AuthOptions;
  daemon?: Daemon;
  model?: string;
  maxTurns?: number;
  cwd?: string;
  /** 恢复历史会话；与 forkSession 组合使用。 */
  resume?: string;
  forkSession?: boolean;
  canUseTool?: CanUseTool;
  mcpServers?: Options['mcpServers'];
  hooks?: Options['hooks'];
  settings?: Options['settings'];
}

export interface ChatSessionEvents {
  message: [SDKMessage];
  turnStatus: [ChatTurnStatus];
  error: [unknown];
}

export type ChatQueryFactory = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => Query;

/**
 * 工作台聊天通道：长生命周期多轮查询（AsyncIterable prompt，传输保持打开）。
 * push 的消息由 SDK 按 priority 原生调度——`next` 默认在安全边界排队（当前轮
 * 完成后处理），`now` 打断活动轮立即注入；interrupt() 只停当前轮，会话与
 * 已排队消息继续有效（SDK 返回 still_queued 为证）。这是 QODER 式「运行中
 * 可继续发消息 + 插话」交互的底层载体。
 */
export class ChatSession extends EventEmitter<ChatSessionEvents> {
  private channel: UserMessageChannel | null = null;
  private q: Query | null = null;
  private abort: AbortController | null = null;
  private promise: Promise<void> | null = null;
  /** 已 push、尚未收到对应 result 的轮次数（含排队中的 next 轮）。 */
  private pendingTurns = 0;
  private interruptIntent = false;

  constructor(private readonly createQuery: ChatQueryFactory = defaultFactory) {
    super();
  }

  get isOpen(): boolean {
    return this.channel !== null;
  }

  getQuery(): Query | null {
    return this.q;
  }

  open(input: ChatOpenInput): void {
    if (this.isOpen) {
      throw new Error('聊天会话已打开，先 close 再重开');
    }
    const channel = new UserMessageChannel();
    const abort = new AbortController();
    const options: Options = {
      model: input.model,
      maxTurns: input.maxTurns,
      cwd: input.cwd,
      resume: input.resume,
      forkSession: input.forkSession,
      includePartialMessages: true,
      abortController: abort,
      canUseTool: input.canUseTool,
      // 无 asyncUserInteraction 时 CLI 以 headless 模式自行裁决工具
      asyncUserInteraction: input.canUseTool !== undefined,
      mcpServers: input.mcpServers,
      hooks: input.hooks,
      settings: input.settings,
    };
    // SDK 契约：daemon 绑定查询以 startDaemon() 的 auth 为准，不在 options 中覆盖
    if (input.daemon) {
      options.daemon = input.daemon;
    } else if (input.auth) {
      options.auth = input.auth;
    }
    const q = this.createQuery({ prompt: channel.iterable, options });
    this.channel = channel;
    this.q = q;
    this.abort = abort;
    this.promise = this.pump(q, abort);
  }

  /** push 一条带优先级的用户消息（now = 插话，next = 排队）。 */
  push(input: { text: string; priority: ChatPriority }): void {
    if (!this.isOpen) {
      throw new Error('聊天会话未打开，无法发送');
    }
    this.pendingTurns += 1;
    this.emit('turnStatus', 'running');
    this.channel!.push(userMessage(input.text, { priority: input.priority }));
  }

  /** 打断当前轮次（会话保持打开）；返回 SDK 报告的仍排队消息 uuid 列表。 */
  async interrupt(): Promise<string[]> {
    if (!this.q) return [];
    this.interruptIntent = true;
    const response = await this.q.interrupt();
    return response?.still_queued ?? [];
  }

  /** 收尾：结束输入通道、等待查询关闭并释放状态。 */
  async close(): Promise<void> {
    const channel = this.channel;
    const abort = this.abort;
    const promise = this.promise;
    if (!channel || !abort || !promise) return;
    channel.end();
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          abort.abort();
          resolve();
        }, 10_000);
        timer.unref?.();
      }),
    ]);
    abort.abort();
    await promise.catch(() => undefined);
    if (this.channel === channel) {
      this.channel = null;
      this.q = null;
      this.abort = null;
      this.promise = null;
    }
    this.pendingTurns = 0;
    this.interruptIntent = false;
  }

  private async pump(q: Query, abort: AbortController): Promise<void> {
    try {
      for await (const msg of q) {
        this.emit('message', msg);
        if (msg.type === 'result') this.onTurnResult(msg);
      }
      if (abort.signal.aborted) this.emit('turnStatus', 'interrupted');
    } catch (error) {
      this.emit('error', error);
      this.emit('turnStatus', 'failed');
    }
  }

  private onTurnResult(msg: Extract<SDKMessage, { type: 'result' }>): void {
    if (this.pendingTurns > 0) this.pendingTurns -= 1;
    if (this.pendingTurns === 0) {
      const interrupted = this.interruptIntent && msg.subtype !== 'success';
      this.interruptIntent = false;
      this.emit('turnStatus', interrupted ? 'interrupted' : 'completed');
    }
  }
}

const defaultFactory: ChatQueryFactory = ({ prompt, options }) =>
  sdkQuery({ prompt, options });