import assert from "node:assert/strict";
import test from "node:test";

import {
  createAgentContext,
  createAgentEvent,
  createAgentResult,
  createRuntimeStatus,
} from "../lib/agent/protocol.mjs";

test("酒店 Agent 事件使用 SDK Runtime 公共信封", () => {
  assert.deepEqual(createAgentEvent("message.delta", { text: "完成" }), {
    protocolVersion: "1.0",
    runtime: "sdk",
    type: "agent_event",
    event: "message.delta",
    data: { text: "完成" },
  });
  assert.equal(createAgentContext({ resources: [] }).type, "agent_context");
  assert.equal(createAgentResult({ success: true, result: "完成" }).type, "result");
});

test("酒店 Agent 固定使用 Agent SDK Worker Runtime", () => {
  const status = createRuntimeStatus({ configured: true, connected: true, message: "ready" });
  assert.equal(status.runtime, "qoder-agent-sdk");
  assert.equal(status.runtimeKind, "sdk");
  assert.equal(status.transport, "worker");
  assert.equal(status.capabilities.tools, false);
  assert.equal(status.capabilities.sessionResume, false);
  assert.equal(status.capabilities.humanApproval, true);
});
