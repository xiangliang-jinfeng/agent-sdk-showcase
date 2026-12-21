import { describe, expect, it } from 'vitest';
import { buildDaemonOptions, resolveCliRuntime } from '../../src/main/sdk/cli';

const exists = (p: string): boolean => p.includes('/exists/');

describe('CLI 解析链', () => {
  it('显式配置优先于其他来源', () => {
    const r = resolveCliRuntime({
      explicitPath: '/opt/custom/qodercli',
      env: { QODERCLI_PATH: '/env/qodercli' },
      locateBundledCli: () => '/bundled/qodercli',
      exists,
    });
    expect(r.source).toBe('explicit');
    expect(r.pathToQoderCLIExecutable).toBe('/opt/custom/qodercli');
    expect(r.isUsable).toBe(false); // /opt/custom 不在可判定存在集合内
  });

  it('无显式配置时回退到 QODERCLI_PATH', () => {
    const r = resolveCliRuntime({
      env: { QODERCLI_PATH: '/exists/env-qodercli' },
      locateBundledCli: () => '/bundled/qodercli',
      exists,
    });
    expect(r.source).toBe('env');
    expect(r.isUsable).toBe(true);
  });

  it('再回退到 SDK bundled CLI', () => {
    const r = resolveCliRuntime({
      env: {},
      locateBundledCli: () => '/exists/bundled/qodercli',
      exists,
    });
    expect(r.source).toBe('bundled');
    expect(r.isUsable).toBe(true);
  });

  it('bundled 缺失时落到本机安装', () => {
    const r = resolveCliRuntime({
      env: {},
      locateBundledCli: () => null,
      exists,
    });
    expect(r.source).toBe('system');
  });
});

describe('buildDaemonOptions', () => {
  it('显式路径透传给 startDaemon', () => {
    expect(buildDaemonOptions({ pathToQoderCLIExecutable: '/x/qodercli' })).toEqual({
      pathToQoderCLIExecutable: '/x/qodercli',
    });
  });

  it('无显式路径时不注入该字段（交还 SDK 自身解析链）', () => {
    expect(buildDaemonOptions({})).toEqual({});
  });
});