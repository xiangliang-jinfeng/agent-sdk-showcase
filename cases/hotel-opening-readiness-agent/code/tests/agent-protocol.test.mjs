import assert from "node:assert/strict";
import test from "node:test";

import {
  createAgentContext,
  createAgentEvent,
  createAgentResult,
  createRuntimeStatus,
} from "../lib/agent/protocol.mjs";

test("开业 Agent 事件使用 Local Runtime 公共信封", () => {
  assert.deepEqual(createAgentEvent("message.delta", { text: "完成" }), {
    protocolVersion: "1.0",
    runtime: "local",
    type: "agent_event",
    event: "message.delta",
    data: { text: "完成" },
  });
  assert.equal(createAgentContext({ resources: [] }).type, "agent_context");
  assert.equal(createAgentResult({ success: true, result: "完成" }).type, "result");
});

test("开业 Agent 固定使用 Local Runtime 与 Electron IPC", () => {
  const status = createRuntimeStatus({ configured: true, connected: true, message: "ready" });
  assert.equal(status.runtime, "qoder-agent-sdk-local");
  assert.equal(status.runtimeKind, "local");
  assert.equal(status.transport, "electron-ipc");
  assert.equal(status.capabilities.humanApproval, true);
});
