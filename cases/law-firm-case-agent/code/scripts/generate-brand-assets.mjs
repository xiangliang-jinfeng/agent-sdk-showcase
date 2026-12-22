import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = path.join(projectRoot, "build");
const publicDir = path.join(projectRoot, "public");
const iconsetDir = path.join(buildDir, "icon.iconset");
const tempRoot = mkdtempSync(path.join(tmpdir(), "lvshu-brand-icons-"));
const rendererPath = path.join(tempRoot, "render-transparent-svg");
const swiftModuleCache = path.join(tempRoot, "swift-module-cache");

function renderSvg(svgPath, outputDirectory) {
  mkdirSync(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, `${path.basename(svgPath)}.png`);
  execFileSync(rendererPath, [svgPath, outputPath], { stdio: "ignore" });
  return outputPath;
}

function resizePng(input, size, output) {
  execFileSync("sips", ["-z", String(size), String(size), input, "--out", output], { stdio: "ignore" });
}

function writeIco(masterPng, output, sizes, workspaceName) {
  const workspace = path.join(tempRoot, workspaceName);
  mkdirSync(workspace, { recursive: true });
  const images = sizes.map((size) => {
    const imagePath = path.join(workspace, `${size}.png`);
    resizePng(masterPng, size, imagePath);
    return { size, bytes: readFileSync(imagePath) };
  });

  const headerSize = 6 + images.length * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  let offset = headerSize;
  images.forEach(({ size, bytes }, index) => {
    const entry = 6 + index * 16;
    header.writeUInt8(size === 256 ? 0 : size, entry);
    header.writeUInt8(size === 256 ? 0 : size, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(bytes.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += bytes.length;
  });

  writeFileSync(output, Buffer.concat([header, ...images.map(({ bytes }) => bytes)]));
}

try {
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(publicDir, { recursive: true });
  mkdirSync(iconsetDir, { recursive: true });
  mkdirSync(swiftModuleCache, { recursive: true });
  execFileSync("xcrun", [
    "swiftc",
    "-module-cache-path",
    swiftModuleCache,
    path.join(projectRoot, "scripts", "render-transparent-svg.swift"),
    "-o",
    rendererPath,
  ], { stdio: "ignore" });

  const desktopMaster = renderSvg(path.join(buildDir, "icon-source.svg"), path.join(tempRoot, "desktop"));
  const webMaster = renderSvg(path.join(publicDir, "favicon.svg"), path.join(tempRoot, "web"));

  copyFileSync(desktopMaster, path.join(buildDir, "icon.png"));

  const iconsetSizes = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024],
  ];
  for (const [filename, size] of iconsetSizes) {
    resizePng(desktopMaster, size, path.join(iconsetDir, filename));
  }
  execFileSync("iconutil", ["-c", "icns", iconsetDir, "-o", path.join(buildDir, "icon.icns")], { stdio: "ignore" });

  resizePng(webMaster, 192, path.join(publicDir, "icon-192.png"));
  resizePng(webMaster, 512, path.join(publicDir, "icon-512.png"));
  resizePng(webMaster, 180, path.join(publicDir, "apple-touch-icon.png"));

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  writeIco(desktopMaster, path.join(buildDir, "icon.ico"), icoSizes, "desktop-ico");
  writeIco(webMaster, path.join(publicDir, "favicon.ico"), icoSizes, "web-ico");
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
