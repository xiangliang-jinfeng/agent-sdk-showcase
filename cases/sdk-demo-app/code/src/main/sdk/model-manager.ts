import type { Daemon, ModelInfo, Query } from '@qoder-ai/qoder-agent-sdk';

export class UnknownModelError extends Error {
  constructor(
    public readonly model: string,
    public readonly available: readonly string[],
  ) {
    super(`模型 "${model}" 不在可用清单中（可用：${available.join(', ') || '无'}）`);
    this.name = 'UnknownModelError';
  }
}

export type FetchModels = (daemon: Daemon | null) => Promise<ModelInfo[]>;

const defaultFetchModels: FetchModels = async (daemon) => {
  if (!daemon) throw new Error('daemon 未就绪，无法获取模型清单');
  return daemon.getModels();
};

/**
 * 模型清单与切换：清单来自 SDK 报告（daemon.getModels），
 * 会话启动用 `options.model`，会话中途用 `Query.setModel()`。
 * 非法模型在服务层即被拒绝并给出明确错误（SDK 侧拒绝原样透传）。
 */
export class ModelManager {
  private cached: ModelInfo[] = [];

  constructor(private readonly fetchModels: FetchModels = defaultFetchModels) {}

  async refresh(daemon: Daemon | null): Promise<ModelInfo[]> {
    this.cached = await this.fetchModels(daemon);
    return this.cached;
  }

  getCached(): ModelInfo[] {
    return this.cached;
  }

  /** 校验模型名是否在 SDK 报告的可用清单中。 */
  assertAvailable(model: string): void {
    const found = this.cached.some((m) => m.value === model || m.modelId === model);
    if (!found) {
      throw new UnknownModelError(model, this.cached.map((m) => m.value));
    }
  }

  /** 会话中途切换模型：先做清单校验，再透传 SDK 的 setModel。 */
  async switchModel(q: Query | null, model: string): Promise<void> {
    if (!q) {
      throw new Error('会话不在运行中，无法切换模型');
    }
    this.assertAvailable(model);
    await q.setModel(model);
  }
}