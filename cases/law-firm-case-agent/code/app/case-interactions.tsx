"use client";

import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";

import type { AgentExportFormat } from "./agent-artifacts";
import { MarkdownContent } from "./markdown-content";

export type ContentReference = {
  label: string;
  detail: string;
  filenameBase: string;
  markdown: string;
};

export type ContentPreview = {
  kicker: string;
  title: string;
  subtitle?: string;
  markdown: string;
  metadata?: Array<{ label: string; value: string }>;
  references?: ContentReference[];
  filenameBase?: string;
};

function formatBytes(value: number) {
  if (value < 1_024) return `${value} B`;
  if (value < 1_048_576) return `${(value / 1_024).toFixed(1)} KB`;
  return `${(value / 1_048_576).toFixed(1)} MB`;
}

function mergeFiles(current: File[], incoming: File[]) {
  const next = [...current];
  for (const file of incoming) {
    if (next.length >= 20) break;
    if (file.size > 25 * 1_048_576) continue;
    if (!next.some((item) => item.name === file.name && item.size === file.size)) next.push(file);
  }
  return next;
}

export function MaterialImportDialog({
  saving,
  error,
  onClose,
  onSubmit,
}: {
  saving: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (payload: { files: File[]; category: string; note: string }) => Promise<void>;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [category, setCategory] = useState("证据材料");
  const [note, setNote] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    setFiles((current) => mergeFiles(current, Array.from(event.target.files ?? [])));
    event.target.value = "";
  }

  function dropFiles(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setFiles((current) => mergeFiles(current, Array.from(event.dataTransfer.files ?? [])));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!files.length || saving) return;
    void onSubmit({ files, category, note });
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <section className="material-import-dialog" role="dialog" aria-modal="true" aria-labelledby="material-import-title">
        <form onSubmit={submit}>
          <header className="business-dialog-head">
            <div><span>案件资料</span><h2 id="material-import-title">导入资料</h2><p>资料会归入当前案件，生成文档索引，并可继续用于事实与证据核查。</p></div>
            <button type="button" aria-label="关闭" disabled={saving} onClick={onClose}>×</button>
          </header>
          <div className="material-import-body">
            <input
              ref={inputRef}
              className="visually-hidden-file"
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.json,.eml,.msg,.png,.jpg,.jpeg"
              onChange={chooseFiles}
            />
            <div
              className="material-drop-zone"
              onDragOver={(event) => event.preventDefault()}
              onDrop={dropFiles}
            >
              <span aria-hidden="true">＋</span>
              <strong>拖入文件，或从电脑选择</strong>
              <small>支持 PDF、Office、邮件原文件、图片和文本；单个文件不超过 25 MB，最多 20 个。</small>
              <button type="button" onClick={() => inputRef.current?.click()}>选择文件</button>
            </div>

            {files.length > 0 && (
              <div className="material-file-list" aria-label="待导入文件">
                <div><strong>待导入资料</strong><span>{files.length} 个文件</span></div>
                {files.map((file, index) => (
                  <div key={`${file.name}-${file.size}`}>
                    <span aria-hidden="true">文</span>
                    <span><strong>{file.name}</strong><small>{file.type || "未知格式"} · {formatBytes(file.size)}</small></span>
                    <button type="button" aria-label={`移除 ${file.name}`} onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button>
                  </div>
                ))}
              </div>
            )}

            <div className="material-import-fields">
              <label><span>资料分类</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option>证据材料</option><option>合同及附件</option><option>客户沟通</option><option>法院文书</option><option>内部工作成果</option><option>其他资料</option></select></label>
              <label><span>导入说明</span><textarea rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="可选：说明资料来源、证明目的或需要复核的事项" /></label>
            </div>
            <div className="business-form-note"><span aria-hidden="true">盾</span><p><strong>资料只会关联当前案件。</strong>Agent 仍需在律师主动发起任务后，才能读取获准的文档索引。</p></div>
          </div>
          {error && <p className="business-dialog-error" role="alert">{error}</p>}
          <footer className="business-dialog-actions">
            <button type="button" disabled={saving} onClick={onClose}>取消</button>
            <button type="submit" className="primary" disabled={saving || files.length === 0}>{saving ? "正在导入…" : files.length ? `导入 ${files.length} 份资料` : "导入资料"}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export function ContentPreviewDialog({
  preview,
  downloadingFormat,
  downloadingReference,
  onDownload,
  onDownloadReference,
  onClose,
}: {
  preview: ContentPreview;
  downloadingFormat: AgentExportFormat | null;
  downloadingReference: string;
  onDownload: (format: AgentExportFormat) => void;
  onDownloadReference: (reference: ContentReference) => void;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="content-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="content-preview-title">
        <header className="content-preview-head">
          <div><span>{preview.kicker}</span><h2 id="content-preview-title">{preview.title}</h2>{preview.subtitle && <p>{preview.subtitle}</p>}</div>
          <button type="button" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        {preview.metadata && preview.metadata.length > 0 && (
          <div className="content-preview-meta">
            {preview.metadata.map((item) => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}
          </div>
        )}
        <div className="content-preview-body">
          <MarkdownContent>{preview.markdown}</MarkdownContent>
          {preview.references && preview.references.length > 0 && (
            <section className="content-reference-list" aria-label="引用资料">
              <header><div><strong>引用资料</strong><span>可分别下载材料记录</span></div><b>{preview.references.length} 项</b></header>
              {preview.references.map((reference) => (
                <div key={`${reference.label}-${reference.filenameBase}`}>
                  <span aria-hidden="true">引</span>
                  <span><strong>{reference.label}</strong><small>{reference.detail}</small></span>
                  <button type="button" disabled={Boolean(downloadingReference)} onClick={() => onDownloadReference(reference)}>
                    {downloadingReference === reference.filenameBase ? "生成中" : "↓ 下载材料"}
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
        <footer>
          <span>内容来自当前案件资料与业务记录</span>
          <div className="content-preview-downloads">
            <b>下载当前内容</b>
            {(["md", "docx", "pdf"] as AgentExportFormat[]).map((format) => (
              <button type="button" key={format} disabled={Boolean(downloadingFormat)} onClick={() => onDownload(format)}>
                {downloadingFormat === format ? "生成中" : format.toUpperCase()}
              </button>
            ))}
            <button type="button" className="content-preview-close" onClick={onClose}>关闭</button>
          </div>
        </footer>
      </section>
    </div>
  );
}
