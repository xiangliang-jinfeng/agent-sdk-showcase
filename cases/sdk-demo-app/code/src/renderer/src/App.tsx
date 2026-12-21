import { useState } from 'react';
import styles from './App.module.css';
import { InspectorPanel } from './components/InspectorPanel';
import { NavColumn, type SectionId } from './components/NavColumn';
import { ExtensionSection } from './extensions/ExtensionSection';
import { ScenarioSection } from './scenarios/ScenarioSection';
import { WorkbenchSection } from './workbench/WorkbenchSection';
import './global.css';

const SECTION_META: Record<SectionId, { title: string; body: string }> = {
  workbench: {
    title: '工作台',
    body: '以真实凭据启动多轮 agent 会话：流式输出、工具调用与审批、会话管理。',
  },
  scenarios: {
    title: '演示场景',
    body: '按剧本逐场景讲解 SDK 能力：分步推进、代码与 API 注解。',
  },
  extensions: {
    title: '扩展与市场',
    body: '统一管理 Plugins、Skills 与 MCP 配置，并可从内置市场安装。',
  },
};

export default function App(): React.JSX.Element {
  const [section, setSection] = useState<SectionId>('workbench');
  const [highlightStepId, setHighlightStepId] = useState<string | null>(null);

  const jumpToStep = (stepId: string): void => {
    setHighlightStepId(stepId);
    setSection('scenarios');
  };

  return (
    <div className={styles.shell}>
      <NavColumn active={section} onSelect={setSection} />
      <main className={styles.main}>
        <header className="mainHeader">{SECTION_META[section].title}</header>
        {section === 'workbench' ? (
          <WorkbenchSection />
        ) : section === 'scenarios' ? (
          <ScenarioSection onStepSelect={setHighlightStepId} />
        ) : (
          <ExtensionSection />
        )}
      </main>
      <div className={styles.inspectorSlot}>
        <InspectorPanel highlightStepId={highlightStepId} onStepClick={jumpToStep} />
      </div>
    </div>
  );
}