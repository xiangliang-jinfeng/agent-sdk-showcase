import assert from "node:assert/strict";
import test from "node:test";

import {
  AGENT_EVENT_NAMES,
  AGENT_MESSAGE_TYPES,
  AGENT_PROTOCOL_VERSION,
  createAgentContext,
  createAgentError,
  createAgentEvent,
  createAgentResult,
  createRuntimeStatus,
} from "../lib/agent/contract.mjs";

test("Agent contract exposes the shared v1 message vocabulary", () => {
  assert.equal(AGENT_PROTOCOL_VERSION, "1.0");
  assert.deepEqual(AGENT_MESSAGE_TYPES, ["agent_context", "agent_event", "result", "error"]);
  assert.ok(AGENT_EVENT_NAMES.includes("message.delta"));
});

test("Agent envelopes keep the same Local Runtime shape", () => {
  assert.deepEqual(createAgentContext("local", { resources: [] }), {
    protocolVersion: "1.0",
    runtime: "local",
    type: "agent_context",
    resources: [],
  });
  assert.deepEqual(createAgentEvent("local", "message.delta", { text: "完成" }), {
    protocolVersion: "1.0",
    runtime: "local",
    type: "agent_event",
    event: "message.delta",
    data: { text: "完成" },
  });
  assert.equal(createAgentResult("local", { success: true, result: "完成" }).subtype, "success");
  assert.equal(createAgentError("local", "失败").type, "error");
});

test("Runtime status has one capability schema", () => {
  const status = createRuntimeStatus({
    configured: true,
    connected: true,
    runtime: "qoder-agent-sdk-local",
    runtimeKind: "local",
    transport: "electron-ipc",
    message: "ready",
    capabilities: { tools: true, humanApproval: true },
  });
  assert.equal(status.protocolVersion, "1.0");
  assert.equal(status.capabilities.streaming, true);
  assert.equal(status.capabilities.tools, true);
  assert.equal(status.capabilities.imageGeneration, false);
  assert.equal(status.capabilities.humanApproval, true);
});
