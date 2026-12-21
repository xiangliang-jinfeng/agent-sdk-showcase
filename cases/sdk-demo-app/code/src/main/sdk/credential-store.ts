import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthOptions } from '@qoder-ai/qoder-agent-sdk';
import {
  createAccessTokenAuth,
  createServiceAccountKeyAuth,
  type AuthKind,
} from './auth';

/** 加解密抽象：生产环境为 Electron safeStorage，单测注入假实现。 */
export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(ciphertext: Buffer): string;
}

export interface StoredCredential {
  alias: string;
  kind: AuthKind;
  createdAt: string;
  updatedAt: string;
}

interface EncryptedEntry {
  kind: AuthKind;
  ciphertext: string;
  createdAt: string;
  updatedAt: string;
}

interface CredentialsFile {
  version: 1;
  credentials: Record<string, EncryptedEntry>;
}

export class CredentialStore {
  constructor(
    private readonly opts: {
      dir: string;
      cipher: SecretCipher;
      now?: () => Date;
    },
  ) {}

  private filePath(): string {
    return join(this.opts.dir, 'credentials.enc');
  }

  private nowIso(): string {
    return (this.opts.now?.() ?? new Date()).toISOString();
  }

  private readFile(): CredentialsFile {
    try {
      const raw = readFileSync(this.filePath(), 'utf-8');
      const parsed = JSON.parse(raw) as CredentialsFile;
      if (parsed.version !== 1 || typeof parsed.credentials !== 'object') {
        throw new Error('credentials.enc 结构无法识别');
      }
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { version: 1, credentials: {} };
      }
      throw error;
    }
  }

  private writeFile(data: CredentialsFile): void {
    mkdirSync(this.opts.dir, { recursive: true });
    writeFileSync(this.filePath(), JSON.stringify(data, null, 2), {
      mode: 0o600,
    });
  }

  /** 渲染进程可见的凭据清单：只有别名与种类，绝无明文。 */
  list(): StoredCredential[] {
    const { credentials } = this.readFile();
    return Object.entries(credentials).map(([alias, entry]) => ({
      alias,
      kind: entry.kind,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }));
  }

  save(alias: string, auth: AuthOptions): StoredCredential {
    if (!this.opts.cipher.isAvailable()) {
      throw new Error('系统安全存储不可用（safeStorage 未就绪），无法保存凭据');
    }

    const entry = this.toEntry(auth);
    const file = this.readFile();
    const timestamp = this.nowIso();
    const previous = file.credentials[alias];
    file.credentials[alias] = {
      kind: entry.kind,
      ciphertext: this.opts.cipher.encrypt(entry.secret).toString('base64'),
      createdAt: previous?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };
    this.writeFile(file);
    return { alias, kind: entry.kind, createdAt: file.credentials[alias]!.createdAt, updatedAt: timestamp };
  }

  /** 解密失败（文件损坏/被篡改/密钥变化）时返回 null 并保留原文件供排障。 */
  load(alias: string): AuthOptions | null {
    const file = this.readFile();
    const entry = file.credentials[alias];
    if (!entry) return null;
    try {
      const secret = this.opts.cipher.decrypt(Buffer.from(entry.ciphertext, 'base64'));
      return entry.kind === 'serviceAccount'
        ? createServiceAccountKeyAuth(secret)
        : createAccessTokenAuth(secret);
    } catch {
      return null;
    }
  }

  remove(alias: string): void {
    const file = this.readFile();
    if (!(alias in file.credentials)) return;
    delete file.credentials[alias];
    this.writeFile(file);
  }

  private toEntry(auth: AuthOptions): { kind: AuthKind; secret: string } {
    if (auth.type === 'accessToken') {
      if (typeof auth.accessToken !== 'string') {
        throw new Error('envVar 形态的 PAT 不在本地加密存储范围内');
      }
      return { kind: 'accessToken', secret: auth.accessToken };
    }
    if (auth.type === 'serviceAccount' && 'serviceAccountKey' in auth) {
      if (typeof auth.serviceAccountKey !== 'string') {
        throw new Error('envVar 形态的服务账号密钥不在本地加密存储范围内');
      }
      return { kind: 'serviceAccount', secret: auth.serviceAccountKey };
    }
    throw new Error('该认证形态无可持久化的静态凭据');
  }
}