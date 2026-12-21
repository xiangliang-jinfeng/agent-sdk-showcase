import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

// 八课端到端套件（真实 daemon + 真实查询，需本机 CLI 登录态，见 tests/e2e/lessons.e2e.test.ts 头注）
export default defineConfig({
  resolve: {
    alias: {
      '@main': resolve(__dirname, 'src/main'),
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/e2e/**/*.test.ts'],
    testTimeout: 300_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
