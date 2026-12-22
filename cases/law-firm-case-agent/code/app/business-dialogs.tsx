"use client";

import { useState, type FormEvent, type ReactNode } from "react";

import type {
  Client,
  CreateClientInput,
  CreateLeadInput,
  CreateMatterInput,
} from "./workspace-data";

type DialogBaseProps = {
  owners: string[];
  saving: boolean;
  error: string;
  onClose: () => void;
};

function futureDate(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function DialogShell({
  title,
  kicker,
  description,
  saving,
  error,
  onClose,
  onSubmit,
  submitLabel,
  children,
}: {
  title: string;
  kicker: string;
  description: string;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  submitLabel: string;
  children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <section className="business-dialog" role="dialog" aria-modal="true" aria-labelledby="business-dialog-title">
        <form onSubmit={onSubmit}>
          <header className="business-dialog-head">
            <div><span>{kicker}</span><h2 id="business-dialog-title">{title}</h2><p>{description}</p></div>
            <button type="button" aria-label="关闭" disabled={saving} onClick={onClose}>×</button>
          </header>
          <div className="business-dialog-body">{children}</div>
          {error && <p className="business-dialog-error" role="alert">{error}</p>}
          <footer className="business-dialog-actions">
            <button type="button" disabled={saving} onClick={onClose}>取消</button>
            <button type="submit" className="primary" disabled={saving}>{saving ? "正在保存…" : submitLabel}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export function CreateClientDialog({ owners, saving, error, onClose, onSubmit }: DialogBaseProps & {
  onSubmit: (input: CreateClientInput) => Promise<void>;
}) {
  const [form, setForm] = useState<CreateClientInput>({
    name: "",
    kind: "企业客户",
    industry: "",
    region: "上海",
    contact: "",
    phone: "",
    email: "",
    owner: owners[0] ?? "陈律师",
    source: "客户转介",
  });

  function update<Key extends keyof CreateClientInput>(key: Key, value: CreateClientInput[Key]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  return (
    <DialogShell
      title="新建客户"
      kicker="客户档案"
      description="登记主体与主要联系人；保存时自动完成名称冲突初筛。"
      saving={saving}
      error={error}
      onClose={onClose}
      submitLabel="保存客户"
      onSubmit={(event) => { event.preventDefault(); void onSubmit(form); }}
    >
      <div className="business-form-section">
        <div className="business-form-title"><strong>基本信息</strong><span>用于客户识别与后续案件关联</span></div>
        <div className="business-form-grid">
          <label className="span-2"><span>客户名称 *</span><input required maxLength={120} value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="请输入企业或个人全称" /></label>
          <label><span>客户类型 *</span><select required value={form.kind} onChange={(event) => update("kind", event.target.value)}><option>企业客户</option><option>个人客户</option><option>政府及事业单位</option><option>顾问客户</option></select></label>
          <label><span>所属行业 *</span><input required maxLength={80} value={form.industry} onChange={(event) => update("industry", event.target.value)} placeholder="例如：工业制造" /></label>
          <label><span>所在地区 *</span><input required maxLength={80} value={form.region} onChange={(event) => update("region", event.target.value)} placeholder="城市或省份" /></label>
          <label><span>客户来源 *</span><select required value={form.source} onChange={(event) => update("source", event.target.value)}><option>客户转介</option><option>合伙人拓展</option><option>行业活动</option><option>官网咨询</option><option>内部转介</option><option>公开招标</option></select></label>
          <label className="span-2"><span>客户负责人 *</span><select required value={form.owner} onChange={(event) => update("owner", event.target.value)}>{owners.map((owner) => <option key={owner}>{owner}</option>)}</select></label>
        </div>
      </div>
      <div className="business-form-section">
        <div className="business-form-title"><strong>主要联系人</strong><span>可在客户详情中继续补充其他联系人</span></div>
        <div className="business-form-grid">
          <label><span>姓名 *</span><input required maxLength={80} value={form.contact} onChange={(event) => update("contact", event.target.value)} placeholder="联系人姓名" /></label>
          <label><span>联系电话 *</span><input required maxLength={40} value={form.phone} onChange={(event) => update("phone", event.target.value)} placeholder="手机或座机" /></label>
          <label className="span-2"><span>邮箱</span><input type="email" maxLength={160} value={form.email} onChange={(event) => update("email", event.target.value)} placeholder="name@company.com" /></label>
        </div>
      </div>
      <div className="business-form-note"><span aria-hidden="true">盾</span><p><strong>保存后不会自动通过正式利冲。</strong>系统只做名称初筛；命中历史记录时会标记为“人工复核”。</p></div>
    </DialogShell>
  );
}

export function CreateMatterDialog({
  clients,
  initialClientId,
  owners,
  saving,
  error,
  onClose,
  onSubmit,
}: DialogBaseProps & {
  clients: Client[];
  initialClientId?: string;
  onSubmit: (input: CreateMatterInput) => Promise<void>;
}) {
  const [form, setForm] = useState<CreateMatterInput>({
    title: "",
    clientId: initialClientId || clients[0]?.id || "",
    type: "买卖合同纠纷",
    phase: "新案审查",
    amount: 0,
    nextDeadline: futureDate(14),
    owner: owners[0] ?? "陈律师",
    counterparty: "",
    summary: "",
  });

  function update<Key extends keyof CreateMatterInput>(key: Key, value: CreateMatterInput[Key]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  return (
    <DialogShell
      title="新建案件"
      kicker="案件登记"
      description="一次完成客户关联、相对方登记、期限设置与首轮利冲初筛。"
      saving={saving}
      error={error}
      onClose={onClose}
      submitLabel="创建并打开案件"
      onSubmit={(event) => { event.preventDefault(); void onSubmit(form); }}
    >
      <div className="business-form-section">
        <div className="business-form-title"><strong>案件信息</strong><span>案号将在保存时自动生成</span></div>
        <div className="business-form-grid">
          <label className="span-2"><span>案件名称 *</span><input required maxLength={160} value={form.title} onChange={(event) => update("title", event.target.value)} placeholder="例如：明川科技诉远航设备买卖合同纠纷" /></label>
          <label><span>委托客户 *</span><select required value={form.clientId} onChange={(event) => update("clientId", event.target.value)}>{clients.map((client) => <option value={client.id} key={client.id}>{client.name}</option>)}</select></label>
          <label><span>相对方 *</span><input required maxLength={160} value={form.counterparty} onChange={(event) => update("counterparty", event.target.value)} placeholder="请输入完整主体名称" /></label>
          <label><span>业务类型 *</span><select required value={form.type} onChange={(event) => update("type", event.target.value)}><option>买卖合同纠纷</option><option>服务合同纠纷</option><option>股权转让纠纷</option><option>劳动争议</option><option>建设工程纠纷</option><option>知识产权纠纷</option><option>常年法律顾问</option><option>其他民商事争议</option></select></label>
          <label><span>办理阶段 *</span><select required value={form.phase} onChange={(event) => update("phase", event.target.value)}><option>新案审查</option><option>立案前审查</option><option>证据整理</option><option>诉讼策略</option><option>庭前准备</option><option>非诉专项</option></select></label>
          <label><span>标的金额（元）</span><input type="number" min="0" step="1000" value={form.amount} onChange={(event) => update("amount", Number(event.target.value))} /></label>
          <label><span>下一期限 *</span><input required type="date" value={form.nextDeadline} onChange={(event) => update("nextDeadline", event.target.value)} /></label>
          <label className="span-2"><span>主办律师 *</span><select required value={form.owner} onChange={(event) => update("owner", event.target.value)}>{owners.map((owner) => <option key={owner}>{owner}</option>)}</select></label>
          <label className="span-2"><span>案情摘要 *</span><textarea required rows={4} maxLength={1200} value={form.summary} onChange={(event) => update("summary", event.target.value)} placeholder="简要说明委托事项、争议焦点、目前材料和客户目标" /></label>
        </div>
      </div>
      <div className="business-form-note"><span aria-hidden="true">利</span><p><strong>创建时自动进行初步利冲。</strong>系统会检索现有客户和历史案件当事人；命中记录会生成待办并要求合伙人复核。</p></div>
    </DialogShell>
  );
}

export function CreateLeadDialog({ owners, saving, error, onClose, onSubmit }: DialogBaseProps & {
  onSubmit: (input: CreateLeadInput) => Promise<void>;
}) {
  const [form, setForm] = useState<CreateLeadInput>({
    name: "",
    company: "",
    source: "客户转介",
    stage: "初步接洽",
    estimatedValue: 0,
    owner: owners[0] ?? "陈律师",
    nextActionAt: futureDate(3),
  });

  function update<Key extends keyof CreateLeadInput>(key: Key, value: CreateLeadInput[Key]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  return (
    <DialogShell title="新建商机" kicker="业务拓展" description="记录潜在委托、预计金额与下一步跟进计划。" saving={saving} error={error} onClose={onClose} submitLabel="保存商机" onSubmit={(event) => { event.preventDefault(); void onSubmit(form); }}>
      <div className="business-form-section">
        <div className="business-form-title"><strong>商机信息</strong><span>保存后进入销售线索列表</span></div>
        <div className="business-form-grid">
          <label className="span-2"><span>潜在客户 *</span><input required maxLength={140} value={form.company} onChange={(event) => update("company", event.target.value)} placeholder="企业或个人名称" /></label>
          <label><span>联系人 *</span><input required maxLength={80} value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="联系人姓名" /></label>
          <label><span>线索来源 *</span><select required value={form.source} onChange={(event) => update("source", event.target.value)}><option>客户转介</option><option>合伙人拓展</option><option>行业活动</option><option>官网咨询</option><option>公开招标</option></select></label>
          <label><span>当前阶段 *</span><select required value={form.stage} onChange={(event) => update("stage", event.target.value)}><option>初步接洽</option><option>需求澄清</option><option>冲突审查</option><option>报价中</option><option>待签约</option></select></label>
          <label><span>预计金额（元）</span><input type="number" min="0" step="1000" value={form.estimatedValue} onChange={(event) => update("estimatedValue", Number(event.target.value))} /></label>
          <label><span>负责人 *</span><select required value={form.owner} onChange={(event) => update("owner", event.target.value)}>{owners.map((owner) => <option key={owner}>{owner}</option>)}</select></label>
          <label><span>下次行动 *</span><input required type="date" value={form.nextActionAt} onChange={(event) => update("nextActionAt", event.target.value)} /></label>
        </div>
      </div>
    </DialogShell>
  );
}
