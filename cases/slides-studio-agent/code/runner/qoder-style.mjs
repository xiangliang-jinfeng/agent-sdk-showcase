import { QODER_FONT_FACE_CSS, QODER_THEME_TOKENS_CSS } from "./qoder-theme.mjs";

const DEFAULT_STYLE = "qoder-default";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeEntities(value) {
  const entities = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"' };
  return String(value ?? "")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([a-f0-9]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => entities[name.toLowerCase()] ?? match);
}

function textFromDocument(value) {
  return decodeEntities(String(value ?? "")
    .replace(/<!--[^]*?-->/g, " ")
    .replace(/<head\b[^>]*>[^]*?<\/head>/gi, " ")
    .replace(/<(script|style|svg)\b[^>]*>[^]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|h[1-6]|li|td|th)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function firstDataImage(document) {
  const matches = [...String(document ?? "").matchAll(/<img\b[^>]*\bsrc\s*=\s*["'](data:image\/(?:png|jpe?g|webp|gif);base64,[^"']+)["'][^>]*>/gi)];
  return matches.map((match) => match[1]).find((source) => source.length > 1_500) ?? null;
}

function truncate(value, maximum) {
  const text = String(value ?? "").trim();
  return text.length > maximum ? `${text.slice(0, Math.max(1, maximum - 1)).trim()}…` : text;
}

function displayTitle(value) {
  return String(value ?? "")
    .replace(/([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function contentLines(text, title) {
  const normalizedTitle = String(title ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const compactTitle = normalizedTitle.replace(/[^\p{L}\p{N}]+/gu, "");
  const seen = new Set();
  return String(text ?? "")
    .split(/\n+/)
    .map((line) => line
      .replace(/^\s*(?:(?:[•·▪◦‣⁃\-–—]+)|(?:\d{1,2}[.)、]))\s*/, "")
      .replace(/\s+/g, " ")
      .trim())
    .filter((line) => {
      if (!line || line.length < 2) return false;
      const key = line.toLowerCase();
      const compactKey = key.replace(/[^\p{L}\p{N}]+/gu, "");
      if (key === normalizedTitle || seen.has(key)) return false;
      const minimumFragmentLength = /^[\p{Script=Han}]+$/u.test(compactKey) ? 2 : 3;
      if (compactKey.length >= minimumFragmentLength && compactTitle.includes(compactKey)) return false;
      if (/^(?:qoder|build\s+(?:with|on)|source\s+visual|[.·•—–_-]+)$/i.test(key)) return false;
      seen.add(key);
      return true;
    })
    .map((line) => truncate(line, 150))
    .slice(0, 8);
}

function accentedTitle(title) {
  const source = truncate(displayTitle(title) || "Untitled Slide", 96);
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    const accentCount = Math.min(3, Math.max(1, Math.ceil(words.length * 0.34)));
    const split = words.length - accentCount;
    return `${escapeHtml(words.slice(0, split).join(" "))}<br><em>${escapeHtml(words.slice(split).join(" "))}</em>`;
  }
  const characters = [...source];
  if (characters.length >= 7) {
    const split = Math.max(2, Math.floor(characters.length * 0.54));
    return `${escapeHtml(characters.slice(0, split).join(""))}<br><em>${escapeHtml(characters.slice(split).join(""))}</em>`;
  }
  return escapeHtml(source);
}

function titleLengthClass(title, longAt, hugeAt) {
  const length = [...displayTitle(title)].length;
  if (length > hugeAt) return " is-huge-title";
  if (length > longAt) return " is-long-title";
  return "";
}

function eyebrow(label, index = 0) {
  return `<div class="qoder-eyebrow reveal" style="--i:${index}"><i></i><span>${escapeHtml(label)}</span></div>`;
}

function orbitField() {
  return `<span class="qoder-field-signal"></span><span class="qoder-orbit one"></span><span class="qoder-orbit two"></span>`;
}

function splitLine(line) {
  const match = /^(.{2,26}?)\s*(?:：|:\s)\s*(.{2,})$/u.exec(line);
  if (match) return { head: match[1], rest: match[2] };
  return { head: line, rest: "" };
}

function renderHeroSection({ title, lines, image, extraClass }) {
  const subtitle = lines[0] ?? "";
  const detail = lines.slice(1, 3).join(" · ");
  const visual = image
    ? `<figure class="qoder-source-visual"><img src="${image}" alt=""></figure>`
    : `<div class="qoder-field" aria-hidden="true">${orbitField()}</div>`;
  return `<section class="slide qoder-hero${extraClass}">
    <div class="qoder-hero-copy">
      <p class="qoder-kicker reveal" style="--i:0">QODER · PRESENTATION</p>
      <h1 class="reveal${titleLengthClass(title, 14, 26)}" style="--i:1">${accentedTitle(title)}</h1>
      ${subtitle ? `<p class="qoder-hero-subtitle reveal" style="--i:2">${escapeHtml(subtitle)}</p>` : ""}
      ${detail ? `<p class="qoder-hero-detail reveal" style="--i:3">${escapeHtml(detail)}</p>` : ""}
      <span class="qoder-status-pill reveal" style="--i:4"><i></i>SELF-CONTAINED HTML SLIDES</span>
    </div>
    <div class="qoder-hero-visual reveal" style="--i:2">${visual}</div>
  </section>`;
}

function renderCards(lines, startIndex) {
  return lines.map((line, index) => {
    const { head, rest } = splitLine(line);
    return `<article class="qoder-card reveal" style="--i:${startIndex + index}">
      <div class="qoder-card-top"><span>${String(index + 1).padStart(2, "0")}</span><i>◇</i></div>
      <h3>${escapeHtml(head)}</h3>
      ${rest ? `<p>${escapeHtml(rest)}</p>` : ""}
    </article>`;
  }).join("");
}

function renderContentBody(lines) {
  if (!lines.length) {
    return `<div class="qoder-grid cols-3 is-empty" aria-hidden="true"><i></i><i></i><i></i></div>`;
  }
  if (lines.length === 1) {
    return `<div class="qoder-thesis reveal" style="--i:1"><span>→</span><p>${escapeHtml(lines[0])}</p></div>`;
  }
  const columns = lines.length === 2 ? 2 : lines.length === 4 ? 2 : lines.length <= 6 ? 3 : 4;
  const dense = lines.length >= 5 ? " is-dense" : "";
  return `<div class="qoder-grid cols-${columns}${dense}">${renderCards(lines, 1)}</div>`;
}

function renderContentSection({ title, lines, category, extraClass }) {
  const useSubtitle = lines.length >= 2 && [...lines[0]].length > 48;
  const subtitle = useSubtitle ? lines[0] : "";
  const bodyLines = useSubtitle ? lines.slice(1) : lines;
  return `<section class="slide qoder-content${extraClass}">
    <header class="qoder-heading reveal" style="--i:0">
      ${eyebrow(`QODER · ${category === "内容" ? "STORY" : category || "SLIDE"}`)}
      <h2 class="${titleLengthClass(title, 18, 28).trim()}">${accentedTitle(title)}</h2>
      ${subtitle ? `<p class="qoder-subtitle">${escapeHtml(subtitle)}</p>` : ""}
    </header>
    ${renderContentBody(bodyLines)}
  </section>`;
}

function renderClosingSection({ title, lines, extraClass }) {
  const detail = lines.slice(0, 2).join(" · ");
  return `<section class="slide qoder-closing${extraClass}">
    <div class="qoder-field qoder-closing-field" aria-hidden="true">${orbitField()}</div>
    <span class="qoder-status-pill reveal" style="--i:0"><i></i>QODER · CLOSE</span>
    <h2 class="reveal${titleLengthClass(title, 12, 22)}" style="--i:1">${accentedTitle(title)}</h2>
    ${detail ? `<p class="reveal" style="--i:2">${escapeHtml(detail)}</p>` : ""}
  </section>`;
}

function sourceHost(value) {
  try {
    return new URL(value).hostname.replace(/^www\./i, "");
  } catch {
    return String(value ?? "");
  }
}

function renderResearchSection({ title, research, extraClass }) {
  const highlights = (Array.isArray(research.highlights) ? research.highlights : []).map((item, index) => `<article class="qoder-card reveal" style="--i:${index + 1}">
      <div class="qoder-card-top"><span>${escapeHtml(item.label || String(index + 1).padStart(2, "0"))}</span><i>◇</i></div>
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.description)}</p>
    </article>`).join("");
  const metrics = (Array.isArray(research.metrics) && research.metrics.length)
    ? `<div class="qoder-research-metrics reveal" style="--i:2">${research.metrics.map((metric) => `<div><strong>${escapeHtml(metric.value)}</strong><span>${escapeHtml(metric.label)}</span></div>`).join("")}</div>`
    : "";
  const quote = research.quote
    ? `<blockquote class="qoder-research-quote reveal" style="--i:3"><p>${escapeHtml(research.quote)}</p></blockquote>`
    : "";
  const sourceUrls = Array.isArray(research.sourceUrls) ? research.sourceUrls : [];
  const sources = sourceUrls.length
    ? `<div class="qoder-research-sources reveal" style="--i:4"><span>SOURCES · VERIFIED ON WEB</span>${sourceUrls.map((url, index) => `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer"><em>${String(index + 1).padStart(2, "0")}</em><b>${escapeHtml(sourceHost(url))}</b><i>↗</i></a>`).join("")}</div>`
    : "";
  const columns = (research.highlights?.length ?? 0) <= 2 ? 1 : 2;
  return `<section class="slide qoder-content qoder-research${extraClass}" data-qss-generated-research>
    <header class="qoder-heading reveal" style="--i:0">
      ${eyebrow(research.eyebrow || "RESEARCH BRIEF")}
      <h2 class="${titleLengthClass(title, 18, 28).trim()}">${accentedTitle(title)}</h2>
      ${research.subtitle ? `<p class="qoder-subtitle">${escapeHtml(research.subtitle)}</p>` : ""}
    </header>
    <div class="qoder-research-main">
      <div class="qoder-grid cols-${columns}">${highlights}</div>
      <aside class="qoder-research-aside">${metrics}${quote}${sources}</aside>
    </div>
  </section>`;
}

export const QODER_SLIDE_CSS = `.reveal{min-width:0;opacity:0}
.slide.is-active .reveal{animation:qoder-reveal-up var(--dur-reveal) var(--ease-deck) both;animation-delay:calc(90ms + var(--i,0)*85ms)}
@keyframes qoder-reveal-up{0%{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
.slide{position:relative;flex:0 0 100vw;width:100vw;height:100dvh;overflow:hidden;color:var(--white);font-family:var(--font-body);background:linear-gradient(90deg,#ffffff05 1px,transparent 1px) 0 0/12.5vw 100%,radial-gradient(circle at 88% 8%,#20e46b09,transparent 26%),var(--ink)}
.slide h1,.slide h2,.slide h3,.slide p{margin:0}
.slide h1 em,.slide h2 em{color:var(--green);font-style:normal}
.qoder-eyebrow{display:flex;align-items:center;gap:12px;margin-bottom:14px;color:var(--muted);font-size:clamp(12px,.95vw,16px);font-weight:700;letter-spacing:var(--ls-label);text-transform:uppercase;font-family:var(--font-brand)}
.qoder-eyebrow>i{width:22px;height:2px;background:var(--green)}
.qoder-content{display:flex;flex-direction:column;padding:clamp(76px,11dvh,124px) clamp(40px,6vw,116px) clamp(48px,8dvh,92px)}
.qoder-heading{max-width:min(84vw,1400px);margin-bottom:clamp(20px,4.4dvh,46px)}
.qoder-heading h2{font-size:clamp(38px,min(4.6vw,8dvh),76px);font-weight:700;letter-spacing:-.045em;line-height:1.02;text-wrap:balance}
.qoder-heading h2.is-long-title{font-size:clamp(32px,min(3.7vw,6.8dvh),60px)}
.qoder-heading h2.is-huge-title{font-size:clamp(26px,min(3vw,5.6dvh),48px)}
.qoder-subtitle{max-width:min(74vw,1180px);margin-top:16px;color:var(--muted);font-size:clamp(15px,min(1.45vw,2.6dvh),25px);font-weight:300;line-height:1.42}
.qoder-grid{flex:1;min-height:0;display:grid;gap:clamp(10px,1vw,18px);align-content:stretch}
.qoder-grid.cols-2{grid-template-columns:repeat(2,1fr)}
.qoder-grid.cols-3{grid-template-columns:repeat(3,1fr)}
.qoder-grid.cols-4{grid-template-columns:repeat(4,1fr)}
.qoder-grid.is-empty>i{border:1px dashed var(--card-line);border-radius:var(--radius-card)}
.qoder-card{position:relative;min-width:0;display:flex;flex-direction:column;padding:clamp(16px,1.8vw,28px);border:1px solid var(--card-line);border-radius:var(--radius-card);background:linear-gradient(145deg,#ffffff06,transparent 55%),var(--card);overflow:hidden}
.qoder-card-top{display:flex;justify-content:space-between;align-items:center;color:var(--subtle);font-size:clamp(10px,.85vw,13px);letter-spacing:.12em;font-family:var(--font-brand)}
.qoder-card-top i{font-style:normal;color:var(--green);opacity:.75}
.qoder-card h3{margin-top:clamp(24px,6dvh,54px);color:var(--white);font-size:clamp(19px,min(1.9vw,3.4dvh),30px);font-weight:400;letter-spacing:-.03em;line-height:1.14;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.qoder-card p{margin-top:10px;color:var(--muted);font-size:clamp(13px,min(1.2vw,2.2dvh),19px);line-height:1.45;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.qoder-grid.is-dense .qoder-card{padding:clamp(13px,1.35vw,22px)}
.qoder-grid.is-dense .qoder-card h3{margin-top:clamp(14px,3dvh,26px);font-size:clamp(15px,min(1.4vw,2.6dvh),22px)}
.qoder-grid.is-dense .qoder-card p{font-size:clamp(11px,min(1vw,1.9dvh),15px);line-height:1.4}
.qoder-thesis{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:18px;align-self:start;width:100%;min-height:clamp(64px,9dvh,86px);margin-top:8px;padding:clamp(14px,1.7dvh,18px) clamp(16px,1.6vw,24px);border-radius:var(--radius-card);color:var(--ink);background:var(--green)}
.qoder-thesis span{font-size:clamp(19px,1.7vw,26px);font-weight:700}
.qoder-thesis p{font-size:clamp(17px,min(1.6vw,2.9dvh),25px);font-weight:500;line-height:1.3}
.qoder-hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,34vw);align-items:center;gap:clamp(30px,4vw,64px);padding:clamp(70px,10dvh,110px) clamp(44px,6.8vw,128px)}
.qoder-hero:before{content:"";position:absolute;inset:-12% -6%;z-index:0;pointer-events:none;background:radial-gradient(42% 46% at 8% 92%,#20e46b12,transparent 70%),radial-gradient(38% 42% at 96% 6%,#20e46b0d,transparent 70%)}
.qoder-hero-copy{position:relative;z-index:1;min-width:0}
.qoder-kicker{display:flex;align-items:center;gap:14px;margin-bottom:clamp(14px,2.4dvh,22px);color:#ffffff75;font-size:clamp(12px,min(1.05vw,1.9dvh),17px);font-weight:700;letter-spacing:.17em;text-transform:uppercase;font-family:var(--font-brand)}
.qoder-kicker:before{content:"";width:32px;height:1px;background:var(--green);box-shadow:0 0 12px #20e46b80}
.qoder-hero h1{color:var(--white);font-size:clamp(52px,min(6.4vw,11.5dvh),112px);font-weight:800;letter-spacing:-.015em;line-height:.9;text-wrap:balance}
.qoder-hero h1.is-long-title{font-size:clamp(42px,min(5vw,9dvh),86px)}
.qoder-hero h1.is-huge-title{font-size:clamp(32px,min(3.8vw,7dvh),64px)}
.qoder-hero-subtitle{margin-top:clamp(18px,3.5dvh,32px);color:#ffffffa3;font-size:clamp(19px,min(1.9vw,3.4dvh),30px);font-weight:300;line-height:1.35}
.qoder-hero-detail{max-width:min(40vw,600px);margin-top:clamp(14px,2.6dvh,24px);color:#ffffff70;font-size:clamp(14px,min(1.25vw,2.3dvh),20px);line-height:1.55}
.qoder-status-pill{display:inline-flex;align-items:center;gap:10px;width:max-content;max-width:100%;margin-top:clamp(20px,3.8dvh,34px);padding:9px 14px;border:1px solid #ffffff26;border-radius:999px;color:#ffffff9e;font-size:clamp(10px,min(.9vw,1.6dvh),14px);font-weight:700;letter-spacing:.12em;text-transform:uppercase;font-family:var(--font-brand)}
.qoder-status-pill>i{width:7px;height:7px;border-radius:50%;background:var(--green);box-shadow:0 0 0 5px #20e46b17}
.qoder-hero-visual{position:relative;z-index:1;height:min(66dvh,600px)}
.qoder-hero .qoder-field{inset:auto;left:50%;top:50%;width:min(32vw,64dvh,560px);aspect-ratio:1;height:auto;transform:translate(-50%,-50%)}
.qoder-field{position:absolute;inset:0}
.qoder-field:before{content:"";position:absolute;inset:8%;border-radius:50%;background:radial-gradient(circle at 43% 44%,#2a7e43,#173b26 43%,#0c1710 70%);opacity:.78}
.qoder-field-signal{position:absolute;inset:-30%;background:repeating-conic-gradient(from 224deg,transparent 0deg 2.8deg,#d8f4d629 3deg 3.4deg);opacity:.38;-webkit-mask-image:radial-gradient(circle,#000 0 32%,transparent 74%);mask-image:radial-gradient(circle,#000 0 32%,transparent 74%);animation:qoder-field-drift 22s linear infinite}
@keyframes qoder-field-drift{to{transform:rotate(12deg) scale(1.04)}}
.qoder-orbit{position:absolute;border:1px solid #20e46b2e;border-radius:50%}
.qoder-orbit.one{inset:0;animation:qoder-orbit-pulse 7s ease-in-out infinite}
.qoder-orbit.two{inset:18%;animation:qoder-orbit-pulse 7s ease-in-out 1.2s infinite reverse}
@keyframes qoder-orbit-pulse{50%{opacity:.55;transform:scale(1.04)}}
.qoder-source-visual{position:relative;margin:0;padding:clamp(12px,1.3vw,20px);border:1px solid var(--card-line);border-radius:var(--radius-lg);background:linear-gradient(145deg,#ffffff06,transparent 55%),var(--card);box-shadow:0 34px 90px #00000059}
.qoder-source-visual img{display:block;width:100%;height:min(56dvh,470px);object-fit:contain;background:#080908;border-radius:var(--radius-sm)}
.qoder-closing{display:flex;flex-direction:column;justify-content:center;padding:clamp(70px,10dvh,110px) clamp(48px,7.5vw,140px)}
.qoder-closing-field{inset:auto;right:1%;top:50%;width:min(43vw,680px);aspect-ratio:1;height:auto;transform:translateY(-50%)}
.qoder-closing .qoder-status-pill{position:relative;z-index:2;margin-top:0}
.qoder-closing h2{position:relative;z-index:2;max-width:min(72vw,1120px);margin-top:clamp(16px,2.9dvh,26px);font-size:clamp(56px,min(7.8vw,13.5dvh),148px);font-weight:700;letter-spacing:-.03em;line-height:.94;text-wrap:balance}
.qoder-closing h2.is-long-title{font-size:clamp(44px,min(6vw,10.5dvh),110px)}
.qoder-closing h2.is-huge-title{font-size:clamp(34px,min(4.6vw,8.2dvh),82px)}
.qoder-closing p{position:relative;z-index:2;max-width:min(52vw,780px);margin-top:clamp(18px,3.6dvh,32px);color:#ffffff87;font-size:clamp(16px,min(1.65vw,3dvh),26px);line-height:1.38}
.qoder-grid.cols-1{grid-template-columns:1fr}
.qoder-research-main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1.6fr) minmax(260px,26vw);gap:clamp(12px,1.2vw,20px)}
.qoder-research-main>.qoder-grid{min-height:0}
.qoder-research-aside{min-height:0;display:flex;flex-direction:column;gap:clamp(10px,1vw,16px)}
.qoder-research-metrics{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border:1px solid var(--card-line);border-radius:var(--radius-card);background:linear-gradient(145deg,#ffffff06,transparent 55%),var(--card);overflow:hidden}
.qoder-research-metrics>div{min-width:0;padding:clamp(12px,1.4vw,20px) clamp(10px,1.1vw,16px)}
.qoder-research-metrics>div+div{border-left:1px solid var(--card-line)}
.qoder-research-metrics strong{display:block;color:var(--green);font-family:var(--font-brand);font-size:clamp(20px,min(1.9vw,3.4dvh),30px);line-height:1;letter-spacing:-.02em}
.qoder-research-metrics span{display:block;margin-top:7px;font-size:clamp(10px,.78vw,12px);line-height:1.3;opacity:.55}
.qoder-research-quote{margin:0;padding:clamp(14px,1.5vw,20px) clamp(15px,1.5vw,22px);border-radius:var(--radius-card);color:var(--ink);background:var(--green)}
.qoder-research-quote p{font-size:clamp(13px,min(1.1vw,2dvh),17px);font-weight:600;line-height:1.38}
.qoder-research-sources{display:grid;align-content:end;margin-top:auto}
.qoder-research-sources>span{margin-bottom:6px;font-size:clamp(10px,.75vw,12px);font-weight:700;letter-spacing:var(--ls-label);text-transform:uppercase;opacity:.45;font-family:var(--font-brand)}
.qoder-research-sources a{display:flex;align-items:center;gap:10px;min-width:0;padding:8px 0;border-top:1px solid var(--card-line);color:inherit;font-size:clamp(11px,.85vw,13px);text-decoration:none}
.qoder-research-sources a em{color:var(--green);font-style:normal;font-weight:700;font-family:var(--font-brand)}
.qoder-research-sources a b{overflow:hidden;font-weight:400;text-overflow:ellipsis;white-space:nowrap;opacity:.75}
.qoder-research-sources a i{margin-left:auto;font-style:normal;opacity:.5}
.qoder-research .qoder-card h3{margin-top:clamp(18px,4dvh,36px);font-size:clamp(17px,min(1.6vw,2.9dvh),26px)}
.qoder-research .qoder-card p{font-size:clamp(12px,min(1.05vw,1.9dvh),16px);-webkit-line-clamp:3}
@media(prefers-reduced-motion:reduce){.slide *{animation:none!important;transition:none!important}.reveal{opacity:1}}`;

export function normalizeStylePreset(value) {
  return value === DEFAULT_STYLE ? DEFAULT_STYLE : "preserve";
}

export function promptRequestsQoderStyle(prompt) {
  return /(?:qoder|默认|统一|参考).{0,10}(?:视觉|风格|样式|style)|(?:视觉|风格|样式).{0,10}(?:qoder|默认|统一)|restyle|default\s+style/i.test(String(prompt ?? ""));
}

export function renderQoderSlideSection({ title, text, document, category, slideNumber, totalSlides, extraClass = "", researchDesign = null }) {
  if (researchDesign) return renderResearchSection({ title, research: researchDesign, extraClass });
  const sourceText = textFromDocument(document) || String(text ?? "");
  const lines = contentLines(sourceText, title);
  const image = firstDataImage(document);
  const isCover = category === "封面" || Number(slideNumber) === 1;
  const isClosing = category === "收尾" || (Number(totalSlides) > 1 && Number(slideNumber) === Number(totalSlides));
  if (isCover) return renderHeroSection({ title, lines, image, extraClass });
  if (isClosing) return renderClosingSection({ title, lines, extraClass });
  return renderContentSection({ title, lines, category, extraClass });
}

export function createQoderStyledSlideHtml({ title, text, document, category, slideNumber, totalSlides, researchDesign = null }) {
  const section = renderQoderSlideSection({ title, text, document, category, slideNumber, totalSlides, researchDesign, extraClass: " is-active" });
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="Qoder Slides Studio Style Transformer">
<meta name="qss-style-preset" content="qoder-default">
<meta name="qss-conversion-mode" content="semantic-html5">
<title>${escapeHtml(title)}</title>
<style data-qss-qoder-fonts>${QODER_FONT_FACE_CSS}</style>
<style>
:root{color-scheme:dark;${QODER_THEME_TOKENS_CSS}}
*{box-sizing:border-box}
html,body{width:100%;height:100%;margin:0;overflow:hidden;background:var(--ink);color:var(--white);font-family:var(--font-body);font-weight:400;-webkit-font-smoothing:antialiased;text-rendering:optimizelegibility}
${QODER_SLIDE_CSS}
</style>
</head>
<body data-qss-slide data-qss-style="qoder-default">
${section}
</body>
</html>`;
}
