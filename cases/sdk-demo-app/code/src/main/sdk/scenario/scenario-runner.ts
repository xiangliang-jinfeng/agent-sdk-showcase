import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthOptions, Daemon } from '@qoder-ai/qoder-agent-sdk';
import { MessageTap, sanitizeScopeName } from '../message-tap';
import { PermissionDecisionChannel } from '../permissions';
import { SessionExecutor, type SessionStatus } from '../session-executor';
import type { SessionManager } from '../session-manager';
import { stepModuleRegistry, type StepContext, type StepOutcome } from './step-modules';
import type {
  PlaybackMode,
  ScenarioDefinition,
  ScenarioMessageEventPayload,
  ScenarioPhase,
  ScenarioStateSnapshot,
  ScenarioStep,
  ScenarioStepState,
} from '../../../shared/scenario';

export type { PlaybackMode, ScenarioPhase, ScenarioStateSnapshot };

export interface ScenarioRunnerEvents {
  message: [ScenarioMessageEventPayload];
  state: [ScenarioStateSnapshot];
  /** 步骤/执行器级错误（含步骤失败，播放页据此暂停）。 */
  error: [string];
}

export interface ScenarioRunnerDeps {
  /** 沙箱根目录（userData/demo-sandbox）；每次运行创建 <scenario-id>/ 子目录作为 cwd。 */
  sandboxRoot: string;
  tap: MessageTap;
  sessions: SessionManager;
  /** 动态获取 daemon（应用启动后才就绪）。 */
  getDaemon: () => Daemon | null;
  model?: string;
  /** 自动播放时步间停顿（毫秒）。 */
  autoAdvanceDelayMs?: number;
  /** 测试注入：场景专属执行器工厂（默认新建 SessionExecutor，与工作台隔离）。 */
  createExecutor?: () => SessionExecutor;
  createPermission?: () => PermissionDecisionChannel;
}

export interface ScenarioRunOptions {
  auth: AuthOptions;
  model?: string;
  playback?: PlaybackMode;
}

/**
 * 场景执行器：按定义步骤顺序执行注册的步骤模块。
 * 每次运行使用专属 SessionExecutor 与权限通道（与工作台完全隔离）；
 * 所有消息/步骤生命周期经 tap 采集（scope=场景 id、stepId=步骤 id，供检查器关联）；
 * 步骤失败即暂停（自动播放停止），支持重试/跳过/停止。
 */
export class ScenarioRunner extends EventEmitter<ScenarioRunnerEvents> {
  private scenario: ScenarioDefinition | null = null;
  private phaseValue: ScenarioPhase = 'idle';
  private playback: PlaybackMode = 'manual';
  private steps: ScenarioStepState[] = [];
  private currentStepIndex = -1;
  private executor: SessionExecutor | null = null;
  private permission: PermissionDecisionChannel | null = null;
  private lastSessionId: string | undefined;
  private auth: AuthOptions | null = null;
  private model: string | undefined;
  private abort: AbortController | null = null;
  private advanceTimer: NodeJS.Timeout | null = null;
  private executing = false;

  private readonly autoAdvanceDelayMs: number;

  constructor(private readonly deps: ScenarioRunnerDeps) {
    super();
    this.autoAdvanceDelayMs = deps.autoAdvanceDelayMs ?? 1500;
    // 'error' 事件仅是通知（失败态已体现在 state 快照里），兜底监听避免无订阅者时 EventEmitter 抛异常打断流程
    this.on('error', () => undefined);
  }

  get phase(): ScenarioPhase {
    return this.phaseValue;
  }

  getState(): ScenarioStateSnapshot {
    return {
      scenarioId: this.scenario?.id ?? '',
      phase: this.phaseValue,
      playback: this.playback,
      currentStepIndex: this.currentStepIndex,
      steps: this.steps.map((s) => ({ ...s })),
    };
  }

  /** 开始一次场景运行；若已有运行则先停止。 */
  start(scenario: ScenarioDefinition, options: ScenarioRunOptions): void {
    if (this.phaseValue !== 'idle') this.stop();

    this.scenario = scenario;
    this.auth = options.auth;
    this.model = options.model ?? this.deps.model;
    this.playback = options.playback ?? 'manual';
    this.steps = scenario.steps.map((s) => ({ stepId: s.id, status: 'pending' as const }));
    this.currentStepIndex = -1;
    this.lastSessionId = undefined;
    this.abort = new AbortController();
    this.executor = (this.deps.createExecutor ?? (() => new SessionExecutor()))();
    this.permission = (this.deps.createPermission ?? (() => new PermissionDecisionChannel()))();
    // 场景严格默认：逐次询问路径下未预置裁决的工具调用立即拒绝（工作台为 30 秒超时询问）
    this.permission.setUngatedPolicy({
      behavior: 'deny',
      message: '场景未预置该工具裁决，按场景沙箱严格默认拒绝',
    });

    this.wireExecutor();
    this.phaseValue = 'running';

    // 无论手动/自动，开始即执行第一个待执行步骤（否则手动模式下点「开始」后无任何输出）。
    // 两种模式的差异只在步间推进：自动模式由 runStep 尾部计时器继续推进。
    this.runStep(0);
  }

  /** 手动模式：执行下一个待执行步骤（一次一步）。 */
  next(): void {
    if (this.phaseValue !== 'running' || this.executing || !this.scenario) return;
    const index = this.findNextIndex();
    if (index >= 0) this.runStep(index);
  }

  /** 失败暂停后重试当前步骤。 */
  retry(): void {
    if (this.phaseValue !== 'paused' || this.executing || !this.scenario) return;
    const step = this.steps[this.currentStepIndex];
    if (step && step.status === 'failure') {
      this.phaseValue = 'running';
      this.runStep(this.currentStepIndex);
    }
  }

  /** 失败暂停后跳过当前步骤（不执行）；跳过后回到可推进状态（自动模式继续自动推进）。 */
  skip(): void {
    if (this.phaseValue !== 'paused' || this.executing || !this.scenario) return;
    const step = this.steps[this.currentStepIndex];
    if (!step || step.status !== 'failure') return;
    step.status = 'skipped';
    step.error = undefined;
    this.phaseValue = 'running';
    if (this.playback === 'auto') {
      const next = this.findNextIndex();
      if (next >= 0) {
        this.advanceTimer = setTimeout(() => {
          this.advanceTimer = null;
          if (this.phaseValue === 'running' && !this.executing) {
            this.runStep(next);
          }
        }, this.autoAdvanceDelayMs);
        this.advanceTimer.unref?.();
        return;
      }
      this.phaseValue = 'done';
    }
    this.emitState();
  }

  /** 切换播放模式：切手动即暂停自动推进；切自动则从当前边界继续推进。 */
  setPlayback(mode: PlaybackMode): void {
    if (this.playback === mode) return;
    this.playback = mode;
    if (this.advanceTimer) {
      clearTimeout(this.advanceTimer);
      this.advanceTimer = null;
    }
    if (mode === 'auto' && this.phaseValue === 'running' && !this.executing && this.scenario) {
      const index = this.findNextIndex();
      if (index >= 0) this.runStep(index);
    } else {
      this.emitState();
    }
  }

  /** 停止运行：中断进行中的查询、清空定时器，回到 idle。 */
  stop(): void {
    if (this.advanceTimer) {
      clearTimeout(this.advanceTimer);
      this.advanceTimer = null;
    }
    this.abort?.abort();
    const executor = this.executor;
    if (executor && executor.isRunning) {
      void executor.interrupt().catch(() => undefined);
    }
    this.executor = null;
    this.permission = null;
    this.scenario = null;
    this.auth = null;
    this.steps = [];
    this.currentStepIndex = -1;
    this.executing = false;
    this.phaseValue = 'idle';
    this.emitState();
  }

  private findNextIndex(): number {
    if (this.currentStepIndex < 0) return 0;
    for (let i = this.currentStepIndex + 1; i < this.steps.length; i++) {
      if (this.steps[i]!.status === 'pending') return i;
    }
    return -1;
  }

  private sandboxDirFor(scenario: ScenarioDefinition): string {
    const dir = join(this.deps.sandboxRoot, sanitizeScopeName(scenario.id));
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  private wireExecutor(): void {
    const executor = this.executor;
    const permission = this.permission;
    if (!executor || !permission) return;

    executor.on('message', (msg) => {
      const sessionId = (msg as { session_id?: unknown }).session_id;
      const stepId = this.currentStep()?.id ?? '';
      if (typeof sessionId === 'string') this.lastSessionId = sessionId;
      this.deps.tap.record(msg, {
        scope: this.scenario!.id,
        direction: 'in',
        api: this.currentStep()?.module,
        stepId: stepId || undefined,
        ...(typeof sessionId === 'string' ? { sessionId } : {}),
      });
      this.emit('message', { stepId, msg, ...(typeof sessionId === 'string' ? { sessionId } : {}) });
    });
    executor.on('status', (status: SessionStatus) => {
      this.deps.tap.record({ status }, {
        scope: this.scenario!.id,
        direction: 'in',
        api: this.currentStep()?.module,
        stepId: this.currentStep()?.id,
        kind: 'lifecycle',
      });
    });
    executor.on('error', (error) => {
      const message = error instanceof Error ? error.message : String(error);
      this.deps.tap.record(
        { executorError: message },
        {
          scope: this.scenario!.id,
          direction: 'in',
          api: this.currentStep()?.module,
          stepId: this.currentStep()?.id,
          kind: 'lifecycle',
        },
      );
      this.emit('error', `场景会话错误：${message}`);
    });
    permission.events.on('request', (request) => {
      this.deps.tap.record(request, {
        scope: this.scenario!.id,
        direction: 'in',
        api: 'canUseTool',
        stepId: this.currentStep()?.id,
      });
    });
  }

  private currentStep(): ScenarioStep | undefined {
    const scenario = this.scenario;
    if (!scenario || this.currentStepIndex < 0) return undefined;
    return scenario.steps[this.currentStepIndex];
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }

  private buildContext(step: ScenarioStep): StepContext {
    const scenario = this.scenario!;
    return {
      scenario,
      step,
      sandboxDir: this.sandboxDirFor(scenario),
      auth: this.auth!,
      daemon: this.deps.getDaemon(),
      model: this.model,
      executor: this.executor!,
      permission: this.permission!,
      sessions: this.deps.sessions,
      tap: this.deps.tap,
      resume: this.lastSessionId,
      signal: this.abort?.signal ?? new AbortController().signal,
    };
  }

  private runStep(index: number): void {
    const scenario = this.scenario;
    const step = scenario?.steps[index];
    if (!scenario || !step || this.executing) return;

    this.executing = true;
    this.currentStepIndex = index;
    this.steps[index] = { stepId: step.id, status: 'running' };
    const module = stepModuleRegistry.get(step.module);
    this.emitState();
    this.deps.tap.record(
      { stepId: step.id, status: 'running' },
      {
        scope: scenario.id,
        direction: 'out',
        api: module?.api ?? step.module,
        stepId: step.id,
        kind: 'lifecycle',
      },
    );

    void (async (): Promise<void> => {
      let outcome: StepOutcome;
      try {
        if (!module) throw new Error(`步骤模块 "${step.module}" 未注册`);
        outcome = await module.run(this.buildContext(step));
      } catch (error) {
        outcome = {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      this.executing = false;
      // 步骤执行期间被 stop()：不再写任何状态
      if (this.phaseValue === 'idle' || this.scenario !== scenario) return;

      if (!outcome.ok) {
        this.steps[index] = {
          stepId: step.id,
          status: 'failure',
          error: outcome.error ?? '步骤执行失败',
        };
        this.phaseValue = 'paused';
        this.deps.tap.record(
          { stepId: step.id, status: 'failure', error: this.steps[index]!.error },
          { scope: scenario.id, direction: 'out', api: module?.api, stepId: step.id, kind: 'lifecycle' },
        );
        this.emit('error', `步骤「${step.title}」失败：${this.steps[index]!.error}`);
        this.emitState();
        if (this.executor?.isRunning) {
          await this.executor.interrupt().catch(() => undefined);
        }
        return;
      }

      this.steps[index] = {
        stepId: step.id,
        status: 'success',
        summary: outcome.summary,
      };
      this.deps.tap.record(
        { stepId: step.id, status: 'success', summary: outcome.summary ?? '' },
        { scope: scenario.id, direction: 'out', api: module?.api, stepId: step.id, kind: 'lifecycle' },
      );

      if (index + 1 >= scenario.steps.length) {
        this.phaseValue = 'done';
        this.emitState();
        return;
      }
      if (this.playback === 'auto') {
        this.advanceTimer = setTimeout(() => {
          this.advanceTimer = null;
          if (this.phaseValue === 'running' && !this.executing) {
            this.runStep(index + 1);
          }
        }, this.autoAdvanceDelayMs);
        this.advanceTimer.unref?.();
      }
      this.emitState();
    })();
  }
}