import { getRuntimeStatus } from "../../../../lib/agent/agent-sdk-runtime.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return Response.json(await getRuntimeStatus(), {
    headers: { "Cache-Control": "no-store" },
  });
}
