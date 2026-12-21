import { useState } from 'react';
import type { SkillOverrideState } from '@qoder-ai/qoder-agent-sdk';
import type { useExtensions } from './useExtensions';
import type { SkillView } from './useExtensions';
import styles from './extensions.module.css';

type Ext = ReturnType<typeof useExtensions>;

const OVERRIDE_OPTIONS: { value: SkillOverrideState | ''; label: string }[] = [
  { value: '', label: '（默认，跟随来源）' },
  { value: 'on', label: 'on（完整加载）' },
  { value: 'name-only', label: 'name-only（仅名称）' },
  { value: 'user-invocable-only', label: 'user-invocable-only（仅显式调用）' },
  { value: 'off', label: 'off（从发现清单隐藏）' },
];

const NEW_SKILL_TEMPLATE = `---
name: 
description: 
---

# 技能说明

在这里编写给模型的指令。
`;

export function SkillsView({ ext }: { ext: Ext }): React.JSX.Element {
  const [dirId, setDirId] = useState('');
  const [name, setName] = useState('');
  const [content, setContent] = useState(NEW_SKILL_TEMPLATE);
  const [editing, setEditing] = useState<SkillView | null>(null);
  const [editContent, setEditContent] = useState('');

  const effectiveDirId = dirId || ext.skillDirs[0]?.id || '';

  const doCreate = async (): Promise<void> => {
    if (!effectiveDirId || !name.trim()) return;
    await ext.createSkill(effectiveDirId, name.trim(), content);
    setName('');
    setContent(NEW_SKILL_TEMPLATE);
  };

  const doEdit = async (skill: SkillView): Promise<void> => {
    const read = await ext.readSkill(skill.dirId, skill.name);
    if (read) {
      setEditing(skill);
      setEditContent(read.content);
    }
  };

  const doSaveEdit = async (): Promise<void> => {
    if (!editing) return;
    await ext.updateSkill(editing.dirId, editing.name, editContent);
    setEditing(null);
  };

  const doRemove = async (skill: SkillView): Promise<void> => {
    await ext.removeSkill(skill.dirId, skill.name);
  };

  return (
    <div className={styles.columns}>
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>技能目录（SKILL.md 容器）</h2>
        {ext.skillDirs.length === 0 && <p className={styles.dim}>暂无可用目录。</p>}
        {ext.skillDirs.map((d) => (
          <div key={d.id} className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardName}>{d.label}</span>
              <span className={styles.badgeOn}>{d.kind}</span>
            </div>
            <div className={styles.mono}>{d.path}</div>
          </div>
        ))}
      </section>

      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>发现清单（文件系统扫描）</h2>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel}>
            目录
            <select className={styles.select} value={effectiveDirId} onChange={(e) => setDirId(e.target.value)}>
              {ext.skillDirs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <input
            className={styles.textInput}
            placeholder="技能名（目录名，只允许字母数字 . _ -）"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="button" className={styles.primaryBtn} onClick={() => void doCreate()} disabled={!effectiveDirId || !name.trim()}>
            新建 SKILL.md
          </button>
        </div>
        <div className={styles.formRow}>
          <textarea
            className={styles.codeArea}
            rows={6}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={NEW_SKILL_TEMPLATE}
          />
        </div>
        {ext.skills.length === 0 && <p className={styles.dim}>发现清单为空：目录中还没有任何 SKILL.md。</p>}
        {ext.skills.map((s) => (
          <div key={`${s.dirId}:${s.name}`} className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardName}>{s.name}</span>
              <span className={styles.badgeOn}>{s.dirKind}</span>
              {s.override && s.override !== 'on' && <span className={styles.badgeWarn}>override: {s.override}</span>}
            </div>
            {s.description && <div className={styles.dim}>{s.description}</div>}
            <div className={styles.cardMeta}>
              <span className={styles.mono}>{s.dirId}</span>
              {s.modifiedAt && <span className={styles.dim}>修改于 {new Date(s.modifiedAt).toLocaleString()}</span>}
            </div>
            <div className={styles.cardActions}>
              <label className={styles.fieldLabel}>
                可见性
                <select
                  className={styles.select}
                  value={ext.skillOverrides[s.name] ?? s.override ?? ''}
                  onChange={(e) => {
                    const value = e.target.value;
                    void ext.setSkillOverride(s.name, value === '' ? null : (value as SkillOverrideState));
                  }}
                >
                  {OVERRIDE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className={styles.secondaryBtn} onClick={() => void doEdit(s)}>
                编辑
              </button>
              <button type="button" className={styles.dangerBtn} onClick={() => void doRemove(s)}>
                删除
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>主会话可用</h2>
          <button type="button" className={styles.secondaryBtn} onClick={() => void ext.refreshSessionSkills()}>
            读取 q.initializationResult()
          </button>
          <button type="button" className={styles.primaryBtn} onClick={() => void ext.reloadSkills()}>
            刷新 q.reloadSkills()
          </button>
        </div>
        <p className={styles.dim}>q.reloadSkills() 刷新会话启动时已发现的清单；新落盘的 Skill 与 overrides 变化随下一次会话建立注入。</p>
        {ext.sessionSkills.length === 0 ? (
          <p className={styles.dim}>主会话可用清单为空（会话未运行）。</p>
        ) : (
          ext.sessionSkills.map((s) => (
            <div key={s.name} className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.cardName}>{s.name}</span>
                {s.source && <span className={styles.mono}>{s.source}</span>}
              </div>
              {s.description && <div className={styles.dim}>{s.description}</div>}
            </div>
          ))
        )}
      </section>

      {editing && (
        <div className={styles.backdrop} onClick={() => setEditing(null)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 className={styles.panelTitle}>
              编辑 {editing.name}（{editing.dirId}）
            </h3>
            <textarea className={styles.codeArea} rows={16} value={editContent} onChange={(e) => setEditContent(e.target.value)} />
            <div className={styles.cardActions}>
              <button type="button" className={styles.primaryBtn} onClick={() => void doSaveEdit()}>
                保存
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={() => setEditing(null)}>
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
