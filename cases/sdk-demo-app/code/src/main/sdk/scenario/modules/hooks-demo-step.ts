import {
  createSdkMcpServer,
  tool,
  type HookCallback,
  type Options,
  type PreToolUseHookInput,
} from '@qoder-ai/qoder-agent-sdk';
import { z } from 'zod';
import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';

export interface HooksDemoStepParams {
  prompt: string;
  /** 本步 PreToolUse 钩子的裁决：allow 放行 / deny 拦截。 */
  decision: 'allow' | 'deny';
  /** 只拦截匹配的工具（如 '*' 拦截全部；默认 '*'）。 */
  matcher?: string;
  timeoutMs?: number;
  summary?: string;
}

function resolveParams(ctx: StepContext): HooksDemoStepParams {
  const params = ctx.step.params as unknown as HooksDemoStepParams;
  if (typeof params.prompt !== 'string' || params.prompt.trim().length === 0) {
    throw new Error('hooks-demo-step 需要 params.prompt（字符串）');
  }
  if (params.decision !== 'allow' && params.decision !== 'deny') {
    throw new Error('hooks-demo-step 的 params.decision 必须是 allow / deny');
  }
  return params;
}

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
    ],
  });

/**
 * Hooks 课：options.hooks 注册 PreToolUse 回调，在工具执行前拦截。
 * 钩子把每次拦截事件写入检查器（tap），并按 params.decision 放行或拒绝。
 */
export const hooksDemoStep = {
  api: 'query() + options.hooks[PreToolUse]',
  run: async (ctx: StepContext): Promise<StepOutcome> => {
    const params = resolveParams(ctx);
    const timeoutMs = params.timeoutMs ?? 120_000;

    const interceptCount = { value: 0 };
    const hook: HookCallback = async (input, toolUseID) => {
      const hookInput = input as PreToolUseHookInput;
      interceptCount.value += 1;
      ctx.tap.record(
        {
          hookEvent: 'PreToolUse',
          toolName: hookInput.tool_name,
          toolUseId: toolUseID ?? hookInput.tool_use_id,
          decision: params.decision,
        },
        {
          scope: ctx.scenario.id,
          direction: 'in',
          api: 'options.hooks.PreToolUse',
          stepId: ctx.step.id,
        },
      );
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse' as const,
          permissionDecision: params.decision,
          permissionDecisionReason:
            params.decision === 'deny'
              ? '演示 hooks 拦截：PreToolUse 钩子拒绝了该工具调用'
              : '演示 hooks 放行：PreToolUse 钩子批准了该工具调用',
        },
      };
    };
    const hooks: Options['hooks'] = {
      PreToolUse: [
        {
          matcher: params.matcher ?? '*',
          hooks: [hook],
        },
      ],
    };

    const runPromise = (async (): Promise<StepOutcome> => {
      let failure: string | undefined;
      const onError = (error: unknown): void => {
        failure = error instanceof Error ? error.message : String(error);
      };
      ctx.executor.on('error', onError);
      try {
        // 本课聚焦 PreToolUse 钩子：权限通道设为自动批准，裁决演示全部交给钩子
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
          mcpServers: { 'sdk-demo-tools': demoToolsServer() },
          hooks,
        });
        const status = await ctx.executor.done();
        if (status !== 'completed' && status !== 'interrupted') {
          return {
            ok: false,
            error: failure ? `查询失败：${failure}` : `查询以状态 "${status}" 结束`,
          };
        }
        return {
          ok: true,
          summary:
            params.summary ??
            `PreToolUse 钩子共拦截 ${interceptCount.value} 次工具调用（${params.decision === 'deny' ? '全部拒绝' : '全部放行'}），拦截事件已写入检查器`,
        };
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
            resolve({ ok: false, error: `hooks 步骤超时（${timeoutMs}ms）` });
          });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('hooks-demo-step', hooksDemoStep);
