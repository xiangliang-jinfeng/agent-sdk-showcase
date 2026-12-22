import fs from "node:fs/promises";
import path from "node:path";
import { createQoderStyledSlideHtml, normalizeStylePreset, renderQoderSlideSection, QODER_SLIDE_CSS } from "./qoder-style.mjs";
import { QODER_FONT_FACE_CSS, QODER_THEME_TOKENS_CSS } from "./qoder-theme.mjs";

const QODER_BRANDING_DATA_URI = `data:image/png;base64,${await fs.readFile(new URL("../public/qoder-logo.png", import.meta.url), "base64")}`;

export const DEFAULT_SHELL_SETTINGS = Object.freeze({
  showNavigation: true,
  showPageNumber: true,
  showOverviewButton: true,
  showProgress: true,
  branding: Object.freeze({ mode: "qoder", text: "Qoder" }),
});

export const H5_RENDER_VIEWPORT = Object.freeze({
  width: 1600,
  height: 900,
  aspectRatio: 16 / 9,
  label: "16:9",
});

const GENERATED_VIEWPORT_CSS = `html{position:relative;width:100%;height:100%;margin:0;overflow:hidden;background:#050605}body{position:absolute!important;left:50%!important;top:50%!important;width:${H5_RENDER_VIEWPORT.width}px!important;min-width:${H5_RENDER_VIEWPORT.width}px!important;max-width:${H5_RENDER_VIEWPORT.width}px!important;height:${H5_RENDER_VIEWPORT.height}px!important;min-height:${H5_RENDER_VIEWPORT.height}px!important;max-height:${H5_RENDER_VIEWPORT.height}px!important;aspect-ratio:16/9;margin:0!important;overflow:hidden!important;transform:translate(-50%,-50%) scale(1)!important;transform-origin:center center!important}`;

function generatedViewportFitMarkup() {
  return `<script data-qss-fit-16x9>(()=>{const fit=()=>{const scale=Math.min(document.documentElement.clientWidth/${H5_RENDER_VIEWPORT.width},document.documentElement.clientHeight/${H5_RENDER_VIEWPORT.height});document.body.style.setProperty("transform","translate(-50%,-50%) scale("+scale+")","important")};if(typeof ResizeObserver!=="undefined")new ResizeObserver(fit).observe(document.documentElement);window.addEventListener("resize",fit);fit()})();</script>`;
}

const SOURCE_CHROME_CSS = `
button[aria-label*="fullscreen" i],
button[title*="fullscreen" i],
button[aria-label*="speaker note" i],
button[title*="speaker note" i],
button[aria-label*="overview" i],
button[title*="overview" i],
button[aria-label*="first slide" i],
button[title*="first slide" i],
.fullscreen-button,
.overview-toggle,
.notes-toggle,
.speaker-notes,
.speaker-notes-panel,
.presenter-notes,
.notes-panel,
.presentation-controls,
.slide-controls,
.deck-controls,
.deck-progress,
.slide-progress,
.source-page-number,
.page-number,
.page-counter,
.slide-number,
.slide-counter,
.slide-count,
[data-page-number],
[data-slide-number],
[aria-label="Presentation tools"] { display:none!important; visibility:hidden!important; pointer-events:none!important; }
* { scrollbar-width:none!important; -ms-overflow-style:none!important; }
*::-webkit-scrollbar { width:0!important; height:0!important; display:none!important; }
`;

function sourceChromeSuppressionMarkup() {
  return `<style data-qss-source-chrome>${SOURCE_CHROME_CSS}</style>`;
}

function suppressSourceChrome(sourceHtml) {
  return String(sourceHtml).includes("data-qss-source-chrome")
    ? sourceHtml
    : injectBeforeBodyClose(sourceHtml, sourceChromeSuppressionMarkup());
}

const HEAVY_FONT_RULE_THRESHOLD = 300_000;

export function stripHeavyEmbeddedFonts(html) {
  let faces = 0;
  let savedBytes = 0;
  const document = String(html ?? "").replace(/@font-face\s*\{[^{}]*\}/gi, (rule) => {
    if (rule.length < HEAVY_FONT_RULE_THRESHOLD || !/data:/i.test(rule)) return rule;
    faces += 1;
    savedBytes += rule.length;
    return "";
  });
  return { document, faces, savedBytes };
}

export function normalizeShellSettings(value = {}) {
  return {
    showNavigation: typeof value?.showNavigation === "boolean" ? value.showNavigation : DEFAULT_SHELL_SETTINGS.showNavigation,
    showPageNumber: typeof value?.showPageNumber === "boolean" ? value.showPageNumber : DEFAULT_SHELL_SETTINGS.showPageNumber,
    showOverviewButton: typeof value?.showOverviewButton === "boolean" ? value.showOverviewButton : DEFAULT_SHELL_SETTINGS.showOverviewButton,
    showProgress: typeof value?.showProgress === "boolean" ? value.showProgress : DEFAULT_SHELL_SETTINGS.showProgress,
    branding: { mode: "qoder", text: "Qoder" },
  };
}

export function normalizeTagGroups(value = {}) {
  const clean = (items) => [...new Set((Array.isArray(items) ? items : [])
    .filter((item) => typeof item === "string")
    .map((item) => item.trim().replace(/\s+/g, " ").slice(0, 40))
    .filter(Boolean))].slice(0, 12);
  return {
    industry: clean(value.industry),
    scenario: clean(value.scenario),
    audience: clean(value.audience),
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeEntities(value) {
  const entities = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return String(value ?? "")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([a-f0-9]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => entities[name.toLowerCase()] ?? match);
}

export function textFromHtml(value) {
  return decodeEntities(String(value ?? "")
    .replace(/<!--[^]*?-->/g, " ")
    .replace(/<(script|style|svg)\b[^>]*>[^]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|h[1-6]|li)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function firstHeading(fragment) {
  for (const tag of ["h1", "h2", "h3", "title"]) {
    const match = String(fragment).match(new RegExp(`<${tag}\\b[^>]*>([^]*?)<\\/${tag}>`, "i"));
    const text = textFromHtml(match?.[1] ?? "");
    if (text) return text.slice(0, 120);
  }
  return "";
}

function extractBalancedElements(html, tagName, openingTagFilter = () => true) {
  const openingExpression = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  const tokenExpression = new RegExp(`<\\/?${tagName}\\b[^>]*>`, "gi");
  const elements = [];
  let opening;
  let consumedUntil = -1;
  while ((opening = openingExpression.exec(html))) {
    if (opening.index < consumedUntil || !openingTagFilter(opening[0])) continue;
    tokenExpression.lastIndex = opening.index;
    let depth = 0;
    let token;
    while ((token = tokenExpression.exec(html))) {
      const closing = /^<\//.test(token[0]);
      if (closing) depth -= 1;
      else if (!/\/>$/.test(token[0])) depth += 1;
      if (depth === 0) {
        elements.push(html.slice(opening.index, tokenExpression.lastIndex));
        consumedUntil = tokenExpression.lastIndex;
        openingExpression.lastIndex = consumedUntil;
        break;
      }
    }
  }
  return elements;
}

function findBalancedJavaScriptArray(source, startIndex, maxLength = 2_000_000) {
  if (source[startIndex] !== "[") return null;
  let depth = 0;
  let quote = null;
  let escaped = false;
  const limit = Math.min(source.length, startIndex + maxLength);
  for (let index = startIndex; index < limit; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'" || character === "`") {
      quote = character;
      continue;
    }
    if (character === "[") depth += 1;
    else if (character === "]") {
      depth -= 1;
      if (depth === 0) return source.slice(startIndex, index + 1);
    }
  }
  return null;
}

function topLevelJavaScriptObjects(arraySource) {
  const objects = [];
  let squareDepth = 0;
  let braceDepth = 0;
  let objectStart = -1;
  let quote = null;
  let escaped = false;
  for (let index = 0; index < arraySource.length; index += 1) {
    const character = arraySource[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'" || character === "`") {
      quote = character;
      continue;
    }
    if (character === "[") squareDepth += 1;
    else if (character === "]") squareDepth -= 1;
    else if (character === "{" && squareDepth === 1) {
      if (braceDepth === 0) objectStart = index;
      braceDepth += 1;
    } else if (character === "}" && squareDepth === 1 && braceDepth > 0) {
      braceDepth -= 1;
      if (braceDepth === 0 && objectStart >= 0) {
        objects.push(arraySource.slice(objectStart, index + 1));
        objectStart = -1;
      }
    }
  }
  return objects;
}

function decodeJavaScriptStringLiteral(literal) {
  if (!literal || literal.length < 2) return "";
  const quote = literal[0];
  const value = literal.slice(1, -1);
  let decoded = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character !== "\\" || index === value.length - 1) {
      decoded += character;
      continue;
    }
    const escaped = value[index + 1];
    index += 1;
    if (escaped === "n") decoded += "\n";
    else if (escaped === "r") decoded += "\r";
    else if (escaped === "t") decoded += "\t";
    else if (escaped === "b") decoded += "\b";
    else if (escaped === "f") decoded += "\f";
    else if (escaped === "v") decoded += "\v";
    else if (escaped === "x" && /^[a-f0-9]{2}$/i.test(value.slice(index + 1, index + 3))) {
      decoded += String.fromCodePoint(Number.parseInt(value.slice(index + 1, index + 3), 16));
      index += 2;
    } else if (escaped === "u" && /^[a-f0-9]{4}$/i.test(value.slice(index + 1, index + 5))) {
      decoded += String.fromCodePoint(Number.parseInt(value.slice(index + 1, index + 5), 16));
      index += 4;
    } else decoded += escaped;
  }
  return quote === "`" && decoded.includes("${") ? "" : decoded;
}

function javaScriptStringProperty(objectSource, propertyName) {
  const property = new RegExp(`(?:^|[,\\{])\\s*(?:${propertyName}|["']${propertyName}["'])\\s*:\\s*`, "m").exec(objectSource);
  if (!property) return "";
  const start = property.index + property[0].length;
  const quote = objectSource[start];
  if (quote !== "\"" && quote !== "'" && quote !== "`") return "";
  let escaped = false;
  for (let index = start + 1; index < objectSource.length; index += 1) {
    const character = objectSource[index];
    if (escaped) escaped = false;
    else if (character === "\\") escaped = true;
    else if (character === quote) return decodeJavaScriptStringLiteral(objectSource.slice(start, index + 1));
  }
  return "";
}

export function extractRuntimeSlideMetadata(html) {
  const runtimeSignals = [
    /\bid=["']root["']/i,
    /\b(?:createRoot|ReactDOM\.render)\b/,
    /addEventListener\(\s*[`"']keydown[`"']/,
    /(?:slide-frame|slide-canvas|deck-progress|presentation tools)/i,
  ];
  if (runtimeSignals.filter((expression) => expression.test(html)).length < 3) return [];

  const assignment = /(?:^|[;,])\s*(?:var\s+|let\s+|const\s+)?([a-zA-Z_$][\w$]*)\s*=\s*(\[)/gm;
  const candidates = [];
  let match;
  while ((match = assignment.exec(html))) {
    const arrayStart = match.index + match[0].lastIndexOf("[");
    const arraySource = findBalancedJavaScriptArray(html, arrayStart);
    if (!arraySource) continue;
    const objects = topLevelJavaScriptObjects(arraySource);
    if (objects.length < 2 || objects.length > 500) continue;
    const records = objects.map((objectSource) => ({
      section: javaScriptStringProperty(objectSource, "section"),
      title: javaScriptStringProperty(objectSource, "title"),
      note: javaScriptStringProperty(objectSource, "note"),
    })).filter((record) => record.title);
    if (records.length < 2 || records.length / objects.length < 0.7) continue;
    const descriptiveRecords = records.filter((record) => record.section || record.note).length;
    if (descriptiveRecords / records.length < 0.5) continue;
    candidates.push({ records, score: records.length * 10 + descriptiveRecords });
    assignment.lastIndex = arrayStart + arraySource.length;
  }
  return candidates.sort((left, right) => right.score - left.score)[0]?.records ?? [];
}

function injectBeforeBodyClose(html, markup) {
  const matches = [...String(html).matchAll(/<\/body\s*>/gi)];
  const closingBody = matches.at(-1);
  return closingBody
    ? `${html.slice(0, closingBody.index)}${markup}${html.slice(closingBody.index)}`
    : `${html}${markup}`;
}

function injectBeforeHeadClose(html, markup) {
  const match = String(html).match(/<\/head\s*>/i);
  return match?.index !== undefined
    ? `${html.slice(0, match.index)}${markup}${html.slice(match.index)}`
    : `${markup}${html}`;
}

export function normalizeEditorPatches(value = []) {
  const finitePercent = (number) => number === null || number === undefined || number === ""
    ? null
    : Number.isFinite(Number(number))
      ? Math.max(-100, Math.min(200, Number(number)))
      : null;
  return (Array.isArray(value) ? value : []).flatMap((patch) => {
    const sourceText = String(patch?.sourceText ?? "").trim().replace(/\s+/g, " ").slice(0, 1000);
    const text = String(patch?.text ?? sourceText).trim().replace(/\s+/g, " ").slice(0, 1000);
    if (!sourceText || !text) return [];
    return [{
      sourceText,
      occurrence: Math.max(0, Math.min(99, Number(patch?.occurrence) || 0)),
      text,
      x: finitePercent(patch?.x),
      y: finitePercent(patch?.y),
      width: finitePercent(patch?.width),
      height: finitePercent(patch?.height),
      fontSize: Number.isFinite(Number(patch?.fontSize)) ? Math.max(6, Math.min(240, Number(patch.fontSize))) : null,
    }];
  }).slice(0, 120);
}

function editorPatchMarkup(patches) {
  const normalized = normalizeEditorPatches(patches);
  if (!normalized.length) return "";
  return `<script data-qss-editor-patches>(()=>{const patches=${jsonForInlineScript(normalized)};const clean=value=>String(value||"").trim().replace(/\\s+/g," ");const translation=element=>{const value=getComputedStyle(element).translate;if(!value||value==="none")return{x:0,y:0};const parts=value.split(/\\s+/);const x=Number.parseFloat(parts[0]||"0");const y=Number.parseFloat(parts[1]||"0");return{x:Number.isFinite(x)?x:0,y:Number.isFinite(y)?y:0}};const layout=(element,patch)=>{const viewportWidth=Math.max(1,document.documentElement.clientWidth);const viewportHeight=Math.max(1,document.documentElement.clientHeight);if(element.dataset.qssEditorOriginalTranslate===undefined)element.dataset.qssEditorOriginalTranslate=element.style.translate;element.style.translate=element.dataset.qssEditorOriginalTranslate;if(patch.fontSize!==null)element.style.fontSize=patch.fontSize+"px";const targetWidth=patch.width===null?null:viewportWidth*patch.width/100;const targetHeight=patch.height===null?null:viewportHeight*patch.height/100;let localWidth=targetWidth;let localHeight=targetHeight;for(let pass=0;pass<2&&(localWidth!==null||localHeight!==null);pass+=1){if(localWidth!==null)element.style.width=Math.max(1,localWidth)+"px";if(localHeight!==null)element.style.height=Math.max(1,localHeight)+"px";const rect=element.getBoundingClientRect();if(localWidth!==null&&targetWidth!==null&&rect.width>.01)localWidth*=targetWidth/rect.width;if(localHeight!==null&&targetHeight!==null&&rect.height>.01)localHeight*=targetHeight/rect.height}if(localWidth!==null)element.style.width=Math.max(1,localWidth)+"px";if(localHeight!==null)element.style.height=Math.max(1,localHeight)+"px";if(patch.x===null||patch.y===null)return;element.style.translate=element.dataset.qssEditorOriginalTranslate;const original=translation(element);const setOffset=(x,y)=>{element.style.translate=original.x+x+"px "+(original.y+y)+"px"};setOffset(0,0);const base=element.getBoundingClientRect();setOffset(1,0);const xProbe=element.getBoundingClientRect();setOffset(0,1);const yProbe=element.getBoundingClientRect();const ax=xProbe.left-base.left;const ay=xProbe.top-base.top;const bx=yProbe.left-base.left;const by=yProbe.top-base.top;const screenX=viewportWidth*patch.x/100-base.left;const screenY=viewportHeight*patch.y/100-base.top;const determinant=ax*by-ay*bx;const localX=Math.abs(determinant)>.0001?(screenX*by-screenY*bx)/determinant:screenX;const localY=Math.abs(determinant)>.0001?(screenY*ax-screenX*ay)/determinant:screenY;setOffset(Number.isFinite(localX)?localX:screenX,Number.isFinite(localY)?localY:screenY);element.style.zIndex="2147480000"};const apply=()=>{if(!document.body)return;const candidates=[...document.querySelectorAll('[data-qss-text],h1,h2,h3,h4,h5,h6,p,li')].filter(element=>(element.matches('[data-qss-text]')||!element.closest('[data-qss-text]'))&&!element.closest('[data-qss-source-chrome],script,style,noscript,template')&&clean(element.textContent));for(const patch of patches){const matches=candidates.filter(element=>clean(element.getAttribute("data-qss-editor-source")||element.textContent)===patch.sourceText);const element=matches[patch.occurrence]||matches[0];if(!element)continue;element.dataset.qssEditorSource=patch.sourceText;if(clean(element.textContent)!==patch.text)element.textContent=patch.text;layout(element,patch)}};let queued=false;const schedule=()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;apply()})};const start=()=>{if(!document.body){window.setTimeout(start,0);return}apply();[180,520,1100,1900].forEach(delay=>window.setTimeout(schedule,delay));window.addEventListener("resize",schedule);if(typeof MutationObserver==="undefined")return;const observer=new MutationObserver(schedule);observer.observe(document.body,{subtree:true,childList:true});window.setTimeout(()=>observer.disconnect(),12000)};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start()})();</script>`;
}

export function applyEditorPatches(document, patches) {
  const markup = editorPatchMarkup(patches);
  return markup ? injectBeforeBodyClose(String(document ?? ""), markup) : String(document ?? "");
}

function runtimeTargetingHeadMarkup() {
  return `<style data-qss-runtime-targeting>html[data-qss-targeting]{background:#050605!important}html[data-qss-targeting] body{opacity:0!important;pointer-events:none!important}body{transition:opacity 120ms ease}</style><script data-qss-runtime-targeting>document.documentElement.dataset.qssTargeting="true";</script>`;
}

function runtimeNavigationSource(targetExpression) {
  return `
(()=>{
  const target=Math.max(0,Math.min(499,Number(${targetExpression})||0));
  const send=(key)=>window.dispatchEvent(new KeyboardEvent("keydown",{key,code:key,bubbles:true,cancelable:true}));
  const visible=(element)=>{
    if(!element)return false;
    const style=getComputedStyle(element);
    const rect=element.getBoundingClientRect();
    return style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity||1)>0&&rect.width>0&&rect.height>0;
  };
  const stateSignature=()=>{
    const region=[...document.querySelectorAll('[aria-label]')].filter((element)=>{
      const label=element.getAttribute("aria-label")||"";
      return /^(?:slide|appendix slide)\\s+\\d+/i.test(label)&&visible(element);
    }).at(-1);
    const heading=[...document.querySelectorAll('main h1,main h2,main h3,[data-slide] h1,[data-slide] h2')].find(visible);
    return [region?.getAttribute("aria-label")||"",heading?.textContent?.trim()||""].join("|");
  };
  const appendixControl=()=>[...document.querySelectorAll('button,a,[role="button"]')].find((element)=>{
    if(!visible(element))return false;
    const label=[element.getAttribute("aria-label"),element.getAttribute("title"),element.textContent].filter(Boolean).join(" ");
    return /appendix|附录/i.test(label)&&!/close|关闭|back|返回/i.test(label);
  });
  const later=(callback,delay=16)=>window.setTimeout(()=>window.requestAnimationFrame(callback),delay);
  const waitForChange=(before,callback,attempt=0)=>later(()=>{
    const after=stateSignature();
    if(!before||!after||after!==before){callback(true);return}
    if(attempt<8){waitForChange(before,callback,attempt+1);return}
    callback(false);
  },attempt?18:28);
  let revealed=false;
  const reveal=()=>{
    if(revealed)return;
    revealed=true;
    delete document.documentElement.dataset.qssTargeting;
    try{parent.postMessage({type:"qss-slide-ready",target},"*")}catch{}
  };
  window.addEventListener("load",()=>{
    later(()=>{
      send("Home");
      let current=0;
      const advance=()=>{
        if(current>=target){later(reveal,20);return}
        const before=stateSignature();
        send("ArrowRight");
        waitForChange(before,(changed)=>{
          if(changed){current+=1;later(advance,8);return}
          const control=appendixControl();
          if(control){
            control.click();
            waitForChange(before,()=>{current+=1;later(advance,10)});
            return;
          }
          current+=1;
          later(advance,10);
        });
      };
      later(advance,16);
    },16);
  },{once:true});
  window.setTimeout(reveal,Math.min(5000,1500+target*82));
})();
`;
}

function runtimeNavigationMarkup(targetExpression) {
  return `<script data-qss-runtime-navigation>${runtimeNavigationSource(targetExpression)}</script>`;
}

export function createRuntimeSlideDocument(sourceHtml, slideIndex = 0, editorPatches = []) {
  const target = Math.max(0, Math.min(499, Number(slideIndex) || 0));
  const prepared = injectBeforeHeadClose(sourceHtml, runtimeTargetingHeadMarkup());
  return injectBeforeBodyClose(prepared, `${sourceChromeSuppressionMarkup()}${editorPatchMarkup(editorPatches)}${runtimeNavigationMarkup(String(target))}`);
}

function createRuntimeQueryDocument(sourceHtml) {
  const prepared = injectBeforeHeadClose(sourceHtml, runtimeTargetingHeadMarkup());
  return injectBeforeBodyClose(prepared, `${sourceChromeSuppressionMarkup()}${runtimeNavigationMarkup('new URLSearchParams(location.search).get("qss-slide")')}`);
}

function runtimeSlideFrameDocument({ title, sourceUrl }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="qss-render-width" content="${H5_RENDER_VIEWPORT.width}">
<meta name="qss-render-height" content="${H5_RENDER_VIEWPORT.height}">
<meta name="qss-render-aspect" content="${H5_RENDER_VIEWPORT.label}">
<title>${escapeHtml(title)}</title>
<style>*{box-sizing:border-box}html{width:100%;height:100%;display:grid;place-items:center;margin:0;overflow:hidden;background:#050605}body{position:relative;width:min(100vw,177.777778vh);height:min(100vh,56.25vw);aspect-ratio:16/9;margin:0;overflow:hidden;background:#050605}iframe{position:absolute;left:50%;top:50%;display:block;width:${H5_RENDER_VIEWPORT.width}px;height:${H5_RENDER_VIEWPORT.height}px;margin:0;border:0;overflow:hidden;background:#050605;transform:translate(-50%,-50%) scale(1);transform-origin:center center;pointer-events:none}</style>
</head>
<body><iframe src="${escapeHtml(sourceUrl)}" title="${escapeHtml(title)}" tabindex="-1"></iframe><script data-qss-fit-16x9>(()=>{const frame=document.querySelector("iframe");const fit=()=>{const scale=Math.min(document.body.clientWidth/${H5_RENDER_VIEWPORT.width},document.body.clientHeight/${H5_RENDER_VIEWPORT.height});frame.style.transform="translate(-50%,-50%) scale("+scale+")"};if(typeof ResizeObserver!=="undefined")new ResizeObserver(fit).observe(document.body);window.addEventListener("resize",fit);fit()})();</script></body>
</html>`;
}

function extractSlideFragments(html) {
  const markedDivs = extractBalancedElements(html, "div", (openingTag) => {
    if (/\bdata-(?:qss-)?slide(?:\s|=|>)/i.test(openingTag)) return true;
    const className = openingTag.match(/\bclass\s*=\s*["']([^"']*)["']/i)?.[1] ?? "";
    return className.split(/\s+/).some((name) => name === "slide" || name === "qss-slide");
  });
  if (markedDivs.length) return markedDivs;

  const sections = extractBalancedElements(html, "section");
  if (sections.length) return sections;

  const articles = extractBalancedElements(html, "article");
  if (articles.length) return articles;

  const body = html.match(/<body\b[^>]*>([^]*?)<\/body>/i)?.[1]?.trim();
  return [body || html];
}

function sharedHeadFromHtml(html) {
  const head = html.match(/<head\b[^>]*>([^]*?)<\/head>/i)?.[1] ?? "";
  return head
    .replace(/<title\b[^>]*>[^]*?<\/title>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<script\b[^>]*>[^]*?<\/script>/gi, "")
    .replace(/<link\b[^>]*\brel\s*=\s*["'](?:modulepreload|preload)["'][^>]*>/gi, "")
    .trim();
}

function importedSlideDocument({ fragment, sharedHead, title }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="qss-render-width" content="${H5_RENDER_VIEWPORT.width}">
<meta name="qss-render-height" content="${H5_RENDER_VIEWPORT.height}">
<meta name="qss-render-aspect" content="${H5_RENDER_VIEWPORT.label}">
<title>${escapeHtml(title)}</title>
${sharedHead}
${sourceChromeSuppressionMarkup()}
<style>
*{box-sizing:border-box}
html{position:relative;width:100%;height:100%;margin:0;overflow:hidden;background:#050605}
body{position:absolute!important;left:50%!important;top:50%!important;width:${H5_RENDER_VIEWPORT.width}px!important;min-width:${H5_RENDER_VIEWPORT.width}px!important;max-width:${H5_RENDER_VIEWPORT.width}px!important;height:${H5_RENDER_VIEWPORT.height}px!important;min-height:${H5_RENDER_VIEWPORT.height}px!important;max-height:${H5_RENDER_VIEWPORT.height}px!important;aspect-ratio:16/9;margin:0!important;overflow:hidden!important;background:#fff;transform:translate(-50%,-50%) scale(1);transform-origin:center center}
body>section,body>article,body>.slide,body>.qss-slide,[data-qss-slide]{width:100%;height:100%;box-sizing:border-box}
</style>
</head>
<body>${fragment}<script data-qss-fit-16x9>(()=>{const fit=()=>{const scale=Math.min(document.documentElement.clientWidth/${H5_RENDER_VIEWPORT.width},document.documentElement.clientHeight/${H5_RENDER_VIEWPORT.height});document.body.style.setProperty("transform","translate(-50%,-50%) scale("+scale+")","important")};if(typeof ResizeObserver!=="undefined")new ResizeObserver(fit).observe(document.documentElement);window.addEventListener("resize",fit);fit()})();</script></body>
</html>`;
}

function slideCategory(index, count) {
  if (index === 0) return "封面";
  if (index === count - 1) return "收尾";
  return "内容";
}

export function extractQoderShellSlides(sourceHtml) {
  if (!/<meta\b[^>]*\bname\s*=\s*["']qss-shell["'][^>]*\bcontent\s*=\s*["']qoder-agentic-v[12]["'][^>]*>/i.test(sourceHtml)) return [];
  const manifestSource = sourceHtml.match(/<script\b[^>]*\bid\s*=\s*["']qss-slide-manifest["'][^>]*>([^]*?)<\/script>/i)?.[1];
  if (!manifestSource) return [];
  try {
    const parsed = JSON.parse(manifestSource);
    const parsedSlides = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.slides) ? parsed.slides : [];
    const sharedHeadResources = !Array.isArray(parsed) && parsed?.sharedHeadResources && typeof parsed.sharedHeadResources === "object"
      ? parsed.sharedHeadResources
      : {};
    const sharedRuntimeResources = !Array.isArray(parsed) && parsed?.sharedRuntimeResources && typeof parsed.sharedRuntimeResources === "object"
      ? parsed.sharedRuntimeResources
      : {};
    return parsedSlides.flatMap((slide, index) => {
      const runtimeSourceBase64 = typeof slide?.runtimeSourceKey === "string" ? sharedRuntimeResources[slide.runtimeSourceKey] : null;
      const runtimeSource = typeof runtimeSourceBase64 === "string" && runtimeSourceBase64
        ? parsed?.runtimeEncoding === "utf8" ? runtimeSourceBase64 : Buffer.from(runtimeSourceBase64, "base64").toString("utf8")
        : null;
      let document = typeof slide?.documentBase64 === "string" && slide.documentBase64
        ? Buffer.from(slide.documentBase64, "base64").toString("utf8")
        : runtimeSource;
      if (!document && parsed?.deckMode === "qoder-native" && (slide?.title || slide?.text)) {
        document = createQoderStyledSlideHtml({
          title: String(slide.title ?? `Slide ${index + 1}`),
          text: String(slide.text ?? ""),
          document: "",
          category: ["封面", "内容", "收尾"].includes(slide.category) ? slide.category : slideCategory(index, parsedSlides.length),
          slideNumber: index + 1,
          totalSlides: parsedSlides.length,
        });
      }
      if (!document) return [];
      if (runtimeSource) {
        const runtimeHead = typeof slide.runtimeHeadBase64 === "string" ? Buffer.from(slide.runtimeHeadBase64, "base64").toString("utf8") : "";
        const runtimeBody = typeof slide.runtimeBodyBase64 === "string" ? Buffer.from(slide.runtimeBodyBase64, "base64").toString("utf8") : "";
        if (runtimeHead) document = injectBeforeHeadClose(document, runtimeHead);
        if (runtimeBody) document = injectBeforeBodyClose(document, runtimeBody);
      } else {
        const sharedHead = (Array.isArray(slide.sharedHeadKeys) ? slide.sharedHeadKeys : [])
          .map((key) => typeof sharedHeadResources[key] === "string" ? Buffer.from(sharedHeadResources[key], "base64").toString("utf8") : "")
          .filter(Boolean)
          .join("\n");
        if (sharedHead) document = injectBeforeHeadClose(document, sharedHead);
      }
      if (!document.trim()) return [];
      return [{
        document,
        index,
        title: String(slide.title ?? "").trim().slice(0, 180),
        text: String(slide.text ?? "").trim().slice(0, 100_000),
        tagGroups: normalizeTagGroups(slide.tagGroups),
        tags: Array.isArray(slide.tags) ? slide.tags.filter((tag) => typeof tag === "string").slice(0, 40) : [],
        ...(runtimeSource ? { runtimeSource, runtimeIndex: Math.max(0, Number(slide.runtimeIndex) || 0) } : {}),
      }];
    }).slice(0, 500);
  } catch {
    return [];
  }
}

export async function indexHtmlDeck(input) {
  const sourceHtml = await fs.readFile(input.sourcePath, "utf8");
  const shellSlides = extractQoderShellSlides(sourceHtml);
  const sharedHead = sharedHeadFromHtml(sourceHtml);
  const runtimeSlides = shellSlides.length ? [] : extractRuntimeSlideMetadata(sourceHtml).slice(0, 500);
  const fragments = shellSlides.length || runtimeSlides.length ? [] : extractSlideFragments(sourceHtml).slice(0, 500);
  const fallbackTitle = firstHeading(sourceHtml) || input.name;
  const slidesDir = path.join(input.outputDir, "slides");
  const tagGroups = normalizeTagGroups(input.tagGroups);
  const uploadTags = Object.values(tagGroups).flat();
  await fs.mkdir(slidesDir, { recursive: true });
  const renderedRuntimeSlides = runtimeSlides.length
    ? await input.renderRuntimeSlides?.({
      sourcePath: input.sourcePath,
      outputDir: input.outputDir,
      slides: runtimeSlides,
      width: H5_RENDER_VIEWPORT.width,
      height: H5_RENDER_VIEWPORT.height,
    })
    : [];
  if (runtimeSlides.length && (!Array.isArray(renderedRuntimeSlides) || renderedRuntimeSlides.length !== runtimeSlides.length)) {
    throw new Error("动态 H5 必须先拆成独立 Slide HTML；当前拆页渲染未完成。");
  }

  const slides = [];
  const shellRuntimeSources = new Map();
  const slideCount = shellSlides.length || runtimeSlides.length || fragments.length;
  for (let index = 0; index < slideCount; index += 1) {
    const shellSlide = shellSlides[index] ?? null;
    const runtimeSlide = runtimeSlides[index] ?? null;
    const renderedRuntimeSlide = renderedRuntimeSlides[index] ?? null;
    const fragment = fragments[index] ?? "";
    const slideNumber = index + 1;
    const text = shellSlide?.text || (runtimeSlide
      ? [runtimeSlide.section, runtimeSlide.title, runtimeSlide.note].filter(Boolean).join("\n").slice(0, 100_000)
      : textFromHtml(fragment).slice(0, 100_000));
    const title = shellSlide?.title
      || runtimeSlide?.title
      || renderedRuntimeSlide?.title
      || firstHeading(fragment)
      || (slideCount === 1 ? fallbackTitle : `${fallbackTitle} · ${slideNumber}`);
    const fileName = `slide-${slideNumber}.html`;
    const slidePath = path.join(slidesDir, fileName);
    if (shellSlide) await fs.writeFile(slidePath, shellSlide.document);
    else if (runtimeSlide) {
      if (typeof renderedRuntimeSlide?.document === "string") await fs.writeFile(slidePath, renderedRuntimeSlide.document);
      else await fs.access(slidePath);
    } else await fs.writeFile(slidePath, importedSlideDocument({ fragment, sharedHead, title }));
    const mergedTagGroups = shellSlide
      ? normalizeTagGroups({
        industry: [...tagGroups.industry, ...shellSlide.tagGroups.industry],
        scenario: [...tagGroups.scenario, ...shellSlide.tagGroups.scenario],
        audience: [...tagGroups.audience, ...shellSlide.tagGroups.audience],
      })
      : tagGroups;
    let runtime = null;
    if (runtimeSlide) {
      runtime = { mode: "keyboard", index };
    } else if (shellSlide?.runtimeSource) {
      let sourceFile = shellRuntimeSources.get(shellSlide.runtimeSource);
      if (!sourceFile) {
        sourceFile = `runtime-source-${shellRuntimeSources.size + 1}.html`;
        shellRuntimeSources.set(shellSlide.runtimeSource, sourceFile);
        const runtimeSourcesDir = path.join(input.outputDir, "runtime-sources");
        await fs.mkdir(runtimeSourcesDir, { recursive: true });
        await fs.writeFile(path.join(runtimeSourcesDir, sourceFile), shellSlide.runtimeSource);
      }
      runtime = { mode: "embedded", index: shellSlide.runtimeIndex, sourceFile: `runtime-sources/${sourceFile}` };
    }
    slides.push({
      id: `${input.deckId}:${slideNumber}`,
      deckId: input.deckId,
      slideNumber,
      title,
      text,
      section: `Slide ${String(slideNumber).padStart(2, "0")}`,
      category: slideCategory(index, slideCount),
      tags: [...new Set(["HTML", "Standalone HTML5", input.name, ...uploadTags, ...(shellSlide?.tags ?? [])])],
      tagGroups: mergedTagGroups,
      sourceType: "html",
      htmlUrl: `/assets/decks/${input.deckId}/slides/${fileName}`,
      imageUrl: null,
      previewType: "html",
      width: H5_RENDER_VIEWPORT.width,
      height: H5_RENDER_VIEWPORT.height,
      aspectRatio: H5_RENDER_VIEWPORT.aspectRatio,
      ...(runtime ? { runtime } : {}),
    });
  }

  return {
    indexVersion: 14,
    formatVersion: 3,
    id: input.deckId,
    name: input.name,
    originalFilename: input.originalFilename,
    sourceType: "html",
    status: "ready",
    slideCount: slides.length,
    sizeBytes: input.sizeBytes,
    createdAt: input.createdAt,
    updatedAt: new Date().toISOString(),
    conversion: {
      mode: shellSlides.length ? "qoder-shell-standalone" : runtimeSlides.length ? "runtime-standalone-html5" : "native-html5",
      screenshotFallback: false,
      standaloneSlides: true,
      renderViewport: H5_RENDER_VIEWPORT,
    },
    tagGroups,
    slides,
  };
}

function jsonForInlineScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function prepareStandaloneDocuments(slides) {
  const stylePattern = /<style\b[^>]*>[^]*?<\/style>/gi;
  const occurrences = new Map();
  for (const slide of slides) {
    if (slide.runtimeSource) continue;
    const styles = new Set(String(slide.document ?? "").match(stylePattern) ?? []);
    for (const style of styles) occurrences.set(style, (occurrences.get(style) ?? 0) + 1);
  }
  const reusableStyles = [...occurrences.entries()]
    .filter(([style, count]) => count > 1 && style.length >= 4096)
    .map(([style], index) => ({ key: `shared-style-${index + 1}`, style }));
  const keyByStyle = new Map(reusableStyles.map((entry) => [entry.style, entry.key]));
  const sharedHeadResources = Object.fromEntries(reusableStyles.map((entry) => [entry.key, Buffer.from(entry.style, "utf8").toString("base64")]));
  const runtimeSources = [...new Set(slides.map((slide) => slide.runtimeSource).filter((source) => typeof source === "string" && source))];
  const runtimeKeyBySource = new Map(runtimeSources.map((source, index) => [source, `runtime-source-${index + 1}`]));
  const sharedRuntimeResources = Object.fromEntries(runtimeSources.map((source) => [runtimeKeyBySource.get(source), source]));
  const documents = slides.map((slide) => {
    if (slide.runtimeSource) {
      return {
        document: "",
        sharedHeadKeys: [],
        runtimeSourceKey: runtimeKeyBySource.get(slide.runtimeSource),
        runtimeIndex: Math.max(0, Number(slide.runtime?.index) || 0),
        runtimeHeadBase64: Buffer.from(runtimeTargetingHeadMarkup(), "utf8").toString("base64"),
        runtimeBodyBase64: Buffer.from(`${sourceChromeSuppressionMarkup()}${editorPatchMarkup(slide.editorPatches)}${runtimeNavigationMarkup(String(Math.max(0, Number(slide.runtime?.index) || 0)))}`, "utf8").toString("base64"),
      };
    }
    const sharedHeadKeys = [];
    const document = String(slide.document ?? "").replace(stylePattern, (style) => {
      const key = keyByStyle.get(style);
      if (!key) return style;
      sharedHeadKeys.push(key);
      return "";
    });
    return { document, sharedHeadKeys };
  });
  return { documents, sharedHeadResources, sharedRuntimeResources };
}

function buildDeckShell({ title, slides, settings }) {
  const prepared = prepareStandaloneDocuments(slides);
  const manifest = slides.map((slide, index) => {
    const preparedDocument = prepared.documents[index];
    return {
      id: slide.id,
      index,
      title: slide.title,
      text: slide.text,
      deck: slide.deck,
      slideNumber: slide.slideNumber,
      tags: slide.tags,
      tagGroups: normalizeTagGroups(slide.tagGroups),
      ...(preparedDocument.runtimeSourceKey
        ? {
          runtimeSourceKey: preparedDocument.runtimeSourceKey,
          runtimeIndex: preparedDocument.runtimeIndex,
          runtimeHeadBase64: preparedDocument.runtimeHeadBase64,
          runtimeBodyBase64: preparedDocument.runtimeBodyBase64,
        }
        : {
          documentBase64: Buffer.from(preparedDocument.document, "utf8").toString("base64"),
          sharedHeadKeys: preparedDocument.sharedHeadKeys,
        }),
    };
  });
  const standaloneImportManifest = {
    version: 4,
    runtimeEncoding: "utf8",
    sharedHeadResources: prepared.sharedHeadResources,
    sharedRuntimeResources: prepared.sharedRuntimeResources,
    slides: manifest,
  };
  const controlsClass = settings.showNavigation ? "" : " is-hidden";
  const counterClass = settings.showPageNumber ? "" : " is-hidden";
  const overviewClass = settings.showOverviewButton ? "" : " is-hidden";
  const progressClass = settings.showProgress ? "" : " is-hidden";
  const brandingMarkup = `<span class="qss-branding" aria-label="Qoder"><img src="${QODER_BRANDING_DATA_URI}" alt="" aria-hidden="true"></span>`;
  const totalLabel = String(slides.length).padStart(2, "0");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="generator" content="Qoder Slides Studio HTML Shell">
<meta name="qss-shell" content="qoder-agentic-v2">
<meta name="qss-render-width" content="${H5_RENDER_VIEWPORT.width}">
<meta name="qss-render-height" content="${H5_RENDER_VIEWPORT.height}">
<meta name="qss-render-aspect" content="${H5_RENDER_VIEWPORT.label}">
<title>${escapeHtml(title)}</title>
<style data-qss-fonts>${QODER_FONT_FACE_CSS}</style>
<style>
:root{color-scheme:dark;${QODER_THEME_TOKENS_CSS};--qss-scale:1}
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden;background:var(--ink);font-family:var(--font-body);color:var(--white)}
button,input{font:inherit}button{cursor:pointer}
.qss-app{position:relative;width:100%;height:100%;overflow:hidden;background:var(--ink)}
.qss-stage{position:absolute;left:50%;top:50%;width:${H5_RENDER_VIEWPORT.width}px;height:${H5_RENDER_VIEWPORT.height}px;transform:translate(-50%,-50%) scale(var(--qss-scale));transform-origin:center center}
.qss-frame{position:absolute;z-index:1;left:0;top:0;width:${H5_RENDER_VIEWPORT.width}px;height:${H5_RENDER_VIEWPORT.height}px;border:0;background:var(--ink);opacity:0;visibility:hidden}
.qss-frame.is-active{z-index:2;opacity:1;visibility:visible}
.qss-frame.is-active.qss-in-next{animation:qss-slide-in-next var(--dur-reveal) var(--ease-deck) both}
.qss-frame.is-active.qss-in-prev{animation:qss-slide-in-prev var(--dur-reveal) var(--ease-deck) both}
@keyframes qss-slide-in-next{0%{opacity:0;filter:blur(7px);transform:translateX(3.5%) scale(.992)}to{opacity:1;filter:none;transform:none}}
@keyframes qss-slide-in-prev{0%{opacity:0;filter:blur(7px);transform:translateX(-3.5%) scale(.992)}to{opacity:1;filter:none;transform:none}}
.qss-header{position:absolute;z-index:50;top:0;left:0;right:0;height:72px;display:grid;grid-template-columns:1fr auto;align-items:center;gap:24px;padding:0 34px;color:var(--white);pointer-events:none;background:transparent;filter:drop-shadow(0 1px 10px rgba(0,0,0,.55))}
.qss-header button{pointer-events:auto}
.qss-logo-button{display:inline-flex;width:max-content;padding:0;border:0;border-radius:0;background:transparent;color:inherit}
.qss-branding{width:138px;height:36px;display:block}.qss-branding img{width:100%;height:100%;display:block;object-fit:contain;object-position:left center}
.qss-header nav{display:flex;align-items:center;gap:7px}
.qss-header nav button{height:38px;display:inline-flex;align-items:center;gap:8px;padding:0 13px;border:0;border-radius:999px;color:inherit;background:transparent;font-size:15px;transition:background-color var(--dur-fast) ease,color var(--dur-fast) ease}
.qss-header nav button:hover{background:#ffffff14}
.qss-header nav .qss-fullscreen-button{padding:0 18px;color:var(--ink);background:var(--white);font-weight:700;font-family:var(--font-brand)}
.qss-header nav .qss-fullscreen-button:hover{background:#fff}
:fullscreen .qss-fullscreen-button{display:none}
:-webkit-full-screen .qss-fullscreen-button{display:none}
.qss-footer{position:absolute;z-index:45;bottom:22px;left:32px;right:32px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;color:var(--muted);pointer-events:none;filter:drop-shadow(0 1px 10px rgba(0,0,0,.55))}
.qss-footer button{pointer-events:auto}
.qss-footer-tools{justify-self:start;display:flex;align-items:center;gap:4px}
.qss-overview-button,.qss-notes-button{display:inline-flex;align-items:center;gap:8px;padding:8px 10px;border:0;border-radius:999px;color:inherit;background:transparent;font-size:15px}
.qss-overview-button:hover,.qss-notes-button:hover,.qss-notes-button.is-active{color:var(--white);background:#8080801f}
kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;border:1px solid;border-radius:5px;font-size:12px;opacity:.38;font-family:var(--font-brand)}
.qss-counter{justify-self:center;display:flex;align-items:baseline;gap:9px;font-size:14px;font-family:var(--font-brand)}
.qss-counter strong{color:var(--white);font-size:17px;font-weight:400}
.qss-counter i{font-style:normal;opacity:.28}
.qss-counter b{font-weight:400;opacity:.42}
.qss-progress{position:fixed;z-index:55;left:0;right:0;bottom:0;height:2px;background:transparent}
.qss-progress span{display:block;height:100%;width:0;background:var(--green);transition:width .56s var(--ease-deck)}
.qss-edge-nav{position:absolute;z-index:40;top:50%;width:44px;height:44px;display:grid;place-items:center;border:1px solid #ffffff26;border-radius:999px;color:var(--white);background:#08080780;backdrop-filter:blur(10px);transform:translateY(-50%);transition:background-color var(--dur-fast) ease,border-color var(--dur-fast) ease}
.qss-edge-nav:hover{background:#8080801f;border-color:#ffffff4d}
.qss-edge-nav:disabled{opacity:.22;cursor:default}
.qss-prev{left:18px}.qss-next{right:18px}
.qss-micro-label{font-size:12px;font-weight:700;letter-spacing:var(--ls-label);text-transform:uppercase;font-family:var(--font-brand)}
.qss-notes{position:absolute;z-index:60;left:50%;bottom:78px;width:min(780px,100vw - 160px);padding:17px 20px;border:1px solid #ffffff1f;border-radius:var(--radius-card);color:var(--white);background:#080807f0;backdrop-filter:blur(18px);box-shadow:0 18px 70px #00000047;transform:translateX(-50%);animation:qss-notes-in var(--dur-overlay) var(--ease-deck) both}
.qss-notes[hidden]{display:none}
.qss-notes .qss-micro-label{color:var(--green)}
.qss-notes p{max-height:22vh;margin:7px 0 0;overflow:auto;color:#ffffffc7;font-size:16px;line-height:1.55;white-space:pre-line}
@keyframes qss-notes-in{0%{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translateX(-50%)}}
.is-hidden{display:none!important}
.qss-overview{position:fixed;z-index:100;inset:0;display:none;grid-template-rows:auto auto minmax(0,1fr);color:var(--white);background:#080807fa;backdrop-filter:blur(20px);padding:28px 36px 0;animation:qss-overview-in var(--dur-overlay) var(--ease-deck) both}
.qss-overview.is-open{display:grid}
@keyframes qss-overview-in{0%{opacity:0}to{opacity:1}}
.qss-overview-head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;margin-bottom:24px}
.qss-overview-head>div{text-align:center}
.qss-overview-head .qss-micro-label{color:var(--green)}
.qss-overview-head h1{margin:4px 0 0;font-size:36px;font-weight:400;font-family:var(--font-brand)}
.qss-close{justify-self:end;width:42px;height:42px;border:1px solid var(--card-line);border-radius:999px;color:var(--white);background:transparent;font-size:20px}
.qss-close:hover{background:#8080801f}
.qss-overview-toolbar{display:flex;align-items:center;gap:14px;width:100%;max-width:1500px;margin:0 auto 18px}
.qss-overview-search{flex:1;display:flex;align-items:center;gap:14px;min-height:50px;padding:0 16px;border:1px solid var(--card-line);border-radius:var(--radius-card);background:var(--ink-soft)}
.qss-overview-search:focus-within{border-color:var(--card-accent-line)}
.qss-overview-search>span{color:var(--green);font-size:12px;font-weight:700;letter-spacing:.12em;font-family:var(--font-brand)}
.qss-overview-search input{width:100%;border:0;outline:0;color:var(--white);background:transparent}
.qss-overview-search input::placeholder{color:#ffffff5c}
.qss-overview-count{flex:none;color:#ffffff6b;font-size:14px;font-family:var(--font-brand)}
.qss-overview-grid{display:grid;grid-template-columns:repeat(4,1fr);align-content:start;gap:12px;width:100%;max-width:1500px;margin:0 auto;padding-bottom:42px;overflow:auto}
.qss-overview-card{position:relative;min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:14px;border:1px solid var(--card-line);border-radius:var(--radius-card);color:var(--white);background:var(--ink-soft);text-align:left;overflow:hidden;transition:border-color var(--dur-fast) ease,transform var(--dur-fast) ease}
.qss-overview-card:hover{border-color:var(--card-accent-line);transform:translateY(-2px)}
.qss-overview-card.is-current{border-color:var(--green)}
.qss-overview-card>em{color:currentColor;font-size:12px;font-style:normal;opacity:.35;font-family:var(--font-brand)}
.qss-overview-card>small{justify-self:end;max-width:56%;overflow:hidden;color:currentColor;font-size:11px;letter-spacing:.11em;text-overflow:ellipsis;text-transform:uppercase;white-space:nowrap;opacity:.5}
.qss-overview-preview{position:relative;grid-column:1/-1;aspect-ratio:16/9;border:1px solid #ffffff12;border-radius:var(--radius-sm);background:#050505;overflow:hidden}
.qss-overview-preview:empty:after{content:"";position:absolute;inset:38% 45%;border:2px solid rgba(32,228,107,.28);border-top-color:var(--green);border-radius:50%;animation:qss-spin .8s linear infinite}
.qss-overview-preview iframe{position:absolute;left:50%;top:50%;width:${H5_RENDER_VIEWPORT.width}px;height:${H5_RENDER_VIEWPORT.height}px;border:0;transform:translate(-50%,-50%) scale(var(--qss-preview-scale,.1));transform-origin:center center;pointer-events:none}
.qss-overview-card>b{align-self:end;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:16px;font-weight:400;line-height:1.15}
.qss-overview-card>i{justify-self:end;align-self:end;color:currentColor;font-size:16px;font-style:normal;opacity:.7}
.qss-empty{grid-column:1/-1;display:grid;place-content:center;gap:8px;min-height:260px;color:#ffffff73;text-align:center}
.qss-overview-grid,.qss-notes p{scrollbar-width:none;-ms-overflow-style:none}
.qss-overview-grid::-webkit-scrollbar,.qss-notes p::-webkit-scrollbar{width:0;height:0;display:none}
@keyframes qss-spin{to{transform:rotate(360deg)}}
@media(max-width:900px){.qss-overview{padding:16px 16px 0}.qss-overview-grid{grid-template-columns:repeat(2,1fr)}.qss-overview-head h1{font-size:26px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style>
</head>
<body>
<main class="qss-app" aria-label="${escapeHtml(title)}">
  <div class="qss-stage">
  <iframe id="qss-frame-a" class="qss-frame" title="Slide" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
  <iframe id="qss-frame-b" class="qss-frame" title="Slide" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
  <iframe id="qss-frame-c" class="qss-frame" title="Slide" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
  <iframe id="qss-frame-d" class="qss-frame" title="Slide" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
  <header class="qss-header">
    <button id="qss-home" class="qss-logo-button" type="button" aria-label="回到第一页">${brandingMarkup}</button>
    <nav aria-label="Presentation tools">
      <button id="qss-fullscreen-button" class="qss-fullscreen-button" type="button" aria-label="Fullscreen">Fullscreen <span aria-hidden="true">&#8599;</span></button>
    </nav>
  </header>
  <button id="qss-prev" class="qss-edge-nav qss-prev${controlsClass}" type="button" aria-label="上一页">&#8592;</button>
  <button id="qss-next" class="qss-edge-nav qss-next${controlsClass}" type="button" aria-label="下一页">&#8594;</button>
  <footer class="qss-footer">
    <div class="qss-footer-tools">
      <button id="qss-overview-button" class="qss-overview-button${overviewClass}" type="button">Overview <kbd>O</kbd></button>
      <button id="qss-notes-button" class="qss-notes-button" type="button">Speaker notes <kbd>N</kbd></button>
    </div>
    <div class="qss-counter${counterClass}" aria-live="polite"><strong id="qss-current">01</strong><i>/</i><b>${totalLabel}</b></div>
    <span aria-hidden="true"></span>
  </footer>
  <aside id="qss-notes" class="qss-notes" hidden><span class="qss-micro-label">SPEAKER NOTE · <em id="qss-notes-index">01</em></span><p id="qss-notes-text"></p></aside>
  </div>
  <div class="qss-progress${progressClass}" aria-hidden="true"><span id="qss-progress-bar"></span></div>
  <section id="qss-overview" class="qss-overview" aria-hidden="true" aria-label="Slides overview">
    <header class="qss-overview-head">
      ${brandingMarkup}
      <div><span class="qss-micro-label">PRESENTATION MAP</span><h1>Overview</h1></div>
      <button id="qss-close" class="qss-close" type="button" aria-label="关闭 overview">&#10005;</button>
    </header>
    <div class="qss-overview-toolbar">
      <label class="qss-overview-search"><span>SEARCH</span><input id="qss-overview-search" type="search" placeholder="搜索标题、正文或标签…" aria-label="搜索 slides"></label>
      <span id="qss-overview-count" class="qss-overview-count" aria-live="polite"></span>
    </div>
    <div id="qss-overview-grid" class="qss-overview-grid"></div>
  </section>
</main>
<script id="qss-slide-manifest" type="application/json">${jsonForInlineScript(standaloneImportManifest)}</script>
<script>
const deckManifest=JSON.parse(document.getElementById("qss-slide-manifest").textContent);
const slides=deckManifest.slides||[];
const sharedHeadResources=deckManifest.sharedHeadResources||{};
const sharedRuntimeResources=deckManifest.sharedRuntimeResources||{};
const shell=document.querySelector(".qss-app");
const frames=[document.getElementById("qss-frame-a"),document.getElementById("qss-frame-b"),document.getElementById("qss-frame-c"),document.getElementById("qss-frame-d")];
const currentLabel=document.getElementById("qss-current");
const progress=document.getElementById("qss-progress-bar");
const previousButton=document.getElementById("qss-prev");
const nextButton=document.getElementById("qss-next");
const overview=document.getElementById("qss-overview");
const overviewGrid=document.getElementById("qss-overview-grid");
const overviewSearch=document.getElementById("qss-overview-search");
const overviewCount=document.getElementById("qss-overview-count");
const fullscreenButton=document.getElementById("qss-fullscreen-button");
const homeButton=document.getElementById("qss-home");
const notesButton=document.getElementById("qss-notes-button");
const notesPanel=document.getElementById("qss-notes");
const notesIndexLabel=document.getElementById("qss-notes-index");
const notesText=document.getElementById("qss-notes-text");
const decodedSharedHeads=new Map();
const decodedRuntimeSources=new Map();
const decodedDocuments=new Map();
const frameStates=new Map(frames.map(frame=>[frame,{index:null,token:0,ready:false,fallback:null}]));
let current=0,requestedIndex=0,activeFrame=null,loadSequence=0,touchStartX=null,overviewBuilt=false,overviewObserver=null,preloadHandle=null,preloadUsesIdle=false,secondaryPreloadTimer=null,navDirection="next",wheelLockedUntil=0;
function fitShell(){const scale=Math.min(shell.clientWidth/${H5_RENDER_VIEWPORT.width},shell.clientHeight/${H5_RENDER_VIEWPORT.height});document.documentElement.style.setProperty("--qss-scale",String(Math.max(.01,scale)))}
function decodeDocument(value){const binary=atob(value);const bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));return new TextDecoder().decode(bytes)}
function sharedHeadFor(slide){return (slide.sharedHeadKeys||[]).map(key=>{if(!decodedSharedHeads.has(key))decodedSharedHeads.set(key,decodeDocument(sharedHeadResources[key]||""));return decodedSharedHeads.get(key)}).join("\\n")}
function injectBeforeClose(source,tag,markup){const closing=source.toLowerCase().lastIndexOf("</"+tag);return closing>=0?source.slice(0,closing)+markup+source.slice(closing):source+markup}
function documentForSlide(slide){if(!decodedDocuments.has(slide.id)){let source;if(slide.runtimeSourceKey){if(!decodedRuntimeSources.has(slide.runtimeSourceKey)){const stored=sharedRuntimeResources[slide.runtimeSourceKey]||"";decodedRuntimeSources.set(slide.runtimeSourceKey,deckManifest.runtimeEncoding==="utf8"?stored:decodeDocument(stored))}source=decodedRuntimeSources.get(slide.runtimeSourceKey);source=injectBeforeClose(source,"head",decodeDocument(slide.runtimeHeadBase64||""));source=injectBeforeClose(source,"body",decodeDocument(slide.runtimeBodyBase64||""))}else{source=decodeDocument(slide.documentBase64||"");const shared=sharedHeadFor(slide);if(shared)source=injectBeforeClose(source,"head",shared)}decodedDocuments.set(slide.id,source)}return decodedDocuments.get(slide.id)}
function labelsFor(slide){const groups=slide.tagGroups||{};return [...(groups.industry||[]),...(groups.scenario||[]),...(groups.audience||[])].join(" · ")}
function searchText(slide){return [slide.title,slide.text,slide.deck,...(slide.tags||[]),labelsFor(slide)].join(" ").toLowerCase()}
function forwardKeys(frame){try{frame.contentDocument?.addEventListener("keydown",handleKey);frame.contentDocument?.addEventListener("wheel",handleWheel,{passive:true})}catch{}}
function frameForIndex(index){return frames.find(frame=>frameStates.get(frame).index===index)||null}
function chooseFrame(index){const free=frames.find(frame=>frame!==activeFrame&&frameStates.get(frame).index===null);if(free)return free;return frames.filter(frame=>frame!==activeFrame).sort((left,right)=>Math.abs((frameStates.get(right).index??index)-index)-Math.abs((frameStates.get(left).index??index)-index))[0]||frames[0]}
function cancelFrameLoad(frame){const state=frameStates.get(frame);if(state.fallback!==null)window.clearTimeout(state.fallback);state.fallback=null;state.token=++loadSequence;state.ready=false;frame.onload=null;frame.classList.remove("is-active","qss-in-next","qss-in-prev")}
function markFrameReady(frame,index,token){const state=frameStates.get(frame);if(state.index!==index||state.token!==token)return;if(state.fallback!==null)window.clearTimeout(state.fallback);state.fallback=null;state.ready=true;forwardKeys(frame);if(requestedIndex===index)commitFrame(frame,index,token)}
function loadFrame(index){const existing=frameForIndex(index);if(existing)return existing;const frame=chooseFrame(index);cancelFrameLoad(frame);const slide=slides[index];const state=frameStates.get(frame);const token=++loadSequence;state.index=index;state.token=token;state.ready=false;frame.title=slide.title||("Slide "+(index+1));frame.onload=()=>{forwardKeys(frame);markFrameReady(frame,index,token)};frame.srcdoc=documentForSlide(slide);return frame}
function cancelScheduledPreload(){if(preloadHandle!==null){if(preloadUsesIdle&&typeof cancelIdleCallback==="function")cancelIdleCallback(preloadHandle);else window.clearTimeout(preloadHandle)}preloadHandle=null;if(secondaryPreloadTimer!==null)window.clearTimeout(secondaryPreloadTimer);secondaryPreloadTimer=null}
function schedulePreload(index){cancelScheduledPreload();const targets=[index+1,index-1,index+2].filter(target=>target>=0&&target<slides.length);const run=()=>{preloadHandle=null;if(current!==index)return;const queue=targets.filter(target=>!frameForIndex(target));const loadNext=()=>{secondaryPreloadTimer=null;if(current!==index)return;const target=queue.shift();if(target===undefined)return;if(!frameForIndex(target))loadFrame(target);if(queue.length)secondaryPreloadTimer=window.setTimeout(loadNext,180)};loadNext()};if(typeof requestIdleCallback==="function"){preloadUsesIdle=true;preloadHandle=requestIdleCallback(run,{timeout:350})}else{preloadUsesIdle=false;preloadHandle=window.setTimeout(run,80)}}
function syncNotes(slide){notesIndexLabel.textContent=String(current+1).padStart(2,"0");notesText.textContent=(slide.text||"").trim()||"这一页没有备注。"}
function commitFrame(frame,index,token){const state=frameStates.get(frame);if(state.index!==index||state.token!==token||!state.ready||requestedIndex!==index)return;const slide=slides[index];if(activeFrame&&activeFrame!==frame)activeFrame.classList.remove("is-active","qss-in-next","qss-in-prev");frame.classList.remove("qss-in-next","qss-in-prev");void frame.offsetWidth;frame.classList.add("is-active",navDirection==="prev"?"qss-in-prev":"qss-in-next");activeFrame=frame;current=index;currentLabel.textContent=String(current+1).padStart(2,"0");progress.style.width=((current+1)/slides.length*100)+"%";previousButton.disabled=current===0;nextButton.disabled=current===slides.length-1;document.title=(slide.title||("Slide "+(current+1)))+" · ${escapeHtml(title)}";syncNotes(slide);forwardKeys(frame);schedulePreload(index)}
function show(index){const target=Math.max(0,Math.min(slides.length-1,index));navDirection=target>current?"next":target<current?"prev":navDirection;requestedIndex=target;const existing=frameForIndex(target);if(existing&&frameStates.get(existing).ready){commitFrame(existing,target,frameStates.get(existing).token);return}loadFrame(target)}
function openOverview(){buildOverview();overview.classList.add("is-open");overview.setAttribute("aria-hidden","false");overviewSearch.value="";filterOverview("");overviewGrid.querySelectorAll(".qss-overview-card").forEach(card=>card.classList.toggle("is-current",Number(card.dataset.index)===current));setTimeout(()=>overviewSearch.focus(),0)}
function closeOverview(){overview.classList.remove("is-open");overview.setAttribute("aria-hidden","true");activeFrame?.focus()}
function toggleNotes(){const wasHidden=notesPanel.hasAttribute("hidden");if(wasHidden)notesPanel.removeAttribute("hidden");else notesPanel.setAttribute("hidden","");notesButton.classList.toggle("is-active",wasHidden)}
function loadOverviewPreview(card){if(card.dataset.loaded)return;card.dataset.loaded="true";const index=Number(card.dataset.index);const host=card.querySelector(".qss-overview-preview");if(!host)return;const iframe=document.createElement("iframe");iframe.tabIndex=-1;iframe.title=(slides[index]?.title||"Slide")+" preview";iframe.loading="lazy";iframe.srcdoc=documentForSlide(slides[index]);host.appendChild(iframe);const fit=()=>{const scale=Math.min(host.clientWidth/${H5_RENDER_VIEWPORT.width},host.clientHeight/${H5_RENDER_VIEWPORT.height});iframe.style.setProperty("--qss-preview-scale",String(Math.max(.01,scale)))};if(typeof ResizeObserver!=="undefined")new ResizeObserver(fit).observe(host);fit()}
function buildOverview(){if(overviewBuilt)return;overviewBuilt=true;if(typeof IntersectionObserver!=="undefined")overviewObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){loadOverviewPreview(entry.target);overviewObserver.unobserve(entry.target)}},{root:overviewGrid,rootMargin:"320px 0px"});slides.forEach((slide,index)=>{const card=document.createElement("button");card.type="button";card.className="qss-overview-card";card.dataset.index=String(index);card.dataset.search=searchText(slide);card.innerHTML='<em></em><small></small><div class="qss-overview-preview"></div><b></b><i aria-hidden="true">&#8599;</i>';card.querySelector("em").textContent=String(index+1).padStart(2,"0");card.querySelector("small").textContent=labelsFor(slide)||slide.deck||"HTML";card.querySelector("b").textContent=slide.title||("Slide "+(index+1));card.setAttribute("aria-label","跳到第 "+(index+1)+" 页："+(slide.title||""));card.addEventListener("click",()=>{show(index);closeOverview()});overviewGrid.appendChild(card);if(overviewObserver)overviewObserver.observe(card);else if(index<12)loadOverviewPreview(card)})}
function filterOverview(value){const query=value.trim().toLowerCase();let visible=0;overviewGrid.querySelectorAll(".qss-overview-card").forEach(card=>{const match=!query||card.dataset.search.includes(query);card.hidden=!match;if(match)visible+=1});overviewCount.textContent=String(visible).padStart(2,"0")+" / "+String(slides.length)+" 张";let empty=overviewGrid.querySelector(".qss-empty");if(!visible){if(!empty){empty=document.createElement("p");empty.className="qss-empty";empty.textContent="没有匹配的 slide";overviewGrid.appendChild(empty)}}else empty?.remove()}
function toggleFullscreen(){if(document.fullscreenElement)document.exitFullscreen?.();else document.documentElement.requestFullscreen?.()}
function handleWheel(event){if(overview.classList.contains("is-open"))return;if(Math.abs(event.deltaY)<55)return;const now=Date.now();if(now<wheelLockedUntil)return;wheelLockedUntil=now+720;show(requestedIndex+(event.deltaY>0?1:-1))}
function handleKey(event){if(event.defaultPrevented)return;if(overview.classList.contains("is-open")){if(event.key==="Escape")closeOverview();return}if(["ArrowRight","ArrowDown","PageDown"," "].includes(event.key)){event.preventDefault();show(requestedIndex+1)}else if(["ArrowLeft","ArrowUp","PageUp"].includes(event.key)){event.preventDefault();show(requestedIndex-1)}else if(event.key==="Home")show(0);else if(event.key==="End")show(slides.length-1);else if(event.key==="Escape"&&!notesPanel.hasAttribute("hidden"))toggleNotes();else if(event.key.toLowerCase()==="o")openOverview();else if(event.key.toLowerCase()==="n")toggleNotes();else if(event.key.toLowerCase()==="f")toggleFullscreen();else if(event.key==="/"){event.preventDefault();openOverview()}}
previousButton.addEventListener("click",()=>show(requestedIndex-1));nextButton.addEventListener("click",()=>show(requestedIndex+1));homeButton.addEventListener("click",()=>show(0));document.getElementById("qss-overview-button").addEventListener("click",openOverview);notesButton.addEventListener("click",toggleNotes);fullscreenButton.addEventListener("click",toggleFullscreen);document.getElementById("qss-close").addEventListener("click",closeOverview);overviewSearch.addEventListener("input",event=>filterOverview(event.target.value));overviewSearch.addEventListener("keydown",event=>{if(event.key==="Escape"&&overviewSearch.value){event.stopPropagation();overviewSearch.value="";filterOverview("")}});document.addEventListener("keydown",handleKey);document.addEventListener("wheel",handleWheel,{passive:true});document.addEventListener("touchstart",event=>{touchStartX=event.changedTouches[0]?.clientX??null},{passive:true});document.addEventListener("touchend",event=>{if(touchStartX===null)return;const delta=(event.changedTouches[0]?.clientX??touchStartX)-touchStartX;if(Math.abs(delta)>60)show(requestedIndex+(delta<0?1:-1));touchStartX=null},{passive:true});if(typeof ResizeObserver!=="undefined")new ResizeObserver(fitShell).observe(shell);window.addEventListener("resize",fitShell);fitShell();show(0);
</script>
</body>
</html>`;
}

function buildQoderNativeDeckShell({ title, slides, settings, sections }) {
  const manifest = {
    version: 5,
    deckMode: "qoder-native",
    slides: slides.map((slide, index) => ({
      id: slide.id,
      index,
      title: slide.title,
      text: slide.text,
      deck: slide.deck,
      slideNumber: slide.slideNumber,
      category: slide.category,
      tags: slide.tags,
      tagGroups: normalizeTagGroups(slide.tagGroups),
    })),
  };
  const controlsClass = settings.showNavigation ? "" : " is-hidden";
  const counterClass = settings.showPageNumber ? "" : " is-hidden";
  const overviewClass = settings.showOverviewButton ? "" : " is-hidden";
  const progressClass = settings.showProgress ? "" : " is-hidden";
  const brandingMarkup = `<span class="qss-branding" aria-label="Qoder"><img src="${QODER_BRANDING_DATA_URI}" alt="" aria-hidden="true"></span>`;
  const totalLabel = String(slides.length).padStart(2, "0");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="generator" content="Qoder Slides Studio HTML Shell">
<meta name="qss-shell" content="qoder-agentic-v2">
<meta name="qss-deck-mode" content="qoder-native">
<meta name="qss-render-aspect" content="responsive">
<title>${escapeHtml(title)}</title>
<style data-qss-fonts>${QODER_FONT_FACE_CSS}</style>
<style>
:root{color-scheme:dark;${QODER_THEME_TOKENS_CSS}}
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden;background:var(--ink);font-family:var(--font-body);color:var(--white);-webkit-font-smoothing:antialiased}
button,input{font:inherit}button{cursor:pointer;border:0;background:transparent;color:inherit;padding:0}
#qss-deck{display:flex;height:100dvh;transition:transform var(--dur-reveal) var(--ease-deck);will-change:transform}
${QODER_SLIDE_CSS}
.qss-header{position:fixed;z-index:50;top:0;left:0;right:0;height:72px;display:grid;grid-template-columns:1fr auto;align-items:center;gap:24px;padding:0 34px;color:var(--white);pointer-events:none}
.qss-header button{pointer-events:auto}
.qss-logo-button{display:inline-flex;width:max-content}
.qss-branding{width:138px;height:36px;display:block}.qss-branding img{width:100%;height:100%;display:block;object-fit:contain;object-position:left center}
.qss-header nav{display:flex;align-items:center;gap:7px}
.qss-header nav button{height:38px;display:inline-flex;align-items:center;gap:8px;padding:0 13px;border-radius:999px;font-size:15px;transition:background-color var(--dur-fast) ease,color var(--dur-fast) ease}
.qss-header nav button:hover{background:#ffffff14}
.qss-header nav .qss-fullscreen-button{padding:0 18px;color:var(--ink);background:var(--white);font-weight:700;font-family:var(--font-brand)}
.qss-header nav .qss-fullscreen-button:hover{background:#fff}
:fullscreen .qss-fullscreen-button{display:none}
:-webkit-full-screen .qss-fullscreen-button{display:none}
.qss-footer{position:fixed;z-index:45;bottom:22px;left:32px;right:32px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;color:var(--muted);pointer-events:none}
.qss-footer button{pointer-events:auto}
.qss-footer-tools{justify-self:start;display:flex;align-items:center;gap:4px}
.qss-overview-button,.qss-notes-button{display:inline-flex;align-items:center;gap:8px;padding:8px 10px;border-radius:999px;font-size:15px}
.qss-overview-button:hover,.qss-notes-button:hover,.qss-notes-button.is-active{color:var(--white);background:#8080801f}
kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;border:1px solid;border-radius:5px;font-size:12px;opacity:.38;font-family:var(--font-brand)}
.qss-counter{justify-self:center;display:flex;align-items:baseline;gap:9px;font-size:14px;font-family:var(--font-brand)}
.qss-counter strong{color:var(--white);font-size:17px;font-weight:400}
.qss-counter i{font-style:normal;opacity:.28}
.qss-counter b{font-weight:400;opacity:.42}
.qss-progress{position:fixed;z-index:55;left:0;right:0;bottom:0;height:2px;background:transparent}
.qss-progress span{display:block;height:100%;width:0;background:var(--green);transition:width .56s var(--ease-deck)}
.qss-edge-nav{position:fixed;z-index:40;top:50%;width:44px;height:44px;display:grid;place-items:center;border:1px solid #ffffff26;border-radius:999px;color:var(--white);background:#08080780;backdrop-filter:blur(10px);transform:translateY(-50%);transition:background-color var(--dur-fast) ease,border-color var(--dur-fast) ease,opacity var(--dur-fast) ease}
.qss-edge-nav:hover{background:#8080801f;border-color:#ffffff4d}
.qss-edge-nav:disabled{opacity:.22;cursor:default}
.qss-prev{left:18px}.qss-next{right:18px}
.qss-micro-label{font-size:12px;font-weight:700;letter-spacing:var(--ls-label);text-transform:uppercase;font-family:var(--font-brand)}
.qss-notes{position:fixed;z-index:60;left:50%;bottom:78px;width:min(780px,100vw - 160px);padding:17px 20px;border:1px solid #ffffff1f;border-radius:var(--radius-card);color:var(--white);background:#080807f0;backdrop-filter:blur(18px);box-shadow:0 18px 70px #00000047;transform:translateX(-50%);animation:qss-notes-in var(--dur-overlay) var(--ease-deck) both}
.qss-notes[hidden]{display:none}
.qss-notes .qss-micro-label{color:var(--green)}
.qss-notes p{max-height:22vh;margin:7px 0 0;overflow:auto;color:#ffffffc7;font-size:16px;line-height:1.55;white-space:pre-line}
@keyframes qss-notes-in{0%{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translateX(-50%)}}
.is-hidden{display:none!important}
.qss-overview{position:fixed;z-index:100;inset:0;display:none;grid-template-rows:auto auto minmax(0,1fr);color:var(--white);background:#080807fa;backdrop-filter:blur(20px);padding:28px 36px 0;animation:qss-overview-in var(--dur-overlay) var(--ease-deck) both}
.qss-overview.is-open{display:grid}
@keyframes qss-overview-in{0%{opacity:0}to{opacity:1}}
.qss-overview-head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;margin-bottom:24px}
.qss-overview-head>div{text-align:center}
.qss-overview-head .qss-micro-label{color:var(--green)}
.qss-overview-head h1{margin:4px 0 0;font-size:36px;font-weight:400;font-family:var(--font-brand)}
.qss-close{justify-self:end;width:42px;height:42px;border:1px solid var(--card-line);border-radius:999px;font-size:20px}
.qss-close:hover{background:#8080801f}
.qss-overview-toolbar{display:flex;align-items:center;gap:14px;width:100%;max-width:1500px;margin:0 auto 18px}
.qss-overview-search{flex:1;display:flex;align-items:center;gap:14px;min-height:50px;padding:0 16px;border:1px solid var(--card-line);border-radius:var(--radius-card);background:var(--ink-soft)}
.qss-overview-search:focus-within{border-color:var(--card-accent-line)}
.qss-overview-search>span{color:var(--green);font-size:12px;font-weight:700;letter-spacing:.12em;font-family:var(--font-brand)}
.qss-overview-search input{width:100%;border:0;outline:0;color:var(--white);background:transparent}
.qss-overview-search input::placeholder{color:#ffffff5c}
.qss-overview-count{flex:none;color:#ffffff6b;font-size:14px;font-family:var(--font-brand)}
.qss-overview-grid{display:grid;grid-template-columns:repeat(4,1fr);align-content:start;gap:12px;width:100%;max-width:1500px;margin:0 auto;padding-bottom:42px;overflow:auto}
.qss-overview-card{position:relative;min-width:0;min-height:180px;display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto 1fr auto;gap:8px;padding:18px;border:1px solid var(--card-line);border-radius:var(--radius-card);color:var(--white);background:var(--ink-soft);text-align:left;overflow:hidden;transition:border-color var(--dur-fast) ease,transform var(--dur-fast) ease}
.qss-overview-card:hover{border-color:var(--card-accent-line);transform:translateY(-2px)}
.qss-overview-card.is-current{border-color:var(--green)}
.qss-overview-card>em{color:currentColor;font-size:12px;font-style:normal;opacity:.35;font-family:var(--font-brand)}
.qss-overview-card>small{justify-self:end;max-width:56%;overflow:hidden;color:currentColor;font-size:11px;letter-spacing:.11em;text-overflow:ellipsis;text-transform:uppercase;white-space:nowrap;opacity:.5}
.qss-overview-card>b{grid-column:1;grid-row:3;align-self:end;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;max-width:270px;font-size:22px;font-weight:400;line-height:1.1}
.qss-overview-card>i{grid-column:2;grid-row:3;justify-self:end;align-self:end;color:currentColor;font-size:18px;font-style:normal;opacity:.7}
.qss-empty{grid-column:1/-1;display:grid;place-content:center;gap:8px;min-height:260px;color:#ffffff73;text-align:center}
.qss-overview-grid,.qss-notes p{scrollbar-width:none;-ms-overflow-style:none}
.qss-overview-grid::-webkit-scrollbar,.qss-notes p::-webkit-scrollbar{width:0;height:0;display:none}
@media(max-width:900px){.qss-header{padding:0 16px}.qss-footer{left:16px;right:16px}.qss-overview{padding:16px 16px 0}.qss-overview-grid{grid-template-columns:repeat(2,1fr)}.qss-overview-head h1{font-size:26px}.qss-prev{left:8px}.qss-next{right:8px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style>
</head>
<body>
<div id="qss-deck" aria-label="${escapeHtml(title)}">
${sections.join("\n")}
</div>
<header class="qss-header">
  <button id="qss-home" class="qss-logo-button" type="button" aria-label="回到第一页">${brandingMarkup}</button>
  <nav aria-label="Presentation tools">
    <button id="qss-fullscreen-button" class="qss-fullscreen-button" type="button" aria-label="Fullscreen">Fullscreen <span aria-hidden="true">&#8599;</span></button>
  </nav>
</header>
<button id="qss-prev" class="qss-edge-nav qss-prev${controlsClass}" type="button" aria-label="上一页">&#8592;</button>
<button id="qss-next" class="qss-edge-nav qss-next${controlsClass}" type="button" aria-label="下一页">&#8594;</button>
<footer class="qss-footer">
  <div class="qss-footer-tools">
    <button id="qss-overview-button" class="qss-overview-button${overviewClass}" type="button">Overview <kbd>O</kbd></button>
    <button id="qss-notes-button" class="qss-notes-button" type="button">Speaker notes <kbd>N</kbd></button>
  </div>
  <div class="qss-counter${counterClass}" aria-live="polite"><strong id="qss-current">01</strong><i>/</i><b>${totalLabel}</b></div>
  <span aria-hidden="true"></span>
</footer>
<div class="qss-progress${progressClass}" aria-hidden="true"><span id="qss-progress-bar"></span></div>
<aside id="qss-notes" class="qss-notes" hidden><span class="qss-micro-label">SPEAKER NOTE · <em id="qss-notes-index">01</em></span><p id="qss-notes-text"></p></aside>
<section id="qss-overview" class="qss-overview" aria-hidden="true" aria-label="Slides overview">
  <header class="qss-overview-head">
    ${brandingMarkup}
    <div><span class="qss-micro-label">PRESENTATION MAP</span><h1>Overview</h1></div>
    <button id="qss-close" class="qss-close" type="button" aria-label="关闭 overview">&#10005;</button>
  </header>
  <div class="qss-overview-toolbar">
    <label class="qss-overview-search"><span>SEARCH</span><input id="qss-overview-search" type="search" placeholder="搜索标题、正文或标签…" aria-label="搜索 slides"></label>
    <span id="qss-overview-count" class="qss-overview-count" aria-live="polite"></span>
  </div>
  <div id="qss-overview-grid" class="qss-overview-grid"></div>
</section>
<script id="qss-slide-manifest" type="application/json">${jsonForInlineScript(manifest)}</script>
<script>
const deckManifest=JSON.parse(document.getElementById("qss-slide-manifest").textContent);
const slides=deckManifest.slides||[];
const deckStrip=document.getElementById("qss-deck");
const slideSections=[...deckStrip.querySelectorAll(":scope>.slide")];
const currentLabel=document.getElementById("qss-current");
const progress=document.getElementById("qss-progress-bar");
const previousButton=document.getElementById("qss-prev");
const nextButton=document.getElementById("qss-next");
const overview=document.getElementById("qss-overview");
const overviewGrid=document.getElementById("qss-overview-grid");
const overviewSearch=document.getElementById("qss-overview-search");
const overviewCount=document.getElementById("qss-overview-count");
const notesButton=document.getElementById("qss-notes-button");
const notesPanel=document.getElementById("qss-notes");
const notesIndexLabel=document.getElementById("qss-notes-index");
const notesText=document.getElementById("qss-notes-text");
let current=0,touchStartX=null,overviewBuilt=false,wheelLockedUntil=0;
deckStrip.style.width=(slides.length*100)+"vw";
function labelsFor(slide){const groups=slide.tagGroups||{};return [...(groups.industry||[]),...(groups.scenario||[]),...(groups.audience||[])].join(" · ")}
function searchText(slide){return [slide.title,slide.text,slide.deck,...(slide.tags||[]),labelsFor(slide)].join(" ").toLowerCase()}
function syncNotes(){notesIndexLabel.textContent=String(current+1).padStart(2,"0");notesText.textContent=(slides[current]?.text||"").trim()||"这一页没有备注。"}
function goTo(index,instant){const target=Math.max(0,Math.min(slides.length-1,index));const previous=slideSections[current];if(previous&&(target!==current||instant)){previous.classList.remove("is-active");void previous.offsetWidth}if(instant){deckStrip.style.transition="none";deckStrip.style.transform="translateX(-"+target*100+"vw)";void deckStrip.offsetWidth;deckStrip.style.transition=""}else{deckStrip.style.transform="translateX(-"+target*100+"vw)"}current=target;slideSections[current]?.classList.add("is-active");currentLabel.textContent=String(current+1).padStart(2,"0");progress.style.width=((current+1)/slides.length*100)+"%";previousButton.disabled=current===0;nextButton.disabled=current===slides.length-1;document.title=(slides[current]?.title||("Slide "+(current+1)))+" · ${escapeHtml(title)}";syncNotes()}
function openOverview(){buildOverview();overview.classList.add("is-open");overview.setAttribute("aria-hidden","false");overviewSearch.value="";filterOverview("");overviewGrid.querySelectorAll(".qss-overview-card").forEach(card=>card.classList.toggle("is-current",Number(card.dataset.index)===current));setTimeout(()=>overviewSearch.focus(),0)}
function closeOverview(){overview.classList.remove("is-open");overview.setAttribute("aria-hidden","true")}
function toggleNotes(){const wasHidden=notesPanel.hasAttribute("hidden");if(wasHidden)notesPanel.removeAttribute("hidden");else notesPanel.setAttribute("hidden","");notesButton.classList.toggle("is-active",wasHidden)}
function buildOverview(){if(overviewBuilt)return;overviewBuilt=true;slides.forEach((slide,index)=>{const card=document.createElement("button");card.type="button";card.className="qss-overview-card";card.dataset.index=String(index);card.dataset.search=searchText(slide);card.innerHTML='<em></em><small></small><span></span><b></b><i aria-hidden="true">&#8599;</i>';card.querySelector("em").textContent=String(index+1).padStart(2,"0");card.querySelector("small").textContent=labelsFor(slide)||slide.deck||"HTML";card.querySelector("b").textContent=slide.title||("Slide "+(index+1));card.setAttribute("aria-label","跳到第 "+(index+1)+" 页："+(slide.title||""));card.addEventListener("click",()=>{goTo(index);closeOverview()});overviewGrid.appendChild(card)})}
function filterOverview(value){const query=value.trim().toLowerCase();let visible=0;overviewGrid.querySelectorAll(".qss-overview-card").forEach(card=>{const match=!query||card.dataset.search.includes(query);card.hidden=!match;if(match)visible+=1});overviewCount.textContent=String(visible).padStart(2,"0")+" / "+String(slides.length)+" 张";let empty=overviewGrid.querySelector(".qss-empty");if(!visible){if(!empty){empty=document.createElement("p");empty.className="qss-empty";empty.textContent="没有匹配的 slide";overviewGrid.appendChild(empty)}}else empty?.remove()}
function toggleFullscreen(){if(document.fullscreenElement)document.exitFullscreen?.();else document.documentElement.requestFullscreen?.()}
function handleWheel(event){if(overview.classList.contains("is-open"))return;if(Math.abs(event.deltaY)<55)return;const now=Date.now();if(now<wheelLockedUntil)return;wheelLockedUntil=now+720;goTo(current+(event.deltaY>0?1:-1))}
function handleKey(event){if(event.defaultPrevented)return;if(overview.classList.contains("is-open")){if(event.key==="Escape")closeOverview();return}if(["ArrowRight","ArrowDown","PageDown"," "].includes(event.key)){event.preventDefault();goTo(current+1)}else if(["ArrowLeft","ArrowUp","PageUp"].includes(event.key)){event.preventDefault();goTo(current-1)}else if(event.key==="Home")goTo(0);else if(event.key==="End")goTo(slides.length-1);else if(event.key==="Escape"&&!notesPanel.hasAttribute("hidden"))toggleNotes();else if(event.key.toLowerCase()==="o")openOverview();else if(event.key.toLowerCase()==="n")toggleNotes();else if(event.key.toLowerCase()==="f")toggleFullscreen();else if(event.key==="/"){event.preventDefault();openOverview()}}
previousButton.addEventListener("click",()=>goTo(current-1));nextButton.addEventListener("click",()=>goTo(current+1));document.getElementById("qss-home").addEventListener("click",()=>goTo(0));document.getElementById("qss-overview-button").addEventListener("click",openOverview);notesButton.addEventListener("click",toggleNotes);document.getElementById("qss-fullscreen-button").addEventListener("click",toggleFullscreen);document.getElementById("qss-close").addEventListener("click",closeOverview);overviewSearch.addEventListener("input",event=>filterOverview(event.target.value));overviewSearch.addEventListener("keydown",event=>{if(event.key==="Escape"&&overviewSearch.value){event.stopPropagation();overviewSearch.value="";filterOverview("")}});document.addEventListener("keydown",handleKey);document.addEventListener("wheel",handleWheel,{passive:true});document.addEventListener("touchstart",event=>{touchStartX=event.changedTouches[0]?.clientX??null},{passive:true});document.addEventListener("touchend",event=>{if(touchStartX===null)return;const delta=(event.changedTouches[0]?.clientX??touchStartX)-touchStartX;if(Math.abs(delta)>60)goTo(current+(delta<0?1:-1));touchStartX=null},{passive:true});goTo(0,true);
</script>
</body>
</html>`;
}

function normalizeOrder(selection, plan) {
  const byId = new Map(selection.map((slide) => [slide.id, slide]));
  const requested = Array.isArray(plan?.order) ? plan.order : [];
  if (requested.length !== selection.length || new Set(requested).size !== selection.length) return selection;
  const ordered = requested.map((id) => byId.get(id));
  return ordered.every(Boolean) ? ordered : selection;
}

function insertPlanAdditions(selection, plan, deckName) {
  const selectedIds = new Set(selection.map((slide) => slide.id));
  const defaultAnchor = selection.at(-1)?.id ?? null;
  const additions = (Array.isArray(plan?.additions) ? plan.additions : []).flatMap((addition, index) => {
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
    const afterSlideId = selectedIds.has(addition?.afterSlideId) ? addition.afterSlideId : defaultAnchor;
    const category = ["封面", "内容", "收尾"].includes(addition?.category) ? addition.category : "内容";
    return [{
      id: `agent-addition-${index + 1}`,
      deckId: "agent-generated",
      deck: deckName,
      slideNumber: 0,
      title,
      text: body.join("\n"),
      section: "Agent generated",
      category,
      tags: ["Agent 新增", "HTML5", ...(researchDesign ? ["Web Research"] : [])],
      tagGroups: normalizeTagGroups(),
      sourceType: "html",
      width: H5_RENDER_VIEWPORT.width,
      height: H5_RENDER_VIEWPORT.height,
      aspectRatio: H5_RENDER_VIEWPORT.aspectRatio,
      afterSlideId,
      generatedBody: body,
      ...(researchDesign ? { researchDesign } : {}),
      isAgentGenerated: true,
    }];
  });
  if (!additions.length) return selection;

  const additionsByAnchor = new Map();
  for (const addition of additions) {
    const anchored = additionsByAnchor.get(addition.afterSlideId) ?? [];
    anchored.push(addition);
    additionsByAnchor.set(addition.afterSlideId, anchored);
  }
  return selection.flatMap((slide) => [slide, ...(additionsByAnchor.get(slide.id) ?? [])]);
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
      return title && description ? [{ label: clean(item?.label, 32), title, description }] : [];
    })
    .slice(0, 4);
  const metrics = (Array.isArray(value.metrics) ? value.metrics : [])
    .flatMap((item) => {
      const metricValue = clean(item?.value, 32);
      const label = clean(item?.label, 80);
      return metricValue && label ? [{ value: metricValue, label }] : [];
    })
    .slice(0, 3);
  const sourceUrls = [...new Set((Array.isArray(value.sourceUrls) ? value.sourceUrls : []).flatMap((item) => {
    try {
      const url = new URL(String(item ?? "").trim());
      return ["http:", "https:"].includes(url.protocol) ? [url.href] : [];
    } catch {
      return [];
    }
  }))].slice(0, 6);
  const visualDirections = new Set(["editorial", "case-study", "product", "timeline"]);
  const normalized = {
    eyebrow: clean(value.eyebrow, 80) || "RESEARCH BRIEF",
    subtitle: clean(value.subtitle, 260),
    highlights,
    metrics,
    quote: clean(value.quote, 280),
    sourceUrls,
    visualDirection: visualDirections.has(value.visualDirection) ? value.visualDirection : "case-study",
  };
  return normalized.subtitle || highlights.length || metrics.length || normalized.quote || sourceUrls.length ? normalized : null;
}

function inheritedGeneratedSlideDocument(slide, anchorDocument, slideNumber, totalSlides) {
  const head = String(anchorDocument ?? "").match(/<head\b[^>]*>([^]*?)<\/head>/i)?.[1] ?? "";
  const styleAssets = [...head.matchAll(/<(?:style)\b[^>]*>[^]*?<\/(?:style)>|<link\b[^>]*rel=["'][^"']*stylesheet[^"']*["'][^>]*>/gi)]
    .map((match) => match[0])
    .join("\n");
  const bodyClass = String(anchorDocument ?? "").match(/<body\b[^>]*class=["']([^"']*)["']/i)?.[1] ?? "";
  const items = slide.generatedBody.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="qss-render-width" content="${H5_RENDER_VIEWPORT.width}"><meta name="qss-render-height" content="${H5_RENDER_VIEWPORT.height}"><meta name="qss-render-aspect" content="${H5_RENDER_VIEWPORT.label}"><title>${escapeHtml(slide.title)}</title>${styleAssets}<style data-qss-generated-inherited>*{box-sizing:border-box}${GENERATED_VIEWPORT_CSS}.qss-generated-slide{position:relative;width:100%;height:100%;display:flex;flex-direction:column;justify-content:center;padding:8% 9%;overflow:hidden;color:var(--text,var(--foreground,var(--fg,var(--white,#f5f7f2))));background:var(--bg,var(--background,var(--ink,#0b0d0b)));font-family:var(--font-family,var(--font-sans,var(--font-body,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif)))}.qss-generated-slide:before{content:"";position:absolute;left:9%;top:10%;width:54px;height:5px;border-radius:99px;background:var(--accent,var(--green,#20ed6f))}.qss-generated-slide h1{position:relative;max-width:82%;margin:0;font:inherit;font-size:clamp(46px,5.2vw,84px);font-weight:750;line-height:1.06;letter-spacing:-.04em;text-wrap:balance}.qss-generated-slide ul{position:relative;max-width:76%;display:grid;gap:18px;margin:42px 0 0;padding:0;list-style:none}.qss-generated-slide li{position:relative;padding-left:25px;font-size:clamp(21px,2vw,32px);line-height:1.35;opacity:.82}.qss-generated-slide li:before{content:"";position:absolute;left:0;top:.55em;width:9px;height:9px;border-radius:50%;background:var(--accent,var(--green,#20ed6f))}.qss-generated-meta{position:absolute;right:5%;bottom:5%;font-size:15px;opacity:.44}</style>${sourceChromeSuppressionMarkup()}</head><body class="${escapeHtml(bodyClass)}"><section class="qss-generated-slide"><h1>${escapeHtml(slide.title)}</h1><ul>${items}</ul><span class="qss-generated-meta">${slideNumber} / ${totalSlides}</span></section>${generatedViewportFitMarkup()}</body></html>`;
}

function agentGeneratedSlideDocument(slide, slideNumber, totalSlides, stylePreset, anchorDocument) {
  if (slide.researchDesign) {
    return createQoderStyledSlideHtml({
      title: slide.title,
      text: slide.text,
      document: "",
      category: slide.category,
      slideNumber,
      totalSlides,
      researchDesign: slide.researchDesign,
    });
  }
  if (stylePreset === "preserve" && anchorDocument) {
    return inheritedGeneratedSlideDocument(slide, anchorDocument, slideNumber, totalSlides);
  }
  const sourceDocument = `<section data-qss-slide><h1>${escapeHtml(slide.title)}</h1>${slide.generatedBody.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</section>`;
  return createQoderStyledSlideHtml({
    title: slide.title,
    text: slide.text,
    document: sourceDocument,
    category: slide.category,
    slideNumber,
    totalSlides,
  });
}

function replaceVisibleBodyText(document, from, to) {
  const source = String(document ?? "");
  const bodyMatch = /<body\b[^>]*>/i.exec(source);
  if (!bodyMatch) return { document: source, replacementCount: 0 };
  const bodyEnd = source.toLowerCase().lastIndexOf("</body");
  if (bodyEnd <= bodyMatch.index) return { document: source, replacementCount: 0 };

  const escapedFrom = escapeHtml(from);
  const escapedTo = escapeHtml(to);
  let replacementCount = 0;
  const body = source.slice(bodyMatch.index, bodyEnd).replace(
    /<!--[^]*?-->|<(script|style|svg|template|noscript)\b[^>]*>[^]*?<\/\1>|>([^<]*)</gi,
    (match, blockedTag, textNode) => {
      if (blockedTag || typeof textNode !== "string") return match;
      const candidate = textNode.includes(from)
        ? from
        : escapedFrom !== from && textNode.includes(escapedFrom)
          ? escapedFrom
          : null;
      if (!candidate) return match;
      replacementCount += textNode.split(candidate).length - 1;
      return `>${textNode.split(candidate).join(escapedTo)}<`;
    },
  );
  return {
    document: `${source.slice(0, bodyMatch.index)}${body}${source.slice(bodyEnd)}`,
    replacementCount,
  };
}

const REMOVABLE_BLOCK_TAGS = new Set(["address", "article", "aside", "blockquote", "dd", "div", "dl", "dt", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "li", "main", "nav", "ol", "p", "pre", "section", "table", "tbody", "td", "th", "thead", "tr", "ul"]);
const VOID_HTML_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

function removeEnclosingBlock(source, matchIndex) {
  const tagPattern = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:"[^"]*"|'[^']*'|[^>"'])*>/g;
  const stack = [];
  let enclosing = null;
  let match;
  while ((match = tagPattern.exec(source)) !== null) {
    const tag = match[1].toLowerCase();
    if (VOID_HTML_TAGS.has(tag) || match[0].endsWith("/>")) continue;
    const isClosing = match[0].startsWith("</");
    if (match.index >= matchIndex) {
      if (!enclosing) {
        for (let index = stack.length - 1; index >= 0; index -= 1) {
          if (REMOVABLE_BLOCK_TAGS.has(stack[index].tag)) {
            enclosing = { ...stack[index], depth: 1 };
            break;
          }
        }
        if (!enclosing) return null;
      }
      if (tag === enclosing.tag) {
        enclosing.depth += isClosing ? -1 : 1;
        if (enclosing.depth === 0) {
          return source.slice(0, enclosing.start) + source.slice(tagPattern.lastIndex);
        }
      }
      continue;
    }
    if (isClosing) {
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index].tag === tag) {
          stack.length = index;
          break;
        }
      }
    } else {
      stack.push({ tag, start: match.index });
    }
  }
  return null;
}

function runtimeContentRemovalMarkup(target) {
  return `<script data-qss-agent-content-removal>(()=>{const target=${jsonForInlineScript(target)};const blockSelector="p,li,ul,ol,h1,h2,h3,h4,h5,h6,blockquote,figure,table,tr,section,article,aside,header,footer,nav,div";const removeMatches=()=>{if(!target||!document.body)return;const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);const nodes=[];let node;while((node=walker.nextNode()))nodes.push(node);for(const textNode of nodes){if(!textNode.nodeValue||!textNode.nodeValue.includes(target))continue;const parent=textNode.parentElement;if(!parent||parent.closest("script,style,noscript,template"))continue;(parent.closest(blockSelector)||parent).remove()}};const start=()=>{if(!document.body){window.setTimeout(start,0);return}removeMatches();if(typeof MutationObserver==="undefined")return;const observer=new MutationObserver(removeMatches);observer.observe(document.body,{subtree:true,childList:true,characterData:true});window.setTimeout(()=>observer.disconnect(),10000)};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start()})();</script>`;
}

export function applyHtmlRemovals(document, slide, removals) {
  let next = String(document ?? "");
  const applied = [];
  const skipped = [];
  for (const removal of removals.filter((item) => item?.slideId === slide.id)) {
    const target = typeof removal.target === "string" ? removal.target.trim() : "";
    if (target.length < 2) {
      skipped.push({ ...removal, reason: "invalid removal target" });
      continue;
    }
    const bodyStart = /<body\b[^>]*>/i.exec(next)?.index ?? 0;
    const candidates = [target, escapeHtml(target)];
    let removed = false;
    for (const candidate of candidates) {
      const matchIndex = next.indexOf(candidate, bodyStart);
      if (matchIndex < 0) continue;
      const withoutBlock = removeEnclosingBlock(next, matchIndex);
      if (withoutBlock !== null) {
        next = withoutBlock;
        applied.push({ slideId: slide.id, target, mode: "static" });
        removed = true;
      }
      break;
    }
    if (removed) continue;
    if ((typeof slide.text === "string" && slide.text.includes(target)) || next.includes(target) || next.includes(escapeHtml(target))) {
      next = injectBeforeBodyClose(next, runtimeContentRemovalMarkup(target));
      applied.push({ slideId: slide.id, target, mode: "runtime" });
      continue;
    }
    skipped.push({ ...removal, reason: "target text not found in slide" });
  }
  return { document: next, applied, skipped };
}

function runtimeTextReplacementMarkup(from, to) {
  return `<script data-qss-agent-text-edit>(()=>{const from=${jsonForInlineScript(from)},to=${jsonForInlineScript(to)};const replace=()=>{if(!from||!document.body)return;const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);const nodes=[];let node;while((node=walker.nextNode()))nodes.push(node);for(const textNode of nodes){const parent=textNode.parentElement;if(parent?.closest("script,style,noscript,textarea,template"))continue;if(textNode.nodeValue?.includes(from))textNode.nodeValue=textNode.nodeValue.split(from).join(to)}};const start=()=>{if(!document.body){window.setTimeout(start,0);return}replace();if(typeof MutationObserver==="undefined")return;const observer=new MutationObserver(replace);observer.observe(document.body,{subtree:true,childList:true,characterData:true});window.setTimeout(()=>observer.disconnect(),10000)};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start()})();</script>`;
}

function applyHtmlReplacements(document, slide, replacements) {
  let next = document;
  const applied = [];
  const skipped = [];
  for (const replacement of replacements.filter((item) => item?.slideId === slide.id)) {
    const from = typeof replacement.from === "string" ? replacement.from.trim() : "";
    const to = typeof replacement.to === "string" ? replacement.to.trim() : "";
    if (!from || !to) {
      skipped.push({ ...replacement, reason: "invalid replacement" });
      continue;
    }
    const structuredAttribute = `data-qss-text="${escapeHtml(from)}"`;
    const attributeIndex = next.indexOf(structuredAttribute);
    if (attributeIndex >= 0) {
      const openingStart = next.lastIndexOf("<div", attributeIndex);
      const openingEnd = next.indexOf(">", attributeIndex);
      const closingStart = next.indexOf("</div>", openingEnd);
      if (openingStart >= 0 && openingEnd >= 0 && closingStart >= 0) {
        const opening = next.slice(openingStart, openingEnd + 1).replace(structuredAttribute, `data-qss-text="${escapeHtml(to)}"`);
        const inner = next.slice(openingEnd + 1, closingStart);
        const inheritedRunStyle = inner.match(/<span\s+style="([^"]*)"/i)?.[1] ?? "";
        const replacementContent = `<p style="margin:0;line-height:1.15;white-space:pre-wrap"><span style="${inheritedRunStyle}">${escapeHtml(to)}</span></p>`;
        next = `${next.slice(0, openingStart)}${opening}${replacementContent}${next.slice(closingStart)}`;
        applied.push({ slideId: slide.id, from, to });
        continue;
      }
    }
    const visibleReplacement = replaceVisibleBodyText(next, from, to);
    if (visibleReplacement.replacementCount > 0) {
      next = visibleReplacement.document;
      applied.push({ slideId: slide.id, from, to });
      continue;
    }
    if (typeof slide.text === "string" && slide.text.includes(from)) {
      next = injectBeforeBodyClose(next, runtimeTextReplacementMarkup(from, to));
      applied.push({ slideId: slide.id, from, to });
      continue;
    }
    skipped.push({ ...replacement, reason: "source text not found in HTML" });
  }
  return { document: next, applied, skipped };
}

function titleAfterReplacements(slide, replacements) {
  return replacements
    .filter((item) => item?.slideId === slide.id && typeof item.from === "string" && typeof item.to === "string")
    .reduce((title, item) => title.replace(item.from, item.to), slide.title);
}

function runtimeSourcePath(deckRoot, slide) {
  if (slide.runtime?.mode === "keyboard") return path.resolve(deckRoot, "source.html");
  if (slide.runtime?.mode !== "embedded" || typeof slide.runtime.sourceFile !== "string") return null;
  const candidate = path.resolve(deckRoot, slide.runtime.sourceFile);
  return candidate.startsWith(`${deckRoot}${path.sep}`) ? candidate : null;
}

export async function assembleHtmlDeck(input) {
  const orderedSelection = normalizeOrder(input.selection, input.plan);
  const assemblyItems = insertPlanAdditions(orderedSelection, input.plan, input.deckName);
  const replacements = Array.isArray(input.plan?.replacements) ? input.plan.replacements : [];
  const removals = Array.isArray(input.plan?.removals) ? input.plan.removals : [];
  const appliedRemovals = [];
  const skippedRemovals = [];
  const previewDir = path.join(input.outputDir, "previews");
  await fs.mkdir(previewDir, { recursive: true });
  const assembledSlides = [];
  const appliedEdits = [];
  const skippedEdits = [];
  const stylePreset = normalizeStylePreset(input.stylePreset ?? input.plan?.stylePreset);
  const runtimePreviewSources = new Map();
  const sourceDocuments = new Map();
  const generatedSlideDocuments = [];
  const nativeSections = [];
  let slimmedFontFaces = 0;
  let slimmedFontBytes = 0;
  const slimmedSources = new Set();

  for (const slide of orderedSelection) {
    const deckRoot = path.resolve(input.libraryRoot, slide.deckId);
    const sourcePath = runtimeSourcePath(deckRoot, slide)
      ?? path.resolve(deckRoot, "slides", `slide-${slide.slideNumber}.html`);
    if (!sourcePath.startsWith(`${deckRoot}${path.sep}`)) throw new Error(`Invalid source path for ${slide.id}`);
    sourceDocuments.set(slide.id, await fs.readFile(sourcePath, "utf8"));
  }

  for (const [index, slide] of assemblyItems.entries()) {
    if (slide.isAgentGenerated) {
      const anchorDocument = sourceDocuments.get(slide.afterSlideId) ?? sourceDocuments.get(orderedSelection.at(-1)?.id);
      const finalDocument = agentGeneratedSlideDocument(slide, index + 1, assemblyItems.length, stylePreset, anchorDocument);
      const previewName = `slide-${index + 1}.html`;
      await fs.writeFile(path.join(previewDir, previewName), finalDocument);
      assembledSlides.push({ ...slide, slideNumber: index + 1, document: finalDocument });
      generatedSlideDocuments.push({ ...slide, document: finalDocument, assemblyIndex: index });
      if (stylePreset === "qoder-default") {
        nativeSections.push(renderQoderSlideSection({
          title: slide.title,
          text: slide.text,
          document: "",
          category: slide.category,
          slideNumber: index + 1,
          totalSlides: assemblyItems.length,
          researchDesign: slide.researchDesign ?? null,
        }));
      }
      continue;
    }
    const htmlPath = path.resolve(input.libraryRoot, slide.deckId, "slides", `slide-${slide.slideNumber}.html`);
    const deckRoot = path.resolve(input.libraryRoot, slide.deckId);
    if (!htmlPath.startsWith(`${deckRoot}${path.sep}`)) throw new Error(`Invalid slide path for ${slide.id}`);
    const runtimePath = runtimeSourcePath(deckRoot, slide);
    const isRuntimeSlide = Boolean(runtimePath);
    const sourcePath = runtimePath ?? htmlPath;
    if (isRuntimeSlide && !sourcePath.startsWith(`${deckRoot}${path.sep}`)) throw new Error(`Invalid runtime source path for ${slide.id}`);
    const document = sourceDocuments.get(slide.id) ?? await fs.readFile(sourcePath, "utf8");
    const edited = applyHtmlReplacements(document, slide, replacements);
    appliedEdits.push(...edited.applied);
    skippedEdits.push(...edited.skipped);
    const removalResult = applyHtmlRemovals(edited.document, slide, removals);
    appliedRemovals.push(...removalResult.applied);
    skippedRemovals.push(...removalResult.skipped);
    const removedDocument = removalResult.document;
    const slimmed = stylePreset === "preserve" ? stripHeavyEmbeddedFonts(removedDocument) : { document: removedDocument, faces: 0, savedBytes: 0 };
    const slimSourceKey = `${removedDocument.length}:${removedDocument.slice(0, 240)}`;
    if (slimmed.faces && !slimmedSources.has(slimSourceKey)) {
      slimmedSources.add(slimSourceKey);
      slimmedFontFaces += slimmed.faces;
      slimmedFontBytes += slimmed.savedBytes;
    }
    const slimmedDocument = slimmed.document;
    const patchedSourceDocument = applyEditorPatches(slimmedDocument, slide.editorPatches);
    const styledInput = stylePreset === "qoder-default"
      ? {
        title: titleAfterReplacements(slide, replacements),
        text: textFromHtml(removedDocument) || slide.text,
        document: removedDocument,
        category: slide.category,
        slideNumber: index + 1,
        totalSlides: assemblyItems.length,
      }
      : null;
    if (styledInput) nativeSections.push(renderQoderSlideSection(styledInput));
    const finalDocument = styledInput
      ? createQoderStyledSlideHtml(styledInput)
      : isRuntimeSlide
        ? createRuntimeSlideDocument(slimmedDocument, slide.runtime.index, slide.editorPatches)
        : applyEditorPatches(suppressSourceChrome(slimmedDocument), slide.editorPatches);
    const previewName = `slide-${index + 1}.html`;
    let previewDocument = finalDocument;
    if (isRuntimeSlide && stylePreset === "preserve") {
      let runtimePreviewName = runtimePreviewSources.get(patchedSourceDocument);
      if (!runtimePreviewName) {
        runtimePreviewName = `runtime-source-${runtimePreviewSources.size + 1}.html`;
        runtimePreviewSources.set(patchedSourceDocument, runtimePreviewName);
        await fs.writeFile(path.join(previewDir, runtimePreviewName), createRuntimeQueryDocument(patchedSourceDocument));
      }
      previewDocument = runtimeSlideFrameDocument({
        title: titleAfterReplacements(slide, replacements),
        sourceUrl: `./${runtimePreviewName}?qss-slide=${slide.runtime.index}`,
      });
    }
    await fs.writeFile(path.join(previewDir, previewName), previewDocument);
    assembledSlides.push({
      ...slide,
      document: finalDocument,
      ...(isRuntimeSlide && stylePreset === "preserve" ? { runtimeSource: slimmedDocument } : {}),
    });
  }

  const settings = normalizeShellSettings(input.shellSettings);
  const html = stylePreset === "qoder-default"
    ? buildQoderNativeDeckShell({ title: input.deckName, slides: assembledSlides, settings, sections: nativeSections })
    : buildDeckShell({ title: input.deckName, slides: assembledSlides, settings });
  await fs.writeFile(input.outputPath, html);
  return {
    slideCount: assembledSlides.length,
    orderedSlideIds: assembledSlides.map((slide) => slide.id),
    appliedEdits,
    addedSlides: assembledSlides.filter((slide) => slide.isAgentGenerated).length,
    skippedEdits,
    previewFiles: assembledSlides.map((_slide, index) => `slide-${index + 1}.html`),
    slimmedFonts: { faces: slimmedFontFaces, savedBytes: slimmedFontBytes },
    appliedRemovals,
    skippedRemovals,
    shellSettings: settings,
    stylePreset,
    generatedSlideDocuments,
    researchSources: [...new Set(generatedSlideDocuments.flatMap((slide) => slide.researchDesign?.sourceUrls ?? []))],
    renderViewport: H5_RENDER_VIEWPORT,
  };
}
