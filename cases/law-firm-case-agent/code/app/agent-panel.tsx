"use client";

import { useEffect, useRef, type FormEvent } from "react";

import type { AgentExportFormat } from "./agent-artifacts";
import type { RuntimeMode, RuntimeStatus } from "./capability-center";
import { MarkdownContent } from "./markdown-content";

export type AgentTaskState = "idle" | "running" | "complete" | "review" | "drafting" | "approved";
export type AgentLayout = "collapsed" | "normal" | "expanded";
export type AgentContextMode = "workspace" | "matter";

export type AgentLogEntry = {
  id: string;
  time: string;
  level: "info" | "success" | "warning" | "error";
  event: string;
  sdkApi: string;
  label: string;
  detail: string;
};

export type AgentActivity = {
  id?: string;
  title: string;
  detail: string;
  time: string;
  kind: "done" | "warning" | "running" | "pending";
};

const matterSuggestions = [
  "完成立案前核查，并列出补证清单",
  "检查本案证据链和关键事实矛盾",
  "生成给客户的案件进展简报",
];

const workspaceSuggestions = [
  "我接下来一周有哪些需要做的事情？",
  "帮我找涉及设备采购、已经交付但仍有欠款的案件",
  "列出我负责且正在进行中的高优先级事项",
];

function runtimeCopy(mode: RuntimeMode, status: RuntimeStatus | null) {
  if (mode === "local") {
    return status?.available === false
      ? { label: "服务需要检查", tone: "danger" }
      : { label: "业务服务已就绪", tone: "ready" };
  }
  if (mode === "checking") return { label: "正在检查服务", tone: "checking" };
  return { label: "业务服务未连接", tone: "preview" };
}

function taskCopy(state: AgentTaskState, contextMode: AgentContextMode) {
  if (state === "running") return contextMode === "workspace" ? "正在跨案件检索工作区资料…" : "正在核对案件资料并执行工作步骤…";
  if (state === "drafting") return "正在生成经批准的受控草稿…";
  if (state === "complete") return "全所检索已完成，可以继续追问或进入具体案件。";
  if (state === "review") return "分析完成，等待律师复核与批准。";
  if (state === "approved") return "草稿已保存，并记录审计日志。";
  return "可以直接提问，也可以从推荐任务开始。";
}

export function AgentPanel({
  runtimeMode,
  runtimeStatus,
  taskState,
  contextMode,
  activeMatterTitle,
  activeMatterNumber,
  workspaceMatterCount,
  workspaceClientCount,
  workspaceOpenWorkItemCount,
  resultMatters,
  command,
  lastCommand,
  agentOutput,
  activities,
  onCommandChange,
  onRun,
  onPickPrompt,
  onExport,
  onSendDingTalk,
  exportingFormat,
  onReview,
  onAttach,
  layout,
  onLayoutChange,
  logs,
  logsOpen,
  onLogsToggle,
  onOpenMatter,
}: {
  runtimeMode: RuntimeMode;
  runtimeStatus: RuntimeStatus | null;
  taskState: AgentTaskState;
  contextMode: AgentContextMode;
  activeMatterTitle: string;
  activeMatterNumber: string;
  workspaceMatterCount: number;
  workspaceClientCount: number;
  workspaceOpenWorkItemCount: number;
  resultMatters: Array<{ id: string; number: string; title: string; status: string }>;
  command: string;
  lastCommand: string;
  agentOutput: string;
  activities: AgentActivity[];
  onCommandChange: (value: string) => void;
  onRun: () => void;
  onPickPrompt: (value: string) => void;
  onExport: (format: AgentExportFormat) => void;
  onSendDingTalk: () => void;
  exportingFormat: AgentExportFormat | null;
  onReview: () => void;
  onAttach: () => void;
  layout: AgentLayout;
  onLayoutChange: (layout: AgentLayout) => void;
  logs: AgentLogEntry[];
  logsOpen: boolean;
  onLogsToggle: () => void;
  onOpenMatter: (matterId: string) => void;
}) {
  const conversationRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const logListRef = useRef<HTMLDivElement>(null);
  const runtime = runtimeCopy(runtimeMode, runtimeStatus);
  const busy = taskState === "running" || taskState === "drafting";
  const finishedActivityCount = activities.filter((item) => item.kind === "done" || item.kind === "warning").length;
  const activeMethods = contextMode === "workspace"
    ? ["全所工作检索"]
    : taskState === "drafting" || taskState === "approved"
    ? ["诉讼文书起草"]
    : ["案情初筛", "证据矩阵", "法律检索备忘"];
  const readyServiceCount = runtimeStatus?.mcpServers.filter((item) => ["connected", "ready"].includes(item.status)).length ?? 3;
  const suggestions = contextMode === "workspace" ? workspaceSuggestions : matterSuggestions;

  useEffect(() => {
    if (logsOpen) {
      const logList = logListRef.current;
      if (logList) logList.scrollTop = logList.scrollHeight;
    }
    const conversation = conversationRef.current;
    if (!conversation) return;
    const result = resultRef.current;
    if (result && agentOutput && !busy) {
      const distanceToResult = result.getBoundingClientRect().top - conversation.getBoundingClientRect().top;
      conversation.scrollTop = Math.max(0, conversation.scrollTop + distanceToResult - 8);
      return;
    }
    conversation.scrollTop = conversation.scrollHeight;
  }, [activities.length, agentOutput, busy, logs.length, logsOpen]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onRun();
  }

  if (layout === "collapsed") {
    return (
      <aside className="agent-rail collapsed" aria-label="律枢 Agent 已收起">
        <button type="button" className="agent-restore" onClick={() => onLayoutChange("normal")} aria-label="展开律枢 Agent">
          <span className="agent-orb" aria-hidden="true">✦</span><strong>Agent</strong><small>展开</small>
        </button>
      </aside>
    );
  }

  return (
    <aside className={`agent-rail ${layout}`} aria-label="律枢 Agent 对话">
      <header className="agent-rail-head">
        <div className="agent-identity">
          <span className="agent-orb" aria-hidden="true">✦</span>
          <div><strong>律枢 Agent</strong><small>律师工作流助手</small></div>
        </div>
        <div className="agent-head-actions">
          <button type="button" className={logsOpen ? "active" : ""} aria-pressed={logsOpen} onClick={onLogsToggle}>{logsOpen ? "关闭日志" : `开启日志${logs.length ? ` ${logs.length}` : ""}`}</button>
          <div className="agent-layout-switch" role="group" aria-label="Agent 布局">
            {([
              ["collapsed", "收起 Agent"],
              ["normal", "标准布局"],
              ["expanded", "最大化 Agent"],
            ] as const).map(([id, label]) => (
              <button type="button" className={layout === id ? "active" : ""} aria-label={label} aria-pressed={layout === id} title={label} key={id} onClick={() => onLayoutChange(id)}>
                <span className={`agent-layout-glyph ${id}`} aria-hidden="true"><i /><i /></span>
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="agent-runtime-row">
        <span className={`agent-runtime-pill ${runtime.tone}`}><i />{runtime.label}</span>
        <span>{readyServiceCount} 项服务 · {runtimeStatus?.skills?.length ?? 5} 套工作方法</span>
      </div>

      <section className={`agent-context-card context-${contextMode}`}>
        <div><span>{contextMode === "workspace" ? "当前工作范围" : "当前案件上下文"}</span><b>{contextMode === "workspace" ? "全所检索" : "仅本案"}</b></div>
        <strong>{contextMode === "workspace" ? "争议解决组 · 全所工作台" : activeMatterTitle}</strong>
        <small>{contextMode === "workspace"
          ? `${workspaceMatterCount} 件案件 · ${workspaceClientCount} 个客户 · ${workspaceOpenWorkItemCount} 项未完成事项`
          : `${activeMatterNumber} · 对话不会自动带入其他客户资料`}</small>
      </section>

      <div className={`agent-workspace ${logsOpen ? "with-logs" : ""}`}>
        {logsOpen && (
          <section className="agent-sdk-log-view" aria-label="Qoder Agent SDK 执行日志" aria-live="polite">
            <div className="agent-log-heading">
              <div><strong>Qoder Agent 执行日志</strong><small>实时事件 · 对话同步保留</small></div>
              <span>{runtimeStatus?.sdkVersion && runtimeStatus.sdkVersion !== "unknown" ? `SDK ${runtimeStatus.sdkVersion}` : "SDK"}</span>
            </div>
            {logs.length === 0 ? (
              <div className="agent-log-empty"><span>⌁</span><strong>还没有执行记录</strong><p>发送律师任务后，这里会显示 `query()`、Skills、MCP、工具调用、流式输出和最终结果。</p></div>
            ) : (
              <div className="agent-log-list" ref={logListRef}>
                {logs.map((entry) => (
                  <article className={entry.level} key={entry.id}>
                    <time>{entry.time}</time>
                    <span>{entry.level === "success" ? "✓" : entry.level === "error" ? "×" : entry.level === "warning" ? "!" : "·"}</span>
                    <div><div><code>{entry.sdkApi}</code><b>{entry.event}</b></div><strong>{entry.label}</strong><p>{entry.detail}</p></div>
                  </article>
                ))}
              </div>
            )}
            <footer>日志来自服务端 SDK 事件；不会展示凭证、Token 或其他案件内容。</footer>
          </section>
        )}

        <div className="agent-conversation" aria-live="polite" ref={conversationRef}>
        <div className="chat-message assistant">
          <span className="chat-avatar">律</span>
          <div>
            <p>{contextMode === "workspace"
              ? "我可以跨全部案件、客户、待办和知识库检索。你可以问近期工作安排，也可以描述事实来找回记不清名称的案件。"
              : "我已连接当前案件。可以让我做案情初筛、证据核查、法律检索或准备文书草稿。"}</p>
            <small>{taskCopy(taskState, contextMode)}</small>
          </div>
        </div>

        {!lastCommand && taskState === "idle" && (
          <div className="agent-suggestions">
            {suggestions.map((item) => <button type="button" key={item} onClick={() => onPickPrompt(item)}>{item}<span>↗</span></button>)}
          </div>
        )}

        {lastCommand && (
          <div className="chat-message user"><div><p>{lastCommand}</p><small>你 · {contextMode === "workspace" ? "全所工作台" : "当前案件"}</small></div></div>
        )}

        {taskState !== "idle" && activities.length > 0 && (
          <section className="agent-tool-trace">
            <div className="trace-head"><span>执行进度</span><b>{finishedActivityCount}/{activities.length}</b></div>
            <div className="trace-skill-row"><span>工作方法</span>{activeMethods.map((method) => <code key={method}>{method}</code>)}</div>
            {activities.map((activity, index) => (
              <div className={`trace-item ${activity.kind}`} key={activity.id ?? `${activity.title}-${index}`}>
                <i>{activity.kind === "done" ? "✓" : activity.kind === "warning" ? "!" : activity.kind === "running" ? "↻" : "·"}</i>
                <span><strong>{activity.title}</strong><small>{activity.detail}</small></span>
              </div>
            ))}
          </section>
        )}

        {busy && (
          <div className="chat-message assistant thinking">
            <span className="chat-avatar">律</span>
            <div><p><i /><i /><i /></p><small>{taskCopy(taskState, contextMode)}</small></div>
          </div>
        )}

        {agentOutput && !busy && (
          <div className="chat-message assistant result" ref={resultRef}>
            <span className="chat-avatar">律</span>
            <div>
              <MarkdownContent className="agent-answer-markdown">{agentOutput}</MarkdownContent>
              {contextMode === "workspace" && resultMatters.length > 0 && (
                <div className="agent-result-matters" aria-label="回答中提到的案件">
                  <span>回答中提到的案件</span>
                  {resultMatters.map((matter) => (
                    <button type="button" key={matter.id} onClick={() => onOpenMatter(matter.id)}>
                      <span><strong>{matter.title}</strong><small>{matter.number} · {matter.status}</small></span><b>进入案件 →</b>
                    </button>
                  ))}
                </div>
              )}
              <small>Agent 分析 · 仍需律师复核</small>
              <div className="agent-result-actions" aria-label="Agent 回答操作">
                <button type="button" className="dingtalk-share-button" onClick={onSendDingTalk}><span aria-hidden="true">钉</span>发送钉钉</button>
                <span className="download-label">下载</span>
                {(["md", "docx", "pdf"] as AgentExportFormat[]).map((format) => (
                  <button
                    type="button"
                    className="artifact-download-button"
                    disabled={Boolean(exportingFormat)}
                    key={format}
                    onClick={() => onExport(format)}
                  >
                    {exportingFormat === format ? "生成中" : format.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {contextMode === "matter" && taskState === "review" && (
          <section className="chat-approval">
            <span>需要律师决定</span>
            <strong>是否生成《起诉状》和《证据目录》草稿？</strong>
            <p>这是本次工作流唯一可写操作，不会发送给法院、客户或第三方。</p>
            <div><button type="button" onClick={onReview}>查看内容</button><button type="button" className="primary" onClick={onReview}>审核并决定</button></div>
          </section>
        )}
        </div>
      </div>

      <form className="agent-composer" onSubmit={submit}>
        <textarea
          aria-label="给律枢 Agent 的指令"
          value={command}
          onChange={(event) => onCommandChange(event.target.value)}
          placeholder="输入需要 Agent 完成的律师工作…"
          disabled={busy}
          rows={3}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (command.trim() && !busy) onRun();
            }
          }}
        />
        <div>
          <button type="button" className="composer-attach" aria-label="附加材料" onClick={onAttach}>＋</button>
          <span>Enter 发送 · Shift+Enter 换行</span>
          <button type="submit" className="composer-send" disabled={!command.trim() || busy} aria-label="发送给 Agent">{busy ? "↻" : "↑"}</button>
        </div>
      </form>

      <footer className="agent-rail-foot"><span>盾</span>{contextMode === "workspace" ? "跨案件只读检索 · 进入案件后再办理" : "只读工具自动执行 · 写入必须人工批准"}</footer>
    </aside>
  );
}
