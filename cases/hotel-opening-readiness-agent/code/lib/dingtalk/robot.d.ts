export type DingTalkRobotConfig = {
  token?: string;
  webhook?: string;
  secret?: string;
};

export type DingTalkRobotMessage = {
  title: string;
  markdown: string;
};

export class DingTalkRobotError extends Error {
  code: string;
}

export function extractWebhookToken(value: unknown): string;
export function validateRobotConfig(input: DingTalkRobotConfig): { token: string; secret: string };
export function buildRobotWebhookUrl(config: DingTalkRobotConfig, timestamp?: number): URL;
export function sendRobotMarkdown(
  config: DingTalkRobotConfig,
  message: DingTalkRobotMessage,
  options?: { fetchImpl?: typeof fetch; timestamp?: number; timeoutMs?: number },
): Promise<{ sent: true; message: string }>;
