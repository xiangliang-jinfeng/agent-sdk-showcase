import { describe, expect, it, vi } from 'vitest';
import {
  APPROVAL_TIMEOUT_MS,
  PermissionDecisionChannel,
} from '../../src/main/sdk/permissions';

const opts = () => ({ signal: new AbortController().signal, toolUseID: 'toolu_test' });

describe('PermissionDecisionChannel', () => {
  it('auto-approve 直接放行', async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('auto-approve');
    await expect(channel.canUseTool('Bash', {}, opts())).resolves.toEqual({
      behavior: 'allow',
    });
  });

  it('allowlist 按原名匹配内置工具', async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('allowlist');
    channel.setAllowlist(['Bash']);
    await expect(channel.canUseTool('Bash', {}, opts())).resolves.toEqual({
      behavior: 'allow',
    });
  });

  it('CLI 上报 mcp_call：白名单按 input.toolName 里的真实工具名匹配', async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('allowlist');
    channel.setAllowlist(['mcp__sdk-demo-tools__add_numbers']);
    await expect(
      channel.canUseTool(
        'mcp_call',
        { toolName: 'mcp__sdk-demo-tools__add_numbers', arguments: { a: 1, b: 2 } },
        opts(),
      ),
    ).resolves.toEqual({ behavior: 'allow' });
  });

  it('CLI 上报 mcp_call：未命中白名单走 ask 路径（未门控策略立即拒绝）', async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('allowlist');
    channel.setAllowlist(['mcp__sdk-demo-tools__add_numbers']);
    channel.setUngatedPolicy({ behavior: 'deny', message: '未预置该工具裁决，默认拒绝' });
    await expect(
      channel.canUseTool(
        'mcp_call',
        { toolName: 'mcp__sdk-demo-tools__echo' },
        opts(),
      ),
    ).resolves.toMatchObject({ behavior: 'deny' });
  });

  it('ask + 脚本化队列：按 input.toolName 真实名命中，消费一次', async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('ask');
    channel.setUngatedPolicy({ behavior: 'deny', message: '兜底拒绝' });
    channel.enqueueDecision('mcp__sdk-demo-tools__echo', { behavior: 'allow' });
    let requests = 0;
    channel.events.on('request', () => {
      requests += 1;
    });
    await expect(
      channel.canUseTool('mcp_call', { toolName: 'mcp__sdk-demo-tools__echo' }, opts()),
    ).resolves.toEqual({ behavior: 'allow' });
    // 队列已消费：第二次落入未门控策略
    await expect(
      channel.canUseTool('mcp_call', { toolName: 'mcp__sdk-demo-tools__echo' }, opts()),
    ).resolves.toMatchObject({ behavior: 'deny', message: '兜底拒绝' });
    expect(requests).toBe(2);
  });

  it("ask + '*' 队列匹配器兜底全部工具", async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('ask');
    channel.enqueueDecision('*', { behavior: 'deny', message: '全部拒绝' });
    await expect(channel.canUseTool('Read', {}, opts())).resolves.toMatchObject({
      behavior: 'deny',
      message: '全部拒绝',
    });
  });

  it('ask + 无队列无门控：事件广播，中断信号立即以拒绝结案并撤回审批卡', async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('ask');
    const controller = new AbortController();
    let request: { id: string } | undefined;
    const withdrawn: { id: string; reason: string }[] = [];
    channel.events.on('request', (r) => {
      request = r;
    });
    channel.events.on('withdrawn', (w) => withdrawn.push(w));
    const pending = channel.canUseTool('Bash', {}, { signal: controller.signal, toolUseID: 'toolu_test' });
    controller.abort();
    await expect(pending).resolves.toMatchObject({
      behavior: 'deny',
      message: '查询已中断，该工具调用未获批准',
    });
    expect(request?.id).toBeTruthy();
    expect(withdrawn).toHaveLength(1);
    expect(withdrawn[0]).toMatchObject({ id: request!.id, reason: 'aborted' });
    expect(channel.hasPendingRequests()).toBe(false);
  });

  it('ask + 无队列无门控：30 秒超时默认拒绝并撤回审批卡', async () => {
    vi.useFakeTimers();
    try {
      const channel = new PermissionDecisionChannel();
      channel.setMode('ask');
      let request: { id: string } | undefined;
      const withdrawn: { id: string; reason: string }[] = [];
      channel.events.on('request', (r) => {
        request = r;
      });
      channel.events.on('withdrawn', (w) => withdrawn.push(w));
      const pending = channel.canUseTool('Bash', {}, {
        signal: new AbortController().signal,
        toolUseID: 'toolu_test',
      });
      await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS);
      await expect(pending).resolves.toMatchObject({
        behavior: 'deny',
        message: '审批超时，默认拒绝',
      });
      expect(withdrawn).toHaveLength(1);
      expect(withdrawn[0]).toMatchObject({ id: request!.id, reason: 'timeout' });
      expect(channel.hasPendingRequests()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('decide 回填一次生效，重复回填返回 false', async () => {
    const channel = new PermissionDecisionChannel();
    channel.setMode('ask');
    let id = '';
    channel.events.on('request', (r) => {
      id = r.id;
    });
    const pending = channel.canUseTool('Bash', {}, opts());
    expect(channel.decide(id, { behavior: 'allow' })).toBe(true);
    await expect(pending).resolves.toEqual({ behavior: 'allow' });
    expect(channel.decide(id, { behavior: 'allow' })).toBe(false);
    expect(channel.hasPendingRequests()).toBe(false);
  });
});