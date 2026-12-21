import type { AuthOptions, Daemon } from '@qoder-ai/qoder-agent-sdk';
import type { MessageTap } from '../message-tap';
import type { PermissionDecisionChannel } from '../permissions';
import type { QueryFactory, SessionExecutor } from '../session-executor';
import type { SessionManager } from '../session-manager';
import type { ScenarioDefinition, ScenarioStep } from '../../../shared/scenario';

/**
 * 步骤模块：随应用编译、注册进引擎的 TypeScript 函数。
 * 场景定义文件只声明模块名与参数，绝不执行定义文件里的任意代码。
 */

export interface StepOutcome {
  ok: boolean;
  /** 步骤完成摘要（播放页展示一行结论）。 */
  summary?: string;
  error?: string;
}

export interface StepContext {
  scenario: ScenarioDefinition;
  step: ScenarioStep;
  /** 沙箱工作目录（userData/demo-sandbox/<scenario-id>/，作为查询 cwd）。 */
  sandboxDir: string;
  auth: AuthOptions;
  daemon: Daemon | null;
  model?: string;
  /** 场景专属执行器（与工作台会话隔离）。 */
  executor: SessionExecutor;
  /** 场景专属权限通道（默认逐次询问，比工作台更严格）。 */
  permission: PermissionDecisionChannel;
  sessions: SessionManager;
  tap: MessageTap;
  /** 场景内捕获的上一条会话 id（供后续步骤继续同一会话）。 */
  resume?: string;
  signal: AbortSignal;
  /** 直连 SDK 的查询工厂（不经执行器的步骤模块用；默认 sdkQuery，测试可注入）。 */
  createQuery?: QueryFactory;
}

export type StepModuleFn = (ctx: StepContext) => Promise<StepOutcome>;

export interface StepModuleDefinition {
  /** tap 条目上的 API 调用点标签，如 'query()'。 */
  api: string;
  run: StepModuleFn;
}

/** 引擎步骤模块注册表：loader 校验阶段核对场景引用的模块名。 */
export const stepModuleRegistry = new Map<string, StepModuleDefinition>();

export function registerStepModule(name: string, definition: StepModuleDefinition): void {
  if (stepModuleRegistry.has(name)) {
    throw new Error(`步骤模块 "${name}" 重复注册`);
  }
  stepModuleRegistry.set(name, definition);
}

export function listStepModuleNames(): string[] {
  return [...stepModuleRegistry.keys()];
}