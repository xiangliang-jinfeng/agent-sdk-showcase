import { createSdkMcpServer, tool } from '@qoder-ai/qoder-agent-sdk';
import { z } from 'zod';
import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';
import type { DecisionMode, ToolDecision } from '../../permissions';

export interface ToolsPermissionStepParams {
  prompt: string;
  /** 本步生效的审批模式。 */
  mode: DecisionMode;
  /** allowlist 模式下的工具名白名单（MCP 工具用真实名 mcp__<server>__<tool>；通道内部会把 CLI 上报的 mcp_call 映射回真实名）。 */
  allowlist?: string[];
  /** ask 模式的脚本化裁决队列（FIFO，按工具名匹配，'*' 兜底；MCP 工具同样用真实名）。 */
  decisions?: Array<{ tool: string; behavior: ToolDecision['behavior']; message?: string }>;
  timeoutMs?: number;
  summary?: string;
}

function resolveParams(ctx: StepContext): ToolsPermissionStepParams {
  const params = ctx.step.params as unknown as ToolsPermissionStepParams;
  if (typeof params.prompt !== 'string' || params.prompt.trim().length === 0) {
    throw new Error('tools-permission-step 需要 params.prompt（字符串）');
  }
  const modes: readonly DecisionMode[] = ['auto-approve', 'allowlist', 'ask'];
  if (!modes.includes(params.mode)) {
    throw new Error(`tools-permission-step 的 params.mode 必须是 ${modes.join(' / ')} 之一`);
  }
  return params;
}

/** 演示工具：随查询注册（进程内 MCP），输入输出都走 tool_use/tool_result 消息。 */
const demoToolsServer = () =>
  createSdkMcpServer({
    name: 'sdk-demo-tools',
    tools: [
      tool(
        'add_numbers',
        '计算两个整数之和',
        { a: z.number().int(), b: z.number().int() },
        async ({ a, b }) => ({
          content: [{ type: 'text' as const, text: String(a + b) }],
        }),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'echo',
        '原样返回传入文本',
        { text: z.string() },
        async ({ text }) => ({
          content: [{ type: 'text' as const, text }],
        }),
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });

/**
 * 工具与权限课：tool() 注册进程内工具 + canUseTool 三模式。
 * 每步先配置权限通道（模式/白名单/脚本化裁决），再发起会触发工具调用的查询。
 */
export const toolsPermissionStep = {
  api: 'query() + tool() + canUseTool',
  run: async (ctx: StepContext): Promise<StepOutcome> => {
    const params = resolveParams(ctx);
    const timeoutMs = params.timeoutMs ?? 120_000;

    ctx.permission.clearDecisionQueue();
    ctx.permission.setMode(params.mode);
    if (params.allowlist) ctx.permission.setAllowlist(params.allowlist);
    for (const d of params.decisions ?? []) {
      ctx.permission.enqueueDecision(d.tool, {
        behavior: d.behavior,
        message: d.message,
      });
    }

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
          model: ctx.model,
          maxTurns: ctx.step.maxTurns,
          cwd: ctx.sandboxDir,
          resume: ctx.resume,
          canUseTool: ctx.permission.canUseTool,
          mcpServers: { 'sdk-demo-tools': demoToolsServer() },
        });
        const status = await ctx.executor.done();
        if (status !== 'completed' && status !== 'interrupted') {
          return {
            ok: false,
            error: failure ? `查询失败：${failure}` : `查询以状态 "${status}" 结束`,
          };
        }
        return { ok: true, summary: params.summary ?? '查询完成' };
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
            resolve({ ok: false, error: `工具权限步骤超时（${timeoutMs}ms）` });
          });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('tools-permission-step', toolsPermissionStep);
