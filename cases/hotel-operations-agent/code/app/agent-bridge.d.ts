export {};

import type {
  AgentMessage,
  AgentRunPayload,
  AgentStatus,
} from "./agent-client";

declare global {
  interface Window {
    desktopShell?: {
      isDesktop: true;
      platform: string;
      agent: {
        getStatus(): Promise<AgentStatus>;
        getResources(): Promise<{ resources: import("../lib/agent/resources").AgentResourceSummary[] }>;
        run(payload: AgentRunPayload): Promise<{ requestId: string }>;
        cancel(requestId: string): Promise<{ cancelled: boolean }>;
        onEvent(callback: (message: AgentMessage & { requestId: string }) => void): () => void;
      };
    };
  }
}
