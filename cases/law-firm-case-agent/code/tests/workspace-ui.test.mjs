import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("案件页 exposes practical case filters and uses the unified 案件 label", async () => {
  const [page, views] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/workspace-views.tsx", root), "utf8"),
  ]);

  assert.match(page, /\["cases", "案", "案件"\]/);
  assert.doesNotMatch(page, /\["cases", "案", "全部案件"\]/);
  for (const label of ["正在进行中", "我负责", "14 日内到期", "待补证", "待客户反馈", "已结案"]) {
    assert.match(views, new RegExp(label));
  }
  assert.match(views, /案件类型/);
  assert.match(views, /全部负责人/);
});

test("客户列表 opens a detailed profile with linked matters", async () => {
  const views = await readFile(new URL("app/workspace-views.tsx", root), "utf8");

  assert.match(views, /client-detail-dialog/);
  assert.match(views, /client-matter-list/);
  assert.match(views, /关联案件/);
  assert.match(views, /为此客户新建案件/);
  assert.match(views, /利益冲突初筛已通过/);
});

test("知识库 includes official-source regulations across practice areas", async () => {
  const [views, regulations] = await Promise.all([
    readFile(new URL("app/workspace-views.tsx", root), "utf8"),
    readFile(new URL("app/legal-regulations.ts", root), "utf8"),
  ]);

  assert.match(views, /RegulationLibrary/);
  assert.match(views, /查看官方原文/);
  assert.ok((regulations.match(/\n {4}id: "/g) ?? []).length >= 12);
  for (const category of ["民商事", "争议解决", "劳动用工", "数据合规", "行政法治", "税务与投资"]) {
    assert.match(regulations, new RegExp(category));
  }
  assert.match(regulations, /https:\/\/flk\.npc\.gov\.cn/);
  assert.match(regulations, /https:\/\/www\.npc\.gov\.cn/);
});

test("Agent layout control is a direct three-state switch", async () => {
  const panel = await readFile(new URL("app/agent-panel.tsx", root), "utf8");

  assert.match(panel, /agent-layout-switch/);
  assert.match(panel, /收起 Agent/);
  assert.match(panel, /标准布局/);
  assert.match(panel, /最大化 Agent/);
  assert.doesNotMatch(panel, /布局⌄/);
  assert.doesNotMatch(panel, /agent-layout-menu/);
});

test("Agent starts in firm-wide search and narrows only after a matter is opened", async () => {
  const [page, panel, bridge] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/agent-panel.tsx", root), "utf8"),
    readFile(new URL("app/agent-bridge.d.ts", root), "utf8"),
  ]);

  assert.match(page, /matterIdOverride \?\? \(matterContextActive \? activeCaseId : undefined\)/);
  assert.match(page, /scope=workspace/);
  assert.match(page, /const \[command, setCommand\] = useState\(""\)/);
  assert.match(page, /setCommand\(""\)/);
  assert.match(panel, /全所工作台/);
  assert.match(panel, /我接下来一周有哪些需要做的事情/);
  assert.match(panel, /描述事实来找回记不清名称的案件/);
  assert.match(panel, /agent-result-matters/);
  assert.match(panel, /进入案件 →/);
  assert.match(bridge, /matterId\?: string/);
});

test("Agent prompt starts empty and suggestion chips execute immediately", async () => {
  const [page, panel] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/agent-panel.tsx", root), "utf8"),
  ]);

  assert.match(page, /const \[command, setCommand\] = useState\(""\)/);
  assert.match(page, /onPickPrompt=\{\(value\) => void startTask\(value\)\}/);
  assert.doesNotMatch(page, /onPickPrompt=\{\(value\) => \{\s*setCommand\(value\)/);
  assert.match(panel, /onClick=\{\(\) => onPickPrompt\(item\)\}/);
  assert.match(panel, /placeholder="输入需要 Agent 完成的律师工作…"/);
});

test("workspace Agent context does not inherit the full-height workspace shell", async () => {
  const [panel, styles] = await Promise.all([
    readFile(new URL("app/agent-panel.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
  ]);

  assert.match(panel, /agent-context-card context-\$\{contextMode\}/);
  assert.doesNotMatch(panel, /agent-context-card \$\{contextMode\}/);
  assert.match(styles, /\.agent-context-card\.context-workspace/);
});
