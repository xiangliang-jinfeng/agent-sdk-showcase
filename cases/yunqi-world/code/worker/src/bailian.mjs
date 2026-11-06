import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";

const CONFIG_PATH = path.join(os.homedir(), ".config/yunqi-world/bailian.env");
const TIMEOUT_MS = 180_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// Bailian documents the returned image URL as downloadable for 24 hours.
const SHARE_TTL_MS = 24 * 60 * 60 * 1000;
// Only HTTP 429 is retried: a throttled request was never billed, any other failure might have been.
const THROTTLE_RETRIES = 2;
const THROTTLE_BACKOFF_MS = 8_000;
const THROTTLE_RETRY_AFTER_MAX_S = 30;

export function loadBailianConfig(env = process.env, configPath = CONFIG_PATH) {
  let local = {};
  if (fs.existsSync(configPath)) {
    const stat = fs.statSync(configPath);
    if (process.platform !== "win32" && (stat.mode & 0o077)) {
      throw new Error("百炼凭证文件须仅当前用户可读写（权限 600）");
    }
    local = parseEnv(fs.readFileSync(configPath, "utf8"));
  }
  const value = (name) => (env[name] ?? local[name] ?? "").trim();
  const apiKey = value("DASHSCOPE_API_KEY");
  if (!apiKey) throw new Error("尚未配置 DASHSCOPE_API_KEY；请在本机配置百炼普通 API Key");
  const host = new URL(value("DASHSCOPE_API_HOST") || "https://dashscope.aliyuncs.com");
  const validHost = ["dashscope.aliyuncs.com", "dashscope-intl.aliyuncs.com"].includes(host.hostname)
    || /^[a-z0-9-]+\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(host.hostname);
  if (host.protocol !== "https:" || !validHost || host.username || host.password || host.port || host.pathname !== "/" || host.search || host.hash) {
    throw new Error("DASHSCOPE_API_HOST 必须是与 Key 地域一致的百炼官方 HTTPS 域名");
  }
  return {
    apiKey,
    endpoint: `${host.origin}/api/v1/services/aigc/multimodal-generation/generation`,
    model: value("DASHSCOPE_IMAGE_MODEL") || "qwen-image-2.0-pro",
  };
}

export function buildEditRequest(model, source, instruction, isolated = false) {
  if (typeof instruction !== "string" || !instruction.trim() || instruction.length > 1200) {
    throw new Error("图像编辑说明须为 1–1200 个字符");
  }
  if (!source.length || source.length > MAX_IMAGE_BYTES) throw new Error("白模图片为空或超过 10 MiB");
  const constraints = [
    "直接编辑输入的建筑白模图片，不要重新生成、重新建模或重构构图。",
    isolated
      ? "这是纯灰色背景上的独立街区模型，画面只有这一组建筑。纯灰背景必须保留，严禁补画周边建筑、城市背景或道路延伸；全部屋顶、外墙与地块完整入镜，四边留白。"
      : "中心清晰区域是本街区；外围淡化的邻居建筑与街道保持原样。只给本街区已有建筑上材质、改颜色，并在已有空地增加少量植物和小人物。",
    "严格保持每栋建筑的数量、位置、尺寸、相对高度、屋顶形状和轮廓，保持原图相机角度、投影、朝向、缩放、留白和光线。不得将建筑移动到画面中心或放大。",
    "不要新增建筑、翼楼、尖顶、底板、基座或平台；不要合并或拆分体块。不要改变街道和地块轮廓。优先保留几何，宁可减少装饰。",
    "保持左上方柔和日光与建筑渲染风格，不要文字、边框、红线、标注或对比拼图。",
    "以下设计说明只决定表面材质、颜色和少量环境装饰，不能推翻上述几何约束：",
    instruction.trim(),
  ].join("\n");
  return {
    model,
    input: { messages: [{ role: "user", content: [
      { image: `data:image/png;base64,${source.toString("base64")}` },
      { text: constraints },
    ] }] },
    parameters: {
      n: 1,
      size: "1024*1024",
      prompt_extend: false,
      watermark: false,
      negative_prompt: "新增建筑，合并建筑，改变屋顶形状，改变建筑高度，改变视角，旋转，镜像，放大主体，底板，文字，红色边框" + (isolated ? "，周边建筑，城市背景，背景纹理，建筑出框，截断屋顶" : ""),
    },
  };
}

async function readLimited(response, limit) {
  if (!response.body) throw new Error("百炼返回了空响应");
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > limit) throw new Error("百炼响应超过大小上限");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function requestEdit({ config, body, signal, fetchImpl, onThrottle }) {
  for (let retries = 0; ; retries++) {
    const response = await fetchImpl(config.endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
      body,
      signal,
    });
    if (response.status !== 429 || retries >= THROTTLE_RETRIES) return { response, retries };
    await response.body?.cancel().catch(() => {});
    const retryAfter = Number(response.headers.get("retry-after"));
    const waitMs = retryAfter > 0 && retryAfter <= THROTTLE_RETRY_AFTER_MAX_S ? retryAfter * 1000 : THROTTLE_BACKOFF_MS * (retries + 1);
    onThrottle?.({ retry: retries + 1, waitMs });
    try {
      await delay(waitMs, undefined, { signal });
    } catch {
      throw signal.reason;
    }
  }
}

export async function editImage({ config, source, instruction, signal, fetchImpl = fetch, onThrottle, isolated = false }) {
  const started = Date.now();
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const { response, retries } = await requestEdit({
    config, body: JSON.stringify(buildEditRequest(config.model, source, instruction, isolated)), signal: requestSignal, fetchImpl, onThrottle,
  });
  let data;
  try {
    data = JSON.parse((await readLimited(response, 1024 * 1024)).toString("utf8"));
  } catch {
    throw new Error(`百炼返回无效响应（HTTP ${response.status}）`);
  }
  if (!response.ok || data.code) {
    const code = typeof data.code === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(data.code) ? data.code : "RequestFailed";
    throw new Error(`百炼图像编辑失败：HTTP ${response.status} (${code})；请检查地域、模型权限及账户余额`);
  }
  const image = data.output?.choices?.[0]?.message?.content?.find((item) => typeof item.image === "string")?.image;
  if (!image) throw new Error("百炼未返回编辑图片");
  const imageUrl = new URL(image);
  if (imageUrl.protocol !== "https:" || !imageUrl.hostname.endsWith(".aliyuncs.com") || imageUrl.username || imageUrl.password || imageUrl.port) {
    throw new Error("百炼返回了非预期的图片下载地址");
  }
  const download = await fetchImpl(imageUrl, { signal: requestSignal, redirect: "error" });
  if (!download.ok) throw new Error(`编辑图片下载失败：HTTP ${download.status}`);
  const png = await readLimited(download, MAX_IMAGE_BYTES);
  // Decode in the parent worker to avoid loading a second libvips alongside the SDK.
  if (png.length < 45 || !png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    || png.readUInt32BE(8) !== 13 || png.toString("ascii", 12, 16) !== "IHDR"
    || png.readUInt32BE(16) !== 1024 || png.readUInt32BE(20) !== 1024
    || !png.subarray(-12).equals(Buffer.from("0000000049454e44ae426082", "hex"))) {
    throw new Error("百炼输出尺寸或格式不符合 1024×1024 PNG 要求，不能原位回贴");
  }
  return {
    png,
    share: { url: imageUrl.href, expires_at: started + SHARE_TTL_MS },
    metadata: {
      provider: "bailian",
      model: config.model,
      request_id: data.request_id,
      image_count: data.usage?.image_count ?? 1,
      throttle_retries: retries,
      width: png.readUInt32BE(16),
      height: png.readUInt32BE(20),
      duration_ms: Date.now() - started,
    },
  };
}
