import { describe, expect, it } from 'vitest';

describe('脚手架冒烟', () => {
  it('vitest 运行于 node 环境', () => {
    expect(typeof process).toBe('object');
    expect(process.platform).toBeTruthy();
  });
});