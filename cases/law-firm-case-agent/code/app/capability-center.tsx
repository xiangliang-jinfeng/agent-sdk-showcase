"use client";

export type RuntimeMode = "checking" | "local" | "preview";

export type RuntimeSkill = {
  name: string;
  description?: string;
  source?: string;
  status?: string;
};

export type RuntimeStatus = {
  protocolVersion: string;
  configured: boolean;
  connected: boolean;
  available: boolean;
  runtime: string;
  runtimeKind: "local" | "preview";
  transport: "electron-ipc" | "web-local-http" | "none";
  message: string;
  capabilities: {
    streaming: boolean;
    tools: boolean;
    imageGeneration: boolean;
    artifactArchive: boolean;
    sessionResume: boolean;
    humanApproval?: boolean;
  };
  runtimeLabel: string;
  sdkVersion: string;
  qoderCliVersion: string;
  authMode: string;
  outputRoot?: string | null;
  mcpServers: Array<{
    name: string;
    label?: string;
    mode?: string;
    connection?: string;
    status: string;
    tools?: readonly string[];
    error?: string | null;
  }>;
  skills?: RuntimeSkill[];
};

export const mcpCatalog = [
  {
    name: "case_file",
    mark: "卷",
    label: "案件与材料",
    mode: "自动读取",
    source: "案管档案与材料库",
    tools: ["跨案件检索工作区", "读取案件上下文", "检索材料与关键摘录", "读取证据矩阵"],
    boundary: "全所工作台可检索有权访问的业务索引；进入案件后收窄为当前案件。",
  },
  {
    name: "legal_research",
    mark: "法",
    label: "中国法规检索",
    mode: "授权后读取",
    source: "律所采购的法规案例库",
    tools: ["检索法律来源", "读取来源详情"],
    boundary: "未获权威来源授权时，只能提供待核验的检索方向，不能直接作为法律依据。",
  },
  {
    name: "courtlistener",
    mark: "CL",
    label: "境外判例检索",
    mode: "授权后读取",
    source: "CourtListener 官方判例库",
    tools: ["检索美国判例"],
    boundary: "仅发送检索词；结果必须标注美国管辖区，不能替代中国法检索。",
  },
  {
    name: "firm_ops",
    mark: "所",
    label: "利冲与期限",
    mode: "自动读取",
    source: "客户、利冲与期限信息",
    tools: ["利益冲突初筛", "读取全所待办与日程", "读取案件期限"],
    boundary: "仅做初筛和提醒，正式接案仍由律师完成冲突审查。",
  },
  {
    name: "document_workbench",
    mark: "文",
    label: "文书工作台",
    mode: "律师批准后写入",
    source: "律所模板与受控草稿区",
    tools: ["读取律所模板", "生成受控草稿"],
    boundary: "不能发送、提交或立案；每次写入都需要宿主应用批准并记审计日志。",
  },
] as const;

export const skillCatalog = [
  {
    name: "firm-workspace",
    label: "全所工作检索",
    trigger: "未选择案件时查询工作安排，或根据模糊描述定位案件",
    output: "跨案件待办清单、候选案件、匹配依据与可继续进入的案件 ID",
    mcps: ["案件卷宗", "律所业务", "法规检索"],
  },
  {
    name: "matter-intake",
    label: "案情初筛",
    trigger: "新案登记、接案评估、立案前核查",
    output: "已核验事实、当事人主张、冲突提醒、期限风险和下一步清单",
    mcps: ["案件卷宗", "律所业务"],
  },
  {
    name: "evidence-matrix",
    label: "证据矩阵",
    trigger: "补证检查、举证准备、材料矛盾核对",
    output: "待证事实 × 证据来源 × 完整度 × 缺口，保留稳定来源 ID",
    mcps: ["案件卷宗"],
  },
  {
    name: "legal-research-memo",
    label: "法律检索备忘",
    trigger: "争点研究、法规与判例线索检索",
    output: "按管辖区分组的检索备忘，严格区分已核验来源与检索线索",
    mcps: ["法规检索", "CourtListener"],
  },
  {
    name: "litigation-drafting",
    label: "诉讼文书起草",
    trigger: "律师批准生成起诉状、证据目录等受控草稿",
    output: "带事实来源和待核字段的可审计 Markdown 草稿",
    mcps: ["案件卷宗", "文书工作台"],
  },
] as const;

function statusLabel(status?: string) {
  if (status === "connected" || status === "ready") return "可用";
  if (status === "needs-auth" || status === "needs-credentials") return "待授权";
  if (status === "failed") return "需要检查";
  if (status === "disabled") return "已停用";
  return "可用";
}

export function CapabilityCenter({
  runtimeMode,
  runtimeStatus,
  onStartDemo,
}: {
  runtimeMode: RuntimeMode;
  runtimeStatus: RuntimeStatus | null;
  onStartDemo: () => void;
}) {
  const toolCount = mcpCatalog.reduce((total, item) => total + item.tools.length, 0);
  const readyCount = runtimeStatus?.mcpServers.filter((item) => ["connected", "ready"].includes(item.status)).length
    ?? mcpCatalog.filter((item) => item.name !== "courtlistener" && item.name !== "legal_research").length;
  const runtimeLabel = runtimeMode === "local"
    ? runtimeStatus?.available === false ? "Agent 服务需要检查" : `${readyCount} 项服务可用`
    : runtimeMode === "checking" ? "正在检查业务服务" : "业务服务未连接";

  return (
    <main className="capability-page">
      <div className="capability-heading">
        <div>
          <div className="eyebrow">智能协作</div>
          <h1>数据与能力</h1>
          <p>查看 Agent 当前可以使用的业务资料、专业工作方法，以及需要律师确认的操作边界。</p>
        </div>
        <span className={`capability-runtime ${runtimeMode}`}><i />{runtimeLabel}</span>
      </div>

      <section className="runtime-overview">
        <article className="runtime-hero-card">
          <div className="runtime-logo">律</div>
          <div>
            <span>律师工作助手</span>
            <h2>律枢 Agent</h2>
            <p>未选择案件时可跨全所业务索引查找案件和工作安排；进入案件后自动收窄资料范围，再组合案情核查、证据整理、法律研究与文书准备。</p>
          </div>
          <dl>
            <div><dt>工作范围</dt><dd>全所 / 当前案件</dd></div>
            <div><dt>资料范围</dt><dd>最小必要</dd></div>
            <div><dt>写入操作</dt><dd>律师确认</dd></div>
          </dl>
        </article>
        <div className="capability-stat-grid">
          <article><strong>{mcpCatalog.length}</strong><span>业务服务</span><small>案件资料与外部来源</small></article>
          <article><strong>{toolCount}</strong><span>可执行动作</span><small>读取、检索与草稿生成</small></article>
          <article><strong>{skillCatalog.length}</strong><span>专业工作方法</span><small>覆盖办案关键环节</small></article>
          <article><strong>1</strong><span>人工确认点</span><small>文书写入前逐次确认</small></article>
        </div>
      </section>

      <section className="capability-flow" aria-label="Agent 执行链路">
        <div className="capability-section-title"><div><span>01</span><h2>一次律师任务如何执行</h2></div><p>从当前案件出发，只读取必要资料，并把需要专业判断的步骤留给律师。</p></div>
        <div className="flow-track">
          {[
            ["律师下达任务", "自动绑定当前案件"],
            ["选择工作方法", "按任务匹配办案流程"],
            ["读取必要资料", "案件之外的数据默认不可见"],
            ["呈现分析结果", "过程和资料来源可核验"],
            ["律师确认", "文书写入等操作按次放行"],
          ].map(([title, detail], index) => (
            <div className="flow-step" key={title}>
              <b>{index + 1}</b><strong>{title}</strong><small>{detail}</small>
              {index < 4 && <span aria-hidden="true">→</span>}
            </div>
          ))}
        </div>
      </section>

      <section className="capability-section">
        <div className="capability-section-title"><div><span>02</span><h2>已接入的业务服务</h2></div><p>{mcpCatalog.length} 项服务 · {toolCount} 个可用动作 · 默认最小权限</p></div>
        <div className="mcp-catalog-grid">
          {mcpCatalog.map((item) => {
            const actual = runtimeStatus?.mcpServers.find((server) => server.name === item.name);
            const requiresExternalAuthorization = item.name === "courtlistener" || item.name === "legal_research";
            const state = actual ? statusLabel(actual.status) : requiresExternalAuthorization ? "待授权" : "可用";
            return (
              <article key={item.name}>
                <div className="catalog-card-head">
                  <span className="catalog-mark">{item.mark}</span>
                  <div><h3>{item.label}</h3><small>{item.source}</small></div>
                  <span className={`catalog-status ${state === "可用" ? "ready" : state === "待授权" ? "waiting" : ""}`}><i />{state}</span>
                </div>
                <div className="catalog-meta"><span>{item.mode}</span><span>{actual?.connection === "remote" ? "律所已授权数据源" : state === "可用" ? "当前设备可用" : "授权后启用"}</span></div>
                <ul>{item.tools.map((tool) => <li key={tool}><span>✓</span>{tool}</li>)}</ul>
                <p><strong>边界：</strong>{item.boundary}</p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="capability-section">
        <div className="capability-section-title"><div><span>03</span><h2>专业工作方法</h2></div><p>每项方法都有固定核验步骤、交付标准与数据边界</p></div>
        <div className="skill-catalog-grid">
          {skillCatalog.map((skill, index) => {
            const discovered = runtimeStatus?.skills?.some((item) => item.name === skill.name);
            return (
              <article key={skill.name}>
                <div className="skill-index">S{String(index + 1).padStart(2, "0")}</div>
                <div className="skill-copy">
                  <div><h3>{skill.label}</h3><span>{discovered ? "可用" : runtimeMode === "local" ? "任务开始时启用" : "可用"}</span></div>
                  <p><b>何时使用</b>{skill.trigger}</p>
                  <p><b>交付结果</b>{skill.output}</p>
                  <div>{skill.mcps.map((mcp) => <span key={mcp}>{mcp}</span>)}</div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="demo-runbook">
        <div className="capability-section-title"><div><span>04</span><h2>5 分钟现场 Demo</h2></div><p>从真实业务问题出发，而不是逐页介绍功能。</p></div>
        <div className="demo-runbook-body">
          <ol>
            <li><b>打开案件</b><span>进入“华辰科技诉远景供应链”，强调 37 份材料和 5 项待补证。</span></li>
            <li><b>下达任务</b><span>在右侧对话中发送“完成立案前核查，并列出补证清单”。</span></li>
            <li><b>观察执行</b><span>查看 Agent 依次核对卷宗、证据、期限、利冲与法律检索结果。</span></li>
            <li><b>律师复核</b><span>重点查看 12 万元差额、代签及终验权限、催款与邮件原始载体三个风险点。</span></li>
            <li><b>批准写入</b><span>点击批准后，系统才会在受控草稿区生成起诉状和证据目录。</span></li>
          </ol>
          <aside>
            <span>推荐开场</span>
            <blockquote>“它不只是回答问题，而是能在授权范围内读取案件资料、执行办案流程，再把需要律师判断的地方清楚地留给人。”</blockquote>
            <button type="button" onClick={onStartDemo}>进入华辰案件并开始演示 →</button>
          </aside>
        </div>
      </section>
    </main>
  );
}
