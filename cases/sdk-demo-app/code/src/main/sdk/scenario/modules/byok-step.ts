import type { ModelInfo } from '@qoder-ai/qoder-agent-sdk';
import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';

export interface ByokStepParams {
  op: 'models' | 'providers' | 'validate';
  /** validate 用：provider 标识（如 openai / deepseek）。 */
  provider?: string;
  /** validate 用：第三方模型标识。 */
  model?: string;
  /** validate 用：占位 API Key（仅演示参数，绝不写日志/摘要）。 */
  apiKey?: string;
  timeoutMs?: number;
  summary?: string;
}

function resolveParams(ctx: StepContext): ByokStepParams {
  const params = ctx.step.params as unknown as ByokStepParams;
  const ops = ['models', 'providers', 'validate'] as const;
  if (!ops.includes(params.op)) {
    throw new Error(`byok-step 的 params.op 必须是 ${ops.join(' / ')} 之一`);
  }
  if (params.op === 'validate' && (!params.provider || !params.model || !params.apiKey)) {
    throw new Error('byok-step 的 validate 需要 params.provider / model / apiKey');
  }
  return params;
}

function requireDaemon(ctx: StepContext) {
  if (!ctx.daemon) {
    throw new Error('daemon 未就绪：BYOK 能力需要 startDaemon() 启动的守护进程');
  }
  return ctx.daemon;
}

function formatModels(models: ModelInfo[]): string {
  const def = models.find((m) => m.isDefault);
  const byok = models.filter((m) => m.source && m.source !== 'system').length;
  return `getModels 返回 ${models.length} 个模型${def ? `，默认：${def.displayName}（${def.value}）` : ''}${
    byok ? `，其中 BYOK/组织模型 ${byok} 个` : ''
  }`;
}

/**
 * BYOK 课：daemon.getModels / getByokConfig / validateByokModel 三组账号级查询面。
 * 全部经 daemon（startDaemon 的凭据作用域）执行，不占用会话；api_key 仅在调用参数中传递，绝不落日志。
 */
export const byokStep = {
  api: 'daemon.getModels() / getByokConfig() / validateByokModel()',
  run: async (ctx: StepContext): Promise<StepOutcome> => {
    const params = resolveParams(ctx);
    const timeoutMs = params.timeoutMs ?? 120_000;

    const runPromise = (async (): Promise<StepOutcome> => {
      const daemon = requireDaemon(ctx);
      switch (params.op) {
        case 'models': {
          const models = await daemon.getModels({ fetchStrategy: 'cache' });
          ctx.tap.record(
            { op: 'getModels', count: models.length },
            { scope: ctx.scenario.id, direction: 'in', api: 'daemon.getModels()', stepId: ctx.step.id },
          );
          return { ok: true, summary: params.summary ?? formatModels(models) };
        }
        case 'providers': {
          const providers = await daemon.getByokConfig();
          ctx.tap.record(
            { op: 'getByokConfig', providers: providers.map((p) => p.key) },
            { scope: ctx.scenario.id, direction: 'in', api: 'daemon.getByokConfig()', stepId: ctx.step.id },
          );
          const names = providers.slice(0, 8).map((p) => p.key).join('、');
          return {
            ok: true,
            summary:
              params.summary ??
              `BYOK 提供商目录共 ${providers.length} 家${names ? `：${names}${providers.length > 8 ? '…' : ''}` : ''}`,
          };
        }
        case 'validate': {
          const ok = await daemon.validateByokModel({
            provider: params.provider!,
            model: params.model!,
            api_key: params.apiKey!,
          });
          // 安全红线：api_key 与校验输入不进摘要与检查器，只记录布尔结果
          ctx.tap.record(
            { op: 'validateByokModel', provider: params.provider, model: params.model, success: ok },
            { scope: ctx.scenario.id, direction: 'in', api: 'daemon.validateByokModel()', stepId: ctx.step.id },
          );
          return {
            ok: true,
            summary:
              params.summary ??
              `validateByokModel(${params.provider}/${params.model}) → ${ok ? '通过' : '未通过'}`,
          };
        }
      }
    })();

    return withTimeout(runPromise, timeoutMs);
  },
};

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
          resolve({ ok: false, error: `BYOK 步骤超时（${timeoutMs}ms）` });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('byok-step', byokStep);
