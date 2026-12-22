import { createHmac } from "node:crypto";

const MAX_MESSAGE_LENGTH = 18_000;
const DEFAULT_WEBHOOK_ENDPOINT = "https://oapi.dingtalk.com/robot/send";

function cleanText(value, limit) {
  return String(value ?? "").replace(/\r\n/g, "\n").trim().slice(0, limit);
}

function webhookConfiguration(env = process.env) {
  const configuredUrl = cleanText(env.DINGTALK_WEBHOOK_URL, 2_000);
  let endpoint;
  if (configuredUrl) {
    try {
      endpoint = new URL(configuredUrl);
    } catch {
      endpoint = null;
    }
  }
  const token = cleanText(
    env.DINGTALK_WEBHOOK_TOKEN || endpoint?.searchParams.get("access_token"),
    1_000,
  );
  if (!endpoint && token) endpoint = new URL(DEFAULT_WEBHOOK_ENDPOINT);
  if (endpoint && token) endpoint.searchParams.set("access_token", token);
  return {
    endpoint,
    token,
    secret: cleanText(env.DINGTALK_WEBHOOK_SECRET, 1_000),
    label: cleanText(env.DINGTALK_WEBHOOK_LABEL, 80) || "已配置的钉钉群机器人",
  };
}

function assertSafeEndpoint(endpoint, env) {
  if (!endpoint || endpoint.protocol !== "https:") throw new Error("钉钉 Webhook 地址无效");
  const extraHosts = cleanText(env.DINGTALK_WEBHOOK_ALLOW_HOSTS, 2_000)
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const allowedHosts = new Set(["oapi.dingtalk.com", ...extraHosts]);
  if (!allowedHosts.has(endpoint.hostname.toLowerCase())) {
    throw new Error("钉钉 Webhook 地址不在管理员允许的域名范围内");
  }
}

function signedEndpoint(configuration) {
  const endpoint = new URL(configuration.endpoint);
  if (!configuration.secret) return endpoint;
  const timestamp = Date.now();
  const signature = createHmac("sha256", configuration.secret)
    .update(`${timestamp}\n${configuration.secret}`)
    .digest("base64");
  endpoint.searchParams.set("timestamp", String(timestamp));
  endpoint.searchParams.set("sign", signature);
  return endpoint;
}

function safeError(error, secrets = []) {
  let detail = cleanText(error?.message || "钉钉 Webhook 发送失败", 1_200);
  for (const secret of secrets.filter(Boolean)) detail = detail.split(secret).join("[敏感配置已隐藏]");
  return detail.replace(/https:\/\/[^\s]+/g, "[Webhook 地址已隐藏]");
}

function resolveConfiguration(env, configuration) {
  if (!configuration) return webhookConfiguration(env);
  return {
    endpoint: configuration.endpoint instanceof URL
      ? new URL(configuration.endpoint)
      : new URL(String(configuration.endpoint)),
    token: cleanText(configuration.token, 1_000),
    secret: cleanText(configuration.secret, 1_000),
    label: cleanText(configuration.label, 80) || "已配置的钉钉群机器人",
  };
}

export function createDingTalkWebhookConfiguration(input, { env = process.env } = {}) {
  if (input?.confirmed !== true) throw new Error("保存钉钉配置前必须确认目标群权限");
  const webhookUrl = cleanText(input?.webhookUrl, 2_000);
  if (!webhookUrl) throw new Error("请填写钉钉群机器人 Webhook 地址");
  let endpoint;
  try {
    endpoint = new URL(webhookUrl);
  } catch {
    throw new Error("钉钉 Webhook 地址无效");
  }
  const token = cleanText(endpoint.searchParams.get("access_token"), 1_000);
  if (!token) throw new Error("钉钉 Webhook 地址缺少 access_token");
  endpoint.searchParams.set("access_token", token);
  assertSafeEndpoint(endpoint, env);
  return {
    endpoint,
    token,
    secret: cleanText(input?.secret, 1_000),
    label: cleanText(input?.label, 80) || "案件协作群",
  };
}

export function getDingTalkWebhookStatus({ env = process.env, configuration } = {}) {
  const resolved = resolveConfiguration(env, configuration);
  const configured = Boolean(resolved.endpoint && resolved.token);
  return {
    configured,
    transport: "dws-webhook",
    destinationLabel: configured ? resolved.label : "钉钉群机器人",
    message: configured
      ? "目标群已安全配置，发送前需要律师确认"
      : "请在应用内配置钉钉群机器人 Webhook",
  };
}

export async function sendDingTalkWebhookMessage(payload, {
  env = process.env,
  fetchImpl = globalThis.fetch,
  configuration,
} = {}) {
  if (payload?.confirmed !== true) throw new Error("发送钉钉前必须完成内容确认");

  const resolved = resolveConfiguration(env, configuration);
  if (!resolved.token || !resolved.endpoint) throw new Error("尚未配置钉钉群机器人 Webhook");
  assertSafeEndpoint(resolved.endpoint, env);

  const title = cleanText(payload.title, 80);
  const markdown = cleanText(payload.markdown, MAX_MESSAGE_LENGTH);
  if (!title) throw new Error("钉钉消息标题不能为空");
  if (!markdown) throw new Error("钉钉消息内容不能为空");
  if (typeof fetchImpl !== "function") throw new Error("当前服务无法发起钉钉 Webhook 请求");

  try {
    const response = await fetchImpl(signedEndpoint(resolved), {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        msgtype: "markdown",
        markdown: { title, text: markdown },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    let receipt = {};
    try {
      receipt = text ? JSON.parse(text) : {};
    } catch {
      receipt = { message: text.slice(0, 500) };
    }
    if (!response.ok || (typeof receipt.errcode === "number" && receipt.errcode !== 0)) {
      throw new Error(receipt.errmsg || receipt.message || `钉钉 Webhook 返回 HTTP ${response.status}`);
    }
    return {
      sent: true,
      transport: "dws-webhook",
      destinationLabel: getDingTalkWebhookStatus({ env, configuration: resolved }).destinationLabel,
      receipt,
    };
  } catch (error) {
    throw new Error(safeError(error, [resolved.token, resolved.secret]));
  }
}

export const dingTalkWebhookInternals = {
  signedEndpoint,
  webhookConfiguration,
};
