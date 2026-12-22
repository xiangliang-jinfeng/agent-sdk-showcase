export type SkillTone = "navy" | "orange" | "teal" | "violet" | "rose" | "slate" | "gold";

export type BusinessSkill = {
  id: string;
  name: string;
  category: "宾客体验" | "酒店运营" | "前厅与礼宾" | "内容生成";
  icon: string;
  tone: SkillTone;
  summary: string;
  trigger: string;
  inputs: string[];
  outputs: string[];
  guardrail: string;
  usage: string;
  linkedBusinessId: string;
};

export type GeneratedMaterial = {
  id: string;
  kind: "checklist" | "welcome-card" | "itinerary" | "message" | "brief";
  title: string;
  description: string;
  preview: string[];
};

export type BusinessWorkItem = {
  id: string;
  title: string;
  subtitle: string;
  type: string;
  priority: "紧急" | "高" | "普通";
  status: "待处理" | "生成中" | "待确认" | "已就绪";
  due: string;
  skillId: string;
  customerId?: string;
  hotel: string;
  owner: string;
  brief: string;
  facts: { label: string; value: string }[];
  checkpoints: string[];
  sources: string[];
  materials: GeneratedMaterial[];
  assistantIntro: string;
  quickPrompts: string[];
};

export type CustomerProfile = {
  id: string;
  name: string;
  englishName: string;
  initials: string;
  tier: "Diamond Elite" | "Platinum Elite" | "Gold Elite" | "Silver Elite" | "Club";
  tierLabel: string;
  hotel: string;
  arrival: string;
  departure: string;
  eta: string;
  stay: string;
  room: string;
  party: string;
  source: string;
  preferences: { label: string; value: string }[];
  requests: string[];
  serviceNotes: string[];
  journey: { time: string; title: string; detail: string; done?: boolean }[];
  relatedBusinessId: string;
};

export const businessSkills: BusinessSkill[] = [
  {
    id: "vip-arrival",
    name: "高等级会员抵店准备",
    category: "前厅与礼宾",
    icon: "VIP",
    tone: "navy",
    summary: "汇总当日高等级会员抵店信息，核对权益、偏好和跨部门准备事项。",
    trigger: "每日抵店名单同步后，或值班经理手动发起",
    inputs: ["抵店名单", "会员等级", "历史偏好", "酒店服务能力"],
    outputs: ["抵店准备清单", "部门任务", "欢迎沟通草稿"],
    guardrail: "房型升级、早餐及延迟退房等权益必须按当日可用性和酒店政策人工确认。",
    usage: "今日 3 个业务",
    linkedBusinessId: "arrival-chen",
  },
  {
    id: "welcome-studio",
    name: "欢迎卡片创意工坊",
    category: "内容生成",
    icon: "图",
    tone: "orange",
    summary: "根据宾客语言、庆祝场景和目的地元素生成可编辑的欢迎卡片。",
    trigger: "抵店准备需要个性化欢迎物料时",
    inputs: ["宾客称谓", "欢迎语", "视觉风格", "参考图片（可选）"],
    outputs: ["欢迎卡文案", "文生图版本", "参考图衍生版本"],
    guardrail: "生成图片需经过品牌、版权和人物肖像检查后方可打印。",
    usage: "本周生成 18 版",
    linkedBusinessId: "arrival-chen",
  },
  {
    id: "personal-journey",
    name: "个性化旅程策划",
    category: "宾客体验",
    icon: "旅",
    tone: "teal",
    summary: "结合同行人、兴趣、时间和预算，形成目的地行程与礼宾建议。",
    trigger: "宾客提出定制游、亲子、文化或餐饮体验需求时",
    inputs: ["入住行程", "兴趣偏好", "同行人", "预算与交通方式"],
    outputs: ["半日／一日行程", "餐饮推荐", "预订与备选方案"],
    guardrail: "开放时间、票价、交通和第三方供应商需由礼宾部再次确认。",
    usage: "今日 2 个业务",
    linkedBusinessId: "journey-li",
  },
  {
    id: "transfer-coordinator",
    name: "接送机协调",
    category: "前厅与礼宾",
    icon: "车",
    tone: "slate",
    summary: "提取航班与同行信息，形成车辆、司机、接机牌和异常预案。",
    trigger: "宾客确认接送机需求或航班信息发生变化时",
    inputs: ["航班号", "到达时间", "人数与行李", "车辆偏好"],
    outputs: ["用车任务单", "司机简报", "宾客确认消息"],
    guardrail: "手机号、航班和司机信息仅向履约所需人员最小化展示。",
    usage: "今日 4 个用车单",
    linkedBusinessId: "transfer-miller",
  },
  {
    id: "guest-request-router",
    name: "住中需求协调",
    category: "酒店运营",
    icon: "单",
    tone: "violet",
    summary: "把住中需求分派给对应部门，跟踪响应时限并生成宾客确认话术。",
    trigger: "收到需要跨部门处理的住中需求时",
    inputs: ["宾客需求", "入住信息", "服务资源", "当前处理状态"],
    outputs: ["部门任务", "宾客确认话术", "跟进时间点"],
    guardrail: "费用、房型、补偿及第三方服务承诺必须由有权限岗位确认。",
    usage: "今日 6 个需求",
    linkedBusinessId: "arrival-chen",
  },
  {
    id: "service-recovery",
    name: "宾客服务补救",
    category: "酒店运营",
    icon: "心",
    tone: "rose",
    summary: "识别投诉严重度，生成沟通建议、补救选项和升级路径。",
    trigger: "差评、投诉或服务中断事件进入处理队列时",
    inputs: ["宾客反馈", "服务记录", "会员信息", "补救权限"],
    outputs: ["问题摘要", "回复草稿", "补救与升级建议"],
    guardrail: "赔付、费用减免及对外承诺需在对应岗位授权范围内审批。",
    usage: "今日 1 个业务",
    linkedBusinessId: "recovery-sato",
  },
  {
    id: "operations-brief",
    name: "当值交接摘要",
    category: "酒店运营",
    icon: "报",
    tone: "gold",
    summary: "汇总跨班未闭环事项、重要抵店、服务异常和当日活动，生成当值经理交接重点。",
    trigger: "每次交接班前自动整理，也支持当值经理手动发起",
    inputs: ["交班记录", "今日抵离", "服务工单", "宴会与活动"],
    outputs: ["交接摘要", "风险提示", "责任人与时限"],
    guardrail: "宾客信息仅按履约需要展示；未确认事项不得标记为已完成。",
    usage: "本酒店每日运行",
    linkedBusinessId: "shift-handover",
  },
];

export const businessWorkItems: BusinessWorkItem[] = [
  {
    id: "arrival-chen",
    title: "陈婉宁女士抵店准备",
    subtitle: "Diamond Elite · 14:30 预计抵店",
    type: "高等级会员",
    priority: "紧急",
    status: "待确认",
    due: "今天 12:00 前",
    skillId: "vip-arrival",
    customerId: "guest-chen",
    hotel: "上海示范酒店",
    owner: "前厅部 · 李经理",
    brief: "宾客携家人入住 3 晚，正值结婚纪念日；需在抵店前完成房间、礼遇、欢迎物料与餐厅协同确认。",
    facts: [
      { label: "入住", value: "8月14日—17日 · 3晚" },
      { label: "同行", value: "2 位成人 · 1 名儿童" },
      { label: "偏好", value: "高楼层、远离电梯、荞麦枕" },
      { label: "场景", value: "结婚 10 周年纪念" },
    ],
    checkpoints: ["核对 Diamond Elite 当次可选欢迎礼遇", "确认高楼层安静房与荞麦枕", "标记儿童用品及无坚果过敏提示", "在 12:00 前完成欢迎卡审阅"],
    sources: ["PMS 抵店名单（Demo）", "酒店会员权益说明（Demo）", "历史入住偏好（Demo）", "食品过敏原处理标准 v4.2"],
    materials: [
      { id: "arrival-checklist", kind: "checklist", title: "跨部门抵店准备清单", description: "前厅、客房、餐饮与礼宾的责任项和完成时间", preview: ["前厅：12:00 前确认房型与会员礼遇", "客房：13:00 前完成荞麦枕、儿童用品与欢迎布置", "餐饮：记录无坚果提示并复核纪念日晚餐", "礼宾：14:15 在大堂准备迎接"] },
      { id: "welcome-card", kind: "welcome-card", title: "周年纪念欢迎卡", description: "结合上海海派元素的中英双语欢迎卡片", preview: ["陈女士及家人，欢迎来到上海。", "愿这次十周年纪念之旅，留下温暖而难忘的回忆。", "Welcome to Shanghai and happy 10th anniversary."] },
      { id: "arrival-message", kind: "message", title: "抵店前确认消息", description: "发送给宾客的简洁确认话术", preview: ["已为您记录预计抵店时间和房间偏好。", "关于接待安排，如有任何变化请随时告诉我们。"] },
    ],
    assistantIntro: "我已整理陈女士本次入住的会员等级、历史偏好和纪念日场景。建议先确认权益与房态，再生成跨部门清单和欢迎卡。",
    quickPrompts: ["先检查有哪些风险", "生成欢迎卡文案", "给前厅和客房分配任务"],
  },
  {
    id: "journey-li",
    title: "李明哲家庭海派文化半日游",
    subtitle: "Diamond Elite · 两大一小 · 周六",
    type: "个性化旅程",
    priority: "高",
    status: "待处理",
    due: "今天 16:00 前",
    skillId: "personal-journey",
    customerId: "guest-li",
    hotel: "上海示范酒店",
    owner: "礼宾部 · 周宁",
    brief: "宾客希望周六安排节奏舒适的上海海派文化半日游，同行儿童 8 岁，偏好历史建筑、手作与本地甜品，避免过度步行。",
    facts: [
      { label: "可用时间", value: "周六 13:00—18:00" },
      { label: "预算", value: "CNY 2,000 以内" },
      { label: "兴趣", value: "海派建筑、非遗手作、本地甜品" },
      { label: "约束", value: "儿童同行 · 单段步行不超过 25 分钟" },
    ],
    checkpoints: ["确认历史建筑导览与手作体验可约时段", "准备雨天室内备选", "筛选儿童友好餐厅", "核对酒店往返车辆"],
    sources: ["宾客住前消息（Demo）", "本酒店礼宾体验清单（Demo）", "第三方开放信息待核验"],
    materials: [
      { id: "shanghai-itinerary", kind: "itinerary", title: "海派文化半日行程", description: "含时间、交通、停留建议和雨天备选", preview: ["13:30 历史建筑导览 · 亲子讲解 60 分钟", "15:00 海派手作 · 室内体验", "16:30 本地甜品 · 儿童友好", "17:15 短程街区漫步后返店"] },
      { id: "journey-message", kind: "message", title: "宾客行程确认单", description: "可通过宾客消息发送的精简版本", preview: ["已为您设计一条低步行强度的亲子文化路线。", "体验预约和车辆安排确认后，我们会发送最终版本。"] },
    ],
    assistantIntro: "我可以先按“儿童友好、低步行强度、文化体验”生成一版路线，再把预约、天气和交通不确定项单独列出。",
    quickPrompts: ["生成半日行程", "增加雨天备选", "推荐适合儿童的午餐"],
  },
  {
    id: "transfer-miller",
    title: "David Miller 浦东机场接机",
    subtitle: "Platinum Elite · 航班提前 35 分钟",
    type: "接送机",
    priority: "高",
    status: "待确认",
    due: "今天 13:30 前",
    skillId: "transfer-coordinator",
    customerId: "guest-miller",
    hotel: "上海示范酒店",
    owner: "礼宾部 · 王哲",
    brief: "航班最新预计 18:10 到达，宾客携带两件大型行李；需更新司机、接机牌和宾客确认消息。",
    facts: [
      { label: "航班", value: "UA857 · PVG T2" },
      { label: "到达", value: "预计 18:10 · 提前 35 分钟" },
      { label: "车辆", value: "商务车 · 2 件大型行李" },
      { label: "语言", value: "英语" },
    ],
    checkpoints: ["通知司机调整出发时间", "更新英文接机牌", "发送新的会合点与紧急联系人", "航班落地后触发 15 分钟跟进"],
    sources: ["航班动态（Demo）", "礼宾用车单（Demo）", "PMS 宾客资料（Demo）"],
    materials: [
      { id: "driver-brief", kind: "brief", title: "司机任务简报", description: "包含新到达时间、会合点和行李信息", preview: ["航班 UA857 · 浦东 T2 · 预计 18:10", "接机牌：DAVID MILLER / HOTEL", "商务车 · 预留两件大型行李空间"] },
      { id: "transfer-message", kind: "message", title: "英文确认消息", description: "向宾客确认新的接机安排", preview: ["We have updated your airport pickup based on the latest arrival time.", "Your driver will meet you at the designated arrival hall meeting point."] },
    ],
    assistantIntro: "航班时间发生变化。我会把时间差异同步到司机简报和宾客消息，并保留航班落地后的人工确认节点。",
    quickPrompts: ["生成司机简报", "写一封英文确认消息", "列出航班延误预案"],
  },
  {
    id: "shift-handover",
    title: "当值重点交接确认",
    subtitle: "前厅 · 客房 · 餐饮 · 礼宾",
    type: "值班交接",
    priority: "普通",
    status: "待确认",
    due: "今天 13:30 前",
    skillId: "operations-brief",
    hotel: "上海示范酒店",
    owner: "当值经理 · 林嘉怡",
    brief: "汇总夜班未闭环事项、今日重要抵店和跨部门风险，确认责任人与下一次更新时间，为下午班准备清晰交接。",
    facts: [
      { label: "重要抵店", value: "3 位高等级会员" },
      { label: "未闭环", value: "3 项跨部门待办" },
      { label: "服务异常", value: "1 项需下午回访" },
      { label: "当日活动", value: "2 场宴会 · 1 场团队入住" },
    ],
    checkpoints: ["逐项确认夜班遗留事项的责任人", "核对重要抵店房间准备状态", "标记服务补救回访时间", "确认下一班需继续跟进的事项"],
    sources: ["夜班交接记录（Demo）", "PMS 今日抵离（Demo）", "服务工单（Demo）", "宴会活动单（Demo）"],
    materials: [
      { id: "shift-summary", kind: "brief", title: "当值交接摘要", description: "按风险和截止时间整理的交接重点", preview: ["12:00 前完成陈女士抵店准备复核", "13:30 前确认夜班 3 项遗留事项责任人", "15:00 前完成佐藤女士换房后回访"] },
      { id: "manager-actions", kind: "checklist", title: "当值经理行动清单", description: "责任部门、负责人和下一次更新时间", preview: ["前厅：确认房型与会员礼遇", "客房：回复安静房与儿童用品状态", "宾客关系：完成服务补救回访", "礼宾：复核接机与半日游安排"] },
    ],
    assistantIntro: "我已按风险、截止时间和责任部门汇总本班重点。建议先确认未闭环事项的责任人，再生成交接摘要。",
    quickPrompts: ["生成交接摘要", "列出未确认责任人", "按截止时间排序"],
  },
  {
    id: "recovery-sato",
    title: "佐藤美咲女士换房后回访",
    subtitle: "Gold Elite · 夜班已完成换房",
    type: "服务补救",
    priority: "高",
    status: "待确认",
    due: "今天 15:00 前",
    skillId: "service-recovery",
    customerId: "guest-sato",
    hotel: "上海示范酒店",
    owner: "宾客关系 · 孙悦",
    brief: "宾客昨晚反馈相邻房间噪音，夜班已致歉并协助换至安静房；下午需回访休息情况并确认服务补救是否闭环。",
    facts: [
      { label: "发生时间", value: "昨晚 23:40" },
      { label: "当前处理", value: "已致歉 · 已换房" },
      { label: "沟通语言", value: "日语优先 · 英语可用" },
      { label: "退房", value: "明天 12:00" },
    ],
    checkpoints: ["确认宾客换房后的休息情况", "准备日语回访话术", "核对夜班承诺是否完成", "额外补救需当值经理授权"],
    sources: ["夜班服务记录（Demo）", "宾客投诉升级矩阵 v3.0", "PMS 房态（Demo）"],
    materials: [
      { id: "recovery-brief", kind: "brief", title: "服务补救回访简报", description: "夜班处理、宾客反馈与待确认事项", preview: ["确认换房后的休息情况", "复核夜班承诺是否全部完成", "如宾客仍不满意，再提交补救方案审批"] },
      { id: "japanese-message", kind: "message", title: "日语回访草稿", description: "供宾客关系经理审阅后发送", preview: ["昨晩は騒音によりご不快な思いをおかけし、誠に申し訳ございません。", "お部屋を移られた後、ゆっくりお休みいただけましたでしょうか。"] },
    ],
    assistantIntro: "夜班已完成换房。当前重点是核对承诺、回访休息情况并判断是否需要进一步补救；任何赔付或费用减免仍保留人工审批。",
    quickPrompts: ["生成回访步骤", "起草日语回访消息", "判断是否需要继续升级"],
  },
];

export const customerProfiles: CustomerProfile[] = [
  {
    id: "guest-chen",
    name: "陈婉宁",
    englishName: "Wanning Chen",
    initials: "陈",
    tier: "Diamond Elite",
    tierLabel: "钻石精英会员",
    hotel: "上海示范酒店",
    arrival: "2026年8月14日",
    departure: "2026年8月17日",
    eta: "14:30",
    stay: "第 18 次入住 · 本酒店第 4 次",
    room: "豪华园景房 · 待确认升级",
    party: "2 位成人 · 1 名儿童",
    source: "PMS + 酒店会员体系（Demo）",
    preferences: [
      { label: "房间", value: "高楼层、远离电梯、荞麦枕" },
      { label: "餐饮", value: "无坚果；偏好清淡早餐" },
      { label: "沟通", value: "中文；宾客消息优先" },
      { label: "兴趣", value: "艺术展、海派建筑、精品茶" },
    ],
    requests: ["结婚十周年纪念布置", "儿童洗护与加床围栏", "纪念日晚餐餐厅确认"],
    serviceNotes: ["欢迎礼遇待到店选择；提前准备选项说明", "房型升级、早餐及延迟退房均需按品牌规则与可用性复核", "过敏信息仅向客房与餐饮履约人员展示"],
    journey: [
      { time: "10:20", title: "资料已汇总", detail: "会员、偏好与订单信息完成匹配", done: true },
      { time: "12:00", title: "跨部门确认", detail: "前厅、客房、餐饮完成准备回执" },
      { time: "14:15", title: "抵店前复核", detail: "房间、欢迎卡与迎接人员最后确认" },
      { time: "14:30", title: "预计抵店", detail: "大堂经理与宾客关系专员迎接" },
    ],
    relatedBusinessId: "arrival-chen",
  },
  {
    id: "guest-li",
    name: "李明哲",
    englishName: "Mingzhe Li",
    initials: "李",
    tier: "Diamond Elite",
    tierLabel: "钻石精英会员",
    hotel: "上海示范酒店",
    arrival: "2026年8月14日",
    departure: "2026年8月17日",
    eta: "16:10",
    stay: "第 26 次入住 · 本酒店第 2 次",
    room: "行政园景房",
    party: "2 位成人 · 1 名儿童",
    source: "PMS + 礼宾需求（Demo）",
    preferences: [
      { label: "房间", value: "无烟、高楼层、儿童用品" },
      { label: "餐饮", value: "偏好本帮菜；儿童不食辣" },
      { label: "沟通", value: "中文；电话确认重要安排" },
      { label: "兴趣", value: "海派建筑、手作、本地甜品" },
    ],
    requests: ["海派文化亲子半日游", "低步行强度", "准备雨天室内方案"],
    serviceNotes: ["礼宾路线需再次核实开放时间和预约政策", "第三方交通与体验项目由宾客确认后预订"],
    journey: [
      { time: "昨天", title: "收到定制游需求", detail: "宾客通过住前消息补充儿童年龄", done: true },
      { time: "今天 16:00", title: "发送行程初稿", detail: "附预约项和雨天备选" },
      { time: "今天 20:00", title: "确认最终路线", detail: "宾客确认后同步车辆与礼宾接待" },
    ],
    relatedBusinessId: "journey-li",
  },
  {
    id: "guest-miller",
    name: "David Miller",
    englishName: "David Miller",
    initials: "DM",
    tier: "Platinum Elite",
    tierLabel: "白金精英会员",
    hotel: "上海示范酒店",
    arrival: "2026年8月14日",
    departure: "2026年8月16日",
    eta: "18:10",
    stay: "第 11 次入住 · 首次入住本酒店",
    room: "豪华园景房",
    party: "1 位成人",
    source: "PMS + 礼宾用车单（Demo）",
    preferences: [
      { label: "房间", value: "无烟、远离电梯" },
      { label: "交通", value: "商务车；偏好英文司机" },
      { label: "沟通", value: "英语；短信优先" },
      { label: "餐饮", value: "素食早餐选项" },
    ],
    requests: ["浦东机场接机", "快速入住", "次日 07:00 早餐"],
    serviceNotes: ["航班提前 35 分钟，需要立即同步司机", "首次入住本酒店，抵店时说明设施动线"],
    journey: [
      { time: "09:20", title: "航班动态更新", detail: "预计到达调整为 18:10", done: true },
      { time: "13:30", title: "司机确认", detail: "车辆与接机牌完成复核" },
      { time: "18:10", title: "预计落地", detail: "落地后 15 分钟内确认会合" },
    ],
    relatedBusinessId: "transfer-miller",
  },
  {
    id: "guest-sato",
    name: "佐藤美咲",
    englishName: "Misaki Sato",
    initials: "佐",
    tier: "Gold Elite",
    tierLabel: "金卡精英会员",
    hotel: "上海示范酒店",
    arrival: "2026年8月12日",
    departure: "2026年8月15日",
    eta: "已入住",
    stay: "第 7 次入住 · 本酒店第 3 次",
    room: "行政大床房 · 已换至安静侧",
    party: "1 位成人",
    source: "PMS + 服务记录（Demo）",
    preferences: [
      { label: "房间", value: "安静楼层、羽绒枕" },
      { label: "餐饮", value: "日式早餐、无乳糖牛奶" },
      { label: "沟通", value: "日语优先；英语可用" },
      { label: "兴趣", value: "当代艺术、咖啡" },
    ],
    requests: ["换房后休息情况回访", "确认夜班服务承诺已完成"],
    serviceNotes: ["下午回访前先检查夜班处理记录", "额外补救需在岗位授权范围内"],
    journey: [
      { time: "昨晚 23:40", title: "收到噪音反馈", detail: "夜班已致歉并完成换房", done: true },
      { time: "今天 15:00", title: "宾客关系回访", detail: "确认休息情况与夜班承诺" },
      { time: "今天 15:30", title: "服务补救闭环", detail: "如仍需补救，提交当值经理审批" },
    ],
    relatedBusinessId: "recovery-sato",
  },
];

export const membershipTiers = [
  { name: "Club", label: "会员" },
  { name: "Silver Elite", label: "银卡精英" },
  { name: "Gold Elite", label: "金卡精英" },
  { name: "Platinum Elite", label: "白金精英" },
  { name: "Diamond Elite", label: "钻石精英" },
] as const;

export function getBusinessSkill(skillId: string) {
  return businessSkills.find((skill) => skill.id === skillId) ?? businessSkills[0];
}

export function getCustomer(customerId?: string) {
  return customerProfiles.find((customer) => customer.id === customerId);
}

export function buildBusinessPrompt(item: BusinessWorkItem, userMessage: string, generatedMaterialTitles: string[]) {
  const skill = getBusinessSkill(item.skillId);
  const customer = getCustomer(item.customerId);
  return [
    "你是上海示范酒店当值经理的业务协作助手，协助协调前厅、客房、餐饮、礼宾与宾客关系团队。本次为合成 Demo，不涉及真实宾客或经营数据。",
    `当前启用技能：${skill.name}`,
    `技能目标：${skill.summary}`,
    `业务：${item.title}`,
    `业务摘要：${item.brief}`,
    `酒店：${item.hotel}`,
    `负责人：${item.owner}`,
    customer ? `宾客：${customer.name}；等级：${customer.tier}；偏好：${customer.preferences.map((preference) => `${preference.label}=${preference.value}`).join("；")}` : "",
    `已知信息：${item.facts.map((fact) => `${fact.label}=${fact.value}`).join("；")}`,
    `必须检查：${item.checkpoints.join("；")}`,
    `依据来源：${item.sources.join("；")}`,
    `已生成资料：${generatedMaterialTitles.length ? generatedMaterialTitles.join("、") : "暂无"}`,
    `约束：${skill.guardrail}`,
    `用户请求：${userMessage}`,
    "请用中文直接回答，先给明确建议，再列出必要的下一步。不要声称已完成尚未确认的操作；涉及权益、房态、价格、开放时间、第三方供应商或赔付时，明确标注人工确认点。不要提及底层模型或技术供应商。",
  ].filter(Boolean).join("\n");
}
