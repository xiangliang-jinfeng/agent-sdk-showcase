"use client";

import { useMemo, useState } from "react";

import { legalRegulations, regulationCategories, type LegalRegulation } from "./legal-regulations";
import type { Client, LegalSearchResponse, Matter, WorkspaceData, WorkItem } from "./workspace-data";

const referenceToday = new Date("2026-08-14T00:00:00+08:00").getTime();

export type LegalProvider = {
  id: string;
  name: string;
  jurisdiction: string;
  transport: string;
  configured: boolean;
  status: string;
  auth: string;
  capabilities: string[];
};

type CommonProps = {
  data: WorkspaceData;
  onOpenMatter: (matterId: string) => void;
};

function money(value: number) {
  if (!value) return "非诉专项";
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 0,
  }).format(value);
}

function compactMoney(value: number) {
  if (!value) return "¥0";
  return `¥${new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
}

function shortDate(value: string) {
  const date = new Date(value);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function workActionLabel(item: WorkItem) {
  if (item.status === "done") return "已完成";
  if (item.status === "doing") return "完成";
  return "开始处理";
}

export function TodayWorkspace({
  data,
  onOpenMatter,
  onExecuteWorkItem,
}: CommonProps & { onExecuteWorkItem: (item: WorkItem) => Promise<void> }) {
  const openItems = data.workItems.filter((item) => item.status !== "done");
  const urgentItems = openItems.filter((item) => item.priority === "high");
  const activeMatters = data.matters.filter((item) => item.status !== "已结案");
  const matterMap = new Map(data.matters.map((item) => [item.id, item]));

  return (
    <main className="work-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">2026年8月14日 · 星期五</div>
          <h1>早上好，陈律师</h1>
          <p>今天有 {openItems.length} 项工作，其中 {urgentItems.length} 项需要优先处理。</p>
        </div>
        <span className="data-source-badge"><i /> 案件库已同步 · {data.stats?.matters_total ?? data.matters.length} 件</span>
      </div>

      <section className="summary-cards" aria-label="今日概览">
        <article><span>今日待办</span><strong>{openItems.length}</strong><small>{urgentItems.length} 项高优先级</small></article>
        <article><span>办理中案件</span><strong>{data.stats?.active_matters ?? activeMatters.length}</strong><small>{data.matters.reduce((total, item) => total + item.missingEvidence, 0)} 项待补证</small></article>
        <article><span>开放商机</span><strong>{data.stats?.open_leads ?? 0}</strong><small>预计 {compactMoney(data.stats?.pipeline_value ?? 0)}</small></article>
        <article><span>应收账款</span><strong>{compactMoney(data.stats?.outstanding ?? 0)}</strong><small>{data.stats?.invoices_total ?? 0} 张账单记录</small></article>
      </section>

      <div className="work-grid">
        <section className="work-card work-queue-card">
          <div className="section-heading">
            <div><h2>我的工作队列</h2><p>处理结果会自动保存</p></div>
            <span>{openItems.length} 项未完成</span>
          </div>
          <div className="work-queue">
            {data.workItems.map((item) => {
              const matter = matterMap.get(item.matterId);
              return (
                <article className={`work-item ${item.status}`} key={item.id}>
                  <span className={`priority-marker ${item.priority}`} aria-hidden="true" />
                  <button type="button" className="work-item-copy" onClick={() => onOpenMatter(item.matterId)}>
                    <span className="work-meta"><b>{item.kind === "deadline" ? "期限" : item.kind === "client" ? "客户" : item.kind === "approval" ? "审批" : "复核"}</b>{matter?.number} · {matter?.title}</span>
                    <strong>{item.title}</strong>
                    <small>{item.detail}</small>
                  </button>
                  <div className="work-item-side">
                    <span>{shortDate(item.dueAt)} · {new Date(item.dueAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span>
                    <button
                      type="button"
                      disabled={item.status === "done"}
                      onClick={() => void onExecuteWorkItem(item)}
                    >
                      {workActionLabel(item)}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <aside className="work-side-stack">
          <section className="work-card deadline-card">
            <div className="section-heading"><div><h2>期限雷达</h2><p>未来 21 天</p></div><span className="live-dot">实时</span></div>
            {data.matters.slice().filter((item) => item.status !== "已结案" && item.nextDeadline >= "2026-08-14").sort((a, b) => a.nextDeadline.localeCompare(b.nextDeadline)).slice(0, 6).map((matter) => (
              <button type="button" key={matter.id} onClick={() => onOpenMatter(matter.id)}>
                <time>{shortDate(matter.nextDeadline)}</time>
                <span><strong>{matter.phase}</strong><small>{matter.title}</small></span>
                <b>{matter.owner}</b>
              </button>
            ))}
          </section>
          <section className="work-card agent-center-card">
            <div className="section-heading"><div><h2>Agent 工作中心</h2><p>案件协作与文书助手</p></div><span className="agent-label">受控执行</span></div>
            <div className="agent-center-stat"><strong>5</strong><span>项业务能力<br /><small>案件 · 法规 · 判例 · 利冲 · 文书</small></span></div>
            <p>只有律师主动执行时才读取必要案件上下文；生成与写入文书仍需人工批准。</p>
          </section>
        </aside>
      </div>
    </main>
  );
}

export function CasesWorkspace({ data, onOpenMatter, onCreateMatter }: CommonProps & { onCreateMatter: () => void }) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"all" | "active" | "mine" | "deadline" | "evidence" | "waiting" | "closed">("all");
  const [matterType, setMatterType] = useState("全部类型");
  const [owner, setOwner] = useState("全部负责人");
  const matterTypes = useMemo(() => ["全部类型", ...Array.from(new Set(data.matters.map((matter) => matter.type))).sort((a, b) => a.localeCompare(b, "zh-CN"))], [data.matters]);
  const owners = useMemo(() => ["全部负责人", ...Array.from(new Set(data.matters.map((matter) => matter.owner))).sort((a, b) => a.localeCompare(b, "zh-CN"))], [data.matters]);
  const filtered = useMemo(() => data.matters.filter((matter) => {
    const matchQuery = !query || `${matter.title}${matter.number}${matter.type}${matter.owner}`.toLowerCase().includes(query.toLowerCase());
    const matchType = matterType === "全部类型" || matter.type === matterType;
    const matchOwner = owner === "全部负责人" || matter.owner === owner;
    const isOpen = matter.status !== "已结案";
    const isMine = [matter.owner, ...matter.team].some((name) => name === "陈予安" || name === "陈律师");
    const isUpcoming = isOpen && matter.nextDeadline >= "2026-08-14" && matter.nextDeadline <= "2026-08-28";
    const matchScope = scope === "all"
      || (scope === "active" && isOpen)
      || (scope === "mine" && isMine)
      || (scope === "deadline" && isUpcoming)
      || (scope === "evidence" && isOpen && matter.missingEvidence > 0)
      || (scope === "waiting" && matter.status === "待客户反馈")
      || (scope === "closed" && matter.status === "已结案");
    return matchQuery && matchType && matchOwner && matchScope;
  }), [data.matters, matterType, owner, query, scope]);
  const scopeOptions = [
    ["all", "全部"],
    ["active", "正在进行中"],
    ["mine", "我负责"],
    ["deadline", "14 日内到期"],
    ["evidence", "待补证"],
    ["waiting", "待客户反馈"],
    ["closed", "已结案"],
  ] as const;
  const hasFilters = Boolean(query || scope !== "all" || matterType !== "全部类型" || owner !== "全部负责人");

  return (
    <main className="work-page">
      <div className="page-heading compact">
        <div><div className="eyebrow">案件管理</div><h1>案件</h1><p>{data.stats?.matters_total ?? data.matters.length} 件案件 · {data.stats?.documents ?? 0} 份文档 · 集中管理进展、期限与办理团队</p></div>
        <button type="button" className="primary-action" onClick={onCreateMatter}>＋ 新建案件</button>
      </div>
      <section className="portfolio-strip">
        <div><span>在办案件</span><strong>{data.stats?.active_matters ?? data.matters.length}</strong></div>
        <div><span>争议标的</span><strong>{money(data.matters.reduce((total, item) => total + item.amount, 0))}</strong></div>
        <div><span>待补证</span><strong>{data.matters.reduce((total, item) => total + item.missingEvidence, 0)}</strong></div>
        <div><span>累计工时</span><strong>{Math.round((data.stats?.total_minutes ?? 0) / 60).toLocaleString("zh-CN")}h</strong></div>
      </section>
      <section className="work-card matter-table-card">
        <div className="table-toolbar">
          <label><span aria-hidden="true">⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索案号、案件、律师" /></label>
          <span className="result-count">{filtered.length} 件案件{filtered.length > 40 ? " · 显示前 40 件" : ""}</span>
        </div>
        <div className="case-filter-toolbar" aria-label="案件筛选">
          <div className="case-filter-pills" role="group" aria-label="快捷筛选">
            {scopeOptions.map(([id, label]) => <button type="button" className={scope === id ? "active" : ""} aria-pressed={scope === id} key={id} onClick={() => setScope(id)}>{label}</button>)}
          </div>
          <div className="case-filter-selects">
            <label><span>案件类型</span><select value={matterType} onChange={(event) => setMatterType(event.target.value)}>{matterTypes.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label><span>负责人</span><select value={owner} onChange={(event) => setOwner(event.target.value)}>{owners.map((item) => <option key={item}>{item}</option>)}</select></label>
            {hasFilters && <button type="button" className="case-filter-reset" onClick={() => { setQuery(""); setScope("all"); setMatterType("全部类型"); setOwner("全部负责人"); }}>重置</button>}
          </div>
        </div>
        <div className="matter-table-head"><span>案件</span><span>阶段 / 状态</span><span>负责人</span><span>标的额</span><span>下一期限</span><span /></div>
        <div className="matter-table">
          {filtered.slice(0, 40).map((matter) => (
            <button type="button" className="matter-row" key={matter.id} onClick={() => onOpenMatter(matter.id)}>
              <span className="matter-identity"><i>{matter.title.slice(0, 1)}</i><span><strong>{matter.title}</strong><small>{matter.number} · {matter.type} · {matter.materials} 份材料</small></span></span>
              <span><b className="phase-chip">{matter.phase}</b><small>{matter.status}</small></span>
              <span><strong>{matter.owner}</strong><small>{matter.team.length} 人协作</small></span>
              <span><strong>{money(matter.amount)}</strong><small>{matter.missingEvidence} 项待补证</small></span>
              <span><strong>{shortDate(matter.nextDeadline)}</strong><small>距期限 {Math.max(0, Math.ceil((new Date(matter.nextDeadline).getTime() - referenceToday) / 86_400_000))} 天</small></span>
              <span className="row-arrow">›</span>
            </button>
          ))}
          {filtered.length === 0 && <div className="empty-state">没有符合筛选条件的案件</div>}
        </div>
      </section>
    </main>
  );
}

function ClientDetailDialog({
  client,
  matters,
  onClose,
  onOpenMatter,
  onCreateMatter,
}: {
  client: Client;
  matters: Matter[];
  onClose: () => void;
  onOpenMatter: (matterId: string) => void;
  onCreateMatter: (clientId: string) => void;
}) {
  const activeMatters = matters.filter((matter) => matter.status !== "已结案");
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="client-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="client-detail-title">
        <header className="client-detail-dialog-head">
          <div className="client-profile">
            <span>{client.name.slice(0, 1)}</span>
            <div><small>客户档案</small><h2 id="client-detail-title">{client.name}</h2><p>{client.kind} · {client.industry} · {client.region || "地区未登记"}</p></div>
          </div>
          <button type="button" aria-label="关闭客户详情" onClick={onClose}>×</button>
        </header>

        <div className="client-detail-metrics">
          <div><span>关联案件</span><strong>{matters.length}</strong><small>{activeMatters.length} 件正在进行</small></div>
          <div><span>累计开票</span><strong>{compactMoney(client.totalBilled ?? 0)}</strong><small>律所账单口径</small></div>
          <div><span>待收款</span><strong>{compactMoney(client.outstanding ?? 0)}</strong><small>{client.outstanding ? "需要跟进" : "暂无逾期"}</small></div>
          <div><span>利益冲突</span><strong>{client.conflictStatus}</strong><small>{client.risk || "正常"}</small></div>
        </div>

        <div className="client-detail-dialog-body">
          <section className="client-information-panel">
            <div className="section-heading"><div><h2>基本信息</h2><p>客户识别与主要联系信息</p></div></div>
            <dl>
              <div><dt>客户类型</dt><dd>{client.kind}</dd></div>
              <div><dt>所属行业</dt><dd>{client.industry || "未登记"}</dd></div>
              <div><dt>所在地区</dt><dd>{client.region || "未登记"}</dd></div>
              <div><dt>客户来源</dt><dd>{client.source || "内部转介"}</dd></div>
              <div><dt>主要联系人</dt><dd>{client.contact}</dd></div>
              <div><dt>联系电话</dt><dd>{client.phone}</dd></div>
              <div className="span-2"><dt>电子邮箱</dt><dd>{client.email}</dd></div>
              <div><dt>客户负责人</dt><dd>{client.owner}</dd></div>
              <div><dt>最近联系</dt><dd>{shortDate(client.lastContactAt)}</dd></div>
            </dl>
            <div className={`client-conflict-summary ${client.conflictStatus === "人工复核" ? "warning" : ""}`}>
              <span aria-hidden="true">利</span>
              <div><strong>{client.conflictStatus === "人工复核" ? "需要完成正式利益冲突复核" : "利益冲突初筛已通过"}</strong><p>{client.conflictStatus === "人工复核" ? "系统发现可能关联记录，接案前需由合伙人结合当事人和关联方完成复核。" : "当前本地客户与历史当事人索引未发现阻断项；新案件仍会再次进行利冲检查。"}</p></div>
            </div>
          </section>

          <section className="client-matter-panel">
            <div className="section-heading"><div><h2>关联案件</h2><p>点击进入案件工作区</p></div><span>{matters.length} 件</span></div>
            <div className="client-matter-list">
              {matters.map((matter) => (
                <button type="button" key={matter.id} onClick={() => { onClose(); onOpenMatter(matter.id); }}>
                  <span className="client-matter-symbol">案</span>
                  <span><strong>{matter.title}</strong><small>{matter.number} · {matter.type}</small><small>{matter.owner} · 下一期限 {shortDate(matter.nextDeadline)}</small></span>
                  <span><b>{matter.status}</b><i>›</i></span>
                </button>
              ))}
              {matters.length === 0 && <div className="client-matter-empty"><span>案</span><strong>还没有关联案件</strong><p>为该客户新建案件后，会在这里自动建立关联。</p></div>}
            </div>
          </section>
        </div>

        <footer className="client-detail-dialog-actions">
          <span>客户资料仅对当前律所团队可见</span>
          <div><button type="button" onClick={onClose}>关闭</button><button type="button" className="primary" onClick={() => { onClose(); onCreateMatter(client.id); }}>＋ 为此客户新建案件</button></div>
        </footer>
      </section>
    </div>
  );
}

export function ClientsWorkspace({
  data,
  onOpenMatter,
  focusedClientId,
  onCreateClient,
  onCreateMatter,
  onCreateLead,
}: CommonProps & {
  focusedClientId?: string;
  onCreateClient: () => void;
  onCreateMatter: (clientId?: string) => void;
  onCreateLead: () => void;
}) {
  const [selectedId, setSelectedId] = useState(focusedClientId || data.clients[0]?.id || "");
  const [detailOpen, setDetailOpen] = useState(Boolean(focusedClientId));
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"clients" | "leads">("clients");
  const selected = data.clients.find((client) => client.id === selectedId) ?? data.clients[0];
  const filtered = data.clients.filter((client) => `${client.name}${client.contact}${client.industry}`.toLowerCase().includes(query.toLowerCase()));
  const clientMatters = data.matters.filter((matter) => matter.clientId === selected?.id);
  const leads = data.leads ?? [];

  return (
    <main className="work-page">
      <div className="page-heading compact">
        <div><div className="eyebrow">律所 CRM · 客户、商机与账单</div><h1>客户与商机</h1><p>{data.stats?.clients_total ?? data.clients.length} 个客户 · {data.stats?.contacts_total ?? 0} 位联系人 · 联系信息仅保存在本机</p></div>
        <button type="button" className="primary-action" onClick={mode === "clients" ? onCreateClient : onCreateLead}>＋ {mode === "clients" ? "新建客户" : "新建商机"}</button>
      </div>
      <section className="portfolio-strip crm-portfolio">
        <div><span>活跃客户</span><strong>{data.stats?.active_clients ?? data.clients.length}</strong></div>
        <div><span>开放商机</span><strong>{data.stats?.open_leads ?? leads.length}</strong></div>
        <div><span>商机金额</span><strong>{compactMoney(data.stats?.pipeline_value ?? 0)}</strong></div>
        <div><span>应收账款</span><strong>{compactMoney(data.stats?.outstanding ?? 0)}</strong></div>
      </section>
      <div className="crm-tabs" role="tablist" aria-label="CRM 分类">
        <button type="button" role="tab" aria-selected={mode === "clients"} className={mode === "clients" ? "active" : ""} onClick={() => setMode("clients")}>客户库 <span>{data.clients.length}</span></button>
        <button type="button" role="tab" aria-selected={mode === "leads"} className={mode === "leads" ? "active" : ""} onClick={() => setMode("leads")}>销售线索 <span>{leads.length}</span></button>
      </div>
      {mode === "clients" && <div className="client-layout">
        <section className="work-card client-directory">
          <label className="directory-search"><span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索客户、联系人、行业" /></label>
          <div className="client-list-head"><span>客户</span><span>负责人</span><span>关联案件</span><span>冲突审查</span><span /></div>
          {filtered.slice(0, 50).map((client) => (
            <button type="button" key={client.id} className={selected?.id === client.id && detailOpen ? "client-row selected" : "client-row"} onClick={() => { setSelectedId(client.id); setDetailOpen(true); }}>
              <span className="client-name"><i>{client.name.slice(0, 1)}</i><span><strong>{client.name}</strong><small>{client.kind} · {client.industry}</small></span></span>
              <span><strong>{client.owner}</strong><small>{shortDate(client.lastContactAt)} 联系</small></span>
              <span className="client-matter-count"><strong>{client.matterCount ?? data.matters.filter((matter) => matter.clientId === client.id).length}</strong><small>件案件</small></span>
              <b className={client.conflictStatus === "人工复核" ? "risk-chip warning" : "risk-chip"}>{client.conflictStatus}</b>
              <span className="client-row-action">查看 ›</span>
            </button>
          ))}
          {filtered.length === 0 && <div className="empty-state">没有找到匹配的客户</div>}
        </section>
      </div>}
      {mode === "clients" && selected && detailOpen && <ClientDetailDialog client={selected} matters={clientMatters} onClose={() => setDetailOpen(false)} onOpenMatter={onOpenMatter} onCreateMatter={onCreateMatter} />}
      {mode === "leads" && (
        <section className="work-card lead-table-card">
          <div className="lead-table-head"><span>潜在客户</span><span>阶段</span><span>来源</span><span>负责人</span><span>预计金额</span><span>下次行动</span></div>
          <div className="lead-table">
            {leads.map((lead) => (
              <article className="lead-row" key={lead.id}>
                <span className="lead-company"><i>{lead.company.slice(0, 1)}</i><span><strong>{lead.company}</strong><small>{lead.name} · 创建于 {shortDate(lead.createdAt)}</small></span></span>
                <b className="lead-stage">{lead.stage}</b>
                <span>{lead.source}</span>
                <span>{lead.owner}</span>
                <strong>{money(lead.estimatedValue)}</strong>
                <time>{shortDate(lead.nextActionAt)}</time>
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

function RegulationLibrary() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof regulationCategories)[number]>("全部");
  const [selectedId, setSelectedId] = useState(legalRegulations[0].id);
  const filtered = useMemo(() => legalRegulations.filter((regulation) => {
    const normalized = query.trim().toLowerCase();
    const matchCategory = category === "全部" || regulation.category === category;
    const matchQuery = !normalized || `${regulation.title}${regulation.issuer}${regulation.summary}${regulation.tags.join("")}`.toLowerCase().includes(normalized);
    return matchCategory && matchQuery;
  }), [category, query]);
  const selected: LegalRegulation | undefined = filtered.find((regulation) => regulation.id === selectedId) ?? filtered[0];

  return (
    <section className="regulation-library" aria-label="法律法规库">
      <div className="regulation-summary-strip">
        <div><span>已收录</span><strong>{legalRegulations.length}</strong><small>部现行法律与司法解释</small></div>
        <div><span>业务领域</span><strong>{regulationCategories.length - 1}</strong><small>民商事、程序、劳动与合规</small></div>
        <div><span>来源</span><strong>官方</strong><small>全国人大及国家法律法规数据库</small></div>
      </div>

      <div className="regulation-toolbar">
        <label><span aria-hidden="true">⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索法规名称、业务领域或关键词" /></label>
        <div className="regulation-category-filter" role="group" aria-label="法规分类">
          {regulationCategories.map((item) => <button type="button" className={category === item ? "active" : ""} aria-pressed={category === item} key={item} onClick={() => setCategory(item)}>{item}</button>)}
        </div>
        <span>{filtered.length} 部</span>
      </div>

      <div className="regulation-layout">
        <section className="work-card regulation-list-panel">
          <header><div><strong>法规目录</strong><small>点击查看适用提示与官方原文</small></div><span>索引更新于 2026-08-16</span></header>
          <div className="regulation-list">
            {filtered.map((regulation) => (
              <button type="button" className={selected?.id === regulation.id ? "selected" : ""} key={regulation.id} onClick={() => setSelectedId(regulation.id)}>
                <span className="regulation-list-mark">{regulation.level === "司法解释" ? "释" : "法"}</span>
                <span><strong>{regulation.title}</strong><small>{regulation.category} · {regulation.level} · {regulation.issuer}</small><small>施行日期 {regulation.effectiveAt}</small></span>
                <span><b>{regulation.status}</b><i>›</i></span>
              </button>
            ))}
            {filtered.length === 0 && <div className="regulation-empty"><span>法</span><strong>没有匹配的法规</strong><p>可以尝试法规名称、业务领域或“合同”“证据”“数据”等关键词。</p></div>}
          </div>
        </section>

        {selected && (
          <article className="work-card regulation-detail-panel">
            <header>
              <div><span>{selected.category} · {selected.level}</span><h2>{selected.title}</h2></div>
              <b>{selected.status}</b>
            </header>
            <dl>
              <div><dt>制定机关</dt><dd>{selected.issuer}</dd></div>
              <div><dt>公布日期</dt><dd>{selected.publishedAt}</dd></div>
              <div><dt>施行日期</dt><dd>{selected.effectiveAt}</dd></div>
              <div><dt>权威来源</dt><dd>{selected.source}</dd></div>
            </dl>
            <section className="regulation-overview"><span>内容概览</span><p>{selected.summary}</p></section>
            <section className="regulation-key-points"><span>律师工作提示</span><ol>{selected.keyPoints.map((point) => <li key={point}>{point}</li>)}</ol></section>
            <div className="regulation-tags">{selected.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
            <footer>
              <p>本页是检索索引和工作摘要，不代替正式法条。引用前请在官方原文中核验条文、历史沿革与现行效力。</p>
              <a href={selected.sourceUrl} target="_blank" rel="noreferrer">查看官方原文 ↗</a>
            </footer>
          </article>
        )}
      </div>
    </section>
  );
}

export function KnowledgeWorkspace({
  data,
  providers,
  onSearch,
}: {
  data: WorkspaceData;
  providers: LegalProvider[];
  onSearch: (query: string) => Promise<LegalSearchResponse>;
}) {
  const [mode, setMode] = useState<"regulations" | "cases">("regulations");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [response, setResponse] = useState<LegalSearchResponse | null>(null);
  const courtListener = providers.find((provider) => provider.id === "courtlistener");
  const connectedProviders = providers.filter((provider) => provider.configured).length;

  async function submit(queryOverride?: string) {
    const value = (queryOverride ?? query).trim();
    if (value.length < 2 || loading) return;
    setQuery(value);
    setLoading(true);
    setError("");
    try {
      setResponse(await onSearch(value));
    } catch (searchError) {
      setResponse(null);
      setError(searchError instanceof Error ? searchError.message : "检索失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="work-page knowledge-page">
      <div className="page-heading compact">
        <div><div className="eyebrow">法律研究</div><h1>知识库</h1><p>统一查询现行法律法规、司法解释与外部判例，所有内容均保留权威来源。</p></div>
        {mode === "regulations"
          ? <span className="data-source-badge"><i /> {legalRegulations.length} 部官方法规已索引</span>
          : <span className={`data-source-badge ${connectedProviders ? "" : "offline"}`}><i /> {connectedProviders} 个外部案例源已授权</span>}
      </div>

      <div className="knowledge-tabs" role="tablist" aria-label="知识库类型">
        <button type="button" role="tab" aria-selected={mode === "regulations"} className={mode === "regulations" ? "active" : ""} onClick={() => setMode("regulations")}><span>法</span>法律法规 <b>{legalRegulations.length}</b></button>
        <button type="button" role="tab" aria-selected={mode === "cases"} className={mode === "cases" ? "active" : ""} onClick={() => setMode("cases")}><span>例</span>案例检索 <b>{response?.resultCount ?? ""}</b></button>
      </div>

      {mode === "regulations" ? <RegulationLibrary /> : (
        <>
          <section className="provider-grid">
            {providers.map((provider) => (
              <article className={provider.configured ? "provider-card connected" : "provider-card"} key={provider.id}>
                <div><span className="provider-logo">{provider.id === "courtlistener" ? "CL" : "中"}</span><span><strong>{provider.name}</strong><small>{provider.jurisdiction}</small></span><b>{provider.configured ? "已连接" : "待授权"}</b></div>
                <p>{provider.auth}</p>
                <footer><span>{provider.configured ? "可直接使用" : "需要管理员授权"}</span><span>{provider.capabilities.slice(0, 2).join(" · ")}</span></footer>
              </article>
            ))}
          </section>

          <section className="legal-search-card">
            <div className="legal-search-copy"><span>真实案例检索</span><strong>CourtListener 判例库</strong><small>覆盖美国联邦与州法院判例；不会自动发送当前案件材料。</small></div>
            <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <span aria-hidden="true">⌕</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入英文争点、案名或引证，例如 qualified immunity" />
              <button type="submit" disabled={loading || query.trim().length < 2}>{loading ? "检索中…" : "检索真实案例"}</button>
            </form>
            {!courtListener?.configured && (
              <div className="provider-setup-note"><strong>还差一次管理员授权</strong><span>取得 CourtListener 访问凭证并由管理员在桌面应用所在电脑完成授权，重启后即可检索。访问凭证不会显示在页面中。</span><a href="https://www.courtlistener.com/register/" target="_blank" rel="noreferrer">获取访问权限 ↗</a></div>
            )}
            {error && <div className="search-error" role="alert">{error}</div>}
          </section>

          <div className="knowledge-layout">
            <section className="work-card research-results">
              <div className="section-heading"><div><h2>{response ? `检索结果 · ${response.resultCount.toLocaleString("zh-CN")}` : "检索结果"}</h2><p>{response ? response.notice : "结果将显示法院、日期、引证和原文入口"}</p></div>{response && <span>官方来源</span>}</div>
              {!response && !loading && <div className="knowledge-empty"><span>法</span><strong>从一个具体争点开始</strong><p>此处不再展示预制案例。只有外部法律数据源实际返回的内容才会出现在结果区。</p></div>}
              {response?.results.map((item) => (
                <article className="case-result" key={item.id}>
                  <div><span>{item.court}</span><time>{item.dateFiled || "日期未返回"}</time></div>
                  <h3>{item.title}</h3>
                  <p>{item.snippet || "该条结果未返回摘要，请打开原文核验。"}</p>
                  <footer><span>{item.citation || item.docketNumber || `CourtListener ID ${item.id}`}</span><a href={item.url} target="_blank" rel="noreferrer">查看法院文书原文 ↗</a></footer>
                </article>
              ))}
              {response && response.results.length === 0 && <div className="empty-state">真实数据源没有返回匹配结果，请更换检索词。</div>}
            </section>

            <aside className="knowledge-side">
              <section className="work-card saved-search-card"><div className="section-heading"><div><h2>已保存检索</h2><p>{data.knowledge.savedSearches.length} 条 · 点击即检索</p></div></div>{data.knowledge.savedSearches.map((item) => <button type="button" key={item.id} onClick={() => void submit(item.query)}><span><strong>{item.title}</strong><small>{item.provider} · {item.query}</small></span><b>›</b></button>)}</section>
              <section className="work-card china-provider-note"><span className="provider-logo">中</span><h2>中国案例库授权</h2><p>当前尚未取得可供本应用直接调用的权威案例数据授权。管理员接入律所采购的案例库后，这里才会展示真实结果；未授权前不会抓取网页或伪造案例。</p><a href="https://rmfyalk.court.gov.cn/" target="_blank" rel="noreferrer">打开人民法院案例库 ↗</a></section>
            </aside>
          </div>
        </>
      )}
    </main>
  );
}
