import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { removeEnvironmentFiles } from "./standalone-security.mjs";

const electronDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(electronDirectory, "..");
const standaloneRoot = path.join(projectRoot, ".next", "standalone");
const stagingRoot = path.join(projectRoot, ".electron", "server");

if (!existsSync(standaloneRoot)) {
  throw new Error("未找到 Next.js standalone 输出，请先运行 npm run build。");
}

function findServerEntry(directory) {
  const direct = path.join(directory, "server.js");
  if (existsSync(direct)) return direct;

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const result = findServerEntry(path.join(directory, entry.name));
    if (result) return result;
  }
  return "";
}

rmSync(stagingRoot, { recursive: true, force: true });
mkdirSync(stagingRoot, { recursive: true });
cpSync(standaloneRoot, stagingRoot, { recursive: true, dereference: true });

const serverEntry = findServerEntry(stagingRoot);
if (!serverEntry) throw new Error("standalone 输出中没有找到 server.js。");
const serverRoot = path.dirname(serverEntry);

// Next standalone copies project .env files verbatim. Desktop packages must
// receive credentials only from the launch environment, never from build output.
removeEnvironmentFiles([stagingRoot, serverRoot]);

const publicSource = path.join(projectRoot, "public");
if (existsSync(publicSource)) cpSync(publicSource, path.join(serverRoot, "public"), { recursive: true, dereference: true });

const staticSource = path.join(projectRoot, ".next", "static");
if (existsSync(staticSource)) {
  const staticTarget = path.join(serverRoot, ".next", "static");
  mkdirSync(path.dirname(staticTarget), { recursive: true });
  cpSync(staticSource, staticTarget, { recursive: true, dereference: true });
}

// Next 16.3's trace can retain only the CJS helper that appears in route
// manifests, while the standalone bootstrap resolves the ESM helper at
// runtime. Copy this small runtime package in full for the desktop server.
const swcHelpersSource = path.join(projectRoot, "node_modules", "@swc", "helpers");
if (existsSync(swcHelpersSource)) {
  for (const runtimeRoot of new Set([stagingRoot, serverRoot])) {
    cpSync(swcHelpersSource, path.join(runtimeRoot, "node_modules", "@swc", "helpers"), {
      recursive: true,
      dereference: true,
      force: true,
    });
  }
}

const relativeServerRoot = path.relative(stagingRoot, serverRoot) || ".";
writeFileSync(path.join(stagingRoot, "server-path.txt"), `${relativeServerRoot}\n`, "utf8");

console.log(`Desktop server prepared from ${path.relative(projectRoot, serverRoot) || "."}.`);
