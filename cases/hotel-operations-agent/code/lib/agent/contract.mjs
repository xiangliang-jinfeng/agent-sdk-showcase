export const AGENT_PROTOCOL_VERSION = "1.0";

export const AGENT_MESSAGE_TYPES = Object.freeze([
  "agent_context",
  "agent_event",
  "result",
  "error",
]);

export const AGENT_EVENT_NAMES = Object.freeze([
  "run.started",
  "run.ready",
  "skill.status",
  "mcp.status",
  "tool.started",
  "tool.completed",
  "message.delta",
  "artifact.created",
  "sdk.session",
  "sdk.status",
  "auth.expired",
  "diagnostic",
]);

const DEFAULT_CAPABILITIES = Object.freeze({
  streaming: true,
  tools: false,
  imageGeneration: false,
  artifactArchive: false,
  sessionResume: false,
  humanApproval: false,
});

export function createAgentEnvelope(runtimeKind, type, payload = {}) {
  return {
    protocolVersion: AGENT_PROTOCOL_VERSION,
    runtime: runtimeKind,
    type,
    ...payload,
  };
}

export function createAgentContext(runtimeKind, payload = {}) {
  return createAgentEnvelope(runtimeKind, "agent_context", payload);
}

export function createAgentEvent(runtimeKind, event, data = {}) {
  return createAgentEnvelope(runtimeKind, "agent_event", { event, data });
}

export function createAgentResult(runtimeKind, result = {}) {
  const isError = result.success === false || result.isError === true;
  return createAgentEnvelope(runtimeKind, "result", {
    subtype: isError ? "error" : "success",
    isError,
    result: result.result,
    errors: result.errors ?? (isError && result.result ? [result.result] : undefined),
    sessionId: result.sessionId,
    durationMs: result.durationMs,
    turns: result.turns,
    credits: result.credits,
    model: result.model,
    usage: result.usage,
    totalCostUsd: result.totalCostUsd,
    artifactIds: result.artifactIds,
    sdkSubtype: result.sdkSubtype,
  });
}

export function createAgentError(runtimeKind, error, code = "agent_runtime_error") {
  const message = error instanceof Error ? error.message : String(error);
  return createAgentEnvelope(runtimeKind, "error", { error: message, code });
}

export function createRuntimeStatus({
  configured,
  connected,
  runtime,
  runtimeKind,
  transport,
  message,
  capabilities = {},
  ...details
}) {
  return {
    protocolVersion: AGENT_PROTOCOL_VERSION,
    configured: Boolean(configured),
    connected: Boolean(connected),
    runtime,
    runtimeKind,
    transport,
    message,
    capabilities: { ...DEFAULT_CAPABILITIES, ...capabilities },
    ...details,
  };
}

export const agentContractInternals = { DEFAULT_CAPABILITIES };
