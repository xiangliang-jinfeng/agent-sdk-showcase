function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeCssString(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function compactStyle(entries) {
  return entries
    .filter((entry) => entry[1] !== undefined && entry[1] !== null && entry[1] !== "")
    .map(([property, value]) => `${property}:${value}`)
    .join(";");
}

function themeColor(value, theme = {}) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "object") {
    return themeColor(value.color ?? value.fill ?? value.value, theme);
  }
  const source = String(value).trim();
  if (!source || source === "none") return "transparent";
  if (/^(?:#|rgb|hsl|oklch|color\(|transparent|currentColor)/i.test(source)) return source;
  const aliases = {
    tx1: "dk1",
    tx2: "dk2",
    bg1: "lt1",
    bg2: "lt2",
  };
  return theme?.colors?.[source] ?? theme?.colors?.[aliases[source]] ?? source;
}

function assetLookup(assets, assetId) {
  if (!assetId) return null;
  if (assets instanceof Map) return assets.get(assetId) ?? null;
  return assets?.[assetId] ?? null;
}

function assetDataUri(assets, assetReference) {
  const asset = assetLookup(assets, assetReference?.assetId);
  if (!asset) return null;
  if (typeof asset.dataUri === "string") return asset.dataUri;
  const bytes = asset.data ?? asset.bytes;
  if (!bytes) return null;
  const contentType = asset.contentType ?? assetReference?.contentType ?? "application/octet-stream";
  return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}

function bboxStyle(bbox, zIndex, rotation = 0) {
  const [left, top, width, height] = Array.isArray(bbox) ? bbox : [0, 0, 0, 0];
  return compactStyle([
    ["left", `${finite(left)}px`],
    ["top", `${finite(top)}px`],
    ["width", `${Math.max(0, finite(width))}px`],
    ["height", `${Math.max(0, finite(height))}px`],
    ["z-index", zIndex],
    ["transform", finite(rotation) ? `rotate(${finite(rotation)}deg)` : undefined],
  ]);
}

function geometryStyle(element, theme) {
  const geometry = String(element.geometry ?? "rect").toLowerCase();
  const width = finite(element.bbox?.[2]);
  const height = finite(element.bbox?.[3]);
  const radius = Math.max(4, Math.min(width, height) * 0.08);
  let borderRadius;
  let clipPath;
  if (/ellipse|circle|arc/.test(geometry)) borderRadius = "50%";
  else if (/round/.test(geometry)) borderRadius = `${radius}px`;
  else if (/triangle/.test(geometry)) clipPath = "polygon(50% 0,100% 100%,0 100%)";
  else if (/diamond/.test(geometry)) clipPath = "polygon(50% 0,100% 50%,50% 100%,0 50%)";
  else if (/hexagon/.test(geometry)) clipPath = "polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)";
  else if (/parallelogram/.test(geometry)) clipPath = "polygon(12% 0,100% 0,88% 100%,0 100%)";
  else if (/chevron/.test(geometry)) clipPath = "polygon(0 0,75% 0,100% 50%,75% 100%,0 100%,25% 50%)";

  const fill = themeColor(element.fillColor, theme);
  const line = themeColor(element.lineColor, theme);
  const lineWidth = Math.max(0, finite(element.lineWidth));
  return compactStyle([
    ["background", fill && fill !== "transparent" ? fill : undefined],
    ["border", line && line !== "transparent" && lineWidth > 0 ? `${lineWidth}px solid ${line}` : undefined],
    ["border-radius", borderRadius],
    ["clip-path", clipPath],
  ]);
}

function fontStyle(style, theme) {
  const color = themeColor(style?.color ?? style?.fill, theme);
  const typeface = style?.typeface ?? style?.family ?? style?.name;
  return compactStyle([
    ["font-family", typeface ? `'${escapeCssString(typeface)}',Arial,sans-serif` : undefined],
    ["font-size", Number.isFinite(Number(style?.fontSize)) ? `${finite(style.fontSize)}px` : undefined],
    ["font-weight", style?.bold ? 700 : undefined],
    ["font-style", style?.italic ? "italic" : undefined],
    ["text-decoration", style?.underline && style.underline !== "none" ? "underline" : undefined],
    ["color", color],
    ["text-transform", style?.textTransform],
    ["text-align", style?.alignment],
  ]);
}

function renderRuns(paragraph, fallbackStyle, theme) {
  const runs = Array.isArray(paragraph?.runs) && paragraph.runs.length
    ? paragraph.runs
    : [{ text: paragraph?.text ?? "", ...(paragraph?.resolvedTextStyle ?? fallbackStyle ?? {}) }];
  return runs.map((run) => {
    const style = fontStyle({ ...fallbackStyle, ...paragraph?.resolvedTextStyle, ...run }, theme);
    return `<span style="${style}">${escapeHtml(run.text)}</span>`;
  }).join("");
}

function renderParagraphs(element, theme) {
  const fallbackStyle = element.resolvedTextStyle ?? {};
  const paragraphs = Array.isArray(element.paragraphs) && element.paragraphs.length
    ? element.paragraphs
    : [{ text: element.text ?? "", resolvedTextStyle: fallbackStyle, runs: [] }];
  return paragraphs.map((paragraph) => {
    const style = paragraph.resolvedTextStyle ?? fallbackStyle;
    const lineHeight = Number.isFinite(Number(paragraph.lineSpacingPercent))
      ? clamp(finite(paragraph.lineSpacingPercent) / 100000, 0.65, 2.5)
      : 1.15;
    const marginLeft = Math.max(0, finite(paragraph.marginLeft));
    const textIndent = finite(paragraph.indent);
    const paragraphStyle = compactStyle([
      ["margin", `${Math.max(0, finite(paragraph.spaceBefore))}px 0 ${Math.max(0, finite(paragraph.spaceAfter))}px`],
      ["margin-left", marginLeft ? `${marginLeft}px` : undefined],
      ["text-indent", textIndent ? `${textIndent}px` : undefined],
      ["line-height", lineHeight],
      ["text-align", style.alignment ?? fallbackStyle.alignment],
      ["white-space", fallbackStyle.wrap === "none" ? "pre" : "pre-wrap"],
    ]);
    const bullet = paragraph.bulletCharacter
      ? `<span class="qss-pptx-bullet" aria-hidden="true">${escapeHtml(paragraph.bulletCharacter)}</span>`
      : "";
    return `<p style="${paragraphStyle}">${bullet}${renderRuns(paragraph, fallbackStyle, theme)}</p>`;
  }).join("");
}

function textBoxStyle(element) {
  const style = element.resolvedTextStyle ?? {};
  const insets = style.insets ?? {};
  const vertical = style.verticalAlignment ?? "top";
  const justifyContent = vertical === "middle" ? "center" : vertical === "bottom" ? "flex-end" : "flex-start";
  return compactStyle([
    ["display", "flex"],
    ["flex-direction", "column"],
    ["justify-content", justifyContent],
    ["padding", `${Math.max(0, finite(insets.top))}px ${Math.max(0, finite(insets.right))}px ${Math.max(0, finite(insets.bottom))}px ${Math.max(0, finite(insets.left))}px`],
    ["overflow", "hidden"],
  ]);
}

function renderShape(element, context) {
  const { theme, zIndex } = context;
  const text = String(element.text ?? "").trim();
  const geometry = String(element.geometry ?? "").toLowerCase();
  const isLine = /line|connector/.test(geometry) && !text;
  const common = bboxStyle(element.bbox, zIndex, element.rotation);
  if (isLine) {
    const color = themeColor(element.lineColor, theme) ?? "#808080";
    const width = Math.max(1, finite(element.lineWidth, 1));
    return `<svg class="qss-pptx-element qss-pptx-line" data-qss-element="shape" style="${common}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1="50" x2="100" y2="50" stroke="${escapeHtml(color)}" stroke-width="${width}" vector-effect="non-scaling-stroke"/></svg>`;
  }
  const style = [common, geometryStyle(element, theme), textBoxStyle(element)].filter(Boolean).join(";");
  const content = text ? renderParagraphs(element, theme) : "";
  const aria = text ? ` aria-label="${escapeHtml(text)}"` : " aria-hidden=\"true\"";
  return `<div class="qss-pptx-element qss-pptx-shape" data-qss-element="shape" data-qss-text="${escapeHtml(text)}" style="${style}"${aria}>${content}</div>`;
}

function croppedImageStyle(element) {
  const crop = element.imageCrop ?? {};
  const left = clamp(finite(crop.left), 0, 0.95);
  const top = clamp(finite(crop.top), 0, 0.95);
  const right = clamp(finite(crop.right), 0, 0.95);
  const bottom = clamp(finite(crop.bottom), 0, 0.95);
  const visibleWidth = Math.max(0.01, 1 - left - right);
  const visibleHeight = Math.max(0.01, 1 - top - bottom);
  if (left || top || right || bottom) {
    return compactStyle([
      ["width", `${100 / visibleWidth}%`],
      ["height", `${100 / visibleHeight}%`],
      ["left", `${-left / visibleWidth * 100}%`],
      ["top", `${-top / visibleHeight * 100}%`],
      ["object-fit", "fill"],
    ]);
  }
  return compactStyle([
    ["width", "100%"],
    ["height", "100%"],
    ["left", "0"],
    ["top", "0"],
    ["object-fit", element.imageFit === "contain" ? "contain" : "cover"],
  ]);
}

function renderImage(element, context) {
  const uri = assetDataUri(context.assets, element.asset ?? element.fillImage);
  if (!uri) return renderUnsupported(element, context, "Image asset unavailable");
  const geometry = String(element.imageMask?.geometry ?? element.geometry ?? "").toLowerCase();
  const radius = /ellipse|circle/.test(geometry) ? "50%" : /round/.test(geometry) ? "8%" : "0";
  const frameStyle = [
    bboxStyle(element.bbox, context.zIndex, element.rotation),
    compactStyle([["overflow", "hidden"], ["border-radius", radius]]),
  ].join(";");
  return `<figure class="qss-pptx-element qss-pptx-image" data-qss-element="image" style="${frameStyle}"><img src="${uri}" alt="${escapeHtml(element.alt ?? "")}" style="${croppedImageStyle(element)}"></figure>`;
}

function renderCell(cell, tableBox, theme) {
  const [tableLeft, tableTop] = tableBox;
  const [left, top, width, height] = cell.bbox ?? [tableLeft, tableTop, 0, 0];
  const relative = [finite(left) - finite(tableLeft), finite(top) - finite(tableTop), finite(width), finite(height)];
  const pseudoElement = {
    ...cell,
    text: cell.text ?? "",
    resolvedTextStyle: cell.resolvedTextStyle ?? {},
    paragraphs: cell.paragraphs ?? [],
  };
  const style = [
    bboxStyle(relative, cell.index ?? 1),
    compactStyle([
      ["background", themeColor(cell.fillColor, theme)],
      ["border", "1px solid rgba(127,127,127,.38)"],
    ]),
    textBoxStyle(pseudoElement),
  ].join(";");
  return `<div class="qss-pptx-cell" role="cell" data-row="${cell.row}" data-column="${cell.column}" style="${style}">${renderParagraphs(pseudoElement, theme)}</div>`;
}

function renderTable(element, context) {
  const cells = Array.isArray(element.cells) ? element.cells : [];
  const style = [bboxStyle(element.bbox, context.zIndex, element.rotation), "overflow:hidden"].join(";");
  return `<div class="qss-pptx-element qss-pptx-table" data-qss-element="table" role="table" aria-rowcount="${finite(element.rows)}" aria-colcount="${finite(element.cols)}" style="${style}">${cells.map((cell) => renderCell(cell, element.bbox ?? [0, 0, 0, 0], context.theme)).join("")}</div>`;
}

function normalizedChartData(element, charts) {
  const candidates = [element.aid, element.id, element.name].filter(Boolean);
  for (const key of candidates) {
    const value = charts instanceof Map ? charts.get(key) : charts?.[key];
    if (value) return value;
  }
  return { chartType: element.chartType, title: element.text ?? element.name, categories: [], series: [] };
}

function chartSeries(chart) {
  return (Array.isArray(chart?.series) ? chart.series : [])
    .map((series, index) => ({
      name: String(series?.name ?? `Series ${index + 1}`),
      values: (Array.isArray(series?.values) ? series.values : []).map((value) => finite(value)),
      categories: Array.isArray(series?.categories) ? series.categories.map(String) : [],
      color: series?.color,
    }))
    .filter((series) => series.values.length);
}

function renderBarChart(chart, theme) {
  const series = chartSeries(chart);
  const categories = (Array.isArray(chart.categories) ? chart.categories.map(String) : series[0]?.categories) ?? [];
  const maximum = Math.max(1, ...series.flatMap((item) => item.values.map((value) => Math.abs(value))));
  const palette = ["#20E46B", "#7AE99D", "#C9CBC5", "#6C746D", "#F8F8F4"];
  const rows = categories.map((category, categoryIndex) => {
    const bars = series.map((item, seriesIndex) => {
      const value = item.values[categoryIndex] ?? 0;
      const color = themeColor(item.color, theme) ?? palette[seriesIndex % palette.length];
      return `<span class="qss-chart-bar" title="${escapeHtml(`${item.name}: ${value}`)}" style="width:${Math.abs(value) / maximum * 100}%;background:${color}"></span>`;
    }).join("");
    return `<div class="qss-chart-row"><span>${escapeHtml(category)}</span><div>${bars}</div></div>`;
  }).join("");
  return rows || `<p class="qss-chart-empty">${escapeHtml(chart.title ?? chart.chartType ?? "Chart")}</p>`;
}

function renderLineChart(chart, theme) {
  const series = chartSeries(chart);
  if (!series.length) return renderBarChart(chart, theme);
  const values = series.flatMap((item) => item.values);
  const minimum = Math.min(...values, 0);
  const maximum = Math.max(...values, 1);
  const range = Math.max(1, maximum - minimum);
  const palette = ["#20E46B", "#F8F8F4", "#7D8580", "#9EE8B5"];
  const polylines = series.map((item, seriesIndex) => {
    const points = item.values.map((value, index) => {
      const x = item.values.length <= 1 ? 50 : index / (item.values.length - 1) * 920 + 40;
      const y = 440 - (value - minimum) / range * 360;
      return `${x},${y}`;
    }).join(" ");
    return `<polyline fill="none" stroke="${themeColor(item.color, theme) ?? palette[seriesIndex % palette.length]}" stroke-width="6" points="${points}" vector-effect="non-scaling-stroke"/>`;
  }).join("");
  return `<svg class="qss-chart-svg" viewBox="0 0 1000 500" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(chart.title ?? "Line chart")}"><line x1="40" y1="440" x2="960" y2="440" stroke="rgba(255,255,255,.22)"/>${polylines}</svg>`;
}

function renderPieChart(chart, theme) {
  const series = chartSeries(chart);
  const values = series[0]?.values.map((value) => Math.max(0, value)) ?? [];
  const categories = (Array.isArray(chart.categories) ? chart.categories.map(String) : series[0]?.categories) ?? [];
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!total) return renderBarChart(chart, theme);
  const palette = ["#20E46B", "#F8F8F4", "#5E675F", "#A6E8BA", "#273129", "#8B938D"];
  let cursor = 0;
  const stops = values.map((value, index) => {
    const start = cursor;
    cursor += value / total * 100;
    return `${palette[index % palette.length]} ${start}% ${cursor}%`;
  }).join(",");
  const legend = values.map((value, index) => `<li><i style="background:${palette[index % palette.length]}"></i><span>${escapeHtml(categories[index] ?? `Item ${index + 1}`)}</span><strong>${escapeHtml(value)}</strong></li>`).join("");
  const hole = String(chart.chartType ?? "").toLowerCase().includes("doughnut") ? " qss-chart-doughnut" : "";
  return `<div class="qss-chart-pie${hole}" style="background:conic-gradient(${stops})"></div><ul class="qss-chart-legend">${legend}</ul>`;
}

function renderChart(element, context) {
  const chart = normalizedChartData(element, context.charts);
  const chartType = String(chart.chartType ?? element.chartType ?? "bar").toLowerCase();
  const graphic = /pie|doughnut|sunburst/.test(chartType)
    ? renderPieChart(chart, context.theme)
    : /line|scatter|area/.test(chartType)
      ? renderLineChart(chart, context.theme)
      : renderBarChart(chart, context.theme);
  const title = chart.title ? `<strong class="qss-chart-title">${escapeHtml(chart.title)}</strong>` : "";
  return `<figure class="qss-pptx-element qss-pptx-chart" data-qss-element="chart" data-chart-type="${escapeHtml(chartType)}" style="${bboxStyle(element.bbox, context.zIndex, element.rotation)}">${title}<div class="qss-chart-graphic">${graphic}</div></figure>`;
}

function renderUnsupported(element, context, message = "Unsupported PPTX object") {
  const text = String(element.text ?? element.name ?? message).trim();
  return `<div class="qss-pptx-element qss-pptx-unsupported" data-qss-element="unsupported" style="${bboxStyle(element.bbox, context.zIndex, element.rotation)}" aria-label="${escapeHtml(message)}">${escapeHtml(text)}</div>`;
}

function renderElement(element, context) {
  if (!element || element.hidden || !Array.isArray(element.bbox)) return "";
  if (element.kind === "image") return renderImage(element, context);
  if (element.kind === "table") return renderTable(element, context);
  if (element.kind === "chart") return renderChart(element, context);
  if (element.kind === "shape") {
    if (element.fillImage) return renderImage({ ...element, asset: element.fillImage }, context);
    return renderShape(element, context);
  }
  return renderUnsupported(element, context);
}

function orderedElements(layout) {
  const inherited = Array.isArray(layout?.inheritedLayers) ? layout.inheritedLayers : [];
  const master = inherited.filter((layer) => layer.scope === "master");
  const slideLayout = inherited.filter((layer) => layer.scope === "layout");
  return [
    ...master.flatMap((layer) => layer.elements ?? []),
    ...slideLayout.flatMap((layer) => layer.elements ?? []),
    ...(layout?.elements ?? []),
  ];
}

export function summarizePptxLayout(layout) {
  const elements = orderedElements(layout).filter((element) => !element.hidden);
  return {
    schema: layout?.schema,
    elementCount: elements.length,
    textElementCount: elements.filter((element) => String(element.text ?? "").trim()).length,
    imageElementCount: elements.filter((element) => element.kind === "image" || element.fillImage).length,
    tableElementCount: elements.filter((element) => element.kind === "table").length,
    chartElementCount: elements.filter((element) => element.kind === "chart").length,
    unsupportedElementCount: elements.filter((element) => !["shape", "image", "table", "chart"].includes(element.kind)).length,
  };
}

export function createStructuredPptxSlideHtml({ title, text, layout, assets = new Map(), charts = new Map() }) {
  const frame = layout?.slide?.frame ?? { width: 1600, height: 900 };
  const width = Math.max(1, finite(frame.width, 1600));
  const height = Math.max(1, finite(frame.height, 900));
  const theme = layout?.theme ?? {};
  const backgroundColor = themeColor(layout?.slide?.backgroundColor, theme) ?? "#ffffff";
  const backgroundImage = assetDataUri(assets, layout?.slide?.backgroundImage);
  const elements = orderedElements(layout);
  const body = elements.map((element, index) => renderElement(element, {
    assets,
    charts,
    theme,
    zIndex: index + 1,
  })).join("\n");
  const summary = summarizePptxLayout(layout);
  const backgroundStyle = compactStyle([
    ["background-color", backgroundColor],
    ["background-image", backgroundImage ? `url("${backgroundImage}")` : undefined],
    ["background-size", backgroundImage ? "cover" : undefined],
    ["background-position", backgroundImage ? "center" : undefined],
  ]);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="Qoder Slides Studio PPTX HTML5 Renderer">
<meta name="qss-conversion-mode" content="structured-html5">
<meta name="qss-screenshot-fallback" content="none">
<title>${escapeHtml(title)}</title>
<style>
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden;background:${backgroundColor}}body{font-family:Arial,"PingFang SC","Microsoft YaHei",sans-serif}.qss-pptx-stage{position:absolute;inset:0;display:grid;place-items:center;overflow:hidden}.qss-pptx-canvas{position:absolute;transform-origin:center center;overflow:hidden;${backgroundStyle}}.qss-pptx-element{position:absolute;margin:0;box-sizing:border-box;transform-origin:center center}.qss-pptx-shape p,.qss-pptx-cell p{width:100%;min-height:0}.qss-pptx-bullet{display:inline-block;min-width:.9em;margin-right:.25em}.qss-pptx-image{margin:0}.qss-pptx-image img{position:absolute;display:block;max-width:none}.qss-pptx-table{position:absolute}.qss-pptx-cell{position:absolute}.qss-pptx-chart{display:flex;flex-direction:column;gap:8px;margin:0;padding:10px;overflow:hidden;color:#eef2ed;background:rgba(10,13,11,.92);border:1px solid rgba(255,255,255,.16)}.qss-chart-title{flex:0 0 auto;font-size:14px;font-weight:600}.qss-chart-graphic{position:relative;display:flex;flex:1;min-height:0;align-items:center;gap:18px}.qss-chart-row{display:grid;grid-template-columns:minmax(56px,25%) 1fr;align-items:center;gap:8px;width:100%;font-size:10px}.qss-chart-row>div{display:flex;flex-direction:column;gap:2px}.qss-chart-bar{display:block;min-width:1px;height:7px;border-radius:2px}.qss-chart-svg{width:100%;height:100%}.qss-chart-pie{position:relative;flex:0 0 auto;width:min(46%,220px);aspect-ratio:1;border-radius:50%}.qss-chart-doughnut:after{content:"";position:absolute;inset:27%;border-radius:50%;background:#0a0d0b}.qss-chart-legend{display:grid;gap:6px;min-width:0;margin:0;padding:0;list-style:none;font-size:10px}.qss-chart-legend li{display:grid;grid-template-columns:8px minmax(0,1fr) auto;align-items:center;gap:6px}.qss-chart-legend i{width:8px;height:8px;border-radius:50%}.qss-chart-empty{margin:auto;color:#aab0aa}.qss-pptx-unsupported{display:grid;place-items:center;overflow:hidden;color:#5e645f;border:1px dashed rgba(127,127,127,.38);font:12px/1.3 Arial,sans-serif}.qss-semantic{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
</style>
</head>
<body data-slide-width="${width}" data-slide-height="${height}" data-qss-slide data-qss-source="pptx-html5">
<main class="qss-pptx-stage" aria-label="${escapeHtml(title)}">
  <h1 class="qss-semantic">${escapeHtml(title)}</h1>
  <p class="qss-semantic">${escapeHtml(text)}</p>
  <article id="qss-pptx-canvas" class="qss-pptx-canvas" style="width:${width}px;height:${height}px" data-qss-structured-elements="${summary.elementCount}">
${body}
  </article>
</main>
<script>
(()=>{const canvas=document.getElementById("qss-pptx-canvas");const width=${width};const height=${height};function fit(){const scale=Math.min(innerWidth/width,innerHeight/height);canvas.style.transform="scale("+scale+")"}addEventListener("resize",fit,{passive:true});fit()})();
</script>
</body>
</html>`;
}

export function verifyStructuredPptxHtml(html) {
  const source = String(html ?? "");
  const elementCount = (source.match(/data-qss-element=/g) ?? []).length;
  const failures = [];
  if (!/<meta name="qss-conversion-mode" content="structured-html5">/i.test(source)) failures.push("missing structured HTML5 marker");
  if (!/<meta name="qss-screenshot-fallback" content="none">/i.test(source)) failures.push("screenshot fallback is not disabled");
  if (/qss-full-slide-screenshot|data-qss-raster-slide/i.test(source)) failures.push("full-slide screenshot detected");
  if (!elementCount) failures.push("no structured slide elements were rendered");
  return { ok: failures.length === 0, elementCount, failures };
}
