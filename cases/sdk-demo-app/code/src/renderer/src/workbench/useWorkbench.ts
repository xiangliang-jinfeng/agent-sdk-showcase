import { useCallback, useEffect, useRef, useState } from 'react';
import { TranscriptAggregator } from '../../../shared/transcript';
import type { TranscriptItem } from '../../../shared/transcript';
import type { ChatPriority, PermissionModeDto } from '../../../shared/ipc';
import type { SDKMessage, ModelInfo, SDKSessionInfo } from '@qoder-ai/qoder-agent-sdk';
import {
  clearAliasPreference,
  getAliasPreference,
  saveAliasPreference,
} from '../credential-preference';

export interface CredSummary {
  alias: string;
  kind: 'accessToken' | 'serviceAccount';
  createdAt: string;
  updatedAt: string;
}

export interface SessionSummary {
  sessionId: string;
  summary: string;
  lastModified: number;
  firstPrompt?: string;
}

export interface ModelOption {
  value: string;
  displayName: string;
  description: string;
  isDefault?: boolean;
  source?: string;
}

export interface PendingApproval {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  receivedAt: number;
}

export type SessionStatus = 'idle' | 'running' | 'interrupted' | 'completed' | 'failed';

export interface InlineAuth {
  kind: 'accessToken' | 'serviceAccount';
  secret: string;
}

export function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface WireMessage {
  type?: string;
  session_id?: string;
}

/**
 * 工作台状态：会话消息（流式聚合）、认证、模型、权限审批、会话生命周期。
 * 全部 SDK 调用经 preload 白名单 IPC 进入 main 进程。
 */
export function useWorkbench(): {
  items: TranscriptItem[];
  status: SessionStatus;
  busy: boolean;
  appError: string | null;
  notice: string | null;
  credentials: CredSummary[];
  activeAlias: string | null;
  models: ModelOption[];
  selectedModel: string;
  modelError: string | null;
  mode: PermissionModeDto;
  allowlist: string[];
  pending: PendingApproval[];
  sessions: SessionSummary[];
  currentSession: { sessionId: string; label: string } | null;
  identity: { alias: string | null; inline: InlineAuth | null };
  refreshCredentials: () => Promise<void>;
  saveCredential: (alias: string, kind: InlineAuth['kind'], secret: string) => Promise<void>;
  removeCredential: (alias: string) => Promise<void>;
  useInlineAuth: (auth: InlineAuth) => void;
  useAlias: (alias: string | null) => void;
  refreshModels: () => Promise<void>;
  selectModel: (model: string) => Promise<void>;
  setPermissionMode: (mode: PermissionModeDto) => Promise<void>;
  saveAllowlist: (toolNames: string[]) => Promise<void>;
  decide: (id: string, behavior: 'allow' | 'deny') => Promise<void>;
  submit: (prompt: string, priority?: ChatPriority) => Promise<void>;
  interrupt: () => Promise<void>;
  newSession: () => void;
  refreshSessions: () => Promise<void>;
  restoreSession: (sessionId: string) => Promise<void>;
  forkSession: (sessionId: string) => Promise<void>;
  removeSession: (sessionId: string) => Promise<void>;
  rewindTo: (item: TranscriptItem) => Promise<void>;
  dismissError: () => void;
} {
  const [items, setItems] = useState<TranscriptItem[]>([]);
  const aggregatorRef = useRef<TranscriptAggregator | null>(null);
  if (aggregatorRef.current === null) {
    aggregatorRef.current = new TranscriptAggregator((list) => setItems([...list]));
  }

  const [status, setStatus] = useState<SessionStatus>('idle');
  const [appError, setAppError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [credentials, setCredentials] = useState<CredSummary[]>([]);
  // 初始即恢复上次的选择（切换视图 / 重启应用后不再要求重选）
  const [activeAlias, setActiveAlias] = useState<string | null>(() => getAliasPreference().alias);
  const inlineAuthRef = useRef<InlineAuth | null>(null);
  const [identity, setIdentity] = useState<{ alias: string | null; inline: InlineAuth | null }>(() => ({
    alias: getAliasPreference().alias,
    inline: null,
  }));

  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [modelError, setModelError] = useState<string | null>(null);

  const [mode, setModeValue] = useState<PermissionModeDto>('ask');
  const [allowlist, setAllowlist] = useState<string[]>([]);
  const [pending, setPending] = useState<PendingApproval[]>([]);

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [currentSession, setCurrentSession] = useState<{ sessionId: string; label: string } | null>(null);
  const resumeRef = useRef<{ sessionId: string; fork: boolean } | null>(null);
  const itemsRef = useRef<TranscriptItem[]>([]);
  itemsRef.current = items;

  // —— 一次性订阅：消息、状态、错误、审批请求 ——
  useEffect(() => {
    const offMessage = window.sdkDemo.session.onMessage((payload) => {
      const msg = payload as SDKMessage & WireMessage;
      aggregatorRef.current?.push(msg);
      // 全新会话的首条消息带回 session_id：后续轮次用 resume 保持同一会话
      const sid = typeof msg.session_id === 'string' ? msg.session_id : undefined;
      if (sid && !resumeRef.current) {
        resumeRef.current = { sessionId: sid, fork: false };
        setCurrentSession({ sessionId: sid, label: `会话 ${sid.slice(0, 8)}` });
      }
    });
    const offStatus = window.sdkDemo.session.onStatus((s) => {
      setStatus(s);
      if (s === 'running') {
        setAppError(null);
        setNotice(null);
      } else if (s === 'interrupted') {
        setNotice('当前回复已中断，可继续输入或回退；已排队的消息会继续处理。');
      }
    });
    const offError = window.sdkDemo.session.onError((payload) => {
      setAppError(`执行出错：${payload.message}`);
    });
    const offRequest = window.sdkDemo.permission.onRequest((payload) => {
      setPending((prev) => [...prev, { ...payload, receivedAt: Date.now() }]);
    });
    const offWithdrawn = window.sdkDemo.permission.onWithdrawn((payload) => {
      // 审批被主进程终结（30 秒超时 / 查询中断），而非渲染层点击裁决：撤掉对应卡片
      setPending((prev) => prev.filter((p) => p.id !== payload.id));
    });
    return () => {
      offMessage();
      offStatus();
      offError();
      offRequest();
      offWithdrawn();
    };
  }, []);

  // —— 凭据 ——
  const refreshCredentials = useCallback(async () => {
    try {
      setCredentials(await window.sdkDemo.credentials.list());
    } catch (error) {
      setAppError(`凭据清单读取失败：${errText(error)}`);
    }
  }, []);

  useEffect(() => {
    void refreshCredentials();
  }, [refreshCredentials]);

  // 偏好里的别名若已不存在（被删除/失效），清除偏好并回到未配置
  useEffect(() => {
    if (!activeAlias) return;
    if (credentials.length > 0 && !credentials.some((c) => c.alias === activeAlias)) {
      clearAliasPreference();
      setActiveAlias(null);
      inlineAuthRef.current = null;
      setIdentity({ alias: null, inline: null });
      setNotice('之前选择的凭据已不存在，请重新选择。');
    }
  }, [credentials, activeAlias]);

  const useAlias = useCallback((alias: string | null) => {
    setActiveAlias(alias);
    saveAliasPreference(alias);
    inlineAuthRef.current = null;
    setIdentity({ alias, inline: null });
  }, []);

  const saveCredential = useCallback(
    async (alias: string, kind: InlineAuth['kind'], secret: string) => {
      await window.sdkDemo.credentials.save({ alias, kind, secret });
      await refreshCredentials();
      // 保存后直接选中该凭据（选择持久化，后续切换/重启无需重选）
      useAlias(alias);
    },
    [refreshCredentials, useAlias],
  );

  const removeCredential = useCallback(async (alias: string) => {
    await window.sdkDemo.credentials.remove(alias);
    if (activeAlias === alias) {
      clearAliasPreference();
      setActiveAlias(null);
      inlineAuthRef.current = null;
      setIdentity({ alias: null, inline: null });
    }
    await refreshCredentials();
  }, [activeAlias, refreshCredentials]);

  const useInlineAuth = useCallback((auth: InlineAuth) => {
    inlineAuthRef.current = auth;
    setActiveAlias(null);
    setIdentity({ alias: null, inline: auth });
  }, []);

  // —— 模型 ——
  const refreshModels = useCallback(async () => {
    // daemon 冷启动尚未就绪时列表会失败：有限重试覆盖预热窗口（约 12 秒），
    // 仍失败才呈现错误，避免演示开场出现瞬时报错。
    const attempt = async (remaining: number): Promise<void> => {
      try {
        const list = (await window.sdkDemo.models.list()) as ModelInfo[];
        const options: ModelOption[] = list.map((m) => ({
          value: m.value,
          displayName: m.displayName,
          description: m.description ?? '',
          isDefault: m.isDefault,
          source: m.source,
        }));
        setModels(options);
        setSelectedModel((prev) =>
          prev && options.some((o) => o.value === prev) ? prev : (options.find((o) => o.isDefault) ?? options[0])?.value ?? '',
        );
        setModelError(null);
      } catch (error) {
        if (remaining > 0) {
          await new Promise((resolve) => setTimeout(resolve, 2500));
          await attempt(remaining - 1);
        } else {
          setModelError(`模型清单获取失败：${errText(error)}`);
        }
      }
    };
    await attempt(5);
  }, []);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  const selectModel = useCallback(async (model: string) => {
    setSelectedModel(model);
    setModelError(null);
    // 已有会话时同步到 SDK（下一次轮次生效）；否则仅作为新会话的选择
    if (!currentSession) return;
    try {
      await window.sdkDemo.models.switch({ model });
      setNotice(`模型已切换为 ${model}，后续轮次生效。`);
    } catch (error) {
      setModelError(errText(error));
    }
  }, [currentSession]);

  // —— 权限 ——
  const setPermissionMode = useCallback(async (m: PermissionModeDto) => {
    await window.sdkDemo.permission.setMode(m);
    setModeValue(m);
  }, []);

  const saveAllowlist = useCallback(async (toolNames: string[]) => {
    const { allowlist: next } = await window.sdkDemo.permission.setAllowlist({ toolNames });
    setAllowlist(next);
  }, []);

  const decide = useCallback(async (id: string, behavior: 'allow' | 'deny') => {
    await window.sdkDemo.permission.decide({ id, behavior });
    setPending((prev) => prev.filter((p) => p.id !== id));
  }, []);

  // —— 会话生命周期 ——
  const refreshSessions = useCallback(async () => {
    try {
      const list = (await window.sdkDemo.sessions.list()) as SDKSessionInfo[];
      setSessions(
        list.map((s) => ({
          sessionId: s.sessionId,
          summary: s.summary ?? '',
          lastModified: s.lastModified,
          firstPrompt: s.firstPrompt,
        })),
      );
    } catch (error) {
      setAppError(`会话列表读取失败：${errText(error)}`);
    }
  }, []);

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  const restoreSession = useCallback(async (sessionId: string) => {
    try {
      // 恢复目标改变：先关闭当前聊天通道，随后发送将按新会话 resume
      void window.sdkDemo.session.close().catch(() => undefined);
      const history = await window.sdkDemo.sessions.history({ sessionId });
      aggregatorRef.current?.reset();
      for (const entry of history) {
        aggregatorRef.current?.push(entry as unknown as SDKMessage);
      }
      resumeRef.current = { sessionId, fork: false };
      setCurrentSession({ sessionId, label: `会话 ${sessionId.slice(0, 8)}` });
      setNotice(`已恢复会话（${history.length} 条历史消息），继续输入即可续聊。`);
    } catch (error) {
      setAppError(`恢复会话失败：${errText(error)}`);
    }
  }, []);

  const forkSession = useCallback(async (sessionId: string) => {
    try {
      const result = await window.sdkDemo.sessions.fork({ sessionId });
      await restoreSession(result.sessionId);
      setNotice('已从历史会话分叉出新会话（原会话不受影响）。');
    } catch (error) {
      setAppError(`分叉会话失败：${errText(error)}`);
    }
  }, [restoreSession]);

  const newSessionInternal = useCallback(() => {
    // 收掉当前聊天通道：下一次发送将以全新会话打开（或按恢复目标 resume）
    void window.sdkDemo.session.close().catch(() => undefined);
    aggregatorRef.current?.reset();
    resumeRef.current = null;
    setCurrentSession(null);
    setNotice('已新建会话：下一次输入将开启全新会话。');
  }, []);

  const removeSession = useCallback(async (sessionId: string) => {
    await window.sdkDemo.sessions.remove({ sessionId });
    if (currentSession?.sessionId === sessionId) {
      newSessionInternal();
    }
    await refreshSessions();
  }, [currentSession, refreshSessions, newSessionInternal]);

  const rewindTo = useCallback(async (item: TranscriptItem) => {
    if (item.kind !== 'user-text' || !item.messageId) {
      setNotice('只能回退到用户消息位置。');
      return;
    }
    const index = itemsRef.current.findIndex((i) => i.id === item.id);
    try {
      const result = await window.sdkDemo.session.rewind({ messageId: item.messageId, scope: 'conversation' });
      if (index >= 0) aggregatorRef.current?.removeAfterIndex(index);
      const removed = result?.removedMessageIds?.length ?? 0;
      setNotice(`已回退到该消息（移除 ${removed} 条后续消息），下一轮从回退点继续。`);
    } catch (error) {
      setAppError(`回退失败：${errText(error)}`);
    }
  }, []);

  // —— 发送（SDK 原生优先级调度）、插话与中断 ——
  // 排队/插话由 SDK 按消息 priority 原生处理（next 安全边界排队 / now 打断当前轮），
  // 渲染层只负责提交；main 进程聊天通道保持打开，无需本地轮询或串行锁。
  const submit = useCallback(
    async (prompt: string, priority: ChatPriority = 'next') => {
      if (!identity.alias && !identity.inline) {
        setAppError('尚未配置凭据：请先保存认证凭据或提供临时凭据。');
        return;
      }
      try {
        await window.sdkDemo.session.send({
          prompt,
          priority,
          alias: activeAlias ?? undefined,
          auth: inlineAuthRef.current ?? undefined,
          model: selectedModel || undefined,
          resume: resumeRef.current?.sessionId,
          forkSession: resumeRef.current?.fork,
        });
        setAppError(null);
        if (priority === 'now') {
          setNotice('已插话发送（now）：立即打断当前回复并处理这条消息。');
        }
      } catch (error) {
        setAppError(`发送失败：${errText(error)}`);
      }
    },
    [identity.alias, identity.inline, activeAlias, selectedModel],
  );

  const interrupt = useCallback(async () => {
    try {
      const result = await window.sdkDemo.session.interrupt();
      if (result?.stillQueued) {
        setNotice(`已中断当前回复；还有 ${result.stillQueued} 条排队消息会继续处理。`);
      }
    } catch (error) {
      setAppError(`中断失败：${errText(error)}`);
    }
  }, []);

  return {
    items,
    status,
    busy: status === 'running',
    appError,
    notice,
    credentials,
    activeAlias,
    models,
    selectedModel,
    modelError,
    mode,
    allowlist,
    pending,
    sessions,
    currentSession,
    identity,
    refreshCredentials,
    saveCredential,
    removeCredential,
    useInlineAuth,
    useAlias,
    refreshModels,
    selectModel,
    setPermissionMode,
    saveAllowlist,
    decide,
    submit,
    interrupt,
    newSession: newSessionInternal,
    refreshSessions,
    restoreSession,
    forkSession,
    removeSession,
    rewindTo,
    dismissError: () => setAppError(null),
  };
}