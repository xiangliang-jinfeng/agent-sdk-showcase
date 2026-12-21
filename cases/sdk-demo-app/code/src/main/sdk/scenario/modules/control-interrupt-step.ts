import { query as sdkQuery, type Options, type SDKMessage } from '@qoder-ai/qoder-agent-sdk';
import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';
import type { QueryFactory } from '../../session-executor';

export interface ControlInterruptStepParams {
  op: 'setModel' | 'interrupt' | 'abortController';
  /** setModel 用：目标模型标识。 */
  model?: string;
  /** setModel 用：换模型后在同一会话上发起的验证轮 prompt（演示"下一轮生效"）。 */
  verifyPrompt?: string;
  /** interrupt / abortController 用：要发起的长查询 prompt。 */
  prompt?: string;
  /** 发起后多久执行中断/停止（毫秒，默认 4000）。 */
  afterMs?: number;
  timeoutMs?: number;
  summary?: string;
}

function resolveParams(ctx: StepContext): ControlInterruptStepParams {
  const params = ctx.step.params as unknown as ControlInterruptStepParams;
  const ops = ['setModel', 'interrupt', 'abortController'] as const;
  if (!ops.includes(params.op)) {
    throw new Error(`control-interrupt-step 的 params.op 必须是 ${ops.join(' / ')} 之一`);
  }
  if (params.op !== 'setModel' && (typeof params.prompt !== 'string' || !params.prompt.trim())) {
    throw new Error('control-interrupt-step 的 interrupt/abortController 需要 params.prompt');
  }
  return params;
}

/** setModel 未显式指定模型时：从 daemon 模型目录里挑一个可用的非默认模型（无则退回默认）。 */
async function pickModel(ctx: StepContext): Promise<string> {
  if (!ctx.daemon) {
    throw new Error('daemon 未就绪：自动选模型需要 startDaemon() 启动的守护进程');
  }
  const models = await ctx.daemon.getModels({ fetchStrategy: 'cache' });
  const enabled = models.filter((m) => m.isEnabled !== false);
  const target =
    enabled.find((m) => !m.isDefault) ?? enabled.find((m) => m.isDefault) ?? enabled[0];
  if (!target) {
    throw new Error('模型目录为空，无法演示 setModel');
  }
  return target.value;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * 控制与中断课：
 * - setModel：会话中途换模型（下一轮生效）
 * - interrupt：长查询运行中 Query.interrupt()，消息流立即停止
 * - abortController：options.abortController 直连模式，abort() 即停止任务
 */
export const controlInterruptStep = {
  api: 'query.setModel() / query.interrupt() / options.abortController',
  run: async (ctx: StepContext): Promise<StepOutcome> => {
    const params = resolveParams(ctx);
    const timeoutMs = params.timeoutMs ?? 120_000;
    const afterMs = params.afterMs ?? 4000;

    if (params.op === 'setModel') {
      const sessionId = ctx.resume;
      if (!sessionId) {
        return { ok: false, error: '当前无会话可换模型：请先执行一个查询步骤再演示 setModel' };
      }
      const model = params.model ?? (await pickModel(ctx));
      // 单轮查询在 result 后传输即关闭；换模型必须经多轮控制会话（传输保持打开）执行
      await ctx.executor.openControlSession(
        {
          auth: ctx.auth,
          daemon: ctx.daemon ?? undefined,
          model: ctx.model,
          cwd: ctx.sandboxDir,
          resume: sessionId,
          maxTurns: ctx.step.maxTurns,
          canUseTool: ctx.permission.canUseTool,
        },
        async (session) => {
          await session.q.setModel(model);
          ctx.tap.record(
            { op: 'setModel', model },
            { scope: ctx.scenario.id, direction: 'out', api: 'query.setModel()', stepId: ctx.step.id },
          );
          if (params.verifyPrompt) {
            const turn = session.waitForTurn();
            session.push(params.verifyPrompt);
            await turn;
          }
        },
      );
      return {
        ok: true,
        summary:
          params.summary ??
          `setModel('${model}') 已生效${params.verifyPrompt ? '，验证轮已用新模型回答' : '，下一轮查询将使用新模型'}`,
      };
    }

    const runPromise = (async (): Promise<StepOutcome> => {
      if (params.op === 'interrupt') {
        ctx.executor.start({
          prompt: params.prompt!,
          auth: ctx.auth,
          daemon: ctx.daemon ?? undefined,
          model: ctx.model,
          maxTurns: ctx.step.maxTurns,
          cwd: ctx.sandboxDir,
          resume: ctx.resume,
          canUseTool: ctx.permission.canUseTool,
        });
        await delay(afterMs, ctx.signal);
        if (ctx.signal.aborted) {
          return { ok: false, error: '场景已停止，中断演示中止' };
        }
        await ctx.executor.interrupt();
        const status = await ctx.executor.done();
        if (status !== 'interrupted') {
          return { ok: false, error: `interrupt() 后状态为 "${status}"，预期 interrupted` };
        }
        ctx.tap.record(
          { op: 'interrupt', afterMs },
          { scope: ctx.scenario.id, direction: 'out', api: 'query.interrupt()', stepId: ctx.step.id },
        );
        return {
          ok: true,
          summary: params.summary ?? `查询在 ${afterMs}ms 处被 interrupt() 打断，消息流随即停止`,
        };
      }

      // abortController：不经执行器，直连 SDK 演示「停止任务」的最小模式
      const abort = new AbortController();
      const options: Options = {
        model: ctx.model,
        maxTurns: ctx.step.maxTurns,
        cwd: ctx.sandboxDir,
        resume: ctx.resume,
        includePartialMessages: true,
        abortController: abort,
      };
      // SDK 契约：auth 属于 startDaemon() 配置，daemon 绑定查询不得在 options 中覆盖
      if (ctx.daemon) {
        options.daemon = ctx.daemon;
      } else {
        options.auth = ctx.auth;
      }
      const factory: QueryFactory = ctx.createQuery ?? (({ prompt, options: o }) => sdkQuery({ prompt, options: o }));
      const q = factory({ prompt: params.prompt!, options });
      const pump = (async (): Promise<number> => {
        let count = 0;
        for await (const msg of q) {
          count += 1;
          const sessionId = (msg as { session_id?: unknown }).session_id;
          ctx.tap.record(msg as SDKMessage, {
            scope: ctx.scenario.id,
            direction: 'in',
            api: 'options.abortController',
            stepId: ctx.step.id,
            ...(typeof sessionId === 'string' ? { sessionId } : {}),
          });
        }
        return count;
      })();
      await delay(afterMs, ctx.signal);
      if (ctx.signal.aborted) {
        abort.abort();
        return { ok: false, error: '场景已停止，任务停止演示中止' };
      }
      abort.abort();
      const count = await pump;
      ctx.tap.record(
        { op: 'abortController.abort', afterMs },
        { scope: ctx.scenario.id, direction: 'out', api: 'options.abortController', stepId: ctx.step.id },
      );
      return {
        ok: true,
        summary:
          params.summary ??
          `abortController.abort() 在 ${afterMs}ms 处停止任务，消息流共收到 ${count} 条后终止`,
      };
    })();

    return withTimeout(runPromise, timeoutMs, ctx);
  },
};

async function withTimeout(
  promise: Promise<StepOutcome>,
  timeoutMs: number,
  ctx: StepContext,
): Promise<StepOutcome> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<StepOutcome>((resolve) => {
        timer = setTimeout(() => {
          void ctx.executor.interrupt().finally(() => {
            resolve({ ok: false, error: `控制步骤超时（${timeoutMs}ms）` });
          });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('control-interrupt-step', controlInterruptStep);
