import type { SDKMessage } from '@qoder-ai/qoder-agent-sdk';
import { stripDsmlTags } from '../../../../shared/dsml';
import { registerStepModule, type StepContext, type StepOutcome } from '../step-modules';

export interface StreamingStepParams {
  prompt: string;
  timeoutMs?: number;
  summary?: string;
  /** 步骤可用的内置工具白名单；流式课默认 []（纯文本输出，不诱导模型调用工具）。 */
  tools?: string[];
  /** 覆盖默认的禁用名单（默认已禁 MCP 网关系统工具）。 */
  disallowedTools?: string[];
}

/** CLI 的系统级 MCP 网关工具：即使 tools: [] 也常在工具列表里，需另行禁用。 */
const DISALLOWED_SYSTEM_TOOLS = ['mcp_call', 'mcp_get', 'mcp_list'];

/**
 * 追加到 CLI 预设的系统提示：工具已被禁用，提醒模型勿习惯性地试图查资料
 * 或以文本形式「演」工具调用（部分模型会幻觉出 DSML 标记文本）。
 */
const STREAMING_SYSTEM_APPEND =
  '本次对话为纯文本流式输出演示，你没有任何可用的工具。请直接以纯文本作答，' +
  '不要尝试查看文件、目录或调用任何工具，也不要输出任何工具调用命令或标记。';

function resolveParams(ctx: StepContext): StreamingStepParams {
  const params = ctx.step.params as unknown as StreamingStepParams;
  if (typeof params.prompt !== 'string' || params.prompt.trim().length === 0) {
    throw new Error('streaming-step 需要 params.prompt（字符串）');
  }
  return params;
}

interface DeltaStat {
  deltas: number;
  /** 清洗 DSML 标记后的累计字符数（工具禁令的兜底：即使模型幻觉出标记也不计入统计）。 */
  chars: number;
  /** 清洗后的最近一段输出，用于摘要预览。 */
  lastSnippet: string;
}

function isTextDelta(msg: SDKMessage): { text: string } | null {
  if (msg.type !== 'stream_event') return null;
  const event = msg.event as
    | { type?: string; delta?: { type?: string; text?: unknown } }
    | undefined;
  if (event?.type !== 'content_block_delta') return null;
  if (event.delta?.type !== 'text_delta' || typeof event.delta.text !== 'string') return null;
  return { text: event.delta.text };
}

/**
 * 流式输出课：统计 includePartialMessages 推送的文本增量，
 * 直观展示「打字机效果」的数据来源（stream_event → content_block_delta → text_delta）。
 */
export const streamingStep = {
  api: 'query() + includePartialMessages',
  run: async (ctx: StepContext): Promise<StepOutcome> => {
    const params = resolveParams(ctx);
    const timeoutMs = params.timeoutMs ?? 120_000;

    const stat: DeltaStat = { deltas: 0, chars: 0, lastSnippet: '' };
    // 完整拼接后才能可靠清洗 DSML 标签（标签可能被增量切分）
    let rawText = '';
    const onMessage = (msg: SDKMessage): void => {
      const delta = isTextDelta(msg);
      if (!delta) return;
      stat.deltas += 1;
      rawText += delta.text;
    };

    const runPromise = (async (): Promise<StepOutcome> => {
      let failure: string | undefined;
      const onError = (error: unknown): void => {
        failure = error instanceof Error ? error.message : String(error);
      };
      ctx.executor.on('message', onMessage);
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
          // 默认禁用内置工具：本课是纯文本流式课，模型不加载工具就不会发起
          // Bash/Grep 等调用（否则会被场景严格默认策略拒绝，产生误导性的报错卡片）
          tools: params.tools ?? [],
          // MCP 相关能力整体关闭：daemon 会自动发现宿主全局配置文件里的 MCP
          // servers（与本课无关），strictMcpConfig 阻断该发现，disallowedTools
          // 禁用窥探 MCP 的网关工具，保证模型只能纯文本作答。
          disallowedTools: params.disallowedTools ?? DISALLOWED_SYSTEM_TOOLS,
          mcpServers: {},
          strictMcpConfig: true,
          systemPrompt: { type: 'preset', preset: 'qodercli', append: STREAMING_SYSTEM_APPEND },
        });
        const status = await ctx.executor.done();
        if (status !== 'completed' && status !== 'interrupted') {
          return {
            ok: false,
            error: failure ? `查询失败：${failure}` : `查询以状态 "${status}" 结束`,
          };
        }
        const cleanText = stripDsmlTags(rawText);
        stat.chars = cleanText.length;
        stat.lastSnippet = cleanText.slice(-60).replace(/\s+/g, ' ').trim();
        // 统计是步骤的教学目标：params.summary 仅作前缀，不覆盖统计内容
        const stats = `收到 ${stat.deltas} 个文本增量（text_delta），累计约 ${stat.chars} 字符；末段：「${stat.lastSnippet}」`;
        return {
          ok: true,
          summary: params.summary ? `${params.summary}：${stats}` : stats,
        };
      } finally {
        ctx.executor.off('message', onMessage);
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
            resolve({ ok: false, error: `流式输出步骤超时（${timeoutMs}ms）` });
          });
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

registerStepModule('streaming-step', streamingStep);
