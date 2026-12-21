import { createSdkMcpServer, tool } from '@qoder-ai/qoder-agent-sdk';
import { z } from 'zod';
import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';

export interface McpCalculatorStepParams {
  prompt: string;
  timeoutMs?: number;
  summary?: string;
}

function resolveParams(ctx: StepContext): McpCalculatorStepParams {
  const params = ctx.step.params as unknown as McpCalculatorStepParams;
  if (typeof params.prompt !== 'string' || params.prompt.trim().length === 0) {
    throw new Error('mcp-calculator-step 需要 params.prompt（字符串）');
  }
  return params;
}

/** 进程内 MCP 计算器：工具定义、协议握手与执行全部在 SDK 进程内完成，不派生任何子进程。 */
const calculatorServer = () =>
  createSdkMcpServer({
    name: 'sdk-calculator',
    version: '1.0.0',
    tools: [
      tool(
        'add',
        '两个整数相加',
        { a: z.number().int(), b: z.number().int() },
        async ({ a, b }) => ({
          content: [{ type: 'text' as const, text: String(a + b) }],
        }),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'multiply',
        '两个整数相乘',
        { a: z.number().int(), b: z.number().int() },
        async ({ a, b }) => ({
          content: [{ type: 'text' as const, text: String(a * b) }],
        }),
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });

/**
 * MCP 课：createSdkMcpServer() 在宿主进程内注册一个计算器 MCP 服务器，
 * 其返回的配置对象直接挂到 options.mcpServers，模型即可调用 add/multiply。
 */
export const mcpCalculatorStep = {
  api: 'createSdkMcpServer() + options.mcpServers',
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
        // 本课聚焦 MCP 机制：审批模式设为自动批准，避免权限流程抢戏
        ctx.permission.setMode('auto-approve');
        ctx.executor.start({
          prompt: params.prompt,
          auth: ctx.auth,
          daemon: ctx.daemon ?? undefined,
          model: ctx.model,
          maxTurns: ctx.step.maxTurns,
          cwd: ctx.sandboxDir,
          resume: ctx.resume,
          canUseTool: ctx.permission.canUseTool,
          mcpServers: { 'sdk-calculator': calculatorServer() },
        });
        const status = await ctx.executor.done();
        if (status !== 'completed' && status !== 'interrupted') {
          return {
            ok: false,
            error: failure ? `查询失败：${failure}` : `查询以状态 "${status}" 结束`,
          };
        }
        return { ok: true, summary: params.summary ?? 'MCP 工具调用完成' };
      } finally {
        ctx.executor.off('error', onError);
      }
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
            resolve({ ok: false, error: `MCP 步骤超时（${timeoutMs}ms）` });
          });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('mcp-calculator-step', mcpCalculatorStep);
