export const knowledgeCategories = ["全部", "酒店运营", "品牌与宾客", "礼宾与出行", "安全与隐私"] as const;

export type KnowledgeCategory = Exclude<(typeof knowledgeCategories)[number], "全部">;

export type DemoKnowledgeDocument = {
  id: string;
  icon: string;
  tone: "wine" | "gold" | "blue" | "green";
  title: string;
  category: KnowledgeCategory;
  version: string;
  format: "PDF" | "DOCX" | "SharePoint";
  pages: number;
  updated: string;
  owner: string;
  access: string;
  summary: string;
  sections: string[];
  keywords: string[];
};

export const demoKnowledgeDocuments: DemoKnowledgeDocument[] = [
  {
    id: "food-allergen-standard",
    icon: "安",
    tone: "wine",
    title: "食品过敏原与特殊膳食处理标准",
    category: "酒店运营",
    version: "v4.2",
    format: "PDF",
    pages: 18,
    updated: "2026-07-18",
    owner: "餐饮与食品安全团队",
    access: "餐饮、前厅与当值经理",
    summary: "用于餐厅、宴会和客房送餐场景的过敏原识别、双人复核、交叉污染预防与紧急升级流程。",
    sections: [
      "收到过敏信息后，服务人员须在预订或餐位记录中标记过敏原，并向宾客复述确认具体食材与严重程度。",
      "当值经理与主厨必须完成双人复核；任何替代菜单、加工方式和无法完全排除的风险都应在出餐前明确告知宾客。",
      "使用独立清洁的器具、手套与操作区域，并在交接记录中保留菜品、责任人和确认时间。",
      "如宾客出现疑似严重反应，应停止服务、立即联系当地急救资源并通知酒店值班负责人，同时保留事件记录。",
    ],
    keywords: ["过敏", "坚果", "花生", "特殊膳食", "餐厅", "主厨", "交叉污染", "急救"],
  },
  {
    id: "hotel-morning-brief",
    icon: "晨",
    tone: "gold",
    title: "酒店运营晨报编制与交接指引",
    category: "酒店运营",
    version: "v1.8",
    format: "SharePoint",
    pages: 9,
    updated: "2026-08-02",
    owner: "酒店运营团队",
    access: "当值经理与部门负责人",
    summary: "统一每日入住预测、重要抵店、服务异常、工程风险和跨班待办的晨报结构。",
    sections: [
      "晨报应包含当日入住率、预计抵离店、团队与宴会活动、高等级会员及重要宾客的合成汇总。",
      "服务和工程异常只列出需要跨部门处理的事项，并为每项标记责任人、完成时限和升级条件。",
      "涉及宾客的信息应采用最小必要原则，不在群发版本中展示证件、联系方式或支付信息。",
      "09:30 前未确认责任人的高风险事项，应自动升级至值班经理和相关部门负责人。",
    ],
    keywords: ["晨报", "交接", "入住率", "抵店", "离店", "异常", "待办", "运营"],
  },
  {
    id: "elite-arrival-playbook",
    icon: "会",
    tone: "blue",
    title: "酒店会员抵店礼遇操作指引",
    category: "品牌与宾客",
    version: "v3.1",
    format: "PDF",
    pages: 14,
    updated: "2026-06-26",
    owner: "忠诚度与宾客体验团队",
    access: "前厅、宾客关系与当值经理",
    summary: "覆盖抵店前核验、提前到店、房型与礼遇沟通、例外处理及交接记录。",
    sections: [
      "抵店前应从授权系统核验会员等级、适用品牌和已确认礼遇，不得基于记忆承诺未确认权益。",
      "宾客提前到店且房间尚未准备时，应主动提供行李寄存、等候区域与预计更新时间，并根据酒店能力提供替代安排。",
      "房型或礼遇出现例外时，由当值经理确认补救方案，并在宾客档案中仅记录服务所需的信息。",
      "所有跨班待办应明确下一次联系时间、责任人和宾客首选沟通方式。",
    ],
    keywords: ["会员", "高等级", "抵店", "提前到店", "礼遇", "房型", "前台", "行李"],
  },
  {
    id: "guest-escalation-matrix",
    icon: "诉",
    tone: "wine",
    title: "宾客投诉分级与升级矩阵",
    category: "品牌与宾客",
    version: "v3.0",
    format: "DOCX",
    pages: 11,
    updated: "2026-07-09",
    owner: "宾客体验与风险团队",
    access: "酒店管理层与服务团队",
    summary: "按一般服务恢复、跨部门升级及安全隐私事件划分响应级别、时限和责任人。",
    sections: [
      "一级事件由责任部门现场处理并记录承诺；无法在 20 分钟内闭环时升级至当值经理。",
      "二级事件涉及重复投诉、显著服务中断或跨部门协调，应在 15 分钟内由当值经理接管。",
      "三级事件涉及人身安全、数据隐私、歧视指控或媒体风险，应立即通知总经理及指定风险团队。",
      "任何补偿与对外回复都应遵循授权额度；超出权限的方案必须先取得批准。",
    ],
    keywords: ["投诉", "升级", "补偿", "服务恢复", "安全", "隐私", "媒体", "值班经理"],
  },
  {
    id: "guest-message-tone",
    icon: "言",
    tone: "gold",
    title: "数字宾客沟通语气与回复规范",
    category: "品牌与宾客",
    version: "v2.4",
    format: "SharePoint",
    pages: 8,
    updated: "2026-08-05",
    owner: "品牌与数字宾客体验团队",
    access: "前厅、宾客关系与当值经理",
    summary: "规范住前、住中和住后数字消息的语气、事实核验、敏感信息与人工审核要求。",
    sections: [
      "回复应温暖、直接且承担责任，避免推诿、未经核实的承诺和内部系统术语。",
      "涉及价格、权益、退款、食品安全或人身安全的内容必须核对来源，并在发送前由有权限人员确认。",
      "不得在公开渠道复述会员号、联系方式、房号、支付信息或其他可识别宾客的信息。",
      "智能助手生成的内容属于草稿；对外发送、补偿承诺和系统写入均保留人工确认节点。",
    ],
    keywords: ["回复", "语气", "消息", "宾客沟通", "对外发送", "草稿", "人工确认", "敏感信息"],
  },
  {
    id: "concierge-booking-standard",
    icon: "礼",
    tone: "blue",
    title: "礼宾第三方预订与用车确认指引",
    category: "礼宾与出行",
    version: "v2.6",
    format: "PDF",
    pages: 16,
    updated: "2026-07-30",
    owner: "礼宾与宾客体验团队",
    access: "礼宾、前厅与当值经理",
    summary: "规范接送机、车辆、门票和本地体验的需求确认、第三方核验、费用告知与跟进流程。",
    sections: [
      "接受预订前应确认日期、人数、儿童与无障碍需求、预算、取消规则和宾客首选沟通方式。",
      "第三方开放时间、余量、价格、车辆与司机信息必须从有效渠道复核，不得把建议稿描述为已预订。",
      "涉及预付款或取消费用时，应先向宾客说明金额、收款主体和退款条件，并取得明确确认。",
      "接送机任务应在出发前复核航班、航站楼、会合点、行李和紧急联系人；变化须同步司机与宾客。",
    ],
    keywords: ["礼宾", "接机", "用车", "司机", "门票", "第三方", "预订", "取消", "价格", "会合点"],
  },
  {
    id: "ai-data-handling",
    icon: "隐",
    tone: "green",
    title: "宾客信息与智能助手使用规范",
    category: "安全与隐私",
    version: "v1.3",
    format: "PDF",
    pages: 17,
    updated: "2026-08-08",
    owner: "数据隐私与酒店运营团队",
    access: "本酒店获授权员工",
    summary: "定义酒店员工使用智能助手处理宾客信息时的数据范围、最小权限、人工确认和记录要求。",
    sections: [
      "可直接用于通用问答的内容包括公开品牌资料、已批准 SOP 和去标识化的汇总运营数据。",
      "宾客姓名、证件、联系方式、支付数据、完整会员档案等信息，只能在明确授权且任务必要时处理。",
      "资料检索应继承原系统权限；智能助手不得扩大用户本身无法访问的资料范围。",
      "对外沟通、价格承诺、宾客档案修改和业务系统写入必须保留人工批准与审计记录。",
    ],
    keywords: ["AI", "隐私", "数据", "个人信息", "证件", "支付", "权限", "审计", "写入"],
  },
  {
    id: "shift-handover-standard",
    icon: "交",
    tone: "green",
    title: "跨班交接与待办闭环规范",
    category: "酒店运营",
    version: "v3.1",
    format: "DOCX",
    pages: 12,
    updated: "2026-07-22",
    owner: "前厅与宾客体验团队",
    access: "前厅、宾客关系与当值经理",
    summary: "规范跨班未闭环事项的事实、责任人、截止时间、宾客承诺和升级路径。",
    sections: [
      "每项交接事项必须记录当前事实、已采取动作、对宾客的承诺、责任部门、责任人和下一次更新时间。",
      "不得用“已处理”代替具体结果；等待宾客、供应商或其他部门回复的事项应明确标记等待对象。",
      "涉及服务补救、费用、房型或安全风险的事项，应同时注明授权状态和升级路径。",
      "接班人完成复述确认后方可转交责任；超过截止时间仍未闭环的事项应升级至当值经理。",
    ],
    keywords: ["交接", "交班", "接班", "待办", "责任人", "截止时间", "闭环", "升级", "承诺"],
  },
];

export const knowledgeSuggestedQuestions = [
  "宾客告知有严重坚果过敏时，餐厅需要执行哪些步骤？",
  "高等级会员提前到店但房间未准备好，前台应如何安排？",
  "礼宾代订用车或第三方体验前需要确认哪些信息？",
];

export function retrieveKnowledgeDocuments(question: string, selectedDocumentId?: string) {
  const normalizedQuestion = normalize(question);
  const ranked = demoKnowledgeDocuments
    .map((document) => {
      let score = document.id === selectedDocumentId ? 2 : 0;
      for (const keyword of document.keywords) {
        if (normalizedQuestion.includes(normalize(keyword))) score += keyword.length >= 4 ? 8 : 5;
      }
      if (normalizedQuestion.includes(normalize(document.category))) score += 4;
      if (normalizedQuestion.includes(normalize(document.title))) score += 12;
      return { document, score };
    })
    .sort((left, right) => right.score - left.score);

  const topScore = ranked[0]?.score ?? 0;
  const relevanceFloor = Math.max(5, topScore * .45);
  const matched = ranked.filter((item) => item.score >= relevanceFloor).slice(0, 3).map((item) => item.document);
  if (matched.length) return matched;

  const selected = demoKnowledgeDocuments.find((document) => document.id === selectedDocumentId);
  const governance = demoKnowledgeDocuments.find((document) => document.id === "ai-data-handling");
  const fallbackDocuments = [selected ?? demoKnowledgeDocuments[0], governance]
    .filter((document): document is DemoKnowledgeDocument => Boolean(document));
  return fallbackDocuments.filter(
    (document, index, documents) => documents.findIndex((candidate) => candidate.id === document.id) === index,
  );
}

export function buildKnowledgePrompt(question: string, documents: DemoKnowledgeDocument[]) {
  const context = documents.map((document, index) => [
    `[${index + 1}] ${document.title} · ${document.version}`,
    `管理部门：${document.owner}`,
    `摘要：${document.summary}`,
    ...document.sections.map((section) => `- ${section}`),
  ].join("\n")).join("\n\n");

  return `你是上海示范酒店当值经理的资料库问答助手。以下内容全部是为产品演示准备的合成资料，不代表任何真实酒店集团政策。\n\n回答规则：\n1. 只能依据提供的资料回答，不得补充未给出的制度、数字或承诺。\n2. 如果资料不足，明确说明“当前资料不足以确认”，并指出还需要哪类资料。\n3. 使用简洁中文；先给结论，再列操作步骤或注意事项。\n4. 每个有依据的关键结论末尾标注对应引用编号，例如 [1] 或 [1][2]。\n5. 不要提及底层模型、SDK 或 Qoder。\n6. 使用纯文本，不要输出 Markdown 标题、粗体符号或代码围栏。\n\n可用资料：\n${context}\n\n用户问题：${question}`;
}

function normalize(value: string) {
  return value.toLocaleLowerCase("zh-CN").replace(/[\s，。！？、；：,.!?;:()（）/\\-]/g, "");
}
