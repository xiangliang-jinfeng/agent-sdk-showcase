import {
  agentExportFilename,
  buildAgentDocx,
  buildAgentMarkdown,
  normalizeAgentExportPayload,
  renderAgentExportHtml,
} from "../../../../lib/export/agent-document.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ExportRequest = {
  title?: string;
  context?: string;
  generatedAt?: string;
  markdown: string;
  format?: "md" | "docx" | "html";
};

export async function POST(request: Request) {
  let body: ExportRequest;
  try {
    body = await request.json() as ExportRequest;
  } catch {
    return Response.json({ error: "导出内容不是有效的 JSON。" }, { status: 400 });
  }

  try {
    const payload = normalizeAgentExportPayload(body);
    if (body.format === "html") {
      return new Response(renderAgentExportHtml(payload), {
        headers: { "Content-Type": "text/html;charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    if (body.format === "md") {
      const filename = agentExportFilename(payload, "md");
      return new Response(buildAgentMarkdown(payload), { headers: downloadHeaders(filename, "text/markdown;charset=utf-8") });
    }
    if (body.format === "docx") {
      const filename = agentExportFilename(payload, "docx");
      const buffer = await buildAgentDocx(payload);
      return new Response(new Uint8Array(buffer), { headers: downloadHeaders(filename, "application/vnd.openxmlformats-officedocument.wordprocessingml.document") });
    }
    return Response.json({ error: "浏览器预览不支持直接生成这个格式，请使用桌面 APP。" }, { status: 400 });
  } catch (caught) {
    return Response.json({ error: caught instanceof Error ? caught.message : "Agent 输出导出失败。" }, { status: 400 });
  }
}

function downloadHeaders(filename: string, contentType: string) {
  return {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "no-store",
  };
}
