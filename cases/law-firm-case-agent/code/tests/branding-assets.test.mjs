import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("web and desktop surfaces use the unified 律 logo", async () => {
  const [favicon, desktopIconSource, iconGenerator, manifest, html, packageJson, electronMain] = await Promise.all([
    readFile(new URL("public/favicon.svg", root), "utf8"),
    readFile(new URL("build/icon-source.svg", root), "utf8"),
    readFile(new URL("scripts/generate-brand-assets.mjs", root), "utf8"),
    readFile(new URL("public/manifest.webmanifest", root), "utf8").then(JSON.parse),
    readFile(new URL("index.html", root), "utf8"),
    readFile(new URL("package.json", root), "utf8").then(JSON.parse),
    readFile(new URL("electron/main.mjs", root), "utf8"),
  ]);

  assert.match(favicon, />律<\/text>/);
  assert.match(favicon, /#102A5E/);
  assert.match(desktopIconSource, />律<\/text>/);
  assert.match(desktopIconSource, /x="100" y="76" width="824" height="824"/);
  assert.match(desktopIconSource, /id="base-shadow"/);
  assert.match(iconGenerator, /render-transparent-svg\.swift/);
  assert.doesNotMatch(iconGenerator, /qlmanage/);
  assert.deepEqual(manifest.icons.map((icon) => icon.src), ["./icon-192.png", "./icon-512.png"]);
  assert.match(html, /favicon\.ico/);
  assert.match(html, /apple-touch-icon\.png/);
  assert.equal(packageJson.build.mac.icon, "build/icon.icns");
  assert.equal(packageJson.build.win.icon, "build/icon.ico");
  assert.equal(packageJson.build.linux.icon, "build/icon.png");
  assert.equal(packageJson.scripts["brand:icons"], "node scripts/generate-brand-assets.mjs");
  assert.match(electronMain, /build", "icon\.png/);

  const requiredAssets = [
    "public/favicon.ico",
    "public/icon-192.png",
    "public/icon-512.png",
    "public/apple-touch-icon.png",
    "build/icon.png",
    "build/icon.icns",
    "build/icon.ico",
  ];

  for (const asset of requiredAssets) {
    assert.ok((await stat(new URL(asset, root))).size > 0, `${asset} must not be empty`);
  }
});
