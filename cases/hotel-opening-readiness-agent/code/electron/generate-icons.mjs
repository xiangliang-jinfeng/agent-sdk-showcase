import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const electronDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(electronDirectory, "..");
const outputDirectory = path.join(projectRoot, "build");
const sourceLogoPath = path.join(projectRoot, "public", "aurevia-hotels-resorts.svg");
const sourceIconPath = path.join(outputDirectory, "icon.svg");
const pngIconPath = path.join(outputDirectory, "icon.png");

await mkdir(outputDirectory, { recursive: true });

const officialLogo = (await readFile(sourceLogoPath, "utf8"))
  .replaceAll("#000000", "#FFFFFF")
  .replaceAll("fill=\"black\"", "fill=\"white\"");
const embeddedLogo = Buffer.from(officialLogo).toString("base64");
const iconSource = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="surface" x1="120" y1="80" x2="900" y2="950" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#1c5f56"/>
      <stop offset="0.5" stop-color="#103b37"/>
      <stop offset="1" stop-color="#041815"/>
    </linearGradient>
    <radialGradient id="glow" cx="0" cy="0" r="1" gradientTransform="translate(205 150) rotate(46) scale(760)">
      <stop stop-color="#6aa596" stop-opacity="0.48"/>
      <stop offset="1" stop-color="#082522" stop-opacity="0"/>
    </radialGradient>
    <filter id="shadow" x="0" y="0" width="1024" height="1024" color-interpolation-filters="sRGB">
      <feDropShadow dx="0" dy="28" stdDeviation="28" flood-color="#001018" flood-opacity="0.32"/>
    </filter>
  </defs>
  <rect x="70" y="64" width="884" height="884" rx="205" fill="url(#surface)" filter="url(#shadow)"/>
  <rect x="70" y="64" width="884" height="884" rx="205" fill="url(#glow)"/>
  <rect x="70.75" y="64.75" width="882.5" height="882.5" rx="204.25" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1.5"/>
  <image href="data:image/svg+xml;base64,${embeddedLogo}" x="202" y="278" width="620" height="102"/>
  <rect x="246" y="478" width="532" height="2" rx="1" fill="#ffffff" fill-opacity="0.16"/>
  <text x="512" y="588" text-anchor="middle" fill="#eaa076" font-family="Arial, Helvetica, sans-serif" font-size="76" font-weight="700" letter-spacing="12">OPENING</text>
  <text x="512" y="690" text-anchor="middle" fill="#ffffff" font-family="Arial, Helvetica, sans-serif" font-size="66" font-weight="600" letter-spacing="5">INTELLIGENCE</text>
  <circle cx="512" cy="796" r="7" fill="#eaa076"/>
</svg>`;

await writeFile(sourceIconPath, iconSource);
const pngBuffer = await sharp(Buffer.from(iconSource)).png().toBuffer();
await writeFile(pngIconPath, pngBuffer);

console.log(`Generated desktop icons in ${outputDirectory}`);
