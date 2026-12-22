"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  agentWorkflows,
  checklistItems,
  completedChecklistByProject,
  dataSources,
  getProduct,
  getProject,
  hotelProjects,
  knowledgeDocuments,
  openingStageSummary,
  productModules,
  recentActivity,
  type DeploymentStatus,
  type HotelProject,
  type OpeningStage,
  type RiskLevel,
} from "../lib/demo-data";
import type {
  AgentAction,
  AgentResourceSummary,
  AgentView,
  AgentWorkflowStep,
} from "../lib/agent/resources";
import type {
  DesktopAgentMessage,
  DesktopAgentPayload,
  DesktopDingTalkStatus,
} from "./agent-bridge";

type View = AgentView;
type Connection = {
  loading: boolean;
  configured: boolean;
  connected: boolean;
  message: string;
};
type ChatMessage = { id: string; role: "user" | "assistant"; content: string };
type AgentRun = {
  contextKey: string;
  resources: AgentResourceSummary[];
  workflow: AgentWorkflowStep[];
  actions: AgentAction[];
};
type AgentRequest = { id: number; prompt: string; label: string };
type AgentDisplayMode = "collapsed" | "docked" | "workspace";
type AgentExportFormat = "md" | "docx" | "pdf";
type DingTalkConnection = DesktopDingTalkStatus & { loading: boolean };
type IconName = "overview" | "projects" | "products" | "checklist" | "data" | "agent" | "search" | "bell" | "arrow" | "spark" | "calendar" | "filter" | "download" | "upload" | "send" | "close";
type SearchResult = {
  id: string;
  kind: "project" | "product" | "knowledge";
  title: string;
  detail: string;
  keywords: string;
  icon: IconName;
};
type PortalNotification = {
  id: string;
  tone: "risk" | "warning" | "info" | "success";
  title: string;
  detail: string;
  time: string;
  projectId?: string;
  target?: View;
};

const navItems: { id: View; label: string; icon: IconName }[] = [
  { id: "overview", label: "全景概览", icon: "overview" },
  { id: "projects", label: "开业项目", icon: "projects" },
  { id: "products", label: "产品部署", icon: "products" },
  { id: "checklist", label: "检查清单", icon: "checklist" },
  { id: "data", label: "数据中心", icon: "data" },
  { id: "agent", label: "智能体中心", icon: "agent" },
];

const viewMeta: Record<View, { kicker: string; title: string }> = {
  overview: { kicker: "Greater China · New Hotel Opening", title: "全景概览" },
  projects: { kicker: "Opening Portfolio", title: "开业项目" },
  products: { kicker: "Technology Readiness", title: "产品部署" },
  checklist: { kicker: "Opening Readiness", title: "检查清单" },
  data: { kicker: "Single Source of Truth", title: "数据中心" },
  agent: { kicker: "智能体工作台", title: "智能体中心" },
};

const stageOrder: OpeningStage[] = ["签约", "设计", "建造", "筹备开业", "开业运营"];
const agentWidthMin = 330;
const agentWidthMax = 620;
const portalNotifications: PortalNotification[] = [
  { id: "studio-blocker", tone: "risk", title: "重庆江北 Veya：18 间客房待验收", detail: "距计划开业 14 天，Aurevia Studio 已进入阻塞状态。", time: "08:56", projectId: "chongqing-veya", target: "products" },
  { id: "lock-interface", tone: "warning", title: "上海临港曜境：接口联调晚于基线", detail: "PMS 与门锁接口联调晚于基线 4 天，需要确认恢复计划。", time: "09:42", projectId: "shanghai-lingang", target: "projects" },
  { id: "training", tone: "info", title: "杭州运河绘庭：培训场次待补充", detail: "两项用户培训需要补充夜班场次。", time: "昨天", projectId: "hangzhou-canvas", target: "checklist" },
  { id: "data-refresh", tone: "success", title: "开业组合数据刷新完成", detail: "项目、产品部署与检查清单已同步到 09:42。", time: "09:42", target: "data" },
];

function clampAgentWidth(width: number) {
  const sidebarWidth = typeof window !== "undefined" && window.innerWidth > 1180 ? 240 : 0;
  const viewportLimit = typeof window === "undefined" || window.innerWidth <= 900
    ? agentWidthMax
    : window.innerWidth - sidebarWidth - 620;
  return Math.min(agentWidthMax, Math.max(agentWidthMin, viewportLimit), Math.max(agentWidthMin, width));
}

export default function Home() {
  const [view, setView] = useState<View>("overview");
  const [selectedProjectId, setSelectedProjectId] = useState(hotelProjects[0].id);
  const [selectedProductId, setSelectedProductId] = useState(productModules[0].id);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [agentMode, setAgentMode] = useState<AgentDisplayMode>("docked");
  const [agentWidth, setAgentWidth] = useState(390);
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);
  const [toast, setToast] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [dingTalkSettingsOpen, setDingTalkSettingsOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState("");
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [connection, setConnection] = useState<Connection>({
    loading: true,
    configured: false,
    connected: false,
    message: "正在检测 Agent 服务…",
  });
  const [dingTalk, setDingTalk] = useState<DingTalkConnection>({
    loading: true,
    configured: false,
    connected: false,
    signed: false,
    source: "none",
    tokenHint: "",
    lastTestedAt: "",
    message: "正在检测钉钉连接…",
  });
  const [checklistState, setChecklistState] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const [projectId, itemIds] of Object.entries(completedChecklistByProject)) {
      for (const itemId of itemIds) initial[`${projectId}:${itemId}`] = true;
    }
    return initial;
  });

  useEffect(() => {
    let active = true;
    const agent = window.desktopShell?.agent;
    if (!agent) {
      queueMicrotask(() => active && setConnection({
        loading: false,
        configured: false,
        connected: false,
        message: "请通过 Electron 桌面版运行实时 Agent",
      }));
      return () => { active = false; };
    }
    void agent.getStatus()
      .then((payload) => {
        if (!active) return;
        setConnection({
          loading: false,
          configured: Boolean(payload.configured),
          connected: Boolean(payload.connected),
          message: payload.message || (payload.connected ? "Qoder Agent 已就绪" : "Agent 服务暂不可用"),
        });
      })
      .catch(() => active && setConnection({ loading: false, configured: false, connected: false, message: "无法连接 Agent 服务" }));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const desktopDingTalk = window.desktopShell?.dingtalk;
    const request = desktopDingTalk
      ? desktopDingTalk.getStatus()
      : fetch("/api/dingtalk/send", { cache: "no-store" }).then(async (response) => {
          if (!response.ok) throw new Error("无法读取钉钉状态");
          const payload = await response.json() as Partial<DesktopDingTalkStatus>;
          return {
            configured: Boolean(payload.configured),
            connected: Boolean(payload.connected),
            signed: Boolean(payload.signed),
            source: "environment" as const,
            tokenHint: "",
            lastTestedAt: "",
            message: payload.message || "钉钉群机器人状态未知",
          };
        });
    void request
      .then((status) => active && setDingTalk({ loading: false, ...status }))
      .catch(() => active && setDingTalk((current) => ({ ...current, loading: false, message: "无法检测钉钉连接" })));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const savedWidth = Number(window.localStorage.getItem("aurevia-opening-agent-width"));
    if (Number.isFinite(savedWidth) && savedWidth > 0) queueMicrotask(() => setAgentWidth(clampAgentWidth(savedWidth)));
  }, []);

  useEffect(() => {
    function keepAgentWithinViewport() {
      setAgentWidth((current) => clampAgentWidth(current));
    }
    window.addEventListener("resize", keepAgentWithinViewport);
    return () => window.removeEventListener("resize", keepAgentWithinViewport);
  }, []);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setNotificationsOpen(false);
        setSearchOpen(true);
      }
      if (event.key === "Escape") {
        setSearchOpen(false);
        setNotificationsOpen(false);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    if (searchOpen) window.setTimeout(() => searchInputRef.current?.focus(), 0);
  }, [searchOpen]);

  const selectedProject = getProject(selectedProjectId);
  const unreadNotificationCount = portalNotifications.filter((item) => !readNotificationIds.includes(item.id)).length;
  const searchResults = useMemo<SearchResult[]>(() => {
    const query = globalQuery.trim().toLocaleLowerCase("zh-CN");
    const results: SearchResult[] = [
      ...hotelProjects.map((project) => ({
        id: project.id,
        kind: "project" as const,
        title: project.name,
        detail: `${project.innCode} · ${project.city} · ${project.owner} · D-${project.daysToOpen}`,
        keywords: [project.name, project.innCode, project.brand, project.city, project.owner, project.hoi, project.issue].join(" ").toLocaleLowerCase("zh-CN"),
        icon: "projects" as const,
      })),
      ...productModules.map((product) => ({
        id: product.id,
        kind: "product" as const,
        title: product.name,
        detail: `${product.category} · 就绪度 ${product.readiness}% · ${product.owner}`,
        keywords: [product.name, product.shortName, product.category, product.owner].join(" ").toLocaleLowerCase("zh-CN"),
        icon: "products" as const,
      })),
      ...knowledgeDocuments.map((document) => ({
        id: document.id,
        kind: "knowledge" as const,
        title: document.title,
        detail: `${document.category} · ${document.version} · ${document.owner}`,
        keywords: [document.title, document.category, document.owner, document.summary, ...document.sections].join(" ").toLocaleLowerCase("zh-CN"),
        icon: "data" as const,
      })),
    ];
    if (!query) return results.filter((result) => result.kind === "project").slice(0, 5);
    return results.filter((result) => `${result.title} ${result.detail} ${result.keywords}`.toLocaleLowerCase("zh-CN").includes(query)).slice(0, 8);
  }, [globalQuery]);

  function navigate(next: View) {
    setView(next);
    setMobileNavOpen(false);
    setDingTalkSettingsOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateDingTalkStatus(status: DesktopDingTalkStatus) {
    setDingTalk({ loading: false, ...status });
  }

  function openDingTalkSettings() {
    navigate("agent");
    setDingTalkSettingsOpen(true);
  }

  function openProject(projectId: string, target: View = "projects") {
    setSelectedProjectId(projectId);
    navigate(target);
  }

  function openSearchResult(result: SearchResult) {
    if (result.kind === "project") openProject(result.id, "projects");
    if (result.kind === "product") {
      setSelectedProductId(result.id);
      navigate("products");
    }
    if (result.kind === "knowledge") {
      navigate("data");
      showToast(`已定位知识文档：${result.title}`);
    }
    setSearchOpen(false);
    setGlobalQuery("");
  }

  function openNotification(item: PortalNotification) {
    setReadNotificationIds((current) => current.includes(item.id) ? current : [...current, item.id]);
    if (item.projectId) openProject(item.projectId, item.target ?? "projects");
    else if (item.target) navigate(item.target);
    setNotificationsOpen(false);
  }

  function startAgentResize(event: React.PointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = agentWidth;
    document.body.classList.add("resizing-agent");

    const handleMove = (moveEvent: PointerEvent) => {
      setAgentWidth(clampAgentWidth(startWidth + startX - moveEvent.clientX));
    };
    const handleEnd = () => {
      document.body.classList.remove("resizing-agent");
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      setAgentWidth((current) => {
        window.localStorage.setItem("aurevia-opening-agent-width", String(current));
        return current;
      });
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
  }

  function resizeAgentByKeyboard(event: React.KeyboardEvent<HTMLButtonElement>) {
    let nextWidth = agentWidth;
    if (event.key === "ArrowLeft") nextWidth += 20;
    else if (event.key === "ArrowRight") nextWidth -= 20;
    else if (event.key === "Home") nextWidth = agentWidthMin;
    else if (event.key === "End") nextWidth = agentWidthMax;
    else return;
    event.preventDefault();
    const width = clampAgentWidth(nextWidth);
    setAgentWidth(width);
    window.localStorage.setItem("aurevia-opening-agent-width", String(width));
  }

  function prepareAgent(prompt: string, label = "待运行工作流") {
    setAgentMode((current) => current === "collapsed" ? "docked" : current);
    setAgentRequest({ id: Date.now(), prompt, label });
  }

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }

  function toggleChecklist(projectId: string, itemId: string) {
    const key = `${projectId}:${itemId}`;
    setChecklistState((current) => ({ ...current, [key]: !current[key] }));
    showToast(checklistState[key] ? "已恢复为待完成" : "已保存完成状态（Demo）");
  }

  function downloadPortfolio() {
    const header = "Inn Code,Hotel,Brand,City,Opening Date,Stage,Progress,Risk,Owner\n";
    const rows = hotelProjects.map((project) => [
      project.innCode,
      project.name,
      project.brand,
      project.city,
      project.openingDate,
      project.stage,
      `${project.progress}%`,
      project.risk,
      project.owner,
    ].map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${header}${rows}`], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "AUREVIA-Opening-Portfolio-Demo.csv";
    anchor.click();
    URL.revokeObjectURL(url);
    showToast("组合数据已导出");
  }

  return (
    <div
      className={`portal-shell agent-${agentMode} ${agentMode === "docked" && agentWidth >= 500 ? "agent-wide" : ""}`}
      style={{ "--agent-width": `${agentWidth}px` } as React.CSSProperties}
    >
      <aside className={`sidebar ${mobileNavOpen ? "mobile-open" : ""}`}>
        <div className="brand-lockup">
          <div className="app-logo" aria-label="AUREVIA Hotels & Resorts · Opening Intelligence">
            <span className="aurevia-official-mark" aria-hidden="true" />
            <span className="app-logo-suite" aria-hidden="true"><b>OPENING</b><strong>INTELLIGENCE</strong></span>
          </div>
        </div>

        <section className="sidebar-utilities" aria-label="搜索、更新时间与提醒">
          <div className="sidebar-utility-main">
            <div className="sidebar-control search-control">
              <button className="sidebar-search-button" title="搜索（⌘ K）" onClick={() => { setNotificationsOpen(false); setSearchOpen((current) => !current); }} aria-expanded={searchOpen} aria-haspopup="dialog"><Icon name="search" /><span>搜索酒店与项目</span></button>
              {searchOpen && <>
                <button className="topbar-popover-scrim" aria-label="关闭搜索" onClick={() => setSearchOpen(false)} />
                <section className="topbar-popover search-popover" role="dialog" aria-label="全局搜索">
                  <label><Icon name="search" /><input ref={searchInputRef} value={globalQuery} onChange={(event) => setGlobalQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && searchResults[0]) openSearchResult(searchResults[0]); }} placeholder="输入酒店、Inn Code、负责人、产品或知识文档" /><kbd>ESC</kbd></label>
                  <header><span>{globalQuery.trim() ? `找到 ${searchResults.length} 项` : "建议项目"}</span><small>Enter 打开首项</small></header>
                  <div className="search-result-list">
                    {searchResults.map((result) => <button key={`${result.kind}-${result.id}`} onClick={() => openSearchResult(result)}><span><Icon name={result.icon} /></span><p><strong>{result.title}</strong><small>{result.detail}</small></p><em>{result.kind === "project" ? "酒店" : result.kind === "product" ? "产品" : "知识"}</em><Icon name="arrow" /></button>)}
                    {!searchResults.length && <div className="popover-empty"><Icon name="search" /><strong>没有找到匹配内容</strong><span>可以尝试酒店城市、Inn Code 或负责人姓名。</span></div>}
                  </div>
                </section>
              </>}
            </div>
            <div className="sidebar-control notification-control">
              <button className="sidebar-notification-button" aria-label={`提醒，${unreadNotificationCount} 条未读`} aria-expanded={notificationsOpen} aria-haspopup="dialog" onClick={() => { setSearchOpen(false); setNotificationsOpen((current) => !current); }}><Icon name="bell" /><span>提醒</span>{unreadNotificationCount > 0 && <b>{unreadNotificationCount}</b>}</button>
              {notificationsOpen && <>
                <button className="topbar-popover-scrim" aria-label="关闭通知" onClick={() => setNotificationsOpen(false)} />
                <section className="topbar-popover notification-popover" role="dialog" aria-label="通知中心">
                  <header><div><strong>通知中心</strong><span>{unreadNotificationCount} 条未读</span></div><button onClick={() => setReadNotificationIds(portalNotifications.map((item) => item.id))}>全部标为已读</button></header>
                  <div className="notification-list">{portalNotifications.map((item) => {
                    const unread = !readNotificationIds.includes(item.id);
                    return <button className={unread ? "unread" : ""} key={item.id} onClick={() => openNotification(item)}><i className={item.tone} /><p><strong>{item.title}</strong><span>{item.detail}</span><time>{item.time}</time></p><Icon name="arrow" /></button>;
                  })}</div>
                  <footer><span><i /> 组合监控已开启</span><button onClick={() => { setNotificationsOpen(false); navigate("overview"); }}>查看全景概览</button></footer>
                </section>
              </>}
            </div>
          </div>
          <span className="sync-status"><i /> 数据更新于 09:42</span>
        </section>

        <nav className="primary-nav" aria-label="主导航">
          <small>工作空间</small>
          {navItems.map((item) => (
            <button key={item.id} className={view === item.id ? "active" : ""} onClick={() => navigate(item.id)}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.id === "projects" && <i>42</i>}
              {item.id === "agent" && <b className={connection.connected ? "online" : ""} />}
            </button>
          ))}
        </nav>

        <div className="sidebar-insight">
          <span><Icon name="spark" /> AI 今日发现</span>
          <strong>5 个项目需要介入</strong>
          <p>其中 2 个将在 30 天内开业</p>
          <button onClick={() => prepareAgent(agentWorkflows[0].prompt, "开业风险巡检")}>查看风险简报 <Icon name="arrow" /></button>
        </div>

        <div className="sidebar-footer">
          <div className="user-avatar">周</div>
          <div><strong>周岚</strong><span>大中华区新开业团队</span></div>
          <button aria-label="打开个人菜单">•••</button>
        </div>
      </aside>

      {mobileNavOpen && <button className="mobile-scrim" aria-label="关闭导航" onClick={() => setMobileNavOpen(false)} />}

      <main className="main-shell">
        <button className="mobile-menu" onClick={() => setMobileNavOpen(true)} aria-label="打开导航">☰</button>

        <div className="page-content">
          {view === "overview" && <OverviewView openProject={openProject} prepareAgent={prepareAgent} />}
          {view === "projects" && <ProjectsView selectedProjectId={selectedProjectId} setSelectedProjectId={setSelectedProjectId} openChecklist={(id) => openProject(id, "checklist")} prepareAgent={prepareAgent} />}
          {view === "products" && <ProductsView selectedProjectId={selectedProjectId} setSelectedProjectId={setSelectedProjectId} selectedProductId={selectedProductId} setSelectedProductId={setSelectedProductId} prepareAgent={prepareAgent} />}
          {view === "checklist" && <ChecklistView selectedProjectId={selectedProjectId} setSelectedProjectId={setSelectedProjectId} checklistState={checklistState} toggleChecklist={toggleChecklist} prepareAgent={prepareAgent} />}
          {view === "data" && <DataView downloadPortfolio={downloadPortfolio} showToast={showToast} prepareAgent={prepareAgent} />}
          {view === "agent" && <AgentCenterView connection={connection} prepareAgent={prepareAgent} dingTalk={dingTalk} settingsOpen={dingTalkSettingsOpen} setSettingsOpen={setDingTalkSettingsOpen} onDingTalkStatusChange={updateDingTalkStatus} showToast={showToast} />}
          <p className="demo-disclaimer">概念演示 · 页面中的酒店、人员、日期、产品状态和运营数据均为合成内容，不代表 AUREVIA 的真实系统或项目。</p>
        </div>
      </main>

      <AgentPanel
        connection={connection}
        activeView={view}
        selectedProject={selectedProject}
        mode={agentMode}
        onModeChange={setAgentMode}
        request={agentRequest}
        clearRequest={() => setAgentRequest(null)}
        onResizeStart={startAgentResize}
        onResizeKeyDown={resizeAgentByKeyboard}
        width={agentWidth}
        dingTalk={dingTalk}
        openDingTalkSettings={openDingTalkSettings}
        onDingTalkStatusChange={updateDingTalkStatus}
        showToast={showToast}
      />

      {toast && <div className="toast-message"><span>✓</span>{toast}</div>}
    </div>
  );
}

function Icon({ name }: { name: IconName }) {
  const common = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (name === "overview") return <svg {...common}><path d="M4 13h6V4H4zM14 20h6V11h-6zM4 20h6v-3H4zM14 7h6V4h-6z" /></svg>;
  if (name === "projects") return <svg {...common}><path d="M3.5 7.5h17v12h-17zM3.5 7.5l2-3h5l2 3M7 12h10M7 16h7" /></svg>;
  if (name === "products") return <svg {...common}><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></svg>;
  if (name === "checklist") return <svg {...common}><path d="M9 5h11M9 12h11M9 19h11M4 5l1.3 1.3L7.8 3.8M4 12l1.3 1.3 2.5-2.5M4 19l1.3 1.3 2.5-2.5" /></svg>;
  if (name === "data") return <svg {...common}><ellipse cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 5.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6M4 11.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></svg>;
  if (name === "agent" || name === "spark") return <svg {...common}><path d="M12 3l1.3 4.2L17.5 9l-4.2 1.8L12 15l-1.3-4.2L6.5 9l4.2-1.8zM18.5 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8zM5 14l.7 1.8 1.8.7-1.8.7L5 19l-.7-1.8-1.8-.7 1.8-.7z" /></svg>;
  if (name === "search") return <svg {...common}><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></svg>;
  if (name === "bell") return <svg {...common}><path d="M6 9a6 6 0 0112 0c0 7 3 7 3 7H3s3 0 3-7M10 20h4" /></svg>;
  if (name === "arrow") return <svg {...common}><path d="M5 12h14M14 7l5 5-5 5" /></svg>;
  if (name === "calendar") return <svg {...common}><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M8 3v4M16 3v4M3.5 10h17" /></svg>;
  if (name === "filter") return <svg {...common}><path d="M4 6h16M7 12h10M10 18h4" /></svg>;
  if (name === "download") return <svg {...common}><path d="M12 3v12M7 10l5 5 5-5M4 20h16" /></svg>;
  if (name === "upload") return <svg {...common}><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></svg>;
  if (name === "send") return <svg {...common}><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" /></svg>;
  return <svg {...common}><path d="M6 6l12 12M18 6L6 18" /></svg>;
}

function RiskBadge({ risk }: { risk: RiskLevel }) {
  return <span className={`risk-badge risk-${risk}`}>{risk === "高" ? "高风险" : risk === "中" ? "需关注" : "正常"}</span>;
}

function ProgressBar({ value, tone = "red" }: { value: number; tone?: "red" | "blue" | "green" | "amber" }) {
  return <span className={`progress-track ${tone}`}><i style={{ width: `${value}%` }} /></span>;
}

function OverviewView({ openProject, prepareAgent }: {
  openProject: (projectId: string, target?: View) => void;
  prepareAgent: (prompt: string, label?: string) => void;
}) {
  const riskProjects = [...hotelProjects].sort((a, b) => riskScore(b.risk) - riskScore(a.risk) || a.daysToOpen - b.daysToOpen).slice(0, 4);
  const lowestProducts = [...productModules].sort((a, b) => a.readiness - b.readiness).slice(0, 5);
  return <div className="overview-view">
    <section className="overview-hero">
      <div>
        <span className="date-line">2026年8月14日 · 星期五</span>
        <h2>早上好，周岚</h2>
        <p>42 个开业项目正在推进。未来 30 天有 2 家酒店计划开业，其中 2 项关键风险需要今天确认。</p>
      </div>
      <button onClick={() => prepareAgent(agentWorkflows[0].prompt, "今日开业风险巡检")}>
        <span><Icon name="spark" /></span>
        <div><small>开业智能体</small><strong>生成今日开业简报</strong><em>读取最新项目、产品与检查清单</em></div>
        <Icon name="arrow" />
      </button>
    </section>

    <section className="metric-grid">
      <article className="metric-card"><div className="metric-icon navy"><Icon name="projects" /></div><div><span>活跃开业项目</span><strong>42</strong><small><b>+2</b> 较上月</small></div></article>
      <article className="metric-card"><div className="metric-icon red"><Icon name="calendar" /></div><div><span>2026 计划开业</span><strong>31</strong><small>未来 30 天 <b>2 家</b></small></div></article>
      <article className="metric-card"><div className="metric-icon amber">!</div><div><span>需要介入</span><strong>5</strong><small><b>2 项</b> 高风险</small></div></article>
      <article className="metric-card"><div className="metric-icon teal"><Icon name="products" /></div><div><span>产品平均就绪度</span><strong>70<sup>%</sup></strong><small><b>+4%</b> 较上周</small></div></article>
    </section>

    <div className="overview-grid primary">
      <section className="panel portfolio-stage-panel">
        <header className="panel-heading"><div><span>组合健康度</span><h3>开业阶段分布</h3></div><button onClick={() => openProject(hotelProjects[0].id, "projects")}>查看全部项目 <Icon name="arrow" /></button></header>
        <div className="stage-flow">
          {openingStageSummary.map((item, index) => (
            <div className="stage-node" key={item.stage}>
              <div className={`stage-circle stage-${index}`}><strong>{item.count}</strong><span>家酒店</span></div>
              <strong>{item.stage}</strong>
              <small>{item.delayed ? `${item.delayed} 家偏离计划` : "按计划推进"}</small>
              {index < openingStageSummary.length - 1 && <i className="stage-connector" />}
            </div>
          ))}
        </div>
        <div className="stage-summary"><span><i className="good" /> 33 个按计划</span><span><i className="watch" /> 4 个需关注</span><span><i className="risk" /> 5 个需介入</span><p>组合数据覆盖 <b>460+</b> 家历史与在建酒店</p></div>
      </section>

      <section className="panel readiness-panel">
        <header className="panel-heading"><div><span>Technology</span><h3>产品就绪度关注</h3></div><button onClick={() => openProject(hotelProjects[0].id, "products")}>产品矩阵 <Icon name="arrow" /></button></header>
        <div className="readiness-score"><div style={{ "--score": "70%" } as React.CSSProperties}><strong>70%</strong><span>平均就绪</span></div><p><b>13</b> 类标准产品<br /><small>覆盖 42 家活跃项目</small></p></div>
        <div className="product-risk-list">
          {lowestProducts.map((product) => <div key={product.id}><span>{product.shortName}</span><ProgressBar value={product.readiness} tone={product.readiness < 50 ? "amber" : "blue"} /><strong>{product.readiness}%</strong></div>)}
        </div>
      </section>
    </div>

    <div className="overview-grid secondary">
      <section className="panel intervention-panel">
        <header className="panel-heading"><div><span>Priority</span><h3>本周需要介入</h3></div><button onClick={() => prepareAgent("汇总本周需要介入的开业项目，按业务影响、距开业天数和阻塞项排序。", "本周介入清单")}><Icon name="spark" /> Agent 分析</button></header>
        <div className="intervention-table">
          <div className="table-head"><span>酒店 / 项目</span><span>距开业</span><span>进度</span><span>风险</span></div>
          {riskProjects.map((project) => <button className="intervention-row" key={project.id} onClick={() => openProject(project.id)}>
            <span><BrandLogo brand={project.brand} className="intervention-brand-logo" /><strong>{project.name}</strong><small>{project.innCode} · {project.issue}</small></span>
            <span><b>D-{project.daysToOpen}</b><small>{project.openingDate.slice(5).replace("-", "/")}</small></span>
            <span><ProgressBar value={project.progress} tone={project.risk === "高" ? "red" : "blue"} /><small>{project.progress}%</small></span>
            <span><RiskBadge risk={project.risk} /></span>
          </button>)}
        </div>
      </section>

      <section className="panel activity-panel">
        <header className="panel-heading"><div><span>Live updates</span><h3>最近动态</h3></div><button aria-label="更多动态">•••</button></header>
        <div className="activity-list">
          {recentActivity.map((activity) => <div key={`${activity.time}-${activity.title}`}><i className={activity.tone} /><time>{activity.time}</time><p><strong>{activity.title}</strong><span>{activity.detail}</span></p></div>)}
        </div>
        <button className="text-link">查看全部动态 <Icon name="arrow" /></button>
      </section>
    </div>
  </div>;
}

function riskScore(risk: RiskLevel) {
  return risk === "高" ? 3 : risk === "中" ? 2 : 1;
}

function ProjectsView({ selectedProjectId, setSelectedProjectId, openChecklist, prepareAgent }: {
  selectedProjectId: string;
  setSelectedProjectId: (projectId: string) => void;
  openChecklist: (projectId: string) => void;
  prepareAgent: (prompt: string, label?: string) => void;
}) {
  const [filter, setFilter] = useState<"全部" | "高风险" | "30天内" | "筹备开业">("全部");
  const [search, setSearch] = useState("");
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [regionFilter, setRegionFilter] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const pendingScrollProjectId = useRef(selectedProjectId === hotelProjects[0].id ? "" : selectedProjectId);
  const selected = getProject(selectedProjectId);
  const normalizedSearch = search.trim().toLocaleLowerCase("zh-CN");
  const highRiskCount = hotelProjects.filter((project) => project.risk === "高").length;
  const advancedFilterCount = Number(Boolean(regionFilter)) + Number(Boolean(brandFilter));
  const availableRegions = useMemo(() => Array.from(new Set(hotelProjects.map((project) => project.region))).sort(), []);
  const availableBrands = useMemo(() => Array.from(new Set(hotelProjects.map((project) => project.brand))).sort(), []);
  const filteredProjects = useMemo(() => hotelProjects.filter((project) => {
    const matchesFilter = filter === "全部"
      || (filter === "高风险" && project.risk === "高")
      || (filter === "30天内" && project.daysToOpen <= 30)
      || (filter === "筹备开业" && project.stage === "筹备开业");
    const matchesSearch = !normalizedSearch || [project.name, project.innCode, project.brand, project.city, project.owner]
      .join(" ").toLocaleLowerCase("zh-CN").includes(normalizedSearch);
    const matchesRegion = !regionFilter || project.region === regionFilter;
    const matchesBrand = !brandFilter || project.brand === brandFilter;
    return matchesFilter && matchesSearch && matchesRegion && matchesBrand;
  }), [brandFilter, filter, normalizedSearch, regionFilter]);
  const stageIndex = stageOrder.indexOf(selected.stage);
  const productCounts = productModules.reduce<Record<DeploymentStatus, number>>((counts, product) => {
    counts[selected.deployments[product.id]] += 1;
    return counts;
  }, { "未启动": 0, "方案确认": 0, "部署中": 0, "验收中": 0, "已上线": 0, "阻塞": 0 });

  useEffect(() => {
    if (pendingScrollProjectId.current !== selectedProjectId) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(`project-row-${selectedProjectId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      pendingScrollProjectId.current = "";
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedProjectId]);

  return <div className="projects-view">
    <section className="workspace-intro">
      <div><span>Opening Portfolio</span><h2>统一管理每一家酒店的开业进度</h2><p>从阶段基线、关键里程碑到技术产品和就绪检查，保持一份可信的项目视图。</p></div>
      <button className="primary-action" onClick={() => prepareAgent("汇总所有活跃开业项目的风险变化，给出本周优先介入顺序。", "组合风险分析")}><Icon name="spark" /> 运行组合风险分析</button>
    </section>

    <section className="project-toolbar panel">
      <label className="project-search"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索酒店、Inn Code、品牌或负责人" /></label>
      <div className="filter-tabs" aria-label="项目筛选">
        {(["全部", "高风险", "30天内", "筹备开业"] as const).map((item) => <button key={item} className={`${filter === item ? "active" : ""} ${item === "高风险" ? "has-count" : ""}`} onClick={() => setFilter(item)}>{item}{item === "高风险" && <i>{highRiskCount}</i>}</button>)}
      </div>
      <div className="project-filter-control">
        <button className={`outline-action ${advancedFilterCount ? "active" : ""}`} onClick={() => setMoreFiltersOpen((current) => !current)} aria-expanded={moreFiltersOpen} aria-haspopup="dialog"><Icon name="filter" /> 更多筛选{advancedFilterCount > 0 && <b>{advancedFilterCount}</b>}</button>
        {moreFiltersOpen && <>
          <button className="project-filter-scrim" aria-label="关闭更多筛选" onClick={() => setMoreFiltersOpen(false)} />
          <section className="project-filter-popover" role="dialog" aria-label="更多筛选">
            <header><div><small>筛选条件</small><strong>更多筛选</strong></div><button onClick={() => { setRegionFilter(""); setBrandFilter(""); }}>重置</button></header>
            <div className="project-filter-fields">
              <label><span>区域</span><select value={regionFilter} onChange={(event) => setRegionFilter(event.target.value)}><option value="">全部区域</option>{availableRegions.map((region) => <option key={region} value={region}>{region}</option>)}</select></label>
              <label><span>品牌</span><select value={brandFilter} onChange={(event) => setBrandFilter(event.target.value)}><option value="">全部品牌</option>{availableBrands.map((brand) => <option key={brand} value={brand}>{brand}</option>)}</select></label>
            </div>
            <footer><span>匹配 <b>{filteredProjects.length}</b> 个样例项目</span><button onClick={() => setMoreFiltersOpen(false)}>应用筛选</button></footer>
          </section>
        </>}
      </div>
    </section>

    <section className="panel project-list-panel">
      <header className="project-list-head"><span>酒店项目</span><span>阶段 / 距开业</span><span>总体进度</span><span>负责人</span><span>健康度</span></header>
      <div className="project-list-body">
        {filteredProjects.map((project) => {
          const isSelected = selected.id === project.id;
          return <div className={`project-row-group ${isSelected ? "selected" : ""}`} key={project.id}>
            <button id={`project-row-${project.id}`} className={`project-list-row ${isSelected ? "selected" : ""}`} onClick={() => { pendingScrollProjectId.current = project.id; setSelectedProjectId(project.id); }} aria-expanded={isSelected} aria-controls={`project-detail-${project.id}`}>
              <span className="project-identity"><BrandLogo brand={project.brand} /><span><strong>{project.name}</strong><small>{project.innCode} · {project.brand} · {project.city}</small></span></span>
              <span className="project-stage-cell"><b>{project.stage}</b><small>D-{project.daysToOpen} · {project.openingDate.slice(5).replace("-", "/")}</small></span>
              <span className="project-progress-cell"><ProgressBar value={project.progress} tone={project.risk === "高" ? "red" : "blue"} /><small>{project.progress}%</small></span>
              <span className="project-owner"><i>{project.owner.slice(0, 1)}</i><span>{project.owner}<small>{project.region}</small></span></span>
              <span className="project-risk-cell"><RiskBadge risk={project.risk} /><Icon name="arrow" /></span>
            </button>
            {isSelected && <ProjectExpandedDetail project={selected} stageIndex={stageIndex} productCounts={productCounts} openChecklist={openChecklist} prepareAgent={prepareAgent} />}
          </div>;
        })}
        {!filteredProjects.length && <div className="empty-state"><Icon name="search" /><strong>没有匹配的项目</strong><span>试试调整搜索词或筛选条件</span></div>}
      </div>
      <footer className="table-footer"><span>显示 {filteredProjects.length} / 42 个活跃项目</span><div><button disabled>‹</button><button className="active">1</button><button>2</button><button>3</button><button>›</button></div></footer>
    </section>
  </div>;
}

function ProjectExpandedDetail({ project, stageIndex, productCounts, openChecklist, prepareAgent }: {
  project: HotelProject;
  stageIndex: number;
  productCounts: Record<DeploymentStatus, number>;
  openChecklist: (projectId: string) => void;
  prepareAgent: (prompt: string, label?: string) => void;
}) {
  return <section className="project-expanded-detail" id={`project-detail-${project.id}`} aria-label={`${project.name}项目详情`}>
    <div className="project-health">
      <div className="project-progress-ring" style={{ "--progress": `${project.progress * 3.6}deg` } as React.CSSProperties}><span><strong>{project.progress}%</strong><small>总体进度</small></span></div>
      <dl><div><dt>目标开业</dt><dd>{project.openingDateLabel}</dd></div><div><dt>距离开业</dt><dd>D-{project.daysToOpen}</dd></div><div><dt>项目经理</dt><dd>{project.owner}</dd></div><div><dt>HOI</dt><dd>{project.hoi}</dd></div></dl>
    </div>

    <section className="project-stage-detail">
      <div className="section-label"><span>阶段进度</span><b>{project.stage}</b></div>
      <div className="mini-stage-flow">
        {stageOrder.map((stage, index) => <div key={stage} className={index < stageIndex ? "done" : index === stageIndex ? "current" : ""}><i>{index < stageIndex ? "✓" : index + 1}</i><span>{stage}</span></div>)}
      </div>
    </section>

    <section className="next-milestone">
      <span><Icon name="calendar" /></span><div><small>下一关键里程碑 · {project.nextMilestoneDate}</small><strong>{project.nextMilestone}</strong><p>{project.issue}</p></div>
    </section>

    <section className="project-readiness-cards">
      <button onClick={() => openChecklist(project.id)}><span><Icon name="checklist" /></span><div><small>开业检查项</small><strong>{project.completedTasks} / {project.totalTasks}</strong><ProgressBar value={Math.round(project.completedTasks / project.totalTasks * 100)} tone="green" /></div><Icon name="arrow" /></button>
      <button onClick={() => prepareAgent(`检查${project.name}的技术产品部署缺口和阻塞依赖。`, "产品缺口检查")}><span><Icon name="products" /></span><div><small>产品部署</small><strong>{productCounts["已上线"]} 已上线 · {productCounts["阻塞"]} 阻塞</strong><ProgressBar value={Math.round(productCounts["已上线"] / productModules.length * 100)} tone={productCounts["阻塞"] ? "red" : "blue"} /></div><Icon name="arrow" /></button>
    </section>

    <div className="inspector-actions"><button onClick={() => openChecklist(project.id)}>查看完整项目</button><button onClick={() => prepareAgent(`分析${project.name}当前风险，按影响和紧迫度给出行动顺序。`, `${project.name}风险分析`)}><Icon name="spark" /> 让 Agent 分析</button></div>
  </section>;
}

const brandLogos: Record<string, { src: string; slug: string }> = {
  "Aurelia Grand": { src: "/brand-logos/aurelia-grand.svg", slug: "aurelia-grand" },
  Veya: { src: "/brand-logos/veya.svg", slug: "veya" },
  "Canvas House": { src: "/brand-logos/canvas-house.svg", slug: "canvas-house" },
  "Waypoint Express": { src: "/brand-logos/waypoint-express.svg", slug: "waypoint-express" },
  "Maison Ember": { src: "/brand-logos/maison-ember.svg", slug: "maison-ember" },
  "Summit Plaza": { src: "/brand-logos/summit-plaza.svg", slug: "summit-plaza" },
  "VITAE Hotels": { src: "/brand-logos/vitae-hotels.svg", slug: "vitae-hotels" },
  "JADE PAVILION": { src: "/brand-logos/jade-pavilion.svg", slug: "jade-pavilion" },
};

function BrandLogo({ brand, className = "" }: { brand: string; className?: string }) {
  const logo = brandLogos[brand];
  if (!logo) return <span className={`brand-logo brand-logo-fallback ${className}`} role="img" aria-label={`${brand} 品牌标识`}>{brand.slice(0, 2).toUpperCase()}</span>;
  return <span className={`brand-logo brand-logo-${logo.slug} ${className}`} role="img" aria-label={`${brand} 品牌标识`} title={brand}><Image src={logo.src} alt="" fill sizes="80px" unoptimized /></span>;
}

function ProductsView({ selectedProjectId, setSelectedProjectId, selectedProductId, setSelectedProductId, prepareAgent }: {
  selectedProjectId: string;
  setSelectedProjectId: (projectId: string) => void;
  selectedProductId: string;
  setSelectedProductId: (productId: string) => void;
  prepareAgent: (prompt: string, label?: string) => void;
}) {
  const [category, setCategory] = useState<"全部" | "核心平台" | "宾客体验" | "智慧运营" | "基础设施">("全部");
  const project = getProject(selectedProjectId);
  const product = getProduct(selectedProductId);
  const visibleProducts = category === "全部" ? productModules : productModules.filter((item) => item.category === category);
  const status = project.deployments[product.id];
  const statusDistribution = hotelProjects.reduce<Record<DeploymentStatus, number>>((counts, item) => {
    counts[item.deployments[product.id]] += 1;
    return counts;
  }, { "未启动": 0, "方案确认": 0, "部署中": 0, "验收中": 0, "已上线": 0, "阻塞": 0 });

  return <div className="products-view">
    <section className="workspace-intro">
      <div><span>13 Product Modules</span><h2>看清每家酒店的技术产品就绪状态</h2><p>横向比较项目，纵向追踪产品；从组合覆盖率下钻到单店部署依赖。</p></div>
      <button className="primary-action" onClick={() => prepareAgent(`检查${project.name}的 13 类技术产品部署缺口，指出阻塞项、依赖和最晚确认时间。`, "产品部署缺口检查")}><Icon name="spark" /> Agent 检查部署缺口</button>
    </section>

    <section className="metric-grid product-metrics">
      <article className="metric-card"><div className="metric-icon navy"><Icon name="products" /></div><div><span>标准产品模块</span><strong>13</strong><small>4 个产品类别</small></div></article>
      <article className="metric-card"><div className="metric-icon teal">✓</div><div><span>组合平均就绪度</span><strong>70<sup>%</sup></strong><small><b>+4%</b> 较上周</small></div></article>
      <article className="metric-card"><div className="metric-icon amber">!</div><div><span>存在阻塞</span><strong>3</strong><small>涉及 3 家酒店</small></div></article>
      <article className="metric-card"><div className="metric-icon red"><Icon name="calendar" /></div><div><span>30 天内需上线</span><strong>21</strong><small>5 项进入验收</small></div></article>
    </section>

    <section className="panel product-matrix-panel">
      <header className="matrix-toolbar">
        <div><span>部署矩阵</span><h3>酒店 × 技术产品</h3></div>
        <div className="filter-tabs product-categories">
          {(["全部", "核心平台", "宾客体验", "智慧运营", "基础设施"] as const).map((item) => <button key={item} className={category === item ? "active" : ""} onClick={() => setCategory(item)}>{item}</button>)}
        </div>
        <div className="status-legend"><span><i className="status-live" />已上线</span><span><i className="status-progress" />部署 / 验收</span><span><i className="status-plan" />方案 / 未启动</span><span><i className="status-blocked" />阻塞</span></div>
      </header>
      <div className="matrix-scroll">
        <table className="product-matrix">
          <thead><tr><th>酒店项目</th>{visibleProducts.map((item) => <th key={item.id}><button className={item.id === product.id ? "selected" : ""} onClick={() => setSelectedProductId(item.id)} title={item.name}><span>{item.shortName}</span><small>{item.readiness}%</small></button></th>)}</tr></thead>
          <tbody>{hotelProjects.map((item) => <tr key={item.id} className={item.id === project.id ? "selected" : ""}><th><button onClick={() => setSelectedProjectId(item.id)}><BrandLogo brand={item.brand} className="matrix-brand-logo" /><span><strong>{item.name.replace(/酒店$/, "")}</strong><small>{item.innCode} · D-{item.daysToOpen}</small></span></button></th>{visibleProducts.map((module) => {
            const cellStatus = item.deployments[module.id];
            return <td key={module.id}><button className={`matrix-status ${deploymentClass(cellStatus)} ${item.id === project.id && module.id === product.id ? "active" : ""}`} title={`${item.name} · ${module.name}：${cellStatus}`} aria-label={`${item.name} ${module.name} ${cellStatus}`} onClick={() => { setSelectedProjectId(item.id); setSelectedProductId(module.id); }}><span>{deploymentSymbol(cellStatus)}</span></button></td>;
          })}</tr>)}</tbody>
        </table>
      </div>
    </section>

    <div className="product-detail-grid">
      <section className="panel selected-product-card">
        <header><div className="product-module-icon"><Icon name="products" /></div><div><span>{product.category}</span><h3>{product.name}</h3><p>{product.owner}</p></div><button aria-label="产品菜单">•••</button></header>
        <div className="product-detail-body">
          <div className="readiness-donut" style={{ "--progress": `${product.readiness * 3.6}deg` } as React.CSSProperties}><span><strong>{product.readiness}%</strong><small>组合就绪度</small></span></div>
          <dl><div><dt>已覆盖酒店</dt><dd>{product.activeHotels} / 42</dd></div><div><dt>当前选择</dt><dd>{project.innCode}</dd></div><div><dt>单店状态</dt><dd><DeploymentBadge status={status} /></dd></div></dl>
        </div>
        <footer><button onClick={() => prepareAgent(`分析${project.name}的${product.name}部署状态、依赖和下一步。`, `${product.name}部署分析`)}><Icon name="spark" /> 分析当前状态</button><button>查看部署标准 <Icon name="arrow" /></button></footer>
      </section>

      <section className="panel deployment-distribution">
        <header className="panel-heading"><div><span>Portfolio</span><h3>{product.shortName} 状态分布</h3></div><small>样例项目 8 家</small></header>
        <div className="distribution-bar">{(["已上线", "验收中", "部署中", "方案确认", "未启动", "阻塞"] as DeploymentStatus[]).map((item) => statusDistribution[item] ? <i key={item} className={deploymentClass(item)} style={{ width: `${statusDistribution[item] / hotelProjects.length * 100}%` }} title={`${item} ${statusDistribution[item]} 家`} /> : null)}</div>
        <div className="distribution-list">{(["已上线", "验收中", "部署中", "方案确认", "未启动", "阻塞"] as DeploymentStatus[]).map((item) => <div key={item}><span><i className={deploymentClass(item)} />{item}</span><strong>{statusDistribution[item]}</strong><small>家酒店</small></div>)}</div>
      </section>

      <section className="panel product-dependency-card">
        <header className="panel-heading"><div><span>Readiness gates</span><h3>标准部署阶段门</h3></div></header>
        <ol><li className="done"><i>✓</i><span><strong>范围确认</strong><small>品牌适配、预算和业主确认</small></span></li><li className={status === "未启动" || status === "方案确认" ? "current" : "done"}><i>{status === "未启动" || status === "方案确认" ? "2" : "✓"}</i><span><strong>环境与方案</strong><small>网络、接口和供应商方案</small></span></li><li className={status === "部署中" ? "current" : ["验收中", "已上线"].includes(status) ? "done" : ""}><i>{["验收中", "已上线"].includes(status) ? "✓" : "3"}</i><span><strong>部署与联调</strong><small>安装、配置和端到端验证</small></span></li><li className={status === "验收中" ? "current" : status === "已上线" ? "done" : ""}><i>{status === "已上线" ? "✓" : "4"}</i><span><strong>验收上线</strong><small>证据归档与运营移交</small></span></li></ol>
      </section>
    </div>
  </div>;
}

function deploymentClass(status: DeploymentStatus) {
  if (status === "已上线") return "status-live";
  if (status === "部署中" || status === "验收中") return "status-progress";
  if (status === "阻塞") return "status-blocked";
  return "status-plan";
}

function deploymentSymbol(status: DeploymentStatus) {
  if (status === "已上线") return "✓";
  if (status === "阻塞") return "!";
  if (status === "验收中") return "验";
  if (status === "部署中") return "部";
  if (status === "方案确认") return "方";
  return "·";
}

function DeploymentBadge({ status }: { status: DeploymentStatus }) {
  return <span className={`deployment-badge ${deploymentClass(status)}`}><i />{status}</span>;
}

function ChecklistView({ selectedProjectId, setSelectedProjectId, checklistState, toggleChecklist, prepareAgent }: {
  selectedProjectId: string;
  setSelectedProjectId: (projectId: string) => void;
  checklistState: Record<string, boolean>;
  toggleChecklist: (projectId: string, itemId: string) => void;
  prepareAgent: (prompt: string, label?: string) => void;
}) {
  const [phaseFilter, setPhaseFilter] = useState<"全部" | OpeningStage>("全部");
  const project = getProject(selectedProjectId);
  const isDone = (itemId: string) => Boolean(checklistState[`${project.id}:${itemId}`]);
  const completedCount = checklistItems.filter((item) => isDone(item.id)).length;
  const blockingPending = checklistItems.filter((item) => item.blocking && !isDone(item.id));
  const completion = Math.round(completedCount / checklistItems.length * 100);
  const visiblePhases = phaseFilter === "全部" ? stageOrder : [phaseFilter];

  return <div className="checklist-view">
    <section className="workspace-intro">
      <div><span>Readiness Scorecard</span><h2>把开业标准变成可追溯的执行清单</h2><p>按阶段确认责任人、交付物和验收证据；阻塞项关闭前保留人工审核。</p></div>
      <button className="primary-action" onClick={() => prepareAgent(`检查${project.name}开业清单中未完成的阻塞项，并给出关闭顺序。`, "检查清单缺口分析")}><Icon name="spark" /> Agent 检查缺口</button>
    </section>

    <section className="panel checklist-summary">
      <div className="project-selector-block"><span>当前酒店项目</span><label><BrandLogo brand={project.brand} className="selector-brand-logo" /><select value={project.id} onChange={(event) => setSelectedProjectId(event.target.value)}>{hotelProjects.map((item) => <option value={item.id} key={item.id}>{item.name} · {item.innCode}</option>)}</select></label><small>{project.brand} · {project.city} · D-{project.daysToOpen}</small></div>
      <div className="checklist-score"><div className="checklist-ring" style={{ "--progress": `${completion * 3.6}deg` } as React.CSSProperties}><span><strong>{completion}%</strong><small>就绪度</small></span></div><div><strong>{completedCount} / {checklistItems.length}</strong><span>检查项已完成</span><small>最后更新：{project.updatedAt}</small></div></div>
      <div className="checklist-stat"><span className="red">{blockingPending.length}</span><div><strong>未完成阻塞项</strong><small>关闭前需要负责人确认</small></div></div>
      <div className="checklist-stat"><span className="amber">{checklistItems.length - completedCount}</span><div><strong>待完成事项</strong><small>分布于 {new Set(checklistItems.filter((item) => !isDone(item.id)).map((item) => item.phase)).size} 个阶段</small></div></div>
    </section>

    <div className="checklist-layout">
      <section className="panel checklist-main">
        <header className="checklist-toolbar">
          <div><span>阶段检查项</span><h3>{project.name}</h3></div>
          <div className="filter-tabs checklist-tabs">{(["全部", ...stageOrder] as const).map((phase) => <button key={phase} className={phaseFilter === phase ? "active" : ""} onClick={() => setPhaseFilter(phase)}>{phase}</button>)}</div>
        </header>
        <div className="checklist-groups">
          {visiblePhases.map((phase) => {
            const phaseItems = checklistItems.filter((item) => item.phase === phase);
            const phaseDone = phaseItems.filter((item) => isDone(item.id)).length;
            return <section className="checklist-group" key={phase}>
              <header><div><i>{stageOrder.indexOf(phase) + 1}</i><span><strong>{phase}</strong><small>{phaseDone} / {phaseItems.length} 已完成</small></span></div><ProgressBar value={Math.round(phaseDone / phaseItems.length * 100)} tone={phaseDone === phaseItems.length ? "green" : "blue"} /></header>
              <div>{phaseItems.map((item) => {
                const done = isDone(item.id);
                return <label className={`checklist-item ${done ? "done" : ""}`} key={item.id}>
                  <input type="checkbox" checked={done} onChange={() => toggleChecklist(project.id, item.id)} />
                  <span className="custom-check">{done ? "✓" : ""}</span>
                  <span className="checklist-copy"><strong>{item.title}{item.blocking && <b>阻塞项</b>}</strong><small><i>{item.dueOffset}</i> · {item.owner} · 验收证据：{item.evidence}</small></span>
                  <span className={`item-status ${done ? "complete" : item.blocking ? "blocking" : "pending"}`}>{done ? "已完成" : item.blocking ? "待确认" : "待完成"}</span>
                </label>;
              })}</div>
            </section>;
          })}
        </div>
      </section>

      <aside className="checklist-side">
        <section className="panel readiness-alert">
          <header><span>!</span><div><small>Agent 风险提示</small><strong>{blockingPending.length ? `${blockingPending.length} 个阻塞项未关闭` : "阻塞项已全部关闭"}</strong></div></header>
          {blockingPending.length ? <ul>{blockingPending.slice(0, 4).map((item) => <li key={item.id}><i /><span><strong>{item.title}</strong><small>{item.dueOffset} · {item.owner}</small></span></li>)}</ul> : <p>当前样例中没有未完成的阻塞项，仍需项目负责人完成最终就绪确认。</p>}
          <button onClick={() => prepareAgent(`为${project.name}生成未完成阻塞项的关闭计划，包含责任人、证据和建议时限。`, "阻塞项关闭计划")}><Icon name="spark" /> 生成关闭计划</button>
        </section>

        <section className="panel audit-panel">
          <header className="panel-heading"><div><span>Audit trail</span><h3>最近变更</h3></div><button aria-label="更多变更">•••</button></header>
          <div className="audit-list"><div><i>赵</i><p><strong>赵晨提交验收证据</strong><span>账号与权限复核表 · 今天 09:36</span></p></div><div><i>陈</i><p><strong>陈思远确认任务完成</strong><span>关键用户培训 · 昨天 17:20</span></p></div><div><i>AI</i><p><strong>Agent 标记潜在依赖</strong><span>门锁接口晚于基线 · 昨天 16:48</span></p></div></div>
          <button className="text-link">查看完整审计记录 <Icon name="arrow" /></button>
        </section>

        <section className="panel scorecard-note"><Icon name="checklist" /><div><strong>Scorecard 规则</strong><p>阻塞项需 100% 关闭；风险豁免必须由区域负责人批准，并保留验收证据。</p><button>查看标准依据 <Icon name="arrow" /></button></div></section>
      </aside>
    </div>
  </div>;
}

function DataView({ downloadPortfolio, showToast, prepareAgent }: {
  downloadPortfolio: () => void;
  showToast: (message: string) => void;
  prepareAgent: (prompt: string, label?: string) => void;
}) {
  return <div className="data-view">
    <section className="workspace-intro">
      <div><span>Data Foundation</span><h2>让团队始终使用同一份开业数据</h2><p>集中管理源表导入、数据质量、备份和知识文档，为业务页面和 Agent 提供可信上下文。</p></div>
      <div className="intro-actions"><button className="outline-action" onClick={downloadPortfolio}><Icon name="download" /> 导出组合数据</button><label className="primary-action"><Icon name="upload" /> 导入数据<input type="file" accept=".csv,.xlsx,.xls" onChange={(event) => { if (event.target.files?.length) showToast(`${event.target.files[0].name} 已进入导入预览（Demo）`); }} /></label></div>
    </section>

    <section className="metric-grid data-metrics">
      <article className="metric-card"><div className="metric-icon navy"><Icon name="data" /></div><div><span>酒店全量记录</span><strong>468</strong><small>覆盖 12 个品牌</small></div></article>
      <article className="metric-card"><div className="metric-icon teal">66</div><div><span>开业跟踪维度</span><strong>30,888</strong><small>字段记录</small></div></article>
      <article className="metric-card"><div className="metric-icon amber">!</div><div><span>数据质量问题</span><strong>14</strong><small><b>3 项</b> 影响关键报表</small></div></article>
      <article className="metric-card"><div className="metric-icon red"><Icon name="calendar" /></div><div><span>最近自动备份</span><strong>03:00</strong><small>保留 30 天</small></div></article>
    </section>

    <section className="data-source-section">
      <header className="section-heading"><div><span>Connected sources</span><h3>数据资源</h3><p>Agent 只读取当前任务所需的授权资源。</p></div><button onClick={() => prepareAgent(agentWorkflows[3].prompt, "数据质量复核")}><Icon name="spark" /> Agent 复核数据质量</button></header>
      <div className="data-source-grid">{dataSources.map((source) => <article className="panel data-source-card" key={source.id}>
        <header><span className={`source-icon source-${source.id}`}><Icon name={source.id === "knowledge" ? "checklist" : source.id === "products" ? "products" : "data"} /></span><div><small>{source.id.toUpperCase()}</small><h4>{source.name}</h4></div><i className={`source-state state-${source.status}`}>{source.status}</i></header>
        <p>{source.description}</p>
        <dl><div><dt>数据量</dt><dd>{source.records}</dd></div><div><dt>同步频率</dt><dd>{source.cadence}</dd></div><div><dt>最后更新</dt><dd>{source.updatedAt}</dd></div></dl>
        <footer><div><span>质量分</span><strong>{source.quality}</strong></div><ProgressBar value={source.quality} tone={source.quality >= 94 ? "green" : source.quality >= 90 ? "blue" : "amber"} /><button aria-label={`查看 ${source.name}`}><Icon name="arrow" /></button></footer>
      </article>)}</div>
    </section>

    <div className="data-bottom-grid">
      <section className="panel quality-issues">
        <header className="panel-heading"><div><span>Quality queue</span><h3>待处理的数据问题</h3></div><strong>14</strong></header>
        <div className="quality-list">
          <button><span className="severity critical">高</span><div><strong>开业日期在 Pipeline 与 Tracking 中不一致</strong><small>3 家酒店 · 影响 30 天开业视图</small></div><b>数据负责人</b><Icon name="arrow" /></button>
          <button><span className="severity medium">中</span><div><strong>酒店产品库存在未映射的产品名称</strong><small>7 条记录 · 建议合并到标准枚举</small></div><b>产品负责人</b><Icon name="arrow" /></button>
          <button><span className="severity low">低</span><div><strong>历史 Pipeline 记录缺少 HOI 联系人</strong><small>4 家已开业酒店 · 不影响当前开业</small></div><b>项目经理</b><Icon name="arrow" /></button>
        </div>
        <footer><button onClick={() => prepareAgent("按业务影响分析当前数据质量问题，并生成责任人和建议修复顺序。", "数据问题修复顺序")}><Icon name="spark" /> 生成建议修复顺序</button><button>查看全部问题</button></footer>
      </section>

      <section className="panel knowledge-panel">
        <header className="panel-heading"><div><span>Knowledge</span><h3>智能体知识库</h3></div><button>管理文档</button></header>
        <div className="knowledge-list">{knowledgeDocuments.map((document) => <button key={document.id}><span>DOC</span><div><strong>{document.title}</strong><small>{document.category} · {document.version} · {document.owner}</small></div><time>{document.updatedAt.slice(5)}</time><Icon name="arrow" /></button>)}</div>
      </section>
    </div>
  </div>;
}

function AgentCenterView({ connection, prepareAgent, dingTalk, settingsOpen, setSettingsOpen, onDingTalkStatusChange, showToast }: {
  connection: Connection;
  prepareAgent: (prompt: string, label?: string) => void;
  dingTalk: DingTalkConnection;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  onDingTalkStatusChange: (status: DesktopDingTalkStatus) => void;
  showToast: (message: string) => void;
}) {
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(agentWorkflows[0].id);
  const [resourceCatalog, setResourceCatalog] = useState<AgentResourceSummary[]>([]);
  const selectedWorkflow = agentWorkflows.find((workflow) => workflow.id === selectedWorkflowId) ?? agentWorkflows[0];

  useEffect(() => {
    let active = true;
    const agent = window.desktopShell?.agent;
    if (!agent) return () => { active = false; };
    void agent.getResources()
      .then((payload) => {
        if (active) setResourceCatalog(payload.resources ?? []);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  return <div className="agent-center-view">
    <section className="workspace-intro agent-intro">
      <div><span>智能体 SDK 架构</span><h2>让智能体在可信数据与人工确认之间工作</h2><p>每个任务动态选择授权资源，展示执行步骤，并在关键状态变更和对外动作前停在人工确认点。</p></div>
      <div className={`agent-connection-pill ${connection.connected ? "ready" : ""}`}><i /><span><small>开业就绪智能体</small><strong>{connection.loading ? "正在检测" : connection.connected ? "已连接" : "未连接"}</strong></span></div>
    </section>

    <section className={`panel dingtalk-integration-card ${dingTalk.connected ? "connected" : dingTalk.configured ? "configured" : ""}`}>
      <span className="dingtalk-integration-icon"><Icon name="send" /></span>
      <div className="dingtalk-integration-copy"><small>External channel</small><h3>钉钉群机器人</h3><p>将智能体的 Markdown 输出发送到指定钉钉群；每次外发仍由用户点击确认。</p><div><span>Markdown 消息</span><span>{dingTalk.signed ? "加签保护" : "支持加签"}</span><span>本机安全存储</span></div></div>
      <div className="dingtalk-integration-status"><span><i />{dingTalk.loading ? "检测中" : dingTalk.connected ? "已连接" : dingTalk.configured ? "待测试" : "未配置"}</span><small>{dingTalk.tokenHint || dingTalk.message}</small><button onClick={() => setSettingsOpen(true)}>{dingTalk.configured ? "管理配置" : "配置钉钉"}<Icon name="arrow" /></button></div>
    </section>

    <section className="panel agent-architecture-panel">
      <header className="panel-heading"><div><span>Runtime architecture</span><h3>一次智能体任务如何运行</h3></div><small>Local resource adapters · Electron IPC</small></header>
      <div className="agent-architecture">
        <div className="architecture-column source-column"><span>授权数据资源</span><div>{["Pipeline", "Tracking", "Product Library", "Checklist", "Knowledge"].map((name, index) => <i key={name}><b>0{index + 1}</b>{name}</i>)}</div></div>
        <div className="architecture-arrow"><i /><span>按问题检索</span></div>
        <div className="agent-runtime-node"><div className="agent-orbit"><span>A</span><i /><i /><i /></div><small>Qoder Agent SDK</small><strong>开业就绪智能体</strong><p>理解任务 · 读取上下文<br />推理规划 · 生成建议</p></div>
        <div className="architecture-arrow"><i /><span>结构化输出</span></div>
        <div className="architecture-column output-column"><span>业务结果</span><div><i><b>✓</b>风险与优先级</i><i><b>✓</b>行动与责任人</i><i><b>✓</b>依据与引用</i><i className="approval"><b>人</b>关键动作确认</i></div></div>
      </div>
      <footer><span><i className="green" />只读取任务所需资源</span><span><i className="blue" />运行过程可见</span><span><i className="amber" />写回与外发需人工确认</span><strong>{resourceCatalog.length || 6} 个资源适配器已注册</strong></footer>
    </section>

    <section className="agent-workflow-section">
      <header className="section-heading"><div><span>Reusable workflows</span><h3>开业团队工作流</h3><p>把团队经验固化为可复用、可审阅的智能体运行方式。</p></div></header>
      <div className="workflow-grid">{agentWorkflows.map((workflow) => <button className={`workflow-card workflow-${workflow.tone} ${workflow.id === selectedWorkflow.id ? "selected" : ""}`} key={workflow.id} onClick={() => setSelectedWorkflowId(workflow.id)}>
        <header><span>{workflow.icon}</span><i>{workflow.id === selectedWorkflow.id ? "已选择" : "工作流"}</i></header><strong>{workflow.name}</strong><p>{workflow.description}</p><footer><span>{workflow.resources.length} 个数据资源</span><small>上次运行 {workflow.lastRun}</small></footer>
      </button>)}</div>
    </section>

    <div className="agent-center-bottom">
      <section className="panel workflow-detail">
        <header><span className={`workflow-number workflow-${selectedWorkflow.tone}`}>{selectedWorkflow.icon}</span><div><small>当前工作流</small><h3>{selectedWorkflow.name}</h3><p>{selectedWorkflow.description}</p></div></header>
        <div className="workflow-resources"><span>本次将调用</span>{selectedWorkflow.resources.map((resource) => <i key={resource}><Icon name="data" />{resource}</i>)}</div>
        <dl><div><dt>输出</dt><dd>{selectedWorkflow.output}</dd></div><div><dt>人工确认边界</dt><dd>{selectedWorkflow.guardrail}</dd></div></dl>
        <button onClick={() => prepareAgent(selectedWorkflow.prompt, selectedWorkflow.name)}><Icon name="spark" /> 在右侧智能体中运行</button>
      </section>

      <section className="panel recent-runs">
        <header className="panel-heading"><div><span>Run history</span><h3>最近运行</h3></div><button>全部记录</button></header>
        <div><article><i className="success">✓</i><p><strong>开业风险巡检</strong><span>识别 5 个需介入项目 · 读取 4 个资源</span></p><time>今天 09:45</time></article><article><i className="success">✓</i><p><strong>产品部署缺口检查</strong><span>上海临港曜境 · 发现 1 个阻塞项</span></p><time>昨天 17:20</time></article><article><i className="review">人</i><p><strong>项目周报生成</strong><span>杭州运河绘庭 · 等待项目经理审阅</span></p><time>8月8日</time></article></div>
      </section>
    </div>
    {settingsOpen && <DingTalkSettingsDialog status={dingTalk} onClose={() => setSettingsOpen(false)} onStatusChange={onDingTalkStatusChange} showToast={showToast} />}
  </div>;
}

function DingTalkSettingsDialog({ status, onClose, onStatusChange, showToast }: {
  status: DingTalkConnection;
  onClose: () => void;
  onStatusChange: (status: DesktopDingTalkStatus) => void;
  showToast: (message: string) => void;
}) {
  const [webhook, setWebhook] = useState("");
  const [secret, setSecret] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [busyAction, setBusyAction] = useState<"save" | "test" | "disconnect" | "">("");
  const [error, setError] = useState("");

  const desktopDingTalk = typeof window !== "undefined" ? window.desktopShell?.dingtalk : undefined;

  async function saveConfiguration(testAfterSave: boolean) {
    if (!desktopDingTalk) {
      setError("请在 AUREVIA Opening Intelligence 桌面 APP 中完成钉钉配置。");
      return;
    }
    const action = testAfterSave ? "test" : "save";
    setBusyAction(action);
    setError("");
    try {
      if (webhook.trim() || secret.trim() || clearSecret || !status.configured) {
        const saved = await desktopDingTalk.save({ webhook, secret, clearSecret });
        onStatusChange(saved);
      }
      if (testAfterSave) {
        const tested = await desktopDingTalk.test();
        onStatusChange(tested);
        showToast(tested.message || "测试消息已发送到钉钉群");
      } else {
        showToast("钉钉机器人配置已安全保存");
      }
      setWebhook("");
      setSecret("");
      setClearSecret(false);
      onClose();
    } catch (caught) {
      setError(cleanDesktopError(caught instanceof Error ? caught.message : "钉钉配置失败，请重试。"));
    } finally {
      setBusyAction("");
    }
  }

  async function disconnect() {
    if (!desktopDingTalk || !window.confirm("确定断开本机保存的钉钉机器人连接吗？")) return;
    setBusyAction("disconnect");
    setError("");
    try {
      const next = await desktopDingTalk.disconnect();
      onStatusChange(next);
      showToast("本机钉钉配置已移除");
      onClose();
    } catch (caught) {
      setError(cleanDesktopError(caught instanceof Error ? caught.message : "无法移除钉钉配置。"));
    } finally {
      setBusyAction("");
    }
  }

  return <div className="dingtalk-settings-modal">
    <button className="dingtalk-settings-scrim" aria-label="关闭钉钉配置" onClick={onClose} />
    <section role="dialog" aria-modal="true" aria-labelledby="dingtalk-settings-title">
      <header><div><span><Icon name="send" /></span><div><small>DingTalk integration</small><h2 id="dingtalk-settings-title">配置钉钉群机器人</h2></div></div><button onClick={onClose} aria-label="关闭"><Icon name="close" /></button></header>
      <div className={`dingtalk-current-status ${status.connected ? "connected" : ""}`}><i /><div><strong>{status.connected ? "已连接到钉钉群" : status.configured ? "配置已保存，等待测试" : "尚未配置"}</strong><span>{status.tokenHint ? `${status.tokenHint} · ${status.signed ? "已启用加签" : "未启用加签"}` : "配置只保存在本机安全存储中，不会发送给页面或 Agent。"}</span></div></div>
      {!desktopDingTalk && <p className="dingtalk-desktop-notice">浏览器预览只能读取环境变量状态。请启动桌面 APP 后再配置机器人。</p>}
      <label className="dingtalk-config-field"><span>机器人 Webhook / access_token <b>必填</b></span><input type="password" value={webhook} onChange={(event) => setWebhook(event.target.value)} autoComplete="new-password" disabled={!desktopDingTalk || Boolean(busyAction)} placeholder={status.configured ? `已保存 ${status.tokenHint}；留空保持不变` : "粘贴完整 Webhook 地址或 access_token"} /><small>在目标钉钉群的「机器人管理」中添加自定义机器人后获取。</small></label>
      <label className="dingtalk-config-field"><span>加签密钥 <em>可选</em></span><input type="password" value={secret} onChange={(event) => { setSecret(event.target.value); setClearSecret(false); }} autoComplete="new-password" disabled={!desktopDingTalk || Boolean(busyAction)} placeholder={status.signed ? "已保存 SEC…；留空保持不变" : "SEC 开头的加签密钥"} /><small>推荐启用加签；如机器人使用关键词安全模式，请确保关键词包含 “AUREVIA”。</small></label>
      {status.signed && <label className="dingtalk-clear-secret"><input type="checkbox" checked={clearSecret} onChange={(event) => { setClearSecret(event.target.checked); if (event.target.checked) setSecret(""); }} disabled={Boolean(busyAction)} />移除已保存的加签密钥</label>}
      {error && <div className="dingtalk-config-error"><span>!</span>{error}</div>}
      <div className="dingtalk-test-note"><Icon name="bell" /><p><strong>测试会真实发送消息</strong><span>点击“保存并测试”后，目标群将收到一条 AUREVIA Opening Intelligence 连接测试消息。</span></p></div>
      <footer><div>{status.configured && status.source !== "environment" && <button className="disconnect" disabled={Boolean(busyAction)} onClick={() => void disconnect()}>{busyAction === "disconnect" ? "正在断开…" : "断开连接"}</button>}</div><button className="secondary" disabled={!desktopDingTalk || Boolean(busyAction)} onClick={() => void saveConfiguration(false)}>{busyAction === "save" ? "保存中…" : "仅保存"}</button><button className="primary" disabled={!desktopDingTalk || Boolean(busyAction)} onClick={() => void saveConfiguration(true)}>{busyAction === "test" ? "正在发送…" : "保存并测试"}</button></footer>
    </section>
  </div>;
}

function AgentPanel({ connection, activeView, selectedProject, mode, onModeChange, request, clearRequest, onResizeStart, onResizeKeyDown, width, dingTalk, openDingTalkSettings, onDingTalkStatusChange, showToast }: {
  connection: Connection;
  activeView: View;
  selectedProject: HotelProject;
  mode: AgentDisplayMode;
  onModeChange: (mode: AgentDisplayMode) => void;
  request: AgentRequest | null;
  clearRequest: () => void;
  onResizeStart: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onResizeKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  width: number;
  dingTalk: DingTalkConnection;
  openDingTalkSettings: () => void;
  onDingTalkStatusChange: (status: DesktopDingTalkStatus) => void;
  showToast: (message: string) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [sharingMessageId, setSharingMessageId] = useState("");
  const [exportMessage, setExportMessage] = useState<ChatMessage | null>(null);
  const [exportingFormat, setExportingFormat] = useState<AgentExportFormat | "">("");
  const [agentRun, setAgentRun] = useState<AgentRun | null>(null);
  const hasProjectContext = activeView === "projects" || activeView === "products" || activeView === "checklist";
  const contextKey = hasProjectContext ? `${activeView}:${selectedProject.id}` : activeView;
  const visibleRun = agentRun?.contextKey === contextKey ? agentRun : null;
  const quickActions = visibleRun?.actions.length ? visibleRun.actions : defaultAgentActions(activeView, hasProjectContext ? selectedProject : undefined);
  const contextLabel = hasProjectContext ? selectedProject.name : viewMeta[activeView].title;
  const intro = hasProjectContext
    ? `已锁定 ${selectedProject.name}（${selectedProject.innCode}）。我可以结合项目进度、产品部署、检查清单和开业标准进行分析。`
    : activeView === "data"
      ? "我可以检查多数据源之间的空值、冲突与过期记录，并给出建议修复顺序。"
      : activeView === "agent"
        ? "选择一个工作流开始。我会展示本次读取的数据资源、执行步骤和需要人工确认的动作。"
        : "我是开业就绪智能体。你可以直接提问，或运行下方工作流；我会按需读取授权资源并给出可审阅建议。";

  async function askAgent(suggested?: string) {
    const question = (suggested ?? draft).trim();
    if (!question || asking) return;
    if (!connection.connected) {
      setError(connection.loading ? "正在连接 Qoder Agent，请稍候。" : "Qoder Agent 尚未连接；请完成本机 Qoder 登录或配置 PAT。");
      return;
    }

    const id = Date.now();
    const userMessage: ChatMessage = { id: `user-${id}`, role: "user", content: question };
    const conversation = [...messages, userMessage].slice(-6).map((message) => `${message.role === "user" ? "用户" : "Agent"}：${message.content}`).join("\n");
    setMessages((current) => [...current, userMessage]);
    setDraft("");
    setError("");
    setAgentRun(null);
    setAsking(true);
    clearRequest();

    const prompt = [
      "你是 AUREVIA 大中华区新开业团队的开业就绪智能体。本页面所有酒店、人员和项目数据均为合成 Demo。",
      `用户当前所在界面：${viewMeta[activeView].title}`,
      hasProjectContext ? `当前锁定项目：${selectedProject.name}（${selectedProject.innCode}），目标开业 ${selectedProject.openingDateLabel}` : "当前任务范围：开业项目组合",
      `最近对话：\n${conversation}`,
      `当前问题：${question}`,
      "本地宿主会按问题附加已授权的项目、产品、检查清单、数据源或知识资源。请先给明确结论，再给不超过 5 条行动建议；区分已确认事实、Agent 推断和需要人工确认的动作。不要讨论软件开发，不要声称已修改源系统、开业日期、风险状态或发送消息。",
    ].join("\n\n");

    try {
      let resultText = "";
      let eventText = "";
      let streamError = "";
      await runDesktopAgent({
        prompt,
        question,
        agentContext: {
          activeView,
          projectId: hasProjectContext ? selectedProject.id : undefined,
        },
      }, (message) => {
        if (message.type === "agent_context") {
          setAgentRun({
            contextKey,
            resources: message.resources ?? [],
            workflow: message.workflow ?? [],
            actions: message.actions ?? [],
          });
        }
        if (message.type === "agent_event" && message.event === "message.delta") {
          const text = extractText(asRecord(message.data).text);
          if (text) eventText += text;
        }
        if (message.type === "result") {
          if (message.isError) streamError = cleanServiceError(message.errors?.filter(Boolean).join("；") || "Agent 运行失败");
          else resultText = message.result?.trim() || "";
        }
        if (message.type === "error") streamError = cleanServiceError(message.error || "Agent 运行失败");
      });

      if (streamError) throw new Error(streamError);
      const answer = cleanAgentAnswer(resultText || eventText);
      if (!answer) throw new Error("Agent 没有返回可显示的内容。");
      setAgentRun((current) => current ? { ...current, workflow: current.workflow.map((step) => ({ ...step, status: "done" as const })) } : current);
      setMessages((current) => [...current, { id: `assistant-${id}`, role: "assistant", content: answer }]);
    } catch (caught) {
      setError(cleanServiceError(caught instanceof Error ? caught.message : "Agent 暂时不可用。"));
    } finally {
      setAsking(false);
    }
  }

  async function exportAgentMessage(format: AgentExportFormat) {
    if (!exportMessage || exportingFormat) return;
    const payload = {
      format,
      title: `${contextLabel} · 开业就绪智能体分析`,
      context: contextLabel,
      generatedAt: new Date().toISOString(),
      markdown: exportMessage.content,
    };
    setExportingFormat(format);
    setError("");
    try {
      if (window.desktopShell?.documents) {
        const result = await window.desktopShell.documents.export(payload);
        showToast(result.message);
        setExportMessage(null);
        return;
      }
      if (format === "pdf") {
        await openBrowserPrintView(payload);
        showToast("已打开 PDF 保存窗口");
        setExportMessage(null);
        return;
      }
      const response = await fetch("/api/agent/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(failure.error || "Agent 输出导出失败。");
      }
      const blob = await response.blob();
      triggerBrowserDownload(blob, agentExportDownloadName(contextLabel, format));
      showToast(format === "docx" ? "Agent 输出已下载为 Word 文档" : "Agent 输出已下载为 Markdown");
      setExportMessage(null);
    } catch (caught) {
      setError(cleanDesktopError(caught instanceof Error ? caught.message : "Agent 输出导出失败。"));
    } finally {
      setExportingFormat("");
    }
  }

  async function sendMessageToDingTalk(message: ChatMessage) {
    if (sharingMessageId) return;
    if (!dingTalk.configured) {
      openDingTalkSettings();
      showToast("请先在智能体中心配置钉钉群机器人");
      return;
    }
    setSharingMessageId(message.id);
    setError("");
    try {
      const outgoing = { title: `AUREVIA Opening Intelligence · ${contextLabel}`, markdown: message.content };
      let payload: { error?: string; message?: string };
      if (window.desktopShell?.dingtalk) {
        payload = await window.desktopShell.dingtalk.send(outgoing);
        onDingTalkStatusChange(await window.desktopShell.dingtalk.getStatus());
      } else {
        const response = await fetch("/api/dingtalk/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(outgoing),
        });
        payload = await response.json().catch(() => ({})) as { error?: string; message?: string };
        if (!response.ok) throw new Error(payload.error || "钉钉发送失败，请检查机器人配置。");
      }
      showToast(payload.message || "Agent 输出已发送到钉钉群");
    } catch (caught) {
      setError(cleanDesktopError(caught instanceof Error ? caught.message : "钉钉发送失败，请稍后重试。"));
    } finally {
      setSharingMessageId("");
    }
  }

  if (mode === "collapsed") {
    return <aside className="agent-panel collapsed" aria-label="开业智能体（已收起）"><button onClick={() => onModeChange("docked")} aria-label="以窄栏方式展开开业智能体"><span className="agent-avatar">A</span><i className={connection.connected ? "online" : ""} /><strong>开业智能体</strong><Icon name="arrow" /></button></aside>;
  }

  return <aside className={`agent-panel ${mode}`} aria-label={`开业就绪智能体（${mode === "workspace" ? "全工作区" : "窄栏"}）`}>
    {mode === "docked" && <button className="agent-resize-handle" onPointerDown={onResizeStart} onKeyDown={onResizeKeyDown} aria-label={`调整 Agent 栏宽度，当前 ${width} 像素`} title="拖动改变宽度；方向键可微调"><span /></button>}
    <header className="agent-panel-header">
      <div className="agent-title"><span className="agent-avatar">A</span><div><strong>开业智能体</strong><small><i className={connection.connected ? "online" : ""} />{connection.loading ? "连接中" : connection.connected ? "Qoder Agent 已就绪" : "演示数据模式"}</small></div></div>
      <div className="agent-mode-switch" role="group" aria-label="Agent 显示方式">
        <button onClick={() => onModeChange("collapsed")} aria-label="收起 Agent" title="收起"><i className="mode-collapsed" /></button>
        <button className={mode === "docked" ? "active" : ""} onClick={() => onModeChange("docked")} aria-label="切换为窄栏" aria-pressed={mode === "docked"} title="窄栏"><i className="mode-docked" /></button>
        <button className={mode === "workspace" ? "active" : ""} onClick={() => onModeChange("workspace")} aria-label="切换为全工作区" aria-pressed={mode === "workspace"} title="全工作区"><i className="mode-workspace" /></button>
      </div>
    </header>

    <div className="agent-workspace-body">
      <div className="agent-workspace-rail">
        <div className="agent-context-bar"><span><Icon name={hasProjectContext ? "projects" : activeView === "data" ? "data" : "overview"} /></span><div><small>当前上下文</small><strong>{contextLabel}</strong>{hasProjectContext && <p>{selectedProject.stage} · D-{selectedProject.daysToOpen} · {selectedProject.risk}风险</p>}</div></div>

        {request && <section className="pending-agent-request"><button className="dismiss-request" onClick={clearRequest} aria-label="关闭待运行工作流"><Icon name="close" /></button><span><Icon name="spark" /></span><div><small>已准备工作流</small><strong>{request.label}</strong><p>{request.prompt}</p><button disabled={asking} onClick={() => void askAgent(request.prompt)}>{asking ? "运行中…" : "确认并运行"} <Icon name="arrow" /></button></div></section>}

        <section className={`agent-run-card ${asking ? "running" : visibleRun ? "complete" : "idle"}`}>
          <header><div><span><Icon name="agent" /></span><strong>本次运行</strong></div><small><i />{asking ? "正在执行" : visibleRun ? "运行完成" : "等待任务"}</small></header>
          {!visibleRun && <p>运行工作流后，这里会显示本次调用的数据资源与执行步骤。</p>}
          {visibleRun && <><div className="run-resources"><small>本次调用</small><div>{visibleRun.resources.map((resource) => <span key={resource.id} title={resource.description}><Icon name={resource.id === "products" ? "products" : resource.id === "checklist" ? "checklist" : "data"} />{resource.shortName}<b>{resource.recordCount}</b></span>)}</div></div><ol className="run-steps">{visibleRun.workflow.map((step) => <li key={step.id} className={step.status}><i>{step.status === "done" ? "✓" : ""}</i><span><strong>{step.label}</strong><small>{step.detail}</small></span></li>)}</ol></>}
        </section>
      </div>

      <div className="agent-conversation">
        <div className="agent-thread" aria-live="polite">
          <div className="chat-message assistant"><span>A</span><div className="message-stack"><div className="message-content"><p>{intro}</p></div></div></div>
          {messages.map((message) => <div className={`chat-message ${message.role}`} key={message.id}><span>{message.role === "user" ? "你" : "A"}</span><div className="message-stack">{message.role === "assistant" ? <div className="message-content"><MarkdownContent content={message.content} /></div> : <p className="message-content plain-message">{message.content}</p>}{message.role === "assistant" && <div className="message-actions"><button onClick={() => setExportMessage(message)}><Icon name="download" />下载</button><button disabled={sharingMessageId === message.id} onClick={() => void sendMessageToDingTalk(message)}><Icon name="send" />{sharingMessageId === message.id ? "发送中…" : dingTalk.configured ? "发钉钉" : "配置钉钉"}</button></div>}</div></div>)}
          {asking && <div className="chat-message assistant loading"><span>A</span><p><i /><i /><i /> 正在读取数据并形成建议…</p></div>}
          {error && <div className="agent-error"><span>!</span><p>{error}</p></div>}
        </div>

        <div className="agent-quick-actions"><small>快捷工作流</small><div>{quickActions.slice(0, 3).map((action) => <button key={action.id} disabled={asking} onClick={() => void askAgent(action.prompt)}><span>{action.label}</span><Icon name="arrow" /></button>)}</div></div>

        <div className="agent-composer">
          <textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void askAgent(); } }} disabled={asking} placeholder={hasProjectContext ? "围绕当前项目提问…" : "询问项目风险、产品部署或数据…"} aria-label="向开业智能体提问" />
          <div><button aria-label="添加资料">＋</button><span>Enter 发送 · Shift + Enter 换行</span><button className="send-button" onClick={() => void askAgent()} disabled={asking || !draft.trim()} aria-label="发送">↗</button></div>
        </div>
      </div>
    </div>
    <footer className="agent-panel-footer"><i /> Agent 建议仅供团队审阅，关键业务动作需人工确认</footer>
    <AgentExportDialog
      open={Boolean(exportMessage)}
      busyFormat={exportingFormat}
      desktop={Boolean(typeof window !== "undefined" && window.desktopShell?.documents)}
      onClose={() => { if (!exportingFormat) setExportMessage(null); }}
      onExport={(format) => void exportAgentMessage(format)}
    />
  </aside>;
}

function AgentExportDialog({ open, busyFormat, desktop, onClose, onExport }: {
  open: boolean;
  busyFormat: AgentExportFormat | "";
  desktop: boolean;
  onClose: () => void;
  onExport: (format: AgentExportFormat) => void;
}) {
  if (!open) return null;
  const formats: { id: AgentExportFormat; badge: string; title: string; extension: string; detail: string }[] = [
    { id: "md", badge: "MD", title: "Markdown", extension: ".md", detail: "保留原始结构，适合继续编辑或归档。" },
    { id: "docx", badge: "W", title: "Word 文档", extension: ".docx", detail: "可编辑，保留标题、列表、引用和表格。" },
    { id: "pdf", badge: "PDF", title: "PDF 文档", extension: ".pdf", detail: "固定版式，适合会议展示和直接分享。" },
  ];
  return <div className="agent-export-modal">
    <button className="agent-export-scrim" aria-label="关闭下载格式选择" onClick={onClose} />
    <section role="dialog" aria-modal="true" aria-labelledby="agent-export-title">
      <header><div><span><Icon name="download" /></span><div><small>Export agent output</small><h2 id="agent-export-title">选择下载格式</h2></div></div><button disabled={Boolean(busyFormat)} onClick={onClose} aria-label="关闭"><Icon name="close" /></button></header>
      <p className="agent-export-intro">同一份 Agent 输出可直接转换为以下格式，标题层级和表格会自动适配文档版式。</p>
      <div className="agent-export-formats">{formats.map((format) => <button key={format.id} disabled={Boolean(busyFormat)} onClick={() => onExport(format.id)}>
        <span className={`export-format-badge format-${format.id}`}>{format.badge}</span>
        <div><strong>{busyFormat === format.id ? "正在生成…" : format.title}<small>{format.extension}</small></strong><p>{format.detail}</p></div>
        <Icon name="arrow" />
      </button>)}</div>
      <footer><Icon name="checklist" /><span>{desktop ? "桌面 APP 会让你选择保存位置。" : "浏览器中的 PDF 会打开系统打印窗口，请选择“存储为 PDF”。"}</span></footer>
    </section>
  </div>;
}

async function openBrowserPrintView(payload: { title: string; context: string; generatedAt: string; markdown: string }) {
  const printWindow = window.open("", "_blank", "popup,width=960,height=1100");
  if (!printWindow) throw new Error("浏览器阻止了 PDF 窗口，请允许弹出窗口后重试。");
  printWindow.document.open();
  printWindow.document.write("<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><title>正在生成 PDF</title><body style=\"font-family:Arial,sans-serif;padding:40px;color:#243943\">正在准备 PDF 版式…</body></html>");
  printWindow.document.close();
  try {
    const response = await fetch("/api/agent/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, format: "html" }),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(failure.error || "无法生成 PDF 打印页面。");
    }
    const html = await response.text();
    printWindow.addEventListener("load", () => {
      window.setTimeout(() => { printWindow.focus(); printWindow.print(); }, 120);
    }, { once: true });
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  } catch (error) {
    printWindow.close();
    throw error;
  }
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function agentExportDownloadName(context: string, format: "md" | "docx") {
  const safeContext = context.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 64) || "Opening-Readiness";
  return `AUREVIA-${safeContext}-Agent-输出.${format}`;
}

function MarkdownContent({ content }: { content: string }) {
  return <ReactMarkdown
    remarkPlugins={[remarkGfm]}
    components={{
      a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
      table: ({ children }) => <div className="markdown-table-wrap"><table>{children}</table></div>,
    }}
  >{content}</ReactMarkdown>;
}

function defaultAgentActions(view: View, project?: HotelProject): AgentAction[] {
  if (view === "products") return [
    { id: "product-gaps", label: "检查部署缺口", prompt: `检查${project?.name ?? "当前项目"}的技术产品部署缺口，按阻塞程度排序。` },
    { id: "product-deps", label: "分析前置依赖", prompt: `分析${project?.name ?? "当前项目"}未上线产品的前置依赖和最晚确认时间。` },
    { id: "product-owner", label: "生成责任清单", prompt: `把${project?.name ?? "当前项目"}待推进产品整理为责任人、下一步和目标日期。` },
  ];
  if (view === "checklist") return [
    { id: "blockers", label: "检查阻塞项", prompt: `检查${project?.name ?? "当前项目"}未完成的阻塞项，并给出关闭顺序。` },
    { id: "evidence", label: "核对验收证据", prompt: `列出${project?.name ?? "当前项目"}待完成检查项所需证据和责任人。` },
    { id: "brief", label: "生成就绪简报", prompt: `生成${project?.name ?? "当前项目"}的开业就绪简报。` },
  ];
  if (view === "projects") return [
    { id: "risk", label: "分析当前风险", prompt: `分析${project?.name ?? "当前项目"}的风险，给出行动顺序。` },
    { id: "weekly", label: "生成项目周报", prompt: `为${project?.name ?? "当前项目"}生成本周项目周报。` },
    { id: "milestone", label: "检查里程碑", prompt: `检查${project?.name ?? "当前项目"}下一里程碑是否具备按时完成条件。` },
  ];
  if (view === "data") return [
    { id: "quality", label: "运行质量复核", prompt: agentWorkflows[3].prompt },
    { id: "conflicts", label: "检查数据冲突", prompt: "检查 Pipeline、Tracking 与产品库之间的日期、负责人和状态冲突。" },
    { id: "fix", label: "生成修复顺序", prompt: "按业务影响生成数据质量问题的建议修复顺序。" },
  ];
  if (view === "agent") return agentWorkflows.slice(0, 3).map((workflow) => ({ id: workflow.id, label: workflow.name, prompt: workflow.prompt }));
  return [
    { id: "portfolio-risk", label: "今日风险巡检", prompt: agentWorkflows[0].prompt },
    { id: "opening-30", label: "30 天内开业", prompt: "汇总未来 30 天内开业的酒店，按风险和未完成阻塞项排序。" },
    { id: "management", label: "管理层简报", prompt: "生成今日开业组合管理层简报：总体健康度、重点风险、需决策事项和建议行动。" },
  ];
}

async function runDesktopAgent(payload: DesktopAgentPayload, onMessage: (message: DesktopAgentMessage) => void) {
  const agent = window.desktopShell?.agent;
  if (!agent) throw new Error("请通过 Electron 桌面版运行实时 Agent。");

  let requestId = "";
  const pending: DesktopAgentMessage[] = [];
  let finish = () => {};
  const terminal = new Promise<void>((resolve) => { finish = resolve; });
  const handle = (message: DesktopAgentMessage) => {
    onMessage(message);
    if (message.type === "result" || message.type === "error") finish();
  };
  const unsubscribe = agent.onEvent((message) => {
    if (!requestId) {
      pending.push(message);
      return;
    }
    if (message.requestId === requestId) handle(message);
  });

  try {
    requestId = (await agent.run(payload)).requestId;
    for (const message of pending) {
      if (message.requestId === requestId) handle(message);
    }
    await terminal;
  } finally {
    unsubscribe();
  }
}

function cleanDesktopError(message: string) {
  return message
    .replace(/^Error invoking remote method '[^']+': Error: /, "")
    .replace(/^Error: /, "")
    .trim();
}

function cleanServiceError(message: string) {
  return message
    .replaceAll("Qoder Agent SDK", "Qoder Agent");
}

function cleanAgentAnswer(message: string) {
  return message
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function extractText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((item) => {
    if (typeof item === "string") return item;
    if (!item || typeof item !== "object") return "";
    const block = item as Record<string, unknown>;
    return typeof block.text === "string" ? block.text : extractText(block.content);
  }).join("");
}
