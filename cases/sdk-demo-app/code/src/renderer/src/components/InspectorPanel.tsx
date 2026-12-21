import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './InspectorPanel.module.css';
import { aggregateStreamRuns, streamDeltaAnyText, type DisplayItem, type StreamAggItem } from './inspector-aggregate';
import { renderCallSnippet, type CodeSnippet } from './inspector-code';
import { isMainFlowEntry, type InspectorEntry } from './inspector-filter';

/** 轮次终态：result 消息或这些 turn status 出现后，当前任务视为结束。 */
const TURN_END_STATUSES = new Set(['completed', 'interrupted', 'failed']);

const LIFECYCLE_STATUS_LABEL: Record<string, string> = {
  running: '运行中',
  completed: '已完成',
  interrupted: '已中断',
  failed: '失败',
  success: '成功',
  starting: '启动中',
  ready: '已就绪',
  stopped: '已停止',
};

function lifecycleLabel(raw: unknown): string {
  const status = (raw as { status?: unknown })?.status;
  if (typeof status === 'string' && LIFECYCLE_STATUS_LABEL[status]) return LIFECYCLE_STATUS_LABEL[status];
  const event = (raw as { event?: unknown })?.event;
  if (typeof event === 'string' && LIFECYCLE_STATUS_LABEL[event]) return LIFECYCLE_STATUS_LABEL[event];
  return '生命周期';
}

function rawToText(raw: unknown): string {
  try {
    return JSON.stringify(raw, null, 2);
  } catch {
    return String(raw);
  }
}

const CODE_CLASS: Record<'comment' | 'kw' | 'str' | 'hl', string> = {
  comment: styles.codeComment,
  kw: styles.codeKw,
  str: styles.codeStr,
  hl: styles.codeHlText,
};

function CodeView({ snippet }: { snippet: CodeSnippet }): React.JSX.Element {
  return (
    <div className={styles.codeView}>
      {snippet.map((l, i) => (
        <div key={i} className={`${styles.codeLine} ${l.highlight ? styles.codeHl : ''}`}>
          {l.tokens.map((t, j) => (
            <span key={j} className={t.className ? CODE_CLASS[t.className] : undefined}>
              {t.text}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** 单条流式返回的紧凑呈现：事件类型 + 增量文本预览，展开看完整原始字段。 */
function ChunkItem({ chunk, hideEvent }: { chunk: InspectorEntry; hideEvent?: boolean }): React.JSX.Element {
  const eventType = (() => {
    const ev = (chunk.raw as { event?: unknown })?.event;
    if (ev && typeof ev === 'object' && typeof (ev as { type?: unknown }).type === 'string') {
      return (ev as { type: string }).type;
    }
    return 'stream_event';
  })();
  const preview = streamDeltaAnyText(chunk.raw).replace(/\s+/g, ' ').slice(0, 40);
  return (
    <details className={styles.chunkItem}>
      <summary>
        <span className={styles.chunkSeq}>#{chunk.seq}</span>
        <span className={styles.chunkTime}>{chunk.ts.slice(11, 19)}</span>
        {!hideEvent && <span className={styles.chunkEvent}>{eventType}</span>}
        {preview && <span className={styles.chunkPreview}>{preview}</span>}
      </summary>
      <pre className={styles.raw}>{rawToText(chunk.raw)}</pre>
    </details>
  );
}

/** delta 类型的紧凑中文标签（未收录的类型原样显示）。 */
function deltaTypeLabel(type: string): string {
  switch (type) {
    case 'text_delta':
      return '文本';
    case 'thinking_delta':
      return '思考';
    case 'other':
      return '其他';
    default:
      return type;
  }
}

function StreamAggCard({
  agg,
  expanded,
  highlighted,
  inFlight,
  onToggle,
  onStepClick,
}: {
  agg: StreamAggItem;
  expanded: boolean;
  highlighted: boolean;
  inFlight: boolean;
  onToggle: () => void;
  onStepClick?: (stepId: string) => void;
}): React.JSX.Element {
  return (
    <div
      className={`${styles.row} ${styles.rowResp} ${highlighted ? styles.rowHighlight : ''} ${
        inFlight ? styles.rowInFlight : ''
      }`}
    >
      <button type="button" className={styles.rowHead} onClick={onToggle} title={expanded ? '收起' : '展开'}>
        <span className={styles.cardArrow}>{expanded ? '▾' : '▸'}</span>
        <span className={`${styles.cardRole} ${styles.roleResp}`}>响应</span>
        <span className={styles.kindTag}>stream_event</span>
        <span className={styles.aggCount}>×{agg.count}</span>
        {agg.groups.length > 1 && (
          <span className={styles.typeChips}>
            {agg.groups.map((g) => (
              <span key={g.type} className={styles.typeChip}>
                {deltaTypeLabel(g.type)} {g.count}
              </span>
            ))}
          </span>
        )}
        {inFlight && <span className={styles.inFlightTag}>执行中</span>}
        <span className={styles.seqTag}>
          #{agg.seq}
          {agg.lastSeq > agg.seq ? `–${agg.lastSeq}` : ''}
        </span>
        <span className={styles.time}>{agg.ts.slice(11, 19)}</span>
      </button>
      {agg.stepId && (
        <button type="button" className={styles.stepLink} onClick={() => onStepClick?.(agg.stepId!)}>
          定位到场景步骤：{agg.stepId}
        </button>
      )}
      {expanded && (
        <div className={styles.cardBody}>
          <span className={styles.sectionLabel}>
            流式聚合文本（{agg.count} 段 · {agg.text.length} 字）
          </span>
          {agg.text ? (
            <pre className={styles.aggText}>{agg.text}</pre>
          ) : (
            <pre className={styles.aggText}>{rawToText(agg.children.map((c) => c.raw))}</pre>
          )}
          <details className={styles.rawDetails}>
            <summary>按类型分类（{agg.count} 条）</summary>
            {agg.groups.map((g) => (
              <details key={g.type} className={styles.typeGroup}>
                <summary className={styles.typeGroupSummary}>
                  <span className={styles.typeGroupName}>{deltaTypeLabel(g.type)}</span>
                  <span className={styles.typeGroupCount}>
                    {g.count} 条{g.text && g.type !== 'text_delta' ? ` · ${g.text.length} 字` : ''}
                  </span>
                </summary>
                {g.type !== 'text_delta' && g.text !== '' && <pre className={styles.aggText}>{g.text}</pre>}
                <div className={styles.chunkList}>
                  {g.items.map((chunk) => (
                    <ChunkItem key={chunk.seq} chunk={chunk} hideEvent />
                  ))}
                </div>
              </details>
            ))}
          </details>
          <details className={styles.rawDetails}>
            <summary>原始字段（聚合前每一条的完整内容）</summary>
            <pre className={styles.raw}>{rawToText(agg.children.map((c) => c.raw))}</pre>
          </details>
        </div>
      )}
    </div>
  );
}

function EntryCard({
  entry,
  expanded,
  highlighted,
  inFlight,
  onToggle,
  onStepClick,
}: {
  entry: InspectorEntry;
  expanded: boolean;
  highlighted: boolean;
  inFlight: boolean;
  onToggle: () => void;
  onStepClick?: (stepId: string) => void;
}): React.JSX.Element {
  const isCall = entry.direction === 'out';
  const snippet = isCall ? renderCallSnippet(entry) : null;
  return (
    <div
      className={`${styles.row} ${isCall ? styles.rowCall : styles.rowResp} ${highlighted ? styles.rowHighlight : ''} ${
        inFlight ? styles.rowInFlight : ''
      }`}
    >
      <button type="button" className={styles.rowHead} onClick={onToggle} title={expanded ? '收起' : '展开'}>
        <span className={styles.cardArrow}>{expanded ? '▾' : '▸'}</span>
        <span className={`${styles.cardRole} ${isCall ? styles.roleCall : styles.roleResp}`}>
          {isCall ? '调用' : '响应'}
        </span>
        {isCall ? (
          <span className={`${styles.apiTag} ${styles.apiTagMain}`}>{entry.api ?? '—'}</span>
        ) : (
          <>
            <span className={styles.kindTag}>
              {entry.kind === 'lifecycle' ? `生命周期 · ${lifecycleLabel(entry.raw)}` : entry.type ?? '消息'}
            </span>
            {entry.api && entry.api !== 'query()' && <span className={styles.apiTag}>{entry.api}</span>}
          </>
        )}
        {inFlight && <span className={styles.inFlightTag}>执行中</span>}
        <span className={styles.seqTag}>#{entry.seq}</span>
        <span className={styles.time}>{entry.ts.slice(11, 19)}</span>
      </button>
      {entry.stepId && (
        <button type="button" className={styles.stepLink} onClick={() => onStepClick?.(entry.stepId!)}>
          定位到场景步骤：{entry.stepId}
        </button>
      )}
      {expanded && (
        <div className={styles.cardBody}>
          {isCall ? (
            snippet ? (
              <>
                <span className={styles.sectionLabel}>调用代码（真实参数已融合）</span>
                <CodeView snippet={snippet} />
              </>
            ) : (
              <>
                <span className={styles.sectionLabel}>参数</span>
                <pre className={styles.raw}>{rawToText(entry.raw)}</pre>
              </>
            )
          ) : (
            <>
              <span className={styles.sectionLabel}>返回</span>
              <pre className={styles.raw}>{rawToText(entry.raw)}</pre>
            </>
          )}
          <details className={styles.rawDetails}>
            <summary>原始字段</summary>
            <pre className={styles.raw}>{rawToText(entry.raw)}</pre>
          </details>
        </div>
      )}
    </div>
  );
}

/** 归一化展示条目：统一取 kind/seq/scope/stepId（配合展开策略与高亮）。 */
function normalizeDisplay(d: DisplayItem): { kind: DisplayItem['kind']; seq: number; scope: string; stepId?: string } {
  return d.kind === 'streamAgg' ? d : { kind: d.kind, seq: d.entry.seq, scope: d.entry.scope, stepId: d.entry.stepId };
}

function seqOf(d: DisplayItem): number {
  return d.kind === 'streamAgg' ? d.seq : d.entry.seq;
}

export function InspectorPanel({
  highlightStepId,
  onStepClick,
}: {
  highlightStepId?: string | null;
  onStepClick?: (stepId: string) => void;
} = {}): React.JSX.Element {
  const [open, setOpen] = useState(true);
  const [entries, setEntries] = useState<InspectorEntry[]>([]);
  const [mainFlowOnly, setMainFlowOnly] = useState(true);
  const [expandOverride, setExpandOverride] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [typeFilter, setTypeFilter] = useState('all');
  const [scopeFilter, setScopeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [clearMsg, setClearMsg] = useState<string | null>(null);
  const followRef = useRef(true);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  // 订阅前先拉取 backlog，保证时间线在打开时即有历史上下文
  useEffect(() => {
    let alive = true;
    void window.sdkDemo.inspector.backlog(1000).then((backlog: unknown) => {
      if (!alive) return;
      const list = backlog as InspectorEntry[];
      setEntries([...list].reverse()); // backlog 为新→旧，UI 按旧→新展示
    });
    void window.sdkDemo.inspector.subscribe();
    const off = window.sdkDemo.inspector.onBatch((batch) => {
      setEntries((prev) => [...prev, ...(batch as InspectorEntry[])]);
    });
    return () => {
      alive = false;
      off();
      void window.sdkDemo.inspector.unsubscribe();
    };
  }, []);

  // 连续的 stream_event 折叠为一条聚合；展示层重组，原始 entries 不动。
  // 主流程视图下被收窄隐藏的入站冗余响应（assistant/command_lifecycle/轮次状态等）
  // 为「透明」条目：不显示也不打断聚合，使一轮请求恰好折叠为一条流式聚合。
  const skipHidden = useCallback(
    (e: InspectorEntry) => mainFlowOnly && e.direction === 'in' && !isMainFlowEntry(e, typeFilter),
    [mainFlowOnly, typeFilter],
  );
  const display = useMemo(() => aggregateStreamRuns(entries, { skip: skipHidden }), [entries, skipHidden]);

  // 工作台最近一次 query() 调用即任务起点；之后至轮次终态为「当前任务窗口」，
  // 窗口内条目默认展开并标注「执行中」，任务结束（收到 result/终态）后自动收起标注。
  const lastCallSeq = useMemo(() => {
    let last = -1;
    for (const e of entries) {
      if (e.scope === 'workbench' && e.direction === 'out' && e.api?.startsWith('query(')) last = e.seq;
    }
    return last;
  }, [entries]);

  const taskEnded = useMemo(() => {
    if (lastCallSeq < 0) return true;
    return entries.some(
      (e) =>
        e.seq > lastCallSeq &&
        e.scope === 'workbench' &&
        (e.type === 'result' ||
          (e.kind === 'lifecycle' &&
            TURN_END_STATUSES.has((e.raw as { status?: string }).status ?? ''))),
    );
  }, [entries, lastCallSeq]);

  const isInFlight = useCallback(
    (item: { seq: number; scope: string }) => item.scope === 'workbench' && item.seq >= lastCallSeq && !taskEnded,
    [lastCallSeq, taskEnded],
  );

  const defaultExpanded = useCallback(
    (item: { kind: DisplayItem['kind']; seq: number; scope: string; stepId?: string }): boolean => {
      if (highlightStepId != null && item.stepId === highlightStepId) return true;
      if (item.scope === 'workbench' && item.seq >= lastCallSeq) return true;
      // 显式按 stream_event 过滤时默认展开聚合，便于查逐条流式返回
      if (item.kind === 'streamAgg' && typeFilter === 'stream_event') return true;
      return false;
    },
    [lastCallSeq, highlightStepId, typeFilter],
  );

  const toggle = useCallback(
    (item: { seq: number }) => {
      setExpandOverride((prev) => {
        const next = new Map(prev);
        if (next.has(item.seq)) {
          next.delete(item.seq); // 已有覆盖则恢复默认展开行为
          return next;
        }
        const found = display.find((d) => seqOf(d) === item.seq);
        next.set(item.seq, !(found ? defaultExpanded(normalizeDisplay(found)) : false));
        return next;
      });
    },
    [display, defaultExpanded],
  );

  const scopes = useMemo(() => [...new Set(entries.map((e) => e.scope))], [entries]);

  const filtered = useMemo(() => {
    return display.filter((item) => {
      const entry = item.kind === 'entry' ? item.entry : item.children[0]!;
      const norm = normalizeDisplay(item);
      if (mainFlowOnly && !isMainFlowEntry(entry, typeFilter)) return false;
      if (item.kind === 'streamAgg') {
        if (typeFilter !== 'all' && typeFilter !== 'stream_event') return false;
      } else {
        const typeOk =
          typeFilter === 'all' ||
          (typeFilter === 'lifecycle' ? entry.kind === 'lifecycle' : entry.kind === 'message' && entry.type === typeFilter);
        if (!typeOk) return false;
      }
      if (scopeFilter !== 'all' && norm.scope !== scopeFilter) return false;
      if (search) {
        const hay =
          item.kind === 'streamAgg'
            ? item.text + item.children.map((c) => rawToText(c.raw)).join('\n')
            : rawToText(entry.raw);
        if (!hay.includes(search) && !(entry.type ?? '').includes(search) && !(entry.api ?? '').includes(search)) {
          return false;
        }
      }
      return true;
    });
  }, [display, typeFilter, scopeFilter, search, mainFlowOnly]);

  useEffect(() => {
    const el = bodyRef.current;
    if (el && followRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries, filtered.length]);

  const onScroll = (): void => {
    const el = bodyRef.current;
    if (!el) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const exportNdjson = useCallback(async () => {
    if (scopes.length === 0) {
      setExportMsg('没有可导出的日志');
      return;
    }
    try {
      const result = (await window.sdkDemo.inspector.exportNdjson(scopeFilter === 'all' ? scopes[0]! : scopeFilter)) as {
        exported: boolean;
        path: string | null;
        lineCount: number;
      };
      setExportMsg(result.exported ? `已导出 ${result.lineCount} 条 → ${result.path}` : '导出已取消');
    } catch (error) {
      setExportMsg(error instanceof Error ? error.message : String(error));
    }
  }, [scopes, scopeFilter]);

  const clearLogs = useCallback(async () => {
    const target = scopeFilter === 'all' ? null : scopeFilter;
    const label = target ? `「${target}」` : '全部来源';
    const current = entries.filter((e) => target === null || e.scope === target).length;
    if (current === 0) {
      setClearMsg(`没有可清空的内容${target ? `（${label}）` : ''}`);
      return;
    }
    const ok = window.confirm(
      `确认清空检查器 ${label} 的历史日志（${current} 条）？\n清空会同步删除落盘的 NDJSON 日志文件，不可恢复。`,
    );
    if (!ok) return;
    try {
      const result = (await window.sdkDemo.inspector.clear(target ?? undefined)) as {
        cleared: number;
        files: string[];
      };
      setEntries((prev) => (target === null ? [] : prev.filter((e) => e.scope !== target)));
      setExpandOverride(new Map());
      setExportMsg(null);
      setClearMsg(`已清空：${result.cleared} 条内存记录、${result.files.length} 个日志文件（${label}）`);
    } catch (error) {
      setClearMsg(error instanceof Error ? error.message : String(error));
    }
  }, [entries, scopeFilter]);

  if (!open) {
    return (
      <aside className={styles.collapsed}>
        <button className={styles.expandBtn} title="展开检查器" onClick={() => setOpen(true)}>
          检查器
        </button>
      </aside>
    );
  }

  return (
    <aside className={styles.panel}>
      <header className={styles.header}>
        <span className={styles.title}>SDK 消息检查器</span>
        <span className={styles.count}>{filtered.length} 条</span>
        <button className={styles.collapseBtn} title="折叠检查器" onClick={() => setOpen(false)}>
          收起
        </button>
      </header>
      <div className={styles.filters}>
        <select className={styles.filterSelect} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="all">全部类型</option>
          <option value="lifecycle">生命周期</option>
          <option value="system">system</option>
          <option value="user">user</option>
          <option value="assistant">assistant</option>
          <option value="stream_event">stream_event</option>
          <option value="tool_progress">tool_progress</option>
          <option value="result">result</option>
        </select>
        <select className={styles.filterSelect} value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
          <option value="all">全部来源</option>
          {scopes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`${styles.mainFlowBtn} ${mainFlowOnly ? styles.mainFlowActive : ''}`}
          title="隐藏与主流程无关的日志：daemon 连接/断开、权限模式配置、会话收尾与清空事件，以及 system 管道广播（协议 init、hooks、模型清单等）"
          onClick={() => setMainFlowOnly((v) => !v)}
        >
          仅主流程
        </button>
        <input
          className={styles.search}
          placeholder="搜索原始字段…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="button" className={styles.exportBtn} onClick={() => void exportNdjson()}>
          导出 NDJSON
        </button>
        <button type="button" className={styles.clearBtn} onClick={() => void clearLogs()}>
          清空
        </button>
      </div>
      {exportMsg && <div className={styles.exportMsg}>{exportMsg}</div>}
      {clearMsg && <div className={styles.exportMsg}>{clearMsg}</div>}
      <div className={styles.body} ref={bodyRef} onScroll={onScroll}>
        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <p>暂无消息</p>
            <p className={styles.hint}>
              发送任务后，SDK 接口调用（含参数）与响应内容会实时出现在这里；连续的流式返回（stream_event）
              折叠为一条，展开可看聚合文本与逐条返回；「仅主流程」默认隐藏 daemon 连接与 system
              管道广播等无关日志，过滤只影响显示，不删除原始日志。
            </p>
          </div>
        ) : (
          filtered.map((item) => {
            const norm = normalizeDisplay(item);
            const expanded = expandOverride.get(norm.seq) ?? defaultExpanded(norm);
            const highlighted = highlightStepId != null && norm.stepId === highlightStepId;
            if (item.kind === 'streamAgg') {
              return (
                <StreamAggCard
                  key={`agg-${norm.seq}`}
                  agg={item}
                  expanded={expanded}
                  highlighted={highlighted}
                  inFlight={isInFlight(norm)}
                  onToggle={() => toggle(norm)}
                  onStepClick={onStepClick}
                />
              );
            }
            return (
              <EntryCard
                key={norm.seq}
                entry={item.entry}
                expanded={expanded}
                highlighted={highlighted}
                inFlight={isInFlight(norm)}
                onToggle={() => toggle(norm)}
                onStepClick={onStepClick}
              />
            );
          })
        )}
      </div>
    </aside>
  );
}