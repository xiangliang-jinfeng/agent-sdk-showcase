import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { StartDaemonOptions } from '@qoder-ai/qoder-agent-sdk';

export type CliSource = 'explicit' | 'env' | 'bundled' | 'system';

export interface CliResolution {
  source: CliSource;
  /** 实际提交给 SDK 的显式路径；SDK 自行回退时为空。 */
  pathToQoderCLIExecutable?: string;
  /** 该来源在当前环境是否可用（用于 UI 诊断展示）。 */
  isUsable: boolean;
  detail: string;
}

export interface CliResolutionInput {
  /** 应用配置中的显式覆盖（最高优先级）。 */
  explicitPath?: string;
  env?: NodeJS.ProcessEnv;
  /** SDK 包内的 bundled CLI 路径探测函数，便于单测注入。 */
  locateBundledCli?: () => string | null;
  exists?: (p: string) => boolean;
}

/** 解析链：应用显式配置 → QODERCLI_PATH → SDK bundled CLI → 本机安装。 */
export function resolveCliRuntime(input: CliResolutionInput = {}): CliResolution {
  const env = input.env ?? process.env;
  const exists = input.exists ?? existsSync;

  if (input.explicitPath) {
    return {
      source: 'explicit',
      pathToQoderCLIExecutable: input.explicitPath,
      isUsable: exists(input.explicitPath),
      detail: input.explicitPath,
    };
  }

  const fromEnv = env['QODERCLI_PATH'];
  if (fromEnv) {
    return {
      source: 'env',
      isUsable: exists(fromEnv),
      detail: fromEnv,
    };
  }

  const bundled = (input.locateBundledCli ?? locateBundledCli)();
  if (bundled) {
    return {
      source: 'bundled',
      isUsable: exists(bundled),
      detail: bundled,
    };
  }

  return {
    source: 'system',
    isUsable: false,
    detail: 'PATH 上的 qodercli（未安装或以 Worker 运行时承载）',
  };
}

/** 应用配置覆盖链中唯一需要显式传给 startDaemon 的字段。 */
export function buildDaemonOptions(opts: {
  pathToQoderCLIExecutable?: string;
}): Pick<StartDaemonOptions, 'pathToQoderCLIExecutable'> {
  if (opts.pathToQoderCLIExecutable) {
    return { pathToQoderCLIExecutable: opts.pathToQoderCLIExecutable };
  }
  return {};
}

function locateBundledCli(): string | null {
  try {
    // require.resolve 定位包根（打包后 dist 内路径由 electron-builder extraResources 提供，见打包任务）
    const pkgRoot = require.resolve('@qoder-ai/qoder-agent-sdk/package.json');
    return join(pkgRoot, '..', 'dist', '_bundled', 'qodercli');
  } catch {
    return null;
  }
}