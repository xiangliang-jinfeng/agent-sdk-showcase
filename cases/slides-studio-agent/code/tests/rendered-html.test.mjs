import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyEditorPatches,
  applyHtmlRemovals,
  assembleHtmlDeck,
  createRuntimeSlideDocument,
  extractQoderShellSlides,
  extractRuntimeSlideMetadata,
  H5_RENDER_VIEWPORT,
  indexHtmlDeck,
  normalizeEditorPatches,
  stripHeavyEmbeddedFonts,
} from "../runner/html-slides.mjs";
import { createStructuredPptxSlideHtml, verifyStructuredPptxHtml } from "../runner/pptx-html5.mjs";
import { createQoderStyledSlideHtml } from "../runner/qoder-style.mjs";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const request = new Request("http://localhost/", { headers: { accept: "text/html" } });
  if (typeof worker === "function") return worker(request);
  return worker.fetch(request);
}

test("server-renders the HTML Slides workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  const visibleHtml = html.replaceAll("<!-- -->", "");
  assert.match(html, /Qoder Slides Studio/);
  assert.doesNotMatch(html, /Qoder Slides Deck/);
  assert.match(html, /powered by Qoder Agent SDK/);
  assert.doesNotMatch(visibleHtml, /\d+\s+Decks\s*[·•]\s*\d+\s+Slides/);
  assert.doesNotMatch(html, /Qoder Slide Intelligence|把好 Slides 变成可复用的系统|统一导入 PPTX 与 HTML/);
  assert.match(html, /导入/);
  assert.match(html, /整套 Slides/);
  assert.match(html, /单张 Slide/);
  assert.match(html, /Slides 播放壳/);
  assert.match(html, /Qoder 默认/);
  assert.match(html, /生成并下载 HTML/);
  assert.doesNotMatch(html, /LOCAL ONLY|DESKTOP · LOCAL|Local workspace|本机素材空间|HTML5 引擎/);
  assert.doesNotMatch(html, /Slides 文件|页面类型|本机占用|Current deck|组装工作台/);
  assert.doesNotMatch(html, /生成可编辑 PPTX|下载可编辑 PPTX/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|react-loading-skeleton|chatgpt\.site/i);
});

test("keeps PPTX as an import source and makes HTML the only assembly output", async () => {
  const [page, styles, layout, packageJson, runner, worker, htmlSlides, pptxHtml5, qoderStyle, localDev, gitignore, electronMain, builderConfig, desktopBuilder] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../runner/server.mjs", import.meta.url), "utf8"),
    readFile(new URL("../runner/pptx-worker.mjs", import.meta.url), "utf8"),
    readFile(new URL("../runner/html-slides.mjs", import.meta.url), "utf8"),
    readFile(new URL("../runner/pptx-html5.mjs", import.meta.url), "utf8"),
    readFile(new URL("../runner/qoder-style.mjs", import.meta.url), "utf8"),
    readFile(new URL("../runner/local-dev.mjs", import.meta.url), "utf8"),
    readFile(new URL("../.gitignore", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron-builder.config.cjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/build-desktop.mjs", import.meta.url), "utf8"),
  ]);

  assert.match(page, /\.pptx,\.html,\.htm/);
  assert.match(page, /libraryMode/);
  assert.match(page, /showPageNumber/);
  assert.match(page, /showOverviewButton/);
  assert.match(page, /industry/);
  assert.match(page, /scenario/);
  assert.match(page, /audience/);
  assert.match(page, /\/tags/);
  assert.match(page, /下载 HTML Slides/);
  assert.match(page, /Qoder 默认/);
  assert.match(page, /brand-qoder[^>]*>Qoder/);
  assert.match(page, /brand-product[^>]*> Slides Studio/);
  assert.doesNotMatch(page, /Qoder Slides Deck/);
  assert.match(page, /powered by Qoder Agent SDK/);
  assert.match(page, /Slides 标签/);
  assert.match(page, /className="sidebar-logo" src="\/qoder-logo-color\.png"/);
  assert.match(page, /x-slide-tags/);
  assert.match(page, /x-deck-name/);
  assert.match(page, /Deck 名称/);
  assert.match(page, /不采用文件名/);
  assert.match(page, /导入标签/);
  assert.match(page, /SLIDE_BATCH_SIZE\s*=\s*8/);
  assert.match(page, /visibleSlides\.slice\(0, visibleSlideLimit\)/);
  assert.match(page, /LazySlidePreview/);
  assert.match(page, /function HtmlSlidePreview/);
  assert.match(page, /bounds\.width \/ EDITOR_VIEWPORT\.width/);
  assert.match(page, /bounds\.height \/ EDITOR_VIEWPORT\.height/);
  assert.match(page, /loadMoreRef/);
  assert.match(page, /new IntersectionObserver/);
  assert.doesNotMatch(page, /addEventListener\("wheel"|stabilizeSlideScroll|SLIDE_BATCH_COOLDOWN_MS/);
  assert.doesNotMatch(page, /className="topbar"|Local workspace|本机素材空间|DESKTOP · LOCAL|LOCAL ONLY|HTML5 引擎已就绪|Slides 文件|页面类型|本机占用|Current deck|组装工作台|result-actions|runner-card|agent-heading/);
  assert.match(page, /FALLBACK_AGENT_MODELS/);
  assert.match(page, /fetch\(`\$\{runnerUrl\(\)\}\/models`/);
  assert.match(page, /agentModels\.map/);
  assert.match(page, /model\.displayName/);
  assert.match(page, /aria-label="选择 Agent 模型"/);
  assert.match(page, /model:\s*agentModel/);
  assert.match(page, /nativeEvent\.isComposing/);
  assert.match(page, /agent-model-menu/);
  assert.match(page, /branding-options/);
  assert.match(page, /branding-option-preview/);
  assert.match(page, /qoder-logo\.png/);
  assert.doesNotMatch(page, /\["none", "无"\]|\["studio", "Studio"\]|\["custom", "自定义"\]/);
  assert.match(page, /slide-editor-modal/);
  assert.match(page, /saveEditorChanges/);
  assert.match(page, /resetEditorChanges/);
  assert.match(page, /恢复原稿/);
  assert.match(page, /EDITOR_VIEWPORT\s*=\s*\{\s*width:\s*1600,\s*height:\s*900\s*\}/);
  assert.match(page, /width=\{EDITOR_VIEWPORT\.width\}\s+height=\{EDITOR_VIEWPORT\.height\}/);
  assert.match(page, /setEditorInspectorSide\("left"\)/);
  assert.match(page, /setEditorInspectorSide\("right"\)/);
  assert.match(page, /currentText\s*!==\s*component\.text\.trim/);
  assert.match(page, /qss-slide-ready/);
  assert.match(page, /draggable/);
  assert.match(page, /onDragStart/);
  assert.match(page, /onDrop/);
  assert.match(page, /assembly-preview-modal/);
  assert.match(page, /editor-assembly-action/);
  assert.match(page, /整套加入/);
  assert.doesNotMatch(page, /查看每一张/);
  assert.match(page, /新增一张总结页/);
  assert.match(page, /修改当前 Slides 文案/);
  assert.match(page, /不生成整页截图|不会把整页截图/);
  assert.match(page, /\(\?<!转\)换成/);
  assert.doesNotMatch(page, /生成可编辑 PPTX|下载可编辑 PPTX/);
  assert.match(styles, /--slide-aspect:\s*16 \/ 9/);
  assert.match(styles, /FZLTHProS Local/);
  assert.match(styles, /\.sidebar-brand h1[^}]*font-size:\s*14px[^}]*font-weight:\s*700[^}]*-webkit-text-stroke:\s*0\.35px/s);
  assert.match(styles, /\.sidebar-brand \.brand-qoder\s*\{[^}]*font-family:\s*var\(--brand-font\)/s);
  assert.match(styles, /\.sidebar-brand \.brand-product\s*\{[^}]*font-family:\s*var\(--body-font\)/s);
  assert.match(styles, /\.sidebar-logo\s*\{[^}]*object-fit:\s*cover;[^}]*object-position:\s*left center;/s);
  assert.match(page, /deck-clear-button/);
  assert.match(page, /一键清理/);
  assert.match(page, /rebuildAgentWorkspace/);
  assert.match(page, /setSelectedIds\(\[\]\)/);
  assert.match(page, /setMessages\(\[\]\)/);
  assert.match(page, /!messages\.some\(\(message\) => message\.role === "user"\)/);
  assert.match(page, /message assistant suggestion-message/);
  assert.match(styles, /\.suggestion-chips\s*\{[^}]*display:\s*grid/s);
  assert.match(styles, /\.library-workspace\s*\{[^}]*padding:\s*0 12px/s);
  assert.match(styles, /\.deck-footer-actions\s*\{[^}]*margin-top:\s*auto/s);
  assert.match(styles, /\.deck-cover[^}]*aspect-ratio:\s*var\(--slide-aspect\)/s);
  assert.match(styles, /\.slide-preview[^}]*aspect-ratio:\s*var\(--slide-aspect\)/s);
  assert.match(styles, /\.html-slide-preview > iframe\s*\{[^}]*width:\s*1600px\s*!important[^}]*height:\s*900px\s*!important[^}]*--slide-preview-scale/s);
  assert.match(styles, /\.selected-preview\s*\{[^}]*position:\s*relative[^}]*flex:\s*0 0 61px/s);
  assert.match(styles, /\.slide-card[^}]*contain:\s*layout paint/s);
  assert.match(styles, /\.slide-editor-modal\s*\{[^}]*position:\s*fixed[^}]*width:\s*100vw[^}]*height:\s*100dvh/s);
  assert.match(styles, /\.slide-editor-stage\s*\{[^}]*width:\s*1600px[^}]*height:\s*900px/s);
  assert.match(styles, /\.slide-editor-inspector\.is-left/);
  assert.match(styles, /\.slide-editor-inspector\.is-right/);
  assert.match(layout, /PPTX 或 HTML/);
  assert.match(packageJson, /@qoder-ai\/qoder-agent-sdk/);
  assert.doesNotMatch(packageJson, /drizzle|cloudflare|sites-vite-plugin/i);
  assert.match(runner, /indexHtmlDeck/);
  assert.match(runner, /assembleHtmlDeck/);
  assert.match(runner, /remove_slide_content/);
  assert.match(runner, /persistAgentContentRemovals/);
  assert.match(runner, /deckRuntimeMatch/);
  assert.match(runner, /createRuntimeSlideDocument/);
  assert.match(runner, /source\.\$\{sourceType\}/);
  assert.match(runner, /[^/]+\\\.html/);
  assert.match(runner, /normalizeTagGroups/);
  assert.match(runner, /shellSettings/);
  assert.match(runner, /createSdkMcpServer/);
  assert.match(runner, /convert_pptx_to_html5/);
  assert.match(runner, /verify_html5_conversion/);
  assert.match(runner, /convert_slides_to_style/);
  assert.match(runner, /add_slide/);
  assert.match(runner, /create_researched_slide/);
  assert.match(runner, /search_web/);
  assert.match(runner, /read_webpage/);
  assert.match(runner, /r\.jina\.ai/);
  assert.match(runner, /isPrivateWebHostname/);
  assert.match(runner, /requiresWebResearch/);
  assert.match(runner, /modify_slide_text/);
  assert.match(runner, /persistGeneratedSlides/);
  assert.match(runner, /slideEditorMatch/);
  assert.match(runner, /runtime:\s*false/);
  assert.match(runner, /model:\s*normalizeAgentModel\(job\.model\)/);
  assert.match(runner, /getAvailableModels\(\{ fetchStrategy: "live" \}\)/);
  assert.match(runner, /url\.pathname === "\/models"/);
  assert.match(runner, /x-slide-tags/);
  assert.match(runner, /x-deck-name/);
  assert.match(runner, /name:\s*safeFileName\(requestedDeckName/);
  assert.doesNotMatch(runner, /name:\s*safeFileName\(originalFilename/);
  assert.match(runner, /tagGroups: uploadTagGroups/);
  assert.match(runner, /\(\?<!转\)换成/);
  assert.doesNotMatch(runner, /runPptxWorker\("assemble"/);
  assert.match(worker, /PresentationFile\.importPptx/);
  assert.match(worker, /createStructuredPptxSlideHtml/);
  assert.match(worker, /screenshotFallback: false/);
  assert.match(worker, /indexVersion: 5/);
  assert.match(worker, /fs\.rm\(path\.join\(slidesDir, entry\.name\)\)/);
  assert.doesNotMatch(worker, /createImageSlideHtml|format: "png"/);
  assert.doesNotMatch(worker, /PresentationFile\.exportPptx|assembleDeck/);
  assert.match(pptxHtml5, /qss-conversion-mode/);
  assert.match(pptxHtml5, /structured-html5/);
  assert.match(pptxHtml5, /qss-screenshot-fallback/);
  assert.match(qoderStyle, /#20e46b/i);
  assert.match(qoderStyle, /qss-style-preset/);
  assert.doesNotMatch(qoderStyle, /SOURCE VISUAL · PRESERVED|Recomposed as semantic HTML5|rebuilt as a native HTML5/i);
  assert.match(htmlSlides, /qss-overview-search/);
  assert.match(htmlSlides, /ArrowRight/);
  assert.match(htmlSlides, /extractRuntimeSlideMetadata/);
  assert.match(htmlSlides, /runtime-standalone-html5/);
  assert.match(htmlSlides, /showPageNumber/);
  assert.match(htmlSlides, /showOverviewButton/);
  assert.match(htmlSlides, /data-qss-source-chrome/);
  assert.match(htmlSlides, /speaker note/);
  assert.match(htmlSlides, /lastIndexOf\("<\/body"\)/);
  assert.match(htmlSlides, /insertPlanAdditions/);
  assert.match(qoderStyle, /data-qss-generated-research/);
  assert.match(qoderStyle, /SOURCES · VERIFIED ON WEB/);
  assert.match(htmlSlides, /applyEditorPatches/);
  assert.match(htmlSlides, /qss-slide-ready/);
  assert.match(htmlSlides, /Overview 始终支持搜索|搜索标题、正文或标签/);
  assert.match(localDev, /runner\/server\.mjs/);
  assert.match(gitignore, /\/\.slide-studio\//);
  assert.match(gitignore, /\/release\//);
  assert.match(electronMain, /\.\(\?:pptx\|html\?\)/);
  assert.match(electronMain, /PPTX 转 HTML/);
  assert.match(builderConfig, /\["pptx", "html", "htm"\]/);
  assert.match(desktopBuilder, /electron-builder/);

  await access(new URL("../build/icon.png", import.meta.url));
  await access(new URL("../public/slide-studio-icon.png", import.meta.url));
  await assert.rejects(access(new URL("../.openai/hosting.json", import.meta.url)));
});

test("indexes HTML slides and assembles a configurable searchable player", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "qoder-html-slides-"));
  try {
    const libraryRoot = path.join(root, "library");
    const deckDir = path.join(libraryRoot, "html-demo");
    const sourcePath = path.join(deckDir, "source.html");
    await mkdir(deckDir, { recursive: true });
    await writeFile(sourcePath, await readFile(new URL("./fixtures/import-demo.html", import.meta.url)));

    const indexed = await indexHtmlDeck({
      deckId: "html-demo",
      name: "HTML Demo",
      originalFilename: "demo.html",
      sourcePath,
      outputDir: deckDir,
      sizeBytes: 240,
      createdAt: "2026-08-16T00:00:00.000Z",
      tagGroups: { industry: ["制造"], scenario: ["产品介绍"], audience: ["CTO"] },
    });
    assert.equal(indexed.slideCount, 2);
    assert.equal(indexed.sourceType, "html");
    assert.deepEqual(H5_RENDER_VIEWPORT, { width: 1600, height: 900, aspectRatio: 16 / 9, label: "16:9" });
    assert.equal(indexed.slides[0].width, 1600);
    assert.equal(indexed.slides[0].height, 900);
    assert.equal(indexed.slides[0].aspectRatio, 16 / 9);
    assert.deepEqual(indexed.conversion.renderViewport, H5_RENDER_VIEWPORT);
    assert.deepEqual(indexed.slides[0].tagGroups, { industry: ["制造"], scenario: ["产品介绍"], audience: ["CTO"] });
    assert.match(indexed.slides[1].tags.join(" "), /制造.*产品介绍.*CTO/);
    assert.match(indexed.slides[0].title, /制造业数字化方案/);
    const importedSlide = await readFile(path.join(deckDir, "slides", "slide-1.html"), "utf8");
    assert.match(importedSlide, /为 CTO/);
    assert.match(importedSlide, /name="qss-render-aspect" content="16:9"/);
    assert.match(importedSlide, /width:1600px!important/);
    assert.match(importedSlide, /height:900px!important/);
    assert.match(importedSlide, /data-qss-fit-16x9/);
    assert.match(importedSlide, /data-qss-source-chrome/);

    indexed.slides[0].deck = indexed.name;
    indexed.slides[1].deck = indexed.name;
    indexed.slides[0].tagGroups = { industry: ["制造"], scenario: ["产品介绍"], audience: ["CTO"] };
    const outputDir = path.join(root, "result");
    const outputPath = path.join(outputDir, "demo.html");
    const assembly = await assembleHtmlDeck({
      selection: indexed.slides,
      plan: {
        order: indexed.slides.map((slide) => slide.id),
        replacements: [{
          slideId: indexed.slides[0].id,
          from: "制造业数字化方案",
          to: "制造业智能升级方案",
          reason: "验证 Agent 精确修改文案",
        }],
        additions: [{
          afterSlideId: indexed.slides[0].id,
          title: "Agent 新增总结",
          body: ["关键结论一", "关键结论二"],
          category: "内容",
        }],
      },
      libraryRoot,
      deckName: "Demo HTML Slides",
      shellSettings: {
        showNavigation: true,
        showPageNumber: false,
        showOverviewButton: false,
        showProgress: true,
        branding: { mode: "custom", text: "Acme Studio" },
      },
      stylePreset: "qoder-default",
      outputDir,
      outputPath,
    });
    assert.equal(assembly.slideCount, 3);
    assert.equal(assembly.addedSlides, 1);
    assert.equal(assembly.appliedEdits.length, 1);
    assert.deepEqual(assembly.orderedSlideIds, [indexed.slides[0].id, "agent-addition-1", indexed.slides[1].id]);
    assert.equal(assembly.shellSettings.showPageNumber, false);
    assert.equal(assembly.stylePreset, "qoder-default");
    const styledPreview = await readFile(path.join(outputDir, "previews", "slide-1.html"), "utf8");
    assert.match(styledPreview, /qss-style-preset" content="qoder-default/);
    assert.match(styledPreview, /制造业智能升级方案/);
    assert.doesNotMatch(styledPreview, /制造业数字化方案/);
    const generatedPreview = await readFile(path.join(outputDir, "previews", "slide-2.html"), "utf8");
    assert.match(generatedPreview, /Agent 新增总结/);
    assert.match(generatedPreview, /关键结论一/);
    const output = await readFile(outputPath, "utf8");
    assert.match(output, /Qoder Slides Studio HTML Shell/);
    assert.match(output, /name="qss-deck-mode" content="qoder-native"/);
    assert.match(output, /id="qss-deck"/);
    assert.match(output, /class="slide qoder-hero/);
    assert.match(output, /class="slide qoder-content/);
    assert.match(output, /class="slide qoder-closing/);
    assert.doesNotMatch(output, /<iframe/);
    assert.doesNotMatch(output, /documentBase64/);
    assert.match(output, /function goTo/);
    assert.match(output, /name="qss-shell" content="qoder-agentic-v2"/);
    assert.match(output, /id="qss-slide-manifest"/);
    assert.equal(extractQoderShellSlides(output).length, 3);
    assert.doesNotMatch(output, /function fitFrame|RUNTIME HTML/);
    assert.match(output, /qss-overview-search/);
    assert.match(output, /qss-counter is-hidden/);
    assert.match(output, /qss-overview-button is-hidden/);
    assert.match(output, /qss-branding/);
    assert.match(output, /aria-label="Qoder"/);
    assert.match(output, /data:image\/png;base64,/);
    assert.match(output, /\.qss-branding\{[^}]*width:138px;height:36px/s);
    assert.doesNotMatch(output.replace(/<meta name="generator"[^>]*>/, ""), /Acme Studio|Qoder Slides Studio/);
    assert.deepEqual(assembly.shellSettings.branding, { mode: "qoder", text: "Qoder" });
    assert.doesNotMatch(output, /\.qss-counter\{[^}]*border:/s);
    assert.match(output, /制造/);
    assert.match(output, /产品介绍/);
    assert.match(output, /CTO/);
    assert.match(output, /Agent 新增总结/);
    assert.doesNotMatch(output, /\.pptx/);

    const inheritedOutputDir = path.join(root, "inherited-result");
    await assembleHtmlDeck({
      selection: indexed.slides,
      plan: {
        order: indexed.slides.map((slide) => slide.id),
        replacements: [],
        additions: [{ afterSlideId: indexed.slides[0].id, title: "同风格新增页", body: ["沿用原 Deck 的样式资源"] }],
      },
      libraryRoot,
      deckName: "Inherited Style Slides",
      shellSettings: {},
      stylePreset: "preserve",
      outputDir: inheritedOutputDir,
      outputPath: path.join(inheritedOutputDir, "inherited.html"),
    });
    const inheritedPreview = await readFile(path.join(inheritedOutputDir, "previews", "slide-2.html"), "utf8");
    assert.match(inheritedPreview, /data-qss-generated-inherited/);
    assert.match(inheritedPreview, /沿用原 Deck 的样式资源/);
    assert.match(inheritedPreview, /name="qss-render-aspect" content="16:9"/);
    assert.match(inheritedPreview, /width:1600px!important/);
    assert.match(inheritedPreview, /height:900px!important/);
    assert.match(inheritedPreview, /data-qss-fit-16x9/);

    const researchOutputDir = path.join(root, "research-result");
    const researchAssembly = await assembleHtmlDeck({
      selection: indexed.slides,
      plan: {
        order: indexed.slides.map((slide) => slide.id),
        replacements: [],
        additions: [{
          afterSlideId: indexed.slides[0].id,
          title: "Qoder 企业实践",
          body: ["从真实案例中提炼可复用的方法"],
          researchDesign: {
            eyebrow: "CASE STUDY",
            subtitle: "读取目标文章并对照同类案例后生成的信息结构。",
            highlights: [
              { label: "01", title: "目标明确", description: "从业务问题出发组织页面叙事。" },
              { label: "02", title: "证据可追溯", description: "把实际读取的参考页面保留为来源。" },
            ],
            metrics: [{ value: "3×", label: "交叉参考页面" }],
            quote: "研究结果应转化为视觉层级，而不是堆砌原文。",
            sourceUrls: ["https://qoder.com/blog/qoder-case-experts", "https://qoder.com/blog/qoder-case-hisense"],
            visualDirection: "case-study",
          },
        }],
      },
      libraryRoot,
      deckName: "Researched HTML Slides",
      shellSettings: {},
      stylePreset: "preserve",
      outputDir: researchOutputDir,
      outputPath: path.join(researchOutputDir, "researched.html"),
    });
    assert.deepEqual(researchAssembly.researchSources, ["https://qoder.com/blog/qoder-case-experts", "https://qoder.com/blog/qoder-case-hisense"]);
    const researchPreview = await readFile(path.join(researchOutputDir, "previews", "slide-2.html"), "utf8");
    assert.match(researchPreview, /data-qss-generated-research/);
    assert.match(researchPreview, /Qoder 企业实践/);
    assert.match(researchPreview, /目标明确/);
    assert.match(researchPreview, /qoder\.com/);
    assert.match(researchPreview, /qoder-research-metrics/);
    assert.match(researchPreview, /SOURCES · VERIFIED ON WEB/);
    assert.match(researchPreview, /Sulphur Point/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stores visual editor patches as native HTML behavior", () => {
  const patches = normalizeEditorPatches([{
    sourceText: "Original title",
    occurrence: 0,
    text: "Edited title",
    x: 12.5,
    y: 18,
    width: 60,
    height: 12,
    fontSize: 54,
  }, {
    sourceText: "Body",
    occurrence: 0,
    text: "New body",
    x: null,
    y: null,
  }]);
  assert.equal(patches[1].x, null);
  assert.equal(patches[1].y, null);
  const html = applyEditorPatches("<!doctype html><html><body><h1>Original title</h1><p>Body</p></body></html>", patches);
  assert.match(html, /data-qss-editor-patches/);
  assert.match(html, /Edited title/);
  assert.match(html, /fontSize/);
  assert.match(html, /qssEditorOriginalTranslate/);
  assert.match(html, /getBoundingClientRect/);
  assert.doesNotMatch(html, /position:"fixed"/);
  assert.doesNotMatch(html, /transform:"none"/);
  assert.ok(html.indexOf("data-qss-editor-patches") < html.lastIndexOf("</body>"));
});

test("renders JavaScript decks into unique standalone slides and reimports the Qoder shell", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "qoder-runtime-slides-"));
  try {
    const libraryRoot = path.join(root, "library");
    const deckDir = path.join(libraryRoot, "runtime-demo");
    const sourcePath = path.join(deckDir, "source.html");
    const sourceHtml = await readFile(new URL("./fixtures/runtime-deck.html", import.meta.url), "utf8");
    await mkdir(deckDir, { recursive: true });
    await writeFile(sourcePath, sourceHtml);

    assert.deepEqual(extractRuntimeSlideMetadata(sourceHtml).map((slide) => slide.title), [
      "Runtime Cover",
      "Runtime Product",
      "Runtime Closing",
    ]);
    const targetedRuntimeSlide = createRuntimeSlideDocument(sourceHtml, 2);
    assert.match(targetedRuntimeSlide, /const target=Math\.max\(0,Math\.min\(499,Number\(2\)/);
    assert.match(targetedRuntimeSlide, /const appendixControl=/);
    assert.match(targetedRuntimeSlide, /appendix\|附录/);
    assert.match(targetedRuntimeSlide, /const stateSignature=/);

    const indexed = await indexHtmlDeck({
      deckId: "runtime-demo",
      name: "Runtime Demo",
      originalFilename: "runtime-demo.html",
      sourcePath,
      outputDir: deckDir,
      sizeBytes: Buffer.byteLength(sourceHtml),
      createdAt: "2026-08-16T00:00:00.000Z",
      renderRuntimeSlides: async ({ slides }) => slides.map((slide, index) => ({
        title: slide.title,
        signature: `slide-${index + 1}-${slide.title}`,
        controlCount: 0,
        document: `<!doctype html><html><head><meta name="qss-slide-storage" content="standalone-html5"><meta name="qss-render-aspect" content="16:9"><title>${slide.title}</title></head><body data-page="${index + 1}"><main><h1>${slide.title}</h1><p>Standalone page ${index + 1}</p></main></body></html>`,
      })),
    });
    assert.equal(indexed.indexVersion, 14);
    assert.equal(indexed.formatVersion, 3);
    assert.equal(indexed.slideCount, 3);
    assert.equal(indexed.conversion.mode, "runtime-standalone-html5");
    assert.equal(indexed.conversion.standaloneSlides, true);
    assert.equal(indexed.slides.every((slide, index) => slide.runtime?.mode === "keyboard" && slide.runtime.index === index), true);
    assert.equal(indexed.slides[2].category, "收尾");
    const runtimePreview = await readFile(path.join(deckDir, "slides", "slide-2.html"), "utf8");
    assert.match(runtimePreview, /data-page="2"/);
    assert.match(runtimePreview, /Runtime Product/);
    assert.match(runtimePreview, /name="qss-render-aspect" content="16:9"/);
    assert.doesNotMatch(runtimePreview, /runtime\.html\?qss-slide|data-qss-runtime-navigation|presentation-controls|overview-toggle|fullscreen-button|notes-toggle/);
    assert.notEqual(
      await readFile(path.join(deckDir, "slides", "slide-1.html"), "utf8"),
      await readFile(path.join(deckDir, "slides", "slide-3.html"), "utf8"),
    );
    assert.match(createRuntimeSlideDocument(sourceHtml, 2), /data-qss-source-chrome/);
    assert.match(createRuntimeSlideDocument(sourceHtml, 2), /data-qss-runtime-navigation/);
    assert.ok(
      createRuntimeSlideDocument(sourceHtml, 2).lastIndexOf("data-qss-runtime-navigation")
        > createRuntimeSlideDocument(sourceHtml, 2).indexOf("embeddedMarkupExample"),
      "runtime navigation must be injected before the real final body close",
    );

    for (const slide of indexed.slides) slide.deck = indexed.name;
    const outputDir = path.join(root, "result");
    const outputPath = path.join(outputDir, "runtime.html");
    const assembly = await assembleHtmlDeck({
      selection: indexed.slides,
      plan: { order: indexed.slides.map((slide) => slide.id), replacements: [] },
      libraryRoot,
      deckName: "Runtime HTML Slides",
      shellSettings: {},
      stylePreset: "preserve",
      outputDir,
      outputPath,
    });
    assert.equal(assembly.slideCount, 3);
    const output = await readFile(outputPath, "utf8");
    assert.match(output, /name="qss-shell" content="qoder-agentic-v2"/);
    assert.match(output, /id="qss-slide-manifest"/);
    assert.match(output, /\.qss-stage\{[^}]*left:50%;top:50%;width:1600px;height:900px/s);
    assert.match(output, /--qss-scale:1/);
    assert.match(output, /function fitShell\(\)/);
    assert.match(output, /shell\.clientWidth\/1600/);
    assert.match(output, /id="qss-frame-a"/);
    assert.match(output, /id="qss-frame-d"/);
    assert.match(output, /const frameStates=new Map/);
    assert.match(output, /function schedulePreload/);
    assert.match(output, /function commitFrame/);
    assert.match(output, /\.qss-overview-preview iframe\{[^}]*width:1600px;height:900px/s);
    assert.equal(extractQoderShellSlides(output).length, 3);
    assert.match(output, /sharedRuntimeResources/);
    assert.match(output, /runtimeSourceKey/);
    assert.match(output, /runtimeHeadBase64/);
    assert.match(output, /runtimeBodyBase64/);
    assert.equal((output.match(/"sharedRuntimeResources"/g) ?? []).length, 1);
    const outputManifest = JSON.parse(output.match(/<script id="qss-slide-manifest" type="application\/json">([^]*?)<\/script>/)[1]);
    assert.equal(outputManifest.runtimeEncoding, "utf8");
    assert.deepEqual(Object.values(outputManifest.sharedRuntimeResources), [sourceHtml]);
    assert.match(output, /Runtime Cover/);
    assert.match(output, /Runtime Closing/);
    const secondPreview = await readFile(path.join(outputDir, "previews", "slide-2.html"), "utf8");
    assert.match(secondPreview, /runtime-source-1\.html\?qss-slide=1/);
    const sharedRuntimePreview = await readFile(path.join(outputDir, "previews", "runtime-source-1.html"), "utf8");
    assert.match(sharedRuntimePreview, /Runtime Product/);
    assert.match(sharedRuntimePreview, /data-qss-runtime-navigation/);

    const reimportDir = path.join(libraryRoot, "reimported");
    await mkdir(reimportDir, { recursive: true });
    const reimportSource = path.join(reimportDir, "source.html");
    await writeFile(reimportSource, output);
    const reimported = await indexHtmlDeck({
      deckId: "reimported",
      name: "Reimported Qoder Shell",
      originalFilename: "runtime.html",
      sourcePath: reimportSource,
      outputDir: reimportDir,
      sizeBytes: Buffer.byteLength(output),
      createdAt: "2026-08-16T00:00:00.000Z",
    });
    assert.equal(reimported.conversion.mode, "qoder-shell-standalone");
    assert.deepEqual(reimported.slides.map((slide) => slide.title), ["Runtime Cover", "Runtime Product", "Runtime Closing"]);
    assert.equal(reimported.slides.every((slide) => slide.runtime?.mode === "embedded"), true);

    const editedOutputDir = path.join(root, "edited-runtime-result");
    const editedAssembly = await assembleHtmlDeck({
      selection: [indexed.slides[1]],
      plan: {
        order: [indexed.slides[1].id],
        replacements: [{
          slideId: indexed.slides[1].id,
          from: "Runtime Product",
          to: "Runtime Product Updated",
        }],
      },
      libraryRoot,
      deckName: "Edited Runtime HTML Slides",
      shellSettings: {},
      stylePreset: "preserve",
      outputDir: editedOutputDir,
      outputPath: path.join(editedOutputDir, "edited-runtime.html"),
    });
    assert.equal(editedAssembly.appliedEdits.length, 1);
    const editedRuntimeSource = await readFile(path.join(editedOutputDir, "previews", "runtime-source-1.html"), "utf8");
    assert.match(editedRuntimeSource, /Runtime Product Updated/);
    assert.match(editedRuntimeSource, /data-qss-runtime-navigation/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("renders PPTX layout data as structured HTML5 without a full-slide screenshot", () => {
  const html = createStructuredPptxSlideHtml({
    title: "结构化转换",
    text: "可搜索的标题与正文",
    layout: {
      schema: "openai.presentation.layout/v4",
      slide: {
        frame: { left: 0, top: 0, width: 1600, height: 900 },
        backgroundColor: "#050605",
      },
      theme: { colors: { dk1: "#050605", lt1: "#f8f8f4", accent1: "#20e46b" } },
      elements: [
        {
          kind: "shape",
          id: "title",
          name: "title",
          bbox: [90, 110, 900, 120],
          geometry: "rect",
          text: "结构化转换",
          paragraphs: [{
            text: "结构化转换",
            resolvedTextStyle: { fontSize: 64, color: "#f8f8f4", bold: true },
            runs: [{ text: "结构化转换", fontSize: 64, color: "#f8f8f4", bold: true }],
          }],
        },
        {
          kind: "shape",
          id: "accent",
          bbox: [90, 260, 420, 4],
          geometry: "rect",
          fillColor: "accent1",
        },
      ],
    },
  });
  const verification = verifyStructuredPptxHtml(html);
  assert.equal(verification.ok, true);
  assert.equal(verification.elementCount, 2);
  assert.match(html, /data-qss-element="shape"/);
  assert.match(html, />结构化转换<\/span>/);
  assert.doesNotMatch(html, /qss-full-slide-screenshot|data-qss-raster-slide/);
});

test("recomposes semantic slide content into the Qoder default visual system", () => {
  const html = createQoderStyledSlideHtml({
    title: "把复杂交付变成可复用系统",
    text: "统一上下文\n持续验证\n可治理执行",
    document: "<section><h1>把复杂交付变成可复用系统</h1><p>统一上下文</p><p>持续验证</p><p>可治理执行</p></section>",
    category: "内容",
    slideNumber: 2,
    totalSlides: 5,
  });
  assert.match(html, /qss-style-preset" content="qoder-default/);
  assert.match(html, /--green:#20e46b/i);
  assert.match(html, /qoder-grid cols-3/);
  assert.match(html, /qoder-card reveal/);
  assert.match(html, /Sulphur Point/);
  assert.match(html, /统一上下文/);
  assert.match(html, /持续验证/);

  const cover = createQoderStyledSlideHtml({
    title: "AI That Does the Work",
    text: "One platform. Every agent, every team.\n2026 | Qoder",
    document: "<section><h1>AI That Does the Work</h1><p>One platform. Every agent, every team.</p><p>2026 | Qoder</p></section>",
    category: "封面",
    slideNumber: 1,
    totalSlides: 3,
  });
  assert.match(cover, /2026 \| Qoder/);
});

test("strips oversized embedded fonts while keeping small brand fonts", () => {
  const smallFont = `@font-face{font-family:Tiny;src:url(data:font/ttf;base64,${"A".repeat(2_000)})}`;
  const hugeFont = `@font-face{font-family:HugeCJK;src:url(data:font/ttf;base64,${"B".repeat(400_000)})}`;
  const html = `<html><head><style>${smallFont}${hugeFont}</style></head><body><p>正文</p></body></html>`;
  const slimmed = stripHeavyEmbeddedFonts(html);
  assert.equal(slimmed.faces, 1);
  assert.ok(slimmed.savedBytes > 300_000);
  assert.match(slimmed.document, /Tiny/);
  assert.doesNotMatch(slimmed.document, /HugeCJK/);
  assert.match(slimmed.document, /正文/);
});

test("removes a labeled block or falls back to runtime removal", () => {
  const doc = [
    "<html><head><title>t</title></head><body>",
    "<section><h1>标题</h1>",
    '<div class="sources"><span>SOURCES · VERIFIED ON WEB</span><a href="https://qoder.com">qoder.com</a></div>',
    "<p>保留的正文</p><p>要删除的整行</p>",
    "</body></html>",
  ].join("");
  const slide = { id: "s1", text: "标题\n保留的正文\n要删除的整行\n动态渲染的文字" };
  const removed = applyHtmlRemovals(doc, slide, [
    { slideId: "s1", target: "SOURCES · VERIFIED ON WEB" },
    { slideId: "s1", target: "要删除的整行" },
    { slideId: "s1", target: "动态渲染的文字" },
    { slideId: "s1", target: "不存在的内容" },
  ]);
  assert.equal(removed.applied.filter((item) => item.mode === "static").length, 2);
  assert.equal(removed.applied.filter((item) => item.mode === "runtime").length, 1);
  assert.equal(removed.skipped.length, 1);
  assert.doesNotMatch(removed.document, /SOURCES · VERIFIED ON WEB|qoder\.com|要删除的整行/);
  assert.match(removed.document, /保留的正文/);
  assert.match(removed.document, /data-qss-agent-content-removal/);
  assert.match(removed.document, /标题/);
});
