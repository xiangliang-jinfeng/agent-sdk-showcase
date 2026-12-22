import {
  AGENT_PROTOCOL_VERSION,
  createAgentContext as createContextEnvelope,
  createAgentError as createErrorEnvelope,
  createAgentEvent as createEventEnvelope,
  createAgentResult as createResultEnvelope,
  createRuntimeStatus as createRuntimeStatusEnvelope,
} from "./contract.mjs";

export { AGENT_PROTOCOL_VERSION };
export const AGENT_RUNTIME_KIND = "local";

const workflowLabels = {
  analysis: "案件分析",
  drafting: "文书起草",
};

export function createAgentContext({ workflow, scope = "matter", resources = [], skills = [] }) {
  const drafting = workflow === "drafting";
  const workspaceWide = scope === "workspace";
  const workflowLabel = workspaceWide ? "全所检索" : workflowLabels[workflow] ?? workflow;
  return createContextEnvelope(AGENT_RUNTIME_KIND, {
    scope,
    resources,
    skills,
    workflow: [
      {
        id: "scope",
        label: workspaceWide ? "启用全所工作范围" : "锁定案件范围",
        detail: workspaceWide
          ? `已进入「${workflowLabel}」工作流，可按律师指令跨案件、客户、待办与知识库检索`
          : `已进入「${workflowLabel}」工作流，仅允许读取当前案件`,
        status: "done",
      },
      {
        id: "method",
        label: "加载律师 Skills",
        detail: skills.map((skill) => skill.label ?? skill.name).join("、"),
        status: "running",
      },
      {
        id: "retrieve",
        label: "调用业务资源",
        detail: resources.map((resource) => resource.shortName ?? resource.name).join("、"),
        status: "pending",
      },
      {
        id: "compose",
        label: drafting ? "生成本地文书草稿" : workspaceWide ? "形成全所工作答复" : "形成可追溯分析",
        detail: drafting ? "仅在本次人工批准范围内写入" : workspaceWide ? "列明匹配案件、任务范围与检索依据" : "区分事实、推断和待核事项",
        status: "pending",
      },
      {
        id: "handoff",
        label: drafting ? "保存草稿与审计记录" : workspaceWide ? "交给律师继续定位或办理" : "交由律师复核",
        detail: drafting ? "不会发送、提交或立案" : workspaceWide ? "进入具体案件后才切换为单案上下文" : "后续写入仍需单独批准",
        status: "pending",
      },
    ],
    actions: drafting || workspaceWide ? [] : [{
      id: "review-drafts",
      label: "审核并决定是否生成文书",
      prompt: "基于本次分析准备起诉状和证据目录草稿",
    }],
  });
}

export function createAgentEvent(event, data = {}) {
  return createEventEnvelope(AGENT_RUNTIME_KIND, event, data);
}

export function createAgentResult(result) {
  return createResultEnvelope(AGENT_RUNTIME_KIND, result);
}

export function createAgentError(error, code = "agent_runtime_error") {
  return createErrorEnvelope(AGENT_RUNTIME_KIND, error, code);
}

export function createRuntimeStatus({ configured, connected, message, ...details }) {
  return createRuntimeStatusEnvelope({
    configured,
    connected,
    runtime: "qoder-agent-sdk-local",
    runtimeKind: AGENT_RUNTIME_KIND,
    transport: "electron-ipc",
    message,
    capabilities: {
      tools: true,
      artifactArchive: true,
      humanApproval: true,
    },
    ...details,
  });
}

export const agentProtocolInternals = { workflowLabels };
