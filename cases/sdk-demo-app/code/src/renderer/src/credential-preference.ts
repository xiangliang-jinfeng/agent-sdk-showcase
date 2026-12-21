/**
 * 凭据选择的持久偏好：localStorage 只存别名（渲染进程可见的最小信息），
 * 绝不存密钥内容；密钥始终只在 main 进程经 safeStorage 加密落盘。
 * 显式「取消选择」记为 set:true + alias:null，与「从未选择」(set:false)
 * 区分——后者允许场景侧「仅一份凭据时自动选中」的便利逻辑。
 */
const KEY = 'sdk-demo:credential-alias';

export interface AliasPreference {
  set: boolean;
  alias: string | null;
}

export function getAliasPreference(): AliasPreference {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return { set: false, alias: null };
    return { set: true, alias: raw === '' ? null : raw };
  } catch {
    return { set: false, alias: null };
  }
}

/** 记录选择；alias 为 null 表示显式「不选」。 */
export function saveAliasPreference(alias: string | null): void {
  try {
    localStorage.setItem(KEY, alias ?? '');
  } catch {
    // 存储不可用时退化为仅本次运行生效
  }
}

/** 清除偏好，回到「从未选择」状态（允许自动选中逻辑）。 */
export function clearAliasPreference(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // 同上
  }
}