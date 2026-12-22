export type AgentExportPayload = {
  title?: string;
  context?: string;
  generatedAt?: string;
  markdown: string;
};

export function normalizeAgentExportPayload(input: AgentExportPayload): Required<AgentExportPayload>;
export function agentExportFilename(input: AgentExportPayload, extension: string): string;
export function buildAgentMarkdown(input: AgentExportPayload): string;
export function buildAgentDocx(input: AgentExportPayload): Promise<Buffer>;
export function renderAgentExportHtml(input: AgentExportPayload): string;
