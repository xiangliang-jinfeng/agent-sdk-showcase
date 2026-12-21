import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAccessTokenAuth, createServiceAccountKeyAuth } from '../../src/main/sdk/auth';
import { CredentialStore, type SecretCipher } from '../../src/main/sdk/credential-store';

class FakeCipher implements SecretCipher {
  constructor(
    private readonly key: string,
    private readonly available = true,
  ) {}

  isAvailable(): boolean {
    return this.available;
  }

  encrypt(plain: string): Buffer {
    return Buffer.from(`enc:${this.key}:${plain}`, 'utf-8');
  }

  decrypt(ciphertext: Buffer): string {
    const text = ciphertext.toString('utf-8');
    if (!text.startsWith(`enc:${this.key}:`)) {
      throw new Error('decrypt failed');
    }
    return text.slice(`enc:${this.key}:`.length);
  }
}

const PAT = 'pat_supersecretvalue_blob';
const SA_KEY = '{"private_key":"FAKEKEY","kid":"k1"}';

describe('CredentialStore', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sdk-demo-creds-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('保存后可用相同密钥读取，且磁盘文件不含明文', () => {
    const store = new CredentialStore({ dir, cipher: new FakeCipher('k') });
    const saved = store.save('demo-pat', createAccessTokenAuth(PAT));

    // 渲染进程侧视图：只有别名与元信息
    expect(saved.alias).toBe('demo-pat');
    expect(JSON.stringify(saved)).not.toContain(PAT);
    expect(store.list().map((c) => c.alias)).toEqual(['demo-pat']);

    const onDisk = readFileSync(join(dir, 'credentials.enc'), 'utf-8');
    expect(onDisk).not.toContain(PAT);
    expect(onDisk).toContain('"ciphertext"');

    // 新实例（重启场景）读取
    const reopened = new CredentialStore({ dir, cipher: new FakeCipher('k') });
    const auth = reopened.load('demo-pat');
    expect(auth).toEqual({ type: 'accessToken', accessToken: PAT });
  });

  it('服务账号密钥同样不落明文', () => {
    const store = new CredentialStore({ dir, cipher: new FakeCipher('k') });
    store.save('sa', createServiceAccountKeyAuth(SA_KEY));
    const onDisk = readFileSync(join(dir, 'credentials.enc'), 'utf-8');
    expect(onDisk).not.toContain('FAKEKEY');
    expect(store.load('sa')).toEqual({ type: 'serviceAccount', serviceAccountKey: SA_KEY });
  });

  it('解密失败（密钥变化/文件损坏）返回 null 且不抛异常', () => {
    const store = new CredentialStore({ dir, cipher: new FakeCipher('k') });
    store.save('a', createAccessTokenAuth(PAT));

    // 换密钥模拟系统密钥变化
    const otherKey = new CredentialStore({ dir, cipher: new FakeCipher('other-key') });
    expect(otherKey.load('a')).toBeNull();

    // 文件损坏
    writeFileSync(join(dir, 'credentials.enc'), '{"version":1,"credentials":{"a":{"ciphertext":"!!!bad","kind":"accessToken","createdAt":"","updatedAt":""}}}');
    expect(new CredentialStore({ dir, cipher: new FakeCipher('k') }).load('a')).toBeNull();
  });

  it('未保存过时 list 为空、删除后清单更新', () => {
    const store = new CredentialStore({ dir, cipher: new FakeCipher('k') });
    expect(store.list()).toEqual([]);

    store.save('x', createAccessTokenAuth(PAT));
    store.remove('x');
    expect(store.list()).toEqual([]);
    expect(store.load('x')).toBeNull();
  });

  it('safeStorage 不可用时拒绝保存并给出明确错误', () => {
    const store = new CredentialStore({ dir, cipher: new FakeCipher('k', false) });
    expect(() => store.save('x', createAccessTokenAuth(PAT))).toThrow(/safeStorage/);
  });

  it('更新同名凭据保留 createdAt 并刷新 updatedAt', () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const store = new CredentialStore({ dir, cipher: new FakeCipher('k'), now: () => now });
    store.save('x', createAccessTokenAuth('first'));
    now = new Date('2026-02-01T00:00:00Z');
    const updated = store.save('x', createAccessTokenAuth('second'));

    expect(updated.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(updated.updatedAt).toBe('2026-02-01T00:00:00.000Z');
    expect(store.load('x')).toEqual({ type: 'accessToken', accessToken: 'second' });
  });
});