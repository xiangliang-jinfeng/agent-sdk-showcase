export {};

import type {
  AgentAction,
  AgentResourceSummary,
  AgentView,
  AgentWorkflowStep,
} from "../lib/agent/resources";

export type DesktopAgentStatus = {
  protocolVersion: string;
  configured: boolean;
  connected: boolean;
  runtime: "qoder-agent-sdk-local";
  runtimeKind: "local";
  transport: "electron-ipc";
  message: string;
  capabilities: {
    streaming: boolean;
    tools: boolean;
    imageGeneration: boolean;
    artifactArchive: boolean;
    sessionResume: boolean;
    humanApproval: boolean;
  };
};

export type DesktopAgentMessage = {
  requestId: string;
  protocolVersion: string;
  runtime: "local";
  type: "agent_context" | "agent_event" | "result" | "error";
  event?: string;
  data?: unknown;
  result?: string;
  isError?: boolean;
  errors?: string[];
  error?: string;
  resources?: AgentResourceSummary[];
  workflow?: AgentWorkflowStep[];
  actions?: AgentAction[];
};

export type DesktopAgentPayload = {
  prompt: string;
  question: string;
  agentContext: {
    activeView: AgentView;
    projectId?: string;
  };
};

export type DesktopDingTalkStatus = {
  configured: boolean;
  connected: boolean;
  signed: boolean;
  source: "none" | "local" | "environment";
  tokenHint: string;
  lastTestedAt: string;
  message: string;
  sent?: boolean;
};

export type DesktopDocumentExportResult = {
  saved: boolean;
  cancelled: boolean;
  format: "md" | "docx" | "pdf";
  filePath?: string;
  filename?: string;
  mime?: string;
  message: string;
};

declare global {
  interface Window {
    desktopShell?: {
      isDesktop: true;
      platform: string;
      agent: {
        getStatus(): Promise<DesktopAgentStatus>;
        getResources(): Promise<{ resources: AgentResourceSummary[] }>;
        run(payload: DesktopAgentPayload): Promise<{ requestId: string }>;
        cancel(requestId: string): Promise<{ cancelled: boolean }>;
        onEvent(callback: (message: DesktopAgentMessage) => void): () => void;
      };
      dingtalk: {
        getStatus(): Promise<DesktopDingTalkStatus>;
        save(payload: { webhook: string; secret: string; clearSecret?: boolean }): Promise<DesktopDingTalkStatus>;
        test(): Promise<DesktopDingTalkStatus>;
        send(payload: { title: string; markdown: string }): Promise<{ sent: true; message: string }>;
        disconnect(): Promise<DesktopDingTalkStatus>;
      };
      documents: {
        export(payload: {
          format: "md" | "docx" | "pdf";
          title: string;
          context: string;
          generatedAt: string;
          markdown: string;
        }): Promise<DesktopDocumentExportResult>;
      };
    };
  }
}
