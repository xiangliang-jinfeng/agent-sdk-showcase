import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';

export interface RunQueryStepParams {
  prompt: string;
  /** 覆盖执行器默认模型。 */
  model?: string;
  /** 覆盖自动续接的会话 id。 */
  resume?: string;
  forkSession?: boolean;
  /** 等待查询完成的超时（默认 120s）。 */
  timeoutMs?: number;
  /** 成功后的摘要文案（默认"查询完成"）。 */
  summary?: string;
}

function resolveParams(ctx: StepContext): RunQueryStepParams {
  const params = ctx.step.params as unknown as RunQueryStepParams;
  if (typeof params.prompt !== 'string' || params.prompt.trim().length === 0) {
    throw new Error('run-query-step 需要 params.prompt（字符串）');
  }
  return params;
}

/**
 * 通用查询步骤：在场景专属执行器中发起一次 query() 并等待其结束。
 * 支持跨步骤续接（runner 捕获的会话 id 或 params.resume 显式指定）与步骤级轮数/预算上限。
 */
export const runQueryStep = {
  api: 'query()',
  run: async (ctx: StepContext): Promise<StepOutcome> => {
    const params = resolveParams(ctx);
    const timeoutMs = params.timeoutMs ?? 120_000;

    const runPromise = (async (): Promise<StepOutcome> => {
      let failure: string | undefined;
      const onError = (error: unknown): void => {
        failure = error instanceof Error ? error.message : String(error);
      };
      ctx.executor.on('error', onError);
      try {
        ctx.executor.start({
          prompt: params.prompt,
          auth: ctx.auth,
          daemon: ctx.daemon ?? undefined,
          model: params.model ?? ctx.model,
          maxTurns: ctx.step.maxTurns,
          cwd: ctx.sandboxDir,
          resume: params.resume ?? ctx.resume,
          forkSession: params.forkSession ?? false,
          canUseTool: ctx.permission.canUseTool,
        });
        // 预算上限：SDK 的 USD 预算只经 Goal API（setGoal.creditsBudget，需 goal_v1 能力）。
        // 缺失该能力时明确报错，而不是静默忽略声明。
        if (ctx.step.maxBudgetUsd != null) {
          const query = ctx.executor.getQuery();
          if (!query || typeof query.setGoal !== 'function') {
            return { ok: false, error: '该 CLI 不支持 goal_v1 能力，无法应用步骤预算上限' };
          }
          try {
            await query.setGoal({ creditsBudget: ctx.step.maxBudgetUsd });
          } catch (error) {
            return {
              ok: false,
              error: `设置步骤预算上限失败：${error instanceof Error ? error.message : String(error)}`,
            };
          }
        }
        const status = await ctx.executor.done();
        if (status === 'completed' || status === 'interrupted') {
          return { ok: true, summary: params.summary ?? '查询完成' };
        }
        return {
          ok: false,
          error: failure ? `查询失败：${failure}` : `查询以状态 "${status}" 结束`,
        };
      } finally {
        ctx.executor.off('error', onError);
      }
    })();

    return withTimeout(runPromise, timeoutMs, ctx, '查询步骤超时');
  },
};

async function withTimeout(
  promise: Promise<StepOutcome>,
  timeoutMs: number,
  ctx: StepContext,
  timeoutMessage: string,
): Promise<StepOutcome> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<StepOutcome>((resolve) => {
        timer = setTimeout(() => {
          void ctx.executor.interrupt().finally(() => {
            resolve({ ok: false, error: `${timeoutMessage}（${timeoutMs}ms）` });
          });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('run-query-step', runQueryStep);