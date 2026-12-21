import { describe, expect, it } from 'vitest';
import {
  createAccessTokenAuth,
  createServiceAccountKeyAuth,
  describeAuth,
} from '../../src/main/sdk/auth';

const PAT = 'pat_0123456789abcdef0123456789abcdef';
const SA_KEY = '{"private_key":"MIIFAKE","kid":"k1"}';

describe('认证工厂', () => {
  it('PAT 工厂构造 accessToken 认证', () => {
    expect(createAccessTokenAuth(PAT)).toEqual({
      type: 'accessToken',
      accessToken: PAT,
    });
  });

  it('服务账号工厂构造 serviceAccount 认证', () => {
    expect(createServiceAccountKeyAuth(SA_KEY)).toEqual({
      type: 'serviceAccount',
      serviceAccountKey: SA_KEY,
    });
  });

  it('空令牌被拒绝', () => {
    expect(() => createAccessTokenAuth('')).toThrow();
    expect(() => createServiceAccountKeyAuth('  ')).toThrow();
  });
});

describe('无明文回显', () => {
  it('describeAuth 输出不含 PAT 原文', () => {
    const desc = describeAuth(createAccessTokenAuth(PAT));
    expect(JSON.stringify(desc)).not.toContain(PAT);
    expect(desc.redacted).toContain('REDACTED');
  });

  it('describeAuth 输出不含服务账号密钥原文', () => {
    const desc = describeAuth(createServiceAccountKeyAuth(SA_KEY));
    expect(JSON.stringify(desc)).not.toContain('MIIFAKE');
    expect(JSON.stringify(desc)).not.toContain('private_key');
  });
});