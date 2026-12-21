import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { CanUseTool, PermissionResult } from '@qoder-ai/qoder-agent-sdk';

export type DecisionMode = 'auto-approve' | 'allowlist' | 'ask';

export const APPROVAL_TIMEOUT_MS = 30_000 as const;

/**
 * CLI 把所有 MCP 工具统一上报为 mcp_call，真实工具名（mcp__<server>__<tool>）在 input.toolName。
 * 白名单/裁决队列按实际工具名匹配，否则 MCP 工具永远无法命中课程预置的裁决。
 */
function effectiveToolName(toolName: string, input: Record<string, unknown>): string {
  if (toolName === 'mcp_call' && typeof input.toolName === 'string') {
    return input.toolName;
  }
  return toolName;
}

export interface PendingToolRequest {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
}

export type ToolDecision =
  | { behavior: 'allow' }
  | { behavior: 'deny'; message?: string };

export interface PermissionDecisionChannelEvents {
  request: [PendingToolRequest];
  /** 审批未由渲染层裁决即被终结（30 秒超时 / 查询中断）：渲染层据此撤掉审批卡。 */
  withdrawn: [{ id: string; reason: 'timeout' | 'aborted' }];
}

interface PendingEntry {
  resolve: (result: PermissionResult) => void;
  timer: NodeJS.Timeout;
}

/** 脚本化决策（场景引擎用）：按 FIFO 匹配工具名，'*' 匹配全部。 */
interface QueuedDecision {
  matcher: string;
  decision: ToolDecision;
}

/**
 * 权限决策通道：实现 SDK `canUseTool` 回调，三模式（自动批准/允许列表/逐次询问）。
 * 逐次询问的裁决由渲染进程审批 UI 经 IPC 回填；30 秒超时或查询中断一律默认拒绝。
 * 场景引擎可预置决策队列（enqueueDecision），使剧本化演示无需人工点审批即可确定性地跑完。
 */
export class PermissionDecisionChannel {
  private mode: DecisionMode = 'ask';
  private readonly allowlist = new Set<string>();
  private readonly pending = new Map<string, PendingEntry>();
  private readonly queue: QueuedDecision[] = [];
  /** 逐次询问路径下无预置裁决时的兜底策略（场景引擎=立即拒绝；工作台=null→30 秒超时询问）。 */
  private ungatedPolicy: ToolDecision | null = null;
  readonly events = new EventEmitter<PermissionDecisionChannelEvents>();

  getMode(): DecisionMode {
    return this.mode;
  }

  setMode(mode: DecisionMode): void {
    this.mode = mode;
  }

  setAllowlist(toolNames: readonly string[]): void {
    this.allowlist.clear();
    for (const name of toolNames) this.allowlist.add(name);
  }

  getAllowlist(): string[] {
    return [...this.allowlist];
  }

  hasPendingRequests(): boolean {
    return this.pending.size > 0;
  }

  /** 预置下一个匹配工具名的裁决（'*' 兜底全部）；FIFO 消费，仅作用于"逐次询问"路径。 */
  enqueueDecision(toolName: string, decision: ToolDecision): void {
    this.queue.push({ matcher: toolName, decision });
  }

  clearDecisionQueue(): void {
    this.queue.length = 0;
  }

  /** 设置逐次询问路径下无预置裁决时的兜底策略；传 null 恢复 30 秒超时询问。 */
  setUngatedPolicy(decision: ToolDecision | null): void {
    this.ungatedPolicy = decision;
  }

  readonly canUseTool: CanUseTool = (toolName, input, options) => {
    if (this.mode === 'auto-approve') {
      return Promise.resolve({ behavior: 'allow' });
    }
    const effective = effectiveToolName(toolName, input);
    if (this.mode === 'allowlist' && this.allowlist.has(effective)) {
      return Promise.resolve({ behavior: 'allow' });
    }
    return this.askUser(toolName, input, options.signal);
  };

  /** 渲染进程经 IPC 回填裁决；返回 false 表示请求已不存在（超时/中断）。 */
  decide(id: string, decision: ToolDecision): boolean {
    const entry = this.pending.get(id);
    if (!entry) return false;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(decision.behavior === 'allow'
      ? { behavior: 'allow' }
      : { behavior: 'deny', message: decision.message ?? '演示者拒绝了该工具调用' });
    return true;
  }

  private askUser(
    toolName: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<PermissionResult> {
    return new Promise((resolve) => {
      const id = randomUUID();
      const effective = effectiveToolName(toolName, input);
      // 脚本化决策优先：命中队列即按剧本裁决（事件照常广播，供检查器/转写展示）
      const queuedIndex = this.queue.findIndex(
        (q) => q.matcher === '*' || q.matcher === effective,
      );
      if (queuedIndex >= 0) {
        const queued = this.queue.splice(queuedIndex, 1)[0]!;
        this.events.emit('request', { id, toolName, input });
        resolve(
          queued.decision.behavior === 'allow'
            ? { behavior: 'allow' }
            : { behavior: 'deny', message: queued.decision.message ?? '演示者拒绝了该工具调用' },
        );
        return;
      }
      // 兜底策略（场景引擎严格默认）：事件照常广播，按策略立即裁决，不进入 30 秒等待
      if (this.ungatedPolicy) {
        this.events.emit('request', { id, toolName, input });
        resolve(
          this.ungatedPolicy.behavior === 'allow'
            ? { behavior: 'allow' }
            : { behavior: 'deny', message: this.ungatedPolicy.message ?? '未预置该工具裁决，默认拒绝' },
        );
        return;
      }
      const entry: PendingEntry = {
        resolve,
        timer: setTimeout(() => {
          if (this.pending.delete(id)) {
            this.events.emit('withdrawn', { id, reason: 'timeout' });
            resolve({ behavior: 'deny', message: '审批超时，默认拒绝' });
          }
        }, APPROVAL_TIMEOUT_MS),
      };
      signal.addEventListener('abort', () => {
        if (this.pending.delete(id)) {
          clearTimeout(entry.timer);
          this.events.emit('withdrawn', { id, reason: 'aborted' });
          resolve({ behavior: 'deny', message: '查询已中断，该工具调用未获批准' });
        }
      });
      this.pending.set(id, entry);
      this.events.emit('request', { id, toolName, input });
    });
  }
}