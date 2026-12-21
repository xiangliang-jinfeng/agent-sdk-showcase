import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MessageTap,
  REDACTED_MARK,
  redactDeep,
  type InspectorEntry,
} from '../../src/main/sdk/message-tap';

const tmpDirs: string[] = [];

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'message-tap-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const sampleMessage = {
  type: 'assistant',
  uuid: 'u-1',
  message: { role: 'assistant', content: [{ type: 'text', text: '你好' }] },
};

describe('redactDeep 脱敏', () => {
  it('掩码 PAT/authorization 类字段且不丢其余原文', () => {
    const value = {
      auth: {
        type: 'accessToken',
        accessToken: 'pat_secret_value_123',
      },
      headers: { Authorization: 'Bearer another_secret', 'x-api-key': 'k-1' },
      toolInput: { token: 'tk-1', safe: '保留', nested: [{ secret: 's-1', keep: 42 }] },
      keep: '原文保留',
    };
    const out = redactDeep(value) as Record<string, unknown>;
    const auth = out['auth'] as Record<string, unknown>;
    const headers = out['headers'] as Record<string, unknown>;
    const tool = out['toolInput'] as Record<string, unknown>;
    const nestedArr = tool['nested'] as unknown as { secret: string; keep: number }[];

    expect(auth['accessToken']).toBe(REDACTED_MARK);
    expect(headers['Authorization']).toBe(REDACTED_MARK);
    expect(headers['x-api-key']).toBe(REDACTED_MARK);
    expect(tool['token']).toBe(REDACTED_MARK);
    expect(nestedArr[0]?.['secret']).toBe(REDACTED_MARK);
    expect(nestedArr[0]?.['keep']).toBe(42);
    expect(tool['safe']).toBe('保留');
    expect(out['keep']).toBe('原文保留');
  });

  it('entry 序列化后不含任何明文密钥', () => {
    const tap = new MessageTap({ logDir: tmpDir(), batchIntervalMs: 0 });
    const entry = tap.record(
      { type: 'system', auth: { accessToken: 'pat_super_secret' } },
      { scope: 'workbench', direction: 'in' },
    );
    tap.destroy();
    const text = JSON.stringify(entry);
    expect(text).not.toContain('pat_super_secret');
  });
});

describe('MessageTap 环形缓冲与批量广播', () => {
  it('超过上限时丢弃最旧条目', () => {
    const tap = new MessageTap({ logDir: tmpDir(), batchIntervalMs: 0, maxBuffer: 3 });
    for (let i = 0; i < 5; i++) {
      tap.record({ type: 'system', i }, { scope: 'workbench', direction: 'in' });
    }
    const backlog = tap.backlog();
    tap.destroy();
    expect(backlog).toHaveLength(3);
    expect(backlog.map((e) => (e.raw as { i: number }).i)).toEqual([4, 3, 2]);
  });

  it('flush 广播积压条目并清空积压', () => {
    const tap = new MessageTap({ logDir: tmpDir(), batchIntervalMs: 0 });
    const batches: InspectorEntry[][] = [];
    tap.events.on('batch', (b) => batches.push(b));

    tap.record(sampleMessage, { scope: 'workbench', direction: 'in', api: 'query' });
    expect(batches).toHaveLength(0);
    tap.flush();
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
    expect(batches[0]?.[0]?.api).toBe('query');

    tap.record({ type: 'result', subtype: 'success' }, { scope: 'workbench', direction: 'in' });
    tap.flush();
    expect(batches).toHaveLength(2);
    expect(batches[1]?.[0]?.type).toBe('result');
    tap.destroy();
  });

  it('生命周期事件按 kind=lifecycle 归集', () => {
    const tap = new MessageTap({ logDir: tmpDir(), batchIntervalMs: 0 });
    const entry = tap.record(
      { event: 'ready', state: 'ready' },
      { scope: 'workbench', direction: 'in', api: 'startDaemon', kind: 'lifecycle' },
    );
    tap.destroy();
    expect(entry.kind).toBe('lifecycle');
    expect(entry.type).toBeUndefined();
    expect(entry.api).toBe('startDaemon');
  });
});

describe('MessageTap NDJSON 落盘', () => {
  it('按 scope 分文件追加，文件内容与 entry 一致', () => {
    const dir = tmpDir();
    const tap = new MessageTap({ logDir: dir, batchIntervalMs: 0 });
    const e1 = tap.record(sampleMessage, { scope: 'workbench', direction: 'in', api: 'query' });
    const e2 = tap.record(
      { type: 'system', subtype: 'init' },
      { scope: 'scenario/quick-start', direction: 'in', api: 'query', stepId: 'step-1' },
    );
    tap.flush();
    tap.destroy();

    const workbenchLines = readFileSync(join(dir, 'workbench.ndjson'), 'utf-8').trim().split('\n');
    expect(workbenchLines).toHaveLength(1);
    expect(JSON.parse(workbenchLines[0]!)).toEqual(e1);

    const scenarioLines = readFileSync(join(dir, 'scenario_quick-start.ndjson'), 'utf-8').trim().split('\n');
    expect(scenarioLines).toHaveLength(1);
    expect(JSON.parse(scenarioLines[0]!)).toEqual(e2);
  });

  it('exportScope 返回完整 NDJSON，与检查器原始字段一致', () => {
    const dir = tmpDir();
    const tap = new MessageTap({ logDir: dir, batchIntervalMs: 0 });
    tap.record(sampleMessage, { scope: 'workbench', direction: 'in' });
    tap.record({ type: 'stream_event' }, { scope: 'workbench', direction: 'in' });
    tap.flush();

    const text = tap.exportScope('workbench');
    const lines = text.trim().split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const entry = JSON.parse(line) as InspectorEntry;
      expect(entry).toMatchObject({ scope: 'workbench', direction: 'in' });
      expect(entry.raw).toBeDefined();
      expect(entry.seq).toBeTypeOf('number');
      expect(entry.ts).toBeTruthy();
    }
    tap.destroy();
    expect(tap.exportScope('不存在')).toBe('');
  });

  it('destroy 将残余条目冲刷落盘', () => {
    const dir = tmpDir();
    const tap = new MessageTap({ logDir: dir, batchIntervalMs: 0 });
    tap.record(sampleMessage, { scope: 'workbench', direction: 'in' });
    tap.destroy();
    const lines = readFileSync(join(dir, 'workbench.ndjson'), 'utf-8').trim().split('\n');
    expect(lines).toHaveLength(1);
  });
});

describe('MessageTap clearScope 清空', () => {
  it('按 scope 清空只影响目标来源，其它来源与文件完好', () => {
    const dir = tmpDir();
    const tap = new MessageTap({ logDir: dir, batchIntervalMs: 0 });
    tap.record(sampleMessage, { scope: 'workbench', direction: 'in' });
    tap.record({ type: 'system' }, { scope: 'scenario/quick-start', direction: 'in' });
    tap.flush();

    const result = tap.clearScope('workbench');
    expect(result.cleared).toBe(1);
    expect(result.files).toEqual(['workbench.ndjson']);
    expect(tap.backlog()).toHaveLength(1);
    expect(tap.backlog()[0]?.scope).toBe('scenario/quick-start');
    expect(readFileSync(join(dir, 'workbench.ndjson'), 'utf-8')).toBe('');
    expect(readFileSync(join(dir, 'scenario_quick-start.ndjson'), 'utf-8').trim()).not.toBe('');
    tap.destroy();
  });

  it('清空目标来源时，未落盘的积压条目一并丢弃且不再落盘', () => {
    const dir = tmpDir();
    const tap = new MessageTap({ logDir: dir, batchIntervalMs: 0 });
    tap.record(sampleMessage, { scope: 'workbench', direction: 'in' });
    tap.clearScope('workbench');
    tap.flush();
    expect(readFileSync(join(dir, 'workbench.ndjson'), 'utf-8')).toBe('');
    tap.destroy();
  });

  it('scope 为 null 清空全部来源，截断所有 NDJSON 文件', () => {
    const dir = tmpDir();
    const tap = new MessageTap({ logDir: dir, batchIntervalMs: 0 });
    tap.record(sampleMessage, { scope: 'workbench', direction: 'in' });
    tap.record({ type: 'system' }, { scope: 'scenario/quick-start', direction: 'in' });
    tap.record({ type: 'system' }, { scope: 'extensions', direction: 'in' });
    tap.flush();

    const result = tap.clearScope(null);
    expect(result.cleared).toBe(3);
    expect(result.files.sort()).toEqual([
      'extensions.ndjson',
      'scenario_quick-start.ndjson',
      'workbench.ndjson',
    ]);
    expect(tap.backlog()).toHaveLength(0);
    for (const f of result.files) {
      expect(readFileSync(join(dir, f), 'utf-8')).toBe('');
    }
    tap.destroy();
  });

  it('清空后 seq 继续单调递增，可继续采集', () => {
    const tap = new MessageTap({ logDir: tmpDir(), batchIntervalMs: 0 });
    tap.record(sampleMessage, { scope: 'workbench', direction: 'in' });
    const beforeClear = tap.backlog()[0]!.seq;
    tap.clearScope('workbench');
    const next = tap.record({ type: 'system' }, { scope: 'workbench', direction: 'in' });
    expect(next.seq).toBe(beforeClear + 1);
    tap.destroy();
  });
});