import styles from './NavColumn.module.css';

export type SectionId = 'workbench' | 'scenarios' | 'extensions';

const SECTIONS: { id: SectionId; title: string; description: string }[] = [
  { id: 'workbench', title: '工作台', description: '真实多轮对话演示' },
  { id: 'scenarios', title: '演示场景', description: '剧本化 SDK 课程' },
  { id: 'extensions', title: '扩展与市场', description: 'Plugins / Skills / MCP' },
];

interface NavColumnProps {
  active: SectionId;
  onSelect: (id: SectionId) => void;
}

export function NavColumn({ active, onSelect }: NavColumnProps): React.JSX.Element {
  return (
    <nav className={styles.nav}>
      <div className={styles.brand}>
        <span className={styles.brandDot} />
        <span className={styles.brandName}>SDK 演示台</span>
      </div>
      <ul className={styles.list}>
        {SECTIONS.map((section) => (
          <li key={section.id}>
            <button
              className={active === section.id ? `${styles.item} ${styles.itemActive}` : styles.item}
              onClick={() => onSelect(section.id)}
            >
              <span className={styles.itemTitle}>{section.title}</span>
              <span className={styles.itemDesc}>{section.description}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className={styles.footer}>基于 Qoder Agent SDK 1.0.62</div>
    </nav>
  );
}