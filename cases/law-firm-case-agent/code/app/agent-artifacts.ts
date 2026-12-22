export type AgentExportFormat = "md" | "docx" | "pdf";

export type AgentArtifactInput = {
  contextLabel: string;
  contextTitle: string;
  contextReference: string;
  prompt: string;
  answer: string;
};

export type ContentArtifactInput = {
  filenameBase: string;
  markdown: string;
};

type MarkdownInline = {
  text: string;
  bold?: boolean;
  code?: boolean;
  href?: string;
};

type MarkdownBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "rule" };

function parseInline(value: string): MarkdownInline[] {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  const result: MarkdownInline[] = [];
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) result.push({ text: value.slice(cursor, start) });
    const token = match[0];
    if (token.startsWith("**")) {
      result.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith("`")) {
      result.push({ text: token.slice(1, -1), code: true });
    } else {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      result.push(link ? { text: link[1], href: link[2] } : { text: token });
    }
    cursor = start + token.length;
  }
  if (cursor < value.length) result.push({ text: value.slice(cursor) });
  return result.length ? result : [{ text: value }];
}

function tableCells(line: string) {
  return line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
}

function isTableDivider(line: string) {
  return line.includes("|") && tableCells(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

function parseMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }

    if (line.includes("|") && isTableDivider(lines[index + 1] ?? "")) {
      const headers = tableCells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(tableCells(lines[index]));
        index += 1;
      }
      blocks.push({ kind: "table", headers, rows });
      continue;
    }

    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*+]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^[-*+]\s+/, ""));
        index += 1;
      }
      blocks.push({ kind: "list", ordered: false, items });
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\d+\.\s+/, ""));
        index += 1;
      }
      blocks.push({ kind: "list", ordered: true, items });
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ kind: "quote", text: quote.join(" ") });
      continue;
    }

    if (/^-{3,}$/.test(line.trim())) {
      blocks.push({ kind: "rule" });
      index += 1;
      continue;
    }

    blocks.push({ kind: "paragraph", text: line.trim().replace(/\s{2,}$/, "") });
    index += 1;
  }

  return blocks;
}

function safeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "Agent-回答";
}

function artifactFilename(input: ContentArtifactInput, extension: AgentExportFormat) {
  return `${safeFilename(input.filenameBase)}.${extension}`;
}

export function createAgentMarkdown(input: AgentArtifactInput) {
  const generatedAt = new Date().toLocaleString("zh-CN", { hour12: false });
  return [
    "# 律枢 Agent 工作结果",
    "",
    `- ${input.contextLabel}：${input.contextTitle}`,
    `- 范围标识：${input.contextReference}`,
    `- 生成时间：${generatedAt}`,
    "- 复核状态：AI 生成内容，仍需律师复核",
    "",
    "## 律师指令",
    "",
    input.prompt.trim() || "未记录",
    "",
    "## Agent 回答",
    "",
    input.answer.trim(),
    "",
  ].join("\n");
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

async function downloadMarkdown(input: ContentArtifactInput) {
  const filename = artifactFilename(input, "md");
  downloadBlob(new Blob([input.markdown], { type: "text/markdown;charset=utf-8" }), filename);
  return filename;
}

async function downloadDocx(input: ContentArtifactInput) {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    Footer,
    HeadingLevel,
    Packer,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import("docx");
  const body: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];
  const inlineRuns = (value: string, color = "26364D") => parseInline(value).map((part) => new TextRun({
    text: part.href ? `${part.text}（${part.href}）` : part.text,
    bold: part.bold,
    color: part.href ? "285A91" : color,
    font: part.code ? "Menlo" : "PingFang SC",
    shading: part.code ? { type: ShadingType.CLEAR, fill: "EEF2F6" } : undefined,
  }));

  for (const block of parseMarkdown(input.markdown)) {
    if (block.kind === "heading") {
      body.push(new Paragraph({
        children: inlineRuns(block.text, block.level === 1 ? "17243A" : "233A5E"),
        heading: block.level === 1 ? HeadingLevel.TITLE : block.level === 2 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
        alignment: block.level === 1 ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: block.level === 1 ? { before: 120, after: 300 } : { before: 260, after: 120 },
        border: block.level === 2 ? { bottom: { color: "B8C5D6", style: BorderStyle.SINGLE, size: 6, space: 6 } } : undefined,
      }));
      continue;
    }

    if (block.kind === "table") {
      const makeCell = (value: string, header: boolean) => new TableCell({
        children: [new Paragraph({
          children: header
            ? [new TextRun({ text: parseInline(value).map((part) => part.text).join(""), bold: true, color: "FFFFFF", font: "PingFang SC" })]
            : inlineRuns(value),
          spacing: { before: 45, after: 45 },
        })],
        shading: { type: ShadingType.CLEAR, fill: header ? "355B89" : "FFFFFF" },
        margins: { top: 80, bottom: 80, left: 100, right: 100 },
      });
      const rows = [
        new TableRow({ tableHeader: true, children: block.headers.map((cell) => makeCell(cell, true)) }),
        ...block.rows.map((row) => new TableRow({ children: block.headers.map((_, cellIndex) => makeCell(row[cellIndex] ?? "", false)) })),
      ];
      body.push(new Table({
        rows,
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.SINGLE, size: 4, color: "AEBAC9" },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: "AEBAC9" },
          left: { style: BorderStyle.SINGLE, size: 4, color: "AEBAC9" },
          right: { style: BorderStyle.SINGLE, size: 4, color: "AEBAC9" },
          insideHorizontal: { style: BorderStyle.SINGLE, size: 3, color: "D7DEE7" },
          insideVertical: { style: BorderStyle.SINGLE, size: 3, color: "D7DEE7" },
        },
      }));
      body.push(new Paragraph({ text: "", spacing: { after: 90 } }));
      continue;
    }

    if (block.kind === "list") {
      block.items.forEach((item) => body.push(new Paragraph({
        children: inlineRuns(item),
        ...(block.ordered ? { numbering: { reference: "legal-numbering", level: 0 } } : { bullet: { level: 0 } }),
        indent: { left: 420, hanging: 220 },
        spacing: { after: 70, line: 330 },
      })));
      continue;
    }

    if (block.kind === "quote") {
      body.push(new Paragraph({
        children: inlineRuns(block.text, "596679"),
        indent: { left: 300, right: 240 },
        spacing: { before: 80, after: 150, line: 320 },
        shading: { type: ShadingType.CLEAR, fill: "F1F4F8" },
        border: { left: { color: "5077A8", style: BorderStyle.SINGLE, size: 16, space: 8 } },
      }));
      continue;
    }

    if (block.kind === "rule") {
      body.push(new Paragraph({ border: { bottom: { color: "C8D1DC", style: BorderStyle.SINGLE, size: 5, space: 8 } }, spacing: { before: 80, after: 140 } }));
      continue;
    }

    body.push(new Paragraph({ children: inlineRuns(block.text), spacing: { after: 120, line: 360 }, alignment: AlignmentType.JUSTIFIED }));
  }

  const documentFile = new Document({
    numbering: {
      config: [{
        reference: "legal-numbering",
        levels: [{ level: 0, format: "decimal", text: "%1.", alignment: AlignmentType.START, style: { paragraph: { indent: { left: 420, hanging: 220 } } } }],
      }],
    },
    styles: {
      default: { document: { run: { font: "PingFang SC", size: 21, color: "26364D" }, paragraph: { spacing: { line: 340 } } } },
      paragraphStyles: [
        { id: "Title", name: "Title", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: "PingFang SC", size: 34, bold: true, color: "17243A" }, paragraph: { spacing: { after: 300 }, alignment: AlignmentType.CENTER } },
        { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: "PingFang SC", size: 26, bold: true, color: "233A5E" }, paragraph: { spacing: { before: 260, after: 120 } } },
        { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: "PingFang SC", size: 23, bold: true, color: "314B70" }, paragraph: { spacing: { before: 210, after: 90 } } },
      ],
    },
    sections: [{
      properties: { page: { margin: { top: 1_250, right: 1_220, bottom: 1_180, left: 1_220 } } },
      footers: {
        default: new Footer({ children: [new Paragraph({
          children: [new TextRun({ text: "律枢律师 Agent · 演示文档 · 需经承办律师复核", color: "7A8595", size: 17, font: "PingFang SC" })],
          alignment: AlignmentType.CENTER,
          border: { top: { color: "D7DEE7", style: BorderStyle.SINGLE, size: 4, space: 8 } },
        })] }),
      },
      children: body,
    }],
  });
  const filename = artifactFilename(input, "docx");
  downloadBlob(await Packer.toBlob(documentFile), filename);
  return filename;
}

async function downloadPdf(input: ContentArtifactInput) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  const source = document.createElement("article");
  source.className = "agent-export-render";
  const content = document.createElement("main");
  content.className = "agent-export-document";
  const appendInline = (parent: HTMLElement, value: string) => {
    for (const part of parseInline(value)) {
      const node = part.bold
        ? document.createElement("strong")
        : part.code
          ? document.createElement("code")
          : part.href
            ? document.createElement("a")
            : document.createElement("span");
      node.textContent = part.text;
      if (node instanceof HTMLAnchorElement && part.href) node.href = part.href;
      parent.append(node);
    }
  };
  for (const block of parseMarkdown(input.markdown)) {
    if (block.kind === "heading") {
      const heading = document.createElement(block.level === 1 ? "h1" : block.level === 2 ? "h2" : "h3");
      appendInline(heading, block.text);
      content.append(heading);
    } else if (block.kind === "paragraph") {
      const paragraph = document.createElement("p");
      appendInline(paragraph, block.text);
      content.append(paragraph);
    } else if (block.kind === "quote") {
      const quote = document.createElement("blockquote");
      appendInline(quote, block.text);
      content.append(quote);
    } else if (block.kind === "list") {
      const list = document.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) {
        const listItem = document.createElement("li");
        appendInline(listItem, item);
        list.append(listItem);
      }
      content.append(list);
    } else if (block.kind === "table") {
      const wrap = document.createElement("div");
      wrap.className = "agent-export-table-wrap";
      const table = document.createElement("table");
      const head = document.createElement("thead");
      const headRow = document.createElement("tr");
      block.headers.forEach((value) => {
        const cell = document.createElement("th");
        appendInline(cell, value);
        headRow.append(cell);
      });
      head.append(headRow);
      table.append(head);
      const body = document.createElement("tbody");
      block.rows.forEach((row) => {
        const tableRow = document.createElement("tr");
        block.headers.forEach((_, cellIndex) => {
          const cell = document.createElement("td");
          appendInline(cell, row[cellIndex] ?? "");
          tableRow.append(cell);
        });
        body.append(tableRow);
      });
      table.append(body);
      wrap.append(table);
      content.append(wrap);
    } else {
      content.append(document.createElement("hr"));
    }
  }
  source.append(content);
  document.body.append(source);

  try {
    const canvas = await html2canvas(source, {
      backgroundColor: "#ffffff",
      logging: false,
      scale: 2,
      useCORS: true,
    });
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    pdf.setProperties({ title: input.filenameBase, subject: "律枢律师 Agent 演示文档（需律师复核）", creator: "律枢律师 Agent" });
    const margin = 12;
    const contentWidthMm = 210 - margin * 2;
    const contentHeightMm = 297 - margin * 2;
    const pageSlicePx = Math.floor(canvas.width * contentHeightMm / contentWidthMm);

    for (let offsetY = 0, pageIndex = 0; offsetY < canvas.height; offsetY += pageSlicePx, pageIndex += 1) {
      const sliceHeight = Math.min(pageSlicePx, canvas.height - offsetY);
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeight;
      pageCanvas.getContext("2d")?.drawImage(canvas, 0, offsetY, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
      if (pageIndex > 0) pdf.addPage();
      const imageHeightMm = sliceHeight * contentWidthMm / canvas.width;
      pdf.addImage(pageCanvas.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, contentWidthMm, imageHeightMm, undefined, "FAST");
      pdf.setFontSize(8);
      pdf.setTextColor(126, 137, 153);
      pdf.text(`律枢律师 Agent · 演示文档 · 第 ${pageIndex + 1} 页`, 105, 291, { align: "center" });
    }

    const filename = artifactFilename(input, "pdf");
    pdf.save(filename);
    return filename;
  } finally {
    source.remove();
  }
}

export async function downloadContentArtifact(format: AgentExportFormat, input: ContentArtifactInput) {
  if (!input.markdown.trim()) throw new Error("当前没有可下载的内容");
  if (format === "md") return downloadMarkdown(input);
  if (format === "docx") return downloadDocx(input);
  return downloadPdf(input);
}

export async function downloadAgentArtifact(format: AgentExportFormat, input: AgentArtifactInput) {
  if (!input.answer.trim()) throw new Error("当前没有可下载的 Agent 回答");
  const date = new Date().toISOString().slice(0, 10);
  return downloadContentArtifact(format, {
    filenameBase: `${input.contextTitle}-Agent工作结果-${date}`,
    markdown: createAgentMarkdown(input),
  });
}
