import { useEffect, useState } from 'react';
import type { ScenarioDefinition, ScenarioStateSnapshot } from '../../../shared/scenario';
import { TranscriptView } from '../workbench/TranscriptView';
import { CodePanel } from './CodePanel';
import { useScenario } from './useScenario';
import styles from './ScenarioSection.module.css';

const PHASE_LABEL: Record<ScenarioStateSnapshot['phase'], string> = {
  idle: '未运行',
  running: '运行中',
  paused: '已暂停',
  done: '已完成',
};

const STEP_STATUS_LABEL: Record<string, string> = {
  pending: '待执行',
  running: '执行中',
  success: '成功',
  failure: '失败',
  skipped: '已跳过',
};

const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 中文序数（第一步/第二步…）；超出字表时退回数字。 */
function cnOrdinal(index: number): string {
  return CN_NUM[index] ?? String(index + 1);
}

function StatusIcon({ status }: { status: string }): React.JSX.Element {
  return <span className={`${styles.stepIcon} ${styles[`icon-${status}`]}`}>{STEP_STATUS_LABEL[status] ?? status}</span>;
}

export function ScenarioSection({
  onStepSelect,
}: {
  onStepSelect?: (stepId: string) => void;
}): React.JSX.Element {
  const scenario = useScenario();
  const [viewStepId, setViewStepId] = useState<string | null>(null);

  const state = scenario.state;
  const runningScenarioId = state && state.phase !== 'idle' ? state.scenarioId : null;

  // 视图默认跟随当前执行步骤；手动点击步骤后固定在该步骤，直到切换到新的执行步骤
  useEffect(() => {
    if (state && state.phase !== 'idle') {
      setViewStepId(state.steps[state.currentStepIndex]?.stepId ?? null);
    }
  }, [state?.scenarioId, state?.currentStepIndex, state?.steps[state.currentStepIndex]?.status]);

  const viewStep =
    scenario.selected?.steps.find((s) => s.id === viewStepId) ??
    scenario.selected?.steps[state?.currentStepIndex ?? 0] ??
    null;

  // 本步实际发送给模型的提示词（query 类步骤模块的 params.prompt）：
  // 转写区只回显模型回答，不展示提示词，观众需要看到提问才能理解回答结构从哪来
  const stepPrompt =
    viewStep && typeof viewStep.params?.prompt === 'string' && viewStep.params.prompt.trim().length > 0
      ? viewStep.params.prompt
      : null;

  const currentStepState = viewStep ? state?.steps.find((s) => s.stepId === viewStep.id) : undefined;
  const stepTranscript = viewStep ? (scenario.stepItems[viewStep.id] ?? []) : [];

  const canStart =
    scenario.selected !== null && scenario.credentials.length > 0 && scenario.alias !== null;
  const busy = state?.phase === 'running' && state.steps.some((s) => s.status === 'running');

  const selectStep = (stepId: string): void => {
    setViewStepId(stepId);
    onStepSelect?.(stepId);
  };

  const scenarioList = scenario.catalog?.scenarios ?? [];

  return (
    <div className={styles.section}>
      <aside className={styles.catalog}>
        <div className={styles.catalogHeader}>场景目录</div>
        {scenario.catalogError && <div className={styles.catalogError}>目录加载失败：{scenario.catalogError}</div>}
        {(scenario.catalog?.errors ?? []).map((error) => (
          <div key={`${error.file}-${error.message}`} className={styles.defError}>
            <span className={styles.defErrorFile}>{error.file}</span>
            <span>{error.message}</span>
          </div>
        ))}
        {scenarioList.map((item, index) => (
          <ScenarioCard
            key={item.id}
            item={item}
            lesson={index + 1}
            active={item.id === runningScenarioId}
            selected={item.id === scenario.selectedId}
            onSelect={() => {
              scenario.selectScenario(item.id);
              setViewStepId(null);
            }}
          />
        ))}
        {scenarioList.length === 0 && !scenario.catalogError && (
          <div className={styles.catalogEmpty}>暂无可用场景（内置 scenarios/ 目录缺少定义文件）</div>
        )}
      </aside>

      <div className={styles.playback}>
        {!scenario.selected ? (
          <div className={styles.noSelection}>从左侧选择一个场景开始</div>
        ) : (
          <>
            <div className={styles.scenarioHead}>
              <div className={styles.scenarioTitle}>{scenario.selected.title}</div>
              <div className={styles.scenarioGoal}>{scenario.selected.goal}</div>
              <div className={styles.apiTags}>
                {scenario.selected.apis.map((api) => (
                  <span key={api} className={styles.apiTag}>{api}</span>
                ))}
              </div>
            </div>

            <div className={styles.controls}>
              <select
                className={styles.aliasSelect}
                value={scenario.alias ?? ''}
                onChange={(e) => scenario.setAlias(e.target.value || null)}
              >
                <option value="">选择凭据…</option>
                {scenario.credentials.map((cred) => (
                  <option key={cred.alias} value={cred.alias}>
                    {cred.alias}
                  </option>
                ))}
              </select>
              {scenario.credentials.length === 0 && (
                <span className={styles.aliasHint}>请先到工作台「认证设置」保存凭据</span>
              )}
              <div className={styles.playbackToggle}>
                <button
                  type="button"
                  className={`${styles.modeBtn} ${scenario.state?.playback === 'manual' ? styles.modeActive : ''}`}
                  onClick={() => void scenario.setPlayback('manual')}
                >
                  手动
                </button>
                <button
                  type="button"
                  className={`${styles.modeBtn} ${scenario.state?.playback === 'auto' ? styles.modeActive : ''}`}
                  onClick={() => void scenario.setPlayback('auto')}
                >
                  自动
                </button>
              </div>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={!canStart || busy}
                onClick={() => void scenario.start(scenario.selected!.id, scenario.state?.playback ?? 'manual')}
              >
                开始
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={!state || state.phase === 'idle' || busy}
                onClick={() => void scenario.next()}
              >
                下一步
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={state?.phase !== 'paused' || currentStepState?.status !== 'failure'}
                onClick={() => void scenario.retry()}
              >
                重试
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={state?.phase !== 'paused' || currentStepState?.status !== 'failure'}
                onClick={() => void scenario.skip()}
              >
                跳过
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={!state || state.phase === 'idle'}
                onClick={() => void scenario.stop()}
              >
                停止
              </button>
              {state && <span className={styles.phaseBadge}>{PHASE_LABEL[state.phase]}</span>}
            </div>

            {scenario.startError && <div className={styles.errorStrip}>启动失败：{scenario.startError}</div>}
            {scenario.scenarioError && <div className={styles.errorStrip}>{scenario.scenarioError}</div>}

            <div className={styles.stepStrip}>
              {scenario.selected.steps.map((step, index) => {
                const stepState = state?.steps.find((s) => s.stepId === step.id);
                return (
                  <button
                    key={step.id}
                    type="button"
                    className={`${styles.stepChip} ${viewStep?.id === step.id ? styles.stepChipActive : ''}`}
                    onClick={() => selectStep(step.id)}
                  >
                    <span className={styles.stepIndex}>第{cnOrdinal(index)}步</span>
                    <span className={styles.stepChipTitle}>{step.title}</span>
                    {stepState && <StatusIcon status={stepState.status} />}
                  </button>
                );
              })}
            </div>

            {viewStep && (
              <div className={styles.stepDetail}>
                <div className={styles.narration}>{viewStep.narration}</div>
                {stepPrompt && (
                  <div className={styles.promptStrip}>
                    <div className={styles.promptLabel}>提示词</div>
                    <div className={styles.promptText}>{stepPrompt}</div>
                  </div>
                )}
                <CodePanel code={viewStep.code} annotations={viewStep.annotations} />
                {currentStepState?.status === 'failure' && (
                  <div className={styles.errorStrip}>步骤失败：{currentStepState.error}</div>
                )}
                {currentStepState?.status === 'success' && currentStepState.summary && (
                  <div className={styles.summaryStrip}>✓ {currentStepState.summary}</div>
                )}
                <div className={styles.transcriptWrap}>
                  <TranscriptView
                    items={stepTranscript}
                    emptyTitle="本步骤暂无输出"
                    emptyHint="执行该步骤后，SDK 消息与结果会实时出现在这里；右侧检查器可看到带步骤关联的原始消息。"
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ScenarioCard({
  item,
  lesson,
  active,
  selected,
  onSelect,
}: {
  item: ScenarioDefinition;
  lesson: number;
  active: boolean;
  selected: boolean;
  onSelect: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`${styles.card} ${active ? styles.cardActive : ''} ${selected ? styles.cardSelected : ''}`}
      onClick={onSelect}
    >
      <div className={styles.cardTitle}>
        <span className={styles.cardLesson}>第{cnOrdinal(lesson - 1)}课</span>
        <span className={styles.cardTitleText}>{item.title}</span>
        {active && <span className={styles.cardRunning}>运行中</span>}
      </div>
      <div className={styles.cardGoal}>{item.goal}</div>
      <div className={styles.cardMeta}>
        {item.apis.map((api) => (
          <span key={api} className={styles.cardApi}>{api}</span>
        ))}
        <span className={styles.cardSteps}>{item.steps.length} 步</span>
      </div>
    </button>
  );
}