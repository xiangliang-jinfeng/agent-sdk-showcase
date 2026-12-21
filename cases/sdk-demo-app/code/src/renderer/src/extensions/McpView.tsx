import { useState } from 'react';
import type { McpConfigDraftDto } from '../../../shared/ipc';
import type { useExtensions } from './useExtensions';
import type { McpConfigView, McpOAuthView } from './useExtensions';
import styles from './extensions.module.css';

type Ext = ReturnType<typeof useExtensions>;

const STATUS_BUCKET_LABEL: Record<string, string> = {
  pending: '待连接',
  connecting: '连接中',
  connected: '已连接',
  failed: '失败',
  'needs-auth': '需认证',
  disabled: '已停用',
  other: '其他（SDK 原样）',
};

const STATUS_BUCKET_CLASS: Record<string, string> = {
  pending: 'badgeWarn',
  connecting: 'badgeWarn',
  connected: 'badgeOn',
  failed: 'badgeOff',
  'needs-auth': 'badgeWarn',
  disabled: 'badgeOff',
  other: 'badgeOff',
};

function parseKeyValues(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\n/)) {
    const sep = line.indexOf('=');
    if (sep <= 0) continue;
    const key = line.slice(0, sep).trim();
    const value = line.slice(sep + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function formatKeyValues(record?: Record<string, string>): string {
  return Object.entries(record ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

export function McpView({ ext }: { ext: Ext }): React.JSX.Element {
  const [draftKind, setDraftKind] = useState<'stdio' | 'sse' | 'http'>('stdio');
  const [draftName, setDraftName] = useState('');
  const [draftCommand, setDraftCommand] = useState('');
  const [draftArgs, setDraftArgs] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [draftEnv, setDraftEnv] = useState('');
  const [draftHeaders, setDraftHeaders] = useState('');
  const [draftTimeout, setDraftTimeout] = useState('');
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [oauth, setOAuth] = useState<(McpOAuthView & { serverName: string }) | null>(null);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [reloadServerIds, setReloadServerIds] = useState('');

  const resetDraft = (): void => {
    setDraftName('');
    setDraftCommand('');
    setDraftArgs('');
    setDraftUrl('');
    setDraftEnv('');
    setDraftHeaders('');
    setDraftTimeout('');
    setDraftEnabled(true);
    setEditingKey(null);
  };

  const buildDraft = (): McpConfigDraftDto => {
    const args = draftArgs
      .split(/\n/)
      .map((a) => a.trim())
      .filter(Boolean);
    return {
      kind: draftKind,
      name: draftName.trim(),
      enabled: draftEnabled,
      command: draftKind === 'stdio' ? draftCommand.trim() : undefined,
      args: args.length > 0 ? args : undefined,
      env: Object.keys(parseKeyValues(draftEnv)).length > 0 ? parseKeyValues(draftEnv) : undefined,
      url: draftKind !== 'stdio' ? draftUrl.trim() : undefined,
      headers: Object.keys(parseKeyValues(draftHeaders)).length > 0 ? parseKeyValues(draftHeaders) : undefined,
      timeout: draftTimeout.trim() ? Number(draftTimeout.trim()) : undefined,
    };
  };

  const doCreate = async (): Promise<void> => {
    await ext.createMcpConfig(buildDraft());
    resetDraft();
  };

  const startEdit = (config: McpConfigView): void => {
    setEditingKey(config.configKey);
    setDraftKind(config.kind);
    setDraftName(config.name);
    setDraftCommand(config.command ?? '');
    setDraftArgs((config.args ?? []).join('\n'));
    setDraftUrl(config.url ?? '');
    setDraftEnv(formatKeyValues(config.env));
    setDraftHeaders(formatKeyValues(config.headers));
    setDraftTimeout(config.timeout ? String(config.timeout) : '');
    setDraftEnabled(config.enabled);
  };

  const doSave = async (): Promise<void> => {
    if (!editingKey) return;
    await ext.updateMcpConfig(editingKey, buildDraft());
    resetDraft();
  };

  const doRemove = async (config: McpConfigView): Promise<void> => {
    await ext.removeMcpConfig(config.configKey);
  };

  const doToggle = async (config: McpConfigView): Promise<void> => {
    await ext.setMcpEnabled(config.configKey, !config.enabled);
  };

  const doApply = async (): Promise<void> => {
    await ext.applyMcpConfigs();
    await ext.refreshMcpStatuses();
  };

  const doReload = async (): Promise<void> => {
    const ids = reloadServerIds
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    await ext.reloadMcpServers(ids.length > 0 ? ids : undefined);
    await ext.refreshMcpStatuses();
  };

  const doOAuthStart = async (serverName: string): Promise<void> => {
    const result = await ext.startMcpOAuth(serverName);
    if (result) {
      setOAuth({ ...result, serverName });
      if (result.authUrl) {
        // Electron 默认以新窗口打开外部 URL；自定义协议回调由演示者复制回填
        window.open(result.authUrl, '_blank');
      }
    }
  };

  const doOAuthSubmit = async (): Promise<void> => {
    if (!oauth || !callbackUrl.trim()) return;
    await ext.submitMcpOAuthCallback(oauth.serverName, callbackUrl.trim());
    setOAuth(null);
    setCallbackUrl('');
    await ext.refreshMcpStatuses();
  };

  const isRemote = draftKind !== 'stdio';

  return (
    <div className={styles.columns}>
      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>配置库（基本路径：下次会话建立时注入）</h2>
          <button type="button" className={styles.secondaryBtn} onClick={() => void ext.refreshMcpConfigs()}>
            刷新
          </button>
        </div>
        <div className={styles.formRow}>
          <select className={styles.select} value={draftKind} onChange={(e) => setDraftKind(e.target.value as 'stdio' | 'sse' | 'http')}>
            <option value="stdio">stdio</option>
            <option value="sse">sse</option>
            <option value="http">http</option>
          </select>
          <input className={styles.textInput} placeholder="server 名（配置键）" value={draftName} onChange={(e) => setDraftName(e.target.value)} disabled={editingKey !== null} />
          <label className={styles.checkbox}>
            <input type="checkbox" checked={draftEnabled} onChange={(e) => setDraftEnabled(e.target.checked)} />
            启用
          </label>
        </div>
        {draftKind === 'stdio' ? (
          <>
            <div className={styles.formRow}>
              <input className={styles.textInput} placeholder="command（如 npx / node）" value={draftCommand} onChange={(e) => setDraftCommand(e.target.value)} />
            </div>
            <div className={styles.formRow}>
              <textarea
                className={styles.codeArea}
                rows={2}
                placeholder={'args（每行一个，可选）'}
                value={draftArgs}
                onChange={(e) => setDraftArgs(e.target.value)}
              />
            </div>
            <div className={styles.formRow}>
              <textarea
                className={styles.codeArea}
                rows={4}
                placeholder={'env（KEY=VALUE 每行一个；敏感键如 TOKEN/SECRET 加密存储，回显 [REDACTED]）'}
                value={draftEnv}
                onChange={(e) => setDraftEnv(e.target.value)}
              />
            </div>
          </>
        ) : (
          <>
            <div className={styles.formRow}>
              <input className={styles.textInput} placeholder="url（https://…）" value={draftUrl} onChange={(e) => setDraftUrl(e.target.value)} />
            </div>
            <div className={styles.formRow}>
              <textarea
                className={styles.codeArea}
                rows={4}
                placeholder={'headers（KEY=VALUE 每行一个；敏感键加密存储）'}
                value={draftHeaders}
                onChange={(e) => setDraftHeaders(e.target.value)}
              />
            </div>
          </>
        )}
        <div className={styles.formRow}>
          <input
            className={styles.textInput}
            placeholder="timeout（毫秒，可选）"
            value={draftTimeout}
            onChange={(e) => setDraftTimeout(e.target.value)}
          />
        </div>
        <div className={styles.formRow}>
          {editingKey === null ? (
            <button type="button" className={styles.primaryBtn} onClick={() => void doCreate()} disabled={!draftName.trim()}>
              新增配置
            </button>
          ) : (
            <>
              <button type="button" className={styles.primaryBtn} onClick={() => void doSave()} disabled={!draftName.trim()}>
                保存修改
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={resetDraft}>
                取消编辑
              </button>
            </>
          )}
        </div>
        <p className={styles.dim}>
          密钥字段说明：编辑时保持 [REDACTED] 占位 = 保留原密文；改为新值 = 重新加密；删除该行 = 移除密钥。
          {isRemote && ' sse/http 配置的 url 必填。'}
        </p>

        {ext.mcpConfigs.length === 0 && <p className={styles.dim}>配置库为空。</p>}
        {ext.mcpConfigs.map((c) => (
          <div key={c.configKey} className={`${styles.card} ${editingKey === c.configKey ? styles.cardEditing : ''}`}>
            <div className={styles.cardHead}>
              <span className={styles.cardName}>{c.name}</span>
              <span className={styles.badgeOn}>{c.kind}</span>
              <span className={c.enabled ? styles.badgeOn : styles.badgeOff}>{c.enabled ? '启用' : '停用'}</span>
              {c.hasSecrets && <span className={styles.badgeWarn}>含加密密钥</span>}
            </div>
            <div className={styles.mono}>
              {c.kind === 'stdio' ? `${c.command ?? ''} ${(c.args ?? []).join(' ')}` : c.url ?? ''}
            </div>
            {c.env && Object.keys(c.env).length > 0 && <div className={styles.mono}>env: {formatKeyValues(c.env).replace(/\n/g, ' · ')}</div>}
            {c.headers && Object.keys(c.headers).length > 0 && (
              <div className={styles.mono}>headers: {formatKeyValues(c.headers).replace(/\n/g, ' · ')}</div>
            )}
            <div className={styles.cardActions}>
              <button type="button" className={styles.secondaryBtn} onClick={() => startEdit(c)}>
                编辑
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={() => void doToggle(c)}>
                {c.enabled ? '停用' : '启用'}
              </button>
              <button type="button" className={styles.dangerBtn} onClick={() => void doRemove(c)}>
                删除
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>连接状态（会话级 q.mcp.listServers()）</h2>
          <button type="button" className={styles.secondaryBtn} onClick={() => void ext.refreshMcpStatuses()}>
            刷新状态
          </button>
        </div>
        {ext.mcpStatuses.length === 0 ? (
          <p className={styles.dim}>暂无状态（会话未运行，或没有已注入的 MCP server）。</p>
        ) : (
          ext.mcpStatuses.map((s) => (
            <div key={s.serverId} className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.cardName}>{s.serverName}</span>
                <span className={styles[STATUS_BUCKET_CLASS[s.bucket] ?? 'badgeOff']}>
                  {STATUS_BUCKET_LABEL[s.bucket] ?? s.bucket}（{s.status}）
                </span>
              </div>
              {s.serverInfo && <div className={styles.dim}>{s.serverInfo.name} v{s.serverInfo.version}</div>}
              {s.error && <div className={styles.warnText}>失败原因：{s.error}</div>}
              <div className={styles.cardActions}>
                {s.bucket === 'needs-auth' && (
                  <button type="button" className={styles.primaryBtn} onClick={() => void doOAuthStart(s.serverName)}>
                    发起 OAuth 认证
                  </button>
                )}
              </div>
            </div>
          ))
        )}

        <h3 className={styles.panelTitle}>运行时热生效（进阶路径）</h3>
        <p className={styles.dim}>
          运行期间经会话级 q.mcp.configureServers()（replace 当前配置库）+ q.mcp.reloadServers() 刷新；也可指定 serverIds 只刷新部分服务器。
        </p>
        <div className={styles.formRow}>
          <button type="button" className={styles.primaryBtn} onClick={() => void doApply()}>
            热生效当前配置库
          </button>
          <input
            className={styles.textInput}
            placeholder="serverIds（逗号分隔，留空 = 全部）"
            value={reloadServerIds}
            onChange={(e) => setReloadServerIds(e.target.value)}
          />
          <button type="button" className={styles.secondaryBtn} onClick={() => void doReload()}>
            刷新服务器
          </button>
        </div>

        {oauth && (
          <div className={styles.okBox}>
            <div className={styles.mono}>OAuth：{oauth.serverName}</div>
            {oauth.authUrl ? (
              <>
                <div className={styles.dim}>授权页已在新窗口打开；完成授权后把回调地址粘贴到下方提交。</div>
                <input
                  className={styles.textInput}
                  placeholder="回调地址（如 qoder-demo://oauth?code=…）"
                  value={callbackUrl}
                  onChange={(e) => setCallbackUrl(e.target.value)}
                />
                <div className={styles.cardActions}>
                  <button type="button" className={styles.primaryBtn} onClick={() => void doOAuthSubmit()} disabled={!callbackUrl.trim()}>
                    提交回调
                  </button>
                  <button type="button" className={styles.secondaryBtn} onClick={() => setOAuth(null)}>
                    取消
                  </button>
                </div>
              </>
            ) : (
              <div className={styles.dim}>
                {oauth.requiresUserAction ? '该 server 需要用户操作才能完成认证。' : `认证未返回授权地址：${oauth.reason ?? '未知原因'}`}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
