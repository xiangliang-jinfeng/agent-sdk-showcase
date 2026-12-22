/* eslint-disable @typescript-eslint/no-require-imports -- electron-builder loads this config as CommonJS */
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = __dirname;
const runtimeNodeModules = process.env.RUNTIME_NODE_MODULES;
const artifactTool = runtimeNodeModules
  ? path.join(runtimeNodeModules, "@oai", "artifact-tool")
  : null;
const seedPptx = process.env.SLIDE_STUDIO_SEED_PPTX
  ? path.resolve(process.env.SLIDE_STUDIO_SEED_PPTX)
  : path.resolve(projectRoot, "../.comparison/Qoder-Product-Presentation-7.1.pptx");
const seedAgenticHtml = process.env.SLIDE_STUDIO_SEED_AGENTIC_HTML
  ? path.resolve(process.env.SLIDE_STUDIO_SEED_AGENTIC_HTML)
  : path.resolve(projectRoot, "seed/Qoder-Agentic-Software-Delivery-13-Core.html");

if (!artifactTool || !fs.existsSync(artifactTool)) {
  throw new Error("RUNTIME_NODE_MODULES must point to a runtime containing @oai/artifact-tool.");
}

module.exports = {
  appId: "com.qoder.slidesstudio",
  productName: "Qoder Slides Studio",
  artifactName: "Qoder-Slides-Studio-${version}-${arch}.${ext}",
  asar: true,
  electronDist: path.join(projectRoot, "node_modules", "electron", "dist"),
  directories: {
    output: "release",
    buildResources: "build",
  },
  files: [
    "electron/**/*",
    "runner/**/*",
    "dist/**/*",
    "public/**/*",
    "build/icon.png",
    "package.json",
    "!**/*.map",
    "!**/.slide-studio/**",
    "!outputs/**",
    "!work/**",
    "!release/**",
  ],
  extraResources: [
    {
      from: artifactTool,
      to: "presentation-runtime/node_modules/@oai/artifact-tool",
    },
    {
      from: path.join(artifactTool, "node_modules"),
      to: "presentation-runtime/node_modules/@oai/artifact-tool/node_modules",
      filter: ["**/*"],
    },
    ...(fs.existsSync(seedPptx)
      ? [{ from: seedPptx, to: "seed/Qoder-Product-Presentation-7.1.pptx" }]
      : []),
    ...(fs.existsSync(seedAgenticHtml)
      ? [{ from: seedAgenticHtml, to: "seed/Qoder-Agentic-Software-Delivery-13-Core.html" }]
      : []),
  ],
  fileAssociations: [
    {
      ext: ["pptx", "html", "htm"],
      name: "Slides Document",
      description: "Import PPTX or HTML slides into Qoder Slides Studio",
      role: "Viewer",
      rank: "Alternate",
    },
  ],
  mac: {
    category: "public.app-category.productivity",
    icon: "build/icon.png",
    identity: "-",
    hardenedRuntime: false,
    gatekeeperAssess: false,
  },
  dmg: {
    title: "Qoder Slides Studio",
    backgroundColor: "#080b09",
    contents: [
      { x: 150, y: 190, type: "file" },
      { x: 410, y: 190, type: "link", path: "/Applications" },
    ],
  },
};
