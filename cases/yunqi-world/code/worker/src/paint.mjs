import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { query, qodercliAuth, createSdkMcpServer, tool } from "@qoder-ai/qoder-agent-sdk";
import { z } from "zod";
import { loadBailianConfig, editImage } from "./bailian.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL_PATH = path.resolve(HERE, "../../skills/yunqi-tile/SKILL.md");
const TOOL_NAME = "mcp__yunqi__render_block";
const log = (...parts) => console.error(new Date().toISOString(), ...parts);
const stage = (name) => process.stdout.write(`@stage ${name}\n`);

function loadSkill() {
  return fs.readFileSync(SKILL_PATH, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

function buildTask(job) {
  return [
    `街区 ${job.label}。附图中红色轮廓线内是本街区的建筑组团，线外的邻块已蒙白淡化。`,
    "这是供你定位的标注图；render_block 会自动将不含红线的原始白模裁片交给图像编辑模型。你不需要提供图片、路径、尺寸或凭证。",
    "观众创意：<<<",
    job.prompt,
    ">>>",
    "用一句话描述可保留体块的材质和环境改造，然后调用一次 render_block。不要重新描述一座建筑让模型从零重画。",
    "instruction 只写已有建筑的颜色、材质、少量绿化和人物；保持体块与相机的约束已由工具固定。最后只回复工具返回的保存路径。",
  ].join("\n");
}

export async function paint(jobDir) {
  const config = loadBailianConfig();
  const job = JSON.parse(fs.readFileSync(path.join(jobDir, "job.json"), "utf8"));
  const reference = fs.readFileSync(path.join(jobDir, "reference.png"));
  const source = fs.readFileSync(path.join(jobDir, "source.png"));
  const outDir = path.join(jobDir, "agent");
  fs.mkdirSync(outDir, { recursive: true });
  const imagePath = path.join(outDir, "edited.png");
  const abort = new AbortController();
  let savedPath = null;
  let renderError = null;
  let renderPromise;
  const server = createSdkMcpServer({
    name: "yunqi",
    tools: [tool("render_block", "给本街区已有白模上材质和添加少量环境。工具自动使用原始白模图片并固定相机、体块和输出尺寸；每单最多进行一次百炼图像编辑。", {
      instruction: z.string().min(1).max(1200).describe("已有建筑的材质、颜色、装饰与空地上的少量植物、人物。不新增、移动或重建建筑，不改变视角。"),
    }, async ({ instruction }, extra) => {
      renderPromise ??= (async () => {
        stage("渲染出图");
        fs.writeFileSync(path.join(jobDir, "edit-request.json"), JSON.stringify({ model: config.model, instruction }, null, 2));
        try {
          const result = await editImage({
            config, source, instruction,
            signal: AbortSignal.any([abort.signal, extra.signal]),
            onThrottle: ({ retry, waitMs }) => log(`bailian 429 throttled, retry ${retry} in ${waitMs}ms`),
          });
          fs.writeFileSync(imagePath, result.png);
          fs.writeFileSync(path.join(jobDir, "edit-result.json"), JSON.stringify(result.metadata, null, 2));
          fs.writeFileSync(path.join(jobDir, "share.json"), JSON.stringify(result.share), { mode: 0o600 });
          savedPath = imagePath;
          return { content: [{ type: "text", text: `Saved to: ${imagePath}` }] };
        } catch (error) {
          renderError = error.name === "TimeoutError" ? "百炼图像编辑超过 180 秒，未自动重试以避免重复计费" : error.message;
          return { isError: true, content: [{ type: "text", text: renderError }] };
        }
      })();
      return renderPromise;
    }, { alwaysLoad: true })],
  });
  async function* messages() {
    yield {
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: reference.toString("base64") } },
          { type: "text", text: buildTask(job) },
        ],
      },
    };
  }
  const q = query({
    prompt: messages(),
    options: {
      auth: qodercliAuth(),
      cwd: outDir,
      systemPrompt: loadSkill(),
      tools: [],
      allowedTools: [TOOL_NAME],
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      settingSources: [],
      strictMcpConfig: true,
      mcpServers: { yunqi: server },
      allowedMcpServerNames: ["yunqi"],
      env: { DASHSCOPE_API_KEY: "", YUNQI_WORKER_TOKEN: "" },
      persistSession: false,
      maxTurns: 4,
      abortController: abort,
    },
  });
  let resultSubtype = null;
  let designing = false;
  try {
    for await (const msg of q) {
      if (!designing && (msg.type === "system" || msg.type === "assistant")) {
        designing = true;
        stage("设计改造");
      }
      if (msg.type === "assistant") {
        for (const block of msg.message?.content ?? []) {
          if (block.type === "tool_use") log(`tool_use ${block.name}`);
        }
      } else if (msg.type === "user") {
        for (const block of Array.isArray(msg.message?.content) ? msg.message.content : []) {
          if (block.type !== "tool_result") continue;
          if (renderError) throw new Error(renderError);
          if (savedPath) abort.abort();
        }
      } else if (msg.type === "result") {
        resultSubtype = msg.subtype;
        log(`result ${msg.subtype} turns=${msg.num_turns} ${msg.duration_ms}ms`);
      }
    }
  } catch (error) {
    if (!savedPath) throw error;
  } finally {
    abort.abort();
    q.close();
  }
  if (!savedPath) throw new Error(renderError || `模型未调用图像编辑工具 (${resultSubtype})`);
  return savedPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  paint(path.resolve(process.argv[2]))
    .then((savedPath) => {
      process.stdout.write(savedPath + "\n");
      process.exit(0);
    })
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}
