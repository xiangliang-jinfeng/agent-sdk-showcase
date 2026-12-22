/**
 * 重新生成 README 里的案例汇总表。
 *
 *   node scripts/update-table.mjs
 *
 * 它扫 cases/ 下每个文件夹的 README.md，读开头那几行「- 字段：值」，
 * 按阶段排好序，写回 README 里两个表格标记之间。
 *
 * 不需要装任何依赖。加了案例、改了信息行之后跑一次，表格就是最新的。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASES = path.join(ROOT, 'cases');
const CASES_WEB_BASE = 'https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases';
const START = '<!-- 表格开始 -->';
const END = '<!-- 表格结束 -->';

// 已落地的排最前，构想的排最后，阶段没填的排到最后面
const STAGES = ['已落地', '已跑通', '可演示', '在建', '构想'];
const stageRank = (stage) => {
  const index = STAGES.indexOf(stage);
  return index === -1 ? STAGES.length : index;
};
const COLUMNS = ['行业', '客户类型', '阶段', '找谁问'];

const clean = (text) => text.replace(/<!--[\s\S]*?-->/g, '').trim();

function readCase(dir) {
  const file = path.join(CASES, dir, 'README.md');
  if (!fs.existsSync(file)) return null;
  const lines = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');

  const item = { dir, fields: {} };
  for (const line of lines) {
    // 标题：第一个 # 开头的行
    if (!item.title && line.startsWith('# ')) item.title = clean(line.slice(2));
    // 一句话：第一个 > 开头的行
    if (!item.oneLiner && line.startsWith('> ')) item.oneLiner = clean(line.slice(2));
    // 信息行：- 字段：值
    const matched = /^-\s*([^：]+)：(.*)$/.exec(line);
    if (matched) item.fields[clean(matched[1])] = clean(matched[2]);
  }
  return item;
}

const cases = fs
  .readdirSync(CASES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  .map((entry) => readCase(entry.name))
  .filter(Boolean)
  .sort((a, b) => {
    const rank = stageRank(a.fields['阶段']) - stageRank(b.fields['阶段']);
    return rank !== 0 ? rank : a.dir.localeCompare(b.dir);
  });

// 缺字段不阻断生成，但提醒一声，免得表格里悄悄出现空格子
const gaps = [];
for (const item of cases) {
  const missing = COLUMNS.filter((key) => !item.fields[key]);
  if (!item.oneLiner) missing.push('一句话（标题下面的 > 那行）');
  if (missing.length) gaps.push(`  cases/${item.dir} 缺：${missing.join('、')}`);
}

const rows = cases.map((item) => {
  const cell = (key) => item.fields[key] || '—';
  const title = item.title || item.dir;
  return `| [${title}](${CASES_WEB_BASE}/${item.dir}/README.md) | ${cell('行业')} | ${cell('客户类型')} | ${cell('阶段')} | ${item.oneLiner || '—'} | ${cell('找谁问')} |`;
});

const table = cases.length
  ? [
      `共 ${cases.length} 个案例。这张表由 \`node scripts/update-table.mjs\` 生成，不要手改。`,
      '',
      '| 案例 | 行业 | 客户类型 | 阶段 | 一句话 | 找谁问 |',
      '| --- | --- | --- | --- | --- | --- |',
      ...rows,
    ].join('\n')
  : '_还没有案例。复制 TEMPLATE 文件夹写第一个。_';

const readmePath = path.join(ROOT, 'README.md');
const readme = fs.readFileSync(readmePath, 'utf8');
if (!readme.includes(START) || !readme.includes(END)) {
  console.error(`README.md 里找不到 ${START} 和 ${END} 这两行标记，没法写入表格。`);
  process.exit(1);
}
fs.writeFileSync(
  readmePath,
  readme.replace(new RegExp(`${START}[\\s\\S]*?${END}`), `${START}\n\n${table}\n\n${END}`),
);

console.log(`表格已更新，共 ${cases.length} 个案例。`);
if (gaps.length) {
  console.log('\n有案例的信息行没填全：');
  console.log(gaps.join('\n'));
}
