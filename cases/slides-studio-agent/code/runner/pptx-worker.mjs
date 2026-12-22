import fs from "node:fs/promises";
import path from "node:path";
import { normalizeTagGroups } from "./html-slides.mjs";
import {
  createStructuredPptxSlideHtml,
  summarizePptxLayout,
  verifyStructuredPptxHtml,
} from "./pptx-html5.mjs";

const runtimeModules = process.env.RUNTIME_NODE_MODULES;
if (!runtimeModules) throw new Error("RUNTIME_NODE_MODULES is required for native PPTX operations.");

const artifactToolUrl = path.join(runtimeModules, "@oai/artifact-tool/dist/artifact_tool.mjs");
const { FileBlob, PresentationFile } = await import(artifactToolUrl);

function parseNdjson(value) {
  return String(value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

async function inspectText(presentation) {
  const snapshot = await presentation.inspect({
    kind: "slide,textbox",
    include: "id,slide,name,title,text,textPreview,bbox",
    maxChars: 1_000_000,
  });
  return parseNdjson(snapshot.ndjson);
}

function textForSlide(records, slideNumber) {
  return records
    .filter((record) => record.kind === "textbox" && record.slide === slideNumber)
    .map((record) => String(record.text ?? record.textPreview ?? "").trim())
    .filter(Boolean);
}

function titleForSlide(records, slideNumber) {
  const candidates = textForSlide(records, slideNumber);
  return String(
    candidates.find((text) => text.length >= 8 && text.length <= 80)
      ?? candidates.find((text) => text.length <= 120)
      ?? `Slide ${slideNumber}`,
  ).trim();
}

function titleForLayout(layout, records, slideNumber) {
  const slideHeight = Number(layout?.slide?.frame?.height) || 900;
  const candidates = (Array.isArray(layout?.elements) ? layout.elements : [])
    .filter((element) => typeof element?.text === "string" && element.text.trim().length >= 2 && element.text.trim().length <= 120)
    .map((element) => {
      const runSizes = (element.paragraphs ?? []).flatMap((paragraph) => [
        paragraph?.resolvedTextStyle?.fontSize,
        ...(paragraph?.runs ?? []).map((run) => run?.fontSize),
      ]).map(Number).filter(Number.isFinite);
      return {
        text: element.text.trim().replace(/\s+/g, " "),
        bbox: element.bbox ?? [0, 0, 0, 0],
        fontSize: runSizes.length ? Math.max(...runSizes) : Number(element.resolvedFontSize) || 0,
      };
    })
    .filter((item) => item.fontSize > 0 && Number(item.bbox[1]) < slideHeight * 0.6);
  const maximumFontSize = Math.max(...candidates.map((item) => item.fontSize), 0);
  const primaryTop = Math.min(...candidates
    .filter((item) => item.fontSize >= maximumFontSize * 0.78)
    .map((item) => Number(item.bbox[1])), slideHeight);
  const titleBandBottom = primaryTop + Math.max(maximumFontSize * 1.8, slideHeight * 0.14);
  const heading = candidates
    .filter((item) => item.fontSize >= maximumFontSize * 0.78 && Number(item.bbox[1]) <= titleBandBottom)
    .sort((a, b) => Number(a.bbox[1]) - Number(b.bbox[1]) || Number(a.bbox[0]) - Number(b.bbox[0]))
    .map((item) => item.text)
    .filter((text, index, items) => index === 0 || text !== items[index - 1])
    .join(" ")
    .trim();
  return heading.slice(0, 120) || titleForSlide(records, slideNumber);
}

function slideCategory(index, count) {
  if (index === 0) return "封面";
  if (index === count - 1) return "收尾";
  return "内容";
}

function safeValue(reader, fallback) {
  try {
    const value = reader();
    return value === undefined || value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function collectionItems(collection) {
  const items = safeValue(() => collection?.items, []);
  return Array.isArray(items) ? items : [];
}

function arrayValue(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value[Symbol.iterator] === "function") return [...value];
  return [];
}

function chartDataForSlide(slide) {
  const charts = new Map();
  for (const chart of collectionItems(slide.charts)) {
    const snapshot = safeValue(() => chart.toSnapshot(), {});
    const series = collectionItems(chart.series).map((item, index) => ({
      name: String(safeValue(() => item.name, `Series ${index + 1}`)),
      values: arrayValue(safeValue(() => item.values, [])).map(Number).filter(Number.isFinite),
      categories: arrayValue(safeValue(() => item.categories, [])).map(String),
      color: safeValue(() => item.fill?.color?.toConfig?.() ?? item.line?.fill?.color?.toConfig?.(), undefined),
    }));
    const data = {
      chartType: safeValue(() => chart.chartType, snapshot.chartType),
      title: safeValue(() => chart.title, snapshot.title ?? snapshot.text),
      categories: arrayValue(safeValue(() => chart.categories, [])).map(String),
      series,
    };
    for (const key of [snapshot.aid, snapshot.id, snapshot.name, safeValue(() => chart.id, undefined)].filter(Boolean)) {
      charts.set(key, data);
    }
  }
  return charts;
}

function presentationAssets(presentation) {
  return new Map(collectionItems(presentation.images).map((image) => [
    image.id,
    {
      contentType: image.contentType,
      data: image.data,
    },
  ]));
}

async function indexDeck(input) {
  const presentation = await PresentationFile.importPptx(await FileBlob.load(input.sourcePath));
  const records = await inspectText(presentation);
  const slidesDir = path.join(input.outputDir, "slides");
  const layoutsDir = path.join(input.outputDir, "layouts");
  await fs.mkdir(slidesDir, { recursive: true });
  await fs.mkdir(layoutsDir, { recursive: true });
  for (const entry of await fs.readdir(slidesDir, { withFileTypes: true })) {
    if (entry.isFile() && /^slide-\d+\.(?:png|jpe?g|webp)$/i.test(entry.name)) {
      await fs.rm(path.join(slidesDir, entry.name));
    }
  }

  const slideCount = presentation.slides.items.length;
  const assets = presentationAssets(presentation);
  const tagGroups = normalizeTagGroups(input.tagGroups);
  const uploadTags = Object.values(tagGroups).flat();
  const slides = [];
  for (const [index, slide] of presentation.slides.items.entries()) {
    const slideNumber = index + 1;
    const htmlName = `slide-${slideNumber}.html`;
    const layout = await slide.export({ format: "layout" });
    const layoutText = await layout.text();
    const layoutJson = JSON.parse(layoutText);
    await fs.writeFile(path.join(layoutsDir, `slide-${slideNumber}.layout.json`), layoutText);

    const textItems = textForSlide(records, slideNumber);
    const text = textItems.join("\n");
    const title = titleForLayout(layoutJson, records, slideNumber);
    const frame = slide.frame;
    const html = createStructuredPptxSlideHtml({
      title,
      text,
      layout: layoutJson,
      assets,
      charts: chartDataForSlide(slide),
    });
    const verification = verifyStructuredPptxHtml(html);
    if (!verification.ok) throw new Error(`Slide ${slideNumber} failed HTML5 verification: ${verification.failures.join(", ")}`);
    await fs.writeFile(path.join(slidesDir, htmlName), html);
    const structure = summarizePptxLayout(layoutJson);
    slides.push({
      id: `${input.deckId}:${slideNumber}`,
      deckId: input.deckId,
      slideNumber,
      title,
      text,
      section: `Slide ${String(slideNumber).padStart(2, "0")}`,
      category: slideCategory(index, slideCount),
      tags: [...new Set(["PPTX→HTML5", input.name, ...uploadTags])],
      tagGroups,
      sourceType: "pptx",
      htmlUrl: `/assets/decks/${input.deckId}/slides/${htmlName}`,
      imageUrl: null,
      previewType: "html",
      width: frame.width,
      height: frame.height,
      aspectRatio: frame.width / frame.height,
      conversion: {
        mode: "structured-html5",
        renderer: "artifact-layout-v4",
        screenshotFallback: false,
        ...structure,
      },
    });
  }

  return {
    indexVersion: 5,
    formatVersion: 2,
    id: input.deckId,
    name: input.name,
    originalFilename: input.originalFilename,
    sourceType: "pptx",
    status: "ready",
    slideCount,
    sizeBytes: input.sizeBytes,
    createdAt: input.createdAt,
    updatedAt: new Date().toISOString(),
    conversion: {
      mode: "structured-html5",
      renderer: "artifact-layout-v4",
      screenshotFallback: false,
    },
    tagGroups,
    slides,
  };
}

async function main() {
  const [operation, inputPath] = process.argv.slice(2);
  if (operation !== "index" || !inputPath) throw new Error("Usage: pptx-worker index <input.json>");
  const input = JSON.parse(await fs.readFile(inputPath, "utf8"));
  const result = await indexDeck(input);
  process.stdout.write(`\nSLIDE_STUDIO_RESULT ${JSON.stringify(result)}\n`);
}

main().catch((error) => {
  process.stderr.write(`SLIDE_STUDIO_ERROR ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}\n`);
  process.exitCode = 1;
});
