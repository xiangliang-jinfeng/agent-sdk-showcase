import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import ts from "typescript";

async function loadDossier() {
  const source = await readFile(new URL("../app/huachen-dossier.ts", import.meta.url), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
}

test("华辰拟真卷宗的金额勾稽一致", async () => {
  const { huachenMatterProfile: profile } = await loadDossier();
  assert.equal(profile.contractAmount - profile.bankReceived, profile.claimedPrincipal);
  assert.equal(Math.round(profile.claimedPrincipal * 0.0003 * profile.provisionalInterestDays), profile.provisionalInterest);
  assert.equal(profile.claimedPrincipal + profile.provisionalInterest, profile.provisionalClaimTotal);
  assert.equal(profile.counterpartyLedgerBalance + profile.disputedOffset, profile.claimedPrincipal);
});

test("事实、证据、时间线和文书的每个引用都能解析到具体卷宗材料", async () => {
  const dossier = await loadDossier();
  const references = [
    ...dossier.huachenEvidenceRows.flatMap((row) => row.sources),
    ...dossier.huachenFactSourceLabels.flat(),
    ...dossier.huachenTimeline.flatMap((event) => event.sources),
    ...Object.values(dossier.huachenDocumentReferenceLabels).flat(),
  ];

  assert.equal(Object.keys(dossier.huachenSourceLabels).length, 12);
  references.forEach((reference) => assert.ok(dossier.findHuachenSource(reference), `未解析引用：${reference}`));
});

test("四份核心文书具有可演示的正文并明确声明虚构属性", async () => {
  const { huachenDocumentBodies } = await loadDossier();
  const names = ["案件一页纸", "起诉状", "证据目录", "客户补证清单"];
  names.forEach((name) => {
    assert.ok(huachenDocumentBodies[name].length > 1_000, `${name} 正文过短`);
    assert.match(huachenDocumentBodies[name], /演示|虚构/);
  });
});
