import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const projectRoot = new URL("../", import.meta.url);

test("contains no Sites hosting configuration", async () => {
  await assert.rejects(access(new URL(".openai/hosting.json", projectRoot)));

  const [packageJson, viteConfig] = await Promise.all([
    readFile(new URL("package.json", projectRoot), "utf8"),
    readFile(new URL("vite.config.ts", projectRoot), "utf8"),
  ]);

  for (const forbidden of ["vinext", "wrangler", "@cloudflare", "sites-vite-plugin", "hosting.json"]) {
    assert.doesNotMatch(packageJson, new RegExp(forbidden, "i"));
    assert.doesNotMatch(viteConfig, new RegExp(forbidden, "i"));
  }
});

test("production Electron loads the local renderer build", async () => {
  const [main, viteConfig, packageJson] = await Promise.all([
    readFile(new URL("electron/main.mjs", projectRoot), "utf8"),
    readFile(new URL("vite.config.ts", projectRoot), "utf8"),
    readFile(new URL("package.json", projectRoot), "utf8"),
  ]);

  assert.match(main, /renderer-dist\/index\.html/);
  assert.match(main, /mainWindow\.loadFile\(rendererFile\)/);
  assert.match(viteConfig, /outDir:\s*"renderer-dist"/);
  assert.match(viteConfig, /base:\s*"\.\/"/);
  assert.match(packageJson, /"main":\s*"electron\/main\.mjs"/);
  assert.match(packageJson, /"lib\/agent\/\*\*\/\*"/);
});
