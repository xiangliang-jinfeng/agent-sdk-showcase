"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  createAgentMarkdown,
  downloadAgentArtifact,
  downloadContentArtifact,
  type AgentExportFormat,
} from "./agent-artifacts";
import type { DingTalkWebhookStatus } from "./agent-bridge";
import {
  AgentPanel,
  type AgentActivity,
  type AgentLayout,
  type AgentLogEntry,
  type AgentTaskState,
} from "./agent-panel";
import { getWorkspaceBridge } from "./browser-workspace-bridge";
import {
  ContentPreviewDialog,
  MaterialImportDialog,
  type ContentPreview,
  type ContentReference,
} from "./case-interactions";
import {
  CreateClientDialog,
  CreateLeadDialog,
  CreateMatterDialog,
} from "./business-dialogs";
import {
  CapabilityCenter,
  mcpCatalog,
  type RuntimeMode,
  type RuntimeStatus,
} from "./capability-center";
import {
  DingTalkConfigDialog,
  type DingTalkConfigurationInput,
} from "./dingtalk-config-dialog";
import { MarkdownContent } from "./markdown-content";
import {
  findHuachenSource,
  huachenDocumentBodies as documentBodies,
  huachenDocumentReferenceLabels as documentReferenceLabels,
  huachenEvidenceRows as evidenceRows,
  huachenFactSourceLabels,
  huachenFactItems as factItems,
  huachenMatterProfile,
  huachenSourceLabels,
  huachenTimeline,
} from "./huachen-dossier";
import {
  CasesWorkspace,
  ClientsWorkspace,
  KnowledgeWorkspace,
  TodayWorkspace,
  type LegalProvider,
} from "./workspace-views";
import {
  previewWorkspaceData,
  type CreateClientInput,
  type CreateLeadInput,
  type CreateMatterInput,
  type LegalSearchResponse,
  type MatterMaterialRecord,
  type WorkItem,
  type WorkspaceData,
} from "./workspace-data";

type TaskState = AgentTaskState;
type InspectorTab = "facts" | "evidence" | "documents";
type LiveActivity = AgentActivity & { id: string };
type CreateDialog = "matter" | "client" | "lead" | null;
type ImportedMaterialPreview = MatterMaterialRecord & { preview: string };
type CaseTimelineEvent = {
  date: string;
  title: string;
  meta: string;
  symbol: string;
  sources?: string[];
};

const cases = [
  {
    id: "huachen",
    title: "华辰科技诉远景供应链",
    shortTitle: "华辰科技诉远景供应链",
    type: "买卖合同纠纷",
    phase: "立案前审查",
    amount: "¥2,480,000",
    materials: 37,
    missing: 5,
    deadline: "8月19日",
    initials: "华",
  },
  {
    id: "xinglian",
    title: "星联贸易与海通物流合同纠纷",
    shortTitle: "星联贸易与海通物流",
    type: "运输合同纠纷",
    phase: "证据整理",
    amount: "¥860,000",
    materials: 24,
    missing: 3,
    deadline: "8月26日",
    initials: "星",
  },
  {
    id: "jingyao",
    title: "景曜有限公司股权转让纠纷",
    shortTitle: "景曜有限公司股权转让",
    type: "股权转让纠纷",
    phase: "诉讼策略",
    amount: "¥6,120,000",
    materials: 52,
    missing: 8,
    deadline: "9月3日",
    initials: "景",
  },
  {
    id: "muyu",
    title: "沐屿设计劳动用工专项",
    shortTitle: "沐屿设计劳动用工专项",
    type: "常年法律顾问",
    phase: "专项审阅",
    amount: "非诉专项",
    materials: 16,
    missing: 1,
    deadline: "8月20日",
    initials: "沐",
  },
];

const activities = [
  {
    title: "准备案情初筛与证据核查",
    detail: "按照接案审查和证据矩阵方法执行",
    time: "09:41",
    kind: "done",
  },
  {
    title: "读取案件事实与材料",
    detail: "已读取案件摘要、证据矩阵与 37 份材料索引",
    time: "09:44",
    kind: "done",
  },
  {
    title: "检查期限与利益冲突",
    detail: "发现 1 条需要人工复核的历史记录",
    time: "09:47",
    kind: "warning",
  },
  {
    title: "准备法律检索备忘",
    detail: "区分已核验来源与待核验的检索线索",
    time: "09:49",
    kind: "done",
  },
  {
    title: "检索法律资料",
    detail: "未获权威授权的检索线索已明确标记为待核验",
    time: "09:52",
    kind: "done",
  },
  {
    title: "完成可追溯核查报告",
    detail: "整理 3 个关键风险点，并保留原始材料来源 ID",
    time: "10:02",
    kind: "done",
  },
];

const documentItems = [
  { name: "案件一页纸", state: "已生成", updated: "10:02" },
  { name: "起诉状", state: "待批准", updated: "刚刚" },
  { name: "证据目录", state: "待批准", updated: "刚刚" },
  { name: "客户补证清单", state: "已生成", updated: "09:58" },
];

function downloadTextFile(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

async function localMaterialPreview(file: File, category: string, note: string) {
  const textLike = /^(text\/|application\/(json|xml))/.test(file.type)
    || /\.(txt|md|csv|json|xml|eml)$/i.test(file.name);
  const content = textLike && file.size <= 1_048_576 ? (await file.text()).slice(0, 80_000) : "";
  return content
    ? `# ${file.name}\n\n${content}`
    : `# ${file.name}\n\n- 分类：${category}\n- 文件类型：${file.type || "未知格式"}\n- 文件大小：${(file.size / 1_024).toFixed(1)} KB\n${note ? `- 导入说明：${note}\n` : ""}\n> 文件已进入当前案件文档索引。二进制原文预览将在接入对象存储后由文档服务提供。`;
}

export default function Home() {
  const [activeCaseId, setActiveCaseId] = useState(cases[0].id);
  const [activeSection, setActiveSection] = useState("today");
  const [caseView, setCaseView] = useState<"list" | "detail">("list");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("evidence");
  const [selectedEvidenceId, setSelectedEvidenceId] = useState(evidenceRows[1].id);
  const [expandedActivity, setExpandedActivity] = useState(3);
  const [taskState, setTaskState] = useState<TaskState>("idle");
  const [command, setCommand] = useState("");
  const [lastCommand, setLastCommand] = useState("");
  const [showReview, setShowReview] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [createDialog, setCreateDialog] = useState<CreateDialog>(null);
  const [createDialogClientId, setCreateDialogClientId] = useState("");
  const [createSaving, setCreateSaving] = useState(false);
  const [createError, setCreateError] = useState("");
  const [teamMenuOpen, setTeamMenuOpen] = useState(false);
  const [caseMenuOpen, setCaseMenuOpen] = useState(false);
  const [agentLayout, setAgentLayout] = useState<AgentLayout>("normal");
  const [agentLogsOpen, setAgentLogsOpen] = useState(false);
  const [agentLogs, setAgentLogs] = useState<AgentLogEntry[]>([]);
  const [materialImportOpen, setMaterialImportOpen] = useState(false);
  const [materialImportSaving, setMaterialImportSaving] = useState(false);
  const [materialImportError, setMaterialImportError] = useState("");
  const [importedMaterials, setImportedMaterials] = useState<Record<string, ImportedMaterialPreview[]>>({});
  const [contentPreview, setContentPreview] = useState<ContentPreview | null>(null);
  const [contentExportingFormat, setContentExportingFormat] = useState<AgentExportFormat | null>(null);
  const [contentReferenceDownloading, setContentReferenceDownloading] = useState("");
  const [focusedClientId, setFocusedClientId] = useState("");
  const [toast, setToast] = useState("");
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>("checking");
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(null);
  const [liveActivities, setLiveActivities] = useState<LiveActivity[]>([]);
  const [agentOutput, setAgentOutput] = useState("");
  const [exportingFormat, setExportingFormat] = useState<AgentExportFormat | null>(null);
  const [dingTalkShareOpen, setDingTalkShareOpen] = useState(false);
  const [dingTalkSending, setDingTalkSending] = useState(false);
  const [dingTalkStatus, setDingTalkStatus] = useState<DingTalkWebhookStatus | null>(null);
  const [dingTalkError, setDingTalkError] = useState("");
  const [dingTalkConfigOpen, setDingTalkConfigOpen] = useState(false);
  const [dingTalkConfigSaving, setDingTalkConfigSaving] = useState(false);
  const [dingTalkConfigError, setDingTalkConfigError] = useState("");
  const [dingTalkResumeShare, setDingTalkResumeShare] = useState(false);
  const [workspaceData, setWorkspaceData] = useState<WorkspaceData>(previewWorkspaceData);
  const [legalProviders, setLegalProviders] = useState<LegalProvider[]>([]);
  const activeRequestRef = useRef("");
  const agentLogSequenceRef = useRef(0);
  const streamLogRecordedRef = useRef(false);
  const workspaceRef = useRef<HTMLDivElement>(null);

  const activeMatter = useMemo(
    () => workspaceData.matters.find((item) => item.id === activeCaseId),
    [activeCaseId, workspaceData.matters],
  );
  const matterContextActive = activeSection === "cases" && caseView === "detail";
  const currentLawyerName = workspaceData.users?.find((user) => user.id === "user-01")?.name
    ?? workspaceData.users?.find((user) => user.name.startsWith("陈"))?.name
    ?? "陈予安";
  const openWorkItemCount = workspaceData.stats?.open_work_items
    ?? workspaceData.workItems.filter((item) => item.status !== "done").length;
  const activeCase = useMemo(() => {
    const existing = cases.find((item) => item.id === activeCaseId);
    if (!activeMatter) return existing ?? cases[0];
    return {
      id: activeMatter.id,
      title: activeMatter.title,
      shortTitle: existing?.shortTitle ?? activeMatter.title,
      type: activeMatter.type,
      phase: activeMatter.phase,
      amount: activeMatter.amount
        ? new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 0 }).format(activeMatter.amount)
        : "非诉专项",
      materials: activeMatter.materials,
      missing: activeMatter.missingEvidence,
      deadline: new Date(activeMatter.nextDeadline).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }),
      initials: activeMatter.title.slice(0, 1),
    };
  }, [activeCaseId, activeMatter]);
  const recentCases = useMemo(() => workspaceData.matters.slice(0, 5).map((matter) => ({
    id: matter.id,
    shortTitle: matter.title,
    type: matter.type,
    initials: matter.title.slice(0, 1),
  })), [workspaceData.matters]);
  const ownerNames = useMemo(() => {
    const names = workspaceData.users?.map((user) => user.name)
      ?? [...workspaceData.matters.map((matter) => matter.owner), ...workspaceData.clients.map((client) => client.owner)];
    return [...new Set(names)].sort((left, right) => left === "陈律师" ? -1 : right === "陈律师" ? 1 : left.localeCompare(right, "zh-CN"));
  }, [workspaceData.clients, workspaceData.matters, workspaceData.users]);
  const globalSearchResults = useMemo(() => {
    const normalized = searchQuery.trim().toLowerCase();
    const matters = workspaceData.matters.filter((matter) => !normalized || `${matter.title}${matter.number}${matter.type}${matter.owner}${matter.clientName ?? ""}`.toLowerCase().includes(normalized)).slice(0, 7);
    const clients = workspaceData.clients.filter((client) => normalized && `${client.name}${client.contact}${client.industry}${client.owner}`.toLowerCase().includes(normalized)).slice(0, 5);
    return { matters, clients };
  }, [searchQuery, workspaceData.clients, workspaceData.matters]);
  const agentResultMatters = useMemo(() => agentOutput.trim()
    ? workspaceData.matters.filter((matter) => agentOutput.includes(matter.id)
      || agentOutput.includes(matter.number)
      || agentOutput.includes(matter.title)).slice(0, 5).map((matter) => ({
      id: matter.id,
      number: matter.number,
      title: matter.title,
      status: matter.status,
    }))
    : [], [agentOutput, workspaceData.matters]);
  const isSeedMatter = activeCaseId === "huachen";
  const activeEvidenceRows = useMemo(() => {
    if (isSeedMatter) return evidenceRows;
    const missing = activeMatter?.missingEvidence ?? 0;
    const materials = activeMatter?.materials ?? 0;
    const materialScore = Math.max(35, Math.min(95, 90 - missing * 5));
    return [
      {
        id: "crm-materials",
        label: "基础材料",
        score: materialScore,
        status: materialScore >= 70 ? "基本充分" : "待补强",
        tone: materialScore >= 70 ? "good" : "warning",
        detail: `案管档案已归档 ${materials} 份材料，并标记 ${missing} 项待补证。`,
        sources: [`${activeMatter?.number ?? activeCaseId} · 文档索引`],
      },
      {
        id: "crm-parties",
        label: "主体信息",
        score: 90,
        status: "已登记",
        tone: "good",
        detail: "客户、相对方、主办律师和协作团队已建立关联。",
        sources: [`${activeMatter?.clientName ?? "客户"} · 客户档案`],
      },
      {
        id: "crm-review",
        label: "律师复核",
        score: 60,
        status: "待核实",
        tone: "warning",
        detail: "系统记录仅表示业务数据完整度，原件真实性和证明目的仍需主办律师复核。",
        sources: [`${activeMatter?.owner ?? "主办律师"} · 办理责任`],
      },
    ];
  }, [activeCaseId, activeMatter, isSeedMatter]);
  const activeTimeline = useMemo<CaseTimelineEvent[]>(() => isSeedMatter ? huachenTimeline : [
    { date: activeMatter?.openedAt ?? "2026-01-01", title: "案件登记", meta: activeMatter?.clientName ?? "客户档案已关联", symbol: "登" },
    { date: String(activeMatter?.updatedAt ?? "").slice(0, 10), title: "最近更新", meta: `${activeMatter?.materials ?? 0} 份材料已入库`, symbol: "更" },
    { date: activeMatter?.nextDeadline ?? "2026-12-31", title: "下一期限", meta: activeMatter?.phase ?? "待安排", symbol: "期" },
  ], [activeMatter, isSeedMatter]);
  const timelineMaterialCount = useMemo(
    () => isSeedMatter
      ? new Set(activeTimeline.flatMap((event) => event.sources ?? [])).size
      : Math.min(activeCase.materials, activeTimeline.length * 2),
    [activeCase.materials, activeTimeline, isSeedMatter],
  );
  const activeFactItems = useMemo(() => isSeedMatter ? factItems : [
    ["委托客户", activeMatter?.clientName ?? "已关联客户档案"],
    ["案件阶段", `${activeMatter?.phase ?? "办理中"} · ${activeMatter?.status ?? "办理中"}`],
    ["责任团队", `${activeMatter?.owner ?? "主办律师"}负责，${activeMatter?.team.length ?? 1} 人协作`],
    ["业务摘要", activeMatter?.summary ?? "等待主办律师补充案件摘要"],
  ], [activeMatter, isSeedMatter]);
  const caseActivities = useMemo(() => isSeedMatter ? activities : [
    { title: `已读取 ${activeMatter?.materials ?? 0} 份案件材料`, detail: "加载文档目录、分类和核验状态", time: "现在", kind: "done" },
    { title: "已关联客户、当事人与办理团队", detail: `${activeMatter?.clientName ?? "客户"} · ${activeMatter?.team.join("、") ?? "主办律师"}`, time: "现在", kind: "done" },
    { title: `发现 ${activeMatter?.missingEvidence ?? 0} 项待补证`, detail: "需要主办律师结合原件进一步确认", time: "现在", kind: "warning" },
    { title: "已载入案件期限与办理阶段", detail: `${activeMatter?.phase ?? "办理中"} · 下一期限 ${activeMatter?.nextDeadline ?? "待安排"}`, time: "现在", kind: "done" },
  ], [activeMatter, isSeedMatter]);
  const selectedEvidence = useMemo(
    () => activeEvidenceRows.find((item) => item.id === selectedEvidenceId) ?? activeEvidenceRows[0],
    [activeEvidenceRows, selectedEvidenceId],
  );
  const isBusy = taskState === "running" || taskState === "drafting";
  const draftingAvailable = matterContextActive && (taskState === "review" || taskState === "drafting" || taskState === "approved");
  const displayActivities = liveActivities.length > 0 ? liveActivities : caseActivities;
  const overallEvidenceScore = Math.round(activeEvidenceRows.reduce((total, item) => total + item.score, 0) / activeEvidenceRows.length);
  const displayMcpServers = mcpCatalog.map((server) => {
    const actual = runtimeStatus?.mcpServers.find((item) => item.name === server.name);
    return { ...server, ...actual };
  });
  useEffect(() => {
    let cancelled = false;
    async function loadWorkspace() {
      try {
        const bridge = getWorkspaceBridge();
        const [data, providerData] = await Promise.all([
          bridge.getWorkspace(),
          bridge.getLegalProviders(),
        ]);
        if (!cancelled) {
          setWorkspaceData(data);
          setLegalProviders(providerData.providers);
        }
      } catch {
        if (!cancelled) setWorkspaceData(previewWorkspaceData);
      }
    }
    void loadWorkspace();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    workspaceRef.current?.scrollTo({ top: 0, behavior: "auto" });
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [activeCaseId, activeSection, caseView]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key === "Escape") {
        setSearchOpen(false);
        setTeamMenuOpen(false);
        setCaseMenuOpen(false);
        setContentPreview(null);
        if (!materialImportSaving) setMaterialImportOpen(false);
        if (!dingTalkConfigSaving) setDingTalkConfigOpen(false);
        if (!createSaving) setCreateDialog(null);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [createSaving, dingTalkConfigSaving, materialImportSaving]);

  useEffect(() => {
    const bridge = getWorkspaceBridge().agent;
    queueMicrotask(() => setRuntimeMode("local"));
    void bridge.getStatus()
      .then((status) => setRuntimeStatus(status))
      .catch(() => setRuntimeStatus({
        protocolVersion: "1.0",
        configured: false,
        connected: false,
        available: false,
        runtime: "qoder-agent-sdk-local",
        runtimeKind: "local",
        transport: "web-local-http",
        message: "Agent 服务暂不可用",
        capabilities: {
          streaming: true,
          tools: true,
          imageGeneration: false,
          artifactArchive: true,
          sessionResume: false,
          humanApproval: true,
        },
        runtimeLabel: "律枢 Agent",
        sdkVersion: "unknown",
        qoderCliVersion: "unknown",
        authMode: "待检查",
        mcpServers: mcpCatalog.map((server) => ({ ...server, status: "failed" })),
      }));

    return bridge.onEvent((event) => {
      if (activeRequestRef.current && event.requestId !== activeRequestRef.current) return;

      const pushLog = (entry: Omit<AgentLogEntry, "id" | "time">) => {
        agentLogSequenceRef.current += 1;
        const log: AgentLogEntry = {
          ...entry,
          id: `${event.requestId}-${agentLogSequenceRef.current}`,
          time: new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        };
        setAgentLogs((current) => [...current.slice(-119), log]);
      };

      if (event.type === "agent_context") {
        const workspaceWide = !event.matterId;
        pushLog({
          level: "info",
          event: "agent_context",
          sdkApi: "query() options",
          label: workspaceWide ? "启用全所检索范围与律师工作方法" : "锁定案件范围与律师工作方法",
          detail: `${event.resources?.length ?? 0} 个业务来源 · ${event.skills?.map((skill) => skill.name).join("、") || "等待 Skills 初始化"}`,
        });
      } else if (event.type === "agent_event" && event.event === "run.started") {
        pushLog({ level: "info", event: event.event, sdkApi: event.data?.sdkApi ?? "query()", label: event.data?.label ?? "启动 Qoder Agent", detail: event.data?.detail ?? "正在创建 SDK 会话" });
      } else if (event.type === "agent_event" && event.event === "skill.status") {
        pushLog({ level: "success", event: event.event, sdkApi: event.data?.sdkApi ?? "initializationResult()", label: `发现 ${event.data?.skills?.length ?? 0} 套项目 Skills`, detail: event.data?.skills?.map((skill) => skill.name).join("、") || "本次工作流未加载额外 Skill" });
      } else if (event.type === "agent_event" && event.event === "mcp.status") {
        const connectedCount = event.data?.servers?.filter((server) => ["connected", "ready"].includes(server.status)).length ?? 0;
        pushLog({ level: "success", event: event.event, sdkApi: event.data?.sdkApi ?? "mcpServerStatus()", label: `${connectedCount}/${event.data?.servers?.length ?? 0} 个 MCP 已连接`, detail: event.data?.servers?.map((server) => `${server.label ?? server.name}:${server.status}`).join(" · ") || "等待 MCP 状态" });
      } else if (event.type === "agent_event" && event.event === "run.ready") {
        pushLog({ level: "success", event: event.event, sdkApi: event.data?.sdkApi ?? "initializationResult()", label: event.data?.label ?? "Qoder Agent 已就绪", detail: event.data?.detail ?? "会话初始化完成" });
      } else if (event.type === "agent_event" && event.event === "tool.started") {
        pushLog({ level: "info", event: event.event, sdkApi: event.data?.sdkApi ?? "createSdkMcpServer() / tool()", label: event.data?.label ?? "调用律师工具", detail: `${event.data?.toolName ?? "unknown"} · ${event.data?.detail ?? "读取获准的案件资料"}` });
      } else if (event.type === "agent_event" && event.event === "tool.completed") {
        pushLog({ level: event.data?.ok === false ? "warning" : "success", event: event.event, sdkApi: event.data?.sdkApi ?? "tool() result", label: event.data?.ok === false ? "工具调用需要检查" : "工具调用完成", detail: `${event.data?.toolName ?? "unknown"}${event.data?.message ? ` · ${event.data.message}` : ""}` });
      } else if (event.type === "agent_event" && event.event === "message.delta" && !streamLogRecordedRef.current) {
        streamLogRecordedRef.current = true;
        pushLog({ level: "info", event: event.event, sdkApi: event.data?.sdkApi ?? "includePartialMessages", label: "开始接收流式回答", detail: "后续文本增量持续进入 Markdown 回答区，不逐 Token 写入日志" });
      } else if (event.type === "agent_event" && event.event === "diagnostic" && event.data?.message) {
        pushLog({ level: "warning", event: event.event, sdkApi: event.data?.sdkApi ?? "options.stderr", label: "SDK 诊断信息", detail: event.data.message });
      } else if (event.type === "result") {
        pushLog({
          level: event.isError ? "error" : "success",
          event: "result",
          sdkApi: "query() result",
          label: event.isError ? "Qoder Agent 执行未完成" : "Qoder Agent 执行完成",
          detail: `${event.durationMs ? `${(event.durationMs / 1_000).toFixed(1)} 秒` : "已结束"}${event.turns ? ` · ${event.turns} turns` : ""}${typeof event.credits === "number" ? ` · ${event.credits.toFixed(2)} credits` : ""}${event.sessionId ? ` · session ${event.sessionId.slice(0, 8)}` : ""}`,
        });
      } else if (event.type === "error") {
        pushLog({ level: "error", event: "error", sdkApi: "query()", label: "Qoder Agent 返回错误", detail: event.error || event.code || "未知错误" });
      }

      if (event.type === "agent_context") {
        const workspaceWide = !event.matterId;
        setLiveActivities((current) => current.length ? current : [{
          id: "agent-context",
          title: workspaceWide ? "已启用全所只读检索" : "已锁定当前案件上下文",
          detail: workspaceWide
            ? `${event.resources?.length ?? 0} 个业务来源 · 可跨案件、客户、待办与知识库检索`
            : `${event.resources?.length ?? 0} 个业务来源 · ${event.skills?.length ?? 0} 套律师工作方法`,
          time: "现在",
          kind: "done",
        }]);
        return;
      }

      if (event.type === "agent_event" && event.event === "mcp.status" && event.data?.servers) {
        setRuntimeStatus((current) => current ? { ...current, mcpServers: current.mcpServers.map((server) => {
          const next = event.data?.servers?.find((item) => item.name === server.name);
          return next ? { ...server, status: next.status, error: next.error } : server;
        }) } : current);
        return;
      }

      if (event.type === "agent_event" && event.event === "skill.status" && event.data?.skills) {
        setRuntimeStatus((current) => current ? { ...current, skills: event.data?.skills } : current);
        return;
      }

      if (event.type === "agent_event" && event.event === "run.ready") {
        setLiveActivities((current) => current.map((item) => item.id === "qoder-runtime" ? {
          ...item,
          title: event.data?.label ?? "案件分析服务已连接",
          detail: event.data?.detail ?? item.detail,
          kind: "done",
        } : item));
        return;
      }

      if (event.type === "agent_event" && event.event === "tool.started" && event.data?.toolName) {
        setLiveActivities((current) => {
          const next: LiveActivity = {
            id: event.data?.toolName ?? `tool-${current.length}`,
            title: event.data?.label ?? "调用律师工具",
            detail: event.data?.detail || "Agent 正在读取本次任务所需的授权资料",
            time: "现在",
            kind: "running",
          };
          const index = current.findIndex((item) => item.id === next.id);
          if (index < 0) return [...current, next];
          return current.map((item, itemIndex) => itemIndex === index ? { ...item, ...next } : item);
        });
        return;
      }

      if (event.type === "agent_event" && event.event === "tool.completed" && event.data?.toolName) {
        setLiveActivities((current) => current.map((item) => item.id === event.data?.toolName ? {
          ...item,
          kind: event.data?.ok === false ? "warning" : "done",
          time: new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
          detail: event.data?.ok === false ? (event.data?.message || "工具返回异常，已保留给律师复核") : item.detail,
        } : item));
        return;
      }

      if (event.type === "agent_event" && event.event === "message.delta" && event.data?.text) {
        setAgentOutput((current) => `${current}${event.data?.text ?? ""}`.slice(-12_000));
        return;
      }

      if (event.type === "result") {
        activeRequestRef.current = "";
        if (event.isError) {
          setTaskState(event.workflowId === "drafting" ? "review" : "idle");
          setToast(event.result || event.errors?.join("\n") || "Agent 执行未完成");
          return;
        }
        setLiveActivities((current) => current.map((item) => item.kind === "running" ? { ...item, kind: "done", time: "现在" } : item));
        if (event.workflowId === "drafting") {
          setTaskState("approved");
          setInspectorTab("documents");
          if (event.result) setAgentOutput(event.result);
          setToast("受控草稿已生成，并写入审计记录");
        } else {
          setTaskState(event.matterId ? "review" : "complete");
          if (event.result) setAgentOutput(event.result);
          setToast(event.matterId ? "分析完成，文书生成仍等待你的批准" : "全所检索完成，可以继续追问或进入具体案件");
        }
        return;
      }

      if (event.type === "error" || (event.type === "agent_event" && event.event === "auth.expired")) {
        activeRequestRef.current = "";
        setTaskState(event.workflowId === "drafting" ? "review" : "idle");
        setToast(event.type === "error" ? event.error || "Agent 执行失败" : "Agent 服务登录已失效，请重新登录");
      }
    });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function startTask(promptOverride?: string, matterIdOverride?: string) {
    const directAction = typeof promptOverride === "string";
    if (isBusy && !directAction) return;
    if (!directAction && taskState === "review") {
      setShowReview(true);
      return;
    }
    if (!directAction && taskState === "approved") {
      setInspectorTab("documents");
      setToast("已打开本次生成的文书");
      return;
    }

    const taskPrompt = (promptOverride ?? command).trim();
    if (!taskPrompt) return;
    const matterId = matterIdOverride ?? (matterContextActive ? activeCaseId : undefined);

    const agent = getWorkspaceBridge().agent;
    if (runtimeStatus && !runtimeStatus.available) {
      setToast(runtimeStatus.message || "Agent 服务暂不可用，请检查服务连接");
      return;
    }
    if (isBusy && activeRequestRef.current) {
      void agent.cancel(activeRequestRef.current);
      activeRequestRef.current = "";
    }

    setCommand("");
    setLastCommand(taskPrompt);
    setTaskState("running");
    setExpandedActivity(0);
    setAgentOutput("");
    agentLogSequenceRef.current = 1;
    streamLogRecordedRef.current = false;
    setAgentLogs([{
      id: `request-${agentLogSequenceRef.current}`,
      time: new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      level: "info",
      event: "request.submitted",
      sdkApi: "Agent Bridge",
      label: "任务已提交至 Qoder Agent 服务",
      detail: matterId ? `workflow=analysis · matter=${matterId}` : "workflow=analysis · scope=workspace",
    }]);
    setAgentLogsOpen(true);
    if (agentLayout === "collapsed") setAgentLayout("normal");
    setLiveActivities([{
      id: "qoder-runtime",
      title: matterId ? "准备案件分析" : "准备全所检索",
      detail: matterId ? "正在连接本次任务所需的案件、期限与法律资料" : "正在连接全部案件索引、客户档案、工作事项与知识库",
      time: "现在",
      kind: "running",
    }]);
    setToast("Agent 已开始执行律师工作流");
    try {
      const response = await agent.run({
        workflow: "analysis",
        ...(matterId ? { matterId } : {}),
        actorName: currentLawyerName,
        prompt: taskPrompt,
      });
      activeRequestRef.current = response.requestId;
    } catch (error) {
      setTaskState("idle");
      setToast(error instanceof Error ? error.message : "无法启动 Agent");
    }
  }

  async function approveDocuments() {
    setShowReview(false);

    if (!matterContextActive) {
      setToast("请先进入具体案件，再生成案件文书");
      return;
    }

    if (runtimeStatus && !runtimeStatus.available) {
      setToast("Agent 服务暂不可用，尚未写入任何文书");
      return;
    }
    setTaskState("drafting");
    setLiveActivities((current) => [...current, {
      id: "lawyer-approval",
      title: "已取得律师人工批准",
      detail: "仅允许写入受控草稿区，不允许发送或提交",
      time: "现在",
      kind: "done",
    }]);
    setToast("批准已记录，正在生成受控草稿");
    try {
      const response = await getWorkspaceBridge().agent.run({
        workflow: "drafting",
        matterId: activeCaseId,
        documentTypes: ["民事起诉状", "证据目录"],
        confirmed: true,
      });
      activeRequestRef.current = response.requestId;
    } catch (error) {
      setTaskState("review");
      setToast(error instanceof Error ? error.message : "文书工作流启动失败");
    }
  }

  function switchCase(caseId: string) {
    const nextCase = cases.find((item) => item.id === caseId);
    const nextMatter = workspaceData.matters.find((item) => item.id === caseId);
    if (activeRequestRef.current) {
      void getWorkspaceBridge().agent.cancel(activeRequestRef.current);
      activeRequestRef.current = "";
    }
    setActiveCaseId(caseId);
    setActiveSection("cases");
    setCaseView("detail");
    setTaskState("idle");
    setLiveActivities([]);
    setAgentOutput("");
    setLastCommand("");
    setCommand("");
    setShowReview(false);
    if (nextCase || nextMatter) setToast(`已切换至：${nextCase?.shortTitle ?? nextMatter?.title}`);
  }

  function enterWorkspaceSection(sectionId: string) {
    if (matterContextActive) {
      if (activeRequestRef.current) {
        void getWorkspaceBridge().agent.cancel(activeRequestRef.current);
        activeRequestRef.current = "";
      }
      setTaskState("idle");
      setLiveActivities([]);
      setAgentOutput("");
      setLastCommand("");
      setCommand("");
      setShowReview(false);
    }
    setActiveSection(sectionId);
    if (sectionId === "cases") setCaseView("list");
  }

  function openCreateDialog(kind: Exclude<CreateDialog, null>, clientId = "") {
    if (kind === "matter" && workspaceData.clients.length === 0) {
      setToast("请先建立客户档案，再创建案件");
      setCreateDialog("client");
      return;
    }
    setCreateDialogClientId(clientId);
    setCreateError("");
    setCreateDialog(kind);
  }

  function closeCreateDialog() {
    if (createSaving) return;
    setCreateDialog(null);
    setCreateDialogClientId("");
    setCreateError("");
  }

  async function createClient(input: CreateClientInput) {
    setCreateSaving(true);
    setCreateError("");
    try {
      const result = await getWorkspaceBridge().createClient(input);
      setWorkspaceData(result.workspace);
      setFocusedClientId(result.client.id);
      enterWorkspaceSection("clients");
      setCreateDialog(null);
      setToast(`客户“${result.client.name}”已创建 · 利冲${result.conflictCheck.status}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "客户保存失败");
    } finally {
      setCreateSaving(false);
    }
  }

  async function createMatter(input: CreateMatterInput) {
    setCreateSaving(true);
    setCreateError("");
    try {
      const result = await getWorkspaceBridge().createMatter(input);
      setWorkspaceData(result.workspace);
      setCreateDialog(null);
      switchCase(result.matter.id);
      setToast(`${result.matter.number} 已创建 · 利冲${result.conflictCheck.status}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "案件创建失败");
    } finally {
      setCreateSaving(false);
    }
  }

  async function createLead(input: CreateLeadInput) {
    setCreateSaving(true);
    setCreateError("");
    try {
      const result = await getWorkspaceBridge().createLead(input);
      setWorkspaceData(result.workspace);
      setCreateDialog(null);
      setToast(`商机“${result.lead.company}”已创建`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "商机保存失败");
    } finally {
      setCreateSaving(false);
    }
  }

  function openMaterialImport() {
    setMaterialImportError("");
    setMaterialImportOpen(true);
    setCaseMenuOpen(false);
  }

  async function importMaterials({ files, category, note }: { files: File[]; category: string; note: string }) {
    setMaterialImportSaving(true);
    setMaterialImportError("");
    try {
      const result = await getWorkspaceBridge().importMatterMaterials(activeCaseId, files.map((file) => ({
        name: file.name,
        category,
        mimeType: file.type,
        size: file.size,
        note,
      })));
      const previews = await Promise.all(result.materials.map(async (material, index) => ({
        ...material,
        preview: await localMaterialPreview(files[index], category, note).catch(() => `# ${material.name}\n\n资料已进入当前案件文档索引。`),
      })));
      setWorkspaceData(result.workspace);
      setImportedMaterials((current) => ({
        ...current,
        [activeCaseId]: [...previews, ...(current[activeCaseId] ?? [])],
      }));
      setInspectorTab("documents");
      setMaterialImportOpen(false);
      setToast(`已导入 ${previews.length} 份资料并更新案件索引`);
    } catch (error) {
      setMaterialImportError(error instanceof Error ? error.message : "资料导入失败");
    } finally {
      setMaterialImportSaving(false);
    }
  }

  function createContentReference(source: string, subject: string): ContentReference {
    const matterNumber = activeMatter?.number ?? "LS-2026-0813";
    const record = isSeedMatter ? findHuachenSource(source) : undefined;
    if (record) {
      const sourceName = (record.label.split("·")[1]?.trim() ?? record.id).replace(/\.(pdf|xlsx?|docx?|md)$/i, "");
      const recordBody = record.markdown.replace(/^# [^\n]+\n+/, "");
      return {
        label: record.label,
        detail: `${record.id} · ${record.documentDate} · ${record.integrity}`,
        filenameBase: `${matterNumber}-${record.id}-${sourceName}`,
        markdown: [
          `# ${record.label}`,
          "",
          "> **演示卷宗声明：** 以下主体和交易均为虚构；材料结构、核查字段与勾稽关系按真实卷宗编制。",
          "",
          `- 案件：${activeCase.shortTitle}`,
          `- 内部案号：${matterNumber}`,
          `- 关联内容：${subject}`,
          `- 形成日期：${record.documentDate}`,
          `- 保管位置：${record.custodian}`,
          `- 完整性状态：${record.integrity}`,
          "",
          "## 材料内容",
          "",
          recordBody,
          "",
          "> 正式提交前必须核对纸质原件、电子数据原始载体、证明目的及届时有效的法律依据。",
          "",
        ].join("\n"),
      };
    }
    return {
      label: source,
      detail: `${subject}引用 · ${matterNumber} 文档索引`,
      filenameBase: `${matterNumber}-${source}-引用摘录`,
      markdown: [
        `# ${source}｜材料索引记录`,
        "",
        `- 案件：${activeCase.shortTitle}`,
        `- 内部案号：${matterNumber}`,
        `- 关联内容：${subject}`,
        `- 业务摘要：${activeMatter?.summary ?? "等待主办律师补充"}`,
        "- 复核状态：已登记索引，原文和原件状态待核",
        "",
        "## 索引说明",
        "",
        "该引用来自当前案件的演示文档索引。接入正式文档库后，此处应返回原文件、版本号、页码、哈希值、保管人及电子数据提取记录。",
        "",
        "> 本记录不虚构原文内容，也不替代正式电子卷宗中的原始文件。",
        "",
      ].join("\n"),
    };
  }

  function timelineSourceLabels(event: CaseTimelineEvent, index: number) {
    return event.sources?.length
      ? event.sources
      : [`${activeMatter?.number ?? activeCaseId} · 时间线材料 ${index + 1}`, `${activeMatter?.clientName ?? "客户"} · 对应日期沟通记录`];
  }

  function previewDownloadMarkdown(preview: ContentPreview) {
    const matterNumber = activeMatter?.number ?? "LS-2026-0813";
    const metadata = preview.metadata?.map((item) => `- ${item.label}：${item.value}`).join("\n") ?? "";
    const references = preview.references?.map((reference) => `- ${reference.label}`).join("\n") ?? "";
    return [
      `# ${preview.title}`,
      "",
      `- 内容类型：${preview.kicker}`,
      `- 案件：${activeCase.shortTitle}`,
      `- 案号：${matterNumber}`,
      preview.subtitle ? `- 版本信息：${preview.subtitle}` : "",
      metadata,
      "",
      preview.markdown,
      references ? "\n## 引用资料\n" : "",
      references,
      "",
      "> 内容来自当前案件资料与业务记录，仍需主办律师核对原件及最终版本。",
      "",
    ].filter(Boolean).join("\n");
  }

  async function downloadContentPreview(format: AgentExportFormat) {
    if (!contentPreview || contentExportingFormat) return;
    setContentExportingFormat(format);
    try {
      const filename = await downloadContentArtifact(format, {
        filenameBase: contentPreview.filenameBase ?? `${activeMatter?.number ?? "LS-2026-0813"}-${contentPreview.title}`,
        markdown: previewDownloadMarkdown(contentPreview),
      });
      setToast(`已下载 ${filename}`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "内容下载失败");
    } finally {
      setContentExportingFormat(null);
    }
  }

  async function downloadContentReference(reference: ContentReference) {
    if (contentReferenceDownloading) return;
    setContentReferenceDownloading(reference.filenameBase);
    try {
      const filename = await downloadContentArtifact("md", { filenameBase: reference.filenameBase, markdown: reference.markdown });
      setToast(`已下载 ${filename}`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "引用摘录下载失败");
    } finally {
      setContentReferenceDownloading("");
    }
  }

  function openFactPreview(label: string, value: string, index: number) {
    const sources = isSeedMatter
      ? (huachenFactSourceLabels[index] ?? [huachenSourceLabels["MAT-001"]])
      : [`${activeMatter?.number ?? activeCaseId} · 文档索引`, `${activeMatter?.clientName ?? "客户"} · 案件访谈记录`];
    setContentPreview({
      kicker: "关键事实",
      title: label,
      subtitle: `${activeMatter?.number ?? "LS-2026-0813"} · 事实项 ${String(index + 1).padStart(2, "0")}`,
      metadata: [{ label: "核验状态", value: isSeedMatter && index >= 3 ? "存在差异，待律师复核" : "已建立来源链" }, { label: "引用材料", value: `${sources.length} 份` }, { label: "当前案件", value: activeCase.shortTitle }],
      markdown: `## 事实内容\n\n${value}\n\n## 对应来源\n\n${sources.map((source) => `- ${source}`).join("\n")}\n\n> 该事实将作为 Agent 分析的可追溯输入；最终认定仍由主办律师完成。`,
      references: sources.map((source) => createContentReference(source, label)),
      filenameBase: `${activeMatter?.number ?? "LS-2026-0813"}-事实-${label}`,
    });
  }

  function openEvidencePreview(row: { label: string; score: number; status: string; detail: string; sources: string[] }) {
    setContentPreview({
      kicker: "证据核查",
      title: row.label,
      subtitle: `${activeMatter?.number ?? "LS-2026-0813"} · 证据完整度 ${row.score}%`,
      metadata: [{ label: "完整度", value: `${row.score}%` }, { label: "核查状态", value: row.status }],
      markdown: `## 核查意见\n\n${row.detail}\n\n## 关联资料\n\n${row.sources.map((source) => `- ${source}`).join("\n")}\n\n## 律师处理建议\n\n${row.score < 70 ? "建议在起草或提交前完成补证，并核对原件、签章及形成时间。" : "现有材料基本支持该待证事项，仍需在提交前核对原件一致性。"}`,
      references: row.sources.map((source) => createContentReference(source, row.label)),
      filenameBase: `${activeMatter?.number ?? "LS-2026-0813"}-证据核查-${row.label}`,
    });
  }

  function openDocumentPreview(name: string, state: string) {
    const genericBody = `# ${name}\n\n## 当前案件\n\n${activeCase.shortTitle}（${activeMatter?.number ?? "LS-2026-0813"}）\n\n## 内容摘要\n\n${activeMatter?.summary ?? "该文书已关联案件事实、材料来源与办理节点。"}\n\n> 当前版本状态：${state}。内容仍需主办律师复核。`;
    const sources = documentReferenceLabels[name] ?? [`${activeMatter?.number ?? "LS-2026-0813"} · 案件材料索引`];
    setContentPreview({
      kicker: "案件文书",
      title: `《${name}》`,
      subtitle: `${activeMatter?.number ?? "LS-2026-0813"} · ${state}`,
      metadata: [{ label: "版本状态", value: state }, { label: "事实来源", value: `${sources.length} 项` }, { label: "卷宗性质", value: isSeedMatter ? "拟真演示卷宗" : "案件工作区" }],
      markdown: isSeedMatter ? (documentBodies[name] ?? genericBody) : genericBody,
      references: sources.map((source) => createContentReference(source, name)),
      filenameBase: `${activeMatter?.number ?? "LS-2026-0813"}-${name}`,
    });
  }

  function openImportedMaterial(material: ImportedMaterialPreview) {
    setContentPreview({
      kicker: material.category,
      title: material.name,
      subtitle: `${material.sourceId} · ${material.status}`,
      metadata: [{ label: "资料分类", value: material.category }, { label: "文件类型", value: material.mimeType || "未知格式" }, { label: "索引状态", value: material.status }],
      markdown: material.preview,
      filenameBase: `${activeMatter?.number ?? "LS-2026-0813"}-${material.name}`,
    });
  }

  function openCaseOverview() {
    setCaseMenuOpen(false);
    const seedOverview = `## 案件摘要\n\n2023 年 3 月，原被告签署设备采购合同，含税总价 **3,200,000 元**。原告完成 12 批交付及安装终验后，银行实际收款 **720,000 元**，现按银行到账口径主张本金 **2,480,000 元**。对方未盖章账表另列 **120,000 元市场支持费暂抵**，构成本案金额与证据审查的核心争议。\n\n## 关键办理参数\n\n- 合同编号：${huachenMatterProfile.contractNumber}\n- 最迟付款日：${huachenMatterProfile.paymentDueDate}\n- 违约金暂计日：${huachenMatterProfile.asOfDate}\n- 暂计违约金：${huachenMatterProfile.provisionalInterest.toLocaleString("zh-CN")} 元（${huachenMatterProfile.provisionalInterestDays} 日）\n- 暂计诉讼标的：${huachenMatterProfile.provisionalClaimTotal.toLocaleString("zh-CN")} 元\n\n## 当前优先动作\n\n1. 固化 2023 年 12 月 29 日邮件的 .eml 原文件及邮件头；\n2. 核对 12 份送货单、终验报告和经办人授权原件；\n3. 查清 120,000 元抵销项目是否存在合同、结算单或会计依据；\n4. 由主办律师复核诉讼时效、管辖及财产保全方案。\n\n> 本案及当事人均为虚构演示；上述信息不可直接用于真实立案。`;
    const sources = isSeedMatter
      ? [huachenSourceLabels["DOC-001"], huachenSourceLabels["DOC-018"], huachenSourceLabels["DOC-019"], huachenSourceLabels["DOC-027"], huachenSourceLabels["MAT-001"]]
      : [];
    setContentPreview({
      kicker: "案件信息",
      title: activeCase.title,
      subtitle: `${activeMatter?.number ?? "LS-2026-0813"} · ${activeCase.type}`,
      metadata: [{ label: "办理阶段", value: activeCase.phase }, { label: "主办律师", value: activeMatter?.owner ?? "陈予安" }, { label: "下一期限", value: activeCase.deadline }],
      markdown: isSeedMatter ? seedOverview : `## 案件摘要\n\n${activeMatter?.summary ?? "等待主办律师补充案件摘要。"}\n\n## 当前数据\n\n- 案件材料：${activeCase.materials} 份\n- 待补证：${activeCase.missing} 项\n- 涉案金额：${activeCase.amount}\n- 协作团队：${activeMatter?.team.join("、") ?? "主办律师"}`,
      references: sources.map((source) => createContentReference(source, "案件信息")),
      filenameBase: `${activeMatter?.number ?? "LS-2026-0813"}-案件摘要`,
    });
  }

  function exportCaseSummary() {
    setCaseMenuOpen(false);
    const number = activeMatter?.number ?? "LS-2026-0813";
    const genericSummary = `# ${activeCase.title}\n\n- 内部案号：${number}\n- 类型：${activeCase.type}\n- 阶段：${activeCase.phase}\n- 主办律师：${activeMatter?.owner ?? "待分配"}\n- 下一期限：${activeCase.deadline}\n- 材料：${activeCase.materials} 份\n- 待补证：${activeCase.missing} 项\n\n## 摘要\n\n${activeMatter?.summary ?? "等待主办律师补充案件摘要。"}\n`;
    downloadTextFile(`${number}-案件摘要.md`, isSeedMatter ? documentBodies["案件一页纸"] : genericSummary);
    setToast("案件摘要已下载");
  }

  async function copyMatterNumber() {
    setCaseMenuOpen(false);
    try {
      await navigator.clipboard.writeText(activeMatter?.number ?? "LS-2026-0813");
      setToast("案号已复制");
    } catch {
      setToast("当前浏览器未开放剪贴板权限");
    }
  }

  function openClient(clientId: string) {
    setFocusedClientId(clientId);
    enterWorkspaceSection("clients");
    setSearchOpen(false);
  }

  async function updateWorkItem(workItemId: string, status: WorkItem["status"]) {
    try {
      const result = await getWorkspaceBridge().updateWorkItem(workItemId, { status });
      setWorkspaceData(result.workspace);
      setToast(status === "done" ? "工作项已完成并保存" : "工作项已进入处理中");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "工作项更新失败");
    }
  }

  async function executeWorkItem(item: WorkItem) {
    if (item.status === "done") return;
    if (item.status === "doing") {
      await updateWorkItem(item.id, "done");
      return;
    }
    await updateWorkItem(item.id, "doing");
    switchCase(item.matterId);
    await startTask(`${item.title}\n\n${item.detail}`, item.matterId);
  }

  function currentArtifactInput() {
    return {
      contextLabel: matterContextActive ? "案件" : "工作范围",
      contextTitle: matterContextActive ? activeCase.shortTitle : "争议解决组 · 全所工作台",
      contextReference: matterContextActive ? activeMatter?.number ?? "LS-2026-0813" : "全部可访问案件、客户、待办与知识库",
      prompt: lastCommand || command,
      answer: agentOutput,
    };
  }

  async function exportAgentAnswer(format: AgentExportFormat) {
    if (!agentOutput.trim() || exportingFormat) return;
    setExportingFormat(format);
    try {
      const filename = await downloadAgentArtifact(format, currentArtifactInput());
      setToast(`已下载 ${filename}`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Agent 回答下载失败");
    } finally {
      setExportingFormat(null);
    }
  }

  async function openDingTalkShare() {
    setDingTalkError("");
    try {
      const status = await getWorkspaceBridge().getDingTalkWebhookStatus();
      setDingTalkStatus(status);
      if (!status.configured) {
        setDingTalkResumeShare(true);
        setDingTalkConfigError("");
        setDingTalkConfigOpen(true);
        return;
      }
      setDingTalkShareOpen(true);
    } catch (error) {
      setDingTalkStatus(null);
      setDingTalkResumeShare(true);
      setDingTalkConfigError(error instanceof Error ? error.message : "无法读取钉钉 Webhook 状态");
      setDingTalkConfigOpen(true);
    }
  }

  async function openDingTalkConfig() {
    setDingTalkResumeShare(false);
    setDingTalkConfigError("");
    setDingTalkConfigOpen(true);
    try {
      setDingTalkStatus(await getWorkspaceBridge().getDingTalkWebhookStatus());
    } catch (error) {
      setDingTalkConfigError(error instanceof Error ? error.message : "无法读取钉钉配置状态");
    }
  }

  async function saveDingTalkConfig(input: DingTalkConfigurationInput) {
    setDingTalkConfigSaving(true);
    setDingTalkConfigError("");
    try {
      const status = await getWorkspaceBridge().configureDingTalkWebhook(input);
      setDingTalkStatus(status);
      setDingTalkConfigOpen(false);
      setToast(`钉钉已配置：${status.destinationLabel}`);
      if (dingTalkResumeShare && agentOutput.trim()) setDingTalkShareOpen(true);
      setDingTalkResumeShare(false);
    } catch (error) {
      setDingTalkConfigError(error instanceof Error ? error.message : "钉钉配置保存失败");
    } finally {
      setDingTalkConfigSaving(false);
    }
  }

  async function sendAgentAnswerToDingTalk() {
    if (!dingTalkStatus?.configured || dingTalkSending) return;
    setDingTalkSending(true);
    setDingTalkError("");
    try {
      const result = await getWorkspaceBridge().sendDingTalkWebhook({
        title: `${matterContextActive ? activeCase.shortTitle : "全所工作台"} · Agent 工作结果`,
        markdown: createAgentMarkdown(currentArtifactInput()),
        confirmed: true,
      });
      setDingTalkShareOpen(false);
      setToast(`已通过 Webhook 发送至${result.destinationLabel}`);
    } catch (error) {
      setDingTalkError(error instanceof Error ? error.message : "钉钉 Webhook 发送失败");
    } finally {
      setDingTalkSending(false);
    }
  }

  async function searchLegalCases(query: string): Promise<LegalSearchResponse> {
    return getWorkspaceBridge().searchLegalCases({ query, limit: 10 });
  }

  const agentActivities: AgentActivity[] = taskState === "idle" ? [] : displayActivities.map((activity) => ({
    ...activity,
    kind: activity.kind as AgentActivity["kind"],
  }));

  return (
    <div className={`law-app agent-${agentLayout}`}>
      <aside className="sidebar" aria-label="主导航">
        <div className="brand-row">
          <img className="brand-mark" src="./favicon.svg" alt="" aria-hidden="true" />
          <div>
            <strong>律枢</strong>
            <span>Legal Agent Workspace</span>
          </div>
        </div>

        <div className="sidebar-team-control" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setTeamMenuOpen(false); }}>
          <button type="button" className="sidebar-team-picker" aria-haspopup="listbox" aria-expanded={teamMenuOpen} onClick={() => setTeamMenuOpen((current) => !current)}>
            <span><small>当前团队</small><strong>争议解决组</strong></span><b aria-hidden="true">{teamMenuOpen ? "⌃" : "⌄"}</b>
          </button>
          {teamMenuOpen && (
            <div className="sidebar-team-menu" role="listbox" aria-label="选择团队">
              <button type="button" role="option" aria-selected="true" onClick={() => { setTeamMenuOpen(false); setToast("已进入争议解决组"); }}>
                <span>✓</span><span><strong>争议解决组</strong><small>18 位成员 · 100 件办理中案件</small></span>
              </button>
              <p>当前账号仅加入这一个团队。</p>
            </div>
          )}
        </div>
        <button type="button" className="sidebar-search" onClick={() => setSearchOpen(true)}>
          <span aria-hidden="true">⌕</span><span>全局搜索</span><kbd>⌘K</kbd>
        </button>

        <nav className="main-nav">
          {[
            ["today", "今", "今日工作"],
            ["cases", "案", "案件"],
            ["clients", "客", "客户"],
            ["knowledge", "库", "知识库"],
            ["capabilities", "能", "数据与能力"],
          ].map(([id, icon, label]) => (
            <button
              type="button"
              aria-label={label}
              title={label}
              className={activeSection === id ? "nav-item active" : "nav-item"}
              key={id}
              onClick={() => {
                enterWorkspaceSection(id);
              }}
            >
              <span className="nav-glyph" aria-hidden="true">{icon}</span>
              <span>{label}</span>
              {id === "today" && <span className="nav-count">{workspaceData.workItems.filter((item) => item.status !== "done").length}</span>}
              {id === "capabilities" && <span className="nav-count">5</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-rule" />
        <div className="section-label">最近案件</div>
        <div className="case-list">
          {recentCases.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-label={`${item.shortTitle} · ${item.type}`}
              title={item.shortTitle}
              className={matterContextActive && activeCaseId === item.id ? "case-link selected" : "case-link"}
              onClick={() => switchCase(item.id)}
            >
              <span className="case-avatar" aria-hidden="true">{item.initials}</span>
              <span className="case-link-copy">
                <strong>{item.shortTitle}</strong>
                <small>{item.type}</small>
              </span>
            </button>
          ))}
        </div>

        <div className="sidebar-spacer" />
        <button
          type="button"
          className="new-case-button"
          onClick={() => openCreateDialog("matter")}
        >
          <span aria-hidden="true">＋</span>
          新建案件
        </button>
        <div className="sidebar-profile-card">
          <button type="button" className="sidebar-profile-main" onClick={() => setToast("当前用户：陈律师") }>
            <span className="profile-avatar">陈</span><span><strong>陈律师</strong><small>争议解决组 · 合伙人</small></span><b>⌄</b>
          </button>
          <button type="button" className="sidebar-notification" aria-label="通知" onClick={() => setToast("你有 3 项待处理提醒") }><span>铃</span><b>3</b></button>
        </div>
        <div className="secure-note"><span aria-hidden="true">盾</span> 案件空间 · 关键操作已审计</div>
      </aside>

      <div className="workspace" ref={workspaceRef}>
        {activeSection === "today" && (
          <TodayWorkspace data={workspaceData} onOpenMatter={switchCase} onExecuteWorkItem={executeWorkItem} />
        )}

        {activeSection === "cases" && caseView === "list" && (
          <CasesWorkspace data={workspaceData} onOpenMatter={switchCase} onCreateMatter={() => openCreateDialog("matter")} />
        )}

        {activeSection === "clients" && (
          <ClientsWorkspace
            key={focusedClientId || "client-directory"}
            data={workspaceData}
            onOpenMatter={switchCase}
            focusedClientId={focusedClientId}
            onCreateClient={() => openCreateDialog("client")}
            onCreateMatter={(clientId) => openCreateDialog("matter", clientId)}
            onCreateLead={() => openCreateDialog("lead")}
          />
        )}

        {activeSection === "knowledge" && (
          <KnowledgeWorkspace data={workspaceData} providers={legalProviders} onSearch={searchLegalCases} />
        )}

        {activeSection === "capabilities" && (
          <CapabilityCenter
            runtimeMode={runtimeMode}
            runtimeStatus={runtimeStatus}
            onStartDemo={() => {
              const demoPrompt = "完成立案前核查，并列出补证清单";
              switchCase("huachen");
              void startTask(demoPrompt, "huachen");
            }}
          />
        )}

        {activeSection === "cases" && caseView === "detail" && (
        <div className="case-layout">
          <main className="case-main">
            <div className="case-heading-row">
              <div>
                <div className="eyebrow">案件工作区 / {activeCase.phase}</div>
                <h1>{activeCase.title}</h1>
                <div className="case-subtitle">
                  <span className="status-dot" /> {activeMatter?.status ?? "审查中"}
                  <span className="separator">·</span>
                  {activeCase.type}
                  <span className="separator">·</span>
                  案号 {activeMatter?.number ?? "LS-2026-0813"}
                </div>
              </div>
              <div className="heading-actions">
                <button type="button" className="secondary-button import-material-button" onClick={openMaterialImport}>导入资料</button>
                <div className="case-more-control" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setCaseMenuOpen(false); }}>
                  <button type="button" className="more-button" aria-label="更多操作" aria-haspopup="menu" aria-expanded={caseMenuOpen} onClick={() => setCaseMenuOpen((current) => !current)}>•••</button>
                  {caseMenuOpen && (
                    <div className="case-more-menu" role="menu">
                      <button type="button" role="menuitem" onClick={openCaseOverview}><span>案</span><span><strong>查看案件信息</strong><small>摘要、团队与关键期限</small></span></button>
                      <button type="button" role="menuitem" onClick={exportCaseSummary}><span>↓</span><span><strong>导出案件摘要</strong><small>下载 Markdown 文件</small></span></button>
                      <button type="button" role="menuitem" onClick={() => void copyMatterNumber()}><span>号</span><span><strong>复制案号</strong><small>{activeMatter?.number ?? "LS-2026-0813"}</small></span></button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <section className="metric-strip" aria-label="案件概览">
              <div className="metric-item">
                <span>涉案金额</span><strong>{activeCase.amount}</strong><small>合同标的</small>
              </div>
              <div className="metric-item">
                <span>案件材料</span><strong>{activeCase.materials}</strong><small>{activeCase.materials ? "已完成索引" : "等待导入"}</small>
              </div>
              <div className="metric-item warning-metric">
                <span>待补证</span><strong>{activeCase.missing}</strong><small>{activeCase.missing ? "需完成首轮核查" : "暂无缺口"}</small>
              </div>
              <div className="metric-item deadline-metric">
                <span>下一期限</span><strong>{activeCase.deadline}</strong><small>{activeMatter?.phase ?? "办理节点"}</small>
              </div>
            </section>

            <section className="analysis-panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title-row">
                    <h2>案件分析</h2>
                    <span className="agent-label">Agent 辅助</span>
                    <span className={`runtime-badge ${runtimeMode}`}>
                      {runtimeMode === "checking" && "正在检查业务服务"}
                      {runtimeMode === "local" && `${runtimeStatus?.mcpServers.filter((item) => ["connected", "ready"].includes(item.status)).length ?? 3} 项服务可用`}
                      {runtimeMode === "preview" && "业务服务未连接"}
                    </span>
                  </div>
                  <p>仅在你点击执行后读取当前案件的必要资料；其他客户和案件默认不可见。</p>
                </div>
                <button type="button" className="quiet-button" onClick={() => { setAgentLogsOpen(true); if (agentLayout === "collapsed") setAgentLayout("normal"); }}>查看完整记录</button>
              </div>

              <div className="mcp-strip" aria-label="业务服务连接状态">
                {displayMcpServers.map((server) => {
                  const connected = runtimeMode === "local" && ["ready", "connected"].includes(server.status ?? "ready");
                  return (
                    <button
                      type="button"
                      key={server.name}
                      className={connected ? "mcp-pill connected" : "mcp-pill"}
                      onClick={() => setToast(`${server.label} · ${server.mode} · ${connected ? "当前可用" : "需要授权或检查"}`)}
                    >
                      <span className="mcp-status-dot" aria-hidden="true" />
                      <span><strong>{server.label}</strong><small>{server.mode}</small></span>
                    </button>
                  );
                })}
              </div>

              <div className="activity-list">
                {displayActivities.map((activity, index) => {
                  const visual = activity.kind as AgentActivity["kind"];
                  const isExpanded = expandedActivity === index;
                  const activityKey = "id" in activity && typeof activity.id === "string" ? activity.id : activity.title;
                  return (
                    <button
                      type="button"
                      className={isExpanded ? "activity-row expanded" : "activity-row"}
                      key={activityKey}
                      onClick={() => setExpandedActivity(isExpanded ? -1 : index)}
                    >
                      <span className={`activity-node ${visual}`} aria-hidden="true">
                        {visual === "done" ? "✓" : visual === "warning" ? "!" : visual === "running" ? "↻" : "·"}
                      </span>
                      <span className="activity-content">
                        <span className="activity-title">{activity.title}</span>
                        {isExpanded && <span className="activity-detail">{activity.detail}</span>}
                      </span>
                      <span className="activity-time">{activity.time}</span>
                      <span className="row-chevron" aria-hidden="true">{isExpanded ? "⌃" : "⌄"}</span>
                    </button>
                  );
                })}
              </div>

              {agentOutput && (
                <div className="agent-output" aria-live="polite">
                  <div><span aria-hidden="true">✦</span><strong>Agent 实时分析</strong><small>输出仍需律师复核</small></div>
                  <MarkdownContent>{agentOutput}</MarkdownContent>
                </div>
              )}

              <div className="timeline-block">
                <div className="timeline-header">
                  <div><strong>关键事实时间线</strong><span>{activeTimeline.length} 个节点 · 关联 {timelineMaterialCount} 份材料</span></div>
                  <button type="button" onClick={() => setContentPreview({
                    kicker: "事实时间线",
                    title: `${activeCase.shortTitle} · 完整时间线`,
                    subtitle: `${activeTimeline.length} 个节点 · ${activeMatter?.number ?? "LS-2026-0813"}`,
                    markdown: activeTimeline.map((event, index) => `## ${event.date} · ${event.title}\n\n${event.meta}\n\n**对应来源**\n\n${timelineSourceLabels(event, index).map((source) => `- ${source}`).join("\n")}`).join("\n\n---\n\n"),
                    references: Array.from(new Set(activeTimeline.flatMap((event, index) => timelineSourceLabels(event, index))))
                      .map((source) => createContentReference(source, "完整事实时间线")),
                    filenameBase: `${activeMatter?.number ?? "LS-2026-0813"}-完整事实时间线`,
                  })}>展开时间线 →</button>
                </div>
                <div className="timeline">
                  {activeTimeline.map((event, index) => (
                    <button
                      type="button"
                      className="timeline-event"
                      key={event.title}
                      onClick={() => {
                        const sources = timelineSourceLabels(event, index);
                        setContentPreview({
                          kicker: "事实时间线",
                          title: event.title,
                          subtitle: event.date,
                          markdown: `## 事件内容\n\n${event.meta}\n\n## 关联资料\n\n${sources.map((source) => `- ${source}`).join("\n")}\n\n> 该节点已进入案件事实时间线，仍需律师核对原始材料。`,
                          references: sources.map((source) => createContentReference(source, event.title)),
                          filenameBase: `${activeMatter?.number ?? "LS-2026-0813"}-事实时间线-${event.title}`,
                        });
                      }}
                    >
                      <span className="event-date">{event.date}</span>
                      <span className="timeline-dot" aria-hidden="true" />
                      {index < activeTimeline.length - 1 && <span className="timeline-line" aria-hidden="true" />}
                      <span className="event-symbol" aria-hidden="true">{event.symbol}</span>
                      <strong>{event.title}</strong>
                      <small>{event.meta}</small>
                    </button>
                  ))}
                </div>
              </div>
            </section>

          </main>

          <aside className="inspector" aria-label="案件详情">
            <div className="inspector-tabs" role="tablist" aria-label="案件信息分类">
              {[
                ["facts", "事实"],
                ["evidence", "证据"],
                ["documents", "文书"],
              ].map(([id, label]) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === id}
                  className={inspectorTab === id ? "active" : ""}
                  key={id}
                  onClick={() => setInspectorTab(id as InspectorTab)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="inspector-content">
              {inspectorTab === "evidence" && (
                <>
                  <section className="evidence-section">
                    <div className="inspector-heading">
                      <div><h2>证据完整度</h2><span>基于当前 {activeCase.materials} 份材料</span></div>
                      <span className="overall-score">{overallEvidenceScore}%</span>
                    </div>
                    <div className="evidence-table-head"><span>待证事项</span><span>完整度</span><span>状态</span></div>
                    <div className="evidence-list">
                      {activeEvidenceRows.map((row) => (
                        <button
                          type="button"
                          key={row.id}
                          className={selectedEvidenceId === row.id ? "evidence-row selected" : "evidence-row"}
                          onClick={() => { setSelectedEvidenceId(row.id); openEvidencePreview(row); }}
                        >
                          <span className="evidence-name"><b aria-hidden="true">{row.label.slice(0, 1)}</b>{row.label}</span>
                          <span className="progress-wrap"><span><i className={`progress-fill ${row.tone}`} style={{ width: `${row.score}%` }} /></span><small>{row.score}%</small></span>
                          <span className={`status-chip ${row.tone}`}>{row.status}</span>
                        </button>
                      ))}
                    </div>
                    <div className="evidence-detail">
                      <div className="detail-title"><span className={`detail-dot ${selectedEvidence.tone}`} />{selectedEvidence.label}</div>
                      <p>{selectedEvidence.detail}</p>
                      <div className="source-list">
                        {selectedEvidence.sources.map((source) => (
                          <button type="button" key={source} onClick={() => openEvidencePreview(selectedEvidence)}>{source}<span>↗</span></button>
                        ))}
                      </div>
                    </div>
                  </section>
                </>
              )}

              {inspectorTab === "facts" && (
                <section className="facts-section">
                  <div className="inspector-heading"><div><h2>关键事实</h2><span>已登记 {activeFactItems.length} 项</span></div><span className="verified-mark">✓</span></div>
                  <div className="fact-list">
                    {activeFactItems.map(([label, value], index) => (
                      <button type="button" key={label} onClick={() => openFactPreview(label, value, index)}>
                        <span className="fact-index">0{index + 1}</span><span><strong>{label}</strong><small>{value}</small></span><span>↗</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {inspectorTab === "documents" && (
                <section className="documents-section">
                  <div className="inspector-heading"><div><h2>案件文书</h2><span>4 份工作成果</span></div><button type="button" onClick={() => setToast("新建文书模板选择器已打开")}>＋ 新建</button></div>
                  <div className="document-list">
                    {documentItems.map((document) => {
                      const isApproved = taskState === "approved" && (document.name === "起诉状" || document.name === "证据目录");
                      const state = isApproved ? "已生成" : document.state;
                      return (
                        <button type="button" key={document.name} onClick={() => openDocumentPreview(document.name, state)}>
                          <span className="document-icon" aria-hidden="true">文</span>
                          <span><strong>{document.name}</strong><small>{state} · {document.updated}</small></span>
                          <span aria-hidden="true">›</span>
                        </button>
                      );
                    })}
                  </div>
                  {(importedMaterials[activeCaseId]?.length ?? 0) > 0 && (
                    <div className="imported-document-block">
                      <span>本次导入资料</span>
                      {importedMaterials[activeCaseId].map((material) => (
                        <button type="button" key={material.id} onClick={() => openImportedMaterial(material)}>
                          <span className="document-icon" aria-hidden="true">资</span><span><strong>{material.name}</strong><small>{material.category} · {material.status}</small></span><span>›</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <button type="button" className="export-button" onClick={() => setToast("案件成果包已准备导出")}>导出案件成果包</button>
                </section>
              )}

              <section className={taskState === "approved" ? "approval-card approved" : taskState === "drafting" ? "approval-card drafting" : "approval-card"}>
                <div className="approval-header">
                  <span className="approval-icon" aria-hidden="true">{taskState === "approved" ? "✓" : taskState === "drafting" ? "↻" : draftingAvailable ? "!" : "锁"}</span>
                  <div>
                    <span>{taskState === "approved" ? "已完成" : taskState === "drafting" ? "正在生成" : draftingAvailable ? "需要你的确认" : "等待案件核查"}</span>
                    <small>{taskState === "approved" ? "操作已记录至审计日志" : taskState === "drafting" ? "仅写入本地草稿目录" : draftingAvailable ? "高影响操作不会自动执行" : "先通过右侧 Agent 完成立案前核查"}</small>
                  </div>
                </div>
                <h3>{taskState === "approved" ? "《起诉状》与《证据目录》已生成" : taskState === "drafting" ? "正在写入两份可审计草稿" : draftingAvailable ? "生成《起诉状》与《证据目录》" : "文书写入尚未开放"}</h3>
                <p>{taskState === "approved" ? "文书已关联事实来源，可进入文书工作台继续修改。" : taskState === "drafting" ? "正在根据律所模板生成本地草稿，不会对外发送或提交。" : draftingAvailable ? "Agent 将根据当前案件事实生成草稿，不会对外发送或提交。" : "只有完成案件核查并显示待补证风险后，才会出现本次写入审批。"}</p>
                <div className="approval-actions">
                  <button type="button" disabled={!draftingAvailable || taskState === "drafting"} onClick={() => setShowReview(true)}>{taskState === "approved" ? "查看审计记录" : taskState === "drafting" ? "生成中" : draftingAvailable ? "查看内容" : "等待分析"}</button>
                  <button type="button" disabled={!draftingAvailable || taskState === "drafting"} className="approve-button" onClick={taskState === "approved" ? () => setInspectorTab("documents") : () => void approveDocuments()}>
                    {taskState === "approved" ? "打开文书" : taskState === "drafting" ? "请稍候" : draftingAvailable ? "批准生成" : "尚未开放"}
                  </button>
                </div>
              </section>
            </div>
          </aside>
        </div>
        )}
      </div>

      <AgentPanel
        runtimeMode={runtimeMode}
        runtimeStatus={runtimeStatus}
        taskState={taskState}
        contextMode={matterContextActive ? "matter" : "workspace"}
        activeMatterTitle={activeCase.shortTitle}
        activeMatterNumber={activeMatter?.number ?? "LS-2026-0813"}
        workspaceMatterCount={workspaceData.stats?.matters_total ?? workspaceData.matters.length}
        workspaceClientCount={workspaceData.stats?.clients_total ?? workspaceData.clients.length}
        workspaceOpenWorkItemCount={openWorkItemCount}
        resultMatters={agentResultMatters}
        command={command}
        lastCommand={lastCommand}
        agentOutput={agentOutput}
        activities={agentActivities}
        onCommandChange={setCommand}
        onRun={() => void startTask()}
        onPickPrompt={(value) => void startTask(value)}
        onExport={(format) => void exportAgentAnswer(format)}
        onSendDingTalk={() => void openDingTalkShare()}
        exportingFormat={exportingFormat}
        onReview={() => setShowReview(true)}
        onAttach={matterContextActive ? openMaterialImport : () => { setSearchOpen(true); setToast("请先选择具体案件，再导入或附加材料"); }}
        layout={agentLayout}
        onLayoutChange={setAgentLayout}
        logs={agentLogs}
        logsOpen={agentLogsOpen}
        onLogsToggle={() => setAgentLogsOpen((current) => !current)}
        onOpenMatter={switchCase}
      />

      {searchOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSearchOpen(false); }}>
          <section className="search-modal" role="dialog" aria-modal="true" aria-label="全局搜索">
            <div className="search-input-wrap"><span aria-hidden="true">⌕</span><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="搜索案件、案号、客户或负责人" /><kbd>ESC</kbd></div>
            <div className="search-suggestions">
              <span>{searchQuery.trim() ? "案件" : "最近案件"}</span>
              {globalSearchResults.matters.map((item) => <button type="button" key={item.id} onClick={() => { switchCase(item.id); setSearchOpen(false); }}><b>{item.title.slice(0, 1)}</b><span><strong>{item.title}</strong><small>{item.number} · {item.type} · {item.owner}</small></span><i>案件</i></button>)}
              {globalSearchResults.clients.length > 0 && <span>客户</span>}
              {globalSearchResults.clients.map((item) => <button type="button" key={item.id} onClick={() => openClient(item.id)}><b>{item.name.slice(0, 1)}</b><span><strong>{item.name}</strong><small>{item.contact} · {item.industry} · {item.owner}</small></span><i>客户</i></button>)}
              {searchQuery.trim() && globalSearchResults.matters.length === 0 && globalSearchResults.clients.length === 0 && <div className="search-empty">没有找到匹配的案件或客户</div>}
            </div>
          </section>
        </div>
      )}

      {createDialog === "client" && (
        <CreateClientDialog owners={ownerNames} saving={createSaving} error={createError} onClose={closeCreateDialog} onSubmit={createClient} />
      )}

      {createDialog === "matter" && (
        <CreateMatterDialog clients={workspaceData.clients} initialClientId={createDialogClientId} owners={ownerNames} saving={createSaving} error={createError} onClose={closeCreateDialog} onSubmit={createMatter} />
      )}

      {createDialog === "lead" && (
        <CreateLeadDialog owners={ownerNames} saving={createSaving} error={createError} onClose={closeCreateDialog} onSubmit={createLead} />
      )}

      {materialImportOpen && (
        <MaterialImportDialog saving={materialImportSaving} error={materialImportError} onClose={() => { if (!materialImportSaving) setMaterialImportOpen(false); }} onSubmit={importMaterials} />
      )}

      {contentPreview && (
        <ContentPreviewDialog
          preview={contentPreview}
          downloadingFormat={contentExportingFormat}
          downloadingReference={contentReferenceDownloading}
          onDownload={(format) => void downloadContentPreview(format)}
          onDownloadReference={(reference) => void downloadContentReference(reference)}
          onClose={() => setContentPreview(null)}
        />
      )}

      {showReview && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowReview(false); }}>
          <section className="review-modal" role="dialog" aria-modal="true" aria-labelledby="review-title">
            <div className="review-modal-head"><div><span className="review-kicker">人工审批</span><h2 id="review-title">生成立案文书</h2></div><button type="button" aria-label="关闭" onClick={() => setShowReview(false)}>×</button></div>
            <div className="review-summary"><span aria-hidden="true">盾</span><p><strong>该操作只生成本地草稿。</strong>不会发送给客户、法院或任何第三方。</p></div>
            <div className="review-documents">
              <div><span className="document-icon">文</span><span><strong>起诉状.docx</strong><small>引用 7 项事实 · 9 份证据</small></span><b>草稿</b></div>
              <div><span className="document-icon">文</span><span><strong>证据目录.docx</strong><small>整理 14 项证据 · 含页码定位</small></span><b>草稿</b></div>
            </div>
            <div className="review-checks">
              <label><input type="checkbox" defaultChecked /> 保留所有事实来源标记</label>
              <label><input type="checkbox" defaultChecked /> 标记尚未核实的金额与日期</label>
            </div>
            <div className="review-modal-actions">
              <button type="button" onClick={() => setShowReview(false)}>{taskState === "approved" ? "关闭" : "暂不处理"}</button>
              <button type="button" className="approve-button" onClick={taskState === "approved" ? () => { setShowReview(false); setInspectorTab("documents"); } : () => void approveDocuments()}>
                {taskState === "approved" ? "打开文书" : "批准并生成"}
              </button>
            </div>
          </section>
        </div>
      )}

      {dingTalkShareOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !dingTalkSending) setDingTalkShareOpen(false); }}>
          <section className="dingtalk-share-modal" role="dialog" aria-modal="true" aria-labelledby="dingtalk-share-title">
            <div className="review-modal-head">
              <div><span className="review-kicker">外部发送确认</span><h2 id="dingtalk-share-title">发送 Agent 回答到钉钉</h2></div>
              <button type="button" aria-label="关闭" disabled={dingTalkSending} onClick={() => setDingTalkShareOpen(false)}>×</button>
            </div>
            <div className={`dingtalk-status ${dingTalkStatus?.configured ? "ready" : "waiting"}`}>
              <span aria-hidden="true">钉</span>
              <div><strong>{dingTalkStatus?.destinationLabel ?? "正在检查 Webhook"}</strong><small>{dingTalkStatus?.message ?? "读取本机配置中…"}</small></div>
            </div>
            <div className="dingtalk-message-preview">
              <span>即将发送的内容</span>
              <strong>{activeCase.shortTitle} · Agent 工作结果</strong>
              <pre>{agentOutput}</pre>
            </div>
            {dingTalkError && <p className="dingtalk-error" role="alert">{dingTalkError}</p>}
            {dingTalkStatus?.configured && <button type="button" className="dingtalk-config-entry" onClick={() => { setDingTalkShareOpen(false); void openDingTalkConfig(); }}>更换钉钉群配置</button>}
            <p className="dingtalk-safety-note">Webhook 目标群由当前用户或管理员配置。点击确认后会真实发送，回答中不会附带其他案件资料。</p>
            <div className="review-modal-actions">
              <button type="button" disabled={dingTalkSending} onClick={() => setDingTalkShareOpen(false)}>取消</button>
              <button type="button" className="approve-button" disabled={!dingTalkStatus?.configured || dingTalkSending} onClick={() => void sendAgentAnswerToDingTalk()}>
                {dingTalkSending ? "发送中…" : "确认发送"}
              </button>
            </div>
          </section>
        </div>
      )}

      {dingTalkConfigOpen && (
        <DingTalkConfigDialog status={dingTalkStatus} saving={dingTalkConfigSaving} error={dingTalkConfigError} onClose={() => { if (!dingTalkConfigSaving) { setDingTalkConfigOpen(false); setDingTalkResumeShare(false); } }} onSubmit={saveDingTalkConfig} />
      )}

      {toast && <div className="toast" role="status"><span aria-hidden="true">✓</span>{toast}</div>}
    </div>
  );
}
