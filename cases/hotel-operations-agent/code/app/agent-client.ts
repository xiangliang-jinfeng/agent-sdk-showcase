import type {
  AgentAction,
  AgentResourceSummary,
  AgentView,
  AgentWorkflowStep,
} from "../lib/agent/resources";

export type AgentStatus = {
  protocolVersion: string;
  configured: boolean;
  connected: boolean;
  runtime: "qoder-agent-sdk";
  runtimeKind: "sdk";
  transport: "worker";
  message: string;
  runtimeLabel?: string;
  sdkVersion?: string;
  authMode?: string;
  workerReady?: boolean;
  workerRuntime?: "bundled" | "missing";
  workerCheckLatencyMs?: number;
  localSession?: boolean;
  persistentSession?: boolean;
  capabilities: {
    streaming: boolean;
    tools: boolean;
    imageGeneration: boolean;
    artifactArchive: boolean;
    sessionResume: boolean;
    humanApproval: boolean;
  };
};

export type AgentMessage = {
  requestId?: string;
  protocolVersion: string;
  runtime: "sdk";
  type: "agent_context" | "agent_event" | "result" | "error";
  event?: string;
  data?: unknown;
  result?: string;
  isError?: boolean;
  errors?: string[];
  error?: string;
  code?: string;
  sessionId?: string;
  durationMs?: number;
  turns?: number;
  credits?: number;
  model?: string;
  totalCostUsd?: number;
  usage?: unknown;
  resources?: AgentResourceSummary[];
  workflow?: AgentWorkflowStep[];
  actions?: AgentAction[];
};

export type AgentRunPayload = {
  prompt: string;
  question: string;
  agentContext: {
    activeView: AgentView;
    businessId?: string;
  };
};

export type AgentRunOptions = {
  signal?: AbortSignal;
};

export async function getAgentStatus(): Promise<AgentStatus> {
  const desktopAgent = window.desktopShell?.agent;
  if (desktopAgent) return desktopAgent.getStatus();
  return getJson<AgentStatus>("/api/agent/status");
}

export async function getAgentResources(): Promise<{ resources: AgentResourceSummary[] }> {
  const desktopAgent = window.desktopShell?.agent;
  if (desktopAgent) return desktopAgent.getResources();
  return getJson<{ resources: AgentResourceSummary[] }>("/api/agent/resources");
}

export async function runAgent(
  payload: AgentRunPayload,
  onMessage: (message: AgentMessage) => void,
  options: AgentRunOptions = {},
) {
  const desktopAgent = window.desktopShell?.agent;
  if (desktopAgent) return runDesktopAgent(desktopAgent, payload, onMessage, options);

  const response = await fetch("/api/agent/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  if (!response.ok) throw new Error(await responseError(response));
  if (!response.body) throw new Error("智能服务没有返回事件流。");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalSeen = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const message = parseAgentMessage(line);
        onMessage(message);
        if (message.type === "result" || message.type === "error") terminalSeen = true;
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const message = parseAgentMessage(buffer);
      onMessage(message);
      if (message.type === "result" || message.type === "error") terminalSeen = true;
    }
  } finally {
    reader.releaseLock();
  }

  if (!terminalSeen) throw new Error("智能服务事件流在返回结果前结束。");
}

async function runDesktopAgent(
  agent: NonNullable<Window["desktopShell"]>["agent"],
  payload: AgentRunPayload,
  onMessage: (message: AgentMessage) => void,
  options: AgentRunOptions,
) {
  if (options.signal?.aborted) throw new DOMException("Agent run cancelled", "AbortError");
  let requestId = "";
  const pending: AgentMessage[] = [];
  let finish = () => {};
  let rejectAbort: (error: DOMException) => void = () => {};
  const terminal = new Promise<void>((resolve) => { finish = resolve; });
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const handleAbort = () => {
    if (requestId) void agent.cancel(requestId);
    rejectAbort(new DOMException("Agent run cancelled", "AbortError"));
  };
  options.signal?.addEventListener("abort", handleAbort, { once: true });
  const handle = (message: AgentMessage) => {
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
    if (options.signal?.aborted) {
      void agent.cancel(requestId);
      throw new DOMException("Agent run cancelled", "AbortError");
    }
    for (const message of pending) {
      if (message.requestId === requestId) handle(message);
    }
    await Promise.race([terminal, aborted]);
  } finally {
    options.signal?.removeEventListener("abort", handleAbort);
    unsubscribe();
  }
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(await responseError(response));
  return response.json() as Promise<T>;
}

function parseAgentMessage(line: string): AgentMessage {
  try {
    const message = JSON.parse(line) as AgentMessage;
    if (!message || typeof message !== "object" || typeof message.type !== "string") throw new Error();
    return message;
  } catch {
    throw new Error("智能服务返回了无法识别的事件。");
  }
}

async function responseError(response: Response) {
  const payload = await response.json().catch(() => null) as { error?: string } | null;
  return payload?.error || `智能服务请求失败（${response.status}）。`;
}
