import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createLawFirmMcpServers,
  DRAFT_TOOL_NAME,
  MCP_CATALOG,
  READ_ONLY_TOOL_NAMES,
  remoteServerFromEnv,
} from "../lib/agent/legal-mcp.mjs";
import { createWorkspaceStore } from "../lib/agent/workspace-store.mjs";

delete process.env.COURTLISTENER_API_TOKEN;

function registeredTools(server) {
  return server.instance._registeredTools;
}

test("registers five isolated law-firm MCP servers", () => {
  const servers = createLawFirmMcpServers({ outputRoot: os.tmpdir() });
  assert.deepEqual(Object.keys(servers), ["case_file", "legal_research", "courtlistener", "firm_ops", "document_workbench"]);
  assert.equal(MCP_CATALOG.length, 5);
  assert.deepEqual(Object.keys(registeredTools(servers.case_file)), [
    "search_workspace",
    "get_matter_context",
    "list_matter_documents",
    "get_evidence_matrix",
  ]);
  assert.deepEqual(Object.keys(registeredTools(servers.legal_research)), ["search_legal_sources", "get_legal_source"]);
  assert.deepEqual(Object.keys(registeredTools(servers.courtlistener)), ["search"]);
  assert.deepEqual(Object.keys(registeredTools(servers.firm_ops)), ["check_conflicts", "list_work_items", "list_deadlines"]);
  assert.ok(READ_ONLY_TOOL_NAMES.includes("mcp__case_file__search_workspace"));
  assert.ok(READ_ONLY_TOOL_NAMES.includes("mcp__firm_ops__list_work_items"));
  assert.ok(READ_ONLY_TOOL_NAMES.includes("mcp__courtlistener__search"));
  assert.equal(READ_ONLY_TOOL_NAMES.includes(DRAFT_TOOL_NAME), false);
});

test("legal research MCP returns verified official regulation records", async () => {
  const servers = createLawFirmMcpServers({ outputRoot: os.tmpdir() });
  const searchResult = await registeredTools(servers.legal_research).search_legal_sources.handler({
    query: "个人信息跨境传输",
    jurisdiction: "中国大陆",
    limit: 3,
  }, {});
  const searchData = JSON.parse(searchResult.content[0].text);
  assert.equal(searchData.results[0].sourceId, "CN-LAW-PIPL-2021");
  assert.equal(searchData.results[0].demoOnly, false);
  assert.match(searchData.results[0].sourceUrl, /^https:\/\/(flk\.)?npc\.gov\.cn\//);
  assert.equal(searchData.indexVerifiedAt, "2026-08-16");

  const detailResult = await registeredTools(servers.legal_research).get_legal_source.handler({
    sourceId: "CN-LAW-PIPL-2021",
  }, {});
  const detail = JSON.parse(detailResult.content[0].text);
  assert.equal(detail.status, "现行有效");
  assert.equal(detail.effectiveAt, "2021-11-01");
  assert.match(detail.verificationNote, /官方原文/);
});

test("CourtListener MCP refuses to invent results before local authorization", async () => {
  const servers = createLawFirmMcpServers({ outputRoot: os.tmpdir() });
  const result = await registeredTools(servers.courtlistener).search.handler({ query: "qualified immunity", limit: 3 }, {});
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /COURTLISTENER_API_TOKEN|CourtListener 尚未授权/);
});

test("case file MCP returns source-linked matter context", async () => {
  const servers = createLawFirmMcpServers({ outputRoot: os.tmpdir() });
  const result = await registeredTools(servers.case_file).get_matter_context.handler({ matterId: "huachen" }, {});
  assert.equal(result.isError, undefined);
  const data = JSON.parse(result.content[0].text);
  assert.equal(data.matterNumber, "LS-2026-0813");
  assert.equal(data.amountInDispute, 2_480_000);
  assert.match(data.summary, /3,200,000 元/);
  assert.ok(data.verifiedFacts.every((fact) => fact.sourceIds.length > 0));
  assert.ok(data.unresolvedIssues.length >= 5);

  const documentsResult = await registeredTools(servers.case_file).list_matter_documents.handler({ matterId: "huachen" }, {});
  const documents = JSON.parse(documentsResult.content[0].text);
  assert.equal(documents.documents.length, 12);
  assert.ok(documents.documents.some((document) => document.id === "DOC-027" && document.name.includes("邮件")));
  assert.ok(documents.documents.every((document) => document.integrity && document.excerpt.length > 40));

  const evidenceResult = await registeredTools(servers.case_file).get_evidence_matrix.handler({ matterId: "huachen" }, {});
  const evidence = JSON.parse(evidenceResult.content[0].text);
  assert.ok(evidence.items.some((item) => item.issue === "欠款本金口径" && item.completeness === 58));
});

test("case file MCP reads generated matters from the SQLite CRM", async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), "lvshu-crm-mcp-"));
  const workspaceStore = createWorkspaceStore(dataRoot);
  try {
    const servers = createLawFirmMcpServers({ outputRoot: os.tmpdir(), workspaceStore });
    const contextResult = await registeredTools(servers.case_file).get_matter_context.handler({ matterId: "matter-0005" }, {});
    const context = JSON.parse(contextResult.content[0].text);
    assert.equal(context.dataSource, "local-sqlite-crm");
    assert.equal(context.matterId, "matter-0005");
    assert.ok(context.verifiedFacts.length >= 1);

    const documentsResult = await registeredTools(servers.case_file).list_matter_documents.handler({ matterId: "matter-0005" }, {});
    const documents = JSON.parse(documentsResult.content[0].text);
    assert.ok(documents.documents.length >= 4);

    const clientResult = await workspaceStore.createClient({
      name: "MCP 联调客户有限公司",
      kind: "企业客户",
      industry: "软件与信息技术",
      region: "上海",
      contact: "测试联系人",
      phone: "13800002222",
      email: "mcp@example.com",
      owner: "陈予安",
      source: "内部转介",
    });
    const matterResult = await workspaceStore.createMatter({
      title: "MCP 联调客户服务合同纠纷",
      clientId: clientResult.client.id,
      type: "服务合同纠纷",
      phase: "新案审查",
      amount: 360_000,
      nextDeadline: "2026-09-30",
      owner: "陈予安",
      counterparty: "联调相对方有限公司",
      summary: "验证律师在界面中新建的案件能够立即被 Agent 案件工具读取。",
    });
    const createdResult = await registeredTools(servers.case_file).get_matter_context.handler({ matterId: matterResult.matter.id }, {});
    const createdContext = JSON.parse(createdResult.content[0].text);
    assert.equal(createdContext.matterNumber, matterResult.matter.number);
    assert.equal(createdContext.client, "MCP 联调客户有限公司");
  } finally {
    await workspaceStore.close();
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("workspace MCP finds a forgotten matter and lists one lawyer's next-week work", async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), "lvshu-workspace-mcp-"));
  const workspaceStore = createWorkspaceStore(dataRoot);
  try {
    const servers = createLawFirmMcpServers({ outputRoot: os.tmpdir(), workspaceStore });
    const searchResult = await registeredTools(servers.case_file).search_workspace.handler({
      query: "涉及设备采购、已经交付但仍有欠款",
      limit: 5,
      includeClosed: true,
    }, {});
    const search = JSON.parse(searchResult.content[0].text);
    assert.equal(search.scope, "all-accessible-workspace-data");
    assert.equal(search.matters[0].matterId, "huachen");
    assert.ok(search.matters[0].matchedSources.some((item) => item.source === "案件摘要"));

    const workResult = await registeredTools(servers.firm_ops).list_work_items.handler({
      dateFrom: "2026-08-16",
      dateTo: "2026-08-23",
      owner: "陈予安",
      status: "open",
      limit: 100,
    }, {});
    const work = JSON.parse(workResult.content[0].text);
    assert.equal(work.scope, "all-accessible-matters");
    assert.ok(work.items.length >= 1);
    assert.ok(work.items.every((item) => item.owner === "陈予安"));
    assert.ok(work.items.every((item) => item.matterId && item.matterNumber && item.matterTitle));
  } finally {
    await workspaceStore.close();
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("remote law-firm MCP endpoints use service-scoped credentials", () => {
  const previousUrl = process.env.LVSHU_CASE_MCP_URL;
  const previousToken = process.env.LVSHU_CASE_MCP_TOKEN;
  try {
    process.env.LVSHU_CASE_MCP_URL = "https://mcp.example.test/cases";
    process.env.LVSHU_CASE_MCP_TOKEN = "case-token";
    assert.deepEqual(remoteServerFromEnv("LVSHU_CASE_MCP_URL", "LVSHU_CASE_MCP_TOKEN"), {
      type: "http",
      url: "https://mcp.example.test/cases",
      headers: { Authorization: "Bearer case-token" },
    });
    process.env.LVSHU_CASE_MCP_URL = "file:///tmp/not-allowed";
    assert.throws(() => remoteServerFromEnv("LVSHU_CASE_MCP_URL", "LVSHU_CASE_MCP_TOKEN"), /HTTP/);
  } finally {
    if (previousUrl === undefined) delete process.env.LVSHU_CASE_MCP_URL;
    else process.env.LVSHU_CASE_MCP_URL = previousUrl;
    if (previousToken === undefined) delete process.env.LVSHU_CASE_MCP_TOKEN;
    else process.env.LVSHU_CASE_MCP_TOKEN = previousToken;
  }
});

test("document MCP writes only new local drafts and an audit record", async () => {
  const outputRoot = await mkdtemp(path.join(os.tmpdir(), "lvshu-mcp-"));
  try {
    const servers = createLawFirmMcpServers({ outputRoot });
    const result = await registeredTools(servers.document_workbench).create_document_drafts.handler({
      matterId: "huachen",
      documents: [{
        templateId: "civil-complaint-v3",
        title: "民事起诉状草稿",
        markdown: "# 民事起诉状\n\n本文件为自动化测试草稿，仅用于验证本地写入和审计边界。【待律师复核】\n\n来源：DOC-001。",
      }],
    }, {});

    const data = JSON.parse(result.content[0].text);
    assert.equal(data.externalDelivery, false);
    assert.equal(data.saved.length, 1);
    assert.match(await readFile(data.saved[0].filePath, "utf8"), /lawyer-review-required/);
    assert.match(await readFile(path.join(outputRoot, "audit.jsonl"), "utf8"), /document-drafts-created/);
  } finally {
    await rm(outputRoot, { recursive: true, force: true });
  }
});
