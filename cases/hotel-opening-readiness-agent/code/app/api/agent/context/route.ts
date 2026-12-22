import {
  prepareAgentContext,
  type AgentView,
} from "../../../../lib/agent/resources";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const agentViews = new Set<AgentView>(["overview", "projects", "products", "checklist", "data", "agent"]);

type ContextRequest = {
  question?: string;
  activeView?: AgentView;
  projectId?: string;
};

export async function POST(request: Request) {
  let body: ContextRequest;
  try {
    body = await request.json() as ContextRequest;
  } catch {
    return Response.json({ error: "请求内容不是有效的 JSON。" }, { status: 400 });
  }

  const question = body.question?.trim();
  if (!question) return Response.json({ error: "问题不能为空。" }, { status: 400 });
  if (question.length > 2_000) return Response.json({ error: "问题过长。" }, { status: 400 });

  return Response.json(prepareAgentContext({
    question,
    activeView: body.activeView && agentViews.has(body.activeView) ? body.activeView : "overview",
    projectId: body.projectId?.slice(0, 120),
  }), {
    headers: { "Cache-Control": "no-store" },
  });
}
