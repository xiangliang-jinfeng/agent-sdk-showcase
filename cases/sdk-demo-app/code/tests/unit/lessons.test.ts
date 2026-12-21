import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ScenarioLoader } from '../../src/main/sdk/scenario/scenario-loader';
import '../../src/main/sdk/scenario/modules';
import { listStepModuleNames } from '../../src/main/sdk/scenario/step-modules';

const builtInDir = join(__dirname, '..', '..', 'scenarios');

/** 八课能力清单（对应 scenarios/CAPABILITIES.md 与 tasks.md 7.5）。 */
const CAPABILITIES: Array<{ capability: string; scenarioIds: string[] }> = [
  { capability: 'Quick Start', scenarioIds: ['quick-start'] },
  { capability: '流式输出', scenarioIds: ['streaming'] },
  { capability: '工具与权限', scenarioIds: ['tools-permissions'] },
  { capability: 'Hooks', scenarioIds: ['hooks'] },
  { capability: 'MCP', scenarioIds: ['mcp'] },
  { capability: '会话管理', scenarioIds: ['session-management'] },
  { capability: 'BYOK', scenarioIds: ['byok'] },
  { capability: 'Steering / 中断 / 停止任务', scenarioIds: ['control-interrupt'] },
];

describe('初始场景课（八课）', () => {
  it('八个内置场景全部通过校验加载，无错误', () => {
    const loader = new ScenarioLoader({
      builtInDir,
      userDir: null,
      knownModules: listStepModuleNames(),
    });
    const result = loader.load();
    expect(result.errors).toEqual([]);
    const ids = result.scenarios.map((s) => s.id).sort();
    expect(ids).toEqual(
      CAPABILITIES.flatMap((c) => c.scenarioIds).sort(),
    );
  });

  it('目录按教学顺序返回（第一课在最前，依次至第八课）', () => {
    const loader = new ScenarioLoader({
      builtInDir,
      userDir: null,
      knownModules: listStepModuleNames(),
    });
    const result = loader.load();
    expect(result.scenarios.map((s) => s.id)).toEqual(
      CAPABILITIES.flatMap((c) => c.scenarioIds),
    );
  });

  it('每课能力类别至少一个场景覆盖，且场景 id 互不重复', () => {
    const ids = CAPABILITIES.flatMap((c) => c.scenarioIds);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { capability, scenarioIds } of CAPABILITIES) {
      expect(scenarioIds.length, `能力「${capability}」无课程覆盖`).toBeGreaterThan(0);
    }
    expect(CAPABILITIES).toHaveLength(8);
  });

  it('每课的注解 token 全部存在于展示代码中（loader 交叉校验已断言，此处复核样例）', () => {
    const loader = new ScenarioLoader({
      builtInDir,
      userDir: null,
      knownModules: listStepModuleNames(),
    });
    const result = loader.load();
    for (const scenario of result.scenarios) {
      for (const step of scenario.steps) {
        for (const annotation of step.annotations) {
          expect(
            step.code.includes(annotation.token),
            `${scenario.id}/${step.id} 注解 token「${annotation.token}」不在代码中`,
          ).toBe(true);
        }
      }
    }
  });

  it('场景定义只引用已注册的步骤模块', () => {
    const known = new Set(listStepModuleNames());
    expect(known).toEqual(
      new Set([
        'run-query-step',
        'streaming-step',
        'tools-permission-step',
        'hooks-demo-step',
        'mcp-calculator-step',
        'session-apis-step',
        'byok-step',
        'control-interrupt-step',
      ]),
    );
  });
});
