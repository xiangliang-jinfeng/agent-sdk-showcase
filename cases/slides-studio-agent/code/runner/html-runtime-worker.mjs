import { app, BrowserWindow, session } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const inputPath = process.argv.find((argument) => /runtime-split-input\.json$/i.test(argument)) ?? process.argv[1];
if (!inputPath) throw new Error("HTML runtime worker input is required.");

const input = JSON.parse(await readFile(inputPath, "utf8"));
const width = Math.max(320, Math.min(4096, Number(input.width) || 1600));
const height = Math.max(180, Math.min(4096, Number(input.height) || 900));
const slideMetadata = Array.isArray(input.slides) ? input.slides.slice(0, 500) : [];
const resultPath = path.resolve(input.resultPath);
const outputDir = path.resolve(input.outputDir);
const sourcePath = path.resolve(input.sourcePath);

app.setName("Qoder Slide Extractor");
app.disableHardwareAcceleration();
process.stderr.write(`HTML split worker booting: ${sourcePath}\n`);

function wait(delay) {
  return new Promise((resolve) => setTimeout(resolve, delay));
}

async function pageState(webContents) {
  return webContents.executeJavaScript(`(()=>{
    const visible=element=>{if(!element)return false;const style=getComputedStyle(element);const rect=element.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity||1)>0&&rect.width>1&&rect.height>1};
    const regions=[...document.querySelectorAll('[aria-label]')].filter(element=>/^(?:slide|appendix slide)\\s+\\d+/i.test(element.getAttribute("aria-label")||"")&&visible(element));
    const region=regions.sort((left,right)=>{const a=left.getBoundingClientRect(),b=right.getBoundingClientRect();return b.width*b.height-a.width*a.height})[0];
    const heading=[...document.querySelectorAll('main h1,main h2,main h3,[data-slide] h1,[data-slide] h2,h1,h2')].find(visible);
    const label=region?.getAttribute("aria-label")||"";
    const title=heading?.textContent?.trim()||"";
    return {label,title,signature:label||title?[label,title].join("|"):""};
  })()`, true);
}

async function waitForStateChange(webContents, before, timeoutMs = 1_200) {
  const deadline = Date.now() + timeoutMs;
  let current = await pageState(webContents);
  while (Date.now() < deadline) {
    if (current.signature && current.signature !== before.signature) return current;
    await wait(34);
    current = await pageState(webContents);
  }
  return current;
}

async function dispatchKey(webContents, key) {
  await webContents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent("keydown",{key:${JSON.stringify(key)},code:${JSON.stringify(key)},bubbles:true,cancelable:true}))`, true);
}

async function clickAppendixControl(webContents) {
  return webContents.executeJavaScript(`(()=>{
    const visible=element=>{if(!element)return false;const style=getComputedStyle(element);const rect=element.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity||1)>0&&rect.width>1&&rect.height>1};
    const control=[...document.querySelectorAll('button,a,[role="button"]')].find(element=>{if(!visible(element))return false;const label=[element.getAttribute("aria-label"),element.getAttribute("title"),element.textContent].filter(Boolean).join(" ");return /appendix|附录/i.test(label)&&!/close|关闭|back|返回/i.test(label)});
    if(!control)return false;control.click();return true;
  })()`, true);
}

function normalizedTitle(value) {
  return String(value ?? "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function stateMatchesSlide(state, slide) {
  const expected = normalizedTitle(slide?.title);
  if (!expected) return Boolean(state?.signature);
  const actual = normalizedTitle(`${state?.label ?? ""} ${state?.title ?? ""}`);
  return actual.includes(expected) || expected.includes(actual);
}

function captureStandaloneSource() {
  const viewportWidth = 1600;
  const viewportHeight = 900;
  const visible = (element) => {
    if (!element) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== "none"
      && style.visibility !== "hidden"
      && Number(style.opacity || 1) > 0
      && rect.width > 1
      && rect.height > 1;
  };
  const area = (element) => {
    const rect = element.getBoundingClientRect();
    return Math.max(0, rect.width) * Math.max(0, rect.height);
  };
  const labeled = [...document.querySelectorAll("[aria-label]")]
    .filter((element) => /^(?:slide|appendix slide)\s+\d+/i.test(element.getAttribute("aria-label") || "") && visible(element));
  const structural = [...document.querySelectorAll("[data-slide],[data-qss-slide],.slide-frame,.slide-canvas,main>section,main>article,body>main,body>section,body>article")]
    .filter(visible)
    .filter((element) => area(element) >= innerWidth * innerHeight * 0.28);
  const target = [...labeled, ...structural].sort((left, right) => area(right) - area(left))[0] || document.body;
  target.setAttribute("data-qss-captured-slide-root", "");

  const originals = [...document.documentElement.querySelectorAll("*")];
  const clone = document.documentElement.cloneNode(true);
  const clones = [...clone.querySelectorAll("*")];
  for (let index = 0; index < Math.min(originals.length, clones.length); index += 1) {
    const original = originals[index];
    const copy = clones[index];
    if (copy.matches("script,noscript,template,style,link,meta,title,head,html")) continue;
    if (original === document.body) {
      copy.removeAttribute("style");
      continue;
    }
    const computed = getComputedStyle(original);
    const preservedProperty = /^(?:--|align-|aspect-ratio$|backdrop-filter$|background|border|bottom$|box-|clip-|color$|column-|content-visibility$|display$|filter$|flex|font|gap$|grid|height$|inset|justify-|left$|letter-spacing$|line-height$|margin|max-|min-|object-|opacity$|order$|overflow|padding|place-|position$|right$|rotate$|row-gap$|scale$|text-|top$|transform|translate$|vertical-align$|visibility$|white-space$|width$|z-index$)/;
    for (const property of computed) if (preservedProperty.test(property)) {
      const value = computed.getPropertyValue(property);
      if (value) copy.style.setProperty(property, value, "important");
    }
    copy.style.setProperty("animation", "none", "important");
    copy.style.setProperty("transition", "none", "important");
    for (const attribute of [...copy.attributes]) if (/^on/i.test(attribute.name)) copy.removeAttribute(attribute.name);
    if (original instanceof HTMLInputElement || original instanceof HTMLTextAreaElement) copy.setAttribute("value", original.value);
  }

  const originalCanvases = [...document.querySelectorAll("canvas")];
  const cloneCanvases = [...clone.querySelectorAll("canvas")];
  for (let index = 0; index < Math.min(originalCanvases.length, cloneCanvases.length); index += 1) {
    try {
      const image = document.createElement("img");
      image.src = originalCanvases[index].toDataURL("image/png");
      image.alt = originalCanvases[index].getAttribute("aria-label") || "";
      image.setAttribute("style", cloneCanvases[index].getAttribute("style") || "");
      image.className = cloneCanvases[index].className;
      cloneCanvases[index].replaceWith(image);
    } catch {
      // A tainted canvas remains as an inert canvas instead of failing the import.
    }
  }

  target.removeAttribute("data-qss-captured-slide-root");
  const captured = clone.querySelector("[data-qss-captured-slide-root]");
  if (captured) {
    captured.removeAttribute("data-qss-captured-slide-root");
    let branch = captured;
    while (branch.parentElement && branch.parentElement !== clone.querySelector("body")) {
      const parent = branch.parentElement;
      for (const sibling of [...parent.children]) if (sibling !== branch) sibling.remove();
      branch = parent;
    }
    const body = clone.querySelector("body");
    if (body && branch.parentElement === body) for (const sibling of [...body.children]) if (sibling !== branch) sibling.remove();
  }

  clone.querySelectorAll("script,noscript,template,link[rel='modulepreload'],link[rel='preload'][as='script']").forEach((element) => element.remove());
  const chromeSelectors = [
    'button[aria-label*="fullscreen" i]', 'button[title*="fullscreen" i]',
    'button[aria-label*="speaker note" i]', 'button[title*="speaker note" i]',
    'button[aria-label*="overview" i]', 'button[title*="overview" i]',
    'button[aria-label*="first slide" i]', 'button[title*="first slide" i]',
    ".fullscreen-button", ".overview-toggle", ".notes-toggle", ".speaker-notes",
    ".speaker-notes-panel", ".presenter-notes", ".notes-panel", ".presentation-controls",
    ".slide-controls", ".deck-controls", ".deck-progress", ".slide-progress",
    ".source-page-number", ".page-number", ".page-counter", ".slide-number",
    ".slide-counter", ".slide-count", "[data-page-number]", "[data-slide-number]",
    '[aria-label="Presentation tools"]', "[data-qss-source-chrome]", "[data-qss-runtime-navigation]",
  ];
  clone.querySelectorAll(chromeSelectors.join(",")).forEach((element) => element.remove());
  const controlPattern = /fullscreen|full screen|overview|speaker notes?|presenter notes?|presentation tools|previous slide|next slide|first slide|last slide|restart presentation|view sources?|open appendix|全屏|概览|演讲者|备注|上一页|下一页|第一页|最后一页|重新播放|查看来源|打开附录/i;
  clone.querySelectorAll("button,[role='button'],nav").forEach((element) => {
    const label = [element.getAttribute("aria-label"), element.getAttribute("title"), element.textContent].filter(Boolean).join(" ");
    if (controlPattern.test(label)) element.remove();
  });

  const head = clone.querySelector("head") || clone.insertBefore(document.createElement("head"), clone.firstChild);
  head.querySelectorAll('meta[name="viewport"],meta[name="qss-render-width"],meta[name="qss-render-height"],meta[name="qss-render-aspect"],meta[name="qss-slide-storage"],title').forEach((element) => element.remove());
  head.insertAdjacentHTML("afterbegin", `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="qss-render-width" content="${viewportWidth}"><meta name="qss-render-height" content="${viewportHeight}"><meta name="qss-render-aspect" content="16:9"><meta name="qss-slide-storage" content="standalone-html5">`);
  const liveHeading = [...document.querySelectorAll("h1,h2,h3")].find(visible)?.textContent?.trim() || "HTML Slide";
  const title = document.createElement("title");
  title.textContent = liveHeading;
  head.appendChild(title);
  const standaloneStyle = document.createElement("style");
  standaloneStyle.setAttribute("data-qss-standalone-slide", "");
  standaloneStyle.textContent = `html{position:relative;width:100%;height:100%;margin:0;overflow:hidden;background:#050605}body{position:absolute!important;left:50%!important;top:50%!important;width:${viewportWidth}px!important;min-width:${viewportWidth}px!important;max-width:${viewportWidth}px!important;height:${viewportHeight}px!important;min-height:${viewportHeight}px!important;max-height:${viewportHeight}px!important;margin:0!important;overflow:hidden!important;transform:translate(-50%,-50%) scale(1);transform-origin:center center!important}`;
  head.appendChild(standaloneStyle);
  const body = clone.querySelector("body");
  const fit = document.createElement("script");
  fit.setAttribute("data-qss-fit-16x9", "");
  fit.textContent = `(()=>{const fit=()=>{const scale=Math.min(document.documentElement.clientWidth/${viewportWidth},document.documentElement.clientHeight/${viewportHeight});document.body.style.setProperty("transform","translate(-50%,-50%) scale("+scale+")","important")};if(typeof ResizeObserver!=="undefined")new ResizeObserver(fit).observe(document.documentElement);window.addEventListener("resize",fit);fit()})()`;
  body?.appendChild(fit);
  return {
    document: `<!doctype html>\n${clone.outerHTML}`,
    title: liveHeading,
    signature: target.getAttribute("aria-label") || liveHeading,
    controlCount: clone.querySelectorAll(chromeSelectors.join(",")).length,
  };
}

async function captureStandalone(webContents) {
  return webContents.executeJavaScript(`(${captureStandaloneSource.toString()})()`, true);
}

async function run() {
  process.stderr.write("HTML split worker creating renderer.\n");
  await mkdir(outputDir, { recursive: true });
  const partition = `qss-slide-extractor-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const isolatedSession = session.fromPartition(partition, { cache: false });
  isolatedSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  isolatedSession.webRequest.onBeforeRequest((details, callback) => {
    const protocol = new URL(details.url).protocol;
    callback({ cancel: protocol === "http:" || protocol === "https:" });
  });
  const window = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    backgroundColor: "#050605",
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      javascript: true,
      nodeIntegration: false,
      partition,
      sandbox: true,
      webSecurity: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, targetUrl) => {
    if (targetUrl !== new URL(`file://${sourcePath}`).href) event.preventDefault();
  });
  await window.loadFile(sourcePath);
  process.stderr.write("HTML split worker loaded source.\n");
  await window.webContents.executeJavaScript(`(()=>{const style=document.createElement("style");style.setAttribute("data-qss-capture-motion","");style.textContent="*,*::before,*::after{animation-delay:0s!important;animation-duration:1ms!important;transition-delay:0s!important;transition-duration:1ms!important}";document.head.appendChild(style)})()`, true);
  await window.webContents.executeJavaScript("document.fonts?.ready", true).catch(() => undefined);
  await wait(420);
  await dispatchKey(window.webContents, "Home");
  await wait(120);

  const rendered = [];
  const capturedSignatures = new Set();
  let state = await pageState(window.webContents);
  for (let index = 0; index < slideMetadata.length; index += 1) {
    if (index > 0) {
      const before = state;
      await dispatchKey(window.webContents, "ArrowRight");
      state = await waitForStateChange(window.webContents, before);
      if (!state.signature || state.signature === before.signature) {
        const openedAppendix = await clickAppendixControl(window.webContents);
        if (openedAppendix) state = await waitForStateChange(window.webContents, before, 1_800);
      }
      if (!state.signature || state.signature === before.signature) {
        throw new Error(`无法从第 ${index} 页切换到第 ${index + 1} 页；已停止拆页，避免保存重复内容。`);
      }
    }
    if (!stateMatchesSlide(state, slideMetadata[index])) {
      await wait(180);
      state = await pageState(window.webContents);
    }
    if (!stateMatchesSlide(state, slideMetadata[index])) {
      const beforeAppendix = state;
      const openedAppendix = await clickAppendixControl(window.webContents);
      if (openedAppendix) state = await waitForStateChange(window.webContents, beforeAppendix, 1_800);
    }
    if (!stateMatchesSlide(state, slideMetadata[index])) {
      throw new Error(`第 ${index + 1} 页渲染内容与清单不一致；预期“${slideMetadata[index]?.title ?? ""}”，实际“${state.label || state.title}”。`);
    }
    await wait(90);
    const captured = await captureStandalone(window.webContents);
    if (!captured.signature || capturedSignatures.has(captured.signature)) {
      throw new Error(`第 ${index + 1} 页与前一页内容重复；已停止拆页，未写入错误页面。`);
    }
    capturedSignatures.add(captured.signature);
    const fileName = `slide-${index + 1}.html`;
    await writeFile(path.join(outputDir, fileName), captured.document);
    process.stderr.write(`HTML split worker captured ${index + 1}/${slideMetadata.length}.\n`);
    rendered.push({
      controlCount: captured.controlCount,
      fileName,
      index,
      signature: captured.signature || state.signature,
      title: captured.title || slideMetadata[index]?.title || `Slide ${index + 1}`,
    });
  }
  window.destroy();
  return { slides: rendered };
}

process.stderr.write("HTML split worker waiting for Electron.\n");
app.whenReady().then(async () => {
  process.stderr.write("HTML split worker Electron ready.\n");
  try {
    const result = await run();
    await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`);
    app.exit(0);
  } catch (error) {
    await writeFile(resultPath, `${JSON.stringify({ error: error instanceof Error ? error.message : String(error) }, null, 2)}\n`).catch(() => undefined);
    process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
    app.exit(1);
  }
});
