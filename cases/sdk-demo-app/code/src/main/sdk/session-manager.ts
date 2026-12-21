import {
  deleteSession as sdkDeleteSession,
  forkSession as sdkForkSession,
  getSessionInfo as sdkGetSessionInfo,
  getSessionMessages as sdkGetSessionMessages,
  listSessions as sdkListSessions,
  type ForkSessionResult,
  type ListSessionsOptions,
  type Options,
  type Query,
  type RewindResult,
  type RewindScope,
  type SDKSessionInfo,
  type SessionMessage,
} from '@qoder-ai/qoder-agent-sdk';

export interface SessionManagerDeps {
  listSessions: typeof sdkListSessions;
  forkSession: typeof sdkForkSession;
  getSessionInfo: typeof sdkGetSessionInfo;
  getSessionMessages: typeof sdkGetSessionMessages;
  deleteSession: typeof sdkDeleteSession;
}

const defaultDeps: SessionManagerDeps = {
  listSessions: sdkListSessions,
  forkSession: sdkForkSession,
  getSessionInfo: sdkGetSessionInfo,
  getSessionMessages: sdkGetSessionMessages,
  deleteSession: sdkDeleteSession,
};

export interface ResumeSpec {
  sessionId: string;
  /** true 时复制成新会话继续；false 时在原会话上继续。 */
  fork: boolean;
}

/**
 * 会话管理封装：列表 / 信息 / 分叉 / 历史读取 / 恢复参数 / 回退。
 * 恢复= `query({ options: { resume, forkSession } })`；回退= 运行中 `Query.rewind()`。
 */
export class SessionManager {
  constructor(private readonly deps: SessionManagerDeps = defaultDeps) {}

  list(options?: ListSessionsOptions): Promise<SDKSessionInfo[]> {
    return this.deps.listSessions(options);
  }

  info(sessionId: string): Promise<SDKSessionInfo | undefined> {
    return this.deps.getSessionInfo(sessionId);
  }

  fork(sessionId: string): Promise<ForkSessionResult> {
    return this.deps.forkSession(sessionId);
  }

  history(sessionId: string): Promise<SessionMessage[]> {
    return this.deps.getSessionMessages(sessionId);
  }

  remove(sessionId: string): Promise<void> {
    return this.deps.deleteSession(sessionId);
  }

  /** 生成恢复会话所需的 SDK Options 片段，交给 SessionExecutor 启动。 */
  resumeOptions(spec: ResumeSpec): Pick<Options, 'resume' | 'forkSession'> {
    return {
      resume: spec.sessionId,
      forkSession: spec.fork,
    };
  }

  /** 将运行中的会话回退到目标用户消息之前；scope 默认只回退对话。 */
  rewind(
    q: Query | null,
    targetUserMessageId: string,
    scope: RewindScope = 'conversation',
  ): Promise<RewindResult> {
    if (!q) {
      return Promise.reject(new Error('会话不在运行中，无法回退'));
    }
    return q.rewind(targetUserMessageId, { scope });
  }
}