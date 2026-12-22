import assert from "node:assert/strict";
import test from "node:test";

import {
  agentExportFilename,
  buildAgentDocx,
  buildAgentMarkdown,
  renderAgentExportHtml,
} from "../lib/export/agent-document.mjs";

const sample = {
  title: "上海临港曜境酒店 · 开业就绪智能体分析",
  context: "上海临港曜境酒店",
  generatedAt: "2026-08-15T02:30:00.000Z",
  markdown: [
    "## 结论",
    "",
    "PMS 与门锁接口联调晚于基线 **4 天**，需要项目经理今日确认恢复计划。",
    "",
    "### 建议行动",
    "",
    "1. 明确接口责任人与完成时间。",
    "2. 补充夜班切换验证。",
    "",
    "> 开业日期调整仍需人工确认。",
    "",
    "| 风险 | 负责人 | 时限 |",
    "| --- | --- | --- |",
    "| 接口联调 | 陈思远 | 8月19日 |",
  ].join("\n"),
};

test("Markdown 导出包含上下文、时间与人工确认提示", () => {
  const markdown = buildAgentMarkdown(sample);
  assert.match(markdown, /^# 上海临港曜境酒店/);
  assert.match(markdown, /> 当前上下文：上海临港曜境酒店/);
  assert.match(markdown, /关键业务动作需人工确认/);
  assert.equal(agentExportFilename(sample, "docx"), "AUREVIA-上海临港曜境酒店-Agent-输出.docx");
});

test("DOCX 导出生成真实 OOXML 压缩包", async () => {
  const buffer = await buildAgentDocx(sample);
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.subarray(0, 2).toString("ascii"), "PK");
  assert.ok(buffer.length > 5_000);
});

test("PDF HTML 保留 Markdown 结构并阻止原始 HTML 与远程图片", () => {
  const html = renderAgentExportHtml({
    ...sample,
    markdown: `${sample.markdown}\n\n<script>alert(1)</script>\n\n![外部图片](https://example.com/private.png)`,
  });
  assert.match(html, /<table>/);
  assert.match(html, /<blockquote>/);
  assert.match(html, /\[图片：外部图片\]/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /private\.png/);
});
