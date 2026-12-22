import assert from "node:assert/strict";
import test from "node:test";

import {
  createDingTalkWebhookConfiguration,
  getDingTalkWebhookStatus,
  sendDingTalkWebhookMessage,
} from "../lib/agent/dingtalk-webhook.mjs";

test("DingTalk webhook can be configured per user without returning secrets", () => {
  const configuration = createDingTalkWebhookConfiguration({
    webhookUrl: "https://oapi.dingtalk.com/robot/send?access_token=user-token-value",
    secret: "SEC-user-secret",
    label: "华辰案件群",
    confirmed: true,
  });
  const status = getDingTalkWebhookStatus({ configuration });
  assert.equal(status.configured, true);
  assert.equal(status.destinationLabel, "华辰案件群");
  assert.equal(JSON.stringify(status).includes("user-token-value"), false);
  assert.throws(
    () => createDingTalkWebhookConfiguration({
      webhookUrl: "https://example.com/robot/send?access_token=bad",
      confirmed: true,
    }),
    /允许的域名范围/,
  );
});

test("DingTalk webhook status never returns the configured token", () => {
  const status = getDingTalkWebhookStatus({
    env: {
      DINGTALK_WEBHOOK_TOKEN: "secret-token-value",
      DINGTALK_WEBHOOK_LABEL: "诉讼项目群",
    },
  });
  assert.equal(status.configured, true);
  assert.equal(status.destinationLabel, "诉讼项目群");
  assert.equal(JSON.stringify(status).includes("secret-token-value"), false);
});

test("DingTalk webhook send requires an explicit host confirmation", async () => {
  await assert.rejects(
    () => sendDingTalkWebhookMessage({ title: "案件结果", markdown: "内容" }, {
      env: { DINGTALK_WEBHOOK_TOKEN: "secret-token-value" },
      fetchImpl: async () => new Response("{}"),
    }),
    /必须完成内容确认/,
  );
});

test("DingTalk webhook sends markdown directly without exposing the token", async () => {
  let observed;
  const result = await sendDingTalkWebhookMessage({
    title: "案件结果",
    markdown: "第一段\n\n第二段",
    confirmed: true,
  }, {
    env: {
      DINGTALK_WEBHOOK_URL: "https://oapi.dingtalk.com/robot/send?access_token=secret-token-value",
      DINGTALK_WEBHOOK_LABEL: "案件协作群",
    },
    fetchImpl: async (url, init) => {
      observed = { url: String(url), init };
      return new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), { status: 200 });
    },
  });

  assert.equal(result.sent, true);
  assert.equal(result.destinationLabel, "案件协作群");
  assert.match(observed.url, /^https:\/\/oapi\.dingtalk\.com\/robot\/send\?/);
  assert.equal(new URL(observed.url).searchParams.get("access_token"), "secret-token-value");
  assert.deepEqual(JSON.parse(observed.init.body), {
    msgtype: "markdown",
    markdown: { title: "案件结果", text: "第一段\n\n第二段" },
  });
});

test("DingTalk webhook errors redact the token", async () => {
  await assert.rejects(
    () => sendDingTalkWebhookMessage({ title: "案件结果", markdown: "内容", confirmed: true }, {
      env: { DINGTALK_WEBHOOK_TOKEN: "secret-token-value" },
      fetchImpl: async () => {
        throw new Error("request failed with secret-token-value at https://oapi.dingtalk.com/robot/send");
      },
    }),
    (error) => {
      assert.equal(error.message.includes("secret-token-value"), false);
      assert.match(error.message, /已隐藏/);
      return true;
    },
  );
});
