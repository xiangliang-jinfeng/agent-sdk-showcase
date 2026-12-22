import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  getRuntimeStatus,
  getWorkflowCapabilityPolicy,
  LAWYER_SKILLS,
} from "../lib/agent/qoder-runtime.mjs";

test("installs five project lawyer skills with matching SKILL.md names", async () => {
  assert.deepEqual(
    LAWYER_SKILLS.map((skill) => skill.name),
    ["firm-workspace", "matter-intake", "evidence-matrix", "legal-research-memo", "litigation-drafting"],
  );

  for (const skill of LAWYER_SKILLS) {
    const skillFile = path.resolve(process.cwd(), ".qoder", "skills", skill.name, "SKILL.md");
    const content = await readFile(skillFile, "utf8");
    assert.match(content, new RegExp(`^---\\nname: ${skill.name}\\n`, "m"));
    assert.match(content, /`(?:case_file|firm_ops|legal_research|courtlistener|document_workbench)\./);
  }
});

test("Qoder analysis and drafting sessions expose different skill and tool policies", () => {
  const analysis = getWorkflowCapabilityPolicy("analysis");
  assert.deepEqual(analysis.enabledSkills, ["matter-intake", "evidence-matrix", "legal-research-memo"]);
  assert.ok(analysis.visibleTools.includes("Skill"));
  assert.ok(!analysis.visibleTools.includes("mcp__document_workbench__create_document_drafts"));

  const workspaceAnalysis = getWorkflowCapabilityPolicy("analysis", "workspace");
  assert.deepEqual(workspaceAnalysis.enabledSkills, ["firm-workspace", "legal-research-memo"]);
  assert.ok(workspaceAnalysis.visibleTools.includes("mcp__case_file__search_workspace"));
  assert.ok(workspaceAnalysis.visibleTools.includes("mcp__firm_ops__list_work_items"));

  const drafting = getWorkflowCapabilityPolicy("drafting");
  assert.deepEqual(drafting.enabledSkills, ["litigation-drafting"]);
  assert.ok(drafting.visibleTools.includes("Skill"));
  assert.ok(drafting.visibleTools.includes("mcp__document_workbench__create_document_drafts"));
});

test("runtime status reports the skills shown in the capability center", async () => {
  const status = await getRuntimeStatus();
  assert.deepEqual(status.skills.map((skill) => skill.name), LAWYER_SKILLS.map((skill) => skill.name));
  assert.equal(status.mcpServers.length, 5);
});
