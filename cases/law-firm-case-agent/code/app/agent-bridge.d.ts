export {};

import type {
  Client,
  CreateClientInput,
  CreateLeadInput,
  CreateMatterInput,
  Lead,
  LegalSearchResponse,
  Matter,
  MatterMaterialInput,
  MatterMaterialRecord,
  WorkspaceData,
} from "./workspace-data";

export type LvshuMcpStatus = {
  name: string;
  label?: string;
  mode?: string;
  connection?: "remote" | "in-process";
  status: string;
  tools?: readonly string[];
  error?: string | null;
};

export type LvshuRuntimeStatus = {
  protocolVersion: string;
  configured: boolean;
  connected: boolean;
  runtime: string;
  runtimeKind: "local" | "preview";
  transport: "electron-ipc" | "web-local-http" | "none";
  message: string;
  capabilities: {
    streaming: boolean;
    tools: boolean;
    imageGeneration: boolean;
    artifactArchive: boolean;
    sessionResume: boolean;
    humanApproval?: boolean;
  };
  available: boolean;
  runtimeLabel: string;
  runtimePath?: string | null;
  sdkVersion: string;
  qoderCliVersion: string;
  authMode: string;
  outputRoot?: string | null;
  mcpServers: LvshuMcpStatus[];
  skills?: Array<{ name: string; label?: string; description?: string; source?: string; status?: string }>;
};

export type AgentResourceSummary = {
  id: string;
  name: string;
  shortName: string;
  description: string;
  status: "connected" | "needs-credentials";
  demo?: boolean;
};

export type AgentWorkflowStep = {
  id: string;
  label: string;
  detail: string;
  status: "done" | "running" | "pending";
};

export type LvshuAgentEventData = {
  phase?: string;
  toolName?: string;
  label?: string;
  detail?: string;
  ok?: boolean;
  text?: string;
  message?: string;
  servers?: LvshuMcpStatus[];
  skills?: Array<{ name: string; description?: string; source?: string; status?: string }>;
  sdkApi?: string;
};

export type LvshuAgentEvent = {
  requestId: string;
  protocolVersion: string;
  runtime: "local";
  workflowId: "analysis" | "drafting";
  matterId?: string;
  scope?: "workspace" | "matter";
  type: "agent_context" | "agent_event" | "result" | "error";
  event?: "run.started" | "run.ready" | "skill.status" | "mcp.status" | "tool.started" | "tool.completed" | "message.delta" | "auth.expired" | "diagnostic";
  data?: LvshuAgentEventData;
  resources?: AgentResourceSummary[];
  skills?: Array<{ name: string; label?: string; source?: string }>;
  workflow?: AgentWorkflowStep[];
  actions?: Array<{ id: string; label: string; prompt: string }>;
  subtype?: "success" | "error";
  isError?: boolean;
  result?: string;
  errors?: string[];
  error?: string;
  code?: string;
  sessionId?: string;
  durationMs?: number;
  turns?: number;
  credits?: number;
  artifactIds?: string[];
};

export type LawyerWorkflowPayload = {
  workflow: "analysis" | "drafting";
  matterId?: string;
  actorName?: string;
  prompt?: string;
  documentTypes?: string[];
  confirmed?: true;
};

export type DingTalkWebhookStatus = {
  configured: boolean;
  transport: "dws-webhook";
  destinationLabel: string;
  message: string;
};

export type LvshuWorkspaceBridge = {
  agent: {
    getStatus(): Promise<LvshuRuntimeStatus>;
    run(payload: LawyerWorkflowPayload): Promise<{ requestId: string }>;
    cancel(requestId: string): Promise<{ cancelled: boolean }>;
    onEvent(callback: (event: LvshuAgentEvent) => void): () => void;
  };
  getWorkspace(): Promise<WorkspaceData>;
  createClient(payload: CreateClientInput): Promise<{
    workspace: WorkspaceData;
    client: Client;
    conflictCheck: { status: string; matches: Array<{ name: string; source: string }> };
  }>;
  createMatter(payload: CreateMatterInput): Promise<{
    workspace: WorkspaceData;
    matter: Matter;
    conflictCheck: { status: string; matches: Array<{ name: string; source: string }> };
  }>;
  createLead(payload: CreateLeadInput): Promise<{ workspace: WorkspaceData; lead: Lead }>;
  updateWorkItem(workItemId: string, patch: { status: "todo" | "doing" | "done" }): Promise<{ workspace: WorkspaceData }>;
  importMatterMaterials(matterId: string, materials: MatterMaterialInput[]): Promise<{ workspace: WorkspaceData; materials: MatterMaterialRecord[] }>;
  getLegalProviders(): Promise<{ providers: Array<{ id: string; name: string; jurisdiction: string; transport: string; configured: boolean; status: string; auth: string; capabilities: string[] }> }>;
  searchLegalCases(payload: { query: string; limit?: number; court?: string; dateFrom?: string; dateTo?: string }): Promise<LegalSearchResponse>;
  getDingTalkWebhookStatus(): Promise<DingTalkWebhookStatus>;
  configureDingTalkWebhook(payload: { webhookUrl: string; secret: string; label: string; confirmed: true }): Promise<DingTalkWebhookStatus>;
  sendDingTalkWebhook(payload: { title: string; markdown: string; confirmed: true }): Promise<{ sent: boolean; transport: "dws-webhook"; destinationLabel: string }>;
};

declare global {
  interface Window {
    lvshuWorkspace?: LvshuWorkspaceBridge;
  }
}
