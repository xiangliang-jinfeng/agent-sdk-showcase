import assert from "node:assert/strict";
import test from "node:test";

import { createWebRuntimeService } from "../lib/agent/web-runtime-service.mjs";

const workspaceStore = {
  async getMatterContext(matterId) {
    return matterId === "matter-1" ? { id: matterId } : null;
  },
};

test("local web runtime streams the shared workflow with per-request credentials", async () => {
  const observed = [];
  const service = createWebRuntimeService({
    projectRoot: "/project",
    transport: "web-local-http",
    runtimeStatus: async ({ transport }) => ({ available: true, transport }),
    runWorkflow: async (input) => {
      observed.push(input);
      input.onEvent({ type: "agent_event", event: "message.delta", data: { text: "完成" } });
      return { success: true, result: "完成" };
    },
  });

  const status = await service.getStatus();
  assert.equal(status.transport, "web-local-http");
  const run = await service.prepareRun({
    ownerKey: "user-1",
    payload: { workflow: "analysis", matterId: "matter-1", prompt: "核查案件" },
    workspaceStore,
    outputRoot: "/tmp/drafts",
    pageAccessToken: "page-token",
  });
  const events = [];
  await run.execute((event) => events.push(event));

  assert.equal(observed[0].pageAccessToken, "page-token");
  assert.equal(observed[0].workspaceStore, workspaceStore);
  assert.equal(events[0].data.text, "完成");
  assert.equal(service.activeRunCount, 0);

  const globalRun = await service.prepareRun({
    ownerKey: "user-1",
    payload: { workflow: "analysis", prompt: "我接下来一周有哪些事项", actorName: "陈予安" },
    workspaceStore,
    outputRoot: "/tmp/drafts",
    pageAccessToken: "page-token",
  });
  await globalRun.execute(() => {});
  assert.equal(observed[1].matterId, undefined);
  assert.equal(observed[1].actorName, "陈予安");
});

test("web runtime enforces approval, matter scope and one active run per user", async () => {
  let finish;
  const service = createWebRuntimeService({
    transport: "web-local-http",
    runWorkflow: ({ abortController }) => new Promise((resolve) => {
      finish = resolve;
      abortController.signal.addEventListener("abort", () => resolve({ success: false }), { once: true });
    }),
  });

  await assert.rejects(
    () => service.prepareRun({ ownerKey: "user-1", payload: { workflow: "drafting", matterId: "matter-1" }, workspaceStore }),
    (error) => error.statusCode === 403 && error.code === "human_approval_required",
  );
  await assert.rejects(
    () => service.prepareRun({ ownerKey: "user-1", payload: { workflow: "drafting", confirmed: true }, workspaceStore }),
    (error) => error.statusCode === 400 && /案件/.test(error.message),
  );
  await assert.rejects(
    () => service.prepareRun({ ownerKey: "user-1", payload: { workflow: "analysis", matterId: "missing", prompt: "核查" }, workspaceStore }),
    (error) => error.statusCode === 404,
  );

  const run = await service.prepareRun({
    ownerKey: "user-1",
    payload: { workflow: "analysis", matterId: "matter-1", prompt: "核查" },
    workspaceStore,
  });
  const completion = run.execute(() => {});
  await assert.rejects(
    () => service.prepareRun({ ownerKey: "user-1", payload: { workflow: "analysis", matterId: "matter-1", prompt: "再次核查" }, workspaceStore }),
    (error) => error.statusCode === 409 && error.code === "agent_run_in_progress",
  );
  assert.deepEqual(service.cancel("another-user", run.requestId), { cancelled: false });
  assert.deepEqual(service.cancel("user-1", run.requestId), { cancelled: true });
  finish?.({ success: false });
  await completion;
});

test("web DingTalk is closed by default and keeps explicit confirmation", async () => {
  const disabled = createWebRuntimeService({ allowDingTalk: false });
  assert.equal(disabled.getDingTalkStatus().configured, false);
  await assert.rejects(
    () => disabled.sendDingTalk("user-1", { confirmed: true }),
    (error) => error.statusCode === 403,
  );

  const enabled = createWebRuntimeService({
    allowDingTalk: true,
    dingTalkStatus: () => ({ configured: true, transport: "dws-webhook", destinationLabel: "案件群", message: "ready" }),
    sendDingTalkMessage: async (payload) => ({ sent: payload.confirmed === true, destinationLabel: "案件群" }),
  });
  const result = await enabled.sendDingTalk("user-1", { confirmed: true });
  assert.equal(result.sent, true);
});

test("web DingTalk stores a separate in-session webhook for each user", async () => {
  let observedConfiguration;
  const service = createWebRuntimeService({
    allowDingTalk: true,
    sendDingTalkMessage: async (payload, options) => {
      observedConfiguration = options.configuration;
      return { sent: payload.confirmed === true, destinationLabel: options.configuration.label };
    },
  });
  const status = service.configureDingTalk("user-1", {
    webhookUrl: "https://oapi.dingtalk.com/robot/send?access_token=user-one-token",
    secret: "SEC-user-one",
    label: "用户一案件群",
    confirmed: true,
  });
  assert.equal(status.configured, true);
  assert.equal(status.destinationLabel, "用户一案件群");
  assert.equal(service.getDingTalkStatus("user-2").configured, false);
  const result = await service.sendDingTalk("user-1", { title: "结果", markdown: "内容", confirmed: true });
  assert.equal(result.destinationLabel, "用户一案件群");
  assert.equal(observedConfiguration.token, "user-one-token");
});
