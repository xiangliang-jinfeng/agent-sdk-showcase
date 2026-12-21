import type { SessionSummary } from './useWorkbench';
import styles from './SessionsPanel.module.css';

export function SessionsPanel({
  sessions,
  currentSessionId,
  onRestore,
  onFork,
  onRemove,
}: {
  sessions: readonly SessionSummary[];
  currentSessionId: string | null;
  onRestore: (sessionId: string) => Promise<void>;
  onFork: (sessionId: string) => Promise<void>;
  onRemove: (sessionId: string) => Promise<void>;
}): React.JSX.Element {
  return (
    <div className={styles.panel}>
      <h3 className={styles.title}>历史会话</h3>
      {sessions.length === 0 ? (
        <div className={styles.empty}>暂无历史会话。发送第一条消息后，会话会出现在这里。</div>
      ) : (
        <ul className={styles.list}>
          {sessions.map((s) => (
            <li key={s.sessionId} className={styles.row}>
              <button
                type="button"
                className={currentSessionId === s.sessionId ? styles.nameActive : styles.name}
                onClick={() => void onRestore(s.sessionId)}
                title={s.firstPrompt ?? s.summary}
              >
                <span className={styles.text}>{s.summary || s.sessionId.slice(0, 8)}</span>
                <span className={styles.meta}>{new Date(s.lastModified).toLocaleString()}</span>
              </button>
              <button type="button" className={styles.actionBtn} onClick={() => void onFork(s.sessionId)}>
                分叉
              </button>
              <button type="button" className={styles.dangerBtn} onClick={() => void onRemove(s.sessionId)}>
                删除
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.hint}>「分叉」复制会话到新会话；「回退」在消息上悬停出现，把会话撤回到该消息位置。</div>
    </div>
  );
}