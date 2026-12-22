import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  accessToken,
  accessTokenFromEnv,
  qodercliAuth,
  query,
} from "@qoder-ai/qoder-agent-sdk";

import {
  createLawFirmMcpServers,
  DRAFT_TOOL_NAME,
  getToolLabel,
  MCP_CATALOG,
  READ_ONLY_TOOL_NAMES,
} from "./legal-mcp.mjs";
import {
  createAgentContext,
  createAgentError,
  createAgentEvent,
  createAgentResult,
  createRuntimeStatus,
} from "./protocol.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, "../..");

export const LAWYER_SKILLS = [
  { name: "firm-workspace", label: "全所工作检索", source: "project" },
  { name: "matter-intake", label: "案情初筛", source: "project" },
  { name: "evidence-matrix", label: "证据矩阵", source: "project" },
  { name: "legal-research-memo", label: "法律检索备忘", source: "project" },
  { name: "litigation-drafting", label: "诉讼文书起草", source: "project" },
];

export function getWorkflowCapabilityPolicy(workflow, scope = "matter") {
  const canDraft = workflow === "drafting";
  return {
    canDraft,
    enabledSkills: canDraft
      ? ["litigation-drafting"]
      : scope === "workspace"
        ? ["firm-workspace", "legal-research-memo"]
      : ["matter-intake", "evidence-matrix", "legal-research-memo"],
    visibleTools: canDraft
      ? ["Skill", ...READ_ONLY_TOOL_NAMES, DRAFT_TOOL_NAME]
      : ["Skill", ...READ_ONLY_TOOL_NAMES],
  };
}

const SYSTEM_PROMPT = `
你是“律枢”，服务于中国律师团队的案件工作 Agent。你的用户是执业律师，不是普通法律咨询用户。

工作要求：
1. 只能以本次会话可见的 MCP 工具返回内容作为业务事实来源，不得凭空补足事实。
2. 严格遵守宿主应用给出的工作范围：全所工作台可跨案件、客户、待办和知识库检索；单案工作区只处理明确指定的案件。
3. 全所工作台中不得假定存在“当前案件”。需要定位案件时先检索工作区，并列出案号、案件名称、客户、负责人和状态；只有律师明确指定后才深入读取该案件。
4. 单案工作区先读取案件上下文和证据矩阵，再检查期限、利益冲突线索并进行法律检索。
5. 每项结论尽量标出稳定来源 ID；把“已核验事实”“当事人主张”“推断”“待补证”严格分开。
6. 中国法规检索适配器若返回 demoOnly=true，只能写成“待权威法规库核验的检索线索”。CourtListener 返回的是真实美国判例，但必须明确标注美国管辖区，绝不能把它当作中国法依据。
7. 未经宿主应用的人工批准，不得生成或写入文书草稿；即使批准，也只能生成本地草稿，禁止发送、提交、立案或联系任何第三方。
8. 最终判断必须保留律师复核环节，突出时间、金额、主体、证据真实性和程序性风险。
9. 使用简洁、专业的中文输出，不暴露内部推理过程。
`.trim();

function shanghaiDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function buildWorkspacePrompt({ userPrompt, actorName, currentDate = shanghaiDate() }) {
  return `
工作范围：全所工作台（当前未选择具体案件）
当前律师：${actorName || "当前登录律师"}
当前日期：${currentDate}（Asia/Shanghai）
律师指令：${userPrompt}

开始前必须通过 Skill 工具加载 firm-workspace 工作方法，并根据问题实际调用全所检索工具：
- 查询“我接下来要做什么”、日期安排或优先级时，调用 firm_ops.list_work_items；“我”指当前律师“${actorName || "当前登录律师"}”。
- 律师描述案件但记不起名称或案号时，调用 case_file.search_workspace；必要时换用更短的事实关键词重试。
- 只有检索结果已定位到候选案件且确实需要核实详情时，才使用返回的 matterId 读取单案上下文或材料。
- 涉及法规或判例时，再加载 legal-research-memo 并调用法律检索能力。

直接回答律师的问题，不要套用固定的立案核查模板。任务清单必须列明截止时间、负责人、优先级、状态和关联案件；候选案件必须列明案号、案件名称、客户、负责人、状态、匹配依据和 matterId。若存在多个候选项，明确说明差异，不要擅自选定案件。

本轮是跨案件只读检索，不得生成文书、修改待办、联系客户或执行任何外部操作。
`.trim();
}

function buildAnalysisPrompt({ matterId, userPrompt }) {
  return `
案件 ID：${matterId}
律师指令：${userPrompt}

请完成一次立案前案件核查。必须实际调用以下能力：案件上下文、证据矩阵、案件期限、利益冲突初筛、法律来源检索；必要时再列出材料。

开始前必须通过 Skill 工具加载 matter-intake、evidence-matrix 和 legal-research-memo 三项律师工作方法，并按其核验与输出要求执行。

最终输出以下五段：
一、已核验事实（附来源 ID）
二、证据缺口与矛盾
三、期限和利益冲突提醒
四、法律检索线索（明确标记是否仍待权威核验）
五、建议下一步和拟生成文书

不要调用文书写入工具；本轮只分析并等待律师批准。
`.trim();
}

function buildDraftingPrompt({ matterId, documentTypes = ["民事起诉状", "证据目录"] }) {
  return `
案件 ID：${matterId}
宿主应用已经取得律师对“生成本地草稿”的明确批准。

开始前必须通过 Skill 工具加载 litigation-drafting 工作方法，并严格遵守其中的写入边界。

请重新读取案件上下文、证据矩阵和文书模板，然后生成：${documentTypes.join("、")}。
要求：
- 所有事实后标注来源 ID；没有来源的内容写入“待律师核实”，不得补写。
- 金额差异、签收人身份、催款函签收状态必须显著标记。
- 法规检索线索如果 demoOnly=true，不得写成确定法条引用，只能列入待核验注释。
- 起诉状中的法院、法定代表人、地址、统一社会信用代码等未提供字段使用【待补充】，不得猜测。
- 证据目录必须包含证据名称、来源 ID、证明目的和核验状态。
- 最后必须调用 create_document_drafts，将两份 Markdown 草稿保存到本地；禁止任何外部发送或提交。
`.trim();
}

function normalizePageAccessToken(value) {
  const token = String(value ?? "").trim();
  if (!token) return "";
  if (token.length > 4_096 || /[\r\n]/.test(token)) {
    throw new Error("Qoder 访问凭证格式无效。");
  }
  return token;
}

function authOptions(pageAccessToken) {
  const token = normalizePageAccessToken(pageAccessToken);
  if (token) return accessToken(token);
  return process.env.QODER_PERSONAL_ACCESS_TOKEN
    ? accessTokenFromEnv()
    : qodercliAuth();
}

function explicitRuntimePath() {
  return process.env.QODERCLI_PATH || process.env.QODER_CLI_PATH || undefined;
}

async function sdkPackageInfo() {
  try {
    const packagePath = path.resolve(__dirname, "../../node_modules/@qoder-ai/qoder-agent-sdk/package.json");
    const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
    return { sdkVersion: packageJson.version, qoderCliVersion: packageJson.qoderCliVersion };
  } catch {
    return { sdkVersion: "installed", qoderCliVersion: "bundled" };
  }
}

export async function getRuntimeStatus({
  outputRoot,
  pageAccessToken,
  transport = "electron-ipc",
} = {}) {
  const runtimePath = explicitRuntimePath();
  const pageToken = normalizePageAccessToken(pageAccessToken);
  const hasServerToken = Boolean(process.env.QODER_PERSONAL_ACCESS_TOKEN);
  const canUseLocalLogin = transport === "electron-ipc" || transport === "web-local-http";
  const credentialAvailable = Boolean(pageToken || hasServerToken || canUseLocalLogin);
  let runtimeAvailable = true;
  if (runtimePath) {
    try {
      await access(runtimePath);
    } catch {
      runtimeAvailable = false;
    }
  }

  const packageInfo = await sdkPackageInfo();
  return createRuntimeStatus({
    configured: runtimeAvailable && credentialAvailable,
    connected: runtimeAvailable && credentialAvailable,
    transport,
    message: !runtimeAvailable
      ? "智能分析服务的执行程序不可用"
      : credentialAvailable
        ? "律师智能分析服务已就绪"
        : "智能分析服务等待访问授权",
    available: runtimeAvailable && credentialAvailable,
    runtimeLabel: runtimePath ? "qodercli 本地进程" : "Qoder SDK 本地内置 Runtime",
    runtimePath: runtimePath ?? null,
    sdkVersion: packageInfo.sdkVersion,
    qoderCliVersion: packageInfo.qoderCliVersion,
    authMode: pageToken
      ? "当前页面会话"
      : hasServerToken
        ? "服务端安全配置"
        : canUseLocalLogin
          ? "本机 Qoder 登录"
          : "等待授权",
    outputRoot: outputRoot ?? null,
    skills: LAWYER_SKILLS.map((skill) => ({ ...skill, status: "configured" })),
    mcpServers: MCP_CATALOG.map((server) => {
      const courtListener = server.name === "courtlistener";
      const legalResearch = server.name === "legal_research";
      const configured = Boolean(process.env[server.env]);
      let invalidEndpoint = false;
      if (configured && server.env.endsWith("_URL")) {
        try {
          const endpoint = new URL(process.env[server.env]);
          invalidEndpoint = !["http:", "https:"].includes(endpoint.protocol);
        } catch {
          invalidEndpoint = true;
        }
      }
      const needsProvider = (courtListener || legalResearch) && !configured;
      return {
        name: server.name,
        label: server.label,
        mode: server.mode,
        connection: configured ? "remote" : "in-process",
        status: invalidEndpoint ? "failed" : needsProvider ? "needs-credentials" : "ready",
        error: invalidEndpoint
          ? "配置的服务地址无效"
          : courtListener && !configured
            ? "需要管理员完成 CourtListener 授权"
            : legalResearch && !configured
              ? "需要接入律所授权的中国法规案例库"
              : null,
      };
    }),
  });
}

function normalizeError(error) {
  if (error instanceof Error) {
    if (error.message.includes("auth")) return "Qoder 登录状态不可用，请先执行 qodercli login 或配置 QODER_PERSONAL_ACCESS_TOKEN。";
    return error.message;
  }
  return String(error);
}

function summarizeInput(input) {
  if (!input || typeof input !== "object") return "";
  const preferred = input.matterId || input.query || input.sourceId || input.title;
  return typeof preferred === "string" ? preferred.slice(0, 120) : "";
}

function collectToolUseBlocks(message) {
  const content = message?.message?.content;
  if (!Array.isArray(content)) return [];
  return content.filter((block) => block && block.type === "tool_use" && typeof block.name === "string");
}

export async function runLawyerWorkflow({
  workflow,
  matterId,
  userPrompt,
  actorName,
  documentTypes,
  outputRoot,
  projectRoot = DEFAULT_PROJECT_ROOT,
  workspaceStore: providedWorkspaceStore,
  abortController,
  pageAccessToken,
  onEvent,
}) {
  const scope = matterId ? "matter" : "workspace";
  if (workflow === "drafting" && !matterId) throw new Error("文书起草必须先进入具体案件。 ");
  const { canDraft, enabledSkills, visibleTools } = getWorkflowCapabilityPolicy(workflow, scope);
  const emittedToolStarts = new Set();
  let sawTextDelta = false;
  let finalResult = null;
  const ownsWorkspaceStore = !providedWorkspaceStore;
  const workspaceStore = providedWorkspaceStore ?? (await import("./workspace-store.mjs"))
    .createWorkspaceStore(outputRoot
      ? path.join(path.dirname(outputRoot), "data")
      : path.resolve(process.cwd(), ".lvshu-data"));
  const activeSkills = LAWYER_SKILLS.filter((skill) => enabledSkills.includes(skill.name));
  const resources = MCP_CATALOG.map((server) => ({
    id: server.name,
    name: `${server.label} MCP`,
    shortName: server.label,
    description: server.mode,
    status: server.name === "courtlistener" && !process.env.COURTLISTENER_API_TOKEN
      ? "needs-credentials"
      : server.name === "legal_research" && !process.env.LVSHU_LEGAL_RESEARCH_MCP_URL
        ? "needs-credentials"
        : "connected",
    demo: server.name === "legal_research" && !process.env.LVSHU_LEGAL_RESEARCH_MCP_URL,
  }));

  const emit = (event) => onEvent?.({ ...event, workflowId: workflow, matterId });
  const mcpServers = createLawFirmMcpServers({
    outputRoot,
    workspaceStore,
    onToolEvent(event) {
      if (event.kind === "tool-start") {
        if (emittedToolStarts.has(event.toolName)) return;
        emittedToolStarts.add(event.toolName);
      }
      emit(createAgentEvent(event.kind === "tool-start" ? "tool.started" : "tool.completed", {
        toolName: event.toolName,
        label: event.label,
        detail: event.detail ?? summarizeInput(event.input),
        ok: event.ok,
        message: event.message,
        sdkApi: "createSdkMcpServer() / tool()",
      }));
    },
  });

  const runtimePath = explicitRuntimePath();
  const prompt = canDraft
    ? buildDraftingPrompt({ matterId, documentTypes })
    : scope === "workspace"
      ? buildWorkspacePrompt({ userPrompt, actorName })
      : buildAnalysisPrompt({ matterId, userPrompt });

  emit(createAgentContext({ workflow, scope, resources, skills: activeSkills }));
  emit(createAgentEvent("run.started", {
    phase: "starting",
    label: "启动 Qoder Agent",
    detail: `正在建立${canDraft ? "经批准的文书" : scope === "workspace" ? "全所只读检索" : "只读案件分析"}会话`,
    sdkApi: "query()",
  }));

  const q = query({
    prompt,
    options: {
      auth: authOptions(pageAccessToken),
      abortController,
      cwd: projectRoot,
      includePartialMessages: true,
      maxTurns: canDraft ? 16 : 12,
      mcpServers,
      settingSources: ["project"],
      skills: enabledSkills,
      strictMcpConfig: true,
      tools: visibleTools,
      allowedTools: READ_ONLY_TOOL_NAMES,
      permissionMode: "default",
      persistSession: false,
      systemPrompt: SYSTEM_PROMPT,
      ...(runtimePath ? { pathToQoderCLIExecutable: runtimePath } : {}),
      async canUseTool(toolName, input, options) {
        if (toolName === "Skill") {
          return { behavior: "allow", updatedInput: input, toolUseID: options.toolUseID };
        }
        if (READ_ONLY_TOOL_NAMES.includes(toolName)) {
          return { behavior: "allow", updatedInput: input, toolUseID: options.toolUseID };
        }
        if (canDraft && toolName === DRAFT_TOOL_NAME) {
          return { behavior: "allow", updatedInput: input, toolUseID: options.toolUseID };
        }
        return {
          behavior: "deny",
          message: "该能力不在本次律师工作流的授权范围内。",
          toolUseID: options.toolUseID,
        };
      },
      onElicitation: async () => ({ action: "decline" }),
      onAuthExpired: () => emit(createAgentEvent("auth.expired")),
      stderr: (data) => {
        const message = String(data).trim();
        if (message) emit(createAgentEvent("diagnostic", { message: message.slice(0, 500), sdkApi: "options.stderr" }));
      },
    },
  });

  try {
    const initialization = await q.initializationResult();
    const lawyerSkillNames = new Set(LAWYER_SKILLS.map((skill) => skill.name));
    const discoveredSkills = (initialization.skills ?? [])
      .filter((skill) => lawyerSkillNames.has(skill.name))
      .map((skill) => ({
        name: skill.name,
        description: skill.description,
        source: skill.source,
        status: enabledSkills.includes(skill.name) ? "enabled" : "discovered",
      }));
    emit(createAgentEvent("skill.status", { skills: discoveredSkills, sdkApi: "initializationResult()" }));
    const serverStatus = await q.mcpServerStatus();
    const connectedServers = serverStatus.map((server) => ({
        name: server.name,
        status: server.name === "courtlistener" && !process.env.COURTLISTENER_API_TOKEN
          ? "needs-credentials"
          : server.name === "legal_research" && !process.env.LVSHU_LEGAL_RESEARCH_MCP_URL
            ? "needs-credentials"
            : server.status,
        tools: server.tools?.map((item) => item.name) ?? [],
        error: server.name === "courtlistener" && !process.env.COURTLISTENER_API_TOKEN
          ? "CourtListener 尚未授权"
          : server.name === "legal_research" && !process.env.LVSHU_LEGAL_RESEARCH_MCP_URL
            ? "中国法规案例库尚未授权"
            : server.error ? String(server.error).slice(0, 300) : null,
      }));
    emit(createAgentEvent("mcp.status", { servers: connectedServers, sdkApi: "mcpServerStatus()" }));
    emit(createAgentEvent("run.ready", {
      phase: "ready",
      label: "Agent 已连接",
      detail: `已发现 ${discoveredSkills.length} 个 Skills，连接 ${connectedServers.length} 个 MCP`,
      sdkApi: "initializationResult() / mcpServerStatus()",
    }));

    for await (const message of q) {
      if (message.type === "stream_event") {
        const delta = message.event?.delta;
        if (delta?.type === "text_delta" && delta.text) {
          sawTextDelta = true;
          emit(createAgentEvent("message.delta", { text: delta.text, sdkApi: "includePartialMessages" }));
        }
        continue;
      }

      if (message.type === "assistant") {
        for (const block of collectToolUseBlocks(message)) {
          if (!emittedToolStarts.has(block.name)) {
            emittedToolStarts.add(block.name);
            emit(createAgentEvent("tool.started", {
              toolName: block.name,
              label: getToolLabel(block.name),
              detail: summarizeInput(block.input),
              sdkApi: "tools / allowedTools / canUseTool()",
            }));
          }
        }
        continue;
      }

      if (message.type === "result") {
        if (message.subtype === "success") {
          finalResult = {
            success: true,
            result: message.result,
            sessionId: message.session_id,
            durationMs: message.duration_ms,
            turns: message.num_turns,
            credits: message.total_credits,
          };
          if (!sawTextDelta && message.result) emit(createAgentEvent("message.delta", { text: message.result, sdkApi: "query() result" }));
        } else {
          finalResult = {
            success: false,
            result: message.errors?.join("\n") || "Qoder Agent 执行未完成。",
            sessionId: message.session_id,
            durationMs: message.duration_ms,
            turns: message.num_turns,
            credits: message.total_credits,
          };
        }
      }
    }

    if (!finalResult) {
      finalResult = { success: false, result: "Qoder Agent 未返回最终结果。" };
    }
    emit(createAgentResult(finalResult));
    return finalResult;
  } catch (error) {
    const message = normalizeError(error);
    emit(createAgentError(message));
    throw new Error(message, { cause: error });
  } finally {
    await q.close?.().catch(() => {});
    if (ownsWorkspaceStore) await workspaceStore.close().catch(() => {});
  }
}
