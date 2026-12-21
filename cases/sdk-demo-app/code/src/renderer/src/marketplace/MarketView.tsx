import { useState } from 'react';
import styles from '../extensions/extensions.module.css';
import type { SkillDirView } from '../extensions/useExtensions';
import {
  type MarketplaceItemStatusView,
  type MarketplaceItemView,
  useMarketplace,
} from './useMarketplace';

const TYPE_LABEL: Record<MarketplaceItemView['type'], string> = {
  plugin: 'Plugin',
  skill: 'Skill',
  'mcp-config': 'MCP 配置',
};

const SCOPE_LABEL: Record<string, string> = {
  user: '用户级（~/.qoder）',
  project: '项目级（demo-project）',
  local: '本地（仅当前工程）',
};

/** 每类商品的装后生效引导（与 spec「安装后的生效引导」场景对应）。 */
const GUIDE: Record<
  MarketplaceItemView['type'],
  { text: string; tab: 'plugins' | 'skills' | 'mcp'; cta: string }
> = {
  plugin: {
    text: '装后生效引导：插件经校验安装后，在会话内触发插件重载（q.reloadPlugins()）即出现在会话清单。',
    tab: 'plugins',
    cta: '去 Plugins 视图',
  },
  skill: {
    text: '装后生效引导：SKILL.md 落盘后到 Skills 视图确认发现清单；新 Skill 在下一次会话建立时进入主会话清单（q.reloadSkills 不补发现新文件——SDK 边界）。',
    tab: 'skills',
    cta: '去 Skills 视图',
  },
  'mcp-config': {
    text: '装后生效引导：配置在下一次会话建立时随 options.mcpServers 注入并连接；运行期间可在 MCP 视图热生效。',
    tab: 'mcp',
    cta: '去 MCP 视图',
  },
};

interface ItemCardProps {
  item: MarketplaceItemView;
  status: MarketplaceItemStatusView;
  busy: boolean;
  skillDirs: SkillDirView[];
  onInstall: (
    itemId: string,
    options: { scope?: 'user' | 'project' | 'local'; skillDirId?: string },
  ) => Promise<unknown>;
  onUninstall: (itemId: string) => Promise<unknown>;
  onGotoTab: (tab: 'plugins' | 'skills' | 'mcp') => void;
}

function ItemCard({
  item,
  status,
  busy,
  skillDirs,
  onInstall,
  onUninstall,
  onGotoTab,
}: ItemCardProps): React.JSX.Element {
  const [scope, setScope] = useState<'user' | 'project' | 'local'>('user');
  const [skillDirId, setSkillDirId] = useState(
    skillDirs.find((d) => d.id === 'project')?.id ?? skillDirs[0]?.id ?? '',
  );
  const guide = GUIDE[item.type];
  const installDisabled = busy || (item.type === 'skill' && skillDirs.length === 0);

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <span className={styles.badgeOn}>{TYPE_LABEL[item.type]}</span>
        <span className={styles.cardName}>{item.name}</span>
        <span className={styles.cardMeta}>v{item.version}</span>
        <span className={styles.spacer} />
        {status.installed ? (
          <span className={styles.badgeOn}>
            已安装{status.detail ? ` · ${status.detail}` : ''}
          </span>
        ) : (
          <span className={styles.badgeWarn}>未安装</span>
        )}
      </div>

      <p className={styles.installedNote}>{item.description}</p>

      <div className={styles.chips}>
        {item.sdkApis.map((api) => (
          <span key={api} className={styles.chipOn}>
            {api}
          </span>
        ))}
      </div>

      <ul className={styles.panelNoteList}>
        {item.demoNotes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>

      <div className={styles.cardActions}>
        {!status.installed && item.type === 'plugin' && (
          <>
            <label className={styles.fieldLabel}>
              安装 scope
              <select
                className={styles.select}
                value={scope}
                onChange={(e) => setScope(e.target.value as 'user' | 'project' | 'local')}
              >
                {Object.entries(SCOPE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={busy}
              onClick={() => void onInstall(item.id, { scope })}
            >
              安装
            </button>
          </>
        )}
        {!status.installed && item.type === 'skill' && (
          <>
            <label className={styles.fieldLabel}>
              安装到
              <select
                className={styles.select}
                value={skillDirId}
                onChange={(e) => setSkillDirId(e.target.value)}
              >
                {skillDirs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={installDisabled}
              onClick={() => void onInstall(item.id, { skillDirId })}
            >
              安装
            </button>
          </>
        )}
        {!status.installed && item.type === 'mcp-config' && (
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={busy}
            onClick={() => void onInstall(item.id, {})}
          >
            安装
          </button>
        )}
        {status.installed && (
          <button
            type="button"
            className={styles.dangerBtn}
            disabled={busy}
            onClick={() => void onUninstall(item.id)}
          >
            卸载
          </button>
        )}
      </div>

      <div className={styles.marketGuide}>
        <span className={styles.marketGuideText}>▶ {guide.text}</span>
        {status.installed && (
          <button type="button" className={styles.secondaryBtn} onClick={() => onGotoTab(guide.tab)}>
            {guide.cta}
          </button>
        )}
      </div>
    </section>
  );
}

interface MarketViewProps {
  ext: ReturnType<typeof useMarketplace>;
  onGotoTab: (tab: 'plugins' | 'skills' | 'mcp') => void;
  /** 安装/卸载成功后通知扩展管理视图刷新对应清单（市场与扩展管理视图联动）。 */
  onItemChanged: (type: MarketplaceItemView['type']) => void;
}

export function MarketView({ ext, onGotoTab, onItemChanged }: MarketViewProps): React.JSX.Element {
  return (
    <div className={styles.columns}>
      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <span className={styles.panelTitle}>内置商品目录（离线，随应用分发）</span>
        </div>

        {ext.appError && (
          <div className={styles.errorStrip}>
            <span className={styles.errorStripText}>{ext.appError}</span>
            <button type="button" className={styles.errorDismiss} onClick={ext.dismissError}>
              关闭
            </button>
          </div>
        )}
        {ext.notice && (
          <div className={styles.noticeStrip}>
            <span>{ext.notice}</span>
            <button type="button" className={styles.errorDismiss} onClick={() => ext.setNotice(null)}>
              关闭
            </button>
          </div>
        )}
        {ext.catalog.errors.length > 0 && (
          <div className={styles.noticeStrip}>
            <span>
              目录中存在 {ext.catalog.errors.length} 件非法商品被跳过：
              {ext.catalog.errors.map((e) => `${e.id}（${e.message}）`).join('；')}
            </span>
          </div>
        )}

        {ext.catalog.items.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            status={ext.statusOf(item.id)}
            busy={ext.busy}
            skillDirs={ext.installableSkillDirs}
            onInstall={async (itemId, options) => {
              const result = await ext.install(itemId, options);
              if (result) {
                ext.setNotice(`「${item.name}」安装完成，可刷新页面其余视图并按引导生效。`);
                onItemChanged(item.type);
              }
            }}
            onUninstall={async (itemId) => {
              const result = await ext.uninstall(itemId);
              if (result) {
                ext.setNotice(`「${item.name}」已卸载，回到未安装状态（商品条目保留，可再次安装）。`);
                onItemChanged(item.type);
              }
            }}
            onGotoTab={onGotoTab}
          />
        ))}
      </section>
    </div>
  );
}