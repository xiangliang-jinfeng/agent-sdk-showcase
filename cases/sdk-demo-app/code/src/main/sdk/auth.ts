import {
  accessToken,
  serviceAccount,
  type AuthOptions,
} from '@qoder-ai/qoder-agent-sdk';
import { z } from 'zod';

const tokenSchema = z.string().trim().min(1, '令牌不能为空');

export type AuthKind = 'accessToken' | 'serviceAccount';

export interface AuthDescriptor {
  kind: AuthKind;
  /** 仅供 UI 展示与日志的安全形态，绝不包含明文。 */
  redacted: string;
}

export function createAccessTokenAuth(token: string): AuthOptions {
  return accessToken(tokenSchema.parse(token));
}

export function createServiceAccountKeyAuth(key: string): AuthOptions {
  return serviceAccount({ serviceAccountKey: tokenSchema.parse(key) });
}

/** 生成不携带任何明文片段的安全描述（日志、消息检查器、IPC 回传共用）。 */
export function describeAuth(auth: AuthOptions): AuthDescriptor {
  if (auth.type === 'accessToken') {
    return { kind: 'accessToken', redacted: '[REDACTED PAT]' };
  }
  if (auth.type === 'serviceAccount') {
    return { kind: 'serviceAccount', redacted: '[REDACTED SERVICE ACCOUNT]' };
  }
  return { kind: 'accessToken', redacted: '[REDACTED]' };
}