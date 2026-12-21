/** 主进程 MessageTap 条目（跨进程传输，字段与 tap 定义对应）。 */
export interface InspectorEntry {
  seq: number;
  ts: string;
  scope: string;
  direction: 'in' | 'out';
  kind: 'message' | 'lifecycle';
  api?: string;
  stepId?: string;
  sessionId?: string;
  type?: string;
  raw: unknown;
}

/** 与主流程无关的应用层噪声：daemon 生命周期（已连接/已断开）与权限配置/会话收尾/清空/斜杠菜单查询事件。 */
const NOISE_APIS = new Set([
  'chat.close()',
  'canUseTool(模式)',
  'canUseTool(允许列表)',
  'clear()',
  'slash.capabilities()',
]);

export function isNoiseEntry(entry: InspectorEntry): boolean {
  if (entry.kind === 'lifecycle' && entry.api === 'startDaemon') return true;
  return entry.api !== undefined && NOISE_APIS.has(entry.api);
}

/** 主流程视图保留的 SDK 入站响应：流式聚合（stream_event）、终态结果（result）与工具审批请求（canUseTool）。 */
function isEssentialInbound(entry: InspectorEntry): boolean {
  if (entry.direction !== 'in') return true;
  if (entry.kind === 'lifecycle') return false;
  if (entry.api === 'canUseTool') return true;
  return entry.type === 'stream_event' || entry.type === 'result';
}

/** 显式类型过滤命中（区别于默认 all）：以用户检索意图为准，不受主流程响应收窄限制。 */
function isExplicitFilterMatch(entry: InspectorEntry, typeFilter: string): boolean {
  if (typeFilter === 'all') return false;
  if (typeFilter === 'lifecycle') return entry.kind === 'lifecycle';
  return entry.kind === 'message' && entry.type === typeFilter;
}

/**
 * 「仅主流程」是否显示该条目：隐藏应用层噪声、system 管道广播
 * （协议 init、hooks 钩子、模型清单等）与重复/冗余的入站响应
 * （assistant、command_lifecycle、轮次状态等——一次请求仅保留
 * query() 调用、一个流式聚合响应与一个 result）——
 * 只保留任务信息流：接口调用（含参数）、流式聚合响应、result 与工具审批交互。
 * 显式按某类型过滤时以用户意图为准，不受主流程收窄限制。
 */
export function isMainFlowEntry(entry: InspectorEntry, typeFilter: string): boolean {
  if (isNoiseEntry(entry)) return false;
  if (isExplicitFilterMatch(entry, typeFilter)) return true;
  if (entry.kind === 'message' && entry.type === 'system') return false;
  return isEssentialInbound(entry);
}