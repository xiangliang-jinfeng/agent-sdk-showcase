import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

export function isEnvironmentFile(fileName) {
  return /^\.env(?:\.|$)/.test(fileName);
}

export function removeEnvironmentFiles(roots) {
  for (const root of new Set(roots)) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isFile() && isEnvironmentFile(entry.name)) {
        rmSync(path.join(root, entry.name), { force: true });
      }
    }
  }
}
