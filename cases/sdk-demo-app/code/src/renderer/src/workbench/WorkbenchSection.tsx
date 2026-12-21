import { useEffect, useMemo, useRef, useState } from 'react';
import type { PermissionModeDto, SlashCapabilitiesDto } from '../../../shared/ipc';
import type { TranscriptItem } from '../../../shared/transcript';
import { AuthPanel } from './AuthPanel';
import { SessionsPanel } from './SessionsPanel';
import { SlashMenu, type SlashCat } from './SlashMenu';
import {
  applySlashInsert,
  buildCapItems,
  filterItems,
  parseSlashQuery,
  recentItems,
  type CapItem,
  type SlashQuery,
} from './slash-menu';
import { TranscriptView } from './TranscriptView';
import { useWorkbench, type PendingApproval } from './useWorkbench';
import styles from './WorkbenchSection.module.css';

const SLASH_RECENT_KEY = 'slash-recent';
const SLASH_RECENT_MAX = 8;

const MODE_OPTIONS: { value: PermissionModeDto; label: string }[] = [
  { value: 'ask', label: '逐次询问' },
  { value: 'allowlist', label: '允许列表' },
  { value: 'auto-approve', label: '自动批准' },
];

const STATUS_LABEL: Record<string, string> = {
  idle: '空闲',
  running: '运行中',
  completed: '已完成',
  interrupted: '已中断',
  failed: '失败',
};

function pretty(input: Record<string, unknown>): string {
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

function ApprovalCard({
  pending,
  onDecide,
}: {
  pending: PendingApproval;
  onDecide: (id: string, behavior: 'allow' | 'deny') => Promise<void>;
}): React.JSX.Element {
  return (
    <div className={styles.approvalCard}>
      <div className={styles.approvalHead}>
        <span className={styles.approvalBadge}>待审批</span>
        <span className={styles.approvalTool}>{pending.toolName}</span>
        <span className={styles.approvalHint}>30 秒未处理将默认拒绝</span>
      </div>
      <pre className={styles.approvalInput}>{pretty(pending.input)}</pre>
      <div className={styles.approvalActions}>
        <button type="button" className={styles.allowBtn} onClick={() => void onDecide(pending.id, 'allow')}>
          批准执行
        </button>
        <button type="button" className={styles.denyBtn} onClick={() => void onDecide(pending.id, 'deny')}>
          拒绝
        </button>
      </div>
    </div>
  );
}

type PopoverKind = 'auth' | 'sessions' | 'allowlist' | null;

export function WorkbenchSection(): React.JSX.Element {
  const wb = useWorkbench();
  const [draft, setDraft] = useState('');
  const [popover, setPopover] = useState<PopoverKind>(null);
  const [allowlistDraft, setAllowlistDraft] = useState<string>(wb.allowlist.join(', '));
  // 发送优先级：默认 next（当前回复完成后排队处理）；插话 = now（立即打断当前回复）
  const [interject, setInterject] = useState(false);

  // 斜杠菜单：敲 / 弹出技能/插件/连接器/命令清单，支持搜索与键盘补全
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [slash, setSlash] = useState<SlashQuery | null>(null);
  const [caps, setCaps] = useState<SlashCapabilitiesDto | null>(null);
  const [capsLoading, setCapsLoading] = useState(false);
  const [slashCat, setSlashCat] = useState<SlashCat>('recent');
  const [slashIdx, setSlashIdx] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(SLASH_RECENT_KEY) ?? '[]') as unknown;
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    localStorage.setItem(SLASH_RECENT_KEY, JSON.stringify(recentIds));
  }, [recentIds]);

  const capItems = useMemo(() => buildCapItems(caps), [caps]);
  const catItems = useMemo(
    () =>
      slashCat === 'recent'
        ? recentItems(recentIds, capItems)
        : capItems.filter((i) => i.category === slashCat),
    [slashCat, recentIds, capItems],
  );
  // 输入查询时跨类别全局过滤；无查询时展示当前类别（或最近使用）清单
  const visible = useMemo(() => {
    const query = slash?.query ?? '';
    return filterItems(query ? capItems : catItems, query);
  }, [capItems, catItems, slash]);
  const activeIdx = Math.min(slashIdx, Math.max(visible.length - 1, 0));

  const closeSlash = (): void => {
    setSlash(null);
    setCapsLoading(false);
  };

  const openSlash = (q: SlashQuery): void => {
    setSlash(q);
    setSlashIdx(0);
    // 最近使用为空时直接落在「技能」页签：敲 / 即见可用清单，不展示空页签占位
    setSlashCat(recentIds.length > 0 ? 'recent' : 'skills');
    setCapsLoading(true);
    void window.sdkDemo.slash
      .capabilities()
      .then((dto) => setCaps(dto))
      .catch(() => setCaps(null))
      .finally(() => setCapsLoading(false));
  };

  const pickSlash = (item: CapItem): void => {
    if (!slash) return;
    const applied = applySlashInsert(draft, slash, item);
    setDraft(applied.text);
    setRecentIds((prev) => [item.id, ...prev.filter((id) => id !== item.id)].slice(0, SLASH_RECENT_MAX));
    closeSlash();
    const cursor = applied.cursor;
    requestAnimationFrame(() => {
      taRef.current?.focus();
      taRef.current?.setSelectionRange(cursor, cursor);
    });
  };

  const stepSlashCat = (dir: -1 | 1): void => {
    const tabs: SlashCat[] = ['recent', 'skills', 'plugins', 'mcp', 'commands'];
    const idx = tabs.indexOf(slashCat);
    setSlashCat(tabs[(idx + dir + tabs.length) % tabs.length]!);
    setSlashIdx(0);
  };

  const send = (): void => {
    const prompt = draft.trim();
    if (!prompt) return;
    setDraft('');
    void wb.submit(prompt, interject ? 'now' : 'next');
  };

  // 上一条消息引用（QODER 式上下文条：「↳ 上一条消息」+ 插话开关）
  const lastTextItem = [...wb.items].reverse().find((i) => i.kind === 'user-text' || i.kind === 'assistant-text');
  const lastPreview =
    lastTextItem && 'text' in lastTextItem
      ? lastTextItem.text.length > 40
        ? `${lastTextItem.text.slice(0, 40)}…`
        : lastTextItem.text
      : null;

  const onComposerChange = (e: React.ChangeEvent<HTMLTextAreaElement>): void => {
    const value = e.target.value;
    setDraft(value);
    const cursor = e.target.selectionStart ?? value.length;
    const q = parseSlashQuery(value, cursor);
    if (q) {
      if (!slash) openSlash(q);
      else {
        if (q.query !== slash.query) setSlashIdx(0);
        setSlash(q);
      }
    } else if (slash) {
      closeSlash();
    }
  };

  const onComposerKeyDown = (e: React.KeyboardEvent): void => {
    if (slash) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSlash();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIdx((i) => Math.min(i + 1, Math.max(visible.length - 1, 0)));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIdx((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        stepSlashCat(e.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        const pick = visible[Math.min(slashIdx, Math.max(visible.length - 1, 0))];
        if (pick) {
          e.preventDefault();
          pickSlash(pick);
          return;
        }
        // 无可见条目：Enter 保留原有发送语义（Esc 关闭菜单后可直接发送）
        if (e.key === 'Tab') e.preventDefault();
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  // Esc：优先关闭弹层；空闲时等同于点击「中断」
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (popover) {
        setPopover(null);
        return;
      }
      if (wb.busy) void wb.interrupt();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [popover, wb.busy, wb.interrupt]);

  const identityLabel = wb.identity.alias
    ? `凭据：${wb.identity.alias}`
    : wb.identity.inline
      ? `凭据：临时${wb.identity.inline.kind === 'accessToken' ? ' PAT' : ' 服务账号'}`
      : null;
  const hasIdentity = identityLabel !== null;

  const saveAllowlistDraft = (): void => {
    const names = allowlistDraft
      .split(/[\n,，]/)
      .map((n) => n.trim())
      .filter(Boolean);
    void wb.saveAllowlist(names);
    setPopover(null);
  };

  return (
    <div className={styles.shell}>
      <div className={styles.toolbar}>
        <span className={`${styles.statusDot} ${styles[`status-${wb.status}`]}`} />
        <span className={styles.statusText}>{STATUS_LABEL[wb.status]}</span>

        <label className={styles.field}>
          <span className={styles.fieldLabel}>模型</span>
          <select
            className={styles.select}
            value={wb.selectedModel}
            onChange={(e) => void wb.selectModel(e.target.value)}
            disabled={wb.models.length === 0}
          >
            {wb.models.length === 0 && <option value="">（模型清单为空）</option>}
            {wb.models.map((m) => (
              <option key={m.value} value={m.value}>
                {m.displayName}（{m.value}）
              </option>
            ))}
          </select>
        </label>

        <div className={styles.modeGroup}>
          {MODE_OPTIONS.map((m) => (
            <button
              key={m.value}
              type="button"
              className={wb.mode === m.value ? styles.modeActive : styles.modeBtn}
              onClick={() => void wb.setPermissionMode(m.value)}
              title={m.value === 'allowlist' ? '允许列表内的工具直接执行，其余逐次询问' : undefined}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={styles.toolbarBtn}
          onClick={() => {
            setAllowlistDraft(wb.allowlist.join(', '));
            setPopover(popover === 'allowlist' ? null : 'allowlist');
          }}
        >
          编辑列表
        </button>

        <span className={styles.spacer} />

        {hasIdentity ? (
          <span className={styles.identity} title="当前会话使用的凭据">
            {identityLabel}
          </span>
        ) : (
          <span className={`${styles.identity} ${styles.identityWarn}`}>凭据：未配置</span>
        )}

        <span className={styles.sessionLabel}>
          {wb.currentSession ? wb.currentSession.label : '新会话（未开始）'}
        </span>

        <button type="button" className={styles.toolbarBtn} onClick={() => setPopover(popover === 'sessions' ? null : 'sessions')}>
          历史会话
        </button>
        <button type="button" className={styles.toolbarBtn} onClick={wb.newSession}>
          新建会话
        </button>
        <button type="button" className={styles.toolbarBtn} onClick={() => setPopover(popover === 'auth' ? null : 'auth')}>
          认证设置
        </button>
        {wb.busy && (
          <button
            type="button"
            className={styles.interruptBtn}
            title="中断当前回复（Esc）；已排队的消息随后继续处理"
            onClick={() => void wb.interrupt()}
          >
            中断
          </button>
        )}
      </div>

      {(wb.appError || wb.modelError) && (
        <div className={styles.errorStrip}>
          <span className={styles.errorStripText}>{wb.appError ?? wb.modelError}</span>
          <button type="button" className={styles.errorDismiss} onClick={wb.dismissError}>
            关闭
          </button>
        </div>
      )}
      {wb.notice && <div className={styles.noticeStrip}>{wb.notice}</div>}

      <TranscriptView items={wb.items} onRewind={(item: TranscriptItem) => void wb.rewindTo(item)} />

      {wb.pending.length > 0 && (
        <div className={styles.approvalStrip}>
          {wb.pending.map((p) => (
            <ApprovalCard key={p.id} pending={p} onDecide={wb.decide} />
          ))}
        </div>
      )}

      <div className={styles.composerWrap}>
        {slash && (
          <SlashMenu
            visible={visible}
            activeIdx={activeIdx}
            activeCat={slashCat}
            query={slash.query}
            loading={capsLoading}
            queryAvailable={caps?.queryAvailable ?? false}
            onPick={pickSlash}
            onCat={(cat) => {
              setSlashCat(cat);
              setSlashIdx(0);
            }}
          />
        )}
        {lastPreview !== null && (
          <div className={styles.linkBar}>
            <span className={styles.linkQuote} title="上一条消息">
              ↳ {lastPreview}
            </span>
            <button
              type="button"
              className={`${styles.interjectChip} ${interject ? styles.interjectActive : ''}`}
              title={
                interject
                  ? '发送优先级 now：立即打断当前回复并处理这条消息'
                  : '发送优先级默认 next：当前回复完成后自动排队处理；点击开启插话（now）'
              }
              onClick={() => setInterject((v) => !v)}
            >
              插话{interject ? '（now）' : ''}
            </button>
          </div>
        )}
        <div className={styles.composer}>
          <textarea
            ref={taRef}
            className={styles.composerInput}
            placeholder={
              wb.busy
                ? interject
                  ? '插话…（Enter 发送：立即打断当前回复）'
                  : '继续这个任务…（Enter 排队发送，当前回复完成后自动处理）'
                : hasIdentity
                  ? '输入消息，Enter 发送（Shift+Enter 换行），敲 / 调出技能、插件、连接器与命令…'
                  : '请先在「认证设置」保存或填写凭据，再开始对话…'
            }
            value={draft}
            onChange={onComposerChange}
            onKeyDown={onComposerKeyDown}
            onBlur={() => closeSlash()}
            rows={2}
          />
          <button type="button" className={styles.sendBtn} onClick={send} disabled={!draft.trim()}>
            {wb.busy ? (interject ? '插话发送' : '排队发送') : '发送'}
          </button>
        </div>
      </div>

      {popover && (
        <div className={styles.popoverBackdrop} onClick={() => setPopover(null)}>
          <div className={styles.popoverBox} onClick={(e) => e.stopPropagation()}>
            {popover === 'auth' && (
              <AuthPanel
                credentials={wb.credentials}
                activeAlias={wb.activeAlias}
                onSave={wb.saveCredential}
                onRemove={wb.removeCredential}
                onUseAlias={wb.useAlias}
                onUseInline={wb.useInlineAuth}
              />
            )}
            {popover === 'sessions' && (
              <SessionsPanel
                sessions={wb.sessions}
                currentSessionId={wb.currentSession?.sessionId ?? null}
                onRestore={wb.restoreSession}
                onFork={wb.forkSession}
                onRemove={wb.removeSession}
              />
            )}
            {popover === 'allowlist' && (
              <div className={styles.allowlistPanel}>
                <h3 className={styles.popoverTitle}>允许列表</h3>
                <p className={styles.popoverHint}>
                  列出直接批准执行的工具名（逗号或换行分隔）。空列表 = 全部按逐次询问处理。
                </p>
                <textarea
                  className={styles.allowlistInput}
                  rows={6}
                  value={allowlistDraft}
                  onChange={(e) => setAllowlistDraft(e.target.value)}
                />
                <div className={styles.popoverActions}>
                  <button type="button" className={styles.sendBtn} onClick={saveAllowlistDraft}>
                    保存
                  </button>
                  <button type="button" className={styles.toolbarBtn} onClick={() => setPopover(null)}>
                    取消
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}