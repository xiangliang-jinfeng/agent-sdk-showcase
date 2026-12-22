import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { createSdkMcpServer, tool } from "@qoder-ai/qoder-agent-sdk";
import { z } from "zod";

import { courtListenerMcpConfig, getCourtListenerStatus, searchCourtListenerCases } from "./courtlistener.mjs";

const matters = {
  huachen: {
    matterId: "huachen",
    matterNumber: "LS-2026-0813",
    title: "华辰科技诉远景供应链买卖合同纠纷",
    cause: "买卖合同纠纷",
    phase: "立案前审查",
    amountInDispute: 2_480_000,
    currency: "CNY",
    parties: [
      { name: "广州华辰科技有限公司（演示主体）", role: "拟原告" },
      { name: "深圳市远景供应链有限公司（演示主体）", role: "拟被告" },
    ],
    summary: "编号 HC-YJ-2023-0315 的设备采购合同含税总价 3,200,000 元。华辰完成 12 批交付及终验，银行实际到账 720,000 元，现主张本金 2,480,000 元；远景未盖章账表另列 120,000 元市场支持费暂抵，金额口径、代签授权和诉讼时效是立案前审查重点。主体及交易均为虚构演示。",
    verifiedFacts: [
      { fact: "双方于 2023-03-15 签署主合同，4 月 2 日补充约定分 12 批交付及指定签收人员", sourceIds: ["DOC-001", "DOC-002"] },
      { fact: "12 批设备于 2023-04-10 至 04-28 交付，5 月 5 日终验报告记载连续运行 72 小时并达到指标", sourceIds: ["DOC-006", "DOC-007", "DOC-014"] },
      { fact: "三笔对公银行回单合计 720,000 元，按合同总价扣减后的未收本金为 2,480,000 元", sourceIds: ["DOC-018"] },
      { fact: "对方未盖章账表将 120,000 元市场支持费列为暂抵，原告通过邮件明确提出异议", sourceIds: ["DOC-019", "DOC-027"] },
      { fact: "2023-06-05 通过 EMS 和企业邮箱催款，12 月 29 日对方回复仍在核对余额及抵扣项", sourceIds: ["DOC-026", "DOC-027"] },
    ],
    unresolvedIssues: [
      "两份由周炜签收的送货单缺少其劳动关系、职务或书面授权资料",
      "终验报告有韩志强签字但未加盖被告印章，需补强其终验权限",
      "120,000 元市场支持费暂抵缺少服务合同、结算单、发票或书面抵销合意",
      "催款函缺少 EMS 签收回执原图，邮件 .eml、完整邮件头和服务器日志尚未固化",
      "2023-12-29 邮件能否构成诉讼时效中断须由主办律师结合原始数据判断",
    ],
  },
  xinglian: {
    matterId: "xinglian",
    matterNumber: "LS-2026-0821",
    title: "星联贸易与海通物流运输合同纠纷",
    cause: "运输合同纠纷",
    phase: "证据整理",
    amountInDispute: 860_000,
    currency: "CNY",
    parties: [
      { name: "星联贸易有限公司", role: "委托方" },
      { name: "海通物流有限公司", role: "承运方" },
    ],
    summary: "围绕运输延误、货损范围及费用扣减发生争议，需核对签收、保险和损失评估材料。",
    verifiedFacts: [
      { fact: "双方存在年度运输服务合同", sourceIds: ["XL-DOC-001"] },
      { fact: "争议货物已于约定日期后 4 日签收", sourceIds: ["XL-DOC-009"] },
    ],
    unresolvedIssues: ["货损评估口径尚未统一", "保险理赔材料不完整"],
  },
  jingyao: {
    matterId: "jingyao",
    matterNumber: "LS-2026-0903",
    title: "景曜有限公司股权转让纠纷",
    cause: "股权转让纠纷",
    phase: "诉讼策略",
    amountInDispute: 6_120_000,
    currency: "CNY",
    parties: [
      { name: "景曜有限公司", role: "目标公司" },
      { name: "周某", role: "转让方" },
      { name: "林某", role: "受让方" },
    ],
    summary: "股权转让价款、工商变更配合义务及陈述保证责任存在争议，需进一步梳理先决条件履行情况。",
    verifiedFacts: [
      { fact: "转让双方已签署股权转让协议", sourceIds: ["JY-DOC-001"] },
      { fact: "受让方已支付首期价款", sourceIds: ["JY-DOC-014"] },
    ],
    unresolvedIssues: ["先决条件成就时间存在分歧", "目标公司财务披露范围待核实"],
  },
  muyu: {
    matterId: "muyu",
    matterNumber: "LS-2026-0730",
    title: "沐屿设计劳动用工专项",
    cause: "常年法律顾问专项",
    phase: "专项审阅",
    amountInDispute: 0,
    currency: "CNY",
    parties: [{ name: "沐屿设计（上海）有限公司", role: "顾问客户" }],
    summary: "审阅劳动合同、员工手册及加班审批流程，形成用工合规修订建议。",
    verifiedFacts: [{ fact: "已收到现行劳动合同模板和员工手册", sourceIds: ["MY-DOC-001", "MY-DOC-002"] }],
    unresolvedIssues: ["尚缺最近一次员工代表意见征询记录"],
  },
};

const matterDocuments = {
  huachen: [
    {
      id: "DOC-001", name: "设备采购合同.pdf", category: "合同", pages: 18, date: "2023-03-15", status: "已解析",
      integrity: "扫描件清晰；双方签章及骑缝章可见，庭前仍须核对纸质原件",
      excerpt: "合同编号 HC-YJ-2023-0315，含税总价 3,200,000 元；首付款 20%、到货初验款 50%、终验款 30%；逾期付款按未付款项每日万分之三计算。",
    },
    {
      id: "DOC-002", name: "补充协议（一）.pdf", category: "合同", pages: 3, date: "2023-04-02", status: "已解析",
      integrity: "双方盖章扫描件在卷，原件与主合同装订保存",
      excerpt: "设备调整为 12 批交付，指定韩志强、李明为收货人员；其他人员代签须注明职务或取得项目联系人书面确认。",
    },
    {
      id: "DOC-006", name: "送货单汇总.pdf", category: "履行", pages: 13, date: "2023-04-28", status: "2 份签收身份待核",
      integrity: "12 份扫描件；10 份由李明签收，2 份由周炜签收",
      excerpt: "SH-230410-01 至 SH-230428-12 的设备数量与合同清单勾稽一致；SH-230421-08、SH-230428-12 的签收人周炜不在补充协议授权名单。",
    },
    {
      id: "DOC-007", name: "项目群聊导出.pdf", category: "沟通", pages: 46, date: "2023-05-03", status: "原始载体待固化",
      integrity: "PDF 导出和手机会话在卷，提取说明、账号主体及哈希值待制作",
      excerpt: "韩志强于 4 月 21 日回复“周炜暂代仓管，可以先签收”，4 月 28 日确认“12 批都到了”，5 月 6 日称设备可按终验通过走流程。",
    },
    {
      id: "DOC-012", name: "增值税发票汇总.xlsx", category: "发票", pages: 2, date: "2023-05-08", status: "税务状态待核",
      integrity: "4 张发票 PDF 在卷，合计 3,200,000 元；抵扣认证状态待授权税务数据核验",
      excerpt: "四张 13% 增值税专用发票金额分别为 1,680,000 元、1,040,000 元、320,000 元和 160,000 元，合计与合同总价一致。",
    },
    {
      id: "DOC-014", name: "安装调试及终验报告.pdf", category: "验收", pages: 6, date: "2023-05-05", status: "有签字、无乙方章",
      integrity: "甲乙双方项目负责人签字影像清晰，乙方印章栏空白，纸质原件待核",
      excerpt: "报告记载 3 条检测线连续运行 72 小时，视觉识别准确率 99.12%、处理能力 118 件/分钟，达到约定指标。",
    },
    {
      id: "DOC-018", name: "银行电子回单及收款明细.xlsx", category: "付款", pages: 2, date: "2023-05-10", status: "电子回单可核验",
      integrity: "企业网银原始下载包在卷，账号和流水号在演示环境脱敏",
      excerpt: "2023 年 3 月 20 日、3 月 24 日、5 月 10 日三笔对公到账分别为 400,000 元、240,000 元、80,000 元，合计 720,000 元。",
    },
    {
      id: "DOC-019", name: "2023年度往来对账单.pdf", category: "付款", pages: 5, date: "2023-12-28", status: "未盖章、金额有差异",
      integrity: "对方财务制作的未盖章表格，无原告确认签章",
      excerpt: "对方口径将 120,000 元“市场支持费暂抵”计入已付款，列示余额 2,360,000 元；原告银行口径余额为 2,480,000 元。",
    },
    {
      id: "DOC-026", name: "催款函、EMS底单及轨迹.pdf", category: "催告", pages: 4, date: "2023-06-05", status: "缺签收回执原图",
      integrity: "盖章函扫描件和寄件底单在卷；轨迹显示公司前台代收，签收回执原图缺失",
      excerpt: "催款函要求收到后 7 日内支付 2,480,000 元；EMS 轨迹显示 6 月 7 日到达深圳宝安并由公司前台代收。",
    },
    {
      id: "DOC-027", name: "邮件往来及附件.pdf", category: "电子数据", pages: 17, date: "2023-12-29", status: ".eml及日志待固化",
      integrity: "PDF 导出件在卷；.eml 原文件、完整邮件头、附件及服务器日志待固化",
      excerpt: "对方财务 6 月 8 日确认收到催款邮件；12 月 29 日就 120,000 元异议回复“余额及抵扣项另行核对，付款安排确认后反馈”。",
    },
    {
      id: "DOC-031", name: "首次案件访谈纪要.md", category: "律师工作记录", pages: 6, date: "2026-08-13", status: "纪要要点已确认",
      integrity: "内部工作记录，由客户财务负责人确认纪要要点，不替代原始证据",
      excerpt: "客户确认银行仅收到 720,000 元、未同意 120,000 元抵销，并说明原合同、邮件和送货单仍需逐份核验原件及原始载体。",
    },
    {
      id: "MAT-001", name: "华辰案件证据矩阵.xlsx", category: "内部工作成果", pages: 3, date: "2026-08-16", status: "立案前复核",
      integrity: "承办团队工作底稿，每项判断均链接至来源 ID",
      excerpt: "按合同关系、交付终验、欠款金额、催告与诉讼时效四类待证事实记录当前判断、矛盾、证据缺口和下一动作。",
    },
  ],
  xinglian: [
    { id: "XL-DOC-001", name: "年度运输服务合同.pdf", category: "合同", pages: 22, date: "2024-01-08", status: "已解析" },
    { id: "XL-DOC-009", name: "争议批次签收单.pdf", category: "履行", pages: 6, date: "2024-05-21", status: "已解析" },
  ],
  jingyao: [
    { id: "JY-DOC-001", name: "股权转让协议.pdf", category: "合同", pages: 31, date: "2024-11-12", status: "已解析" },
    { id: "JY-DOC-014", name: "首期价款银行回单.pdf", category: "付款", pages: 3, date: "2024-11-15", status: "已解析" },
  ],
  muyu: [
    { id: "MY-DOC-001", name: "劳动合同模板.docx", category: "制度", pages: 14, date: "2026-07-30", status: "已解析" },
    { id: "MY-DOC-002", name: "员工手册.pdf", category: "制度", pages: 42, date: "2026-07-30", status: "需复核" },
  ],
};

const evidenceMatrices = {
  huachen: [
    { issue: "合同成立与条款", completeness: 94, status: "较充分", sources: ["DOC-001", "DOC-002"], gap: "庭前核对纸质原件及经办人授权" },
    { issue: "交付与终验", completeness: 78, status: "待补强", sources: ["DOC-006", "DOC-007", "DOC-014"], gap: "周炜身份及终验签字权限待核" },
    { issue: "欠款本金口径", completeness: 58, status: "重大差异", sources: ["DOC-018", "DOC-019", "DOC-012"], gap: "120,000 元抵销依据缺失" },
    { issue: "催告与诉讼时效", completeness: 65, status: "高风险复核", sources: ["DOC-026", "DOC-027", "DOC-031"], gap: "EMS 回执、.eml 与服务器日志待固化" },
  ],
  xinglian: [
    { issue: "运输合同关系", completeness: 90, status: "充分", sources: ["XL-DOC-001"], gap: null },
    { issue: "延误事实", completeness: 75, status: "基本充分", sources: ["XL-DOC-009"], gap: "需确认异常天气抗辩材料" },
    { issue: "货损金额", completeness: 40, status: "待补强", sources: [], gap: "缺少双方认可的损失评估报告" },
  ],
  jingyao: [
    { issue: "转让合意", completeness: 90, status: "充分", sources: ["JY-DOC-001"], gap: null },
    { issue: "价款支付", completeness: 55, status: "待核实", sources: ["JY-DOC-014"], gap: "后续分期付款条件需核对" },
    { issue: "先决条件", completeness: 30, status: "缺失", sources: [], gap: "缺少书面成就确认" },
  ],
  muyu: [
    { issue: "合同模板", completeness: 85, status: "基本充分", sources: ["MY-DOC-001"], gap: "部分岗位附件待统一" },
    { issue: "制度公示程序", completeness: 45, status: "待补强", sources: ["MY-DOC-002"], gap: "缺少员工代表意见征询记录" },
  ],
};

const deadlines = {
  huachen: [
    { id: "DDL-0819", date: "2026-08-19", title: "完成立案材料内部复核", owner: "陈律师", severity: "high" },
    { id: "DDL-0821", date: "2026-08-21", title: "向客户确认欠款差额", owner: "刘律师", severity: "high" },
    { id: "DDL-0826", date: "2026-08-26", title: "拟定证据原件清单", owner: "律师助理", severity: "medium" },
  ],
  xinglian: [
    { id: "DDL-0826-XL", date: "2026-08-26", title: "完成货损证据复核", owner: "王律师", severity: "high" },
  ],
  jingyao: [
    { id: "DDL-0903-JY", date: "2026-09-03", title: "提交诉讼策略备忘录", owner: "陈律师", severity: "high" },
  ],
  muyu: [
    { id: "DDL-0820-MY", date: "2026-08-20", title: "提交用工制度修订意见", owner: "孙律师", severity: "medium" },
  ],
};

function officialLegalSource({ sourceId, title, issuer, category, publishedAt, effectiveAt, sourceUrl, topics, summary }) {
  return {
    sourceId,
    title,
    issuer,
    category,
    status: "现行有效",
    publishedAt,
    effectiveAt,
    source: sourceUrl.includes("flk.npc.gov.cn") ? "国家法律法规数据库" : "中国人大网",
    sourceUrl,
    topics,
    summary,
    demoOnly: false,
    verifiedAt: "2026-08-16",
    verificationNote: "本记录提供经官方来源核对的法规元数据与检索摘要；正式引用前仍须打开官方原文，核验具体条文、历史沿革和现行效力。",
  };
}

const legalSources = [
  officialLegalSource({
    sourceId: "CN-LAW-CIVIL-CODE-2020",
    title: "中华人民共和国民法典",
    issuer: "全国人民代表大会",
    category: "民商事",
    publishedAt: "2020-05-28",
    effectiveAt: "2021-01-01",
    sourceUrl: "https://flk.npc.gov.cn/detail?id=ff808081729d1efe01729d50b5c500bf",
    topics: ["民法典", "合同", "买卖合同", "物权", "侵权", "诉讼时效"],
    summary: "民事主体、物权、合同、人格权、婚姻家庭、继承与侵权责任的基础规范。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-CIVIL-PROCEDURE-2023",
    title: "中华人民共和国民事诉讼法",
    issuer: "全国人民代表大会常务委员会",
    category: "争议解决",
    publishedAt: "2023-09-01",
    effectiveAt: "2024-01-01",
    sourceUrl: "https://www.npc.gov.cn/npc/c2/c30834/202401/P020240108541839745616.pdf",
    topics: ["民事诉讼", "立案", "管辖", "保全", "证据", "执行", "涉外"],
    summary: "规范民事案件管辖、审判、证据、期间送达、保全、执行及涉外诉讼程序。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-COMPANY-2023",
    title: "中华人民共和国公司法",
    issuer: "全国人民代表大会常务委员会",
    category: "民商事",
    publishedAt: "2023-12-29",
    effectiveAt: "2024-07-01",
    sourceUrl: "https://www.npc.gov.cn/npc/c2/c30834/202312/t20231229_433999.html",
    topics: ["公司法", "公司治理", "股东出资", "股权转让", "董监高", "清算"],
    summary: "规范公司设立、组织机构、出资股权、董监高责任、解散与清算。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-ARBITRATION-2025",
    title: "中华人民共和国仲裁法",
    issuer: "全国人民代表大会常务委员会",
    category: "争议解决",
    publishedAt: "2025-09-12",
    effectiveAt: "2026-03-01",
    sourceUrl: "https://www.npc.gov.cn/npc/c2/c30834/202509/t20250912_447762.html",
    topics: ["仲裁", "仲裁协议", "保全", "在线仲裁", "涉外仲裁", "执行"],
    summary: "规范仲裁协议、仲裁程序、保全、撤销与执行，以及涉外仲裁特别规则。",
  }),
  officialLegalSource({
    sourceId: "CN-JI-CIVIL-PROCEDURE-2022",
    title: "最高人民法院关于适用《中华人民共和国民事诉讼法》的解释",
    issuer: "最高人民法院",
    category: "争议解决",
    publishedAt: "2022-04-01",
    effectiveAt: "2022-04-10",
    sourceUrl: "https://flk.npc.gov.cn/detail?fileId=&id=ff80818181cdceb30181d801c31c4070",
    topics: ["民诉法解释", "举证责任", "书证", "电子数据", "自认", "执行"],
    summary: "对管辖、诉讼参加人、证据、送达、审理、执行及涉外程序作出具体适用规定。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-LABOR-CONTRACT-2012",
    title: "中华人民共和国劳动合同法",
    issuer: "全国人民代表大会常务委员会",
    category: "劳动用工",
    publishedAt: "2012-12-28",
    effectiveAt: "2013-07-01",
    sourceUrl: "https://flk.npc.gov.cn/detail?fileId=&id=2c909fdd678bf17901678bf74d7106b3",
    topics: ["劳动合同", "劳动争议", "解除", "经济补偿", "劳务派遣"],
    summary: "规范劳动合同订立履行、解除终止、经济补偿、劳务派遣及非全日制用工。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-PIPL-2021",
    title: "中华人民共和国个人信息保护法",
    issuer: "全国人民代表大会常务委员会",
    category: "数据合规",
    publishedAt: "2021-08-20",
    effectiveAt: "2021-11-01",
    sourceUrl: "https://flk.npc.gov.cn/detail?fileId=&id=ff8081817b6472a3017b656cc2040044",
    topics: ["个人信息", "敏感个人信息", "同意", "个人信息处理", "跨境传输"],
    summary: "规范个人信息处理的合法性基础、个人权利、处理者义务及跨境提供规则。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-DATA-SECURITY-2021",
    title: "中华人民共和国数据安全法",
    issuer: "全国人民代表大会常务委员会",
    category: "数据合规",
    publishedAt: "2021-06-10",
    effectiveAt: "2021-09-01",
    sourceUrl: "https://www.npc.gov.cn/npc/c2/c30834/202106/t20210610_311888.html",
    topics: ["数据安全", "分类分级", "重要数据", "安全事件", "跨境数据"],
    summary: "建立数据分类分级、风险监测、事件处置、重要数据保护及安全审查制度。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-ADMIN-RECONSIDERATION-2023",
    title: "中华人民共和国行政复议法",
    issuer: "全国人民代表大会常务委员会",
    category: "行政法治",
    publishedAt: "2023-09-01",
    effectiveAt: "2024-01-01",
    sourceUrl: "https://flk.npc.gov.cn/detail?fileId=&id=ff8081818a21e6c3018a508d491a0c98",
    topics: ["行政复议", "行政争议", "复议前置", "申请期限", "附带审查"],
    summary: "规范行政复议范围、申请受理、管辖、证据、审理程序及复议决定。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-AUCL-2025",
    title: "中华人民共和国反不正当竞争法",
    issuer: "全国人民代表大会常务委员会",
    category: "民商事",
    publishedAt: "2025-06-27",
    effectiveAt: "2025-10-15",
    sourceUrl: "https://flk.npc.gov.cn/detail?fileId=&id=ff808181971552b40197b1016efc5437",
    topics: ["不正当竞争", "商业秘密", "虚假宣传", "商业贿赂", "平台竞争"],
    summary: "规制混淆、商业贿赂、虚假宣传、侵犯商业秘密及网络不正当竞争。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-VAT-2024",
    title: "中华人民共和国增值税法",
    issuer: "全国人民代表大会常务委员会",
    category: "税务与投资",
    publishedAt: "2024-12-25",
    effectiveAt: "2026-01-01",
    sourceUrl: "https://flk.npc.gov.cn/detail?fileId=&id=ff808181927b083b0193fd65a0eb02cb",
    topics: ["增值税", "税率", "含税价", "发票", "跨境交易"],
    summary: "规范增值税纳税人、应税交易、税率、应纳税额、优惠与征收管理。",
  }),
  officialLegalSource({
    sourceId: "CN-LAW-FOREIGN-INVESTMENT-2019",
    title: "中华人民共和国外商投资法",
    issuer: "全国人民代表大会",
    category: "税务与投资",
    publishedAt: "2019-03-15",
    effectiveAt: "2020-01-01",
    sourceUrl: "https://flk.npc.gov.cn/detail?fileId=&id=ff8080816f135f46016f1d5318af145e",
    topics: ["外商投资", "负面清单", "投资保护", "安全审查", "外资"],
    summary: "规范外商投资准入、促进、保护、管理及法律责任。",
  }),
];

const toolLabels = {
  "mcp__case_file__search_workspace": "跨案件检索工作区",
  "mcp__case_file__get_matter_context": "读取案件上下文",
  "mcp__case_file__list_matter_documents": "检索案件材料",
  "mcp__case_file__get_evidence_matrix": "核验证据矩阵",
  "mcp__legal_research__search_legal_sources": "检索法规与案例线索",
  "mcp__legal_research__get_legal_source": "读取法律来源详情",
  "mcp__courtlistener__search": "检索 CourtListener 真实判例",
  "mcp__firm_ops__check_conflicts": "执行利益冲突初筛",
  "mcp__firm_ops__list_work_items": "读取全所待办与日程",
  "mcp__firm_ops__list_deadlines": "读取案件期限",
  "mcp__document_workbench__list_templates": "读取律所文书模板",
  "mcp__document_workbench__create_document_drafts": "生成本地文书草稿",
};

export const READ_ONLY_TOOL_NAMES = [
  "mcp__case_file__search_workspace",
  "mcp__case_file__get_matter_context",
  "mcp__case_file__list_matter_documents",
  "mcp__case_file__get_evidence_matrix",
  "mcp__legal_research__search_legal_sources",
  "mcp__legal_research__get_legal_source",
  "mcp__courtlistener__search",
  "mcp__firm_ops__check_conflicts",
  "mcp__firm_ops__list_work_items",
  "mcp__firm_ops__list_deadlines",
  "mcp__document_workbench__list_templates",
];

export const DRAFT_TOOL_NAME = "mcp__document_workbench__create_document_drafts";

export function getToolLabel(toolName) {
  return toolLabels[toolName] ?? toolName.replace(/^mcp__/, "").replaceAll("__", " · ");
}

function asText(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function asError(message) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function dateInShanghai(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateAfter(dateOnly, days) {
  const instant = new Date(`${dateOnly}T12:00:00+08:00`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return dateInShanghai(instant);
}

async function searchWorkspaceIndex({ query, limit, includeClosed }, workspaceStore) {
  if (workspaceStore?.searchWorkspace) {
    return workspaceStore.searchWorkspace({ query, limit, includeClosed });
  }
  const normalized = String(query).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const matterResults = Object.values(matters).map((matter) => {
    const searchable = JSON.stringify(matter).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    return {
      matterId: matter.matterId,
      matterNumber: matter.matterNumber,
      title: matter.title,
      client: matter.client,
      type: matter.cause,
      phase: matter.phase,
      status: matter.status ?? "办理中",
      owner: matter.owner ?? "待分配",
      summary: matter.summary,
      matchedSources: searchable.includes(normalized) ? [{ source: "案件档案", text: matter.summary }] : [],
      relevance: searchable.includes(normalized) ? 10 : 0,
    };
  }).filter((item) => item.relevance > 0).slice(0, limit);
  return {
    query,
    matters: matterResults,
    clients: [],
    workItems: [],
    totalMatched: { matters: matterResults.length, clients: 0, workItems: 0 },
  };
}

async function readWorkspaceWorkItems(input, workspaceStore) {
  if (workspaceStore?.listWorkItems) return workspaceStore.listWorkItems(input);
  const items = Object.entries(deadlines).flatMap(([matterId, matterDeadlines]) => matterDeadlines.map((item) => ({
    ...item,
    matterId,
    matterNumber: matters[matterId]?.matterNumber ?? "",
    matterTitle: matters[matterId]?.title ?? "",
    matterStatus: matters[matterId]?.status ?? "办理中",
    client: matters[matterId]?.client ?? "",
    status: item.status ?? "todo",
  })));
  return items.filter((item) => {
    if (input.dateFrom && item.dueAt < `${input.dateFrom}T00:00:00+08:00`) return false;
    if (input.dateTo && item.dueAt > `${input.dateTo}T23:59:59+08:00`) return false;
    if (input.owner && item.owner !== input.owner) return false;
    if (input.matterId && item.matterId !== input.matterId) return false;
    if (input.status === "open" && item.status === "done") return false;
    if (["todo", "doing", "done"].includes(input.status) && item.status !== input.status) return false;
    return true;
  }).slice(0, input.limit);
}

function requireMatter(matterId) {
  return matters[matterId] ?? null;
}

async function resolveMatterBundle(matterId, workspaceStore) {
  const crmMatter = await workspaceStore?.getMatterContext?.(matterId);
  const curatedMatter = requireMatter(matterId);
  if (curatedMatter) {
    return {
      matter: {
        ...curatedMatter,
        ...(crmMatter ? {
          status: crmMatter.status,
          client: crmMatter.clientName,
          owner: crmMatter.owner,
          team: crmMatter.team,
          financials: crmMatter.financials,
          dataSource: "curated-demo-matter-with-crm-status",
        } : {}),
      },
      documents: matterDocuments[matterId] ?? [],
      evidence: evidenceMatrices[matterId] ?? [],
      deadlines: deadlines[matterId] ?? [],
    };
  }
  if (crmMatter) {
    const documents = crmMatter.documents.map((document) => ({
      id: document.sourceId || document.id,
      name: document.name,
      category: document.category,
      pages: Number(document.pages ?? 0),
      date: String(document.uploadedAt ?? "").slice(0, 10),
      status: document.status,
    }));
    const completeness = Math.max(25, Math.min(95, 88 - Number(crmMatter.missingEvidence ?? 0) * 6));
    return {
      matter: {
        matterId: crmMatter.id,
        matterNumber: crmMatter.number,
        title: crmMatter.title,
        cause: crmMatter.type,
        phase: crmMatter.phase,
        status: crmMatter.status,
        amountInDispute: crmMatter.amount,
        currency: crmMatter.currency,
        client: crmMatter.clientName,
        owner: crmMatter.owner,
        team: crmMatter.team,
        parties: crmMatter.parties.map((party) => ({ name: party.name, role: party.role })),
        summary: crmMatter.summary,
        verifiedFacts: documents.slice(0, 5).map((document) => ({
          fact: `CRM 已收录并归档《${document.name}》`,
          sourceIds: [document.id],
        })),
        unresolvedIssues: Number(crmMatter.missingEvidence ?? 0) > 0
          ? [`CRM 标记 ${crmMatter.missingEvidence} 项待补证，需结合证据矩阵人工核验`]
          : ["尚需主办律师完成最终事实与法律判断复核"],
        financials: crmMatter.financials,
        dataSource: "local-sqlite-crm",
      },
      documents,
      evidence: [
        { issue: "主体与委托关系", completeness: 95, status: "基本充分", sources: documents.slice(0, 1).map((item) => item.id), gap: null },
        { issue: "事实材料完整度", completeness, status: completeness >= 70 ? "基本充分" : "待补强", sources: documents.slice(0, 4).map((item) => item.id), gap: crmMatter.missingEvidence ? `CRM 标记 ${crmMatter.missingEvidence} 项待补证` : null },
        { issue: "律师最终复核", completeness: 60, status: "待核实", sources: [], gap: "Mock CRM 仅提供结构化业务数据，不能替代律师对原件和证明目的的复核" },
      ],
      deadlines: crmMatter.deadlines.map((deadline) => ({
        id: deadline.id,
        date: String(deadline.dueAt).slice(0, 10),
        title: deadline.title,
        owner: deadline.owner,
        severity: deadline.priority,
        status: deadline.status,
      })),
    };
  }

  return null;
}

function safeSegment(value) {
  return value.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "draft";
}

export function remoteServerFromEnv(envName, tokenEnvName) {
  const url = String(process.env[envName] ?? "").trim();
  if (!url) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${envName} 必须是有效的 HTTP MCP 地址`);
  }
  if (!new Set(["http:", "https:"]).has(parsed.protocol)) {
    throw new Error(`${envName} 仅支持 HTTP 或 HTTPS MCP 地址`);
  }
  const token = process.env[tokenEnvName] || process.env.LVSHU_MCP_TOKEN;
  return {
    type: "http",
    url: parsed.href,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  };
}

function instrument(fullName, onToolEvent, handler) {
  return async (args, extra) => {
    onToolEvent?.({ kind: "tool-start", toolName: fullName, label: getToolLabel(fullName), input: args });
    try {
      const result = await handler(args, extra);
      onToolEvent?.({
        kind: "tool-result",
        toolName: fullName,
        label: getToolLabel(fullName),
        ok: !result?.isError,
      });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      onToolEvent?.({ kind: "tool-result", toolName: fullName, label: getToolLabel(fullName), ok: false, message });
      return asError(message);
    }
  };
}

export function createLawFirmMcpServers({ outputRoot, onToolEvent, workspaceStore } = {}) {
  const caseFile = createSdkMcpServer({
    name: "case_file",
    version: "1.0.0",
    tools: [
      tool(
        "search_workspace",
        "Search across all accessible matters, clients, parties, summaries, document indexes, work items and activity records. Use this before a matter is selected or when the lawyer only remembers descriptive facts. Returns stable matter IDs and the fields that matched.",
        {
          query: z.string().min(2).max(500).describe("Case description, party, client, matter number, fact, document, task or other remembered keyword"),
          limit: z.number().int().min(1).max(20).default(8).describe("Maximum results in each result group"),
          includeClosed: z.boolean().default(true).describe("Whether closed matters should also be searched"),
        },
        instrument("mcp__case_file__search_workspace", onToolEvent, async (input) => asText({
          scope: "all-accessible-workspace-data",
          searchedAt: new Date().toISOString(),
          ...await searchWorkspaceIndex(input, workspaceStore),
          guidance: "候选案件尚未自动成为当前案件；应向律师列明 matterId 和匹配依据，由律师确认后再进入单案上下文。",
        })),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "get_matter_context",
        "Read the authoritative matter summary, parties, verified facts, unresolved issues and current phase. Always call this first for a matter analysis.",
        { matterId: z.string().describe("Matter identifier supplied by the host application") },
        instrument("mcp__case_file__get_matter_context", onToolEvent, async ({ matterId }) => {
          const bundle = await resolveMatterBundle(matterId, workspaceStore);
          return bundle ? asText(bundle.matter) : asError(`Matter not found: ${matterId}`);
        }),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "list_matter_documents",
        "List indexed documents for a matter, including stable source IDs, review status, integrity notes and key excerpts. Use it to trace factual conclusions back to source material.",
        {
          matterId: z.string().describe("Matter identifier supplied by the host application"),
          category: z.string().optional().describe("Optional document category such as 合同、履行、付款、沟通 or 催告"),
        },
        instrument("mcp__case_file__list_matter_documents", onToolEvent, async ({ matterId, category }) => {
          const bundle = await resolveMatterBundle(matterId, workspaceStore);
          if (!bundle) return asError(`Matter not found: ${matterId}`);
          return asText({ matterId, documents: category ? bundle.documents.filter((item) => item.category === category) : bundle.documents });
        }),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "get_evidence_matrix",
        "Read the proof-object evidence matrix for a matter. Returns completeness, linked source IDs and precise evidence gaps; use it before recommending filing or drafting.",
        { matterId: z.string().describe("Matter identifier supplied by the host application") },
        instrument("mcp__case_file__get_evidence_matrix", onToolEvent, async ({ matterId }) => {
          const bundle = await resolveMatterBundle(matterId, workspaceStore);
          if (!bundle) return asError(`Matter not found: ${matterId}`);
          return asText({ matterId, generatedAt: new Date().toISOString(), items: bundle.evidence });
        }),
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });

  const legalResearch = createSdkMcpServer({
    name: "legal_research",
    version: "1.0.0",
    tools: [
      tool(
        "search_legal_sources",
        "Search the firm's verified official-source index for current Chinese statutes and judicial interpretations. Returns metadata, practice summaries and official source URLs; always open the official source before quoting a provision.",
        {
          query: z.string().min(2).describe("Legal issue or research question in Chinese"),
          jurisdiction: z.string().default("中国大陆").describe("Jurisdiction, defaults to 中国大陆"),
          limit: z.number().int().min(1).max(10).default(5).describe("Maximum result count"),
        },
        instrument("mcp__legal_research__search_legal_sources", onToolEvent, async ({ query, jurisdiction, limit }) => {
          const normalizedQuery = query.trim().toLowerCase();
          const ranked = legalSources
            .map((source) => ({
              ...source,
              score: source.topics.reduce((total, topic) => total + (normalizedQuery.includes(topic.toLowerCase()) || topic.toLowerCase().includes(normalizedQuery) ? 3 : 0), 0)
                + (source.title.toLowerCase().includes(normalizedQuery) ? 5 : 0)
                + (source.summary.toLowerCase().includes(normalizedQuery) ? 2 : 0),
            }))
            .sort((a, b) => b.score - a.score)
            .slice(0, limit);
          return asText({
            query,
            jurisdiction,
            indexVerifiedAt: "2026-08-16",
            results: ranked,
            disclaimer: "返回内容是官方法规元数据和检索摘要；引用具体法条前必须打开 sourceUrl 核验原文、历史沿革和现行效力。",
          });
        }),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "get_legal_source",
        "Read one official-source legal index record by source ID, including status, dates, topics, summary and official source URL. Use only after search_legal_sources returns an ID.",
        { sourceId: z.string().describe("Stable source ID returned by search_legal_sources") },
        instrument("mcp__legal_research__get_legal_source", onToolEvent, async ({ sourceId }) => {
          const source = legalSources.find((item) => item.sourceId === sourceId);
          return source ? asText(source) : asError(`Legal source not found: ${sourceId}`);
        }),
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });

  const courtListenerGateway = createSdkMcpServer({
    name: "courtlistener",
    version: "1.0.0",
    tools: [
      tool(
        "search",
        "Search real US federal and state case law through CourtListener. Results come from the official CourtListener service and must be jurisdiction-checked before use. This source does not cover Chinese case law.",
        {
          query: z.string().min(2).describe("English legal research query or citation"),
          limit: z.number().int().min(1).max(20).default(10).describe("Maximum result count"),
          court: z.string().optional().describe("Optional CourtListener court identifier, for example scotus or ca9"),
          dateFrom: z.string().optional().describe("Optional filed-after date in YYYY-MM-DD format"),
          dateTo: z.string().optional().describe("Optional filed-before date in YYYY-MM-DD format"),
        },
        instrument("mcp__courtlistener__search", onToolEvent, async (input) => asText(await searchCourtListenerCases(input))),
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });

  const firmOps = createSdkMcpServer({
    name: "firm_ops",
    version: "1.0.0",
    tools: [
      tool(
        "check_conflicts",
        "Run a read-only preliminary conflict check against the demo firm directory for the supplied party names. This never replaces the firm's formal conflict clearance.",
        { partyNames: z.array(z.string()).min(1).describe("All client, counterparty and related-party names") },
        instrument("mcp__firm_ops__check_conflicts", onToolEvent, async ({ partyNames }) => {
          const normalized = partyNames.map((name) => name.trim()).filter(Boolean);
          const possibleMatches = normalized.includes("远景供应链有限公司")
            ? [{ name: "远景供应链有限公司", relation: "2022 年已结项劳动专项（演示记录）", risk: "review" }]
            : [];
          return asText({
            checkedNames: normalized,
            possibleMatches,
            clearance: possibleMatches.length ? "requires-human-review" : "no-demo-match",
            disclaimer: "仅为演示库初筛；接案前仍须完成律所正式利益冲突审查。",
          });
        }),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "list_work_items",
        "List work items across every accessible matter for a date range, optionally limited to one lawyer, status or matter. Use this for questions such as 'what do I need to do next week?'.",
        {
          dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive start date in YYYY-MM-DD; defaults to today in Asia/Shanghai"),
          dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive end date in YYYY-MM-DD; defaults to seven days after dateFrom"),
          owner: z.string().max(80).optional().describe("Optional responsible lawyer name; use the current lawyer name when the user says '我'"),
          status: z.enum(["open", "todo", "doing", "done", "all"]).default("open").describe("Work item status filter"),
          matterId: z.string().max(160).optional().describe("Optional matter scope; omit it for firm-wide questions"),
          limit: z.number().int().min(1).max(200).default(100).describe("Maximum work items"),
        },
        instrument("mcp__firm_ops__list_work_items", onToolEvent, async (input) => {
          const dateFrom = input.dateFrom ?? dateInShanghai();
          const dateTo = input.dateTo ?? dateAfter(dateFrom, 7);
          const status = input.status ?? "open";
          const limit = input.limit ?? 100;
          const items = await readWorkspaceWorkItems({ ...input, dateFrom, dateTo, status, limit }, workspaceStore);
          return asText({
            scope: input.matterId ? "matter" : "all-accessible-matters",
            timezone: "Asia/Shanghai",
            dateFrom,
            dateTo,
            owner: input.owner ?? null,
            status,
            total: items.length,
            summary: {
              highPriority: items.filter((item) => item.priority === "high").length,
              todo: items.filter((item) => item.status === "todo").length,
              doing: items.filter((item) => item.status === "doing").length,
            },
            items,
          });
        }),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "list_deadlines",
        "Read matter deadlines, responsible owners and severity. Use it before proposing the next action or filing plan.",
        { matterId: z.string().describe("Matter identifier supplied by the host application") },
        instrument("mcp__firm_ops__list_deadlines", onToolEvent, async ({ matterId }) => {
          const bundle = await resolveMatterBundle(matterId, workspaceStore);
          if (!bundle) return asError(`Matter not found: ${matterId}`);
          return asText({ matterId, timezone: "Asia/Shanghai", deadlines: bundle.deadlines });
        }),
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });

  const documentWorkbench = createSdkMcpServer({
    name: "document_workbench",
    version: "1.0.0",
    tools: [
      tool(
        "list_templates",
        "List approved firm drafting templates and their required sections. This tool is read-only.",
        { matterType: z.string().describe("Matter type, for example 买卖合同纠纷") },
        instrument("mcp__document_workbench__list_templates", onToolEvent, async ({ matterType }) => asText({
          matterType,
          templates: [
            { id: "civil-complaint-v3", name: "民事起诉状", version: "3.2", requiredSections: ["当事人", "诉讼请求", "事实与理由", "证据来源标记", "待核事项"] },
            { id: "evidence-index-v2", name: "证据目录", version: "2.4", requiredSections: ["序号", "证据名称", "来源ID", "证明目的", "页码", "核验状态"] },
          ],
        })),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "create_document_drafts",
        "Save lawyer-reviewed draft content into a new local, auditable draft folder. Call only after the host application has explicitly approved draft generation. It never sends or files documents externally.",
        {
          matterId: z.string().describe("Matter identifier supplied by the host application"),
          documents: z.array(z.object({
            templateId: z.enum(["civil-complaint-v3", "evidence-index-v2"]).describe("Approved firm template ID"),
            title: z.string().min(2).max(80).describe("Human-readable document title"),
            markdown: z.string().min(50).max(40_000).describe("Complete draft in Markdown with source IDs and unresolved items clearly marked"),
          })).min(1).max(4).describe("One or more local document drafts"),
        },
        instrument("mcp__document_workbench__create_document_drafts", onToolEvent, async ({ matterId, documents }) => {
          if (!await resolveMatterBundle(matterId, workspaceStore)) return asError(`Matter not found: ${matterId}`);
          if (!outputRoot) return asError("No local draft output directory is configured.");

          const batchId = new Date().toISOString().replace(/[:.]/g, "-");
          const batchDir = path.join(outputRoot, safeSegment(matterId), batchId);
          await mkdir(batchDir, { recursive: true });

          const saved = [];
          for (const document of documents) {
            const filename = `${safeSegment(document.title)}.md`;
            const filePath = path.join(batchDir, filename);
            const frontMatter = [
              "---",
              `matter_id: ${matterId}`,
              `template_id: ${document.templateId}`,
              `generated_at: ${new Date().toISOString()}`,
              "status: lawyer-review-required",
              "---",
              "",
            ].join("\n");
            await writeFile(filePath, `${frontMatter}${document.markdown.trim()}\n`, { encoding: "utf8", flag: "wx" });
            saved.push({ title: document.title, templateId: document.templateId, filePath, status: "lawyer-review-required" });
          }

          await appendFile(
            path.join(outputRoot, "audit.jsonl"),
            `${JSON.stringify({ event: "document-drafts-created", matterId, batchId, files: saved, createdAt: new Date().toISOString() })}\n`,
            "utf8",
          );

          return asText({ matterId, batchId, saved, externalDelivery: false, nextStep: "律师复核后方可定稿或对外使用" });
        }),
        { annotations: { readOnlyHint: false, destructiveHint: false } },
      ),
    ],
  });

  return {
    case_file: remoteServerFromEnv("LVSHU_CASE_MCP_URL", "LVSHU_CASE_MCP_TOKEN") ?? caseFile,
    legal_research: remoteServerFromEnv("LVSHU_LEGAL_RESEARCH_MCP_URL", "LVSHU_LEGAL_RESEARCH_MCP_TOKEN") ?? legalResearch,
    courtlistener: courtListenerMcpConfig() ?? courtListenerGateway,
    firm_ops: remoteServerFromEnv("LVSHU_FIRM_OPS_MCP_URL", "LVSHU_FIRM_OPS_MCP_TOKEN") ?? firmOps,
    document_workbench: remoteServerFromEnv("LVSHU_DOCUMENT_MCP_URL", "LVSHU_DOCUMENT_MCP_TOKEN") ?? documentWorkbench,
  };
}

export const MCP_CATALOG = [
  { name: "case_file", label: "案件卷宗", mode: "只读", env: "LVSHU_CASE_MCP_URL" },
  { name: "legal_research", label: "法规检索", mode: "只读", env: "LVSHU_LEGAL_RESEARCH_MCP_URL" },
  { name: "courtlistener", label: "真实判例", mode: "只读", env: "COURTLISTENER_API_TOKEN", provider: getCourtListenerStatus },
  { name: "firm_ops", label: "律所业务", mode: "只读", env: "LVSHU_FIRM_OPS_MCP_URL" },
  { name: "document_workbench", label: "文书工作台", mode: "审批后写入", env: "LVSHU_DOCUMENT_MCP_URL" },
];
