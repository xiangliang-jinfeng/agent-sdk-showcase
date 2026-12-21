import type { SessionMessage } from '@qoder-ai/qoder-agent-sdk';
import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';

export interface SessionApisStepParams {
  op: 'list' | 'history' | 'fork' | 'rewind';
  /** list 限定目录（默认当前沙箱）。 */
  dir?: string;
  /** history/fork/rewind 的目标会话；缺省用场景捕获的上一条会话 id。 */
  sessionId?: string;
  /** fork 的新会话标题。 */
  forkTitle?: string;
  /** fork 后在新会话上续问（演示 fork 分支独立于原会话）。 */
  continuePrompt?: string;
  /** rewind 目标用户消息 uuid；缺省取该会话第一条 user 消息。 */
  userMessageId?: string;
  /** rewind 范围（默认 conversation）。 */
  scope?: 'conversation' | 'files' | 'both';
  timeoutMs?: number;
  summary?: string;
}

function resolveParams(ctx: StepContext): SessionApisStepParams {
  const params = ctx.step.params as unknown as SessionApisStepParams;
  const ops = ['list', 'history', 'fork', 'rewind'] as const;
  if (!ops.includes(params.op)) {
    throw new Error(`session-apis-step 的 params.op 必须是 ${ops.join(' / ')} 之一`);
  }
  return params;
}

function needSessionId(params: SessionApisStepParams, ctx: StepContext): string {
  const id = params.sessionId ?? ctx.resume;
  if (!id) {
    throw new Error(`${params.op} 需要会话 id：请先执行一个查询步骤捕获 session_id`);
  }
  return id;
}

function typeCounts(messages: SessionMessage[]): string {
  const counts = new Map<string, number>();
  for (const m of messages) counts.set(m.type, (counts.get(m.type) ?? 0) + 1);
  return [...counts.entries()].map(([type, n]) => `${type}×${n}`).join('、');
}

/**
 * 会话管理课：listSessions / getSessionMessages / forkSession / Query.rewind 四组 API。
 * 数据全部来自 SDK 顶层会话函数与 Query 控制面，代码面板与执行行为一一对应。
 */
export const sessionApisStep = {
  api: 'listSessions() / getSessionMessages() / forkSession() / query.rewind()',
  run: async (ctx: StepContext): Promise<StepOutcome> => {
    const params = resolveParams(ctx);
    const timeoutMs = params.timeoutMs ?? 120_000;

    const runPromise = (async (): Promise<StepOutcome> => {
      switch (params.op) {
        case 'list': {
          const sessions = await ctx.sessions.list({
            dir: params.dir ?? ctx.sandboxDir,
            limit: 20,
          });
          const top = sessions
            .slice(0, 3)
            .map((s) => `「${s.summary.slice(0, 24)}」`)
            .join('、');
          return {
            ok: true,
            summary: params.summary ?? `listSessions 返回 ${sessions.length} 个会话${top ? `，最近：${top}` : ''}`,
          };
        }
        case 'history': {
          const sessionId = needSessionId(params, ctx);
          const messages = await ctx.sessions.history(sessionId);
          return {
            ok: true,
            summary:
              params.summary ??
              `getSessionMessages 返回 ${messages.length} 条消息（${typeCounts(messages)}）`,
          };
        }
        case 'fork': {
          const sessionId = needSessionId(params, ctx);
          const result = await ctx.sessions.fork(sessionId);
          ctx.tap.record(
            { op: 'forkSession', sourceSessionId: sessionId, forkedSessionId: result.sessionId },
            {
              scope: ctx.scenario.id,
              direction: 'out',
              api: 'forkSession()',
              stepId: ctx.step.id,
            },
          );
          if (!params.continuePrompt) {
            return {
              ok: true,
              summary: params.summary ?? `forkSession 生成新会话 ${result.sessionId.slice(0, 8)}…，原会话保持不变`,
            };
          }
          // 在 fork 出的分支上续问：验证分支独立、原会话不受影响
          let failure: string | undefined;
          const onError = (error: unknown): void => {
            failure = error instanceof Error ? error.message : String(error);
          };
          ctx.executor.on('error', onError);
          try {
            ctx.executor.start({
              prompt: params.continuePrompt,
              auth: ctx.auth,
              daemon: ctx.daemon ?? undefined,
              model: ctx.model,
              maxTurns: ctx.step.maxTurns,
              cwd: ctx.sandboxDir,
              resume: result.sessionId,
              canUseTool: ctx.permission.canUseTool,
            });
            const status = await ctx.executor.done();
            if (status !== 'completed' && status !== 'interrupted') {
              return {
                ok: false,
                error: failure ? `fork 分支续问失败：${failure}` : `fork 分支续问以状态 "${status}" 结束`,
              };
            }
            return {
              ok: true,
              summary:
                params.summary ??
                `已 fork 出 ${result.sessionId.slice(0, 8)}… 并在新分支上续问成功，原会话不受影响`,
            };
          } finally {
            ctx.executor.off('error', onError);
          }
        }
        case 'rewind': {
          const sessionId = needSessionId(params, ctx);
          const target = params.userMessageId ?? (await firstUserMessageId(ctx, sessionId));
          // 单轮查询在 result 后传输即关闭，回退必须在多轮控制会话（传输保持打开）上执行
          const result = await ctx.executor.openControlSession(
            {
              auth: ctx.auth,
              daemon: ctx.daemon ?? undefined,
              model: ctx.model,
              cwd: ctx.sandboxDir,
              resume: sessionId,
              canUseTool: ctx.permission.canUseTool,
            },
            (session) => session.q.rewind(target, { scope: params.scope ?? 'conversation' }),
          );
          ctx.tap.record(
            { op: 'rewind', sessionId, targetUserMessageId: target, result },
            {
              scope: ctx.scenario.id,
              direction: 'out',
              api: 'query.rewind()',
              stepId: ctx.step.id,
            },
          );
          if (result.status === 'rejected') {
            return { ok: false, error: `回退被拒绝：${result.error ?? '未知原因'}` };
          }
          const removed = result.removedMessageIds?.length ?? 0;
          return {
            ok: true,
            summary:
              params.summary ??
              `rewind 完成（${result.status}）：回退到用户消息 ${target.slice(0, 8)}… 之前，移除 ${removed} 条消息`,
          };
        }
      }
    })();

    return withTimeout(runPromise, timeoutMs);
  },
};

async function firstUserMessageId(ctx: StepContext, sessionId: string): Promise<string> {
  const messages = await ctx.sessions.history(sessionId);
  const user = messages.find((m) => m.type === 'user');
  if (!user) {
    throw new Error(`会话 ${sessionId} 中没有 user 消息，无法确定回退点`);
  }
  return user.uuid;
}

async function withTimeout(
  promise: Promise<StepOutcome>,
  timeoutMs: number,
): Promise<StepOutcome> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<StepOutcome>((resolve) => {
        timer = setTimeout(() => {
          resolve({ ok: false, error: `会话管理步骤超时（${timeoutMs}ms）` });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('session-apis-step', sessionApisStep);
