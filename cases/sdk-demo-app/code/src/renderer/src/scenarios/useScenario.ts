import { useCallback, useEffect, useRef, useState } from 'react';
import type { SDKMessage } from '@qoder-ai/qoder-agent-sdk';
import { TranscriptAggregator } from '../../../shared/transcript';
import type { TranscriptItem } from '../../../shared/transcript';
import type {
  PlaybackMode,
  ScenarioDefinition,
  ScenarioLoadResult,
  ScenarioStateSnapshot,
} from '../../../shared/scenario';
import {
  clearAliasPreference,
  getAliasPreference,
  saveAliasPreference,
} from '../credential-preference';

export interface CredSummary {
  alias: string;
  kind: 'accessToken' | 'serviceAccount';
  createdAt: string;
  updatedAt: string;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 场景播放 hook：目录加载、运行状态订阅、每步骤转写聚合（TranscriptAggregator）、
 * 播放控制（开始/下一步/重试/跳过/停止/手动-自动）。
 */
export function useScenario(): {
  catalog: ScenarioLoadResult | null;
  catalogError: string | null;
  selectedId: string | null;
  selected: ScenarioDefinition | null;
  state: ScenarioStateSnapshot | null;
  stepItems: Record<string, TranscriptItem[]>;
  scenarioError: string | null;
  startError: string | null;
  credentials: CredSummary[];
  alias: string | null;
  selectScenario: (id: string) => void;
  setAlias: (alias: string | null) => void;
  start: (scenarioId: string, playback: PlaybackMode) => Promise<void>;
  next: () => Promise<void>;
  retry: () => Promise<void>;
  skip: () => Promise<void>;
  stop: () => Promise<void>;
  setPlayback: (mode: PlaybackMode) => Promise<void>;
} {
  const [catalog, setCatalog] = useState<ScenarioLoadResult | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [state, setState] = useState<ScenarioStateSnapshot | null>(null);
  const [stepItems, setStepItems] = useState<Record<string, TranscriptItem[]>>({});
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<CredSummary[]>([]);
  // 初始即恢复持久化的凭据选择（与工作台共享同一偏好）
  const [alias, setAliasState] = useState<string | null>(() => getAliasPreference().alias);

  const aggregators = useRef(new Map<string, TranscriptAggregator>());
  const runningSteps = useRef(new Set<string>());
  const lastRunScenarioId = useRef<string | null>(null);

  const refreshCatalog = useCallback(async (): Promise<void> => {
    try {
      setCatalog(await window.sdkDemo.scenario.list());
      setCatalogError(null);
    } catch (error) {
      setCatalogError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void refreshCatalog();
    void window.sdkDemo.credentials
      .list()
      .then((list) => {
        const creds = list as CredSummary[];
        setCredentials(creds);
        const pref = getAliasPreference();
        if (pref.set) {
          // 记录过的选择（含显式「不选」）优先；别名已不存在则清除偏好
          if (pref.alias && !creds.some((c) => c.alias === pref.alias)) {
            clearAliasPreference();
            setAliasState(null);
          } else {
            setAliasState(pref.alias);
          }
        } else if (creds.length === 1) {
          // 仅一份凭据时自动选中，减少演示时的手动选择
          setAliasState(creds[0]!.alias);
        }
      })
      .catch(() => setCredentials([]));
  }, [refreshCatalog]);

  const setAlias = useCallback((next: string | null) => {
    setAliasState(next);
    saveAliasPreference(next);
  }, []);

  const clearTranscripts = useCallback((): void => {
    aggregators.current.clear();
    runningSteps.current.clear();
    setStepItems({});
  }, []);

  useEffect(() => {
    const offMessage = window.sdkDemo.scenario.onMessage((payload) => {
      const { stepId, msg } = payload;
      let aggregator = aggregators.current.get(stepId);
      if (!aggregator) {
        aggregator = new TranscriptAggregator((items) =>
          setStepItems((prev) => ({ ...prev, [stepId]: [...items] })),
        );
        aggregators.current.set(stepId, aggregator);
      }
      aggregator.push(msg as SDKMessage);
    });
    const offState = window.sdkDemo.scenario.onState((snapshot) => {
      const next = snapshot as ScenarioStateSnapshot;
      // 新一轮运行：清空旧转写
      if (next.scenarioId && lastRunScenarioId.current && lastRunScenarioId.current !== next.scenarioId) {
        aggregators.current.clear();
        runningSteps.current.clear();
        setStepItems({});
      }
      lastRunScenarioId.current = next.scenarioId || null;
      // 重试/重新执行某步骤时，重置该步骤的转写聚合
      for (const step of next.steps) {
        if (step.status === 'running' && !runningSteps.current.has(step.stepId)) {
          runningSteps.current.add(step.stepId);
          aggregators.current.get(step.stepId)?.reset();
          setStepItems((prev) => ({ ...prev, [step.stepId]: [] }));
        } else if (step.status !== 'running') {
          runningSteps.current.delete(step.stepId);
        }
      }
      if (next.phase === 'idle') clearTranscripts();
      setState(next);
      setScenarioError(null);
    });
    const offError = window.sdkDemo.scenario.onError(({ message }) => setScenarioError(message));
    return () => {
      offMessage();
      offState();
      offError();
    };
  }, [clearTranscripts]);

  const selectScenario = useCallback((id: string): void => {
    setSelectedId(id);
    setStartError(null);
  }, []);

  const selected =
    catalog?.scenarios.find((s) => s.id === selectedId) ?? catalog?.scenarios[0] ?? null;

  const start = useCallback(
    async (scenarioId: string, playback: PlaybackMode): Promise<void> => {
      setStartError(null);
      try {
        const snapshot = await window.sdkDemo.scenario.start({
          scenarioId,
          ...(alias ? { alias } : {}),
          playback,
        });
        setState(snapshot as ScenarioStateSnapshot);
      } catch (error) {
        setStartError(errorMessage(error));
      }
    },
    [alias],
  );

  const next = useCallback(async (): Promise<void> => {
    setState((await window.sdkDemo.scenario.next()) as ScenarioStateSnapshot);
  }, []);

  const retry = useCallback(async (): Promise<void> => {
    setState((await window.sdkDemo.scenario.retry()) as ScenarioStateSnapshot);
  }, []);

  const skip = useCallback(async (): Promise<void> => {
    setState((await window.sdkDemo.scenario.skip()) as ScenarioStateSnapshot);
  }, []);

  const stop = useCallback(async (): Promise<void> => {
    setState((await window.sdkDemo.scenario.stop()) as ScenarioStateSnapshot);
  }, []);

  const setPlayback = useCallback(async (mode: PlaybackMode): Promise<void> => {
    setState((await window.sdkDemo.scenario.setPlayback(mode)) as ScenarioStateSnapshot);
  }, []);

  return {
    catalog,
    catalogError,
    selectedId,
    selected,
    state,
    stepItems,
    scenarioError,
    startError,
    credentials,
    alias,
    selectScenario,
    setAlias,
    start,
    next,
    retry,
    skip,
    stop,
    setPlayback,
  };
}