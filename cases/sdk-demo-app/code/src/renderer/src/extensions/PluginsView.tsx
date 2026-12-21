import { useState } from 'react';
import type { useExtensions } from './useExtensions';
import type { PluginView, ReloadPluginsView } from './useExtensions';
import styles from './extensions.module.css';

type Ext = ReturnType<typeof useExtensions>;

const SCOPE_LABEL: Record<string, string> = {
  user: '用户级（~/.qoder）',
  project: '项目级（demo-project）',
  local: '本地（仅当前工程）',
};

function ResourceChips({ plugin }: { plugin: PluginView }): React.JSX.Element {
  const r = plugin.resources;
  if (!r) return <span className={styles.dim}>（资源信息不可用）</span>;
  const parts: Array<[string, number]> = [
    ['skills', r.skills.length],
    ['agents', r.agents.length],
    ['mcpServers', r.mcpServers.length],
    ['commands', r.commands.length],
    ['hooks', r.hooks.length],
  ];
  const title = parts
    .map(([kind]) => `${kind}: ${r[kind as keyof typeof r].map((x) => x.name).join(', ') || '无'}`)
    .join('\n');
  return (
    <span className={styles.chips} title={title}>
      {parts.map(([kind, count]) => (
        <span key={kind} className={count > 0 ? styles.chipOn : styles.chipOff}>
          {kind}:{count}
        </span>
      ))}
    </span>
  );
}

export function PluginsView({ ext }: { ext: Ext }): React.JSX.Element {
  const [path, setPath] = useState('');
  const [scope, setScope] = useState('user');
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<{
    valid: boolean;
    summary: { errorCount: number; warningCount: number; componentCount: number };
    diagnostics: Array<{ severity: string; code: string; message: string }>;
  } | null>(null);
  const [uninstallResult, setUninstallResult] = useState<{
    pluginId: string;
    fullyRemoved: boolean;
    reverseDependents: string[];
  } | null>(null);
  const [reloadResult, setReloadResult] = useState<ReloadPluginsView | null>(null);
  const [keepData, setKeepData] = useState(false);

  const doValidate = async (): Promise<void> => {
    if (!path.trim()) return;
    setValidating(true);
    setValidation(null);
    const report = await ext.validatePlugin(path.trim());
    setValidating(false);
    if (report) {
      setValidation({
        valid: report.valid,
        summary: report.summary,
        diagnostics: report.diagnostics.map((d) => ({ severity: d.severity, code: d.code, message: d.message })),
      });
    }
  };

  const doInstall = async (): Promise<void> => {
    if (!path.trim()) return;
    await ext.installPlugin(path.trim(), scope);
    setValidation(null);
  };

  const doUninstall = async (plugin: PluginView): Promise<void> => {
    const result = await ext.uninstallPlugin(plugin.id, plugin.scope, keepData);
    setUninstallResult(
      result
        ? {
            pluginId: result.pluginId,
            fullyRemoved: result.fullyRemoved,
            reverseDependents: result.reverseDependents,
          }
        : null,
    );
  };

  const doReload = async (): Promise<void> => {
    setReloadResult(null);
    const result = await ext.reloadPlugins();
    if (result) setReloadResult(result);
    await ext.refreshSessionPlugins();
  };

  return (
    <div className={styles.columns}>
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>安装本地插件</h2>
        <div className={styles.formRow}>
          <input
            className={styles.textInput}
            placeholder="插件目录路径（含 plugin.json 的目录）…"
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
        </div>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel}>
            安装 scope
            <select className={styles.select} value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="user">user</option>
              <option value="project">project</option>
              <option value="local">local</option>
            </select>
          </label>
          <button type="button" className={styles.secondaryBtn} onClick={() => void doValidate()} disabled={validating || !path.trim()}>
            {validating ? '校验中…' : '先校验'}
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => void doInstall()}
            disabled={!path.trim() || (validation !== null && !validation.valid)}
          >
            安装
          </button>
        </div>
        {validation && (
          <div className={validation.valid ? styles.okBox : styles.errBox}>
            <div className={styles.mono}>
              {validation.valid
                ? `校验通过：${validation.summary.componentCount} 个组件，${validation.summary.warningCount} 个警告`
                : `校验失败：${validation.summary.errorCount} 个错误，${validation.summary.warningCount} 个警告`}
            </div>
            {validation.diagnostics.slice(0, 8).map((d) => (
              <div key={`${d.code}-${d.message}`} className={styles.diagnostic}>
                [{d.severity}] {d.code}: {d.message}
              </div>
            ))}
          </div>
        )}
        <p className={styles.dim}>
          scope 说明：{Object.entries(SCOPE_LABEL).map(([k, v]) => `${k} = ${v}`).join('；')}
        </p>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>已安装插件</h2>
          <button type="button" className={styles.secondaryBtn} onClick={() => void ext.refreshPlugins()}>
            刷新
          </button>
        </div>
        {ext.plugins.length === 0 && <p className={styles.dim}>暂无已安装插件。</p>}
        {ext.plugins.map((p) => (
          <div key={p.id} className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardName}>{p.displayName ?? p.name}</span>
              <span className={styles.mono}>
                v{p.version} · {p.scope}
              </span>
              <span className={p.enabled ? styles.badgeOn : styles.badgeOff}>{p.enabled ? '已启用' : '已停用'}</span>
            </div>
            {p.description && <div className={styles.dim}>{p.description}</div>}
            <div className={styles.cardMeta}>
              <ResourceChips plugin={p} />
              <span className={styles.mono}>{p.id}</span>
            </div>
            <div className={styles.cardActions}>
              {p.enabled ? (
                p.canDisable && (
                  <button type="button" className={styles.secondaryBtn} onClick={() => void ext.togglePlugin(p.id, p.scope, false)}>
                    停用
                  </button>
                )
              ) : (
                <button type="button" className={styles.secondaryBtn} onClick={() => void ext.togglePlugin(p.id, p.scope, true)}>
                  启用
                </button>
              )}
              <label className={styles.checkbox}>
                <input type="checkbox" checked={keepData} onChange={(e) => setKeepData(e.target.checked)} />
                卸载时保留数据
              </label>
              <button type="button" className={styles.dangerBtn} onClick={() => void doUninstall(p)}>
                卸载
              </button>
            </div>
          </div>
        ))}
        {uninstallResult && (
          <div className={styles.okBox}>
            <div className={styles.mono}>
              已卸载 {uninstallResult.pluginId}（fullyRemoved: {String(uninstallResult.fullyRemoved)}）
            </div>
            {uninstallResult.reverseDependents.length > 0 && (
              <div className={styles.warnText}>
                受影响的反向依赖插件：{uninstallResult.reverseDependents.join(', ')}
              </div>
            )}
          </div>
        )}
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>会话级插件</h2>
          <button type="button" className={styles.secondaryBtn} onClick={() => void ext.refreshSessionPlugins()}>
            读取 q.listPlugins()
          </button>
          <button type="button" className={styles.primaryBtn} onClick={() => void doReload()}>
            插件重载 q.reloadPlugins()
          </button>
        </div>
        <p className={styles.dim}>会话不在运行中时不可用；重载结果按 commands / agents / plugins / mcpServers 分类，error_count 如实展示。</p>
        {ext.sessionPlugins.length === 0 ? (
          <p className={styles.dim}>会话级清单为空（会话未运行或未加载插件）。</p>
        ) : (
          ext.sessionPlugins.map((p) => (
            <div key={p.id} className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.cardName}>{p.displayName ?? p.name}</span>
                <span className={p.enabled ? styles.badgeOn : styles.badgeOff}>{p.enabled ? '已启用' : '已停用'}</span>
              </div>
              <ResourceChips plugin={p} />
            </div>
          ))
        )}
        {reloadResult && (
          <div className={styles.okBox}>
            <div className={styles.mono}>
              commands: {reloadResult.commands.length} · agents: {reloadResult.agents.length} · plugins:{' '}
              {reloadResult.plugins.length} · mcpServers: {reloadResult.mcpServers.length}
              {typeof reloadResult.error_count === 'number' && (
                <span className={reloadResult.error_count > 0 ? styles.warnText : ''}>
                  {' '}
                  · error_count: {reloadResult.error_count}
                </span>
              )}
            </div>
            <div className={styles.dim}>
              {reloadResult.plugins.map((pl) => pl.name).join(', ') || '（无插件）'}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
