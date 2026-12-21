import { EventEmitter } from 'node:events';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const REDACTED_MARK = '[REDACTED]';

/** 敏感字段名（小写精确匹配）：命中即掩码，防止 PAT/密钥进 UI 检查器与日志文件。 */
const SENSITIVE_KEYS = new Set([
  'accesstoken',
  'authorization',
  'api-key',
  'apikey',
  'x-api-key',
  'serviceaccountkey',
  'secret',
  'password',
  'token',
]);

/** 字段名是否属于敏感键（供 MCP 配置等其它服务层复用同一脱敏口径）。 */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase());
}

export function redactDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] =
        SENSITIVE_KEYS.has(key.toLowerCase()) && typeof v === 'string'
          ? REDACTED_MARK
          : redactDeep(v);
    }
    return out;
  }
  return value;
}

export interface TapAttributes {
  /** 'workbench' 或场景 id；决定 NDJSON 落盘文件。 */
  scope: string;
  /** in = SDK → 宿主（协议上行消息）；out = 宿主 → SDK（API 调用/裁决）。 */
  direction: 'in' | 'out';
  /** 产生该条目的 SDK API 调用点，如 query / canUseTool / startDaemon。 */
  api?: string;
  /** 场景步骤 id（场景引擎创建，工作台为空）。 */
  stepId?: string;
  kind?: 'message' | 'lifecycle';
}

export interface InspectorEntry {
  seq: number;
  ts: string;
  scope: string;
  direction: 'in' | 'out';
  kind: 'message' | 'lifecycle';
  api?: string;
  stepId?: string;
  sessionId?: string;
  /** 消息类型（msg.type）或生命周期事件名。 */
  type?: string;
  /** 脱敏后的原始数据；检查器与导出文件都基于该字段，保证口径一致。 */
  raw: unknown;
}

export interface MessageTapOptions {
  logDir: string;
  maxBuffer?: number;
  batchIntervalMs?: number;
  /** 注入式行写入（单测替换为内存捕获；默认 appendFileSync）。 */
  writeLine?: (fileName: string, line: string) => void;
  /** 注入式文件截断（单测替换为内存捕获；默认 writeFileSync 置空）。 */
  truncateFile?: (fileName: string) => void;
  now?: () => Date;
}

export function sanitizeScopeName(scope: string): string {
  return scope.replace(/[^a-zA-Z0-9._-]/g, '_') || 'unknown';
}

/**
 * 服务层消息 tap：工作台与场景引擎共用的唯一采集点。
 * 每条记录 → 脱敏 → 内存环形缓冲 + 每 100ms 批量广播 + 实时 NDJSON 落盘。
 */
export class MessageTap {
  private readonly maxBuffer: number;
  private readonly batchIntervalMs: number;
  private readonly writeLine: (fileName: string, line: string) => void;
  private readonly truncateFile: (fileName: string) => void;
  private readonly now: () => Date;
  private buffer: InspectorEntry[] = [];
  private pending: InspectorEntry[] = [];
  private seq = 0;
  private timer: NodeJS.Timeout | null = null;
  private destroyed = false;

  readonly events = new EventEmitter<{ batch: [InspectorEntry[]] }>();

  constructor(private readonly opts: MessageTapOptions) {
    this.maxBuffer = opts.maxBuffer ?? 2000;
    this.batchIntervalMs = opts.batchIntervalMs ?? 100;
    this.writeLine =
      opts.writeLine ??
      ((fileName, line) => {
        mkdirSync(opts.logDir, { recursive: true });
        appendFileSync(join(opts.logDir, fileName), `${line}\n`);
      });
    this.truncateFile =
      opts.truncateFile ??
      ((fileName) => {
        mkdirSync(opts.logDir, { recursive: true });
        writeFileSync(join(opts.logDir, fileName), '');
      });
    this.now = opts.now ?? (() => new Date());
    if (this.batchIntervalMs > 0) {
      this.timer = setInterval(() => this.flush(), this.batchIntervalMs);
      this.timer.unref?.();
    }
  }

  /** 采集一条消息/事件。返回构造的条目（入缓冲、待落盘）。 */
  record(value: unknown, attrs: TapAttributes & { sessionId?: string }): InspectorEntry {
    if (this.destroyed) throw new Error('MessageTap 已销毁');
    const entry: InspectorEntry = {
      seq: this.seq++,
      ts: this.now().toISOString(),
      scope: attrs.scope,
      direction: attrs.direction,
      kind: attrs.kind ?? 'message',
      ...(attrs.api ? { api: attrs.api } : {}),
      ...(attrs.stepId ? { stepId: attrs.stepId } : {}),
      ...(attrs.sessionId ? { sessionId: attrs.sessionId } : {}),
      ...((value as { type?: unknown })?.type && typeof (value as { type: unknown }).type === 'string'
        ? { type: (value as { type: string }).type }
        : {}),
      raw: redactDeep(value),
    };
    this.buffer.push(entry);
    if (this.buffer.length > this.maxBuffer) {
      this.buffer.splice(0, this.buffer.length - this.maxBuffer);
    }
    this.pending.push(entry);
    return entry;
  }

  /** 内存环形缓冲快照（新→旧）。 */
  backlog(limit = this.maxBuffer): InspectorEntry[] {
    return this.buffer.slice(-limit).reverse();
  }

  /** 读取某 scope 的完整 NDJSON 原文；不存在返回 null。 */
  readScopeFile(scope: string): string | null {
    try {
      return readFileSync(join(this.opts.logDir, `${sanitizeScopeName(scope)}.ndjson`), 'utf-8');
    } catch {
      return null;
    }
  }

  exportScope(scope: string): string {
    return this.readScopeFile(scope) ?? '';
  }

  /**
   * 清空历史记录：内存缓冲（含待落盘积压）与该来源的 NDJSON 落盘文件一并清除。
   * scope 为 null 时清空全部来源。返回清除的内存条目数与受影响的文件名。
   */
  clearScope(scope: string | null): { cleared: number; files: string[] } {
    const before = this.buffer.length;
    const inScope = (e: InspectorEntry): boolean => e.scope === scope;
    this.buffer = scope === null ? [] : this.buffer.filter((e) => !inScope(e));
    this.pending = scope === null ? [] : this.pending.filter((e) => !inScope(e));
    const files =
      scope === null ? this.listLogFiles() : [`${sanitizeScopeName(scope)}.ndjson`];
    for (const fileName of files) {
      this.truncateFile(fileName);
    }
    return { cleared: before - this.buffer.length, files };
  }

  private listLogFiles(): string[] {
    try {
      return readdirSync(this.opts.logDir).filter((f) => f.endsWith('.ndjson'));
    } catch {
      return [];
    }
  }

  /** 立即落盘并广播积压条目。 */
  flush(): void {
    if (this.pending.length === 0) return;
    const batch = this.pending;
    this.pending = [];
    for (const entry of batch) {
      this.writeLine(`${sanitizeScopeName(entry.scope)}.ndjson`, JSON.stringify(entry));
    }
    this.events.emit('batch', batch);
  }

  /** 停止定时器并冲刷残余。 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.flush();
  }
}