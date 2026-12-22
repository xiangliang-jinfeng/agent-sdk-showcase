import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { agentSdkRuntimeInternals } from "../lib/agent/agent-sdk-runtime.mjs";

test("Agent SDK Runtime 只把宿主授权上下文加入任务", () => {
  const prompt = agentSdkRuntimeInternals.buildPrompt("生成行动建议", "业务工单：A-01");
  assert.match(prompt, /生成行动建议/);
  assert.match(prompt, /宿主服务提供的 Agent 数据资源上下文/);
  assert.match(prompt, /业务工单：A-01/);
  assert.doesNotMatch(prompt, /访问密钥/);
});

test("Agent SDK Runtime 净化认证错误", () => {
  const failure = agentSdkRuntimeInternals.normalizeError(new Error("token=abcdefghijklmnop auth failed"));
  assert.equal(failure.code, "qoder_auth_unavailable");
  assert.doesNotMatch(failure.message, /abcdefghijklmnop/);
});

test("Agent SDK Runtime 支持本机 Qoder 登录与服务端 PAT", () => {
  assert.deepEqual(agentSdkRuntimeInternals.createAgentSdkAuth(false), { type: "qodercli" });

  const previousToken = process.env.QODER_PERSONAL_ACCESS_TOKEN;
  process.env.QODER_PERSONAL_ACCESS_TOKEN = "test-token";
  try {
    assert.deepEqual(agentSdkRuntimeInternals.createAgentSdkAuth(true), {
      type: "accessToken",
      accessToken: { envVar: "QODER_PERSONAL_ACCESS_TOKEN" },
    });
  } finally {
    if (previousToken === undefined) delete process.env.QODER_PERSONAL_ACCESS_TOKEN;
    else process.env.QODER_PERSONAL_ACCESS_TOKEN = previousToken;
  }
});

test("Agent SDK Runtime 把中止统一映射为取消事件", () => {
  const failure = agentSdkRuntimeInternals.normalizeError(new Error("request failed"), true);
  assert.deepEqual(failure, {
    message: "本次 Agent SDK 任务已停止。",
    code: "agent_cancelled",
  });
});

test("Agent SDK Runtime 提取 Worker 流式文字", () => {
  assert.equal(agentSdkRuntimeInternals.extractStreamText({
    type: "content_block_delta",
    delta: { type: "text_delta", text: "已完成" },
  }), "已完成");
  assert.equal(agentSdkRuntimeInternals.extractStreamText({
    type: "content_block_delta",
    delta: { type: "thinking_delta", thinking: "内部思考" },
  }), "");
});

test("Agent SDK Runtime 从实际用量中提取模型名", () => {
  assert.equal(agentSdkRuntimeInternals.firstModelName({ "qoder-model-demo": { inputTokens: 1 } }), "qoder-model-demo");
  assert.equal(agentSdkRuntimeInternals.firstModelName(undefined), undefined);
});

test("Agent SDK Runtime 使用安装包内置 Worker", () => {
  const runtimePath = agentSdkRuntimeInternals.resolveWorkerRuntimePath();
  assert.equal(path.basename(runtimePath), "qoder-worker-runtime.obf.mjs");
});
