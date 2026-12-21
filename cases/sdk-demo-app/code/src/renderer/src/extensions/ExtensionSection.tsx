import { useState } from 'react';
import { MarketView } from '../marketplace/MarketView';
import { useMarketplace } from '../marketplace/useMarketplace';
import { McpView } from './McpView';
import { PluginsView } from './PluginsView';
import { SkillsView } from './SkillsView';
import { useExtensions } from './useExtensions';
import styles from './extensions.module.css';

type TabId = 'plugins' | 'skills' | 'mcp' | 'marketplace';

const TABS: { id: TabId; label: string }[] = [
  { id: 'plugins', label: 'Plugins' },
  { id: 'skills', label: 'Skills' },
  { id: 'mcp', label: 'MCP' },
  { id: 'marketplace', label: '市场' },
];

/** 每类扩展的能力边界标注（与 spec「能力边界如实呈现」场景一一对应）。 */
const BOUNDARY_NOTES: Record<TabId, { title: string; lines: string[] }> = {
  plugins: {
    title: 'SDK 边界：Plugins',
    lines: [
      '插件管理走 SDK 顶层 API（validatePlugin / listPlugins / installPlugin / uninstallPlugin / enablePlugin / disablePlugin）。',
      'SDK 无插件内容修改 API：要改插件内容请直接编辑插件目录，然后在会话内触发「插件重载」生效。',
      '启用/停用立即改变安装状态；正在运行的会话需经 q.reloadPlugins() 重载后生效（error_count 如实展示加载失败）。',
    ],
  },
  skills: {
    title: 'SDK 边界：Skills',
    lines: [
      'SDK 无 Skill 增删改 API：本页面的新增/编辑/删除是对 user / project / plugin 目录中 SKILL.md 的文件操作；q.reloadSkills() 刷新会话语境中已发现的清单，会话启动后新落盘的 SKILL.md 在下一次会话建立时进入主会话清单（SDK 边界）。',
      'SDK 不加载 CLI 内置 skills：发现清单仅来自插件与用户/项目目录等 SDK 支持来源。',
      'skillOverrides（on / name-only / user-invocable-only / off）随下一次会话建立注入；off 从发现清单隐藏。',
    ],
  },
  mcp: {
    title: 'SDK 边界：MCP',
    lines: [
      'SDK 的运行时变更经会话级 q.mcp.configureServers() / q.mcp.reloadServers()，或 daemon 级 daemon.mcp.editServers()（all_sessions / hot_reload / new_sessions 同步语义）。',
      '本应用提供两条路径：基本路径 =「配置库 + 会话启动注入 options.mcpServers」（变更在下一次会话建立时生效）；进阶路径 = 运行期间「热生效」当前配置库并刷新。',
      '状态六态为 pending / connecting / connected / failed / needs-auth / disabled；SDK 报告的其余状态原样透传。',
    ],
  },
  marketplace: {
    title: 'SDK 边界：市场',
    lines: [
      'SDK 无市场 API：市场是应用层能力（随应用分发的离线商品目录），安装动作复用三个 Registry——installPlugin / SKILL.md 复制 / MCP 配置库写入。',
      '市场只分发内置可信商品：安装只从内置目录读取 payload，不接受外部路径，浏览与安装不依赖网络。',
      '装后生效：plugin 经会话内重载（q.reloadPlugins）进入会话清单；skill 与 mcp-config 均在下一次会话建立时注入会话清单（q.reloadSkills 不补发现新落盘文件——SDK 边界，如实呈现）。',
    ],
  },
};

export function ExtensionSection(): React.JSX.Element {
  const ext = useExtensions();
  const market = useMarketplace();
  const [tab, setTab] = useState<TabId>('plugins');

  const notes = BOUNDARY_NOTES[tab];

  return (
    <div className={styles.shell}>
      <div className={styles.toolbar}>
        <div className={styles.tabGroup}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={tab === t.id ? styles.tabActive : styles.tabBtn}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className={styles.spacer} />
        <span className={styles.busyHint}>{ext.busy || market.busy ? '操作中…' : ''}</span>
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

      <div className={styles.boundary}>
        <span className={styles.boundaryBadge}>能力边界</span>
        <div className={styles.boundaryBody}>
          <span className={styles.boundaryTitle}>{notes.title}</span>
          {notes.lines.map((line) => (
            <span key={line} className={styles.boundaryLine}>
              {line}
            </span>
          ))}
        </div>
      </div>

      <div className={styles.body}>
        {tab === 'plugins' && <PluginsView ext={ext} />}
        {tab === 'skills' && <SkillsView ext={ext} />}
        {tab === 'mcp' && <McpView ext={ext} />}
        {tab === 'marketplace' && (
          <MarketView
            ext={market}
            onGotoTab={(target) => setTab(target)}
            onItemChanged={(type) => {
              if (type === 'plugin') void ext.refreshPlugins();
              else if (type === 'skill') void ext.refreshSkills();
              else void ext.refreshMcpConfigs();
            }}
          />
        )}
      </div>
    </div>
  );
}
