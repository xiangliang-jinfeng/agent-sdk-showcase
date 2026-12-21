import { useState } from 'react';
import type { CredSummary, InlineAuth } from './useWorkbench';
import styles from './AuthPanel.module.css';

const KIND_LABEL: Record<InlineAuth['kind'], string> = {
  accessToken: 'PAT（个人访问令牌）',
  serviceAccount: '服务账号（Service Account Key）',
};

export function AuthPanel({
  credentials,
  activeAlias,
  onSave,
  onRemove,
  onUseAlias,
  onUseInline,
}: {
  credentials: readonly CredSummary[];
  activeAlias: string | null;
  onSave: (alias: string, kind: InlineAuth['kind'], secret: string) => Promise<void>;
  onRemove: (alias: string) => Promise<void>;
  onUseAlias: (alias: string | null) => void;
  onUseInline: (auth: InlineAuth) => void;
}): React.JSX.Element {
  const [kind, setKind] = useState<InlineAuth['kind']>('accessToken');
  const [alias, setAlias] = useState('');
  const [secret, setSecret] = useState('');
  const [tmpSecret, setTmpSecret] = useState('');
  const [tmpKind, setTmpKind] = useState<InlineAuth['kind']>('accessToken');
  const [formError, setFormError] = useState<string | null>(null);

  const submitSave = async (): Promise<void> => {
    setFormError(null);
    if (!alias.trim() || !secret) {
      setFormError('别名与凭据内容均为必填');
      return;
    }
    try {
      await onSave(alias.trim(), kind, secret);
      setSecret('');
      setAlias('');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error));
    }
  };

  const submitInline = (): void => {
    if (!tmpSecret) {
      setFormError('临时凭据内容不能为空');
      return;
    }
    onUseInline({ kind: tmpKind, secret: tmpSecret });
    setFormError(null);
  };

  const kindSwitch = (
    value: InlineAuth['kind'],
    setter: (v: InlineAuth['kind']) => void,
  ): React.JSX.Element => (
    <span className={styles.kindSwitch}>
      {(Object.keys(KIND_LABEL) as InlineAuth['kind'][]).map((k) => (
        <button
          key={k}
          type="button"
          className={value === k ? styles.kindActive : styles.kindBtn}
          onClick={() => setter(k)}
        >
          {k === 'accessToken' ? 'PAT' : '服务账号'}
        </button>
      ))}
    </span>
  );

  return (
    <div className={styles.panel}>
      <h3 className={styles.title}>认证配置</h3>

      {credentials.length > 0 && (
        <div className={styles.section}>
          <div className={styles.sectionTitle}>已保存凭据（仅别名可见，密钥加密存储）</div>
          <ul className={styles.credList}>
            {credentials.map((cred) => (
              <li key={cred.alias} className={styles.credRow}>
                <button
                  type="button"
                  className={activeAlias === cred.alias ? styles.credActive : styles.credBtn}
                  onClick={() => onUseAlias(cred.alias)}
                >
                  {cred.alias}
                </button>
                <span className={styles.credMeta}>
                  {KIND_LABEL[cred.kind]} · 更新于 {cred.updatedAt.slice(0, 10)}
                </span>
                <button type="button" className={styles.removeBtn} onClick={() => void onRemove(cred.alias)}>
                  删除
                </button>
              </li>
            ))}
          </ul>
          {activeAlias && (
            <button type="button" className={styles.linkBtn} onClick={() => onUseAlias(null)}>
              取消选择
            </button>
          )}
        </div>
      )}

      <div className={styles.section}>
        <div className={styles.sectionTitle}>保存新凭据（safeStorage 加密写入本地，会话间复用）</div>
        {kindSwitch(kind, setKind)}
        <input
          className={styles.input}
          placeholder="别名（如 演示-PAT-正式）"
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
        />
        <textarea
          className={styles.secret}
          placeholder={kind === 'serviceAccount' ? '粘贴服务账号密钥内容（serviceAccountKey）' : '粘贴 PAT 令牌'}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          rows={3}
        />
        <button type="button" className={styles.primaryBtn} onClick={() => void submitSave()}>
          加密保存
        </button>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionTitle}>临时凭据（仅本次运行使用，不落盘）</div>
        {kindSwitch(tmpKind, setTmpKind)}
        <textarea
          className={styles.secret}
          placeholder={tmpKind === 'serviceAccount' ? '粘贴服务账号密钥（仅内存使用）' : '粘贴 PAT（仅内存使用）'}
          value={tmpSecret}
          onChange={(e) => setTmpSecret(e.target.value)}
          rows={3}
        />
        <button type="button" className={styles.primaryBtn} onClick={submitInline}>
          使用临时凭据
        </button>
      </div>

      {formError && <div className={styles.formError}>{formError}</div>}
    </div>
  );
}