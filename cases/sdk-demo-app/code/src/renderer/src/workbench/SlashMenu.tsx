import { CAP_CATEGORIES, type CapCategory, type CapItem } from './slash-menu';
import styles from './SlashMenu.module.css';

export type SlashCat = 'recent' | CapCategory;

const CAT_TABS: Array<{ id: SlashCat; label: string }> = [
  { id: 'recent', label: '最近使用' },
  ...CAP_CATEGORIES,
];

const CAT_BADGE: Record<SlashCat, string> = {
  recent: '近',
  skills: '技',
  plugins: '插',
  mcp: '连',
  commands: '令',
};

export function SlashMenu({
  visible,
  activeIdx,
  activeCat,
  query,
  loading,
  queryAvailable,
  onPick,
  onCat,
}: {
  /** 当前类别（或最近使用）下过滤后的可见条目。 */
  visible: CapItem[];
  /** 当前高亮下标（-1 = 无高亮）。 */
  activeIdx: number;
  activeCat: SlashCat;
  /** '/' 后的查询文本。 */
  query: string;
  loading: boolean;
  queryAvailable: boolean;
  onPick: (item: CapItem) => void;
  onCat: (cat: SlashCat) => void;
}): React.JSX.Element {
  return (
    <div className={styles.menu} data-testid="slash-menu">
      <div className={styles.tabs}>
        {CAT_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.tab} ${activeCat === t.id ? styles.tabActive : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onCat(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className={styles.list}>
        {loading && <div className={styles.note}>能力清单加载中…</div>}
        {!loading && !queryAvailable && visible.length > 0 && (
          <div className={styles.note}>会话尚未启动：当前展示本地已安装清单，启动会话后刷新为会话实时清单。</div>
        )}
        {!loading && visible.length === 0 && (
          !query ? (
            activeCat === 'recent' ? (
              <div className={styles.note}>最近使用为空：输入关键词搜索，或按 ←→ 切换类别后选择条目。</div>
            ) : activeCat === 'commands' && !queryAvailable ? (
              <div className={styles.note}>会话启动后这里列出会话可用的 CLI 命令——先发送一条消息即可。</div>
            ) : (
              <div className={styles.note}>该类别暂无条目。</div>
            )
          ) : (
            <div className={styles.note}>没有匹配「{query}」的条目。Esc 关闭菜单。</div>
          )
        )}
        {visible.map((item, i) => (
          <button
            key={item.id}
            type="button"
            className={`${styles.item} ${i === activeIdx ? styles.itemActive : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(item)}
          >
            <span className={`${styles.badge} ${styles[`badge-${item.category}`]}`}>{CAT_BADGE[item.category]}</span>
            <span className={styles.itemBody}>
              <span className={styles.itemTitle}>{item.title}</span>
              {item.hint && <span className={styles.itemHint}>{item.hint}</span>}
            </span>
          </button>
        ))}
      </div>
      <div className={styles.footer}>
        <span>↑↓ 选择</span>
        <span>←→ 切换类别</span>
        <span>Enter / Tab 插入</span>
        <span>Esc 关闭</span>
      </div>
    </div>
  );
}