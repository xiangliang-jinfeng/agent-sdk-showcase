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

export function createAgentContext(payload = {}) {
  return createContextEnvelope(AGENT_RUNTIME_KIND, payload);
}

export function createAgentEvent(event, data = {}) {
  return createEventEnvelope(AGENT_RUNTIME_KIND, event, data);
}

export function createAgentResult(result = {}) {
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
      humanApproval: true,
    },
    ...details,
  });
}
