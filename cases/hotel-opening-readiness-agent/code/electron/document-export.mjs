import { writeFile } from "node:fs/promises";
import path from "node:path";

import { app, BrowserWindow, dialog } from "electron";

import {
  agentExportFilename,
  buildAgentDocx,
  buildAgentMarkdown,
  normalizeAgentExportPayload,
  renderAgentExportHtml,
} from "../lib/export/agent-document.mjs";

const exportFormats = {
  md: {
    extension: "md",
    filterName: "Markdown 文档",
    mime: "text/markdown;charset=utf-8",
    success: "Agent 输出已保存为 Markdown",
  },
  docx: {
    extension: "docx",
    filterName: "Word 文档",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    success: "Agent 输出已保存为 Word 文档",
  },
  pdf: {
    extension: "pdf",
    filterName: "PDF 文档",
    mime: "application/pdf",
    success: "Agent 输出已保存为 PDF",
  },
};

export async function exportAgentDocument(input, parentWindow) {
  const format = typeof input?.format === "string" ? input.format : "";
  const formatConfig = exportFormats[format];
  if (!formatConfig) throw new Error("不支持这个导出格式。");
  const payload = normalizeAgentExportPayload(input);
  const filename = agentExportFilename(payload, formatConfig.extension);
  const options = {
    title: `导出 ${formatConfig.filterName}`,
    defaultPath: path.join(app.getPath("downloads"), filename),
    filters: [{ name: formatConfig.filterName, extensions: [formatConfig.extension] }],
    properties: ["createDirectory", "showOverwriteConfirmation"],
  };
  const result = parentWindow && !parentWindow.isDestroyed()
    ? await dialog.showSaveDialog(parentWindow, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return { saved: false, cancelled: true, format, message: "已取消下载" };

  let buffer;
  if (format === "md") buffer = Buffer.from(buildAgentMarkdown(payload), "utf8");
  else if (format === "docx") buffer = await buildAgentDocx(payload);
  else buffer = await createAgentPdfBuffer(payload);

  await writeFile(result.filePath, buffer);
  return {
    saved: true,
    cancelled: false,
    format,
    filePath: result.filePath,
    filename: path.basename(result.filePath),
    mime: formatConfig.mime,
    message: formatConfig.success,
  };
}

export async function createAgentPdfBuffer(input) {
  const html = renderAgentExportHtml(input);
  const exportWindow = new BrowserWindow({
    show: false,
    width: 960,
    height: 1200,
    backgroundColor: "#ffffff",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      javascript: false,
    },
  });
  exportWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  exportWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("data:text/html")) event.preventDefault();
  });
  try {
    const encoded = Buffer.from(html, "utf8").toString("base64");
    await exportWindow.loadURL(`data:text/html;base64,${encoded}`);
    return await exportWindow.webContents.printToPDF({
      pageSize: "Letter",
      landscape: false,
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      generateDocumentOutline: true,
      generateTaggedPDF: true,
      headerTemplate: "<div></div>",
      footerTemplate: `<div style="box-sizing:border-box;width:100%;padding:0 19mm;color:#71828a;font-family:Arial,sans-serif;font-size:8px;display:flex;justify-content:space-between;"><span>Agent 建议仅供团队审阅 · 关键动作需人工确认</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    });
  } finally {
    if (!exportWindow.isDestroyed()) exportWindow.destroy();
  }
}
