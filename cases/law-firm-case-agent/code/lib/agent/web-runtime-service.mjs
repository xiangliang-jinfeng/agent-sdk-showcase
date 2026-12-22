import { randomUUID } from "node:crypto";

import {
  createDingTalkWebhookConfiguration,
  getDingTalkWebhookStatus,
  sendDingTalkWebhookMessage,
} from "./dingtalk-webhook.mjs";
import { getRuntimeStatus, runLawyerWorkflow } from "./qoder-runtime.mjs";

const WORKFLOWS = new Set(["analysis", "drafting"]);
const DEFAULT_MAX_CONCURRENT_RUNS = 4;
const DINGTALK_COOLDOWN_MS = 30_000;

function serviceError(message, statusCode = 400, code = "invalid_request") {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function requiredText(value, label, maxLength) {
  const normalized = String(value ?? "").trim();
  if (!normalized) throw serviceError(`请填写${label}`);
  if (normalized.length > maxLength) throw serviceError(`${label}不能超过 ${maxLength} 个字符`);
  return normalized;
}

function optionalText(value, label, maxLength) {
  const normalized = String(value ?? "").trim();
  if (normalized.length > maxLength) throw serviceError(`${label}不能超过 ${maxLength} 个字符`);
  return normalized || undefined;
}

function normalizeRunPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw serviceError("Agent 任务格式无效");
  }
  const workflow = String(payload.workflow ?? "");
  if (!WORKFLOWS.has(workflow)) throw serviceError("未知的律师工作流");
  const matterId = workflow === "drafting"
    ? requiredText(payload.matterId, "案件", 160)
    : optionalText(payload.matterId, "案件", 160);
  const actorName = optionalText(payload.actorName, "当前律师", 80);
  const prompt = workflow === "analysis"
    ? requiredText(payload.prompt, "任务指令", 30_000)
    : undefined;
  const documentTypes = workflow === "drafting"
    ? (Array.isArray(payload.documentTypes) ? payload.documentTypes : ["民事起诉状", "证据目录"])
      .slice(0, 4)
      .map((item) => requiredText(item, "文书类型", 80))
    : undefined;
  if (workflow === "drafting" && payload.confirmed !== true) {
    throw serviceError("生成文书前必须由律师完成本次人工确认", 403, "human_approval_required");
  }
  return { workflow, matterId, prompt, documentTypes, actorName };
}

function normalizeLimit(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 32
    ? parsed
    : DEFAULT_MAX_CONCURRENT_RUNS;
}

export function createWebRuntimeService({
  projectRoot,
  transport,
  maxConcurrentRuns = process.env.LVSHU_WEB_MAX_CONCURRENT_RUNS,
  allowDingTalk = false,
  runtimeStatus = getRuntimeStatus,
  runWorkflow = runLawyerWorkflow,
  createDingTalkConfiguration = createDingTalkWebhookConfiguration,
  dingTalkStatus = getDingTalkWebhookStatus,
  sendDingTalkMessage = sendDingTalkWebhookMessage,
} = {}) {
  const activeRuns = new Map();
  const lastDingTalkSend = new Map();
  const dingTalkConfigurations = new Map();
  const concurrencyLimit = normalizeLimit(maxConcurrentRuns);

  function ownerRun(ownerKey) {
    return [...activeRuns.values()].find((run) => run.ownerKey === ownerKey);
  }

  async function prepareRun({
    ownerKey,
    payload,
    workspaceStore,
    outputRoot,
    pageAccessToken,
  }) {
    const normalizedOwner = requiredText(ownerKey, "会话标识", 200);
    const normalized = normalizeRunPayload(payload);
    if (activeRuns.size >= concurrencyLimit) {
      throw serviceError("当前使用人数较多，请稍后再试", 429, "agent_concurrency_limit");
    }
    if (ownerRun(normalizedOwner)) {
      throw serviceError("当前会话已有任务正在执行，请先等待完成或取消", 409, "agent_run_in_progress");
    }
    if (normalized.matterId) {
      const matter = await workspaceStore?.getMatterContext?.(normalized.matterId);
      if (!matter) throw serviceError("所选案件不存在或当前会话无权访问", 404, "matter_not_found");
    }

    const requestId = randomUUID();
    const abortController = new AbortController();
    const runState = { requestId, ownerKey: normalizedOwner, abortController };
    activeRuns.set(requestId, runState);

    return {
      requestId,
      async execute(onEvent) {
        try {
          return await runWorkflow({
            workflow: normalized.workflow,
            matterId: normalized.matterId,
            userPrompt: normalized.prompt,
            actorName: normalized.actorName,
            documentTypes: normalized.documentTypes,
            outputRoot,
            projectRoot,
            workspaceStore,
            abortController,
            pageAccessToken,
            onEvent,
          });
        } finally {
          activeRuns.delete(requestId);
        }
      },
    };
  }

  return {
    async getStatus({ outputRoot, pageAccessToken } = {}) {
      return runtimeStatus({ outputRoot, pageAccessToken, transport });
    },
    prepareRun,
    cancel(ownerKey, requestId) {
      const run = activeRuns.get(String(requestId ?? ""));
      if (!run || run.ownerKey !== ownerKey) return { cancelled: false };
      run.abortController.abort();
      activeRuns.delete(run.requestId);
      return { cancelled: true };
    },
    getDingTalkStatus(ownerKey = "default") {
      if (!allowDingTalk) {
        return {
          configured: false,
          transport: "dws-webhook",
          destinationLabel: "钉钉群机器人",
          message: "管理员尚未开放网页端钉钉发送",
        };
      }
      const configuration = dingTalkConfigurations.get(String(ownerKey));
      const status = dingTalkStatus(configuration ? { configuration } : undefined);
      return {
        ...status,
        message: status.configured
          ? configuration
            ? "当前用户已完成安全配置，发送前需要律师确认"
            : "目标群已由管理员配置，发送前需要律师确认"
          : "尚未配置钉钉群机器人，可在页面内完成配置",
      };
    },
    configureDingTalk(ownerKey, payload) {
      if (!allowDingTalk) throw serviceError("管理员尚未开放网页端钉钉发送", 403, "dingtalk_web_disabled");
      const normalizedOwner = requiredText(ownerKey, "会话标识", 200);
      try {
        const configuration = createDingTalkConfiguration(payload);
        dingTalkConfigurations.set(normalizedOwner, configuration);
        return this.getDingTalkStatus(normalizedOwner);
      } catch (error) {
        throw serviceError(error instanceof Error ? error.message : "钉钉配置无效", 400, "invalid_dingtalk_configuration");
      }
    },
    async sendDingTalk(ownerKey, payload) {
      if (!allowDingTalk) throw serviceError("管理员尚未开放网页端钉钉发送", 403, "dingtalk_web_disabled");
      const normalizedOwner = requiredText(ownerKey, "会话标识", 200);
      const previous = lastDingTalkSend.get(normalizedOwner) ?? 0;
      if (Date.now() - previous < DINGTALK_COOLDOWN_MS) {
        throw serviceError("发送过于频繁，请稍后再试", 429, "dingtalk_rate_limit");
      }
      const configuration = dingTalkConfigurations.get(normalizedOwner);
      const result = await sendDingTalkMessage(payload, configuration ? { configuration } : undefined);
      lastDingTalkSend.set(normalizedOwner, Date.now());
      return result;
    },
    shutdown() {
      for (const run of activeRuns.values()) run.abortController.abort();
      activeRuns.clear();
      dingTalkConfigurations.clear();
    },
    get activeRunCount() {
      return activeRuns.size;
    },
  };
}

export const webRuntimeServiceInternals = {
  normalizeRunPayload,
  serviceError,
};
