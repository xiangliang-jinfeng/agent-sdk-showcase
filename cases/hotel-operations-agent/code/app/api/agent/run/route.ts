import {
  prepareAgentContext,
  type AgentView,
} from "../../../../lib/agent/resources";
import { runHotelWorkflow } from "../../../../lib/agent/agent-sdk-runtime.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const agentViews = new Set<AgentView>(["home", "work", "agent", "customers", "resources"]);

type AgentRunRequest = {
  prompt?: string;
  question?: string;
  agentContext?: {
    activeView?: AgentView;
    businessId?: string;
  };
};

export async function POST(request: Request) {
  let body: AgentRunRequest;
  try {
    body = await request.json() as AgentRunRequest;
  } catch {
    return Response.json({ error: "请求内容不是有效的 JSON。" }, { status: 400 });
  }

  const prompt = body.prompt?.trim();
  const question = body.question?.trim();
  if (!prompt || !question) {
    return Response.json({ error: "Agent 任务描述不能为空。" }, { status: 400 });
  }
  if (prompt.length > 30_000 || question.length > 2_000) {
    return Response.json({ error: "Agent 任务描述过长。" }, { status: 400 });
  }

  const activeView = body.agentContext?.activeView;
  const context = prepareAgentContext({
    question,
    activeView: activeView && agentViews.has(activeView) ? activeView : "home",
    businessId: body.agentContext?.businessId?.slice(0, 120),
  });
  const abortController = new AbortController();
  const abortQuery = () => abortController.abort();
  request.signal.addEventListener("abort", abortQuery, { once: true });

  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      };

      try {
        await runHotelWorkflow({
          prompt,
          context,
          abortController,
          onEvent: send,
        });
      } catch {
        // The runtime emits a normalized Agent Contract error before throwing.
      } finally {
        request.signal.removeEventListener("abort", abortQuery);
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
      abortController.abort();
      request.signal.removeEventListener("abort", abortQuery);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
