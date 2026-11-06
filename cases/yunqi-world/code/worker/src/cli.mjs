import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAINT_SCRIPT = path.join(HERE, "paint.mjs");
const WORK_DIR = path.resolve(HERE, "../work");
const ASSETS_DIR = path.resolve(HERE, "../../web/assets");
const DEFAULT_BLOCKS = path.join(ASSETS_DIR, "world-blocks.json");
const IDLE_MS = 1000;
const MODEL_INPUT_PX = 1024;
const ART_PX = 768;
const CONTEXT_MARGIN = 0.6;
const FRAME_COLOR = "#e0392f";
const GROUND_FALLBACK = { r: 231, g: 231, b: 227 };
const PAINT_TIMEOUT_MS = 6 * 60 * 1000;
const MAX_UPLOAD = 6 * 1024 * 1024;

const log = (...parts) => console.log(new Date().toISOString(), ...parts);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function env(name, required = true) {
  const value = (process.env[name] || "").trim();
  if (required && !value) throw new Error(`缺少环境变量 ${name}`);
  return value;
}

function config() {
  const site = env("YUNQI_SITE_URL").replace(/\/+$/, "");
  const token = env("YUNQI_WORKER_TOKEN");
  if (token.length < 16) throw new Error("YUNQI_WORKER_TOKEN 至少 16 位");
  const rawId = env("YUNQI_WORKER_ID", false) || `${os.hostname().split(".")[0]}-${process.pid}`;
  const workerId = rawId.replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 60) || "worker";
  const blocks = env("YUNQI_BLOCKS", false) || DEFAULT_BLOCKS;
  const reference = env("YUNQI_REFERENCE", false);
  const concurrency = Math.min(8, Math.max(1, Number(env("YUNQI_CONCURRENCY", false)) || 5));
  return { site, token, workerId, blocks, reference, concurrency };
}

async function api(cfg, route, { json, body, contentType, params } = {}) {
  const url = new URL(`${cfg.site}/functions/v1/app/${route}`);
  for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
  const headers = { "x-yunqi-worker": cfg.token };
  let payload;
  if (json !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(json);
  } else if (body) {
    headers["content-type"] = contentType;
    payload = body;
  }
  const res = await fetch(url, { method: "POST", headers, body: payload });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    const err = new Error(`${route} -> ${res.status} ${data.error ?? ""}`.trim());
    err.status = res.status;
    err.code = data.error;
    throw err;
  }
  return data;
}

async function loadLayout(cfg) {
  const layout = JSON.parse(fs.readFileSync(cfg.blocks, "utf8"));
  const reference = cfg.reference || path.join(ASSETS_DIR, path.basename(layout.image));
  const meta = await sharp(reference).metadata();
  return { ...layout, master: { path: reference, width: meta.width, height: meta.height } };
}

function blockGeometry(layout, block) {
  const { width, height } = layout.master;
  const toPx = ([x, y]) => [x * width, y * height];
  const core = block.core.map(toPx);
  const poly = block.poly.map(toPx);
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const left = Math.max(0, Math.floor(Math.min(...xs))), top = Math.max(0, Math.floor(Math.min(...ys)));
  const frame = { left, top, width: Math.min(width, Math.ceil(Math.max(...xs))) - left, height: Math.min(height, Math.ceil(Math.max(...ys))) - top };
  const [bx, by, bw, bh] = block.box;
  const bl = Math.round(bx * width), bt = Math.round(by * height);
  const box = { left: bl, top: bt, width: Math.max(1, Math.round((bx + bw) * width) - bl), height: Math.max(1, Math.round((by + bh) * height) - bt) };
  return { frame, box, core, poly };
}

const points = (poly, ox, oy, scale = 1) => poly.map(([x, y]) => `${((x - ox) * scale).toFixed(1)},${((y - oy) * scale).toFixed(1)}`).join(" ");
const svgDoc = (width, height, inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${inner}</svg>`);
const rgb = ({ r, g, b }) => `rgb(${r},${g},${b})`;

async function cropContext(layout, geo, size) {
  const { master } = layout;
  const side = Math.round(Math.max(geo.box.width, geo.box.height) * (1 + 2 * CONTEXT_MARGIN));
  const left = Math.round(geo.box.left + geo.box.width / 2 - side / 2);
  const top = Math.round(geo.box.top + geo.box.height / 2 - side / 2);
  const x0 = Math.max(0, left), y0 = Math.max(0, top);
  const x1 = Math.min(master.width, left + side), y1 = Math.min(master.height, top + side);
  // sharp always runs extend after extract, so clip to the image first and pad the deficit.
  const square = await sharp(master.path)
    .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
    .extend({ left: x0 - left, top: y0 - top, right: left + side - x1, bottom: top + side - y1, background: rgb(GROUND_FALLBACK) })
    .toBuffer();
  const crop = await sharp(square).resize(size, size, { fit: "fill" }).png().toBuffer();
  const pts = points(geo.core, left, top, size / side);
  const stroke = Math.max(2, Math.round(size / 256));
  const veil = svgDoc(size, size,
    `<defs><mask id="m"><rect width="100%" height="100%" fill="#fff"/><polygon points="${pts}" fill="#000"/></mask></defs>` +
    `<rect width="100%" height="100%" fill="#fff" fill-opacity=".45" mask="url(#m)"/>`);
  const source = await sharp(crop).composite([{ input: veil }]).png().toBuffer();
  const outline = svgDoc(size, size,
    `<polygon points="${pts}" fill="none" stroke="${FRAME_COLOR}" stroke-width="${stroke}" stroke-linejoin="round"/>`);
  const reference = await sharp(source).composite([{ input: outline }]).png().toBuffer();
  return { source, reference, crop: { left, top, side } };
}

async function cropIsolatedBlock(layout, geo, size = MODEL_INPUT_PX) {
  const { frame } = geo;
  const side = Math.ceil(Math.max(frame.width, frame.height) * 1.2);
  const padLeft = Math.floor((side - frame.width) / 2), padTop = Math.floor((side - frame.height) / 2);
  const isolated = await sharp(layout.master.path).extract(frame)
    .composite([{ input: await polygonClip(geo.poly, frame, 0.8), blend: "dest-in" }])
    .png().toBuffer();
  const square = await sharp(isolated)
    .extend({ left: padLeft, top: padTop, right: side - frame.width - padLeft, bottom: side - frame.height - padTop, background: rgb(GROUND_FALLBACK) })
    .flatten({ background: rgb(GROUND_FALLBACK) }).png().toBuffer();
  const source = await sharp(square).resize(size, size).png().toBuffer();
  return { source, crop: { left: frame.left - padLeft, top: frame.top - padTop, side } };
}

const polygonSvg = (poly, frame, attrs) => svgDoc(frame.width, frame.height, `<polygon points="${points(poly, frame.left, frame.top)}" ${attrs}/>`);

// Alpha PNG of the polygon; composited with dest-in it clips (a raw greyscale layer would not — sharp treats it as opaque).
function polygonClip(poly, frame, feather) {
  return sharp(polygonSvg(poly, frame, 'fill="#fff"')).blur(feather).png().toBuffer();
}

async function composeCutout(renderBuf, geo, crop) {
  if (!Buffer.isBuffer(renderBuf) || !renderBuf.length) throw new Error("Edited image must be a nonempty square");
  const { width, height } = await sharp(renderBuf).metadata();
  if (!width || !height || width !== height) throw new Error("Edited image must be a nonempty square");
  const { frame } = geo;
  const png = await sharp(renderBuf)
    .resize(crop.side, crop.side)
    .extract({ left: frame.left - crop.left, top: frame.top - crop.top, width: frame.width, height: frame.height })
    .composite([{ input: await polygonClip(geo.poly, frame, 0.8), blend: "dest-in" }])
    .png({ compressionLevel: 9 }).toBuffer();
  return { png };
}

// Demo mode: the block's own white model with a green wash, so a test run is visible on the board.
async function demoCutout(layout, geo) {
  const { frame } = geo;
  return sharp(layout.master.path).extract(frame)
    .composite([
      { input: polygonSvg(geo.core, frame, 'fill="#8fbf7a" fill-opacity=".3"') },
      { input: await polygonClip(geo.poly, frame, 0.8), blend: "dest-in" },
    ]).png({ compressionLevel: 9 }).toBuffer();
}

function paint(jobDir, onStage) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PAINT_SCRIPT, jobDir], { stdio: ["ignore", "pipe", "inherit"], env: process.env });
    let buffer = "";
    let savedPath = null;
    const consume = (line) => {
      if (!line) return;
      if (line.startsWith("@stage ")) onStage(line.slice(7).trim());
      else savedPath = line;
    };
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      lines.forEach((l) => consume(l.trim()));
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`生成超时 ${PAINT_TIMEOUT_MS / 1000}s`));
    }, PAINT_TIMEOUT_MS);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      consume(buffer.trim());
      if (code !== 0 || !savedPath || !fs.existsSync(savedPath)) return reject(new Error(`生成子进程退出码 ${code}`));
      resolve(fs.readFileSync(savedPath));
    });
  });
}

// The QR code on the board points at Bailian's own 24h download link; losing it must not fail the artwork.
async function publishShare(cfg, job, jobDir) {
  try {
    const share = JSON.parse(fs.readFileSync(path.join(jobDir, "share.json"), "utf8"));
    await api(cfg, "worker/share", { json: { job: job.id, url: share.url, expires_at: share.expires_at } });
  } catch (error) {
    log(`  worker/share failed (QR download unavailable for this job): ${error.message}`);
  }
}

async function handleJob(cfg, job, laneId) {
  const started = Date.now();
  log(`job ${job.id} block ${job.label} (${job.tile}) mode=${job.mode} by ${job.nickname}: ${JSON.stringify(job.prompt)}`);
  const jobDir = path.join(WORK_DIR, job.id);
  fs.mkdirSync(jobDir, { recursive: true });
  let chain = Promise.resolve();
  const progress = (stage) => {
    chain = chain
      .then(() => api(cfg, "worker/progress", { json: { job: job.id, stage, worker_id: laneId } }))
      .then((r) => { if (!r.applied) log(`  stage ${stage} not applied (job no longer running)`); })
      .catch((e) => log(`  worker/progress failed: ${e.message}`));
    return chain;
  };
  try {
    progress("读取白模");
    const layout = await loadLayout(cfg);
    if (layout.layout !== job.layout) throw new Error(`布局不匹配：站点 ${job.layout}，本机 ${layout.layout}`);
    const block = layout.blocks[job.tile];
    if (!block || block.label !== job.label) throw new Error(`地块 ${job.tile} 在本机布局中不存在或标签不符`);
    const geo = blockGeometry(layout, block);
    const context = await cropContext(layout, geo, MODEL_INPUT_PX);
    fs.writeFileSync(path.join(jobDir, "source.png"), context.source);
    fs.writeFileSync(path.join(jobDir, "reference.png"), context.reference);
    fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify({ ...job, crop: context.crop }, null, 2));
    let art, cutout;
    if (job.mode === "demo") {
      art = context.reference;
      progress("拼回画卷");
      cutout = await demoCutout(layout, geo);
    } else {
      const raw = await paint(jobDir, progress);
      progress("拼回画卷");
      art = await sharp(raw).resize(ART_PX, ART_PX, { fit: "inside" }).png({ compressionLevel: 9 }).toBuffer();
      const composed = await composeCutout(raw, geo, context.crop);
      cutout = composed.png;
      log(`  crop ${JSON.stringify(context.crop)} -> frame ${geo.frame.width}x${geo.frame.height}`);
    }
    for (const [name, buf] of [["art.png", art], ["tile.png", cutout]]) {
      if (buf.byteLength > MAX_UPLOAD) throw new Error(`${name} 过大 ${buf.byteLength} bytes`);
      fs.writeFileSync(path.join(jobDir, name), buf);
    }
    await chain;
    await api(cfg, "worker/complete", { params: { job: job.id, kind: "art" }, body: art, contentType: "image/png" });
    if (job.mode !== "demo") await publishShare(cfg, job, jobDir);
    const done = await api(cfg, "worker/complete", { params: { job: job.id }, body: cutout, contentType: "image/png" });
    log(`job ${job.id} done in ${Math.round((Date.now() - started) / 1000)}s -> ${done.image}`);
  } catch (error) {
    log(`job ${job.id} failed: ${error.message}`);
    await chain;
    await api(cfg, "worker/fail", { json: { job: job.id } }).catch((e) => log(`  worker/fail also failed: ${e.message}`));
  }
}

async function runLoop(cfg, { once }) {
  let stopped = false;
  const stop = () => {
    if (!stopped) log("停止中：等待当前任务结束…");
    stopped = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const lanes = once ? 1 : cfg.concurrency;
  const layout = await loadLayout(cfg);
  log(`worker ${cfg.workerId} x${lanes} -> ${cfg.site} (layout ${layout.layout}, ${layout.blocks.length} blocks, master ${layout.master.width}x${layout.master.height})`);
  const lane = async (n) => {
    const laneId = `${cfg.workerId}-${n}`;
    while (!stopped) {
      let pulled;
      try {
        pulled = await api(cfg, "worker/pull", { json: { worker_id: laneId } });
      } catch (error) {
        log(`[${n}] pull failed: ${error.message}`);
        await sleep(5000);
        continue;
      }
      if (!pulled.job) {
        await sleep(pulled.retry ? 300 : IDLE_MS);
        continue;
      }
      await handleJob(cfg, pulled.job, laneId);
      if (once) break;
    }
  };
  await Promise.all(Array.from({ length: lanes }, (_, i) => lane(i + 1)));
  log("worker exited");
}

async function initWorld(cfg, values) {
  const layout = await loadLayout(cfg);
  const world = await api(cfg, "worker/world", {
    json: {
      title: values.title,
      layout: layout.layout,
      labels: layout.blocks.map((b) => b.label),
      lease_seconds: values.lease ? Number(values.lease) : undefined,
      mode: values.mode || "ai",
    },
  });
  const w = world.world;
  log(`新画卷已开启：${w.id} 「${w.title}」 layout=${w.layout} ${w.total} 块 mode=${w.mode} lease=${w.lease_seconds}s（之前的画卷已归档）`);
}

async function check(cfg) {
  const layout = await loadLayout(cfg);
  log(`布局 ${layout.layout}：${layout.blocks.length} 个街区，母图 ${layout.master.path} ${layout.master.width}x${layout.master.height}`);
  try {
    await api(cfg, "worker/fail", { json: { job: "000000000000000000000000" } });
  } catch (error) {
    if (error.status === 404) {
      log(`站点 ${cfg.site} 可达，worker 令牌有效`);
      return;
    }
    if (error.status === 401) throw new Error("worker 令牌与站点 WORKER_TOKEN 不一致");
    if (error.status === 503 && error.code === "service_not_configured") throw new Error("站点尚未配置 WORKER_TOKEN（在 Sites Portal 设置后再试）");
    throw error;
  }
  throw new Error("站点返回了意外的成功响应");
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      once: { type: "boolean", default: false },
      title: { type: "string" },
      lease: { type: "string" },
      mode: { type: "string" },
    },
  });
  const command = positionals[0];
  const cfg = config();
  if (command === "run") return runLoop(cfg, { once: values.once });
  if (command === "init-world") {
    if (!values.title) throw new Error("init-world 需要 --title");
    return initWorld(cfg, values);
  }
  if (command === "check") return check(cfg);
  throw new Error("用法: node src/cli.mjs <check|init-world --title T [--mode ai|demo --lease 300]|run [--once]>");
}

export { loadLayout, blockGeometry, cropContext, cropIsolatedBlock, composeCutout, demoCutout };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
