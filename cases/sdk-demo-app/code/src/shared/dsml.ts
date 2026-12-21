/**
 * DSML 标记清洗：CLI 的内部语义标记协议。
 *
 * 模型在无工具可用的场景下可能「幻觉」输出 DSML 标记文本（形如
 * <｜｜DSML｜｜ calls> / </｜｜DSML｜｜ invoke>），污染转写与增量统计。
 * 该清洗作为兜底：标签可能被流式增量切分，须在整段文本拼接完成后调用。
 * 幻觉标签常带多余空格（如 `< ｜｜DSML｜｜ invoke >`），`<`、`/` 与标记间允许空白。
 */
const DSML_TAG_RE = /<\s*\/?\s*\uFF5C\uFF5CDSML\uFF5C\uFF5C[^>]*>/g;

export function stripDsmlTags(text: string): string {
  return text.replace(DSML_TAG_RE, '');
}