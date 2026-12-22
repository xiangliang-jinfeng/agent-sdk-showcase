import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createWorkspaceStore } from "../lib/agent/workspace-store.mjs";

test("local workspace persists work status and legal search history", async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), "lvshu-data-"));
  try {
    const store = createWorkspaceStore(dataRoot);
    const initial = await store.getWorkspace();
    assert.equal(initial.database.engine, "SQLite");
    assert.equal(initial.matters.length, 118);
    assert.equal(initial.clients.length, 64);
    assert.equal(initial.leads.length, 72);
    assert.equal(initial.stats.users_total, 18);
    assert.equal(initial.stats.contacts_total, 191);
    assert.ok(initial.stats.work_items_total > 400);
    assert.ok(initial.stats.documents > 700);
    assert.ok(initial.stats.total_minutes > 100_000);
    assert.equal(initial.users.length, 18);

    const generatedMatter = await store.getMatterContext("matter-0005");
    assert.equal(generatedMatter.id, "matter-0005");
    assert.ok(generatedMatter.documents.length >= 4);
    assert.ok(generatedMatter.parties.length >= 1);

    const target = initial.workItems[0];
    await store.updateWorkItem(target.id, { status: "doing" });
    await store.recordKnowledgeSearch({ query: "qualified immunity", provider: "CourtListener", resultCount: 12 });

    const clientResult = await store.createClient({
      name: "明川智能装备有限公司",
      kind: "企业客户",
      industry: "智能制造",
      region: "苏州",
      contact: "张经理",
      phone: "13800001111",
      email: "zhang@mingchuan.example",
      owner: "陈予安",
      source: "客户转介",
    });
    assert.equal(clientResult.client.name, "明川智能装备有限公司");
    assert.equal(clientResult.conflictCheck.status, "初筛通过");

    const matterResult = await store.createMatter({
      title: "明川智能装备诉远航设备买卖合同纠纷",
      clientId: clientResult.client.id,
      type: "买卖合同纠纷",
      phase: "新案审查",
      amount: 1_260_000,
      nextDeadline: "2026-09-18",
      owner: "陈予安",
      counterparty: "远航设备有限公司",
      summary: "客户主张设备验收后对方未按约支付尾款，现需核对合同、验收与付款材料。",
    });
    assert.match(matterResult.matter.number, /^LS-2026-/);
    const createdContext = await store.getMatterContext(matterResult.matter.id);
    assert.equal(createdContext.clientName, "明川智能装备有限公司");
    assert.equal(createdContext.parties.length, 2);
    const imported = await store.importMatterMaterials(matterResult.matter.id, [{
      name: "设备验收单.pdf",
      category: "证据材料",
      mimeType: "application/pdf",
      size: 128000,
      note: "客户补充",
    }, {
      name: "付款明细.xlsx",
      category: "证据材料",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: 64000,
      note: "财务提供",
    }]);
    assert.equal(imported.materials.length, 2);
    assert.equal(imported.workspace.matters.find((item) => item.id === matterResult.matter.id).materials, 2);
    assert.equal((await store.getMatterContext(matterResult.matter.id)).documents.some((item) => item.name === "设备验收单.pdf"), true);

    const leadResult = await store.createLead({
      name: "吴总",
      company: "拓新材料有限公司",
      source: "行业活动",
      stage: "初步接洽",
      estimatedValue: 280_000,
      owner: "陈予安",
      nextActionAt: "2026-08-20",
    });
    assert.equal(leadResult.lead.company, "拓新材料有限公司");

    const reloaded = await createWorkspaceStore(dataRoot).getWorkspace();
    assert.equal(reloaded.workItems.find((item) => item.id === target.id).status, "doing");
    assert.equal(reloaded.knowledge.recentSearches[0].query, "qualified immunity");
    assert.equal(reloaded.clients.length, initial.clients.length + 1);
    assert.equal(reloaded.matters.length, initial.matters.length + 1);
    assert.equal(reloaded.leads.length, initial.leads.length + 1);
    await store.close();
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});
