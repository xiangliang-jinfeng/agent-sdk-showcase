"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { InstallAppButton } from "./install-app-button";
import {
  demoKnowledgeDocuments,
  knowledgeCategories,
} from "../lib/demo-knowledge";
import {
  businessSkills,
  businessWorkItems,
  customerProfiles,
  getBusinessSkill,
  getCustomer,
  type BusinessWorkItem,
} from "../lib/demo-business";
import type {
  AgentAction,
  AgentResourceSummary,
  AgentWorkflowStep,
} from "../lib/agent/resources";
import {
  getAgentResources,
  getAgentStatus,
  runAgent,
  type AgentMessage,
} from "./agent-client";

type View = "home" | "work" | "agent" | "customers" | "resources";
type AgentSdkConnection = {
  loading: boolean;
  configured: boolean;
  connected: boolean;
  message: string;
  runtimeLabel?: string;
  sdkVersion?: string;
  authMode?: string;
  workerReady?: boolean;
  workerCheckLatencyMs?: number;
};
type BusinessChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};
type AgentRun = {
  contextKey: string;
  question: string;
  status: "running" | "completed" | "cancelled" | "failed";
  resources: AgentResourceSummary[];
  workflow: AgentWorkflowStep[];
  actions: AgentAction[];
  sessionId?: string;
  sdkStages: string[];
  logs: AgentRunLog[];
  resultText?: string;
  durationMs?: number;
  turns?: number;
  credits?: number;
  model?: string;
};

type AgentRunLog = {
  id: string;
  label: string;
  detail: string;
  tone: "neutral" | "running" | "success" | "error";
  time: string;
};

type WorkspaceTarget =
  | { kind: "view"; view: View }
  | { kind: "business"; id: string }
  | { kind: "customer"; id: string }
  | { kind: "knowledge"; id: string }
  | { kind: "skill"; id: string };

type GlobalSearchResult = {
  id: string;
  icon: string;
  kindLabel: string;
  label: string;
  description: string;
  searchText: string;
  target: WorkspaceTarget;
};

type WorkspaceNotification = {
  id: string;
  title: string;
  detail: string;
  time: string;
  tone: "urgent" | "warning" | "info";
  target: WorkspaceTarget;
};

type NavIconName = "home" | "work" | "agent" | "customers" | "resources";

const navItems: { id: View; label: string; icon: NavIconName }[] = [
  { id: "home", label: "工作中心", icon: "home" },
  { id: "work", label: "业务中心", icon: "work" },
  { id: "customers", label: "宾客管理", icon: "customers" },
  { id: "resources", label: "知识中心", icon: "resources" },
  { id: "agent", label: "Agent 中心", icon: "agent" },
];

const prioritizedBusinessItems = ["arrival-chen", "transfer-miller", "recovery-sato", "journey-li", "shift-handover"]
  .map((businessId) => businessWorkItems.find((item) => item.id === businessId))
  .filter((item): item is BusinessWorkItem => Boolean(item));

const coreBusinessSkillIds: string[] = ["vip-arrival", "personal-journey", "transfer-coordinator", "service-recovery", "operations-brief"];

const globalSearchCatalog: GlobalSearchResult[] = [
  ...navItems.map((item) => ({
    id: `view-${item.id}`,
    icon: "页",
    kindLabel: "页面",
    label: item.label,
    description: item.id === "home" ? "今日重点与当值待办" : item.id === "work" ? "业务背景、成果与人工确认" : item.id === "customers" ? "宾客档案与服务旅程" : item.id === "resources" ? "酒店制度与运营资料" : "Agent 能力、数据与技能",
    searchText: `${item.label} 导航 页面`,
    target: { kind: "view" as const, view: item.id },
  })),
  ...businessWorkItems.map((item) => ({
    id: `business-${item.id}`,
    icon: "业",
    kindLabel: "业务",
    label: item.title,
    description: `${item.priority} · ${item.due} · ${item.owner}`,
    searchText: [item.title, item.subtitle, item.type, item.status, item.owner, item.brief, ...item.checkpoints].join(" "),
    target: { kind: "business" as const, id: item.id },
  })),
  ...customerProfiles.map((customer) => ({
    id: `customer-${customer.id}`,
    icon: "宾",
    kindLabel: "宾客",
    label: customer.name,
    description: `${customer.englishName} · ${customer.tier} · ${customer.eta}`,
    searchText: [customer.name, customer.englishName, customer.tier, customer.hotel, customer.eta, ...customer.requests].join(" "),
    target: { kind: "customer" as const, id: customer.id },
  })),
  ...demoKnowledgeDocuments.map((document) => ({
    id: `knowledge-${document.id}`,
    icon: "知",
    kindLabel: "知识",
    label: document.title,
    description: `${document.category} · ${document.version} · ${document.owner}`,
    searchText: [document.title, document.category, document.owner, document.summary, ...document.keywords].join(" "),
    target: { kind: "knowledge" as const, id: document.id },
  })),
  ...businessSkills.map((skill) => ({
    id: `skill-${skill.id}`,
    icon: "技",
    kindLabel: "技能",
    label: skill.name,
    description: `${skill.category} · ${skill.outputs.slice(0, 2).join("、")}`,
    searchText: [skill.name, skill.category, skill.summary, skill.trigger, ...skill.inputs, ...skill.outputs].join(" "),
    target: { kind: "skill" as const, id: skill.id },
  })),
];

const workspaceNotifications: WorkspaceNotification[] = [
  {
    id: "arrival-deadline",
    title: "陈婉宁抵店准备即将到期",
    detail: "欢迎卡、房态与会员礼遇需要在 12:00 前完成确认。",
    time: "5 分钟前",
    tone: "urgent",
    target: { kind: "business", id: "arrival-chen" },
  },
  {
    id: "flight-changed",
    title: "接机航班提前 35 分钟",
    detail: "请重新确认车辆、司机到达时间与接机牌信息。",
    time: "12 分钟前",
    tone: "warning",
    target: { kind: "business", id: "transfer-miller" },
  },
  {
    id: "recovery-followup",
    title: "换房后回访等待处理",
    detail: "佐藤美咲女士的服务补救回访需在 15:00 前完成。",
    time: "30 分钟前",
    tone: "warning",
    target: { kind: "business", id: "recovery-sato" },
  },
  {
    id: "knowledge-update",
    title: "智能助手使用规范已更新",
    detail: "宾客信息最小权限与人工确认章节已更新至 v1.3。",
    time: "今天 08:10",
    tone: "info",
    target: { kind: "knowledge", id: "ai-data-handling" },
  },
];

function NavigationIcon({ name }: { name: NavIconName }) {
  const partCount = name === "work" ? 4 : name === "resources" || name === "agent" ? 3 : 2;
  return (
    <span className={`nav-icon nav-icon-${name}`} aria-hidden="true">
      {Array.from({ length: partCount }, (_, index) => <i key={index} />)}
    </span>
  );
}

export default function Home() {
  const [view, setView] = useState<View>("home");
  const [mobileNav, setMobileNav] = useState(false);
  const [assistantCollapsed, setAssistantCollapsed] = useState(false);
  const [selectedBusinessId, setSelectedBusinessId] = useState("arrival-chen");
  const [focusedCustomerId, setFocusedCustomerId] = useState("");
  const [focusedDocumentId, setFocusedDocumentId] = useState("");
  const [focusedSkillId, setFocusedSkillId] = useState("");
  const [targetRevision, setTargetRevision] = useState(0);
  const [topPanel, setTopPanel] = useState<"search" | "notifications" | null>(null);
  const [globalSearch, setGlobalSearch] = useState("");
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(["knowledge-update"]);
  const [connection, setConnection] = useState<AgentSdkConnection>({ loading: true, configured: false, connected: false, message: "正在检测智能服务…" });
  const searchInputRef = useRef<HTMLInputElement>(null);

  const title = useMemo(() => navItems.find((item) => item.id === view)?.label ?? "工作中心", [view]);
  const unreadNotificationCount = workspaceNotifications.filter((item) => !readNotificationIds.includes(item.id)).length;
  const searchResults = useMemo(() => {
    const term = globalSearch.trim().toLocaleLowerCase("zh-CN");
    if (!term) {
      const suggestedIds = new Set([
        ...navItems.map((item) => `view-${item.id}`),
        ...prioritizedBusinessItems.slice(0, 3).map((item) => `business-${item.id}`),
      ]);
      return globalSearchCatalog.filter((item) => suggestedIds.has(item.id));
    }
    return globalSearchCatalog
      .map((item) => {
        const label = item.label.toLocaleLowerCase("zh-CN");
        const haystack = `${item.label} ${item.searchText}`.toLocaleLowerCase("zh-CN");
        const score = label === term ? 4 : label.startsWith(term) ? 3 : label.includes(term) ? 2 : haystack.includes(term) ? 1 : 0;
        return { item, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label, "zh-CN"))
      .slice(0, 12)
      .map((entry) => entry.item);
  }, [globalSearch]);

  useEffect(() => {
    if (!("desktopShell" in window)) return;
    document.documentElement.classList.add("desktop-shell");
    return () => document.documentElement.classList.remove("desktop-shell");
  }, []);

  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "k") {
        event.preventDefault();
        setGlobalSearch("");
        setTopPanel("search");
      }
      if (event.key === "Escape") setTopPanel(null);
    };
    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  }, []);

  useEffect(() => {
    if (topPanel !== "search") return;
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [topPanel]);

  useEffect(() => {
    let active = true;
    void getAgentStatus()
      .then((payload) => {
        if (active) setConnection({
          loading: false,
          configured: Boolean(payload.configured),
          connected: Boolean(payload.connected),
          message: payload.connected ? "Agent SDK 已就绪" : whiteLabelError(payload.message ?? "智能服务暂不可用"),
          runtimeLabel: payload.runtimeLabel,
          sdkVersion: payload.sdkVersion,
          authMode: payload.authMode,
          workerReady: payload.workerReady,
          workerCheckLatencyMs: payload.workerCheckLatencyMs,
        });
      })
      .catch(() => active && setConnection({ loading: false, configured: false, connected: false, message: "无法检测智能服务" }));
    return () => { active = false; };
  }, []);

  function navigate(next: View) {
    setView(next);
    setAssistantCollapsed(next === "customers");
    setMobileNav(false);
    setTopPanel(null);
    setGlobalSearch("");
    window.scrollTo(0, 0);
  }

  function openBusiness(businessId: string) {
    setSelectedBusinessId(businessId);
    navigate("work");
  }

  function openTarget(target: WorkspaceTarget) {
    setTargetRevision((current) => current + 1);
    if (target.kind === "view") {
      navigate(target.view);
      return;
    }
    if (target.kind === "business") {
      openBusiness(target.id);
      return;
    }
    if (target.kind === "customer") {
      setFocusedCustomerId(target.id);
      navigate("customers");
      return;
    }
    if (target.kind === "knowledge") {
      setFocusedDocumentId(target.id);
      navigate("resources");
      return;
    }
    setFocusedSkillId(target.id);
    navigate("agent");
  }

  function openNotification(notification: WorkspaceNotification) {
    setReadNotificationIds((current) => current.includes(notification.id) ? current : [...current, notification.id]);
    openTarget(notification.target);
  }

  function toggleSearch() {
    setGlobalSearch("");
    setTopPanel((current) => current === "search" ? null : "search");
  }

  function toggleNotifications() {
    setTopPanel((current) => current === "notifications" ? null : "notifications");
  }

  return (
    <div className={`app-shell view-${view} ${assistantCollapsed ? "assistant-is-collapsed" : ""}`}>
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-block">
            <span className="hotel-brand-wordmark">HOTEL <b>GROUP</b></span>
          </div>
          <div className="brand-suite">
            <span className="brand-suite-name">AI Workspace</span>
          </div>
        </div>
        <nav className="primary-nav" aria-label="主导航">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={view === item.id ? "nav-item active" : "nav-item"}
              onClick={() => navigate(item.id)}
            >
              <NavigationIcon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <InstallAppButton />
          <button className="nav-item"><span className="nav-icon nav-icon-help" aria-hidden="true">?</span><span>帮助与反馈</span></button>
          <div className="profile-card">
            <div className="avatar">林</div>
            <div><strong>林嘉怡</strong><span>上海示范酒店</span><small>当值经理 · 早班</small></div>
            <button aria-label="个人设置">•••</button>
          </div>
        </div>
      </aside>

      <main className="main-shell">
        <header className="topbar">
          <button className="mobile-menu" onClick={() => setMobileNav(!mobileNav)} aria-label="打开导航">☰</button>
          <div>
            <div className="eyebrow">上海示范酒店 · 早班当值</div>
            <h1>{title}</h1>
          </div>
          <div className="top-actions">
            <button className={`icon-button search-button ${topPanel === "search" ? "active" : ""}`} onClick={toggleSearch} aria-label="全局搜索" aria-expanded={topPanel === "search"} aria-controls="global-search-panel"><span aria-hidden="true" /></button>
            <button className={`icon-button notification ${topPanel === "notifications" ? "active" : ""}`} onClick={toggleNotifications} aria-label={`通知，${unreadNotificationCount} 条未读`} aria-expanded={topPanel === "notifications"} aria-controls="notification-panel"><span className="notification-icon" aria-hidden="true" />{unreadNotificationCount > 0 && <i>{unreadNotificationCount}</i>}</button>
          </div>
        </header>

        {topPanel && <button className="top-panel-backdrop-v11" aria-label="关闭弹层" onClick={() => setTopPanel(null)} />}
        {topPanel === "search" && <section id="global-search-panel" className="top-panel-v11 global-search-v11" role="dialog" aria-modal="true" aria-label="全局搜索">
          <header className="global-search-input-v11">
            <span aria-hidden="true" />
            <input ref={searchInputRef} value={globalSearch} onChange={(event) => setGlobalSearch(event.target.value)} placeholder="搜索业务、宾客、资料或技能" aria-label="输入全局搜索关键词" />
            <kbd>⌘ K</kbd>
            <button onClick={() => setTopPanel(null)} aria-label="关闭搜索">×</button>
          </header>
          <div className="global-search-results-v11">
            <div className="global-search-result-head-v11"><strong>{globalSearch.trim() ? `搜索结果 · ${searchResults.length}` : "常用入口与今日业务"}</strong><small>点击即可进入对应内容</small></div>
            {searchResults.map((result) => <button key={result.id} onClick={() => openTarget(result.target)}>
              <span className={`global-result-icon-v11 ${result.target.kind}`}>{result.icon}</span>
              <span><small>{result.kindLabel}</small><strong>{result.label}</strong><p>{result.description}</p></span>
              <i aria-hidden="true">›</i>
            </button>)}
            {!searchResults.length && <div className="global-search-empty-v11"><span>⌕</span><strong>没有找到匹配内容</strong><p>可以尝试宾客姓名、业务类型、SOP 或技能名称。</p></div>}
          </div>
        </section>}

        {topPanel === "notifications" && <section id="notification-panel" className="top-panel-v11 notification-panel-v11" role="dialog" aria-modal="true" aria-label="通知中心">
          <header><div><small>工作提醒</small><h2>通知</h2></div><button onClick={() => setReadNotificationIds(workspaceNotifications.map((item) => item.id))} disabled={unreadNotificationCount === 0}>全部标为已读</button></header>
          <div className="notification-list-v11">
            {workspaceNotifications.map((notification) => {
              const unread = !readNotificationIds.includes(notification.id);
              return <button className={`${notification.tone} ${unread ? "unread" : "read"}`} key={notification.id} onClick={() => openNotification(notification)}>
                <span className="notification-state-v11"><i /></span>
                <span><small>{notification.time}</small><strong>{notification.title}</strong><p>{notification.detail}</p></span>
                <b aria-hidden="true">›</b>
              </button>;
            })}
          </div>
          <footer><span><i />{unreadNotificationCount} 条未读</span><p>通知内容为合成 Demo，点击会进入对应业务或资料。</p></footer>
        </section>}

        <div className="content">
          {view === "home" && (
            <Dashboard
              setView={navigate}
              openBusiness={openBusiness}
            />
          )}
          {view === "work" && <CoworkWorkspace selectedBusinessId={selectedBusinessId} setSelectedBusinessId={setSelectedBusinessId} />}
          {view === "agent" && <AgentCenterView key={`agent-${focusedSkillId}-${targetRevision}`} connection={connection} openBusiness={openBusiness} focusedSkillId={focusedSkillId} />}
          {view === "customers" && <CustomersView key={`customers-${focusedCustomerId}-${targetRevision}`} openBusiness={openBusiness} focusedCustomerId={focusedCustomerId} />}
          {view === "resources" && <ResourcesView key={`resources-${focusedDocumentId}-${targetRevision}`} focusedDocumentId={focusedDocumentId} />}
        </div>
      </main>
      <HomeAssistant
        key={view === "work" ? selectedBusinessId : "global"}
        connection={connection}
        activeView={view}
        selectedBusinessId={selectedBusinessId}
        collapsed={assistantCollapsed}
        onToggle={() => setAssistantCollapsed((current) => !current)}
      />
    </div>
  );
}

function Dashboard({ setView, openBusiness }: {
  setView: (view: View) => void;
  openBusiness: (businessId: string) => void;
}) {
  return (
    <div className="home-v3">
      <section className="welcome-grid home-welcome-v3">
        <div className="welcome-copy">
          <span className="date-label">2026年8月14日 · 星期五</span>
          <h2>早上好，嘉怡</h2>
          <p>今天有 5 项酒店业务需要跟进，其中 3 项最晚需在 15:00 完成确认。</p>
        </div>
        <button className="home-focus-cta" onClick={() => openBusiness("arrival-chen")}><span>今日首要事项</span><strong>陈婉宁女士抵店准备</strong><i>12:00 前确认 <b aria-hidden="true">›</b></i></button>
      </section>

      <section className="panel home-today-v5">
        <div className="home-today-head-v5"><div><span>今天</span><h3>需要你处理的 3 件事</h3><p>点击具体事项即可进入对应业务</p></div></div>
        <div className="home-today-list-v5">
            {prioritizedBusinessItems.slice(0, 3).map((item, index) => {
              const skill = getBusinessSkill(item.skillId);
              return <button key={item.id} onClick={() => openBusiness(item.id)}>
                <span className="home-today-order-v5">0{index + 1}</span>
                <span className={`work-skill-mark ${skill.tone}`}>{skill.icon}</span>
                <span><strong>{item.title}</strong><small>{item.subtitle}</small></span>
                <i className={`priority-dot ${item.priority}`}>{item.priority}</i>
                <time>{item.due}</time>
                <b>›</b>
              </button>;
            })}
        </div>
        <footer className="home-today-footer-v5"><span>!</span><p>会员礼遇、房型升级、发送消息和第三方预订仍需人工确认。</p><button onClick={() => setView("customers")}>查看重要宾客</button></footer>
      </section>

      <p className="demo-note">本页面所有宾客、业务及运营数据均为合成 Demo 数据，不代表任何真实酒店或经营数据。</p>
    </div>
  );
}

function HomeAssistant({ connection, activeView, selectedBusinessId, collapsed, onToggle }: {
  connection: AgentSdkConnection;
  activeView: View;
  selectedBusinessId: string;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const [messages, setMessages] = useState<BusinessChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [agentRun, setAgentRun] = useState<AgentRun | null>(null);
  const [showRunDetails, setShowRunDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const activeViewLabel = navItems.find((item) => item.id === activeView)?.label ?? "工作中心";
  const activeBusiness = activeView === "work"
    ? businessWorkItems.find((item) => item.id === selectedBusinessId) ?? businessWorkItems[0]
    : undefined;
  const activeSkill = activeBusiness ? getBusinessSkill(activeBusiness.skillId) : undefined;
  const agentContextKey = activeBusiness?.id ?? activeView;
  const visibleAgentRun = agentRun?.contextKey === agentContextKey ? agentRun : null;

  useEffect(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }, [agentContextKey]);

  useEffect(() => () => abortControllerRef.current?.abort(), []);
  const defaultActions: AgentAction[] = activeBusiness
    ? activeBusiness.quickPrompts.map((prompt, index) => ({ id: `business-${index}`, label: prompt, prompt }))
    : activeView === "customers"
      ? [
        { id: "guest-arrival", label: "重要抵店准备", prompt: "汇总今日重要抵店宾客，并生成跨部门准备清单。" },
        { id: "guest-gaps", label: "需求缺口检查", prompt: "检查今日宾客个性化需求里还有哪些未闭环项。" },
        { id: "guest-risk", label: "服务风险核查", prompt: "按时限和风险检查今日宾客服务事项，并给出升级建议。" },
      ]
      : activeView === "resources"
        ? [
          { id: "allergen-sop", label: "过敏原 SOP", prompt: "检索资料：宾客告知严重坚果过敏时，餐厅和当值经理需要执行哪些步骤？" },
          { id: "elite-standard", label: "会员抵店标准", prompt: "检索资料：高等级会员提前抵店但房间未准备时，应如何处理？" },
          { id: "concierge-check", label: "礼宾预订核查", prompt: "检索资料：礼宾代订用车或第三方体验前，需要确认哪些信息和风险？" },
        ]
      : [
        { id: "today-priority", label: "今日优先级", prompt: "运行今日值班优先级工作流：按风险和截止时间列出先做什么、谁负责。" },
        { id: "vip-arrival", label: "抵店准备", prompt: "运行高等级会员抵店准备工作流，列出跨部门动作与人工确认项。" },
        { id: "handover-risk", label: "交接风险", prompt: "运行未闭环风险检查工作流，找出需要升级或明确责任人的事项。" },
      ];
  const quickActions = visibleAgentRun?.actions.length ? visibleAgentRun.actions : defaultActions;
  const assistantIntro = activeBusiness
    ? activeBusiness.assistantIntro
    : "我是你的酒店运营 Agent。你可以直接提问，或运行下方工作流；我会按需调用业务、宾客、知识与技能资源，并保留人工确认节点。";

  async function askHomeAssistant(suggested?: string) {
    const question = (suggested ?? draft).trim();
    if (!question || asking) return;
    if (!connection.connected) {
      setError(connection.loading ? "正在连接智能服务，请稍候。" : connection.message);
      return;
    }

    const sequence = messages.length + 1;
    const userMessage: BusinessChatMessage = { id: `home-user-${sequence}`, role: "user", content: question };
    const conversation = [...messages, userMessage].slice(-6).map((message) => `${message.role === "user" ? "用户" : "助手"}：${message.content}`).join("\n");
    setMessages((current) => [...current, userMessage]);
    setDraft("");
    setError("");
    setCopied(false);
    setShowRunDetails(false);
    setAgentRun({
      contextKey: agentContextKey,
      question,
      status: "running",
      resources: [],
      workflow: [],
      actions: [],
      sdkStages: [],
      logs: [createRunLog("任务已提交", "等待宿主服务准备本次授权上下文", "running")],
    });
    setAsking(true);
    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const prompt = activeBusiness
      ? [
        "你是上海示范酒店当值经理的业务 Agent。本次为合成 Demo，不涉及真实宾客或经营数据。",
        `当前界面锁定业务：${activeBusiness.title}`,
        `最近对话：\n${conversation}`,
        `当前问题：${question}`,
        "宿主服务会附加当前业务所需的宾客、工单、知识和技能资源。请先给明确结论，再给不超过 4 条行动建议，并标出需要人工确认的动作。若问题明显与当前业务无关，再说明需要切换到哪项业务。不要提及底层模型、技术供应商或开发任务。",
      ].join("\n")
      : [
        "你是上海示范酒店当值经理工作中心的全局智能助手。本页数据全部是合成 Demo 数据。",
        "你的职责是帮助当值经理判断酒店业务优先级、协调前厅、客房、餐饮、礼宾和宾客关系团队，并生成可确认的下一步建议。不要讨论软件开发或代码工作。",
        `用户当前所在界面：${activeViewLabel}`,
        `最近对话：\n${conversation}`,
        `当前问题：${question}`,
        "宿主服务会根据问题附加已授权的数据资源。请用简洁中文回答：先给结论，再给不超过 4 条行动建议；涉及会员权益、房态、报价、第三方开放时间或发送消息时，明确指出需要人工确认。不要提及底层模型、技术供应商或开发任务。",
      ].join("\n");

    try {
      let resultText = "";
      let eventText = "";
      let streamError = "";
      await runAgent({
        prompt,
        question,
        agentContext: {
          activeView,
          businessId: activeBusiness?.id,
        },
      }, (message) => {
        if (message.type === "agent_context") {
          setAgentRun((current) => current ? {
            ...current,
            resources: message.resources ?? [],
            workflow: message.workflow ?? [],
            actions: message.actions ?? [],
          } : current);
        }
        if (message.type === "agent_event" && message.event === "sdk.session") {
          const data = asRecord(message.data);
          const sessionId = extractText(data.sessionId);
          setAgentRun((current) => current ? {
            ...current,
            sessionId: sessionId || current.sessionId,
          } : current);
        }
        if (message.type === "agent_event" && message.event === "sdk.status") {
          const data = asRecord(message.data);
          const stage = extractText(data.label);
          const sessionId = extractText(data.sessionId);
          setAgentRun((current) => current ? {
            ...current,
            sessionId: sessionId || current.sessionId,
            sdkStages: stage && current.sdkStages.at(-1) !== stage
              ? [...current.sdkStages, stage].slice(-4)
              : current.sdkStages,
          } : current);
        }
        if (message.type === "agent_event" && message.event === "message.delta") {
          const text = extractText(asRecord(message.data).text);
          if (text) eventText += text;
        }
        if (message.type === "result") {
          setAgentRun((current) => current ? {
            ...current,
            status: message.isError ? "failed" : "completed",
            sessionId: message.sessionId || current.sessionId,
            durationMs: message.durationMs,
            turns: message.turns,
            credits: message.credits,
            model: message.model,
          } : current);
          if (message.isError) streamError = whiteLabelError(message.errors?.filter(Boolean).join("；") || "智能助手处理失败");
          else resultText = message.result?.trim() || "";
        }
        if (message.type === "error") {
          streamError = whiteLabelError(message.error || "智能助手处理失败");
          setAgentRun((current) => current ? { ...current, status: message.code === "agent_cancelled" ? "cancelled" : "failed" } : current);
        }
        const log = describeAgentMessage(message);
        if (log) setAgentRun((current) => current ? appendRunLog(current, log) : current);
      }, { signal: abortController.signal });

      if (streamError) throw new Error(streamError);
      const answer = cleanKnowledgeAnswer(resultText || eventText);
      if (!answer) throw new Error("智能助手没有返回可显示的内容。");
      setAgentRun((current) => current ? {
        ...current,
        status: "completed",
        resultText: answer,
        workflow: current.workflow.map((step) => ({ ...step, status: "done" as const })),
      } : current);
      setMessages((current) => [...current, { id: `home-assistant-${sequence + 1}`, role: "assistant", content: answer }]);
    } catch (caught) {
      if (abortController.signal.aborted || (caught instanceof DOMException && caught.name === "AbortError")) {
        setAgentRun((current) => current ? appendRunLog({ ...current, status: "cancelled" }, createRunLog("任务已停止", "员工主动停止了本次 Agent SDK 运行", "neutral")) : current);
      } else {
        const message = whiteLabelError(caught instanceof Error ? caught.message : "智能助手暂时不可用。");
        setError(message);
        setAgentRun((current) => current ? appendRunLog({ ...current, status: "failed" }, createRunLog("运行失败", message, "error")) : current);
      }
    } finally {
      if (abortControllerRef.current === abortController) abortControllerRef.current = null;
      setAsking(false);
    }
  }

  function stopAgent() {
    abortControllerRef.current?.abort();
  }

  async function copyResult() {
    if (!visibleAgentRun?.resultText) return;
    try {
      await navigator.clipboard.writeText(visibleAgentRun.resultText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_600);
    } catch {
      setError("浏览器没有授予复制权限，可改用下载 Markdown。");
    }
  }

  function downloadResult() {
    if (!visibleAgentRun?.resultText) return;
    const markdown = buildAgentResultMarkdown(visibleAgentRun, activeBusiness?.title ?? activeViewLabel);
    const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `hotel-agent-result-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  if (collapsed) {
    return <aside className="global-assistant collapsed" aria-label="智能助手（已收起）">
      <button className="assistant-collapsed-rail" onClick={onToggle} aria-label="展开智能助手" aria-expanded="false">
        <span className="home-assistant-avatar-v4">AI</span>
        <span className={`assistant-rail-status ${connection.connected ? "ready" : ""}`} aria-hidden="true" />
        <strong>智能助手</strong>
        <i aria-hidden="true">‹</i>
      </button>
    </aside>;
  }

  return <aside className="global-assistant home-assistant-v4" aria-label="全局智能助手">
    <header className="assistant-bar-v7">
      <strong>智能助手</strong>
      <div className="assistant-bar-actions-v13">
        <button
          type="button"
          className={`assistant-header-log-v13 ${showRunDetails ? "active" : ""}`}
          onClick={() => setShowRunDetails((current) => !current)}
          disabled={!visibleAgentRun}
          aria-label={showRunDetails ? "收起本次运行与日志" : "展开本次运行与日志"}
          aria-expanded={Boolean(visibleAgentRun && showRunDetails)}
          aria-controls="assistant-run-panel"
        ><span>日志</span>{visibleAgentRun && <b>{visibleAgentRun.logs.length}</b>}</button>
        <button className="assistant-collapse-button" onClick={onToggle} aria-label="收起智能助手" aria-expanded="true"><span>收起</span><i aria-hidden="true">›</i></button>
      </div>
    </header>

    {activeBusiness && <div className="assistant-business-context-v6">
      <span className={`work-skill-mark ${activeSkill?.tone ?? "navy"}`}>{activeSkill?.icon ?? "AI"}</span>
      <div><small>当前业务</small><strong>{activeBusiness.title}</strong><p>{activeBusiness.due} · {activeBusiness.owner}</p></div>
    </div>}

    {visibleAgentRun && showRunDetails && <section id="assistant-run-panel" className={`assistant-agent-panel-v7 ${asking ? "running" : visibleAgentRun.status}`} aria-label="Agent 本次运行与详细日志">
      <header>
        <div><span>A</span><strong>本次运行</strong><b>SDK</b></div>
        <div className="assistant-run-controls-v10">
          <small><i />{agentRunStatusLabel(visibleAgentRun, asking)}</small>
        </div>
      </header>
      {visibleAgentRun.sessionId && <div className="assistant-sdk-session-v9">
        <span><i />Agent SDK 会话 <code>{visibleAgentRun.sessionId.slice(-8)}</code></span>
      </div>}
      {visibleAgentRun.sdkStages.length ? <div className="assistant-sdk-stages-v9" aria-label="Agent SDK 运行阶段">
        {visibleAgentRun.sdkStages.map((stage, index) => <span key={`${stage}-${index}`}>{stage}</span>)}
      </div> : null}
      <div className="assistant-agent-resources-v7"><small>本次调用</small><div>{visibleAgentRun.resources.map((resource) => <span key={resource.id} title={resource.description}><i>{resource.icon}</i>{resource.shortName}<b>{resource.demo ? "Demo" : ""}</b></span>)}</div></div>
      <ol className="assistant-agent-flow-v7">{visibleAgentRun.workflow.map((step) => <li className={step.status} key={step.id}><i>{step.status === "done" ? "✓" : ""}</i><span><strong>{step.label}</strong><small>{step.detail}</small></span></li>)}</ol>
      <section id="assistant-run-log" className="assistant-run-log-v10" aria-label="Agent 详细运行日志">
        <header className="assistant-run-log-head-v11"><span>详细运行日志</span><b>{visibleAgentRun.logs.length} 项</b></header>
        <ol>{visibleAgentRun.logs.map((log) => <li className={log.tone} key={log.id}><time>{log.time}</time><span><strong>{log.label}</strong><small>{log.detail}</small></span></li>)}</ol>
      </section>
      {(visibleAgentRun.durationMs !== undefined || visibleAgentRun.turns !== undefined || visibleAgentRun.credits !== undefined || visibleAgentRun.model) && <div className="assistant-run-metrics-v10">
        {visibleAgentRun.durationMs !== undefined && <span>耗时 <b>{formatDuration(visibleAgentRun.durationMs)}</b></span>}
        {visibleAgentRun.turns !== undefined && <span>轮次 <b>{visibleAgentRun.turns}</b></span>}
        {visibleAgentRun.credits !== undefined && <span>Credits <b>{formatCredits(visibleAgentRun.credits)}</b></span>}
        {visibleAgentRun.model && <span>模型 <b title={visibleAgentRun.model}>{visibleAgentRun.model}</b></span>}
      </div>}
      {visibleAgentRun.resultText && <div className="assistant-result-actions-v10"><button type="button" onClick={() => void copyResult()}>{copied ? "已复制" : "复制结果"}</button><button type="button" onClick={downloadResult}>下载 Markdown</button></div>}
      <p className="assistant-approval-boundary-v10"><i>✓</i><span><strong>当前为只读分析</strong>发送消息、修改 PMS、确认价格或关闭工单前仍需员工确认。</span></p>
    </section>}

    <div className="home-assistant-body-v4">
      <div className="home-assistant-thread-v4" aria-live="polite">
        <div className="home-assistant-message-v4 assistant"><span>AI</span><p>{assistantIntro}</p></div>
        {messages.map((message) => <div className={`home-assistant-message-v4 ${message.role}`} key={message.id}><span>{message.role === "user" ? "你" : "AI"}</span><p>{message.content}</p></div>)}
        {asking && <div className="home-assistant-message-v4 assistant loading"><span>AI</span><p><i /><i /><i /> {activeBusiness ? "正在结合当前业务处理…" : "正在结合今日业务整理建议…"}</p></div>}
        {error && <div className="home-assistant-error-v4">{error}</div>}
      </div>
    </div>

    <div className="home-assistant-suggestions-v4"><small>快捷工作流</small>{quickActions.map((action) => <button key={action.id} disabled={asking} onClick={() => void askHomeAssistant(action.prompt)}>{action.label}</button>)}</div>
    <div className="home-assistant-composer-v4">
      <textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void askHomeAssistant(); } }} placeholder={activeBusiness ? "围绕当前业务提问或修改资料…" : "问问今天的业务，或描述你想处理的事情…"} aria-label="与全局智能助手聊天" disabled={asking} />
      <button aria-label="添加资料">＋</button>
      {asking
        ? <button type="button" className="assistant-composer-stop-v13" onClick={stopAgent}>停止</button>
        : <button onClick={() => void askHomeAssistant()} disabled={!draft.trim()}>发送 ↗</button>}
    </div>
  </aside>;
}

function CoworkWorkspace({ selectedBusinessId, setSelectedBusinessId }: {
  selectedBusinessId: string;
  setSelectedBusinessId: (businessId: string) => void;
}) {
  const selected = businessWorkItems.find((item) => item.id === selectedBusinessId) ?? businessWorkItems[0];
  const skill = getBusinessSkill(selected.skillId);
  const customer = getCustomer(selected.customerId);
  const [generatedByBusiness, setGeneratedByBusiness] = useState<Record<string, string[]>>({});
  const [expandedContextId, setExpandedContextId] = useState("");
  const [welcomeStyle, setWelcomeStyle] = useState<"classic" | "shanghai" | "modern">("shanghai");
  const [referenceImage, setReferenceImage] = useState("");
  const generatedIds = generatedByBusiness[selected.id] ?? [];

  function chooseBusiness(businessId: string) {
    setExpandedContextId("");
    setSelectedBusinessId(businessId);
  }

  function generateMaterial(materialId?: string) {
    const nextIds = materialId ? [materialId] : selected.materials.map((material) => material.id);
    setGeneratedByBusiness((current) => ({ ...current, [selected.id]: Array.from(new Set([...(current[selected.id] ?? []), ...nextIds])) }));
  }

  return (
    <div className="workspace business-board-v3">
      <div className="workspace-heading business-heading-v3">
        <div><span className="workspace-kicker">从待办到交付</span><h2>业务中心</h2><p>选择一项待办，在同一处查看背景、生成资料并完成确认</p></div>
      </div>
      <div className="business-layout-v3">
        <aside className="panel business-queue-v3">
          <div className="business-queue-head-v3"><div><strong>业务队列</strong><small>按优先级与截止时间排序</small></div><button aria-label="筛选业务">筛选⌄</button></div>
          <div className="business-queue-list-v3">
            {prioritizedBusinessItems.map((item) => {
              const itemSkill = getBusinessSkill(item.skillId);
              return <button key={item.id} className={item.id === selected.id ? "active" : ""} onClick={() => chooseBusiness(item.id)}>
                <span className="business-card-top-v3"><i className={`priority-dot ${item.priority}`}>{item.priority}</i><time>{item.due}</time></span>
                <strong>{item.title}</strong>
                <small>{item.subtitle}</small>
                <span className="business-card-bottom-v3"><i className={`work-skill-mark ${itemSkill.tone}`}>{itemSkill.icon}</i><b>{itemSkill.name}</b><em>{item.status}</em></span>
              </button>;
            })}
          </div>
        </aside>

        <section className="panel business-detail-v3">
          <header className="business-detail-head-v3">
            <div><span className="business-type-v3">{selected.type}</span><h3>{selected.title}</h3><p>{selected.hotel} · {selected.owner}</p></div>
            <div><button className="business-secondary-v3">转交</button><button className="business-primary-v3" onClick={() => generateMaterial()}>✦ 生成全部资料</button></div>
          </header>

          <div className="business-workspace-main-v3">
            <div className="business-output-column-v3">
              <section className={`business-context-v3 ${expandedContextId === selected.id ? "expanded" : "compact"}`}>
                <div className="business-context-title-v3"><span className={`work-skill-mark ${skill.tone}`}>{skill.icon}</span><div><small>当前启用技能</small><strong>{skill.name}</strong></div><button onClick={() => setExpandedContextId((current) => current === selected.id ? "" : selected.id)}>{expandedContextId === selected.id ? "收起背景" : "展开业务背景"} ↗</button></div>
                <p>{selected.brief}</p>
                {expandedContextId === selected.id && <>
                  <dl>{selected.facts.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
                  {customer && <div className="business-customer-strip-v3"><span className="guest-avatar-v3">{customer.initials}</span><p><strong>{customer.name}</strong><small>{customer.tierLabel} · {customer.stay}</small></p><span>{customer.party}</span></div>}
                </>}
              </section>

              <section className="business-materials-v3">
                <div className="business-subhead-v3"><div><span>工作成果</span><h4>可生成资料</h4></div><small>{generatedIds.length} / {selected.materials.length} 已生成</small></div>
                <div className="material-grid-v3">
                  {selected.materials.map((material) => <MaterialOutput
                    key={material.id}
                    material={material}
                    generated={generatedIds.includes(material.id)}
                    onGenerate={() => generateMaterial(material.id)}
                    welcomeStyle={welcomeStyle}
                    setWelcomeStyle={setWelcomeStyle}
                    referenceImage={referenceImage}
                    setReferenceImage={setReferenceImage}
                  />)}
                </div>
              </section>

              <section className="business-review-v3"><span>!</span><div><strong>人工确认边界</strong><p>{skill.guardrail}</p></div><button>查看待确认项</button></section>
            </div>

          </div>
        </section>
      </div>
      <p className="demo-note">本页宾客、会员、酒店、业务状态及生成成果均为合成 Demo 数据；正式执行前必须完成标注的人工确认。</p>
    </div>
  );
}

function MaterialOutput({ material, generated, onGenerate, welcomeStyle, setWelcomeStyle, referenceImage, setReferenceImage }: {
  material: BusinessWorkItem["materials"][number];
  generated: boolean;
  onGenerate: () => void;
  welcomeStyle: "classic" | "shanghai" | "modern";
  setWelcomeStyle: (style: "classic" | "shanghai" | "modern") => void;
  referenceImage: string;
  setReferenceImage: (name: string) => void;
}) {
  return <article className={`material-card-v3 ${generated ? "generated" : ""} ${material.kind === "welcome-card" && generated ? "wide" : ""}`}>
    <div className="material-card-head-v3"><span>{material.kind === "welcome-card" ? "图" : material.kind === "itinerary" ? "旅" : "文"}</span><div><strong>{material.title}</strong><small>{material.description}</small></div>{generated && <i>✓ 已生成</i>}</div>
    {!generated ? <div className="material-empty-v3"><span>✦</span><p>使用当前业务信息生成可编辑初稿</p><button onClick={onGenerate}>立即生成</button></div> : material.kind === "welcome-card" ? <div className="welcome-generator-v3">
      <div className={`welcome-card-art-v3 ${welcomeStyle}`}><small>SHANGHAI DEMO HOTEL</small><i>Welcome to Shanghai</i><h4>陈女士及家人</h4><p>愿这次十周年纪念之旅<br />留下温暖而难忘的回忆</p><b>Hotel Group</b></div>
      <div className="welcome-generator-controls-v3"><span>视觉风格</span><div><button className={welcomeStyle === "classic" ? "active" : ""} onClick={() => setWelcomeStyle("classic")}>经典</button><button className={welcomeStyle === "shanghai" ? "active" : ""} onClick={() => setWelcomeStyle("shanghai")}>海派</button><button className={welcomeStyle === "modern" ? "active" : ""} onClick={() => setWelcomeStyle("modern")}>现代</button></div><label>＋ 上传参考图<input type="file" accept="image/*" onChange={(event) => setReferenceImage(event.target.files?.[0]?.name ?? "")} /></label>{referenceImage && <small>已附加：{referenceImage}</small>}<button onClick={onGenerate}>↻ 生成另一版</button></div>
    </div> : <div className="material-preview-v3"><ul>{material.preview.map((line) => <li key={line}>{line}</li>)}</ul><footer><button>编辑</button><button>导出</button><button onClick={onGenerate}>↻ 重新生成</button></footer></div>}
  </article>;
}

function whiteLabelError(message: string) {
  return message
    .replaceAll("Qoder Agent SDK", "Agent SDK")
    .replaceAll("Qoder Agent", "Agent SDK")
    .replaceAll("Qoder", "Agent SDK");
}

function cleanKnowledgeAnswer(message: string) {
  return message
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^```.*$/gm, "")
    .trim();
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

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function createRunLog(label: string, detail: string, tone: AgentRunLog["tone"]): AgentRunLog {
  return {
    id: `run-log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    label,
    detail,
    tone,
    time: new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
  };
}

function appendRunLog(run: AgentRun, log: AgentRunLog): AgentRun {
  const previous = run.logs.at(-1);
  if (previous?.label === log.label && previous.detail === log.detail) return run;
  return { ...run, logs: [...run.logs, log].slice(-24) };
}

function describeAgentMessage(message: AgentMessage): AgentRunLog | null {
  if (message.type === "agent_context") {
    const count = message.resources?.length ?? 0;
    return createRunLog("授权上下文已准备", `按当前任务装载 ${count} 个只读数据资源`, "success");
  }
  if (message.type === "result") {
    const detail = [
      message.turns !== undefined ? `${message.turns} 轮` : "",
      message.durationMs !== undefined ? formatDuration(message.durationMs) : "",
      message.credits !== undefined ? `${formatCredits(message.credits)} Credits` : "",
      message.model || "",
    ].filter(Boolean).join(" · ") || "已收到完整结果";
    return createRunLog(message.isError ? "模型执行未完成" : "实际模型结果已返回", detail, message.isError ? "error" : "success");
  }
  if (message.type === "error") {
    return createRunLog(message.code === "agent_cancelled" ? "任务已停止" : "运行失败", whiteLabelError(message.error || "智能服务返回错误"), message.code === "agent_cancelled" ? "neutral" : "error");
  }
  if (message.type !== "agent_event" || message.event === "message.delta") return null;

  const data = asRecord(message.data);
  const label = extractText(data.label);
  const detail = extractText(data.detail);
  if (message.event === "run.started") return createRunLog(label || "Agent SDK 启动", detail || "正在启动 Worker Runtime", "running");
  if (message.event === "run.ready") return createRunLog(label || "Agent SDK 已连接", detail || "开始执行本次任务", "success");
  if (message.event === "sdk.session") {
    const sessionId = extractText(data.sessionId);
    return createRunLog("SDK 会话已建立", sessionId ? `会话 …${sessionId.slice(-8)}` : "已建立独立会话", "success");
  }
  if (message.event === "sdk.status") return createRunLog(label || "Agent SDK 状态更新", "来自 SDK Worker 实时事件流", /完成|生成/.test(label) ? "success" : "running");
  if (message.event === "tool.started") return createRunLog("工具开始执行", extractText(data.name) || "Agent SDK 工具", "running");
  if (message.event === "tool.completed") return createRunLog("工具执行完成", extractText(data.name) || "Agent SDK 工具", "success");
  return null;
}

function agentRunStatusLabel(run: AgentRun | null, asking: boolean) {
  if (asking) return "SDK 运行中";
  if (!run) return "Agent SDK 已就绪";
  if (run.status === "cancelled") return "已停止";
  if (run.status === "failed") return "运行失败";
  return "已完成";
}

function formatDuration(durationMs: number) {
  if (durationMs < 1_000) return `${durationMs}ms`;
  if (durationMs < 60_000) return `${(durationMs / 1_000).toFixed(1)}s`;
  return `${Math.floor(durationMs / 60_000)}m ${Math.round((durationMs % 60_000) / 1_000)}s`;
}

function formatCredits(credits: number) {
  return credits.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
}

function buildAgentResultMarkdown(run: AgentRun, contextLabel: string) {
  const resources = run.resources.length
    ? run.resources.map((resource) => `- ${resource.name}（${resource.demo ? "合成 Demo" : "已授权"}）`).join("\n")
    : "- 本次未附加额外数据资源";
  const runtime = [
    run.sessionId ? `- Agent SDK 会话：${run.sessionId}` : "",
    run.durationMs !== undefined ? `- 耗时：${formatDuration(run.durationMs)}` : "",
    run.turns !== undefined ? `- 轮次：${run.turns}` : "",
    run.credits !== undefined ? `- Credits：${formatCredits(run.credits)}` : "",
    run.model ? `- 模型：${run.model}` : "",
  ].filter(Boolean).join("\n");
  return [
    "# Hotel AI Workspace · Agent 结果",
    "",
    `- 工作界面：${contextLabel}`,
    `- 导出时间：${new Date().toLocaleString("zh-CN", { hour12: false })}`,
    "",
    "## 任务",
    "",
    run.question,
    "",
    "## Agent 结果",
    "",
    run.resultText ?? "",
    "",
    "## 本次授权数据",
    "",
    resources,
    "",
    "## 运行信息",
    "",
    runtime || "- 未返回额外运行指标",
    "",
    "> 当前酒店数据与业务记录为合成 Demo。发送消息、修改 PMS、确认价格或关闭工单前仍需员工确认。",
    "",
  ].join("\n");
}

function AgentCenterView({ connection, openBusiness, focusedSkillId }: {
  connection: AgentSdkConnection;
  openBusiness: (businessId: string) => void;
  focusedSkillId?: string;
}) {
  const [resources, setResources] = useState<AgentResourceSummary[]>([]);
  const [resourceError, setResourceError] = useState(false);

  useEffect(() => {
    let active = true;
    void getAgentResources()
      .then((payload) => {
        if (active) setResources(payload.resources ?? []);
      })
      .catch(() => active && setResourceError(true));
    return () => { active = false; };
  }, []);

  const connectionLabel = connection.loading
    ? "正在检测 Agent SDK"
    : connection.connected
      ? "Agent SDK 已就绪"
      : "Agent SDK 暂不可用";

  return <div className="management-view agent-center-v8">
    <div className="workspace-heading agent-heading-v8">
      <div><span className="workspace-kicker">Agent 能力与授权资源</span><h2>Agent 中心</h2><p>集中查看智能助手可以读取的数据，以及可运行的酒店业务技能</p></div>
    </div>

    <section className={`panel agent-overview-v8 ${connection.connected ? "ready" : ""}`}>
      <div className="agent-overview-copy-v8"><span>A</span><div><small>Qoder Agent SDK · 酒店运营 Agent</small><h3>{connectionLabel}</h3><p>启动时检查本机 Qoder 登录或服务端 PAT，并加载内置 Worker Runtime；每次任务由 SDK 建立独立会话，再由实际模型结合本次授权资源生成结果。</p></div></div>
      <dl><div><dt>Worker 检测</dt><dd>{connection.workerReady ? `${connection.workerCheckLatencyMs ?? "—"}ms` : connection.loading ? "…" : "未通过"}</dd></div><div><dt>只读数据</dt><dd>{resources.length || "—"}</dd></div><div><dt>业务工作流</dt><dd>{businessSkills.length}</dd></div></dl>
    </section>

    <div className="agent-sdk-flow-v9" aria-label="Agent SDK 运行链路">
      <span>业务问题</span><i>→</i><span>授权数据上下文</span><i>→</i><span>Agent SDK Worker</span><i>→</i><span>实际 LLM 结果</span><i>→</i><span>人工确认</span>
    </div>
    <p className="agent-sdk-meta-v9">官方 Qoder Agent SDK {connection.sdkVersion ? `v${connection.sdkVersion}` : ""} · 内置 Worker Runtime · {connection.authMode ?? "本机安全认证"}</p>

    <section className="agent-capability-boundary-v10" aria-label="Agent 能力与授权边界">
      <article className="panel"><span>01</span><div><small>可读取</small><h3>任务所需的授权上下文</h3><p>酒店业务、宾客档案、运营知识与工作流定义，由服务端按问题选择后只读注入。</p></div><b>宿主 Adapter · 只读</b></article>
      <article className="panel"><span>02</span><div><small>可智能处理</small><h3>分析、编排与成果草稿</h3><p>实际 LLM 可以判断优先级、检索依据、生成行动建议和可下载的结果草稿。</p></div><b>Agent SDK query()</b></article>
      <article className="panel requires-confirmation"><span>03</span><div><small>需要员工确认</small><h3>任何对外发送与业务写入</h3><p>修改 PMS、确认价格、发送宾客消息、第三方预订和关闭工单均不自动执行。</p></div><b>Human approval</b></article>
    </section>

    <div className="agent-integration-facts-v10">
      <span><i className="ready" />宿主数据适配器 <b>{resources.length || 4}</b></span>
      <span><i className="ready" />酒店业务工作流 <b>{businessSkills.length}</b></span>
      <span><i />SDK MCP Server <b>未配置</b></span>
      <span><i />SDK Skills <b>未配置</b></span>
    </div>

    <section className="agent-resource-section-v8">
      <header className="agent-section-head-v8"><div><span>数据</span><h3>可用数据</h3></div><p>仅在任务需要且员工有权访问时读取</p></header>
      <div className="agent-resource-grid-v8">
        {resources.map((resource) => <article className="panel agent-resource-card-v8" key={resource.id}>
          <span className="agent-resource-icon-v8">{resource.icon}</span>
          <div><small>{resource.demo ? "Demo 数据连接" : "数据连接"}</small><h4>{resource.name}</h4><p>{resource.description}</p></div>
          <footer><span><i />只读可用</span><b>{resource.recordCount} 条可用记录</b></footer>
        </article>)}
        {!resources.length && <div className="panel agent-resource-empty-v8">{resourceError ? "暂时无法读取数据连接目录" : "正在加载数据连接…"}</div>}
      </div>
    </section>

    <section className="agent-skill-section-v8">
      <header className="agent-section-head-v8"><div><span>技能</span><h3>可用技能</h3></div><p>每个技能包含输入、执行步骤、成果与人工确认边界</p></header>
      <SkillsView openBusiness={openBusiness} embedded focusedSkillId={focusedSkillId} />
    </section>
    <p className="demo-note">Agent SDK 会话与模型回答为真实调用；当前酒店数据连接、技能和业务记录为合成 Demo 内容，资源由服务端适配器按任务注入，并非真实 PMS 或 SDK MCP 写入。</p>
  </div>;
}

function ResourcesView({ focusedDocumentId }: { focusedDocumentId?: string }) {

  return <div className="management-view resources-view-v5">
    <div className="workspace-heading resources-heading-v5">
      <div><span className="workspace-kicker">酒店制度与运营依据</span><h2>知识中心</h2><p>搜索并展开已授权的酒店运营资料；问答统一使用右侧智能助手</p></div>
    </div>
    <KnowledgeView embedded focusedDocumentId={focusedDocumentId} />
  </div>;
}

function KnowledgeView({ embedded = false, focusedDocumentId = "" }: { embedded?: boolean; focusedDocumentId?: string }) {
  const [category, setCategory] = useState<(typeof knowledgeCategories)[number]>("全部");
  const [search, setSearch] = useState("");
  const [selectedDocumentId, setSelectedDocumentId] = useState(focusedDocumentId || demoKnowledgeDocuments[0].id);

  useEffect(() => {
    if (!focusedDocumentId) return;
    const timer = window.setTimeout(() => document.getElementById(`knowledge-document-${focusedDocumentId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
    return () => window.clearTimeout(timer);
  }, [focusedDocumentId]);

  const filteredDocuments = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("zh-CN");
    return demoKnowledgeDocuments.filter((document) => {
      const matchesCategory = category === "全部" || document.category === category;
      const matchesSearch = !term || [
        document.title,
        document.category,
        document.owner,
        document.summary,
        ...document.keywords,
      ].join(" ").toLocaleLowerCase("zh-CN").includes(term);
      return matchesCategory && matchesSearch;
    });
  }, [category, search]);

  return (
    <div className={`management-view knowledge-view-v2 ${embedded ? "embedded-resource-v5" : ""}`}>
      {!embedded && <div className="workspace-heading knowledge-heading-v2">
        <div><span className="workspace-kicker">酒店业务知识</span><h2>资料库与问答助手</h2><p>搜索、预览并引用酒店业务资料，答案始终保留依据与权限边界</p></div>
        <span className="demo-data-badge"><i /> {demoKnowledgeDocuments.length} 份假设资料</span>
      </div>}

      <div className="knowledge-layout-v2">
        <section className="panel knowledge-library-v2">
          <div className="knowledge-library-head-v2">
            <div><h3>Demo 资料</h3><p>点击展开内容；提问统一使用右侧智能助手</p></div>
            <span>Agent 可检索 · 合成内容</span>
          </div>
          <div className="knowledge-controls-v2">
            <label className="knowledge-search-v2">
              <span>⌕</span>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索标题、团队或关键词" aria-label="搜索资料" />
            </label>
            <div className="knowledge-filters-v2" role="tablist" aria-label="资料分类">
              {knowledgeCategories.map((item) => (
                <button role="tab" key={item} className={category === item ? "active" : ""} onClick={() => setCategory(item)} aria-selected={category === item}>{item}</button>
              ))}
            </div>
          </div>

          <div className="document-list-v2">
            {filteredDocuments.length ? filteredDocuments.map((document) => {
              const selected = selectedDocumentId === document.id;
              return (
                <article id={`knowledge-document-${document.id}`} className={`document-row-v2 ${selected ? "selected" : ""}`} key={document.id}>
                  <button className="document-summary-v2" onClick={() => setSelectedDocumentId(selected ? "" : document.id)} aria-expanded={selected}>
                    <span className={`knowledge-icon ${document.tone}`}>{document.icon}</span>
                    <span className="document-copy-v2">
                      <strong>{document.title}</strong>
                      <small>{document.category} · {document.version} · {document.format} · {document.pages} 页</small>
                      <span>{document.summary}</span>
                    </span>
                    <span className="document-arrow-v2">{selected ? "⌃" : "›"}</span>
                  </button>
                  {selected && (
                    <div className="document-preview-v2">
                      <div className="document-governance-v2"><span>维护：{document.owner}</span><span>权限：{document.access}</span><span>更新：{document.updated}</span></div>
                      <h4>用于演示的内容节选</h4>
                      <ul>{document.sections.map((section) => <li key={section}>{section}</li>)}</ul>
                    </div>
                  )}
                </article>
              );
            }) : <div className="document-empty-v2"><span>⌕</span><strong>没有匹配的资料</strong><p>换一个关键词或查看全部分类。</p></div>}
          </div>
        </section>

      </div>
      <p className="demo-note">本页资料、制度、版本与权限均为合成 Demo 数据，不代表任何真实酒店集团的政策或系统记录。</p>
    </div>
  );
}

function SkillsView({ openBusiness, embedded = false, focusedSkillId = "" }: { openBusiness: (businessId: string) => void; embedded?: boolean; focusedSkillId?: string }) {
  const [scope, setScope] = useState<"核心技能" | "全部技能">(focusedSkillId && !coreBusinessSkillIds.includes(focusedSkillId) ? "全部技能" : "核心技能");
  const [selectedSkillId, setSelectedSkillId] = useState(focusedSkillId || businessSkills[0].id);

  useEffect(() => {
    if (!focusedSkillId) return;
    const timer = window.setTimeout(() => document.getElementById(`agent-skill-${focusedSkillId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
    return () => window.clearTimeout(timer);
  }, [focusedSkillId]);
  const filteredSkills = scope === "全部技能" ? businessSkills : businessSkills.filter((skill) => coreBusinessSkillIds.includes(skill.id));
  const selectedSkill = businessSkills.find((skill) => skill.id === selectedSkillId) ?? businessSkills[0];

  return <div className={`management-view skills-view-v3 ${embedded ? "embedded-resource-v5" : ""}`}>
    {!embedded && <div className="workspace-heading skills-heading-v3"><div><span className="workspace-kicker">可复用业务能力</span><h2>技能中心</h2><p>每个技能定义所需信息、可生成成果与人工确认边界，可被多个业务复用</p></div></div>}

    <div className="skills-filter-v3" role="tablist" aria-label="技能范围">{(["核心技能", "全部技能"] as const).map((item) => <button role="tab" aria-selected={scope === item} className={scope === item ? "active" : ""} key={item} onClick={() => setScope(item)}>{item}<span>{item === "核心技能" ? coreBusinessSkillIds.length : businessSkills.length}</span></button>)}</div>

    <div className="skills-layout-v3">
      <section className="skills-card-grid-v3">
        {filteredSkills.map((skill) => <button id={`agent-skill-${skill.id}`} className={`skill-card-v3 panel ${selectedSkill.id === skill.id ? "selected" : ""}`} key={skill.id} onClick={() => setSelectedSkillId(skill.id)}>
          <span className="skill-card-top-v3"><i className={`work-skill-mark ${skill.tone}`}>{skill.icon}</i><b>✓ 已发布</b></span>
          <span className="skill-category-v3">{skill.category}</span>
          <strong>{skill.name}</strong>
          <p>{skill.summary}</p>
          <span className="skill-output-tags-v3">{skill.outputs.slice(0, 2).map((output) => <i key={output}>{output}</i>)}</span>
          <footer><small>{skill.usage}</small><i>查看详情 ›</i></footer>
        </button>)}
      </section>

      <aside className="panel skill-detail-v3">
        <div className="skill-detail-title-v3"><span className={`work-skill-mark ${selectedSkill.tone}`}>{selectedSkill.icon}</span><div><small>{selectedSkill.category}</small><h3>{selectedSkill.name}</h3></div><span>v1.0 · 已发布</span></div>
        <p className="skill-detail-summary-v3">{selectedSkill.summary}</p>
        <div className="skill-flow-v3"><span><i>1</i>收集信息</span><b>→</b><span><i>2</i>执行步骤</span><b>→</b><span><i>3</i>生成成果</span><b>→</b><span><i>4</i>人工确认</span></div>
        <dl className="skill-spec-v3"><div><dt>触发方式</dt><dd>{selectedSkill.trigger}</dd></div><div><dt>需要信息</dt><dd>{selectedSkill.inputs.map((input) => <span key={input}>{input}</span>)}</dd></div><div><dt>生成成果</dt><dd>{selectedSkill.outputs.map((output) => <span key={output}>{output}</span>)}</dd></div></dl>
        <div className="skill-guardrail-v3"><span>!</span><div><strong>人工确认边界</strong><p>{selectedSkill.guardrail}</p></div></div>
        <div className="skill-detail-actions-v3"><button onClick={() => openBusiness(selectedSkill.linkedBusinessId)}>查看关联业务 ↗</button></div>
      </aside>
    </div>
    {!embedded && <p className="demo-note">技能、运行次数和业务覆盖数据均为合成 Demo 数据。</p>}
  </div>;
}

function CustomersView({ openBusiness, focusedCustomerId = "" }: { openBusiness: (businessId: string) => void; focusedCustomerId?: string }) {
  const [selectedCustomerId, setSelectedCustomerId] = useState(focusedCustomerId);
  const [customerFilter, setCustomerFilter] = useState<"重要抵店" | "个性化需求" | "全部宾客">(focusedCustomerId ? "全部宾客" : "重要抵店");
  const [customerSearch, setCustomerSearch] = useState("");

  useEffect(() => {
    if (!focusedCustomerId) return;
    const timer = window.setTimeout(() => document.getElementById(`customer-row-${focusedCustomerId}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 0);
    return () => window.clearTimeout(timer);
  }, [focusedCustomerId]);
  const selected = customerProfiles.find((customer) => customer.id === selectedCustomerId);
  const relatedBusiness = selected
    ? businessWorkItems.find((item) => item.id === selected.relatedBusinessId) ?? businessWorkItems[0]
    : undefined;
  const visibleCustomers = customerProfiles.filter((customer) => {
    const matchesFilter = customerFilter === "全部宾客"
      || (customerFilter === "重要抵店" && (customer.tier === "Diamond Elite" || customer.tier === "Platinum Elite"))
      || (customerFilter === "个性化需求" && customer.requests.some((request) => /游|接机|纪念|儿童|回访|换房|补救/.test(request)));
    const term = customerSearch.trim().toLocaleLowerCase("zh-CN");
    const matchesSearch = !term || [customer.name, customer.englishName, customer.tier, customer.hotel, ...customer.requests].join(" ").toLocaleLowerCase("zh-CN").includes(term);
    return matchesFilter && matchesSearch;
  });

  return <div className="management-view customer-view-v3">
    <div className="workspace-heading customer-heading-v3"><div><span className="workspace-kicker">宾客关系与个性化服务</span><h2>宾客管理</h2><p>先从名单选择宾客，再按需展开偏好、需求与服务进度</p></div></div>

    <div className={`customer-layout-v3 ${selected ? "detail-open" : ""}`}>
      <aside className="panel customer-list-v3">
        <div className="customer-list-tabs-v3">{(["重要抵店", "个性化需求", "全部宾客"] as const).map((filter) => <button className={customerFilter === filter ? "active" : ""} key={filter} onClick={() => setCustomerFilter(filter)}>{filter}</button>)}</div>
        <label className="customer-search-v3"><span>⌕</span><input value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} placeholder="搜索宾客姓名" aria-label="搜索宾客" /></label>
        <div className="customer-rows-v3">{visibleCustomers.map((customer) => <button id={`customer-row-${customer.id}`} className={selected?.id === customer.id ? "active" : ""} aria-pressed={selected?.id === customer.id} key={customer.id} onClick={() => setSelectedCustomerId(customer.id)}>
          <span className="customer-row-name-v7"><strong>{customer.name}</strong></span>
          <time>{customer.eta}</time>
        </button>)}{!visibleCustomers.length && <div className="customer-list-empty-v3">没有匹配的宾客</div>}</div>
      </aside>

      {selected && relatedBusiness ? <section className="panel customer-profile-v3">
        <header className="customer-profile-head-v3"><span className="customer-avatar-large-v3">{selected.initials}</span><div><span className={`tier-pill-v3 ${selected.tier.startsWith("Diamond") ? "diamond" : selected.tier.startsWith("Platinum") ? "platinum" : "gold"}`}>{selected.tier}</span><h3>{selected.name}</h3><p>{selected.englishName} · {selected.stay}</p></div><div className="customer-profile-actions-v3"><button onClick={() => setSelectedCustomerId("")}>收起详情</button><button onClick={() => openBusiness(selected.relatedBusinessId)}>处理相关业务 ↗</button></div></header>

        <div className="customer-stay-strip-v3"><div><small>入住酒店</small><strong>{selected.hotel}</strong></div><div><small>入住日期</small><strong>{selected.arrival} — {selected.departure}</strong></div><div><small>{selected.eta === "已入住" ? "入住状态" : "预计抵店"}</small><strong>{selected.eta}</strong></div><div><small>房间</small><strong>{selected.room}</strong></div><div><small>同行</small><strong>{selected.party}</strong></div></div>

        <div className="customer-profile-body-v3">
          <div className="customer-insights-v3">
            <section><div className="customer-subhead-v3"><span>偏</span><div><strong>已知偏好</strong><small>仅向履约所需岗位展示</small></div></div><dl>{selected.preferences.map((preference) => <div key={preference.label}><dt>{preference.label}</dt><dd>{preference.value}</dd></div>)}</dl></section>
            <section><div className="customer-subhead-v3"><span>需</span><div><strong>本次个性化需求</strong><small>来自订单与沟通记录</small></div></div><ul>{selected.requests.map((request) => <li key={request}><span>✓</span>{request}</li>)}</ul></section>
            <section className="customer-ai-suggestion-v3"><div className="customer-subhead-v3"><span>AI</span><div><strong>建议下一步</strong><small>由相关技能结合当前业务生成</small></div></div><p>{relatedBusiness.brief}</p><div>{relatedBusiness.materials.map((material) => <span key={material.id}>{material.title}</span>)}</div></section>
          </div>

          <aside className="customer-journey-v3"><div className="customer-subhead-v3"><span>程</span><div><strong>本次服务旅程</strong><small>{relatedBusiness.status} · {relatedBusiness.owner}</small></div></div><ol>{selected.journey.map((event) => <li className={event.done ? "done" : ""} key={`${event.time}-${event.title}`}><time>{event.time}</time><i>{event.done ? "✓" : ""}</i><p><strong>{event.title}</strong><small>{event.detail}</small></p></li>)}</ol><div className="customer-notes-v3"><strong>服务提醒</strong>{selected.serviceNotes.map((note) => <p key={note}>• {note}</p>)}</div></aside>
        </div>
        <footer className="customer-source-v3">资料来源：{selected.source} · 本页不展示真实手机号、证件或支付信息</footer>
      </section> : <section className="panel customer-profile-empty-v7">
        <span>宾</span><strong>选择一位宾客查看详情</strong><p>名单只保留姓名与抵店时间；会员信息、偏好、服务记录和 Agent 建议会在选择后展开。</p>
        <div className="customer-empty-stats-v12"><span><b>3</b>今日重要抵店</span><span><b>7</b>个性化需求</span><span><b>4</b>待人工确认</span></div>
      </section>}
    </div>
    <p className="demo-note">本页宾客、会员、订单、偏好和服务记录均为合成 Demo 数据，不代表任何真实宾客。</p>
  </div>;
}
