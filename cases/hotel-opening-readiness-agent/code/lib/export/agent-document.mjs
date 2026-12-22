import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  LevelFormat,
  LineRuleType,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";

const AUREVIA_COPPER = "C5663D";
const AUREVIA_PINE = "103B37";
const TEXT = "243943";
const MUTED = "687A83";
const LIGHT_FILL = "F3F6F7";
const TABLE_BORDER = "D9E1E4";
const DOCUMENT_FONT = {
  ascii: "Arial Unicode MS",
  hAnsi: "Arial Unicode MS",
  eastAsia: "Arial Unicode MS",
  cs: "Arial Unicode MS",
  hint: "eastAsia",
};
const DOCUMENT_LANGUAGE = { value: "en-US", eastAsia: "zh-CN" };
const USABLE_WIDTH_DXA = 9360;
const MAX_MARKDOWN_LENGTH = 50_000;

export function normalizeAgentExportPayload(input = {}) {
  const markdown = typeof input.markdown === "string" ? input.markdown.trim() : "";
  if (!markdown) throw new Error("Agent 输出不能为空。");
  if (markdown.length > MAX_MARKDOWN_LENGTH) throw new Error("Agent 输出过长，暂时无法导出。");
  const title = cleanText(input.title, "开业就绪智能体输出", 120);
  const context = cleanText(input.context, "开业项目组合", 120);
  const generatedAt = cleanText(input.generatedAt, new Date().toISOString(), 80);
  return { title, context, generatedAt, markdown };
}

export function agentExportFilename(payload, extension) {
  const normalized = normalizeAgentExportPayload(payload);
  const safeContext = withoutControlCharacters(normalized.context)
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64) || "Opening-Readiness";
  return `AUREVIA-${safeContext}-Agent-输出.${extension}`;
}

export function buildAgentMarkdown(input) {
  const payload = normalizeAgentExportPayload(input);
  return [
    `# ${payload.title}`,
    "",
    `> 当前上下文：${payload.context}`,
    `> 生成时间：${formatGeneratedAt(payload.generatedAt)}`,
    "",
    payload.markdown,
    "",
    "---",
    "Agent 建议仅供团队审阅，关键业务动作需人工确认。",
  ].join("\n");
}

export async function buildAgentDocx(input) {
  const payload = normalizeAgentExportPayload(input);
  const tree = unified().use(remarkParse).use(remarkGfm).parse(payload.markdown);
  const body = markdownBlocksToDocx(tree.children ?? []);
  const document = new Document({
    creator: "AUREVIA Opening Intelligence",
    title: payload.title,
    subject: `开业就绪智能体 - ${payload.context}`,
    description: "AUREVIA Opening Intelligence Agent export",
    styles: createDocumentStyles(),
    numbering: { config: createNumberingConfig() },
    sections: [{
      properties: {
        page: {
          size: { width: 12240, height: 15840 },
          margin: { top: 1440, right: 1440, bottom: 1440, left: 1440, header: 708, footer: 708 },
        },
      },
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { after: 0 },
            children: [agentTextRun({ text: "AUREVIA OPENING INTELLIGENCE  ·  AGENT BRIEF", size: 17, color: MUTED, bold: true })],
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { before: 0, after: 0 },
            children: [
              agentTextRun({ text: "AUREVIA Opening Intelligence  ·  ", size: 17, color: MUTED }),
              agentTextRun({ children: [PageNumber.CURRENT], size: 17, color: MUTED }),
            ],
          })],
        }),
      },
      children: [
        new Paragraph({
          style: "AgentKicker",
          children: [agentTextRun({ text: "AUREVIA HOTELS & RESORTS  ·  OPENING INTELLIGENCE", bold: true })],
        }),
        new Paragraph({
          style: "AgentTitle",
          children: [agentTextRun({ text: payload.title, bold: true })],
        }),
        new Paragraph({
          style: "AgentSubtitle",
          children: [agentTextRun({ text: payload.context })],
        }),
        new Paragraph({
          style: "AgentMeta",
          children: [
            agentTextRun({ text: "当前上下文  ", color: MUTED, bold: true }),
            agentTextRun({ text: payload.context, color: TEXT }),
            agentTextRun({ text: "     生成时间  ", color: MUTED, bold: true }),
            agentTextRun({ text: formatGeneratedAt(payload.generatedAt), color: TEXT }),
          ],
        }),
        ...body,
        new Paragraph({
          style: "AgentDisclaimer",
          border: { top: { style: BorderStyle.SINGLE, color: TABLE_BORDER, size: 6, space: 10 } },
          children: [agentTextRun({ text: "Agent 建议仅供团队审阅，关键业务动作需人工确认。", color: MUTED, italics: true })],
        }),
      ],
    }],
  });
  return Packer.toBuffer(document);
}

export function renderAgentExportHtml(input) {
  const payload = normalizeAgentExportPayload(input);
  const tree = unified().use(remarkParse).use(remarkGfm).parse(payload.markdown);
  const markdownHtml = markdownNodesToHtml(tree.children ?? []);

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(payload.title)}</title>
  <style>
    @page { size: Letter; margin: 18mm 19mm 21mm; }
    * { box-sizing: border-box; }
    html { background: #fff; color: #243943; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif; }
    body { margin: 0; font-size: 10.7pt; line-height: 1.58; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .masthead { border-top: 4px solid #c5663d; padding-top: 15px; margin-bottom: 25px; }
    .kicker { color: #c5663d; font-size: 8pt; font-weight: 750; letter-spacing: .14em; text-transform: uppercase; }
    h1.document-title { margin: 5px 0 3px; color: #103b37; font-size: 23pt; line-height: 1.18; letter-spacing: -.02em; }
    .subtitle { margin: 0; color: #60727b; font-size: 11pt; }
    .meta { display: flex; gap: 8px 22px; flex-wrap: wrap; margin-top: 15px; padding: 9px 12px; border: 1px solid #dde4e7; border-radius: 7px; background: #f5f7f8; font-size: 8.6pt; color: #465d68; }
    .meta b { color: #75858c; margin-right: 5px; }
    article > :first-child { margin-top: 0; }
    h1, h2, h3, h4 { break-after: avoid; color: #103b37; line-height: 1.25; }
    article h1 { margin: 24px 0 9px; font-size: 17pt; }
    article h2 { margin: 21px 0 8px; font-size: 14pt; }
    article h3 { margin: 18px 0 6px; font-size: 12pt; }
    article h4 { margin: 15px 0 5px; font-size: 10.8pt; }
    p { margin: 0 0 8px; }
    strong { color: #132f3c; }
    ul, ol { margin: 5px 0 11px; padding-left: 23px; }
    li { margin: 3px 0; padding-left: 2px; }
    li::marker { color: #c5663d; font-weight: 700; }
    .task-marker { display: inline-block; width: 1.35em; color: #c5663d; font-weight: 700; }
    blockquote { margin: 13px 0; padding: 9px 13px; border-left: 3px solid #c5663d; background: #fff2eb; color: #52656d; break-inside: avoid; }
    blockquote p:last-child { margin-bottom: 0; }
    code { border-radius: 3px; background: #eef2f4; padding: 1px 4px; font-family: "SFMono-Regular", Consolas, monospace; font-size: 9pt; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 12px 0; padding: 12px 14px; border-radius: 7px; background: #103b37; color: #f4f7f8; break-inside: avoid; }
    pre code { padding: 0; background: transparent; color: inherit; }
    table { width: 100%; margin: 13px 0 16px; border-collapse: collapse; font-size: 9pt; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th, td { border: 1px solid #d9e1e4; padding: 7px 8px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    th { background: #eef2f4; color: #173746; font-weight: 700; }
    a { color: #145c7d; text-decoration: none; }
    hr { margin: 20px 0; border: 0; border-top: 1px solid #d9e1e4; }
    .image-placeholder { color: #75858c; font-style: italic; }
  </style>
</head>
<body>
  <header class="masthead">
    <div class="kicker">AUREVIA Hotels & Resorts · Opening Intelligence</div>
    <h1 class="document-title">${escapeHtml(payload.title)}</h1>
    <p class="subtitle">开业就绪智能体 · 可审阅业务输出 · 关键业务动作需人工确认</p>
    <div class="meta"><span><b>当前上下文</b>${escapeHtml(payload.context)}</span><span><b>生成时间</b>${escapeHtml(formatGeneratedAt(payload.generatedAt))}</span></div>
  </header>
  <article>${markdownHtml}</article>
</body>
</html>`;
}

function markdownNodesToHtml(nodes) {
  return nodes.map(markdownNodeToHtml).join("");
}

function markdownNodeToHtml(node) {
  if (node.type === "paragraph") return `<p>${inlineNodesToHtml(node.children ?? [])}</p>`;
  if (node.type === "heading") {
    const level = Math.min(Math.max(Number(node.depth) || 1, 1), 4);
    return `<h${level}>${inlineNodesToHtml(node.children ?? [])}</h${level}>`;
  }
  if (node.type === "list") return markdownListToHtml(node);
  if (node.type === "blockquote") return `<blockquote>${markdownNodesToHtml(node.children ?? [])}</blockquote>`;
  if (node.type === "code") {
    const language = typeof node.lang === "string" && /^[a-z0-9_+-]{1,32}$/i.test(node.lang)
      ? ` class="language-${escapeHtml(node.lang)}"`
      : "";
    return `<pre><code${language}>${escapeHtml(String(node.value ?? ""))}</code></pre>`;
  }
  if (node.type === "table") return markdownTableToHtml(node);
  if (node.type === "thematicBreak") return "<hr>";
  if (["html", "definition", "yaml", "toml"].includes(node.type)) return "";
  return node.children?.length ? markdownNodesToHtml(node.children) : "";
}

function markdownListToHtml(node) {
  const tag = node.ordered ? "ol" : "ul";
  const start = node.ordered && Number.isInteger(node.start) && node.start > 1
    ? ` start="${node.start}"`
    : "";
  const items = (node.children ?? []).map((item) => {
    const marker = typeof item.checked === "boolean"
      ? `<span class="task-marker" aria-hidden="true">${item.checked ? "☒" : "☐"}</span>`
      : "";
    let content = "";
    for (const [index, child] of (item.children ?? []).entries()) {
      if (child.type === "paragraph") {
        const inline = inlineNodesToHtml(child.children ?? []);
        content += index === 0 ? inline : `<p>${inline}</p>`;
      } else {
        content += markdownNodeToHtml(child);
      }
    }
    return `<li>${marker}${content}</li>`;
  }).join("");
  return `<${tag}${start}>${items}</${tag}>`;
}

function markdownTableToHtml(node) {
  const rows = node.children ?? [];
  if (!rows.length) return "";
  const alignments = Array.isArray(node.align) ? node.align : [];
  const rowHtml = (row, cellTag) => `<tr>${(row.children ?? []).map((cell, index) => {
    const alignment = ["left", "center", "right"].includes(alignments[index])
      ? ` style="text-align:${alignments[index]}"`
      : "";
    return `<${cellTag}${alignment}>${inlineNodesToHtml(cell.children ?? [])}</${cellTag}>`;
  }).join("")}</tr>`;
  const header = rowHtml(rows[0], "th");
  const body = rows.slice(1).map((row) => rowHtml(row, "td")).join("");
  return `<table><thead>${header}</thead>${body ? `<tbody>${body}</tbody>` : ""}</table>`;
}

function inlineNodesToHtml(nodes) {
  return nodes.map((node) => {
    if (node.type === "text") return escapeHtml(String(node.value ?? ""));
    if (node.type === "strong") return `<strong>${inlineNodesToHtml(node.children ?? [])}</strong>`;
    if (node.type === "emphasis") return `<em>${inlineNodesToHtml(node.children ?? [])}</em>`;
    if (node.type === "delete") return `<del>${inlineNodesToHtml(node.children ?? [])}</del>`;
    if (node.type === "inlineCode") return `<code>${escapeHtml(String(node.value ?? ""))}</code>`;
    if (node.type === "break") return "<br>";
    if (node.type === "link") {
      const children = inlineNodesToHtml(node.children ?? []);
      const href = safeExternalUrl(node.url);
      return href ? `<a href="${escapeHtml(href)}">${children}</a>` : children;
    }
    if (node.type === "image") {
      const label = `[图片${node.alt ? `：${node.alt}` : ""}]`;
      return `<span class="image-placeholder">${escapeHtml(label)}</span>`;
    }
    if (node.type === "html") return "";
    return node.children?.length ? inlineNodesToHtml(node.children) : "";
  }).join("");
}

function markdownBlocksToDocx(nodes, depth = 0) {
  const output = [];
  for (const node of nodes) {
    if (node.type === "paragraph") {
      output.push(new Paragraph({ children: inlineNodesToDocx(node.children ?? []) }));
      continue;
    }
    if (node.type === "heading") {
      const level = Math.min(Math.max(node.depth ?? 1, 1), 3);
      output.push(new Paragraph({
        heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][level - 1],
        children: inlineNodesToDocx(node.children ?? []),
      }));
      continue;
    }
    if (node.type === "list") {
      output.push(...listToDocx(node, depth));
      continue;
    }
    if (node.type === "blockquote") {
      const quoteText = extractPlainText(node);
      output.push(new Paragraph({
        style: "AgentQuote",
        border: { left: { style: BorderStyle.SINGLE, color: AUREVIA_COPPER, size: 18, space: 12 } },
        shading: { type: ShadingType.CLEAR, fill: "FFF3F3", color: "auto" },
        children: [agentTextRun({ text: quoteText, color: "52656D", italics: true })],
      }));
      continue;
    }
    if (node.type === "code") {
      const lines = String(node.value ?? "").split("\n");
      output.push(new Paragraph({
        style: "AgentCode",
        shading: { type: ShadingType.CLEAR, fill: "EEF2F4", color: "auto" },
        children: lines.map((line, index) => agentTextRun({ text: line || " ", break: index ? 1 : 0, font: "Courier New", size: 19, color: AUREVIA_PINE })),
      }));
      continue;
    }
    if (node.type === "table") {
      output.push(markdownTableToDocx(node));
      continue;
    }
    if (node.type === "thematicBreak") {
      output.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, color: TABLE_BORDER, size: 6, space: 8 } }, spacing: { before: 100, after: 140 } }));
      continue;
    }
    if (node.children?.length) output.push(...markdownBlocksToDocx(node.children, depth));
  }
  return output;
}

function listToDocx(list, depth) {
  const reference = list.ordered ? "agent-numbering" : "agent-bullets";
  const level = Math.min(depth, 4);
  const output = [];
  const items = list.children ?? [];
  for (const [itemIndex, item] of items.entries()) {
    const paragraphs = (item.children ?? []).filter((child) => child.type === "paragraph");
    const first = paragraphs[0];
    if (first) {
      const prefix = typeof item.checked === "boolean" ? `${item.checked ? "☒" : "☐"} ` : "";
      output.push(new Paragraph({
        numbering: { reference, level },
        keepNext: itemIndex < items.length - 1,
        children: [agentTextRun({ text: prefix }), ...inlineNodesToDocx(first.children ?? [])],
      }));
      for (const paragraph of paragraphs.slice(1)) {
        output.push(new Paragraph({
          indent: { left: 720 + level * 360 },
          children: inlineNodesToDocx(paragraph.children ?? []),
        }));
      }
    }
    for (const child of item.children ?? []) {
      if (child.type === "list") output.push(...listToDocx(child, depth + 1));
    }
  }
  return output;
}

function markdownTableToDocx(node) {
  const rows = node.children ?? [];
  const columnCount = Math.max(1, ...rows.map((row) => row.children?.length ?? 0));
  const baseWidth = Math.floor(USABLE_WIDTH_DXA / columnCount);
  const widths = Array.from({ length: columnCount }, (_, index) => index === columnCount - 1
    ? USABLE_WIDTH_DXA - baseWidth * (columnCount - 1)
    : baseWidth);
  const borders = {
    top: { style: BorderStyle.SINGLE, size: 4, color: TABLE_BORDER },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: TABLE_BORDER },
    left: { style: BorderStyle.SINGLE, size: 4, color: TABLE_BORDER },
    right: { style: BorderStyle.SINGLE, size: 4, color: TABLE_BORDER },
    insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: TABLE_BORDER },
    insideVertical: { style: BorderStyle.SINGLE, size: 4, color: TABLE_BORDER },
  };
  return new Table({
    width: { size: USABLE_WIDTH_DXA, type: WidthType.DXA },
    indent: { size: 120, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: widths,
    borders,
    rows: rows.map((row, rowIndex) => new TableRow({
      tableHeader: rowIndex === 0,
      cantSplit: true,
      children: Array.from({ length: columnCount }, (_, columnIndex) => {
        const cell = row.children?.[columnIndex];
        return new TableCell({
          width: { size: widths[columnIndex], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 80, bottom: 80, left: 120, right: 120 },
          shading: rowIndex === 0 ? { type: ShadingType.CLEAR, fill: LIGHT_FILL, color: "auto" } : undefined,
          children: [new Paragraph({
            spacing: { before: 0, after: 0, line: 260, lineRule: LineRuleType.AUTO },
            children: inlineNodesToDocx(cell?.children ?? [], rowIndex === 0 ? { bold: true, color: AUREVIA_PINE } : {}),
          })],
        });
      }),
    })),
  });
}

function inlineNodesToDocx(nodes, inherited = {}) {
  const output = [];
  for (const node of nodes) {
    if (node.type === "text") {
      output.push(agentTextRun({ text: node.value ?? "", ...inherited }));
      continue;
    }
    if (node.type === "strong") {
      output.push(...inlineNodesToDocx(node.children ?? [], { ...inherited, bold: true, color: inherited.color ?? AUREVIA_PINE }));
      continue;
    }
    if (node.type === "emphasis") {
      output.push(...inlineNodesToDocx(node.children ?? [], { ...inherited, italics: true }));
      continue;
    }
    if (node.type === "delete") {
      output.push(...inlineNodesToDocx(node.children ?? [], { ...inherited, strike: true }));
      continue;
    }
    if (node.type === "inlineCode") {
      output.push(agentTextRun({ text: node.value ?? "", font: "Courier New", size: 19, color: AUREVIA_PINE, shading: { type: ShadingType.CLEAR, fill: "EEF2F4", color: "auto" }, ...inherited }));
      continue;
    }
    if (node.type === "break") {
      output.push(agentTextRun({ break: 1 }));
      continue;
    }
    if (node.type === "link") {
      const href = safeExternalUrl(node.url);
      const children = inlineNodesToDocx(node.children ?? [], { ...inherited, style: "Hyperlink" });
      if (href) output.push(new ExternalHyperlink({ link: href, children }));
      else output.push(...children);
      continue;
    }
    if (node.type === "image") {
      output.push(agentTextRun({ text: `[图片${node.alt ? `：${node.alt}` : ""}]`, color: MUTED, italics: true, ...inherited }));
      continue;
    }
    if (node.children?.length) output.push(...inlineNodesToDocx(node.children, inherited));
  }
  return output.length ? output : [agentTextRun("")];
}

function agentTextRun(options) {
  return new TextRun(typeof options === "string"
    ? { text: options, font: DOCUMENT_FONT, language: DOCUMENT_LANGUAGE }
    : { font: DOCUMENT_FONT, language: DOCUMENT_LANGUAGE, ...options });
}

function createDocumentStyles() {
  return {
    default: {
      document: {
        run: { font: DOCUMENT_FONT, language: DOCUMENT_LANGUAGE, size: 22, color: TEXT },
        paragraph: { spacing: { before: 0, after: 120, line: 264, lineRule: LineRuleType.AUTO } },
      },
    },
    paragraphStyles: [
      { id: "AgentKicker", name: "Agent Kicker", basedOn: "Normal", next: "AgentTitle", quickFormat: true, run: { size: 17, color: AUREVIA_COPPER, bold: true, characterSpacing: 28 }, paragraph: { spacing: { before: 0, after: 60, line: 240, lineRule: LineRuleType.AUTO } } },
      { id: "AgentTitle", name: "Agent Title", basedOn: "Normal", next: "AgentSubtitle", quickFormat: true, run: { size: 40, color: AUREVIA_PINE, bold: true }, paragraph: { spacing: { before: 0, after: 50, line: 300, lineRule: LineRuleType.AUTO }, keepNext: true } },
      { id: "AgentSubtitle", name: "Agent Subtitle", basedOn: "Normal", next: "AgentMeta", quickFormat: true, run: { size: 23, color: MUTED }, paragraph: { spacing: { before: 0, after: 150, line: 270, lineRule: LineRuleType.AUTO }, keepNext: true } },
      { id: "AgentMeta", name: "Agent Metadata", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 19 }, paragraph: { spacing: { before: 0, after: 240, line: 260, lineRule: LineRuleType.AUTO }, shading: { type: ShadingType.CLEAR, fill: LIGHT_FILL, color: "auto" }, border: { top: { style: BorderStyle.SINGLE, color: TABLE_BORDER, size: 4, space: 7 }, bottom: { style: BorderStyle.SINGLE, color: TABLE_BORDER, size: 4, space: 7 }, left: { style: BorderStyle.SINGLE, color: TABLE_BORDER, size: 4, space: 7 }, right: { style: BorderStyle.SINGLE, color: TABLE_BORDER, size: 4, space: 7 } } } },
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 32, bold: true, color: AUREVIA_PINE }, paragraph: { spacing: { before: 320, after: 160, line: 300, lineRule: LineRuleType.AUTO }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 26, bold: true, color: AUREVIA_PINE }, paragraph: { spacing: { before: 240, after: 120, line: 280, lineRule: LineRuleType.AUTO }, keepNext: true, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 24, bold: true, color: "1F4D78" }, paragraph: { spacing: { before: 160, after: 80, line: 270, lineRule: LineRuleType.AUTO }, keepNext: true, outlineLevel: 2 } },
      { id: "AgentQuote", name: "Agent Quote", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 21 }, paragraph: { indent: { left: 300, right: 120 }, spacing: { before: 120, after: 160, line: 280, lineRule: LineRuleType.AUTO } } },
      { id: "AgentCode", name: "Agent Code", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: "Courier New", size: 19, color: AUREVIA_PINE }, paragraph: { indent: { left: 180, right: 180 }, spacing: { before: 120, after: 160, line: 260, lineRule: LineRuleType.AUTO } } },
      { id: "AgentDisclaimer", name: "Agent Disclaimer", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 18, color: MUTED, italics: true }, paragraph: { spacing: { before: 240, after: 0, line: 240, lineRule: LineRuleType.AUTO } } },
    ],
  };
}

function createNumberingConfig() {
  const bulletLevels = [];
  const decimalLevels = [];
  for (let level = 0; level < 5; level += 1) {
    const left = 720 + level * 360;
    bulletLevels.push({
      level,
      format: LevelFormat.BULLET,
      text: ["•", "◦", "▪"][level % 3],
      alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left, hanging: 360 }, spacing: { after: 100, line: 280, lineRule: LineRuleType.AUTO } }, run: { color: AUREVIA_COPPER, font: "Arial" } },
    });
    decimalLevels.push({
      level,
      format: LevelFormat.DECIMAL,
      text: `${Array.from({ length: level + 1 }, (_, index) => `%${index + 1}`).join(".")}.`,
      alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left, hanging: 360 }, spacing: { after: 100, line: 280, lineRule: LineRuleType.AUTO } }, run: { color: AUREVIA_COPPER, bold: true } },
    });
  }
  return [
    { reference: "agent-bullets", levels: bulletLevels },
    { reference: "agent-numbering", levels: decimalLevels },
  ];
}

function extractPlainText(node) {
  if (node.type === "text" || node.type === "inlineCode" || node.type === "code") return String(node.value ?? "");
  if (node.type === "image") return `[图片${node.alt ? `：${node.alt}` : ""}]`;
  return (node.children ?? []).map(extractPlainText).join(node.type === "paragraph" ? "" : " ").replace(/\s+/g, " ").trim();
}

function safeExternalUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function cleanText(value, fallback, maxLength) {
  const text = typeof value === "string" ? withoutControlCharacters(value).replace(/\s+/g, " ").trim() : "";
  return (text || fallback).slice(0, maxLength);
}

function withoutControlCharacters(value) {
  return [...String(value)].filter((character) => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127;
  }).join("");
}

function formatGeneratedAt(value) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "long", timeStyle: "short" }).format(parsed);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
