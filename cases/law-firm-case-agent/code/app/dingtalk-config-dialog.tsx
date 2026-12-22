"use client";

import { useState, type FormEvent } from "react";

import type { DingTalkWebhookStatus } from "./agent-bridge";

export type DingTalkConfigurationInput = {
  webhookUrl: string;
  secret: string;
  label: string;
  confirmed: true;
};

export function DingTalkConfigDialog({
  status,
  saving,
  error,
  onClose,
  onSubmit,
}: {
  status: DingTalkWebhookStatus | null;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (input: DingTalkConfigurationInput) => Promise<void>;
}) {
  const [webhookUrl, setWebhookUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [label, setLabel] = useState(status?.configured ? status.destinationLabel : "案件协作群");
  const [confirmed, setConfirmed] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || !webhookUrl.trim() || saving) return;
    void onSubmit({ webhookUrl, secret, label, confirmed: true });
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <section className="dingtalk-config-dialog" role="dialog" aria-modal="true" aria-labelledby="dingtalk-config-title">
        <form onSubmit={submit}>
          <header className="business-dialog-head">
            <div><span>消息集成</span><h2 id="dingtalk-config-title">配置钉钉群机器人</h2><p>配置保存在当前用户的服务端会话中，Webhook Token 和签名密钥不会返回页面。</p></div>
            <button type="button" aria-label="关闭" disabled={saving} onClick={onClose}>×</button>
          </header>
          <div className="dingtalk-config-body">
            <div className={`dingtalk-status ${status?.configured ? "ready" : "waiting"}`}>
              <span aria-hidden="true">钉</span>
              <div><strong>{status?.destinationLabel ?? "钉钉群机器人"}</strong><small>{status?.message ?? "尚未读取配置状态"}</small></div>
            </div>
            <label><span>Webhook 地址 *</span><input type="password" required autoComplete="off" value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder="https://oapi.dingtalk.com/robot/send?access_token=…" /><small>完整地址只会发送到律枢服务端，保存后不会回显。</small></label>
            <label><span>加签密钥</span><input type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder="SEC…（机器人启用加签时填写）" /></label>
            <label><span>目标群名称</span><input maxLength={80} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="例如：华辰案件协作群" /></label>
            <label className="dingtalk-config-confirm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>我确认该 Webhook 属于有权接收当前案件信息的钉钉群。</span></label>
            <div className="business-form-note"><span aria-hidden="true">盾</span><p><strong>保存配置不会自动发送消息。</strong>每次外发前仍会展示全文，并要求律师再次点击确认发送。</p></div>
          </div>
          {error && <p className="business-dialog-error" role="alert">{error}</p>}
          <footer className="business-dialog-actions">
            <button type="button" disabled={saving} onClick={onClose}>取消</button>
            <button type="submit" className="primary" disabled={saving || !confirmed || !webhookUrl.trim()}>{saving ? "正在保存…" : status?.configured ? "更新配置" : "保存配置"}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
