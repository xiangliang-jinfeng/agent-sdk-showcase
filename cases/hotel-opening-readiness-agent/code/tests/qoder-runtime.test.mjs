import assert from "node:assert/strict";
import test from "node:test";

import { qoderRuntimeInternals } from "../lib/agent/qoder-runtime.mjs";

test("本地 Runtime 只把宿主授权上下文加入任务", () => {
  const prompt = qoderRuntimeInternals.buildPrompt("检查开业风险", "项目：SHAIC");
  assert.match(prompt, /检查开业风险/);
  assert.match(prompt, /本地宿主提供的 Agent 数据资源上下文/);
  assert.match(prompt, /项目：SHAIC/);
});

test("本地 Runtime 净化认证错误", () => {
  const failure = qoderRuntimeInternals.normalizeError(new Error("token=abcdefghijklmnop auth failed"));
  assert.equal(failure.code, "qoder_auth_unavailable");
  assert.doesNotMatch(failure.message, /abcdefghijklmnop/);
});

test("本地 Runtime 把未登录导致的连接关闭映射为认证指引", () => {
  const failure = qoderRuntimeInternals.normalizeError(new Error("Transport closed"));
  assert.deepEqual(failure, {
    message: "Qoder 账号尚未连接。请先在本机安装 Qoder CLI 并执行 qodercli login，完成后重启应用。",
    code: "qoder_auth_unavailable",
  });
});

test("本地 Runtime 把中止统一映射为取消事件", () => {
  const failure = qoderRuntimeInternals.normalizeError(new Error("request failed"), true);
  assert.deepEqual(failure, {
    message: "本次 Agent 任务已停止。",
    code: "agent_cancelled",
  });
});
