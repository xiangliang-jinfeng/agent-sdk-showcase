import { describe, expect, it, vi } from 'vitest';
import type {
  ForkSessionResult,
  Query,
  RewindResult,
  SDKSessionInfo,
  SessionMessage,
} from '@qoder-ai/qoder-agent-sdk';
import { SessionManager, type SessionManagerDeps } from '../../src/main/sdk/session-manager';

function makeDeps(overrides: Partial<SessionManagerDeps> = {}): SessionManagerDeps {
  return {
    listSessions: vi.fn(async () => [] as SDKSessionInfo[]),
    forkSession: vi.fn(async (): Promise<ForkSessionResult> => ({ sessionId: 'new-1' })),
    getSessionInfo: vi.fn(async () => ({ sessionId: 's1', summary: 'x', lastModified: 0 }) as SDKSessionInfo),
    getSessionMessages: vi.fn(async () => [] as SessionMessage[]),
    deleteSession: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('SessionManager 依赖透传', () => {
  it('list 透传过滤参数', async () => {
    const deps = makeDeps();
    const mgr = new SessionManager(deps);
    await mgr.list({ dir: '/work', limit: 10 });

    expect(deps.listSessions).toHaveBeenCalledWith({ dir: '/work', limit: 10 });
  });

  it('fork/history/remove 透传会话 ID', async () => {
    const deps = makeDeps();
    const mgr = new SessionManager(deps);

    await expect(mgr.fork('s-9')).resolves.toEqual({ sessionId: 'new-1' });
    expect(deps.forkSession).toHaveBeenCalledWith('s-9');

    await mgr.history('s-9');
    expect(deps.getSessionMessages).toHaveBeenCalledWith('s-9');

    await mgr.remove('s-9');
    expect(deps.deleteSession).toHaveBeenCalledWith('s-9');
  });
});

describe('SessionManager 恢复语义', () => {
  it('fork=true 生成 resume+forkSession 组合', () => {
    const mgr = new SessionManager(makeDeps());
    expect(mgr.resumeOptions({ sessionId: 's-1', fork: true })).toEqual({
      resume: 's-1',
      forkSession: true,
    });
  });

  it('fork=false 在原会话上继续', () => {
    const mgr = new SessionManager(makeDeps());
    expect(mgr.resumeOptions({ sessionId: 's-1', fork: false })).toEqual({
      resume: 's-1',
      forkSession: false,
    });
  });
});

describe('SessionManager 回退语义', () => {
  it('将目标用户消息 ID 与默认 conversation scope 传给运行中查询', async () => {
    const result: RewindResult = {
      status: 'success',
      targetUserMessageId: 'u-3',
      scope: 'conversation',
      removedMessageIds: ['m-4'],
    };
    const q = {
      rewind: vi.fn(async () => result),
    } as unknown as Query;

    const mgr = new SessionManager(makeDeps());
    await expect(mgr.rewind(q, 'u-3')).resolves.toEqual(result);
    expect(q.rewind).toHaveBeenCalledWith('u-3', { scope: 'conversation' });
  });

  it('scope=both 时连同文件一起回退', async () => {
    const result: RewindResult = {
      status: 'partial',
      targetUserMessageId: 'u-3',
      scope: 'both',
      filesChanged: ['a.txt'],
      removedMessageIds: [],
    };
    const q = {
      rewind: vi.fn(async () => result),
    } as unknown as Query;

    const mgr = new SessionManager(makeDeps());
    await mgr.rewind(q, 'u-3', 'both');
    expect(q.rewind).toHaveBeenCalledWith('u-3', { scope: 'both' });
  });

  it('无运行中查询时回退被明确拒绝', async () => {
    const mgr = new SessionManager(makeDeps());
    await expect(mgr.rewind(null, 'u-1')).rejects.toThrow(/不在运行中/);
  });
});