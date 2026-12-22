import { createHmac } from "node:crypto";

const DINGTALK_ROBOT_ENDPOINT = "https://oapi.dingtalk.com/robot/send";

export class DingTalkRobotError extends Error {
  constructor(message, code = "dingtalk_robot_error") {
    super(message);
    this.name = "DingTalkRobotError";
    this.code = code;
  }
}

export function extractWebhookToken(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!input) return "";
  if (!input.includes("access_token=")) return input;

  try {
    return new URL(input).searchParams.get("access_token")?.trim() ?? "";
  } catch {
    return "";
  }
}

export function validateRobotConfig(input) {
  const token = extractWebhookToken(input?.token ?? input?.webhook ?? "");
  const secret = typeof input?.secret === "string" ? input.secret.trim() : "";
  if (!token || !/^[A-Za-z0-9_-]{16,256}$/.test(token)) {
    throw new DingTalkRobotError("机器人 Webhook 或 access_token 格式无效。", "invalid_token");
  }
  if (secret && !/^SEC[A-Za-z0-9+/=_-]{12,256}$/.test(secret)) {
    throw new DingTalkRobotError("加签密钥格式无效，应以 SEC 开头。", "invalid_secret");
  }
  return { token, secret };
}

export function buildRobotWebhookUrl(config, timestamp = Date.now()) {
  const { token, secret } = validateRobotConfig(config);
  const url = new URL(DINGTALK_ROBOT_ENDPOINT);
  url.searchParams.set("access_token", token);
  if (secret) {
    const signature = createHmac("sha256", secret)
      .update(`${timestamp}\n${secret}`)
      .digest("base64");
    url.searchParams.set("timestamp", String(timestamp));
    url.searchParams.set("sign", signature);
  }
  return url;
}

export async function sendRobotMarkdown(config, message, options = {}) {
  const title = typeof message?.title === "string" ? message.title.trim().slice(0, 80) : "";
  const markdown = typeof message?.markdown === "string" ? message.markdown.trim() : "";
  if (!title || !markdown) throw new DingTalkRobotError("消息标题和内容不能为空。", "invalid_message");
  if (markdown.length > 18_000) throw new DingTalkRobotError("Agent 输出过长，请先下载后精简再发送。", "message_too_long");

  const fetchImpl = options.fetchImpl ?? fetch;
  const timestamp = options.timestamp ?? Date.now();
  const timeoutMs = options.timeoutMs ?? 20_000;
  let response;
  try {
    response = await fetchImpl(buildRobotWebhookUrl(config, timestamp), {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        msgtype: "markdown",
        markdown: { title, text: markdown },
        at: { atMobiles: [], atUserIds: [], isAtAll: false },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === "TimeoutError") throw new DingTalkRobotError("连接钉钉超时，请检查网络后重试。", "timeout");
    throw new DingTalkRobotError("无法连接钉钉，请检查网络和机器人配置。", "network_error");
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.errcode !== 0) {
    const detail = typeof payload?.errmsg === "string" ? payload.errmsg : "钉钉接口返回异常";
    throw new DingTalkRobotError(`钉钉发送失败：${detail}`, String(payload?.errcode ?? response.status));
  }
  return { sent: true, message: "Agent 输出已发送到钉钉群" };
}
