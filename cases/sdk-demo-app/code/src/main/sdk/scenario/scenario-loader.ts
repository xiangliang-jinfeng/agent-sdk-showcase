import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  scenarioSchema,
  type ScenarioDefinition,
  type ScenarioLoadError,
  type ScenarioLoadResult,
} from '../../../shared/scenario';

export interface ScenarioLoaderOptions {
  /** 内置场景目录（随应用分发；加载顺序在前）。 */
  builtInDir: string | null;
  /** 用户自定义场景目录（叠加；同 id 覆盖内置定义）。 */
  userDir: string | null;
  /** 引擎已注册的步骤模块名清单；定义引用了未知模块会被拒绝。 */
  knownModules?: readonly string[];
}

/**
 * 八课教学顺序（目录展示按此排序，第 1 课在最前）；
 * 未列入的自定义场景保持加载顺序，排在内置课程之后。
 */
const LESSON_ORDER = [
  'quick-start',
  'streaming',
  'tools-permissions',
  'hooks',
  'mcp',
  'session-management',
  'byok',
  'control-interrupt',
] as const;

/** 校验失败与解析异常统一转成可读错误（文件名 + 原因）。 */
function toError(file: string, error: unknown): ScenarioLoadError {
  const message =
    error instanceof Error
      ? error.message
      : String(error);
  return { file, message };
}

/**
 * 场景加载器：数据驱动的场景定义入口。
 * 内置目录 → 用户目录依次加载 `*.json`：zod 结构校验 + 跨字段一致性校验
 * （步骤 id 唯一、注解 token 存在于代码、模块已注册）；同 id 后加载者覆盖先加载者。
 * 任一文件非法只影响该文件（记录错误），不阻断其余场景。
 */
export class ScenarioLoader {
  constructor(private readonly opts: ScenarioLoaderOptions) {}

  load(): ScenarioLoadResult {
    const scenarios = new Map<string, ScenarioDefinition>();
    const warnings: ScenarioLoadError[] = [];
    const dirs = [this.opts.builtInDir, this.opts.userDir].filter(
      (d): d is string => d !== null,
    );

    for (const dir of dirs) {
      for (const fileName of listJsonFiles(dir)) {
        const file = join(dir, fileName);
        let parsed: unknown;
        try {
          parsed = JSON.parse(readFileSync(file, 'utf-8'));
        } catch (error) {
          warnings.push(toError(`${fileName}：不是合法 JSON`, error));
          continue;
        }
        const result = scenarioSchema.safeParse(parsed);
        if (!result.success) {
          warnings.push({
            file: fileName,
            message: result.error.issues
              .map((i) => `${i.path.join('.') || '(根)'}: ${i.message}`)
              .join('；'),
          });
          continue;
        }
        const scenario = result.data;
        const violation = this.crossValidate(scenario, fileName);
        if (violation) {
          warnings.push(violation);
          continue;
        }
        if (scenarios.has(scenario.id)) {
          warnings.push({
            file: fileName,
            message: `场景 id "${scenario.id}" 重复，后加载的定义覆盖了先前的定义`,
          });
        }
        scenarios.set(scenario.id, scenario);
      }
    }

    const ordered = [...scenarios.entries()]
      .map(([id, scenario]) => ({ id, scenario }))
      .sort((a, b) => {
        const ai = LESSON_ORDER.indexOf(a.id as (typeof LESSON_ORDER)[number]);
        const bi = LESSON_ORDER.indexOf(b.id as (typeof LESSON_ORDER)[number]);
        if (ai >= 0 && bi >= 0) return ai - bi;
        if (ai >= 0) return -1;
        if (bi >= 0) return 1;
        return 0;
      })
      .map((entry) => entry.scenario);

    return {
      scenarios: ordered,
      errors: warnings,
    };
  }

  private crossValidate(s: ScenarioDefinition, fileName: string): ScenarioLoadError | null {
    const seen = new Set<string>();
    for (const step of s.steps) {
      if (seen.has(step.id)) {
        return { file: fileName, message: `步骤 id "${step.id}" 在场景内重复` };
      }
      seen.add(step.id);
      if (this.opts.knownModules && !this.opts.knownModules.includes(step.module)) {
        return {
          file: fileName,
          message: `步骤 "${step.id}" 引用了未注册的模块 "${step.module}"（已注册：${this.opts.knownModules.join(', ') || '无'}）`,
        };
      }
      for (const annotation of step.annotations) {
        if (!step.code.includes(annotation.token)) {
          return {
            file: fileName,
            message: `步骤 "${step.id}" 的注解 token "${annotation.token}" 未出现在代码片段中（注解必须与实际展示代码一致）`,
          };
        }
      }
    }
    return null;
  }
}

function listJsonFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
  } catch {
    // 目录不存在（如用户从未添加自定义场景）不是错误
    return [];
  }
}

export type { ScenarioDefinition };