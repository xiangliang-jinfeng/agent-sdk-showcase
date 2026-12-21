import { describe, expect, it } from 'vitest';
import { flattenCode, renderCallSnippet } from '../../src/renderer/src/components/inspector-code';
import type { InspectorEntry } from '../../src/renderer/src/components/inspector-filter';

function entry(over: Partial<InspectorEntry> = {}): InspectorEntry {
  return {
    seq: 1,
    ts: '2026-12-15T02:00:00.000Z',
    scope: 'workbench',
    direction: 'out',
    kind: 'message',
    api: 'query()',
    raw: {},
    ...over,
  };
}

describe('renderCallSnippet', () => {
  it('query() 渲染代码骨架并融合 prompt/priority/alias/model', () => {
    const snippet = renderCallSnippet(
      entry({ raw: { prompt: '输出 OK', priority: 'next', alias: 'xlpat', model: 'auto' } }),
    );
    expect(snippet).not.toBeNull();
    const text = flattenCode(snippet!);
    expect(text).toContain("const q = query({");
    expect(text).toContain("prompt: channel,");
    expect(text).toContain('auth: "xlpat"');
    expect(text).toContain('model: "auto"');
    expect(text).toContain("includePartialMessages: true");
    expect(text).toContain('"输出 OK"');
    expect(text).toContain("priority: 'next'");
    expect(text).toContain('next = 排队');
  });

  it('query(插话 now) 渲染 now 优先级与插话注释', () => {
    const text = flattenCode(renderCallSnippet(entry({ api: 'query(插话 now)', raw: { prompt: '停', priority: 'now' } }))!);
    expect(text).toContain("priority: 'now'");
    expect(text).toContain('立即插话');
  });

  it('includePartialMessages 行带高亮标记', () => {
    const snippet = renderCallSnippet(entry({ raw: { prompt: 'x' } }))!;
    const hl = snippet.filter((l) => l.highlight);
    expect(hl).toHaveLength(1);
    expect(hl[0]!.tokens.map((t) => t.text).join('')).toContain('includePartialMessages');
  });

  it('字段缺失时不虚构 auth/model 行', () => {
    const text = flattenCode(renderCallSnippet(entry({ raw: { prompt: 'x' } }))!);
    expect(text).not.toContain('auth:');
    expect(text).not.toContain('model:');
  });

  it('凭据密钥绝不进入代码视图（raw.auth.token 脱敏兜底）', () => {
    const text = flattenCode(
      renderCallSnippet(entry({ raw: { prompt: 'x', auth: { type: 'accessToken', token: 'super-secret-pat' } } }))!,
    );
    expect(text).not.toContain('super-secret-pat');
    expect(text).not.toContain('token');
  });

  it('prompt 含引号/换行时经 JSON.stringify 转义渲染', () => {
    const prompt = '他说 "hello"\n新行';
    const text = flattenCode(renderCallSnippet(entry({ raw: { prompt } }))!);
    expect(text).toContain(JSON.stringify(prompt));
  });

  it('canUseTool(裁决) 渲染 approve/deny 决策', () => {
    const allow = flattenCode(renderCallSnippet(entry({ api: 'canUseTool(裁决)', raw: { decision: 'allow', id: 't1' } }))!);
    expect(allow).toContain("behavior: 'allow'");
    expect(allow).toContain('放行');
    expect(allow).toContain('permissions.decide(id, {');
    const deny = flattenCode(renderCallSnippet(entry({ api: 'canUseTool(裁决)', raw: { decision: 'deny' } }))!);
    expect(deny).toContain("behavior: 'deny'");
    expect(deny).toContain('拒绝');
  });

  it('query.setModel() / query.interrupt() / query.rewind() 渲染简短模板', () => {
    expect(flattenCode(renderCallSnippet(entry({ api: 'query.setModel()', raw: { model: 'ultimate' } }))!)).toContain(
      'q.setModel("ultimate")',
    );
    expect(renderCallSnippet(entry({ api: 'query.setModel()', raw: {} }))).toBeNull();
    expect(flattenCode(renderCallSnippet(entry({ api: 'query.interrupt()', raw: { action: 'interrupt' } }))!)).toContain(
      'q.interrupt()',
    );
    const rewind = flattenCode(
      renderCallSnippet(entry({ api: 'query.rewind()', raw: { action: 'rewind', scope: 'user', messageId: 'm1' } }))!,
    );
    expect(rewind).toContain('q.rewind()');
    expect(rewind).toContain('user');
  });

  it('未知 API 或非调用方向返回 null（UI 回退原始 JSON）', () => {
    expect(renderCallSnippet(entry({ api: '自定步骤', stepId: 's1' }))).toBeNull();
    expect(renderCallSnippet(entry({ direction: 'in', type: 'assistant' }))).toBeNull();
  });
});