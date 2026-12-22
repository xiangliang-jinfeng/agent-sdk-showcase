import assert from "node:assert/strict";
import test from "node:test";

import {
  createAgentContext,
  createAgentEvent,
  createAgentResult,
  createRuntimeStatus,
} from "../lib/agent/protocol.mjs";

test("Agent 事件使用四个 POC 一致的公共信封", () => {
  const event = createAgentEvent("tool.started", { toolName: "mcp__case_file__get_matter_context" });
  assert.deepEqual(event, {
    protocolVersion: "1.0",
    runtime: "local",
    type: "agent_event",
    event: "tool.started",
    data: { toolName: "mcp__case_file__get_matter_context" },
  });
});

test("案件上下文和结果沿用 agent_context / result 结构", () => {
  const context = createAgentContext({
    workflow: "analysis",
    resources: [{ shortName: "案件卷宗" }],
    skills: [{ name: "matter-intake", label: "案情初筛" }],
  });
  assert.equal(context.type, "agent_context");
  assert.equal(context.workflow[0].status, "done");
  assert.equal(context.actions[0].id, "review-drafts");

  const workspaceContext = createAgentContext({
    workflow: "analysis",
    scope: "workspace",
    resources: [{ shortName: "案件卷宗" }],
    skills: [{ name: "firm-workspace", label: "全所工作检索" }],
  });
  assert.equal(workspaceContext.scope, "workspace");
  assert.match(workspaceContext.workflow[0].detail, /跨案件、客户、待办与知识库/);
  assert.deepEqual(workspaceContext.actions, []);

  const result = createAgentResult({ success: true, result: "完成", sessionId: "session-1" });
  assert.equal(result.type, "result");
  assert.equal(result.isError, false);
  assert.equal(result.sessionId, "session-1");
});

test("Local Runtime 状态提供统一连接、传输和审批能力字段", () => {
  const status = createRuntimeStatus({ configured: true, connected: true, message: "ready" });
  assert.equal(status.runtime, "qoder-agent-sdk-local");
  assert.equal(status.transport, "electron-ipc");
  assert.equal(status.capabilities.humanApproval, true);
});
