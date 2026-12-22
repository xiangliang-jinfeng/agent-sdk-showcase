import { DingTalkRobotError, extractWebhookToken, sendRobotMarkdown } from "../../../../lib/dingtalk/robot.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type SendRequest = {
  title?: string;
  markdown?: string;
};

function webhookToken() {
  return extractWebhookToken(process.env.DINGTALK_WEBHOOK_TOKEN);
}

export async function GET() {
  return Response.json({
    configured: Boolean(webhookToken()),
    connected: Boolean(webhookToken()),
    signed: Boolean(process.env.DINGTALK_WEBHOOK_SECRET?.trim()),
    message: webhookToken() ? "钉钉群机器人已通过环境变量配置" : "尚未配置钉钉群机器人",
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  let body: SendRequest;
  try {
    body = await request.json() as SendRequest;
  } catch {
    return Response.json({ error: "发送内容不是有效的 JSON。" }, { status: 400 });
  }

  const title = body.title?.trim().slice(0, 80);
  const markdown = body.markdown?.trim();
  if (!title || !markdown) return Response.json({ error: "消息标题和内容不能为空。" }, { status: 400 });
  if (markdown.length > 18_000) return Response.json({ error: "Agent 输出过长，请先下载后精简再发送。" }, { status: 413 });

  const token = webhookToken();
  if (!token) {
    return Response.json({
      error: "钉钉机器人尚未配置。请在 .env.agent.local 中填写 DINGTALK_WEBHOOK_TOKEN 并重启桌面应用。",
    }, { status: 503 });
  }

  try {
    const result = await sendRobotMarkdown({ token, secret: process.env.DINGTALK_WEBHOOK_SECRET }, { title, markdown });
    return Response.json(result);
  } catch (caught) {
    const error = caught instanceof DingTalkRobotError ? caught : null;
    return Response.json({
      error: error?.message ?? "钉钉发送失败，请检查机器人配置和网络连接。",
    }, { status: error?.code === "invalid_token" || error?.code === "invalid_secret" ? 400 : 502 });
  }
}
