import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronBinary = path.join(projectRoot, "node_modules", "electron", "dist", "Electron.app", "Contents", "MacOS", "Electron");
const builderCli = path.join(projectRoot, "node_modules", "electron-builder", "out", "cli", "cli.js");
const artifactTool = process.env.RUNTIME_NODE_MODULES
  ? path.join(process.env.RUNTIME_NODE_MODULES, "@oai", "artifact-tool", "dist", "artifact_tool.mjs")
  : null;

for (const [label, target] of [["Electron binary", electronBinary], ["electron-builder", builderCli], ["presentation runtime", artifactTool]]) {
  if (!target) throw new Error(`${label} is not configured.`);
  await access(target).catch(() => { throw new Error(`${label} was not found at ${target}.`); });
}

const directoryOnly = process.argv.includes("--dir");
const args = [builderCli, "--config", "electron-builder.config.cjs", "--mac"];
if (directoryOnly) args.push("--dir");
else args.push("dmg", "zip");
args.push(process.arch === "arm64" ? "--arm64" : "--x64");

const child = spawn(process.execPath, args, {
  cwd: projectRoot,
  env: process.env,
  stdio: "inherit",
});
child.once("error", (error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
child.once("close", (code) => {
  process.exitCode = code ?? 1;
});
