import { describe, expect, it } from 'vitest';
import type { Options, Query } from '@qoder-ai/qoder-agent-sdk';
import { SessionExecutor, type QueryFactory } from '../../src/main/sdk/session-executor';

function makeCapture() {
  const captured: { options?: Options } = {};
  const mockQuery = {
    async *[Symbol.asyncIterator]() {
      // 空会话：立即完成
    },
    interrupt: async () => undefined,
  } as unknown as Query;
  const factory: QueryFactory = ({ prompt, options }) => {
    void prompt;
    captured.options = options;
    return mockQuery;
  };
  return { captured, factory };
}

describe('SessionExecutor 权限通道接缝', () => {
  it('传入 canUseTool 时打开 asyncUserInteraction（否则 CLI headless 裁决，宿主回调不会被调用）', async () => {
    const { captured, factory } = makeCapture();
    const executor = new SessionExecutor(factory);
    executor.start({
      prompt: 'hi',
      canUseTool: async () => ({ behavior: 'allow' }),
    });
    expect(captured.options?.asyncUserInteraction).toBe(true);
    expect(captured.options?.canUseTool).toBeDefined();
    await executor.done();
  });

  it('未传 canUseTool 时关闭 asyncUserInteraction', async () => {
    const { captured, factory } = makeCapture();
    const executor = new SessionExecutor(factory);
    executor.start({ prompt: 'hi' });
    expect(captured.options?.asyncUserInteraction).toBe(false);
    await executor.done();
  });

  it('控制会话同样随 canUseTool 打开 asyncUserInteraction', async () => {
    const { captured, factory } = makeCapture();
    const executor = new SessionExecutor(factory);
    await executor.openControlSession(
      { canUseTool: async () => ({ behavior: 'allow' }) },
      async () => 'ok',
    );
    expect(captured.options?.asyncUserInteraction).toBe(true);
  });
});