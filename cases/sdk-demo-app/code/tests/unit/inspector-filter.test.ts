import { describe, expect, it } from 'vitest';
import { isMainFlowEntry, isNoiseEntry, type InspectorEntry } from '../../src/renderer/src/components/inspector-filter';

const entry = (over: Partial<InspectorEntry> = {}): InspectorEntry => ({
  seq: 1,
  ts: '2026-12-15T02:00:00.000Z',
  scope: 'workbench',
  direction: 'in',
  kind: 'message',
  raw: {},
  ...over,
});

const daemonEvent = (event: string): InspectorEntry =>
  entry({ kind: 'lifecycle', api: 'startDaemon', raw: { event } });

describe('isNoiseEntry（仅主流程噪声判定）', () => {
  it('daemon 生命周期（已连接/已断开）为噪声', () => {
    for (const event of ['starting', 'ready', 'stopped', 'failed']) {
      expect(isNoiseEntry(daemonEvent(event))).toBe(true);
    }
  });

  it('权限模式配置、会话收尾与清空事件为噪声', () => {
    for (const api of ['chat.close()', 'canUseTool(模式)', 'canUseTool(允许列表)', 'clear()']) {
      expect(isNoiseEntry(entry({ direction: 'out', api }))).toBe(true);
    }
  });

  it('主流程条目不是噪声', () => {
    expect(isNoiseEntry(entry({ direction: 'out', api: 'query()', raw: { prompt: 'hi' } }))).toBe(false);
    expect(isNoiseEntry(entry({ type: 'assistant', api: 'query()', raw: { type: 'assistant' } }))).toBe(false);
    expect(isNoiseEntry(entry({ kind: 'lifecycle', api: 'query()', raw: { status: 'running' } }))).toBe(false);
  });
});

describe('isMainFlowEntry（仅主流程显示规则）', () => {
  it('system 管道广播（hooks/init/模型清单等）默认隐藏', () => {
    for (const subtype of ['init', 'hook_started', 'hook_response', 'available_models_update']) {
      expect(
        isMainFlowEntry(
          entry({ type: 'system', raw: { type: 'system', subtype } }),
          'all',
        ),
      ).toBe(false);
    }
  });

  it('显式按 system 类型过滤时不隐藏 system 条目', () => {
    expect(
      isMainFlowEntry(entry({ type: 'system', raw: { type: 'system', subtype: 'init' } }), 'system'),
    ).toBe(true);
  });

  it('接口调用与必要的流式/结果响应可见，重复响应收窄隐藏', () => {
    expect(isMainFlowEntry(entry({ direction: 'out', api: 'query()', raw: {} }), 'all')).toBe(true);
    for (const type of ['stream_event', 'result']) {
      expect(isMainFlowEntry(entry({ type, api: 'query()', raw: { type } }), 'all')).toBe(true);
    }
    for (const type of ['user', 'assistant', 'tool_progress', 'command_lifecycle']) {
      expect(isMainFlowEntry(entry({ type, api: 'query()', raw: { type } }), 'all')).toBe(false);
    }
  });

  it('轮次状态（turnStatus 生命周期）响应在主流程隐藏', () => {
    expect(
      isMainFlowEntry(entry({ kind: 'lifecycle', api: 'query()', raw: { status: 'completed' } }), 'all'),
    ).toBe(false);
  });

  it('工具审批请求（canUseTool 入站）在主流程保留', () => {
    expect(
      isMainFlowEntry(
        entry({ direction: 'in', api: 'canUseTool', raw: { id: 't1', toolName: 'Bash', input: {} } }),
        'all',
      ),
    ).toBe(true);
  });

  it('显式按类型过滤时不受主流程收窄限制', () => {
    expect(isMainFlowEntry(entry({ type: 'assistant', raw: { type: 'assistant' } }), 'assistant')).toBe(true);
    expect(isMainFlowEntry(entry({ type: 'command_lifecycle', raw: { type: 'command_lifecycle' } }), 'command_lifecycle')).toBe(true);
    expect(
      isMainFlowEntry(entry({ kind: 'lifecycle', api: 'query()', raw: { status: 'completed' } }), 'lifecycle'),
    ).toBe(true);
  });

  it('噪声条目在任何情况下都不显示', () => {
    expect(isMainFlowEntry(daemonEvent('ready'), 'all')).toBe(false);
    expect(isMainFlowEntry(daemonEvent('ready'), 'system')).toBe(false);
  });
});