import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  isEnvironmentFile,
  removeEnvironmentFiles,
} from "../electron/standalone-security.mjs";

test("desktop staging removes every Next environment file", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "hotel-workspace-standalone-"));
  try {
    await Promise.all([
      writeFile(path.join(root, ".env"), "TOKEN=secret\n"),
      writeFile(path.join(root, ".env.local"), "TOKEN=secret\n"),
      writeFile(path.join(root, ".env.production"), "TOKEN=secret\n"),
      writeFile(path.join(root, ".env.example"), "TOKEN=\n"),
      writeFile(path.join(root, "server.js"), "export {};\n"),
    ]);

    removeEnvironmentFiles([root]);
    assert.deepEqual(await readdir(root), ["server.js"]);
    assert.equal(isEnvironmentFile(".env.local"), true);
    assert.equal(isEnvironmentFile("environment.json"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
