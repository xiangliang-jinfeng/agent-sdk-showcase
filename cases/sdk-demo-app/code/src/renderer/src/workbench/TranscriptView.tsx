import { useEffect, useRef, useState } from 'react';
import type { TranscriptItem } from '../../../shared/transcript';
import styles from './TranscriptView.module.css';

function prettyInput(input: unknown): string {
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

function ToolUseItem({ item }: { item: Extract<TranscriptItem, { kind: 'tool-use' }> }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const statusLabel = { pending: '待执行', running: '执行中', completed: '已完成' }[item.status];
  return (
    <div className={`${styles.toolCard} ${styles[`tool-${item.status}`]}`}>
      <button type="button" className={styles.toolHeader} onClick={() => setOpen((v) => !v)}>
        <span className={styles.toolBadge}>工具调用</span>
        <span className={styles.toolName}>{item.toolName}</span>
        <span className={styles.toolStatus}>{statusLabel}</span>
        <span className={styles.toolToggle}>{open ? '收起' : '展开'}</span>
      </button>
      {open && <pre className={styles.toolInput}>{prettyInput(item.input)}</pre>}
    </div>
  );
}

function UserTextItem({
  item,
  onRewind,
}: {
  item: Extract<TranscriptItem, { kind: 'user-text' }>;
  onRewind?: (item: TranscriptItem) => void;
}): React.JSX.Element {
  return (
    <div className={styles.userRow}>
      <div className={styles.userBubble}>{item.text}</div>
      {item.messageId && onRewind && (
        <button type="button" className={styles.rewindBtn} onClick={() => onRewind(item)} title="回退到该消息">
          回退
        </button>
      )}
    </div>
  );
}

function ItemRow({
  item,
  onRewind,
}: {
  item: TranscriptItem;
  onRewind?: (item: TranscriptItem) => void;
}): React.JSX.Element {
  switch (item.kind) {
    case 'user-text':
      return <UserTextItem item={item} onRewind={onRewind} />;
    case 'assistant-text':
      return (
        <div className={styles.assistantRow}>
          <div className={styles.assistantBubble}>
            {item.text}
            {item.streaming && <span className={styles.cursor}>▍</span>}
          </div>
        </div>
      );
    case 'tool-use':
      return <ToolUseItem item={item} />;
    case 'tool-result':
      return (
        <div className={`${styles.resultCard} ${item.isError ? styles.resultError : ''}`}>
          <span className={styles.resultBadge}>{item.isError ? '工具结果（错误）' : '工具结果'}</span>
          <pre className={styles.resultText}>{item.summary}</pre>
        </div>
      );
    case 'turn-result':
      return (
        <div className={styles.turnResult}>
          <span className={styles.turnResultCheck}>✓ 本轮完成</span>
          {item.text && <span className={styles.turnResultText}>{item.text}</span>}
        </div>
      );
    case 'error':
      return (
        <div className={styles.errorBanner}>
          <span className={styles.errorTitle}>错误</span>
          <span>{item.message}</span>
        </div>
      );
    case 'notice':
      return <div className={styles.notice}>{item.message}</div>;
  }
}

export function TranscriptView({
  items,
  onRewind,
  emptyTitle = '工作台就绪',
  emptyHint = '配置凭据后，输入你的第一条消息。流式输出、工具调用与审批过程将在这里实时呈现。',
}: {
  items: readonly TranscriptItem[];
  onRewind?: (item: TranscriptItem) => void;
  emptyTitle?: string;
  emptyHint?: string;
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && followRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [items]);

  const onScroll = (): void => {
    const el = scrollRef.current;
    if (!el) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  return (
    <div className={styles.scroll} ref={scrollRef} onScroll={onScroll}>
      {items.length === 0 ? (
        <div className={styles.empty}>
          <p>{emptyTitle}</p>
          <p className={styles.emptyHint}>{emptyHint}</p>
        </div>
      ) : (
        <div className={styles.list}>
          {items.map((item) => (
            <ItemRow key={item.id} item={item} onRewind={onRewind} />
          ))}
        </div>
      )}
    </div>
  );
}