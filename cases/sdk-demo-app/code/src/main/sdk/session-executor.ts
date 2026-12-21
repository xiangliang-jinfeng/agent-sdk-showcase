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

export type SessionStatus = 'idle' | 'running' | 'interrupted' | 'completed' | 'failed';

export interface SessionStartInput {
  prompt: string;
  /** 未绑定 daemon 时随查询传入；绑定 daemon 时 SDK 以 startDaemon() 的 auth 为准（options 中禁止覆盖）。 */
  auth?: AuthOptions;
  daemon?: Daemon;
  model?: string;
  maxTurns?: number;
  cwd?: string;
  /** 恢复历史会话；与 forkSession 组合使用。 */
  resume?: string;
  forkSession?: boolean;
  /** 权限决策回调（SDK canUseTool）；缺省时查询不注册宿主侧审批。 */
  canUseTool?: CanUseTool;
  /** 进程内 SDK MCP 服务器（createSdkMcpServer 产物）与 stdio/sse/http 配置混合传入。 */
  mcpServers?: Options['mcpServers'];
  /** SDK hooks（如 PreToolUse 拦截）。 */
  hooks?: Options['hooks'];
  /** SDK settings 片段（如 skillOverrides 可见性）。 */
  settings?: Options['settings'];
  /** 会话可用的内置工具白名单；传空数组 = 禁用全部内置工具（CLI `--tools ""`）。 */
  tools?: Options['tools'];
  /** 追加到禁止名单的内置/系统工具（如 MCP 网关工具 mcp_call/mcp_get/mcp_list）。 */
  disallowedTools?: string[];
  /** 阻止 CLI 自动发现用户/项目级 MCP servers，仅使用 options.mcpServers 显式声明的（空对象 = 无任何 MCP）。 */
  strictMcpConfig?: boolean;
  /** 追加系统提示（preset + append，不替换 CLI 预设）。 */
  systemPrompt?: Options['systemPrompt'];
}

/**
 * SDK 契约：prompt 为字符串 → 单轮查询，result 到达后传输即关闭（之后
 * setModel/rewind 等控制面调用会报 "Transport is not ready or has been closed"）；
 * prompt 为 AsyncIterable<SDKUserMessage> → 多轮查询，传输保持打开，宿主可持续
 * push 用户消息并在轮间调用控制面。控制会话依赖后者。
 */
export type QueryFactory = (params: {
  prompt: string | AsyncIterable<SDKUserMessage>;
  options: Options;
}) => Query;

export interface ControlSession {
  q: Query;
  /** push 一条用户消息，触发新一轮（不阻塞；CLI 侧排队处理）。 */
  push: (text: string) => void;
  /** 等待下一轮结束（收到该轮的 result 消息）。 */
  waitForTurn: () => Promise<void>;
}

export interface SessionExecutorEvents {
  message: [SDKMessage];
  status: [SessionStatus];
  error: [unknown];
}

/**
 * 长生命周期会话执行器：一份 query() 实例 + 消息泵。
 * 消息经 'message' 事件推送给上层（IPC 桥 / 消息检查器 tap）。
 */
export class SessionExecutor extends EventEmitter<SessionExecutorEvents> {
  private active: { q: Query; abort: AbortController; promise: Promise<void> } | null = null;
  private lastQuery: Query | null = null;
  private statusValue: SessionStatus = 'idle';

  constructor(private readonly createQuery: QueryFactory = defaultFactory) {
    super();
  }

  get status(): SessionStatus {
    return this.statusValue;
  }

  get isRunning(): boolean {
    return this.statusValue === 'running';
  }

  /** 运行中或最近一次完成的查询实例。供回退/换模型等控制面在空闲时继续使用。 */
  getQuery(): Query | null {
    return this.active?.q ?? this.lastQuery;
  }

  private setStatus(status: SessionStatus): void {
    this.statusValue = status;
    this.emit('status', status);
  }

  start(input: SessionStartInput): void {
    if (this.active) {
      throw new Error('已有进行中的查询，先中断或等待完成');
    }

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
      // 无 asyncUserInteraction 时 CLI 以 headless 模式自行裁决工具，canUseTool 不会被调用
      asyncUserInteraction: input.canUseTool !== undefined,
      mcpServers: input.mcpServers,
      hooks: input.hooks,
      settings: input.settings,
      tools: input.tools,
      disallowedTools: input.disallowedTools,
      strictMcpConfig: input.strictMcpConfig,
      systemPrompt: input.systemPrompt,
    };
    // SDK 契约：auth 属于 startDaemon() 配置，daemon 绑定查询不得在 options 中覆盖
    if (input.daemon) {
      options.daemon = input.daemon;
    } else if (input.auth) {
      options.auth = input.auth;
    }
    const q = this.createQuery({
      prompt: input.prompt,
      options,
    });

    this.lastQuery = q;
    this.setStatus('running');
    const promise = this.pump(q, abort);
    this.active = { q, abort, promise };
  }

  private async pump(q: Query, abort: AbortController): Promise<void> {
    try {
      for await (const msg of q) {
        this.emit('message', msg);
      }
      this.setStatus(abort.signal.aborted ? 'interrupted' : 'completed');
    } catch (error) {
      if (abort.signal.aborted) {
        this.setStatus('interrupted');
      } else {
        this.setStatus('failed');
        this.emit('error', error);
      }
    } finally {
      if (this.active?.abort === abort) {
        this.active = null;
      }
    }
  }

  /** 中断进行中的查询：abort 会话输入/输出 + 请求 SDK 侧中断当前轮次。 */
  async interrupt(): Promise<void> {
    const active = this.active;
    if (!active) return;
    active.abort.abort();
    await active.q.interrupt().catch(() => undefined);
    await active.promise;
  }

  /** 等待当前查询结束（场景步骤模块用它拿到确定性结果）。 */
  done(): Promise<SessionStatus> {
    if (this.statusValue !== 'running') return Promise.resolve(this.statusValue);
    return new Promise((resolve) => {
      const onStatus = (status: SessionStatus): void => {
        if (status !== 'running') {
          this.off('status', onStatus);
          resolve(status);
        }
      };
      this.on('status', onStatus);
    });
  }

  /**
   * 控制会话：以多轮模式打开一条长生命周期查询（传输保持打开），执行
   * setModel/rewind 等控制面调用（必要时 push 验证轮），结束后干净关闭。
   * 消息照常经 pump 推送（检查器可见），会话目标由 input.resume 指定。
   */
  async openControlSession<T>(
    input: Omit<SessionStartInput, 'prompt' | 'forkSession'>,
    op: (session: ControlSession) => Promise<T>,
  ): Promise<T> {
    if (this.active) {
      throw new Error('已有进行中的查询，先中断或等待完成');
    }

    const channel = new UserMessageChannel();
    const abort = new AbortController();
    const options: Options = {
      model: input.model,
      maxTurns: input.maxTurns,
      cwd: input.cwd,
      resume: input.resume,
      includePartialMessages: true,
      abortController: abort,
      canUseTool: input.canUseTool,
      asyncUserInteraction: input.canUseTool !== undefined,
      mcpServers: input.mcpServers,
      hooks: input.hooks,
      settings: input.settings,
      tools: input.tools,
      disallowedTools: input.disallowedTools,
      strictMcpConfig: input.strictMcpConfig,
      systemPrompt: input.systemPrompt,
    };
    if (input.daemon) {
      options.daemon = input.daemon;
    } else if (input.auth) {
      options.auth = input.auth;
    }

    const q = this.createQuery({ prompt: channel.iterable, options });
    this.lastQuery = q;
    this.setStatus('running');
    const promise = this.pump(q, abort);
    this.active = { q, abort, promise };

    let turnResolve: (() => void) | null = null;
    let turnReject: ((error: unknown) => void) | null = null;
    const onMessage = (msg: SDKMessage): void => {
      if (msg.type === 'result' && turnResolve) {
        const resolve = turnResolve;
        turnResolve = null;
        turnReject = null;
        resolve();
        this.setStatus('completed');
      }
    };
    const onError = (error: unknown): void => {
      if (turnReject) {
        const reject = turnReject;
        turnResolve = null;
        turnReject = null;
        reject(error);
      }
    };
    this.on('message', onMessage);
    this.on('error', onError);

    try {
      return await op({
        q,
        push: (text) => {
          this.setStatus('running');
          channel.push(userMessage(text));
        },
        waitForTurn: () =>
          new Promise<void>((resolve, reject) => {
            turnResolve = resolve;
            turnReject = reject;
          }),
      });
    } finally {
      this.off('message', onMessage);
      this.off('error', onError);
      channel.end();
      // 传输在 result+inputEnd 时自关闭；无轮/异常路径下兜底 abort 避免悬挂。
      // pump 的失败已通过 'error' 事件上报，此处不再向上抛（避免污染已成功的 op 结果）。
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
      if (this.active?.abort === abort) {
        this.active = null;
      }
    }
  }
}

const defaultFactory: QueryFactory = ({ prompt, options }) =>
  sdkQuery({ prompt, options });

/** 组装一条 SDKUserMessage（多轮模式 push 消息通道的载荷）。 */
export function userMessage(
  text: string,
  options?: { priority?: 'now' | 'next' | 'later'; uuid?: string },
): SDKUserMessage {
  return {
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    ...(options?.priority !== undefined ? { priority: options.priority } : {}),
    ...(options?.uuid !== undefined ? { uuid: options.uuid } : {}),
  };
}

/** push 驱动的异步消息队列：query() 的 AsyncIterable prompt 数据源。 */
export class UserMessageChannel {
  private readonly items: SDKUserMessage[] = [];
  private readonly waiters: ((item: SDKUserMessage | null) => void)[] = [];
  private ended = false;

  readonly iterable: AsyncIterable<SDKUserMessage> = (async function* (self: UserMessageChannel) {
    while (true) {
      const item = await self.dequeue();
      if (item === null) return;
      yield item;
    }
  })(this);

  push(item: SDKUserMessage): void {
    if (this.ended) throw new Error('消息通道已结束');
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter(item);
    } else {
      this.items.push(item);
    }
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const waiter of this.waiters.splice(0)) waiter(null);
  }

  private dequeue(): Promise<SDKUserMessage | null> {
    if (this.items.length > 0) return Promise.resolve(this.items.shift()!);
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}