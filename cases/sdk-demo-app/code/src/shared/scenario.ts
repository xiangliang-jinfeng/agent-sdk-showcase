import type { SDKMessage } from '@qoder-ai/qoder-agent-sdk';
import { z } from 'zod';

/**
 * 场景定义 JSON schema（数据驱动：新增场景=新增定义文件，不改应用代码）。
 * 每步声明讲解文案、展示代码（含 API 注解）与要执行的步骤模块名及参数。
 * 该模块同时被 main（加载/校验/执行）与 renderer（目录与播放 UI）使用，是定义的唯一事实源。
 */

export const annotationSchema = z.object({
  /** 代码片段中出现的字面 token（用于在代码面板定位高亮）。 */
  token: z.string().trim().min(1).max(80),
  /** 注解文本：说明该 API 调用的作用、关键参数与注意事项。 */
  text: z.string().trim().min(1).max(500),
});
export type ScenarioAnnotation = z.infer<typeof annotationSchema>;

export const scenarioStepSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9._-]+$/, '步骤 id 只允许字母数字与 ._-'),
    title: z.string().trim().min(1).max(120),
    /** 讲解文案（步骤执行前展示）。 */
    narration: z.string().trim().min(1),
    /** 步骤模块名：必须是引擎已注册的模块（loader 校验阶段核对）。 */
    module: z.string().trim().min(1),
    /** 模块参数（透传给步骤模块）。 */
    params: z.record(z.unknown()).default({}),
    /** 展示用代码片段（含 API 注解 token）。 */
    code: z.string().trim().min(1),
    annotations: z.array(annotationSchema).max(40).default([]),
    /** 步骤级轮数/预算上限（同时兼容场景级 default），控制演示消耗。 */
    maxTurns: z.number().int().positive().optional(),
    maxBudgetUsd: z.number().positive().optional(),
    /** 步骤执行超时（毫秒），防止现场演示卡死。 */
    timeoutMs: z.number().int().positive().max(600_000).optional(),
  })
  .strict();
export type ScenarioStep = z.infer<typeof scenarioStepSchema>;

export const scenarioSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9._-]+$/, '场景 id 只允许字母数字与 ._-'),
    title: z.string().trim().min(1).max(160),
    /** 教学目标。 */
    goal: z.string().trim().min(1).max(2000),
    /** 覆盖的 SDK API 清单（目录页展示）。 */
    apis: z.array(z.string().trim().min(1)).min(1).max(100),
    steps: z.array(scenarioStepSchema).min(1).max(100),
  })
  .strict();
export type ScenarioDefinition = z.infer<typeof scenarioSchema>;

/** 播放模式：手动逐步推进 / 自动播放（步间停顿后自动下一步）。 */
export type PlaybackMode = 'manual' | 'auto';
export type ScenarioPhase = 'idle' | 'running' | 'paused' | 'done';
export type ScenarioStepStatus = 'pending' | 'running' | 'success' | 'failure' | 'skipped';

export interface ScenarioStepState {
  stepId: string;
  status: ScenarioStepStatus;
  summary?: string;
  error?: string;
}

export interface ScenarioStateSnapshot {
  scenarioId: string;
  phase: ScenarioPhase;
  playback: PlaybackMode;
  /** 当前（或最近失败）步骤在 steps 数组中的下标。 */
  currentStepIndex: number;
  steps: ScenarioStepState[];
}

/** 主进程 → 渲染进程：场景会话内的一条 SDK 消息。 */
export interface ScenarioMessageEventPayload {
  stepId: string;
  sessionId?: string;
  msg: SDKMessage;
}

export interface ScenarioLoadError {
  /** 出错的定义文件（相对其所在目录）。 */
  file: string;
  message: string;
}

export interface ScenarioLoadResult {
  scenarios: ScenarioDefinition[];
  errors: ScenarioLoadError[];
}