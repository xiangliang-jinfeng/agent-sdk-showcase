import { createServer } from "node:http";
import { hostname } from "node:os";
import { lookup } from "node:dns/promises";
import { spawn } from "node:child_process";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyEditorPatches,
  applyHtmlRemovals,
  assembleHtmlDeck,
  createRuntimeSlideDocument,
  indexHtmlDeck,
  normalizeEditorPatches,
  normalizeShellSettings,
  normalizeTagGroups,
  textFromHtml,
} from "./html-slides.mjs";
import { verifyStructuredPptxHtml } from "./pptx-html5.mjs";
import { normalizeStylePreset, promptRequestsQoderStyle } from "./qoder-style.mjs";

const runnerDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(runnerDir, "..");
const agentCwd = process.env.SLIDE_STUDIO_AGENT_CWD
  ? path.resolve(process.env.SLIDE_STUDIO_AGENT_CWD)
  : projectRoot;
const dataRoot = path.resolve(projectRoot, process.env.SLIDE_STUDIO_DATA_DIR ?? ".slide-studio");
const libraryRoot = path.join(dataRoot, "library");
const resultsRoot = path.join(dataRoot, "results");
const libraryIndexPath = path.join(libraryRoot, "index.json");
const workerPath = path.join(runnerDir, "pptx-worker.mjs");
const htmlRuntimeWorkerPath = path.join(runnerDir, "html-runtime-worker.mjs");

const deviceId = process.env.SLIDE_STUDIO_DEVICE_ID ?? "local-device";
const deviceName = process.env.SLIDE_STUDIO_DEVICE_NAME ?? `${hostname()} · Local Runner`;
const port = Number(process.env.SLIDE_STUDIO_RUNNER_PORT ?? 4318);
const host = "127.0.0.1";
const allowedBrowserOrigins = new Set(
  (process.env.SLIDE_STUDIO_UI_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const maxUploadBytes = 100 * 1024 * 1024;
const runtimeNode = process.env.RUNTIME_NODE;
const runtimeNodeModules = process.env.RUNTIME_NODE_MODULES;
const runtimeBinDir = process.env.RUNTIME_BIN_DIR;

const sdkPackage = JSON.parse(
  await readFile(new URL("../node_modules/@qoder-ai/qoder-agent-sdk/package.json", import.meta.url), "utf8"),
);

const FALLBACK_AGENT_MODELS = [
  { value: "auto", displayName: "Auto", description: "自动选择最合适的模型", isDefault: true, isEnabled: true },
  { value: "ultimate", displayName: "Ultimate", description: "最强能力档位", isDefault: false, isEnabled: true },
  { value: "performance", displayName: "Performance", description: "高性能档位", isDefault: false, isEnabled: true },
  { value: "efficient", displayName: "Efficient", description: "平衡效率档位", isDefault: false, isEnabled: true },
  { value: "lite", displayName: "Lite", description: "轻量快速档位", isDefault: false, isEnabled: true },
];
const agentModelCacheTtlMs = 5 * 60_000;

const jobs = new Map();
let libraryMutation = Promise.resolve();
let pptxQueue = Promise.resolve();
let htmlRuntimeQueue = Promise.resolve();
let activeOperation = null;
let agentModelCatalog = { models: [], fetchedAt: 0 };
let agentModelCatalogPromise = null;

function corsHeaders(extra = {}) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,x-file-name,x-deck-name,x-slide-tags",
    "access-control-expose-headers": "content-disposition",
    "cache-control": "no-store",
    ...extra,
  };
}

function sendJson(response, status, value) {
  response.writeHead(status, corsHeaders({ "content-type": "application/json; charset=utf-8" }));
  response.end(JSON.stringify(value));
}

function safeFileName(value, fallback = "Qoder-Deck") {
  const withoutControlCharacters = [...String(value ?? "")]
    .map((character) => character.codePointAt(0) < 32 ? "-" : character)
    .join("");
  const cleaned = withoutControlCharacters
    .replace(/\.(?:pptx|html?)$/i, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96);
  return cleaned || fallback;
}

function contentTypeFor(filePath) {
  if (/\.png$/i.test(filePath)) return "image/png";
  if (/\.json$/i.test(filePath)) return "application/json; charset=utf-8";
  if (/\.html?$/i.test(filePath)) return "text/html; charset=utf-8";
  if (/\.pptx$/i.test(filePath)) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  return "application/octet-stream";
}

async function pathExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporaryPath, filePath);
}

async function readLibrary() {
  return readJson(libraryIndexPath, { version: 1, decks: [] });
}

function normalizeSlideRecord(slide, deck) {
  const sourceType = slide.sourceType ?? deck.sourceType ?? (deck.originalFilename?.match(/\.html?$/i) ? "html" : "pptx");
  const tagGroups = normalizeTagGroups(slide.tagGroups);
  const customTags = Object.values(tagGroups).flat();
  const runtime = slide.runtime ?? (sourceType === "html" && deck.conversion?.mode === "runtime-standalone-html5"
    ? { mode: "keyboard", index: Math.max(0, Number(slide.slideNumber) - 1) }
    : undefined);
  return {
    ...slide,
    sourceType,
    ...(runtime ? { runtime } : {}),
    tagGroups,
    tags: [...new Set([
      sourceType === "pptx" ? "PPTX→HTML5" : "HTML",
      deck.name,
      ...(Array.isArray(slide.tags) ? slide.tags : []),
      ...customTags,
    ].filter(Boolean))],
    htmlUrl: slide.htmlUrl ?? `/assets/decks/${deck.id}/slides/slide-${slide.slideNumber}.html`,
    imageUrl: slide.imageUrl ?? null,
    previewType: slide.imageUrl ? "image" : "html",
  };
}

function normalizeDeckRecord(deck) {
  const sourceType = deck.sourceType ?? (deck.originalFilename?.match(/\.html?$/i) ? "html" : "pptx");
  return {
    ...deck,
    sourceType,
    slides: Array.isArray(deck.slides) ? deck.slides.map((slide) => normalizeSlideRecord(slide, { ...deck, sourceType })) : [],
  };
}

function libraryView(library) {
  const decks = (Array.isArray(library.decks) ? library.decks : []).map(normalizeDeckRecord);
  return {
    version: Math.max(3, Number(library.version) || 1),
    decks,
    slides: decks.flatMap((deck) => deck.slides.map((slide) => ({ ...slide, deck: deck.name }))),
  };
}

function mutateLibrary(updater) {
  const task = libraryMutation.then(async () => {
    const library = await readLibrary();
    const result = await updater(library);
    await writeJsonAtomic(libraryIndexPath, library);
    return result;
  });
  libraryMutation = task.catch(() => undefined);
  return task;
}

const deletedDeckIds = new Set();

async function upsertDeck(deck) {
  return mutateLibrary((library) => {
    library.version = 3;
    if (!Array.isArray(library.decks)) library.decks = [];
    const index = library.decks.findIndex((item) => item.id === deck.id);
    if (index >= 0) library.decks[index] = { ...library.decks[index], ...deck };
    else if (!deletedDeckIds.has(deck.id)) library.decks.push(deck);
    library.decks.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return deck;
  });
}

async function runtimeReady() {
  if (!runtimeNode || !runtimeNodeModules || !runtimeBinDir) return false;
  return (await Promise.all([
    pathExists(runtimeNode),
    pathExists(runtimeNodeModules),
    pathExists(runtimeBinDir),
  ])).every(Boolean);
}

function readRequestBody(request, maximumBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maximumBytes) {
        reject(new Error(`Request exceeds ${maximumBytes} bytes.`));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function readJsonBody(request, maximumBytes) {
  const body = await readRequestBody(request, maximumBytes);
  return JSON.parse(body.toString("utf8") || "{}");
}

function enqueuePptxOperation(label, operation) {
  const task = pptxQueue.then(async () => {
    activeOperation = label;
    try {
      return await operation();
    } finally {
      activeOperation = null;
    }
  });
  pptxQueue = task.catch(() => undefined);
  return task;
}

function runPptxWorker(operation, inputPath) {
  return enqueuePptxOperation(`${operation}:${path.basename(path.dirname(inputPath))}`, () => new Promise((resolve, reject) => {
    if (!runtimeNode || !runtimeNodeModules || !runtimeBinDir) {
      reject(new Error("Native presentation runtime is not configured."));
      return;
    }

    const child = spawn(runtimeNode, [workerPath, operation, inputPath], {
      cwd: agentCwd,
      env: {
        ...process.env,
        RUNTIME_NODE: runtimeNode,
        RUNTIME_NODE_MODULES: runtimeNodeModules,
        RUNTIME_BIN_DIR: runtimeBinDir,
        PATH: `${runtimeBinDir}${path.delimiter}${process.env.PATH ?? ""}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout = `${stdout}${chunk}`.slice(-2_000_000); });
    child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-200_000); });
    child.on("error", reject);
    child.on("close", (code) => {
      const marker = [...stdout.matchAll(/SLIDE_STUDIO_RESULT (\{.*\})/g)].at(-1)?.[1];
      if (code === 0 && marker) {
        try {
          resolve(JSON.parse(marker));
          return;
        } catch (error) {
          reject(error);
          return;
        }
      }
      const explicitError = [...stderr.matchAll(/SLIDE_STUDIO_ERROR ([^\n]+)/g)].at(-1)?.[1];
      reject(new Error(explicitError ?? `PPTX worker exited with code ${code}.`));
    });
  }));
}

async function electronWorkerBinary() {
  const candidates = [
    process.env.SLIDE_STUDIO_ELECTRON_BINARY,
    process.platform === "darwin"
      ? path.join(projectRoot, "node_modules", "electron", "dist", "Electron.app", "Contents", "MacOS", "Electron")
      : process.platform === "win32"
        ? path.join(projectRoot, "node_modules", "electron", "dist", "electron.exe")
        : path.join(projectRoot, "node_modules", "electron", "dist", "electron"),
  ].filter(Boolean);
  for (const candidate of candidates) if (await pathExists(candidate)) return candidate;
  throw new Error("独立 HTML Slide 拆页引擎不可用；未找到 Electron 渲染器。");
}

function renderRuntimeSlides(input) {
  const task = htmlRuntimeQueue.then(async () => {
    activeOperation = `html-split:${path.basename(input.outputDir)}`;
    try {
      const binary = await electronWorkerBinary();
      const workerInputPath = path.join(input.outputDir, "runtime-split-input.json");
      const workerResultPath = path.join(input.outputDir, "runtime-split-result.json");
      await writeJsonAtomic(workerInputPath, {
        sourcePath: input.sourcePath,
        outputDir: path.join(input.outputDir, "slides"),
        resultPath: workerResultPath,
        slides: input.slides,
        width: input.width,
        height: input.height,
      });
      const result = await new Promise((resolve, reject) => {
        const workerEnv = { ...process.env };
        delete workerEnv.ELECTRON_RUN_AS_NODE;
        const child = spawn(binary, [htmlRuntimeWorkerPath, workerInputPath], {
          cwd: agentCwd,
          env: workerEnv,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stderr = "";
        const timer = setTimeout(() => {
          child.kill("SIGTERM");
          reject(new Error("独立 HTML Slide 拆页超过 180 秒，已停止。"));
        }, 180_000);
        child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-200_000); });
        child.on("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on("close", async (code) => {
          clearTimeout(timer);
          try {
            const payload = JSON.parse(await readFile(workerResultPath, "utf8"));
            if (payload.error || !Array.isArray(payload.slides)) throw new Error(payload.error || stderr.trim() || `HTML runtime worker exited with code ${code}.`);
            resolve(payload.slides ?? []);
          } catch (error) {
            reject(error);
          }
        });
      });
      if (result.length !== input.slides.length) {
        throw new Error(`独立拆页数量不一致：预期 ${input.slides.length} 页，实际 ${result.length} 页。`);
      }
      return result;
    } finally {
      activeOperation = null;
    }
  });
  htmlRuntimeQueue = task.catch(() => undefined);
  return task;
}

async function verifyPptxHtml5Index(indexed, inputPath) {
  if (indexed?.conversion?.mode !== "structured-html5" || indexed?.conversion?.screenshotFallback !== false) {
    throw new Error("PPTX conversion did not declare screenshot-free structured HTML5 output.");
  }
  const deckDir = path.dirname(inputPath);
  let structuredElementCount = 0;
  for (const slide of indexed.slides ?? []) {
    const htmlPath = path.join(deckDir, "slides", `slide-${slide.slideNumber}.html`);
    const html = await readFile(htmlPath, "utf8");
    const verification = verifyStructuredPptxHtml(html);
    if (!verification.ok) {
      throw new Error(`Slide ${slide.slideNumber} is not structured HTML5: ${verification.failures.join(", ")}`);
    }
    structuredElementCount += verification.elementCount;
  }
  if (!indexed.slideCount || indexed.slideCount !== indexed.slides?.length) {
    throw new Error("PPTX HTML5 slide count verification failed.");
  }
  return {
    slideCount: indexed.slideCount,
    structuredElementCount,
    screenshotFallback: false,
  };
}

async function runPptxConversionWithAgent(inputPath, deck) {
  let conversionPromise = null;
  let conversionResult = null;
  let verificationResult = null;
  const ensureConversion = async () => {
    conversionPromise ??= runPptxWorker("index", inputPath);
    conversionResult = await conversionPromise;
    return conversionResult;
  };
  const ensureVerification = async () => {
    const indexed = await ensureConversion();
    verificationResult ??= await verifyPptxHtml5Index(indexed, inputPath);
    return verificationResult;
  };

  let sessionId = null;
  try {
    const [{ query, createSdkMcpServer, tool, accessTokenFromEnv, qodercliAuth }, { z }] =
      await Promise.all([import("@qoder-ai/qoder-agent-sdk"), import("zod/v4")]);
    const conversionTools = createSdkMcpServer({
      name: "slide_html5_conversion",
      version: "0.3.0",
      tools: [
        tool(
          "inspect_pptx_upload",
          "Inspect local PPTX upload metadata before conversion. File bytes remain local and are never returned.",
          { reason: z.string().optional() },
          async () => ({
            content: [{
              type: "text",
              text: JSON.stringify({
                deckId: deck.id,
                name: deck.name,
                originalFilename: deck.originalFilename,
                sizeBytes: deck.sizeBytes,
                target: "structured-html5",
                screenshotFallbackAllowed: false,
              }, null, 2),
            }],
          }),
          {
            annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            alwaysLoad: true,
            permissionPolicy: "always_allow",
          },
        ),
        tool(
          "convert_pptx_to_html5",
          "Convert the local PPTX into per-slide semantic HTML5 DOM/SVG elements. Never rasterize the full slide.",
          { confirmMode: z.literal("structured-html5") },
          async () => {
            const indexed = await ensureConversion();
            return {
              content: [{
                type: "text",
                text: JSON.stringify({
                  status: "converted",
                  slideCount: indexed.slideCount,
                  renderer: indexed.conversion?.renderer,
                  screenshotFallback: indexed.conversion?.screenshotFallback,
                }),
              }],
            };
          },
          {
            annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
            alwaysLoad: true,
            permissionPolicy: "always_allow",
          },
        ),
        tool(
          "verify_html5_conversion",
          "Verify that every converted slide contains structured HTML5 elements and no generated full-slide screenshot fallback.",
          { reason: z.string().optional() },
          async () => ({
            content: [{ type: "text", text: JSON.stringify(await ensureVerification()) }],
          }),
          {
            annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            alwaysLoad: true,
            permissionPolicy: "always_allow",
          },
        ),
      ],
    });

    const auth = process.env.QODER_PERSONAL_ACCESS_TOKEN ? accessTokenFromEnv() : qodercliAuth();
    const conversionQuery = query({
      prompt: [
        "You orchestrate local PPTX to HTML5 conversion for Qoder Slides Studio.",
        "Call inspect_pptx_upload, then convert_pptx_to_html5 with confirmMode structured-html5, then verify_html5_conversion.",
        "The host tools are authoritative. Do not request file contents and do not use any other tool.",
        "A valid conversion must preserve text as selectable HTML, preserve source images as image assets, express shapes/charts with HTML or SVG, and prohibit full-slide screenshot fallback.",
        "After all three tools succeed, answer with one short JSON object containing status and slideCount.",
      ].join("\n"),
      options: {
        auth,
        cwd: agentCwd,
        tools: [
          "mcp__slide_html5_conversion__inspect_pptx_upload",
          "mcp__slide_html5_conversion__convert_pptx_to_html5",
          "mcp__slide_html5_conversion__verify_html5_conversion",
        ],
        allowedTools: [
          "mcp__slide_html5_conversion__inspect_pptx_upload",
          "mcp__slide_html5_conversion__convert_pptx_to_html5",
          "mcp__slide_html5_conversion__verify_html5_conversion",
        ],
        disallowedTools: ["Bash", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Agent"],
        mcpServers: { slide_html5_conversion: conversionTools },
        allowedMcpServerNames: ["slide_html5_conversion"],
        strictMcpConfig: true,
        permissionMode: "default",
        maxTurns: 8,
        persistSession: true,
        systemPrompt: {
          type: "preset",
          preset: "qodercli",
          append: "Only orchestrate the three local conversion tools in the required order.",
        },
      },
    });

    for await (const message of conversionQuery) {
      if (message?.session_id) sessionId = message.session_id;
    }
    if (!conversionResult) throw new Error("Conversion Agent did not invoke the HTML5 conversion tool.");
    const verification = await ensureVerification();
    return {
      ...conversionResult,
      conversion: {
        ...conversionResult.conversion,
        orchestration: "qoder-agent-sdk-local",
        sessionId,
        verifiedStructuredElements: verification.structuredElementCount,
      },
    };
  } catch (error) {
    const indexed = await ensureConversion();
    const verification = await ensureVerification();
    return {
      ...indexed,
      conversion: {
        ...indexed.conversion,
        orchestration: "local-deterministic-fallback",
        verifiedStructuredElements: verification.structuredElementCount,
        agentWarning: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

async function indexDeck(deck) {
  const deckDir = path.join(libraryRoot, deck.id);
  const sourceType = deck.sourceType === "html" ? "html" : "pptx";
  const sourcePath = path.join(deckDir, `source.${sourceType}`);
  try {
    await upsertDeck({ ...deck, status: "indexing", error: null, updatedAt: new Date().toISOString() });
    const inputPath = path.join(deckDir, "index-input.json");
    await writeJsonAtomic(inputPath, {
      deckId: deck.id,
      name: deck.name,
      originalFilename: deck.originalFilename,
      sourcePath,
      outputDir: deckDir,
      sizeBytes: deck.sizeBytes,
      createdAt: deck.createdAt,
      tagGroups: normalizeTagGroups(deck.tagGroups),
    });
    const indexed = sourceType === "html"
      ? await indexHtmlDeck({ ...JSON.parse(await readFile(inputPath, "utf8")), renderRuntimeSlides })
      : await runPptxConversionWithAgent(inputPath, deck);
    await writeJsonAtomic(path.join(deckDir, "deck.json"), indexed);
    await upsertDeck(indexed);
    process.stdout.write(`Indexed ${indexed.name}: ${indexed.slideCount} slides\n`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await upsertDeck({ ...deck, status: "failed", error: detail, updatedAt: new Date().toISOString() });
    process.stderr.write(`Index failed for ${deck.name}: ${detail}\n`);
  }
}

function textFromAssistantMessage(message) {
  const content = message?.message?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n\n");
}

function parseJsonObject(value) {
  const text = String(value ?? "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Agent did not return a JSON plan.");
  return JSON.parse(text.slice(start, end + 1));
}

function normalizeResearchUrl(value) {
  try {
    const url = new URL(String(value ?? "").trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function normalizeResearchDesign(value) {
  if (!value || typeof value !== "object") return null;
  const clean = (item, maximum) => typeof item === "string"
    ? item.trim().replace(/\s+/g, " ").slice(0, maximum)
    : "";
  const highlights = (Array.isArray(value.highlights) ? value.highlights : [])
    .flatMap((item) => {
      const title = clean(item?.title, 90);
      const description = clean(item?.description, 220);
      if (!title || !description) return [];
      return [{ label: clean(item?.label, 32), title, description }];
    })
    .slice(0, 4);
  const metrics = (Array.isArray(value.metrics) ? value.metrics : [])
    .flatMap((item) => {
      const metricValue = clean(item?.value, 32);
      const label = clean(item?.label, 80);
      return metricValue && label ? [{ value: metricValue, label }] : [];
    })
    .slice(0, 3);
  const sourceUrls = [...new Set((Array.isArray(value.sourceUrls) ? value.sourceUrls : [])
    .map(normalizeResearchUrl)
    .filter(Boolean))]
    .slice(0, 6);
  const visualDirections = new Set(["editorial", "case-study", "product", "timeline"]);
  const design = {
    eyebrow: clean(value.eyebrow, 80) || "RESEARCH BRIEF",
    subtitle: clean(value.subtitle, 260),
    highlights,
    metrics,
    quote: clean(value.quote, 280),
    sourceUrls,
    visualDirection: visualDirections.has(value.visualDirection) ? value.visualDirection : "case-study",
  };
  return design.subtitle || design.highlights.length || design.metrics.length || design.quote || design.sourceUrls.length
    ? design
    : null;
}

function normalizeAgentPlan(candidate, selection, options = {}) {
  const slideIds = selection.map((slide) => slide.id);
  const order = Array.isArray(candidate?.order) ? candidate.order.filter((id) => slideIds.includes(id)) : [];
  const validOrder = order.length === slideIds.length && new Set(order).size === slideIds.length;
  const selectionById = new Map(selection.map((slide) => [slide.id, slide]));
  const replacements = [
    ...(Array.isArray(candidate?.replacements) ? candidate.replacements : []),
    ...(Array.isArray(options.toolReplacements) ? options.toolReplacements : []),
  ]
    .filter((replacement) => {
      const slide = selectionById.get(replacement?.slideId);
      return slide && typeof replacement?.from === "string" && typeof replacement?.to === "string"
        && slide.text.includes(replacement.from) && replacement.to.trim().length > 0;
    })
    .slice(0, 24)
    .map((replacement) => ({
      slideId: replacement.slideId,
      from: replacement.from.trim(),
      to: replacement.to.trim().slice(0, 600),
      reason: typeof replacement.reason === "string" ? replacement.reason.trim() : "",
    }))
    .filter((replacement, index, items) => items.findIndex((item) => item.slideId === replacement.slideId && item.from === replacement.from && item.to === replacement.to) === index);
  const additions = [
    ...(Array.isArray(options.toolAdditions) ? options.toolAdditions : []),
    ...(Array.isArray(candidate?.additions) ? candidate.additions : []),
  ]
    .flatMap((addition, index) => {
      const title = typeof addition?.title === "string" ? addition.title.trim().slice(0, 120) : "";
      const researchDesign = normalizeResearchDesign(addition?.researchDesign);
      const researchBody = researchDesign
        ? [
            researchDesign.subtitle,
            ...researchDesign.highlights.map((item) => `${item.title}：${item.description}`),
            ...researchDesign.metrics.map((item) => `${item.value} · ${item.label}`),
            researchDesign.quote,
          ]
        : [];
      const body = (Array.isArray(addition?.body) ? addition.body : typeof addition?.body === "string" ? addition.body.split(/\n+/) : researchBody)
        .filter((line) => typeof line === "string")
        .map((line) => line.trim().replace(/\s+/g, " ").slice(0, 240))
        .filter(Boolean)
        .slice(0, 8);
      if (!title || !body.length) return [];
      const requestedAnchor = typeof addition?.afterSlideId === "string" ? addition.afterSlideId : "";
      return [{
        id: `agent-addition-${index + 1}`,
        afterSlideId: slideIds.includes(requestedAnchor) ? requestedAnchor : slideIds.at(-1),
        title,
        body,
        category: ["封面", "内容", "收尾"].includes(addition?.category) ? addition.category : "内容",
        ...(researchDesign ? { researchDesign } : {}),
      }];
    })
    .filter((addition, index, items) => items.findIndex((item) => item.afterSlideId === addition.afterSlideId && item.title === addition.title && item.body.join("\n") === addition.body.join("\n")) === index)
    .slice(0, 8);
  const removals = options.allowRemovals
    ? [
        ...(Array.isArray(candidate?.removals) ? candidate.removals : []),
        ...(Array.isArray(options.toolRemovals) ? options.toolRemovals : []),
      ]
        .filter((removal) => selectionById.has(removal?.slideId) && typeof removal?.target === "string" && removal.target.trim().length >= 2)
        .map((removal) => ({
          slideId: removal.slideId,
          target: removal.target.trim().slice(0, 300),
          reason: typeof removal.reason === "string" ? removal.reason.trim() : "",
        }))
        .filter((removal, index, items) => items.findIndex((item) => item.slideId === removal.slideId && item.target === removal.target) === index)
        .slice(0, 12)
    : [];
  const stylePreset = jobStylePreset(options.explicitStylePreset, options.requestedStylePreset, candidate?.stylePreset, options.prompt);

  return {
    summary: typeof candidate?.summary === "string" ? candidate.summary.trim() : "按当前选择组装并保留原始版式。",
    message: typeof candidate?.message === "string" ? candidate.message.trim() : "已完成 HTML Slides 组装。",
    order: validOrder ? order : slideIds,
    replacements,
    removals,
    additions,
    stylePreset,
    warnings: Array.isArray(candidate?.warnings) ? candidate.warnings.filter((item) => typeof item === "string").slice(0, 8) : [],
  };
}

function normalizeAgentModel(value) {
  const normalized = String(value ?? "auto").trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(normalized) ? normalized : "auto";
}

function publicAgentModel(model) {
  const value = normalizeAgentModel(model?.value);
  if (value === "auto" && String(model?.value ?? "").trim() !== "auto") return null;
  const displayName = String(model?.displayName ?? value).trim().slice(0, 120) || value;
  const description = String(model?.description ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  return {
    value,
    displayName,
    description,
    modelId: typeof model?.modelId === "string" ? model.modelId.slice(0, 160) : undefined,
    source: model?.source === "user" ? "user" : "system",
    isDefault: model?.isDefault === true,
    isEnabled: model?.isEnabled !== false,
    isNew: model?.isNew === true,
    isFree: model?.isFree === true,
    isReasoning: model?.isReasoning === true,
    isVl: model?.isVl === true,
    priceFactor: Number.isFinite(model?.priceFactor) ? model.priceFactor : undefined,
    maxInputTokens: Number.isFinite(model?.maxInputTokens) ? model.maxInputTokens : undefined,
    maxOutputTokens: Number.isFinite(model?.maxOutputTokens) ? model.maxOutputTokens : undefined,
    efforts: Array.isArray(model?.efforts) ? model.efforts.filter((effort) => typeof effort === "string").slice(0, 12) : [],
    defaultEffort: typeof model?.defaultEffort === "string" ? model.defaultEffort : undefined,
    availableContextWindows: Array.isArray(model?.availableContextWindows)
      ? model.availableContextWindows.filter(Number.isFinite).slice(0, 12)
      : [],
    defaultContextWindow: Number.isFinite(model?.defaultContextWindow) ? model.defaultContextWindow : undefined,
  };
}

async function getAgentModelCatalog() {
  const now = Date.now();
  if (agentModelCatalog.models.length && now - agentModelCatalog.fetchedAt < agentModelCacheTtlMs) {
    return { models: agentModelCatalog.models, source: "cache" };
  }
  if (agentModelCatalogPromise) return agentModelCatalogPromise;

  agentModelCatalogPromise = (async () => {
    let modelQuery = null;
    try {
      const { query, accessTokenFromEnv, qodercliAuth } = await import("@qoder-ai/qoder-agent-sdk");
      const auth = process.env.QODER_PERSONAL_ACCESS_TOKEN ? accessTokenFromEnv() : qodercliAuth();
      modelQuery = query({
        prompt: "",
        options: {
          auth,
          cwd: agentCwd,
          model: "auto",
          maxTurns: 1,
          persistSession: false,
        },
      });
      const catalog = await modelQuery.getAvailableModels({ fetchStrategy: "live" });
      const models = (Array.isArray(catalog) ? catalog : [])
        .map(publicAgentModel)
        .filter(Boolean)
        .filter((model, index, items) => items.findIndex((item) => item.value === model.value) === index)
        .sort((left, right) => Number(right.isDefault) - Number(left.isDefault)
          || Number(right.isEnabled) - Number(left.isEnabled)
          || Number(right.isNew) - Number(left.isNew)
          || left.displayName.localeCompare(right.displayName));
      if (!models.length) throw new Error("Qoder SDK returned an empty model catalog.");
      agentModelCatalog = { models, fetchedAt: Date.now() };
      return { models, source: "live" };
    } catch (error) {
      if (agentModelCatalog.models.length) {
        return { models: agentModelCatalog.models, source: "stale-cache", warning: error instanceof Error ? error.message : String(error) };
      }
      return { models: FALLBACK_AGENT_MODELS, source: "fallback", warning: error instanceof Error ? error.message : String(error) };
    } finally {
      await modelQuery?.close?.().catch(() => undefined);
      agentModelCatalogPromise = null;
    }
  })();
  return agentModelCatalogPromise;
}

function jobStylePreset(...values) {
  return values.some((value) => value === "qoder-default" || promptRequestsQoderStyle(value))
    ? "qoder-default"
    : "preserve";
}

function requiresSourceText(prompt) {
  const editIntent = /(修改|改动|重写|精简|翻译|润色|替换|删除|删掉|去掉|移除|去除|(?<!转)换成|改成|改为|调整(?=文案|文字|标题|正文)|改(?=文案|文字|标题|正文)|rewrite|edit|translate|shorten|polish|remove|delete)/gi;
  return [...String(prompt ?? "").matchAll(editIntent)].some((match) => {
    const prefix = String(prompt).slice(Math.max(0, (match.index ?? 0) - 10), match.index ?? 0);
    return !/(?:不|无需|无须|不要|禁止|别|without|no)\s*$/i.test(prefix);
  });
}

function extractRequestedUrls(prompt) {
  return [...new Set((String(prompt ?? "").match(/https?:\/\/[^\s<>"'）)\]]+/gi) ?? [])
    .map((url) => url.replace(/[.,;!?，。；！？]+$/g, ""))
    .map(normalizeResearchUrl)
    .filter(Boolean))];
}

function requiresWebResearch(prompt) {
  const value = String(prompt ?? "");
  if (extractRequestedUrls(value).length) return true;
  return /(搜索|检索|上网|读取网页|打开网页|参考(?:网站|网页|文章|案例)|类似(?:网站|网页|页面|案例)|网页调研|web\s*(?:search|research)|search\s+the\s+web|read\s+(?:this\s+)?(?:url|page|website))/i.test(value);
}

function isPrivateWebHostname(hostname) {
  const host = String(hostname ?? "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || /^fe[89ab]/.test(host)) return true;
  if (host.startsWith("::ffff:")) return isPrivateWebHostname(host.slice(7));
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)?.slice(1).map(Number);
  if (!ipv4 || ipv4.some((part) => part > 255)) return false;
  const [a, b] = ipv4;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19));
}

function publicWebUrl(value) {
  const url = new URL(String(value ?? "").trim());
  if (!["http:", "https:"].includes(url.protocol) || isPrivateWebHostname(url.hostname)) {
    throw new Error("Only public http(s) webpages can be researched.");
  }
  return url;
}

function decodeWebEntities(value) {
  const named = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"' };
  return String(value ?? "")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([a-f0-9]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => named[name.toLowerCase()] ?? match);
}

function cleanWebText(value, maximum = 20_000) {
  return decodeWebEntities(String(value ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|svg|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|h[1-6]|li|tr|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maximum);
}

async function readLimitedResponse(response, maximumBytes) {
  if (!response.body?.getReader) return (await response.text()).slice(0, maximumBytes);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) throw new Error(`Web response exceeds ${maximumBytes} bytes.`);
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

async function fetchPublicText(value, options = {}) {
  const url = publicWebUrl(value);
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateWebHostname(address))) {
    throw new Error("The webpage resolved to a private or unavailable network address.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  timer.unref?.();
  try {
    const response = await fetch(url, {
      redirect: "error",
      signal: controller.signal,
      headers: {
        accept: options.accept ?? "text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.2",
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) QoderSlidesStudio/1.0",
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return {
      url: url.href,
      contentType: response.headers.get("content-type") ?? "",
      text: await readLimitedResponse(response, options.maximumBytes ?? 2_000_000),
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractWebLinks(value, baseUrl) {
  const source = String(value ?? "");
  const rawLinks = [
    ...[...source.matchAll(/\[[^\]]{1,180}\]\((https?:\/\/[^)\s]+)\)/gi)].map((match) => match[1]),
    ...[...source.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)].map((match) => decodeWebEntities(match[1])),
  ];
  return [...new Set(rawLinks.flatMap((rawLink) => {
    try {
      const resolved = new URL(rawLink, baseUrl);
      if (resolved.hostname.endsWith("bing.com") && resolved.searchParams.get("u")?.startsWith("a1")) {
        const token = resolved.searchParams.get("u").slice(2).replace(/-/g, "+").replace(/_/g, "/");
        const decoded = Buffer.from(token, "base64").toString("utf8");
        const target = publicWebUrl(decoded);
        return [target.href];
      }
      return [publicWebUrl(resolved.href).href];
    } catch {
      return [];
    }
  }))].filter((url) => !/(?:bing|google|duckduckgo)\.com\/(?:search|images|videos|maps|news|ck\/a)/i.test(url));
}

function pageFromWebText(originalUrl, fetched) {
  const isReaderText = /^Title:\s*/i.test(fetched.text);
  const title = isReaderText
    ? fetched.text.match(/^Title:\s*(.+)$/im)?.[1]?.trim()
    : fetched.text.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const description = isReaderText
    ? fetched.text.match(/^Description:\s*(.+)$/im)?.[1]?.trim()
    : fetched.text.match(/<meta\b[^>]*(?:name|property)=["'](?:description|og:description)["'][^>]*content=["']([^"']+)["']/i)?.[1]
      ?? fetched.text.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*(?:name|property)=["'](?:description|og:description)["']/i)?.[1];
  return {
    url: publicWebUrl(originalUrl).href,
    title: cleanWebText(title || publicWebUrl(originalUrl).hostname, 240),
    description: cleanWebText(description, 500),
    content: isReaderText ? fetched.text.trim().slice(0, 20_000) : cleanWebText(fetched.text, 20_000),
    links: extractWebLinks(fetched.text, originalUrl).slice(0, 80),
    reader: fetched.url.includes("r.jina.ai"),
  };
}

async function readPublicWebpage(value) {
  const originalUrl = publicWebUrl(value).href;
  const readerUrl = `https://r.jina.ai/${originalUrl}`;
  try {
    const fetched = await Promise.any([
      fetchPublicText(originalUrl, { timeoutMs: 14_000 }),
      fetchPublicText(readerUrl, { timeoutMs: 18_000, accept: "text/plain,text/markdown,*/*" }),
    ]);
    return pageFromWebText(originalUrl, fetched);
  } catch (error) {
    throw new Error(`Unable to read ${originalUrl}: ${error instanceof AggregateError ? "all readers failed" : error.message}`);
  }
}

function normalizedSearchDomains(query, domains) {
  const requested = [
    ...(Array.isArray(domains) ? domains : []),
    ...[...String(query ?? "").matchAll(/\bsite:([a-z0-9.-]+)/gi)].map((match) => match[1]),
  ];
  return [...new Set(requested.flatMap((domain) => {
    try {
      const hostname = publicWebUrl(`https://${String(domain).replace(/^https?:\/\//i, "").split("/")[0]}`).hostname;
      return [hostname.replace(/^www\./i, "")];
    } catch {
      return [];
    }
  }))].slice(0, 3);
}

function webSourceLabel(value) {
  try {
    const url = publicWebUrl(value);
    const pathLabel = url.pathname.split("/").filter(Boolean).at(-1)?.replace(/[-_]+/g, " ");
    return pathLabel || url.hostname.replace(/^www\./i, "");
  } catch {
    return String(value ?? "");
  }
}

async function searchPublicWeb(query, domains = []) {
  const cleanQuery = String(query ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!cleanQuery) throw new Error("A search query is required.");
  const requestedDomains = normalizedSearchDomains(cleanQuery, domains);
  const encodedQuery = encodeURIComponent(cleanQuery);
  const searchUrls = [
    `https://www.bing.com/search?q=${encodedQuery}&count=12`,
    `https://r.jina.ai/https://www.bing.com/search?q=${encodedQuery}&count=12`,
  ];
  const indexUrls = requestedDomains.flatMap((domain) => [`https://${domain}/blog`, `https://${domain}/en/blog`]);
  const [searchResponses, indexResponses] = await Promise.all([
    Promise.allSettled(searchUrls.map((url) => fetchPublicText(url, { timeoutMs: 14_000 }))),
    Promise.allSettled(indexUrls.map((url) => readPublicWebpage(url))),
  ]);
  const candidates = [];
  for (const response of searchResponses) {
    if (response.status !== "fulfilled") continue;
    for (const url of extractWebLinks(response.value.text, response.value.url)) {
      candidates.push({ url, title: webSourceLabel(url), snippet: "Public web search result" });
    }
  }
  for (const response of indexResponses) {
    if (response.status !== "fulfilled") continue;
    for (const url of response.value.links) {
      candidates.push({ url, title: webSourceLabel(url), snippet: `Discovered from ${response.value.title}` });
    }
  }
  const queryTokens = cleanQuery.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token.length > 2 && token !== "site");
  const filtered = candidates.filter((candidate) => {
    if (!requestedDomains.length) return true;
    try {
      const hostname = new URL(candidate.url).hostname.replace(/^www\./i, "");
      return requestedDomains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
    } catch {
      return false;
    }
  });
  const ranked = filtered.map((candidate) => ({
    ...candidate,
    score: queryTokens.reduce((score, token) => score + (candidate.url.toLowerCase().includes(token) ? 3 : 0) + (candidate.title.toLowerCase().includes(token) ? 2 : 0), 0),
  })).sort((a, b) => b.score - a.score);
  const results = [...new Map(ranked.map((candidate) => [candidate.url, candidate])).values()]
    .filter((candidate) => !/\.(?:png|jpe?g|gif|svg|webp|pdf)(?:$|\?)/i.test(candidate.url))
    .slice(0, 10)
    .map((candidate) => ({ url: candidate.url, title: candidate.title, snippet: candidate.snippet }));
  if (!results.length) throw new Error("No public search results were found for this query.");
  return { query: cleanQuery, domains: requestedDomains, results };
}

async function createAgentPlan(job, selection) {
  const [{ query, createSdkMcpServer, tool, accessTokenFromEnv, qodercliAuth }, { z }] =
    await Promise.all([import("@qoder-ai/qoder-agent-sdk"), import("zod/v4")]);

  const needsSourceText = requiresSourceText(job.prompt) && job.allowSourceText === true;
  const webResearchRequired = requiresWebResearch(job.prompt);
  const requestedUrls = extractRequestedUrls(job.prompt);
  const webToolTrace = [];
  let requestedStylePreset = null;
  const toolAdditions = [];
  const toolReplacements = [];
  const toolRemovals = [];
  const slideDocumentTexts = new Map();
  const slideDocumentText = async (slide) => {
    if (!slideDocumentTexts.has(slide.id)) {
      try {
        const deckRoot = path.join(libraryRoot, slide.deckId);
        const slidePath = slide.runtime?.mode === "keyboard"
          ? path.join(deckRoot, "source.html")
          : path.join(deckRoot, "slides", `slide-${slide.slideNumber}.html`);
        slideDocumentTexts.set(slide.id, textFromHtml(await readFile(slidePath, "utf8")));
      } catch {
        slideDocumentTexts.set(slide.id, "");
      }
    }
    return slideDocumentTexts.get(slide.id);
  };
  const selectionManifest = {
    deckName: job.deckName,
    requestedStylePreset: normalizeStylePreset(job.stylePreset),
    sourceTextIncluded: needsSourceText,
    selectedSlides: selection.map(({ id, deckId, deck, slideNumber, title, text, sourceType, conversion }) => ({
      id,
      deckId,
      deck,
      slideNumber,
      title,
      sourceType,
      conversion,
      ...(needsSourceText ? { text } : {}),
    })),
  };

  const slideTools = createSdkMcpServer({
    name: "slide_studio",
    version: "0.4.0",
    tools: [
      tool(
        "get_slide_selection",
        "Return the exact local slide selection, source text, and target deck name for this assembly job.",
        { reason: z.string().optional() },
        async () => ({ content: [{ type: "text", text: JSON.stringify(selectionManifest, null, 2) }] }),
        {
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
      tool(
        "search_web",
        "Search the public web with a hard timeout and return canonical result URLs. Use domains to prioritize official sources. This tool is read-only and blocks local/private network targets.",
        {
          query: z.string().min(2).max(300),
          domains: z.array(z.string().min(3).max(120)).max(3).optional(),
        },
        async ({ query: searchQuery, domains }) => ({
          content: [{ type: "text", text: JSON.stringify(await searchPublicWeb(searchQuery, domains), null, 2) }],
        }),
        {
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
      tool(
        "read_webpage",
        "Read and extract the title, description, main text, and links from one public webpage with a hard timeout and a read-only proxy fallback. Never use it for local or private network URLs.",
        {
          url: z.string().min(8).max(600),
          purpose: z.string().max(240).optional(),
        },
        async ({ url }) => ({
          content: [{ type: "text", text: JSON.stringify(await readPublicWebpage(url), null, 2) }],
        }),
        {
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
      tool(
        "convert_slides_to_style",
        "Request a host-applied visual transformation for all selected slides. qoder-default uses the built-in black, white, Qoder-green, grid-based HTML5 presentation system.",
        {
          preset: z.enum(["preserve", "qoder-default"]),
          reason: z.string().optional(),
        },
        async ({ preset }) => {
          requestedStylePreset = preset;
          return {
            content: [{
              type: "text",
              text: JSON.stringify({
                accepted: true,
                preset,
                slideIds: selection.map((slide) => slide.id),
                renderer: preset === "qoder-default" ? "qoder-semantic-html5" : "source-html5",
              }),
            }],
          };
        },
        {
          annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
      tool(
        "add_slide",
        "Add a new semantic HTML5 slide after one of the selected slides. Use this whenever the user asks to add, insert, create, or append a slide.",
        {
          afterSlideId: z.string().optional(),
          title: z.string().min(1).max(120),
          body: z.array(z.string().min(1).max(240)).min(1).max(8),
          category: z.enum(["封面", "内容", "收尾"]).optional(),
        },
        async ({ afterSlideId, title, body, category }) => {
          const validAnchor = selection.some((slide) => slide.id === afterSlideId)
            ? afterSlideId
            : selection.at(-1)?.id;
          const addition = { afterSlideId: validAnchor, title, body, category: category ?? "内容" };
          toolAdditions.push(addition);
          return { content: [{ type: "text", text: JSON.stringify({ accepted: true, addition }) }] };
        },
        {
          annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
      tool(
        "create_researched_slide",
        "Create one polished, evidence-grounded semantic HTML5 slide after reading the target page and researching comparable pages with read_webpage and search_web. Use this instead of add_slide for research-led webpage or URL requests.",
        {
          afterSlideId: z.string().optional(),
          eyebrow: z.string().min(1).max(80),
          title: z.string().min(1).max(120),
          subtitle: z.string().min(1).max(260),
          highlights: z.array(z.object({
            label: z.string().max(32).optional(),
            title: z.string().min(1).max(90),
            description: z.string().min(1).max(220),
          })).min(2).max(4),
          metrics: z.array(z.object({
            value: z.string().min(1).max(32),
            label: z.string().min(1).max(80),
          })).max(3).optional(),
          quote: z.string().max(280).optional(),
          sourceUrls: z.array(z.string().min(8).max(600)).min(1).max(6),
          visualDirection: z.enum(["editorial", "case-study", "product", "timeline"]).optional(),
          category: z.enum(["封面", "内容", "收尾"]).optional(),
        },
        async ({ afterSlideId, eyebrow, title, subtitle, highlights, metrics, quote, sourceUrls, visualDirection, category }) => {
          const validAnchor = selection.some((slide) => slide.id === afterSlideId)
            ? afterSlideId
            : selection.at(-1)?.id;
          const researchDesign = normalizeResearchDesign({
            eyebrow,
            subtitle,
            highlights,
            metrics,
            quote,
            sourceUrls,
            visualDirection,
          });
          if (!researchDesign?.sourceUrls.length) {
            return { content: [{ type: "text", text: JSON.stringify({ accepted: false, reason: "At least one valid http(s) research source is required." }) }] };
          }
          const body = [
            researchDesign.subtitle,
            ...researchDesign.highlights.map((item) => `${item.title}：${item.description}`),
            ...researchDesign.metrics.map((item) => `${item.value} · ${item.label}`),
            researchDesign.quote,
          ].filter(Boolean).slice(0, 8);
          const addition = {
            afterSlideId: validAnchor,
            title,
            body,
            category: category ?? "内容",
            researchDesign,
          };
          toolAdditions.push(addition);
          return {
            content: [{
              type: "text",
              text: JSON.stringify({ accepted: true, addition, renderer: "researched-semantic-html5" }),
            }],
          };
        },
        {
          annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
      tool(
        "modify_slide_text",
        "Modify exact visible text in a selected slide. The original text must exactly match text returned by get_slide_selection.",
        {
          slideId: z.string(),
          from: z.string().min(1).max(600),
          to: z.string().min(1).max(600),
          reason: z.string().max(240).optional(),
        },
        async ({ slideId, from, to, reason }) => {
          const slide = selection.find((item) => item.id === slideId);
          const accepted = Boolean(needsSourceText && slide?.text.includes(from));
          if (accepted) toolReplacements.push({ slideId, from, to, reason: reason ?? "" });
          return { content: [{ type: "text", text: JSON.stringify({ accepted, slideId, reason: accepted ? undefined : "exact source text unavailable" }) }] };
        },
        {
          annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
      tool(
        "remove_slide_content",
        "Remove one visible part (a text block, list item, card, or labeled section) from a selected slide. Pass the exact visible text that appears inside the part to remove, for example a section label or a bullet line.",
        {
          slideId: z.string().min(1),
          target: z.string().min(2).max(300),
          reason: z.string().optional(),
        },
        async ({ slideId, target, reason }) => {
          const slide = selection.find((item) => item.id === slideId);
          const trimmed = target.trim();
          const grounded = Boolean(slide) && (slide.text?.includes(trimmed) || (await slideDocumentText(slide)).includes(trimmed));
          const accepted = Boolean(needsSourceText && grounded);
          if (accepted) toolRemovals.push({ slideId, target: trimmed, reason: reason ?? "" });
          return { content: [{ type: "text", text: JSON.stringify({ accepted, slideId, reason: accepted ? undefined : needsSourceText ? "target text not found in that slide" : "text access was not authorized for this request" }) }] };
        },
        {
          annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
          alwaysLoad: true,
          permissionPolicy: "always_allow",
        },
      ),
    ],
  });

  const auth = process.env.QODER_PERSONAL_ACCESS_TOKEN ? accessTokenFromEnv() : qodercliAuth();
  const webResearchInstructions = webResearchRequired
    ? [
        "This request requires real web research; do not rely on prior knowledge or infer page contents from the URL.",
        requestedUrls.length
          ? `First call read_webpage for every explicit target URL: ${requestedUrls.join(", ")}. If a target cannot be read, call search_web with its exact URL slug and site domain to locate the canonical page.`
          : "Start with search_web to locate the most relevant primary page, then call read_webpage to read it.",
        "Next call search_web once with a focused query for comparable official pages or strong design/content references. Pass the official domain in domains when one is known. Call read_webpage on the two strongest results before composing; issue those two comparable read_webpage calls together when possible.",
        "Synthesize facts, information hierarchy, and visual patterns across the sources. Do not copy long passages and do not invent unsupported metrics.",
        "After research, call create_researched_slide exactly once for each requested new page. Pass every page actually used in sourceUrls. Do not substitute add_slide for a research-led page.",
      ].join("\n")
    : "Use search_web and read_webpage only when the user explicitly asks for web research or supplies a URL.";
  const queryAbortController = new AbortController();
  const qoderQuery = query({
    prompt: [
      "You are the local assembly planner for Qoder Slides Studio.",
      "Call get_slide_selection before planning. The MCP manifest is authoritative.",
      "When the user asks to use, convert to, or normalize into the Qoder/default visual style, call convert_slides_to_style with qoder-default. If the manifest already requests qoder-default, you must call it.",
      "When the user asks to add a slide, call add_slide once for each new slide. When the user asks to change existing copy, call modify_slide_text for each exact replacement. When the user asks to remove, delete, or strip a part of a slide (a block, card, label, list item, or section), call remove_slide_content once per part with exact visible text from inside that part.",
      webResearchInstructions,
      `User request: ${job.prompt}`,
      "Return JSON only, with no markdown fences, using this exact shape:",
      '{"summary":"short Chinese summary","message":"Chinese completion message","order":["each selected slide id exactly once"],"replacements":[{"slideId":"id","from":"exact existing visible text","to":"replacement text","reason":"why"}],"removals":[{"slideId":"id","target":"exact visible text inside the removed part","reason":"why"}],"additions":[{"afterSlideId":"selected id","title":"new slide title","body":["line 1","line 2"],"category":"封面 or 内容 or 收尾"}],"stylePreset":"preserve or qoder-default","warnings":[]}',
      "Use replacements only when the user explicitly asks for copy changes. Keep replacement text concise enough for the inherited box.",
      "Never invent source text. The order array may contain only selected slide ids; additions are represented only in additions. Never claim a file is complete; the host performs and verifies the HTML assembly after your plan.",
    ].join("\n"),
    options: {
      auth,
      cwd: agentCwd,
      tools: ["mcp__slide_studio__get_slide_selection", "mcp__slide_studio__search_web", "mcp__slide_studio__read_webpage", "mcp__slide_studio__convert_slides_to_style", "mcp__slide_studio__add_slide", "mcp__slide_studio__create_researched_slide", "mcp__slide_studio__modify_slide_text", "mcp__slide_studio__remove_slide_content"],
      allowedTools: ["mcp__slide_studio__get_slide_selection", "mcp__slide_studio__search_web", "mcp__slide_studio__read_webpage", "mcp__slide_studio__convert_slides_to_style", "mcp__slide_studio__add_slide", "mcp__slide_studio__create_researched_slide", "mcp__slide_studio__modify_slide_text", "mcp__slide_studio__remove_slide_content"],
      disallowedTools: ["Bash", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Agent"],
      mcpServers: { slide_studio: slideTools },
      allowedMcpServerNames: ["slide_studio"],
      strictMcpConfig: true,
      permissionMode: "default",
      maxTurns: webResearchRequired ? 14 : 7,
      abortController: queryAbortController,
      model: normalizeAgentModel(job.model),
      persistSession: true,
      systemPrompt: {
        type: "preset",
        preset: "qodercli",
        append: "Return a conservative, executable JSON plan grounded in the MCP manifest and, when requested, evidence gathered through the bounded search_web and read_webpage tools.",
      },
    },
  });

  let sessionId = null;
  const assistantMessages = [];
  let resultText = "";
  const queryTimeout = setTimeout(() => queryAbortController.abort(), webResearchRequired ? 5 * 60_000 : 2 * 60_000);
  queryTimeout.unref?.();
  try {
    for await (const message of qoderQuery) {
      if (message?.session_id) sessionId = message.session_id;
      if (message?.type === "assistant") {
        const text = textFromAssistantMessage(message);
        if (text) assistantMessages.push(text);
        const toolNames = (Array.isArray(message?.message?.content) ? message.message.content : [])
          .filter((block) => block?.type === "tool_use" && typeof block.name === "string")
          .map((block) => block.name);
        for (const toolName of toolNames) {
          webToolTrace.push(toolName);
          if (toolName === "mcp__slide_studio__search_web") job.phase = "web_search";
          else if (toolName === "mcp__slide_studio__read_webpage") job.phase = "web_reading";
          else if (toolName === "mcp__slide_studio__create_researched_slide") job.phase = "slide_generation";
          job.updatedAt = new Date().toISOString();
        }
      }
      if (message?.type === "result" && typeof message.result === "string") resultText = message.result;
    }
  } finally {
    clearTimeout(queryTimeout);
  }

  const rawPlan = resultText.trim() || assistantMessages.at(-1) || "";
  const webSearchCalls = webToolTrace.filter((name) => name === "mcp__slide_studio__search_web").length;
  const webFetchCalls = webToolTrace.filter((name) => name === "mcp__slide_studio__read_webpage").length;
  const researchedAddition = toolAdditions.find((addition) => addition.researchDesign?.sourceUrls?.length >= 2);
  if (webResearchRequired && (!researchedAddition || webSearchCalls < 1 || webFetchCalls < 2)) {
    throw new Error("Web research orchestration did not complete: the Agent must read sources before creating the slide.");
  }
  let candidate;
  try {
    candidate = parseJsonObject(rawPlan);
  } catch (error) {
    if (!toolAdditions.length && !toolReplacements.length && requestedStylePreset === null) throw error;
    candidate = {
      summary: webResearchRequired ? "已完成网页调研并生成新的 HTML5 Slide。" : "已按工具调用结果更新 Slides。",
      message: webResearchRequired ? "已读取目标网页、检索参考页面并生成研究型 HTML5 Slide。" : "已完成 HTML Slides 更新。",
      order: selection.map((slide) => slide.id),
      warnings: ["Agent 最终计划格式不完整，已采用已验证的工具调用结果。"],
    };
  }
  return {
    plan: normalizeAgentPlan(candidate, selection, {
      explicitStylePreset: job.stylePreset,
      requestedStylePreset,
      prompt: job.prompt,
      toolAdditions,
      toolReplacements,
      toolRemovals,
      allowRemovals: needsSourceText,
    }),
    sessionId,
    sourceTextIncluded: needsSourceText,
    webResearch: {
      required: webResearchRequired,
      searchCalls: webSearchCalls,
      fetchCalls: webFetchCalls,
      sourceCount: researchedAddition?.researchDesign?.sourceUrls?.length ?? 0,
    },
  };
}

async function resolveSelection(ids) {
  const { slides } = libraryView(await readLibrary());
  const byId = new Map(slides.map((slide) => [slide.id, slide]));
  const selection = ids.map((id) => byId.get(id));
  if (!selection.length || selection.some((slide) => !slide)) throw new Error("Some selected slides are missing from the local library.");
  return selection;
}

async function persistGeneratedSlides(job, assembly) {
  const generated = Array.isArray(assembly.generatedSlideDocuments) ? assembly.generatedSlideDocuments : [];
  if (!generated.length) return { generatedSlides: [], assemblyOrder: assembly.orderedSlideIds };
  const deckId = `agent-${job.id}`;
  const deckDir = path.join(libraryRoot, deckId);
  const slidesDir = path.join(deckDir, "slides");
  await mkdir(slidesDir, { recursive: true });
  const createdAt = new Date().toISOString();
  let sizeBytes = 0;
  const idMap = new Map();
  const deckSlides = [];
  for (const [index, generatedSlide] of generated.entries()) {
    const slideNumber = index + 1;
    const fileName = `slide-${slideNumber}.html`;
    await writeFile(path.join(slidesDir, fileName), generatedSlide.document);
    sizeBytes += Buffer.byteLength(generatedSlide.document);
    const id = `${deckId}:${slideNumber}`;
    idMap.set(generatedSlide.id, id);
    deckSlides.push({
      id,
      deckId,
      slideNumber,
      title: generatedSlide.title,
      text: generatedSlide.text,
      section: "Agent generated",
      category: generatedSlide.category ?? "内容",
      tags: ["Agent 新增", "HTML5"],
      tagGroups: normalizeTagGroups(generatedSlide.tagGroups),
      sourceType: "html",
      htmlUrl: `/assets/decks/${deckId}/slides/${fileName}`,
      imageUrl: null,
      previewType: "html",
      width: 1600,
      height: 900,
      aspectRatio: 16 / 9,
      conversion: { mode: "native-html5", screenshotFallback: false },
      ...(generatedSlide.researchDesign ? { researchDesign: generatedSlide.researchDesign } : {}),
    });
  }
  const deck = {
    id: deckId,
    indexVersion: 14,
    formatVersion: 3,
    name: `${job.deckName} · Agent 新增`,
    originalFilename: `${job.deckName}.html`,
    sourceType: "html",
    status: "ready",
    slideCount: deckSlides.length,
    sizeBytes,
    createdAt,
    updatedAt: createdAt,
    conversion: { mode: "native-html5", screenshotFallback: false, standaloneSlides: true, orchestration: "Qoder Agent SDK" },
    tagGroups: normalizeTagGroups(),
    slides: deckSlides,
  };
  await writeJsonAtomic(path.join(deckDir, "deck.json"), deck);
  await upsertDeck(deck);
  return {
    generatedSlides: deckSlides.map((slide) => ({ ...normalizeSlideRecord(slide, deck), deck: deck.name })),
    assemblyOrder: assembly.orderedSlideIds.map((id) => idMap.get(id) ?? id),
  };
}

async function persistAgentContentRemovals(removals) {
  const normalized = (Array.isArray(removals) ? removals : []).filter((removal) => removal?.slideId && removal?.target);
  if (!normalized.length) return;
  const library = await readLibrary();
  const touchedDecks = new Set();
  for (const removal of normalized) {
    for (const deck of library.decks ?? []) {
      const slide = deck.slides?.find((item) => item.id === removal.slideId);
      if (!slide) continue;
      const slidePath = path.join(libraryRoot, deck.id, "slides", `slide-${slide.slideNumber}.html`);
      try {
        const result = applyHtmlRemovals(await readFile(slidePath, "utf8"), { id: slide.id, text: slide.text }, [removal]);
        if (result.applied.length) await writeFile(slidePath, result.document);
      } catch {
        continue;
      }
      touchedDecks.add(deck.id);
    }
  }
  if (!touchedDecks.size) return;
  await mutateLibrary((current) => {
    for (const deck of current.decks ?? []) {
      if (!touchedDecks.has(deck.id)) continue;
      for (const removal of normalized) {
        const slide = deck.slides?.find((item) => item.id === removal.slideId);
        if (!slide || typeof slide.text !== "string") continue;
        slide.text = slide.text
          .split("\n")
          .filter((line) => !line.includes(removal.target))
          .join("\n");
      }
      deck.updatedAt = new Date().toISOString();
    }
  });
  for (const deckId of touchedDecks) {
    const deck = (await readLibrary()).decks.find((item) => item.id === deckId);
    if (deck) await writeJsonAtomic(path.join(libraryRoot, deck.id, "deck.json"), deck);
  }
}

async function persistAgentTextEdits(replacements) {
  const normalized = Array.isArray(replacements) ? replacements : [];
  if (!normalized.length) return [];
  const updatedDecks = await mutateLibrary((library) => {
    const changed = new Set();
    for (const replacement of normalized) {
      const from = String(replacement?.from ?? "").trim();
      const to = String(replacement?.to ?? "").trim();
      if (!from || !to) continue;
      for (const deck of library.decks ?? []) {
        const slide = deck.slides?.find((item) => item.id === replacement.slideId);
        if (!slide) continue;
        const editorPatches = normalizeEditorPatches(slide.editorPatches);
        const existing = editorPatches.find((patch) => patch.sourceText === from && patch.occurrence === 0);
        if (existing) existing.text = to;
        else editorPatches.push({ sourceText: from, occurrence: 0, text: to, x: null, y: null, width: null, height: null, fontSize: null });
        slide.editorPatches = normalizeEditorPatches(editorPatches);
        if (typeof slide.text === "string") slide.text = slide.text.split(from).join(to);
        if (typeof slide.title === "string") slide.title = slide.title.split(from).join(to);
        deck.updatedAt = new Date().toISOString();
        changed.add(deck.id);
      }
    }
    return (library.decks ?? []).filter((deck) => changed.has(deck.id)).map((deck) => ({ ...deck }));
  });
  await Promise.all(updatedDecks.map((deck) => writeJsonAtomic(path.join(libraryRoot, deck.id, "deck.json"), deck)));
  return normalized;
}

async function runAssemblyJob(job) {
  job.status = "running";
  job.phase = "agent_planning";
  job.updatedAt = new Date().toISOString();
  try {
    const selection = await resolveSelection(job.selectedSlideIds);
    let agentResult;
    let agentWarning = null;
    try {
      agentResult = await createAgentPlan(job, selection);
    } catch (error) {
      if (requiresWebResearch(job.prompt)) throw error;
      agentWarning = `Qoder Agent 规划不可用，已按当前顺序直接组装：${error instanceof Error ? error.message : String(error)}`;
      agentResult = {
        sessionId: null,
        sourceTextIncluded: requiresSourceText(job.prompt) && job.allowSourceText === true,
        plan: normalizeAgentPlan({ order: selection.map((slide) => slide.id), replacements: [] }, selection, {
          explicitStylePreset: job.stylePreset,
          prompt: job.prompt,
        }),
      };
    }

    job.phase = "html_assembly";
    job.updatedAt = new Date().toISOString();
    const resultDir = path.join(resultsRoot, job.id);
    await mkdir(resultDir, { recursive: true });
    const fileName = `${safeFileName(job.deckName)}.html`;
    const outputPath = path.join(resultDir, fileName);
    const inputPath = path.join(resultDir, "assemble-input.json");
    await writeJsonAtomic(inputPath, {
      selection,
      plan: agentResult.plan,
      libraryRoot,
      deckName: job.deckName,
      shellSettings: normalizeShellSettings(job.shellSettings),
      stylePreset: agentResult.plan.stylePreset,
      outputDir: resultDir,
      outputPath,
    });
    const assembly = await assembleHtmlDeck(JSON.parse(await readFile(inputPath, "utf8")));
    const persistedGenerated = await persistGeneratedSlides(job, assembly);
    if (job.editInPlace) {
      await persistAgentTextEdits(assembly.appliedEdits);
      await persistAgentContentRemovals(assembly.appliedRemovals);
    }
    const warnings = [
      ...agentResult.plan.warnings,
      ...(agentWarning ? [agentWarning] : []),
      ...assembly.skippedEdits.map((edit) => `未应用文案替换：${edit.reason}`),
      ...assembly.skippedRemovals.map((removal) => `未删除内容「${String(removal.target ?? "").slice(0, 40)}」：${removal.reason}`),
      ...(assembly.slimmedFonts?.faces
        ? [`已移除 ${assembly.slimmedFonts.faces} 个超大内嵌字体（约 ${(assembly.slimmedFonts.savedBytes / 1024 / 1024).toFixed(1)} MB），中文将改用系统字体渲染。`]
        : []),
    ];

    job.status = "completed";
    job.phase = "completed";
    job.result = {
      message: `${agentResult.plan.message}\n已生成 ${assembly.slideCount} 页自包含 HTML Slides。`,
      summary: agentResult.plan.summary,
      source: agentResult.sessionId ? "qoder-agent-sdk-local" : "local-assembly-fallback",
      sessionId: agentResult.sessionId,
      sourceTextIncluded: agentResult.sourceTextIncluded,
      slideCount: assembly.slideCount,
      appliedEdits: assembly.appliedEdits.length,
      removedParts: assembly.appliedRemovals.length,
      addedSlides: assembly.addedSlides,
      warnings,
      downloadUrl: `/results/${job.id}/${encodeURIComponent(fileName)}`,
      previewUrls: assembly.previewFiles.map((name) => `/results/${job.id}/previews/${name}`),
      previewType: "html",
      shellSettings: assembly.shellSettings,
      stylePreset: assembly.stylePreset,
      model: normalizeAgentModel(job.model),
      generatedSlides: persistedGenerated.generatedSlides,
      assemblyOrder: persistedGenerated.assemblyOrder,
      researchSources: assembly.researchSources,
      webResearch: agentResult.webResearch,
    };
    job.updatedAt = new Date().toISOString();
    await writeJsonAtomic(path.join(resultDir, "result.json"), { ...job, localOutputPath: outputPath });
    process.stdout.write(`Completed ${job.id}: ${fileName}\n`);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    job.status = "failed";
    job.phase = "failed";
    job.error = detail;
    job.updatedAt = new Date().toISOString();
    process.stderr.write(`${detail}\n`);
  }
}

async function seedReferenceDeck() {
  const library = await readLibrary();
  const existing = library.decks.find((deck) => deck.id === "qoder-reference-71");
  if (existing?.status === "ready" && existing.indexVersion === 5) return;

  const seedPath = process.env.SLIDE_STUDIO_SEED_PPTX
    ? path.resolve(process.env.SLIDE_STUDIO_SEED_PPTX)
    : path.resolve(projectRoot, "../.comparison/Qoder-Product-Presentation-7.1.pptx");
  const deckDir = path.join(libraryRoot, "qoder-reference-71");
  const sourcePath = path.join(deckDir, "source.pptx");
  if (!(await pathExists(sourcePath)) && !(await pathExists(seedPath))) return;
  await mkdir(deckDir, { recursive: true });
  if (!(await pathExists(sourcePath))) await copyFile(seedPath, sourcePath);
  const sourceStat = await stat(sourcePath);
  const deck = {
    id: "qoder-reference-71",
    name: "Qoder Product Presentation 7.1",
    originalFilename: existing?.originalFilename ?? path.basename(seedPath),
    sourceType: "pptx",
    status: "queued",
    slideCount: null,
    sizeBytes: sourceStat.size,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    slides: existing?.slides ?? [],
  };
  await upsertDeck(deck);
  void indexDeck(deck);
}

async function seedAgenticDeck() {
  const library = await readLibrary();
  const existing = library.decks.find((deck) => deck.id === "qoder-agentic-13core");
  if (existing?.status === "ready" && existing.indexVersion === 14) return;

  const seedPath = process.env.SLIDE_STUDIO_SEED_AGENTIC_HTML
    ? path.resolve(process.env.SLIDE_STUDIO_SEED_AGENTIC_HTML)
    : path.resolve(projectRoot, "seed/Qoder-Agentic-Software-Delivery-13-Core.html");
  const deckDir = path.join(libraryRoot, "qoder-agentic-13core");
  const sourcePath = path.join(deckDir, "source.html");
  if (!(await pathExists(sourcePath)) && !(await pathExists(seedPath))) return;
  await mkdir(deckDir, { recursive: true });
  if (!(await pathExists(sourcePath))) await copyFile(seedPath, sourcePath);
  const sourceStat = await stat(sourcePath);
  const deck = {
    id: "qoder-agentic-13core",
    name: "Agentic Software Delivery",
    originalFilename: existing?.originalFilename ?? path.basename(seedPath),
    sourceType: "html",
    status: "queued",
    slideCount: null,
    sizeBytes: sourceStat.size,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    tagGroups: normalizeTagGroups({ industry: ["通用"], scenario: ["产品介绍"], audience: ["研发"] }),
    slides: existing?.slides ?? [],
  };
  await upsertDeck(deck);
  void indexDeck(deck);
}

async function recoverLibraryDecks() {
  const library = await readLibrary();
  const retryableDecks = library.decks.filter((deck) => {
    if (deck.id === "qoder-reference-71" || deck.id === "qoder-agentic-13core") return false;
    if (deck.status === "queued" || deck.status === "indexing") return true;
    const sourceType = deck.sourceType ?? (deck.originalFilename?.match(/\.html?$/i) ? "html" : "pptx");
    const expectedIndexVersion = sourceType === "html" ? 14 : 5;
    if (sourceType === "html" && deck.indexVersion !== expectedIndexVersion) return true;
    if (deck.status === "ready" && deck.indexVersion !== expectedIndexVersion) return true;
    return deck.status === "failed" && deck.error === "PPTX worker exited with code 1.";
  });

  for (const deck of retryableDecks) {
    const sourceType = deck.sourceType ?? (deck.originalFilename?.match(/\.html?$/i) ? "html" : "pptx");
    const sourcePath = path.join(libraryRoot, deck.id, `source.${sourceType}`);
    if (!(await pathExists(sourcePath))) continue;
    process.stdout.write(`Retrying local deck index: ${deck.name}\n`);
    void indexDeck({ ...deck, sourceType, status: "queued", error: null });
  }
}

async function serveFile(response, filePath, options = {}) {
  if (!(await pathExists(filePath))) {
    sendJson(response, 404, { error: "File not found" });
    return;
  }
  const bytes = await readFile(filePath);
  const headers = { "content-type": contentTypeFor(filePath), "content-length": String(bytes.length) };
  if (options.downloadName) headers["content-disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(options.downloadName)}`;
  response.writeHead(200, corsHeaders(headers));
  response.end(bytes);
}

async function handleRequest(request, response) {
  const origin = Array.isArray(request.headers.origin) ? request.headers.origin[0] : request.headers.origin;
  if (origin && !allowedBrowserOrigins.has(origin)) {
    response.writeHead(403, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify({ error: "This local Runner only accepts requests from the local Slides Studio UI." }));
    return;
  }

  if (request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders());
    response.end();
    return;
  }

  const url = new URL(request.url ?? "/", `http://${host}:${port}`);
  if (request.method === "GET" && url.pathname === "/health") {
    const library = await readLibrary();
    sendJson(response, 200, {
      ok: true,
      mode: "local-only",
      deviceId,
      deviceName,
      sdkVersion: sdkPackage.version,
      artifactToolReady: await runtimeReady(),
      activeOperation,
      deckCount: library.decks.length,
      slideCount: library.decks.reduce((sum, deck) => sum + (deck.slideCount ?? 0), 0),
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/models") {
    sendJson(response, 200, await getAgentModelCatalog());
    return;
  }

  if (request.method === "GET" && url.pathname === "/library") {
    const library = libraryView(await readLibrary());
    sendJson(response, 200, {
      decks: library.decks,
      slides: library.slides,
      storage: {
        sizeBytes: library.decks.reduce((sum, deck) => sum + (deck.sizeBytes ?? 0), 0),
        mode: "local",
      },
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/library/decks") {
    const encodedName = request.headers["x-file-name"];
    const originalFilename = decodeURIComponent(Array.isArray(encodedName) ? encodedName[0] : encodedName ?? "");
    const encodedDeckName = request.headers["x-deck-name"];
    const requestedDeckName = decodeURIComponent(Array.isArray(encodedDeckName) ? encodedDeckName[0] : encodedDeckName ?? "").trim();
    const sourceType = /\.pptx$/i.test(originalFilename)
      ? "pptx"
      : /\.html?$/i.test(originalFilename)
        ? "html"
        : null;
    const encodedTags = request.headers["x-slide-tags"];
    let uploadTagGroups = normalizeTagGroups();
    try {
      const rawTags = Array.isArray(encodedTags) ? encodedTags[0] : encodedTags;
      if (rawTags) uploadTagGroups = normalizeTagGroups(JSON.parse(decodeURIComponent(rawTags)));
    } catch {
      sendJson(response, 400, { error: "导入标签格式无效。" });
      return;
    }
    if (!sourceType) {
      sendJson(response, 400, { error: "请选择 .pptx、.html 或 .htm 文件。" });
      return;
    }
    if (!requestedDeckName) {
      sendJson(response, 400, { error: "请输入 Deck 名称；导入时不会使用文件名作为名称。" });
      return;
    }
    if (sourceType === "pptx" && !(await runtimeReady())) {
      sendJson(response, 503, { error: "本地 PPTX 转 HTML 运行环境尚未就绪；HTML 文件仍可直接导入。" });
      return;
    }
    const bytes = await readRequestBody(request, maxUploadBytes);
    if (!bytes.length) {
      sendJson(response, 400, { error: "文件为空。" });
      return;
    }
    const id = crypto.randomUUID();
    const deckDir = path.join(libraryRoot, id);
    await mkdir(deckDir, { recursive: true });
    await writeFile(path.join(deckDir, `source.${sourceType}`), bytes);
    const now = new Date().toISOString();
    const deck = {
      id,
      name: safeFileName(requestedDeckName, "Untitled deck"),
      originalFilename,
      sourceType,
      status: "queued",
      slideCount: null,
      sizeBytes: bytes.length,
      createdAt: now,
      updatedAt: now,
      tagGroups: uploadTagGroups,
      slides: [],
    };
    await upsertDeck(deck);
    void indexDeck(deck);
    sendJson(response, 202, { deck });
    return;
  }

  const deckMatch = url.pathname.match(/^\/library\/decks\/([a-zA-Z0-9-]+)$/);
  if (request.method === "DELETE" && deckMatch) {
    deletedDeckIds.add(deckMatch[1]);
    const removed = await mutateLibrary((library) => {
      library.version = 3;
      if (!Array.isArray(library.decks)) library.decks = [];
      const index = library.decks.findIndex((item) => item.id === deckMatch[1]);
      if (index < 0) return null;
      return library.decks.splice(index, 1)[0];
    });
    if (!removed) {
      sendJson(response, 404, { error: "Deck not found" });
      return;
    }
    await rm(path.join(libraryRoot, removed.id), { recursive: true, force: true });
    sendJson(response, 200, { deck: { id: removed.id, name: removed.name } });
    return;
  }

  const deckRuntimeMatch = url.pathname.match(/^\/assets\/decks\/([a-zA-Z0-9-]+)\/runtime\.html$/);
  if (request.method === "GET" && deckRuntimeMatch) {
    const sourcePath = path.join(libraryRoot, deckRuntimeMatch[1], "source.html");
    if (!(await pathExists(sourcePath))) {
      sendJson(response, 404, { error: "Runtime HTML source not found" });
      return;
    }
    const slideIndex = Math.max(0, Math.min(499, Number(url.searchParams.get("qss-slide")) || 0));
    const library = await readLibrary();
    const deck = library.decks.find((item) => item.id === deckRuntimeMatch[1]);
    const slide = deck?.slides?.find((item) => Number(item.runtime?.index) === slideIndex);
    const document = createRuntimeSlideDocument(await readFile(sourcePath, "utf8"), slideIndex, slide?.editorPatches);
    response.writeHead(200, corsHeaders({
      "content-type": "text/html; charset=utf-8",
      "content-length": String(Buffer.byteLength(document)),
      "cache-control": "no-store",
    }));
    response.end(document);
    return;
  }

  const deckPreviewMatch = url.pathname.match(/^\/assets\/decks\/([a-zA-Z0-9-]+)\/slides\/(slide-\d+\.(?:png|html))$/);
  if (request.method === "GET" && deckPreviewMatch) {
    const filePath = path.join(libraryRoot, deckPreviewMatch[1], "slides", deckPreviewMatch[2]);
    if (!/\.html$/i.test(deckPreviewMatch[2])) {
      await serveFile(response, filePath);
      return;
    }
    const slideNumber = Number(deckPreviewMatch[2].match(/\d+/)?.[0]);
    const library = await readLibrary();
    const deck = library.decks.find((item) => item.id === deckPreviewMatch[1]);
    const slide = deck?.slides?.find((item) => item.slideNumber === slideNumber);
    if (!deck || !slide || !(await pathExists(filePath))) {
      sendJson(response, 404, { error: "Slide not found" });
      return;
    }
    const document = applyEditorPatches(await readFile(filePath, "utf8"), slide.editorPatches);
    response.writeHead(200, corsHeaders({
      "content-type": "text/html; charset=utf-8",
      "content-length": String(Buffer.byteLength(document)),
      "cache-control": "no-store",
    }));
    response.end(document);
    return;
  }

  const sourceMatch = url.pathname.match(/^\/assets\/decks\/([a-zA-Z0-9-]+)\/source\.(pptx|html)$/);
  if (request.method === "GET" && sourceMatch) {
    const library = libraryView(await readLibrary());
    const deck = library.decks.find((item) => item.id === sourceMatch[1]);
    await serveFile(response, path.join(libraryRoot, sourceMatch[1], `source.${sourceMatch[2]}`), {
      downloadName: deck?.originalFilename ?? `source.${sourceMatch[2]}`,
    });
    return;
  }

  const slideEditorMatch = url.pathname.match(/^\/library\/decks\/([a-zA-Z0-9-]+)\/slides\/(\d+)\/editor$/);
  if (request.method === "GET" && slideEditorMatch) {
    const library = await readLibrary();
    const deck = library.decks.find((item) => item.id === slideEditorMatch[1]);
    const slide = deck?.slides?.find((item) => item.slideNumber === Number(slideEditorMatch[2]));
    if (!deck || !slide) {
      sendJson(response, 404, { error: "Slide not found" });
      return;
    }
    const deckRoot = path.join(libraryRoot, deck.id);
    const document = applyEditorPatches(await readFile(path.join(deckRoot, "slides", `slide-${slide.slideNumber}.html`), "utf8"), slide.editorPatches);
    sendJson(response, 200, {
      document,
      editorPatches: normalizeEditorPatches(slide.editorPatches),
      runtime: false,
    });
    return;
  }

  if (request.method === "PATCH" && slideEditorMatch) {
    const payload = await readJsonBody(request, 1_000_000);
    const editorPatches = normalizeEditorPatches(payload.editorPatches);
    const updated = await mutateLibrary((library) => {
      library.version = 3;
      const deck = library.decks.find((item) => item.id === slideEditorMatch[1]);
      const slide = deck?.slides?.find((item) => item.slideNumber === Number(slideEditorMatch[2]));
      if (!deck || !slide) return null;
      slide.editorPatches = editorPatches;
      deck.updatedAt = new Date().toISOString();
      return { slide: { ...slide, deck: deck.name }, deck: { ...deck } };
    });
    if (!updated) {
      sendJson(response, 404, { error: "Slide not found" });
      return;
    }
    await writeJsonAtomic(path.join(libraryRoot, updated.deck.id, "deck.json"), updated.deck);
    sendJson(response, 200, { slide: normalizeSlideRecord(updated.slide, updated.deck) });
    return;
  }

  const slideTagsMatch = url.pathname.match(/^\/library\/decks\/([a-zA-Z0-9-]+)\/slides\/(\d+)\/tags$/);
  if (request.method === "PATCH" && slideTagsMatch) {
    const payload = await readJsonBody(request, 100_000);
    const tagGroups = normalizeTagGroups(payload.tagGroups);
    const updated = await mutateLibrary((library) => {
      library.version = 3;
      const deck = library.decks.find((item) => item.id === slideTagsMatch[1]);
      const slide = deck?.slides?.find((item) => item.slideNumber === Number(slideTagsMatch[2]));
      if (!deck || !slide) return null;
      slide.tagGroups = tagGroups;
      slide.tags = [...new Set([
        slide.sourceType === "html" ? "HTML" : "PPTX→HTML5",
        deck.name,
        ...Object.values(tagGroups).flat(),
      ])];
      deck.updatedAt = new Date().toISOString();
      return { ...slide, deck: deck.name };
    });
    if (!updated) {
      sendJson(response, 404, { error: "Slide not found" });
      return;
    }
    const deck = (await readLibrary()).decks.find((item) => item.id === slideTagsMatch[1]);
    if (deck) await writeJsonAtomic(path.join(libraryRoot, deck.id, "deck.json"), deck);
    sendJson(response, 200, { slide: normalizeSlideRecord(updated, { id: updated.deckId, name: updated.deck }) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/jobs") {
    const payload = await readJsonBody(request, 1_000_000);
    const prompt = String(payload.prompt ?? "").trim();
    const selectedSlideIds = Array.isArray(payload.selectedSlideIds)
      ? payload.selectedSlideIds.filter((id) => typeof id === "string")
      : [];
    if (!prompt || !selectedSlideIds.length) {
      sendJson(response, 400, { error: "请先选择页面并描述生成要求。" });
      return;
    }
    if (requiresSourceText(prompt) && payload.allowSourceText !== true) {
      sendJson(response, 400, { error: "文案微调需要先明确授权所选页面文本发送给 Qoder Agent。" });
      return;
    }
    await resolveSelection(selectedSlideIds);
    const now = new Date().toISOString();
    const job = {
      id: crypto.randomUUID(),
      status: "queued",
      phase: "queued",
      prompt,
      allowSourceText: payload.allowSourceText === true,
      deckName: safeFileName(payload.deckName, "Qoder Deck"),
      shellSettings: normalizeShellSettings(payload.shellSettings),
      stylePreset: jobStylePreset(payload.stylePreset, prompt),
      model: normalizeAgentModel(payload.model),
      editInPlace: payload.editInPlace === true,
      selectedSlideIds,
      result: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    jobs.set(job.id, job);
    void runAssemblyJob(job);
    sendJson(response, 202, { job: { id: job.id, status: job.status, phase: job.phase } });
    return;
  }

  const jobMatch = url.pathname.match(/^\/jobs\/([a-f0-9-]+)$/i);
  if (request.method === "GET" && jobMatch) {
    const job = jobs.get(jobMatch[1]);
    if (!job) {
      sendJson(response, 404, { error: "Job not found" });
      return;
    }
    sendJson(response, 200, { job });
    return;
  }

  const resultMatch = url.pathname.match(/^\/results\/([a-f0-9-]+)\/(previews\/(?:slide-\d+|runtime-source-\d+)\.html|[^/]+\.html)$/i);
  if (request.method === "GET" && resultMatch) {
    const relativePath = decodeURIComponent(resultMatch[2]);
    const resultDir = path.join(resultsRoot, resultMatch[1]);
    const filePath = path.resolve(resultDir, relativePath);
    if (filePath !== resultDir && !filePath.startsWith(`${resultDir}${path.sep}`)) {
      sendJson(response, 400, { error: "Invalid result path" });
      return;
    }
    await serveFile(response, filePath, {
      downloadName: relativePath.startsWith("previews/") ? undefined : path.basename(relativePath),
    });
    return;
  }

  sendJson(response, 404, { error: "Route not found" });
}

await mkdir(libraryRoot, { recursive: true });
await mkdir(resultsRoot, { recursive: true });
if (!(await pathExists(libraryIndexPath))) await writeJsonAtomic(libraryIndexPath, { version: 3, decks: [] });

const server = createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    if (!response.headersSent) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    } else {
      response.end();
    }
  });
});

server.listen(port, host, () => {
  process.stdout.write(`Qoder Slide Runner ${sdkPackage.version} listening on http://${host}:${port}\n`);
  process.stdout.write(`Local library: ${dataRoot}\n`);
  void seedReferenceDeck();
  void seedAgenticDeck();
  void recoverLibraryDecks();
});

function shutdown() {
  server.close();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
