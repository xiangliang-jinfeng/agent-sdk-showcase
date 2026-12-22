import type {
  DingTalkWebhookStatus,
  LvshuAgentEvent,
  LvshuRuntimeStatus,
  LvshuWorkspaceBridge,
} from "./agent-bridge";
import type {
  CreateClientInput,
  CreateLeadInput,
  CreateMatterInput,
  LegalSearchResponse,
  MatterMaterialInput,
  WorkspaceData,
} from "./workspace-data";

const sessionId = crypto.randomUUID();
const listeners = new Set<(event: LvshuAgentEvent) => void>();
const activeStreams = new Map<string, AbortController>();

function safeApiBase() {
  return /^https?:$/.test(window.location.protocol) ? window.location.origin : "";
}

function requestHeaders(json = false) {
  const headers: Record<string, string> = {
    Accept: json ? "application/json" : "application/x-ndjson",
    "Cache-Control": "no-store",
    "X-Lvshu-Session-Id": sessionId,
  };
  if (json) headers["Content-Type"] = "application/json";
  return headers;
}

function apiUrl(path: string) {
  const base = safeApiBase();
  if (!base) throw new Error("网页业务服务尚未连接");
  return `${base}${path}`;
}

async function responseError(response: Response) {
  try {
    const payload = await response.json() as { error?: string };
    return payload.error || `请求失败（HTTP ${response.status}）`;
  } catch {
    return `请求失败（HTTP ${response.status}）`;
  }
}

async function jsonRequest<T>(path: string, init: RequestInit = {}) {
  const response = await fetch(apiUrl(path), {
    ...init,
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    headers: { ...requestHeaders(true), ...(init.headers || {}) },
  });
  if (!response.ok) throw new Error(await responseError(response));
  return response.json() as Promise<T>;
}

function emit(event: LvshuAgentEvent) {
  for (const listener of listeners) listener(event);
}

async function parseNdjson(
  response: Response,
  requestId: string,
  workflowId: "analysis" | "drafting",
  controller: AbortController,
) {
  let terminalEventSeen = false;
  try {
    if (!response.body) throw new Error("Agent 服务没有返回事件流");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const event = { requestId, ...JSON.parse(line) } as LvshuAgentEvent;
          if (event.type === "result" || event.type === "error") terminalEventSeen = true;
          emit(event);
        } catch {
          // Transport noise is ignored; the terminal event still decides task state.
        }
      }
      if (done) break;
    }
    if (buffer.trim()) {
      try {
        const event = { requestId, ...JSON.parse(buffer) } as LvshuAgentEvent;
        if (event.type === "result" || event.type === "error") terminalEventSeen = true;
        emit(event);
      } catch {
        // Ignore an incomplete trailing line.
      }
    }
    if (!terminalEventSeen && !controller.signal.aborted) {
      emit({ requestId, protocolVersion: "1.0", runtime: "local", workflowId, type: "error", error: "Agent 事件流提前结束", code: "agent_stream_ended" });
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      emit({
        requestId,
        protocolVersion: "1.0",
        runtime: "local",
        workflowId,
        type: "error",
        error: error instanceof Error ? error.message : "Agent 事件流已中断",
        code: "agent_stream_interrupted",
      });
    }
  } finally {
    activeStreams.delete(requestId);
  }
}

const browserAgent: LvshuWorkspaceBridge["agent"] = {
    getStatus: () => jsonRequest<LvshuRuntimeStatus>("/api/lvshu/agent/status"),
    async run(payload) {
      const controller = new AbortController();
      const response = await fetch(apiUrl("/api/lvshu/agent/run"), {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { ...requestHeaders(false), "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await responseError(response));
      const requestId = response.headers.get("X-Agent-Request-Id") || crypto.randomUUID();
      activeStreams.set(requestId, controller);
      void parseNdjson(response, requestId, payload.workflow, controller);
      return { requestId };
    },
    async cancel(requestId) {
      const result = await jsonRequest<{ cancelled: boolean }>(`/api/lvshu/agent/cancel/${encodeURIComponent(requestId)}`, {
        method: "POST",
        body: "{}",
      });
      activeStreams.get(requestId)?.abort();
      activeStreams.delete(requestId);
      return result;
    },
    onEvent(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
};

export const browserWorkspaceBridge: LvshuWorkspaceBridge = {
  agent: browserAgent,
  getWorkspace: () => jsonRequest<WorkspaceData>("/api/lvshu/workspace"),
  createClient: (payload: CreateClientInput) => jsonRequest<Awaited<ReturnType<LvshuWorkspaceBridge["createClient"]>>>("/api/lvshu/clients", { method: "POST", body: JSON.stringify(payload) }),
  createMatter: (payload: CreateMatterInput) => jsonRequest<Awaited<ReturnType<LvshuWorkspaceBridge["createMatter"]>>>("/api/lvshu/matters", { method: "POST", body: JSON.stringify(payload) }),
  createLead: (payload: CreateLeadInput) => jsonRequest<Awaited<ReturnType<LvshuWorkspaceBridge["createLead"]>>>("/api/lvshu/leads", { method: "POST", body: JSON.stringify(payload) }),
  updateWorkItem: (workItemId, patch) => jsonRequest(`/api/lvshu/work-items/${encodeURIComponent(workItemId)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  importMatterMaterials: (matterId: string, materials: MatterMaterialInput[]) => jsonRequest(`/api/lvshu/matters/${encodeURIComponent(matterId)}/materials`, { method: "POST", body: JSON.stringify({ materials }) }),
  getLegalProviders: () => jsonRequest("/api/lvshu/legal/providers"),
  searchLegalCases: (payload): Promise<LegalSearchResponse> => jsonRequest("/api/lvshu/legal/search", { method: "POST", body: JSON.stringify(payload) }),
  getDingTalkWebhookStatus: (): Promise<DingTalkWebhookStatus> => jsonRequest("/api/lvshu/dingtalk/status"),
  configureDingTalkWebhook: (payload) => jsonRequest("/api/lvshu/dingtalk/configure", { method: "POST", body: JSON.stringify(payload) }),
  sendDingTalkWebhook: (payload) => jsonRequest("/api/lvshu/dingtalk/send", { method: "POST", body: JSON.stringify(payload) }),
};

Object.freeze(browserAgent);
Object.freeze(browserWorkspaceBridge);

export function getWorkspaceBridge() {
  return window.lvshuWorkspace ?? browserWorkspaceBridge;
}
