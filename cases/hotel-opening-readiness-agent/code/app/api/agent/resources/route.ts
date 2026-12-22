import { getAgentResourceCatalog } from "../../../../lib/agent/resources";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return Response.json({
    resources: getAgentResourceCatalog(),
    mode: "server-adapters",
    note: "当前连接均为合成 Demo 数据资源。",
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
