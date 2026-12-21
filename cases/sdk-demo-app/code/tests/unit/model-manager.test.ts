import { describe, expect, it, vi } from 'vitest';
import type { Daemon, ModelInfo, Query } from '@qoder-ai/qoder-agent-sdk';
import { ModelManager, UnknownModelError } from '../../src/main/sdk/model-manager';

const MODELS: ModelInfo[] = [
  { value: 'qoder-ultra', displayName: 'Qoder Ultra', description: '' },
  { value: 'byok:gpt-5', modelId: 'gpt-5', displayName: 'BYOK GPT-5', description: '', source: 'user' },
];

const daemon = {
  getModels: vi.fn(async () => MODELS),
} as unknown as Daemon;

describe('模型清单', () => {
  it('从 SDK 拉取并缓存清单', async () => {
    const mgr = new ModelManager();
    const list = await mgr.refresh(daemon);

    expect(list).toEqual(MODELS);
    expect(daemon.getModels).toHaveBeenCalled();
    expect(mgr.getCached()).toEqual(MODELS);
  });

  it('daemon 未就绪时明确报错', async () => {
    const mgr = new ModelManager();
    await expect(mgr.refresh(null)).rejects.toThrow(/daemon/);
  });

  it('首次校验前清单为空时任何模型都被拒', () => {
    const mgr = new ModelManager();
    expect(() => mgr.assertAvailable('qoder-ultra')).toThrow(UnknownModelError);
  });
});

describe('模型校验', () => {
  it('value 或 modelId 命中即通过', async () => {
    const mgr = new ModelManager();
    await mgr.refresh(daemon);

    expect(() => mgr.assertAvailable('qoder-ultra')).not.toThrow();
    expect(() => mgr.assertAvailable('gpt-5')).not.toThrow();
    expect(() => mgr.assertAvailable('byok:gpt-5')).not.toThrow();
  });

  it('非法模型抛出带可用清单的明确错误', async () => {
    const mgr = new ModelManager();
    await mgr.refresh(daemon);

    try {
      mgr.assertAvailable('gpt-3.5');
      expect.unreachable('应当抛出 UnknownModelError');
    } catch (error) {
      expect(error).toBeInstanceOf(UnknownModelError);
      const typed = error as UnknownModelError;
      expect(typed.message).toContain('gpt-3.5');
      expect(typed.message).toContain('qoder-ultra');
    }
  });
});

describe('中途切换模型', () => {
  it('合法模型先校验再调用 Query.setModel', async () => {
    const mgr = new ModelManager();
    await mgr.refresh(daemon);

    const q = { setModel: vi.fn(async () => undefined) } as unknown as Query;
    await mgr.switchModel(q, 'qoder-ultra');

    expect(q.setModel).toHaveBeenCalledWith('qoder-ultra');
  });

  it('非法模型被拒且不触达 SDK', async () => {
    const mgr = new ModelManager();
    await mgr.refresh(daemon);

    const q = { setModel: vi.fn(async () => undefined) } as unknown as Query;
    await expect(mgr.switchModel(q, 'nope-model')).rejects.toBeInstanceOf(UnknownModelError);
    expect(q.setModel).not.toHaveBeenCalled();
  });

  it('无运行中会话时切换被明确拒绝', async () => {
    const mgr = new ModelManager();
    await mgr.refresh(daemon);

    await expect(mgr.switchModel(null, 'qoder-ultra')).rejects.toThrow(/不在运行中/);
  });
});