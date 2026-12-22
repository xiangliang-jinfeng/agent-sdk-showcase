import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import {
  buildRobotWebhookUrl,
  extractWebhookToken,
  sendRobotMarkdown,
} from "../lib/dingtalk/robot.mjs";

const token = "abcDEF0123456789abcDEF0123456789";
const secret = "SEC0123456789abcdefghijklmnop";

test("钉钉机器人配置接受完整 Webhook 或 access_token", () => {
  assert.equal(extractWebhookToken(token), token);
  assert.equal(
    extractWebhookToken(`https://oapi.dingtalk.com/robot/send?access_token=${token}`),
    token,
  );
});

test("加签机器人使用 timestamp 与 HMAC-SHA256 签名", () => {
  const timestamp = 1_728_880_000_000;
  const url = buildRobotWebhookUrl({ token, secret }, timestamp);
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}\n${secret}`)
    .digest("base64");
  assert.equal(url.origin, "https://oapi.dingtalk.com");
  assert.equal(url.searchParams.get("access_token"), token);
  assert.equal(url.searchParams.get("timestamp"), String(timestamp));
  assert.equal(url.searchParams.get("sign"), expected);
});

test("Markdown 消息通过真实机器人协议发送", async () => {
  let captured;
  const result = await sendRobotMarkdown(
    { token },
    { title: "AUREVIA 测试", markdown: "### AUREVIA\n\n连接成功" },
    {
      fetchImpl: async (url, init) => {
        captured = { url: String(url), init };
        return new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  );
  const body = JSON.parse(captured.init.body);
  assert.equal(result.sent, true);
  assert.equal(body.msgtype, "markdown");
  assert.equal(body.markdown.title, "AUREVIA 测试");
  assert.equal(body.markdown.text, "### AUREVIA\n\n连接成功");
  assert.equal(new URL(captured.url).searchParams.get("access_token"), token);
});

test("钉钉接口错误不会被误报为发送成功", async () => {
  await assert.rejects(
    sendRobotMarkdown(
      { token },
      { title: "AUREVIA 测试", markdown: "内容" },
      {
        fetchImpl: async () => new Response(JSON.stringify({ errcode: 310000, errmsg: "keywords not in content" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      },
    ),
    /keywords not in content/,
  );
});
