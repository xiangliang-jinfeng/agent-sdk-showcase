export type OpeningStage = "签约" | "设计" | "建造" | "筹备开业" | "开业运营";
export type RiskLevel = "高" | "中" | "低";
export type DeploymentStatus = "未启动" | "方案确认" | "部署中" | "验收中" | "已上线" | "阻塞";

export type ProductModule = {
  id: string;
  shortName: string;
  name: string;
  category: "核心平台" | "宾客体验" | "智慧运营" | "基础设施";
  readiness: number;
  activeHotels: number;
  owner: string;
};

export type HotelProject = {
  id: string;
  innCode: string;
  name: string;
  brand: string;
  city: string;
  region: "华东" | "华南" | "华西" | "华北";
  owner: string;
  hoi: string;
  openingDate: string;
  openingDateLabel: string;
  daysToOpen: number;
  stage: OpeningStage;
  progress: number;
  risk: RiskLevel;
  nextMilestone: string;
  nextMilestoneDate: string;
  completedTasks: number;
  totalTasks: number;
  issue: string;
  updatedAt: string;
  deployments: Record<string, DeploymentStatus>;
};

export type ChecklistItem = {
  id: string;
  phase: OpeningStage;
  title: string;
  owner: string;
  dueOffset: string;
  blocking?: boolean;
  evidence: string;
};

export type DataSource = {
  id: string;
  name: string;
  description: string;
  records: string;
  updatedAt: string;
  cadence: string;
  status: "正常" | "待处理" | "需关注";
  quality: number;
};

export type KnowledgeDocument = {
  id: string;
  title: string;
  owner: string;
  version: string;
  updatedAt: string;
  category: string;
  summary: string;
  sections: string[];
};

export type AgentWorkflow = {
  id: string;
  name: string;
  description: string;
  icon: string;
  tone: "red" | "blue" | "teal" | "amber";
  resources: string[];
  output: string;
  guardrail: string;
  prompt: string;
  lastRun: string;
};

export const productModules: ProductModule[] = [
  { id: "connect", shortName: "Connect", name: "Aurevia Link", category: "核心平台", readiness: 86, activeHotels: 36, owner: "网络与基础设施" },
  { id: "studio", shortName: "Studio", name: "Aurevia Studio", category: "宾客体验", readiness: 74, activeHotels: 31, owner: "宾客技术产品" },
  { id: "pms", shortName: "PMS", name: "Opera Cloud PMS", category: "核心平台", readiness: 91, activeHotels: 38, owner: "酒店系统交付" },
  { id: "ai-operator", shortName: "AI Operator", name: "AI Operator", category: "宾客体验", readiness: 52, activeHotels: 22, owner: "数字化产品" },
  { id: "speaker", shortName: "音箱", name: "Smart Speaker", category: "宾客体验", readiness: 43, activeHotels: 18, owner: "数字化产品" },
  { id: "wecom", shortName: "企微", name: "企业微信管家", category: "宾客体验", readiness: 68, activeHotels: 29, owner: "数字化产品" },
  { id: "laundry", shortName: "洗衣", name: "智慧洗衣", category: "智慧运营", readiness: 59, activeHotels: 25, owner: "酒店运营技术" },
  { id: "rcu", shortName: "RCU", name: "RCU 智能房控", category: "基础设施", readiness: 65, activeHotels: 27, owner: "工程与客房技术" },
  { id: "oms", shortName: "OMS", name: "OMS 运营管理", category: "智慧运营", readiness: 72, activeHotels: 30, owner: "酒店运营技术" },
  { id: "lock", shortName: "门锁", name: "智能门锁", category: "基础设施", readiness: 88, activeHotels: 37, owner: "工程与客房技术" },
  { id: "pbx", shortName: "程控", name: "程控交换系统", category: "基础设施", readiness: 83, activeHotels: 35, owner: "网络与基础设施" },
  { id: "robot", shortName: "机器人", name: "服务机器人", category: "智慧运营", readiness: 47, activeHotels: 20, owner: "酒店运营技术" },
  { id: "tms", shortName: "TMS", name: "TMS 任务管理", category: "智慧运营", readiness: 69, activeHotels: 29, owner: "酒店运营技术" },
];

function deploymentMap(statuses: DeploymentStatus[]) {
  return Object.fromEntries(productModules.map((product, index) => [product.id, statuses[index] ?? "未启动"])) as Record<string, DeploymentStatus>;
}

export const hotelProjects: HotelProject[] = [
  {
    id: "shanghai-lingang",
    innCode: "SHALG",
    name: "上海临港曜境酒店",
    brand: "Aurelia Grand",
    city: "上海",
    region: "华东",
    owner: "陈思远",
    hoi: "赵晨",
    openingDate: "2026-09-18",
    openingDateLabel: "2026年9月18日",
    daysToOpen: 35,
    stage: "筹备开业",
    progress: 76,
    risk: "高",
    nextMilestone: "PMS 模拟切换与接口联调",
    nextMilestoneDate: "8月19日",
    completedTasks: 14,
    totalTasks: 18,
    issue: "PMS 与门锁接口联调晚于基线 4 天",
    updatedAt: "今天 09:42",
    deployments: deploymentMap(["已上线", "验收中", "部署中", "方案确认", "部署中", "验收中", "已上线", "部署中", "验收中", "阻塞", "已上线", "方案确认", "部署中"]),
  },
  {
    id: "chongqing-veya",
    innCode: "CKGJB",
    name: "重庆江北 Veya 酒店",
    brand: "Veya",
    city: "重庆",
    region: "华西",
    owner: "唐可欣",
    hoi: "何俊",
    openingDate: "2026-08-28",
    openingDateLabel: "2026年8月28日",
    daysToOpen: 14,
    stage: "筹备开业",
    progress: 91,
    risk: "高",
    nextMilestone: "开业就绪联合验收",
    nextMilestoneDate: "8月17日",
    completedTasks: 15,
    totalTasks: 18,
    issue: "Aurevia Studio 终端仍有 18 间客房未验收",
    updatedAt: "今天 08:56",
    deployments: deploymentMap(["已上线", "阻塞", "已上线", "验收中", "已上线", "已上线", "验收中", "已上线", "已上线", "已上线", "已上线", "验收中", "已上线"]),
  },
  {
    id: "hangzhou-canvas",
    innCode: "HGHGC",
    name: "杭州运河绘庭酒店",
    brand: "Canvas House",
    city: "杭州",
    region: "华东",
    owner: "陆雯",
    hoi: "沈青",
    openingDate: "2026-09-05",
    openingDateLabel: "2026年9月5日",
    daysToOpen: 22,
    stage: "筹备开业",
    progress: 84,
    risk: "中",
    nextMilestone: "用户培训与切换演练",
    nextMilestoneDate: "8月21日",
    completedTasks: 14,
    totalTasks: 18,
    issue: "两项用户培训需补充夜班场次",
    updatedAt: "昨天 18:20",
    deployments: deploymentMap(["已上线", "已上线", "验收中", "部署中", "验收中", "已上线", "已上线", "已上线", "部署中", "已上线", "已上线", "部署中", "验收中"]),
  },
  {
    id: "xian-waypoint",
    innCode: "SIAHT",
    name: "西安高新捷程酒店",
    brand: "Waypoint Express",
    city: "西安",
    region: "华西",
    owner: "高睿",
    hoi: "姚毅",
    openingDate: "2026-09-26",
    openingDateLabel: "2026年9月26日",
    daysToOpen: 43,
    stage: "筹备开业",
    progress: 79,
    risk: "低",
    nextMilestone: "酒店产品清单确认",
    nextMilestoneDate: "8月22日",
    completedTasks: 13,
    totalTasks: 18,
    issue: "按计划推进，等待业主确认机器人采购范围",
    updatedAt: "昨天 16:44",
    deployments: deploymentMap(["已上线", "部署中", "已上线", "方案确认", "未启动", "部署中", "方案确认", "已上线", "部署中", "已上线", "已上线", "方案确认", "部署中"]),
  },
  {
    id: "shenzhen-ember",
    innCode: "SZXPQ",
    name: "深圳前海栖焰酒店",
    brand: "Maison Ember",
    city: "深圳",
    region: "华南",
    owner: "许清扬",
    hoi: "罗晗",
    openingDate: "2026-10-30",
    openingDateLabel: "2026年10月30日",
    daysToOpen: 77,
    stage: "建造",
    progress: 62,
    risk: "中",
    nextMilestone: "弱电机房与网络环境验收",
    nextMilestoneDate: "8月26日",
    completedTasks: 10,
    totalTasks: 18,
    issue: "网络机房交付存在 5 天浮动风险",
    updatedAt: "8月13日 15:18",
    deployments: deploymentMap(["部署中", "方案确认", "方案确认", "方案确认", "方案确认", "部署中", "方案确认", "部署中", "方案确认", "部署中", "部署中", "未启动", "方案确认"]),
  },
  {
    id: "chengdu-summit",
    innCode: "CTUTF",
    name: "成都天府峰会酒店",
    brand: "Summit Plaza",
    city: "成都",
    region: "华西",
    owner: "魏子涵",
    hoi: "林雪",
    openingDate: "2026-11-21",
    openingDateLabel: "2026年11月21日",
    daysToOpen: 99,
    stage: "建造",
    progress: 54,
    risk: "低",
    nextMilestone: "产品方案冻结",
    nextMilestoneDate: "9月2日",
    completedTasks: 9,
    totalTasks: 18,
    issue: "按计划推进，三项产品等待报价确认",
    updatedAt: "8月13日 11:05",
    deployments: deploymentMap(["方案确认", "方案确认", "方案确认", "未启动", "未启动", "方案确认", "未启动", "部署中", "方案确认", "方案确认", "方案确认", "未启动", "方案确认"]),
  },
  {
    id: "suzhou-vitae",
    innCode: "SZVJL",
    name: "苏州金鸡湖悦动酒店",
    brand: "VITAE Hotels",
    city: "苏州",
    region: "华东",
    owner: "杜明月",
    hoi: "季航",
    openingDate: "2026-12-12",
    openingDateLabel: "2026年12月12日",
    daysToOpen: 120,
    stage: "设计",
    progress: 38,
    risk: "中",
    nextMilestone: "技术设计评审",
    nextMilestoneDate: "8月29日",
    completedTasks: 6,
    totalTasks: 18,
    issue: "RCU 点位设计需品牌与业主再次确认",
    updatedAt: "8月12日 17:32",
    deployments: deploymentMap(["方案确认", "方案确认", "未启动", "方案确认", "方案确认", "方案确认", "未启动", "阻塞", "未启动", "方案确认", "方案确认", "未启动", "未启动"]),
  },
  {
    id: "guangzhou-jade",
    innCode: "CANBY",
    name: "广州白云玉庭酒店",
    brand: "JADE PAVILION",
    city: "广州",
    region: "华南",
    owner: "方屿",
    hoi: "周屹",
    openingDate: "2027-01-16",
    openingDateLabel: "2027年1月16日",
    daysToOpen: 155,
    stage: "设计",
    progress: 27,
    risk: "低",
    nextMilestone: "网络与系统蓝图确认",
    nextMilestoneDate: "9月8日",
    completedTasks: 5,
    totalTasks: 18,
    issue: "项目处于设计阶段，暂无阻塞项",
    updatedAt: "8月12日 14:10",
    deployments: deploymentMap(["方案确认", "未启动", "方案确认", "未启动", "未启动", "未启动", "未启动", "方案确认", "未启动", "方案确认", "方案确认", "未启动", "未启动"]),
  },
];

export const openingStageSummary: { stage: OpeningStage; count: number; delayed: number }[] = [
  { stage: "签约", count: 4, delayed: 0 },
  { stage: "设计", count: 8, delayed: 1 },
  { stage: "建造", count: 11, delayed: 3 },
  { stage: "筹备开业", count: 16, delayed: 5 },
  { stage: "开业运营", count: 3, delayed: 0 },
];

export const checklistItems: ChecklistItem[] = [
  { id: "pipeline-record", phase: "签约", title: "Pipeline 酒店基础信息已确认", owner: "项目经理", dueOffset: "T-180", evidence: "Pipeline 记录" },
  { id: "owner-contact", phase: "签约", title: "业主、HOI 与核心联系人已建档", owner: "项目经理", dueOffset: "T-180", evidence: "联系人清单" },
  { id: "opening-date", phase: "签约", title: "目标开业日与关键基线已批准", owner: "区域负责人", dueOffset: "T-170", blocking: true, evidence: "批准邮件" },
  { id: "network-design", phase: "设计", title: "网络与系统架构设计完成评审", owner: "IT 交付", dueOffset: "T-150", blocking: true, evidence: "设计评审纪要" },
  { id: "room-control", phase: "设计", title: "客房技术与 RCU 点位完成确认", owner: "工程 / IT", dueOffset: "T-140", evidence: "点位图" },
  { id: "product-scope", phase: "设计", title: "13 类技术产品部署范围冻结", owner: "产品负责人", dueOffset: "T-135", blocking: true, evidence: "产品清单" },
  { id: "cabling", phase: "建造", title: "弱电与网络环境完成阶段验收", owner: "工程 / IT", dueOffset: "T-90", blocking: true, evidence: "验收记录" },
  { id: "pms-config", phase: "建造", title: "PMS 配置、接口与主数据准备完成", owner: "PMS 团队", dueOffset: "T-60", blocking: true, evidence: "配置清单" },
  { id: "connect-deploy", phase: "建造", title: "Aurevia Link 部署并通过性能测试", owner: "网络团队", dueOffset: "T-55", evidence: "性能报告" },
  { id: "interfaces", phase: "建造", title: "门锁、程控、支付等接口联调", owner: "系统交付", dueOffset: "T-45", blocking: true, evidence: "联调报告" },
  { id: "training", phase: "筹备开业", title: "关键用户培训与夜班补训完成", owner: "酒店 IT", dueOffset: "T-30", evidence: "签到与测验" },
  { id: "migration", phase: "筹备开业", title: "PMS 迁移数据完成两轮校验", owner: "PMS 团队", dueOffset: "T-21", blocking: true, evidence: "迁移校验表" },
  { id: "security", phase: "筹备开业", title: "账号、权限与信息安全检查完成", owner: "酒店 IT", dueOffset: "T-14", evidence: "权限复核表" },
  { id: "drill", phase: "筹备开业", title: "开业切换演练与回退方案通过", owner: "项目经理", dueOffset: "T-10", blocking: true, evidence: "演练报告" },
  { id: "readiness", phase: "筹备开业", title: "开业就绪联合验收完成", owner: "跨部门", dueOffset: "T-7", blocking: true, evidence: "就绪签字单" },
  { id: "cutover", phase: "开业运营", title: "正式切换与首日运营保障", owner: "War Room", dueOffset: "T-0", blocking: true, evidence: "切换日志" },
  { id: "handover", phase: "开业运营", title: "项目资料移交酒店运营团队", owner: "项目经理", dueOffset: "T+7", evidence: "移交清单" },
  { id: "review", phase: "开业运营", title: "30 天复盘与遗留问题关闭", owner: "区域负责人", dueOffset: "T+30", evidence: "复盘报告" },
];

export const completedChecklistByProject: Record<string, string[]> = {
  "shanghai-lingang": checklistItems.slice(0, 14).map((item) => item.id),
  "chongqing-veya": checklistItems.slice(0, 15).map((item) => item.id),
  "hangzhou-canvas": checklistItems.slice(0, 14).map((item) => item.id),
  "xian-waypoint": checklistItems.slice(0, 12).map((item) => item.id).concat(["security"]),
  "shenzhen-ember": checklistItems.slice(0, 10).map((item) => item.id),
  "chengdu-summit": checklistItems.slice(0, 9).map((item) => item.id),
  "suzhou-vitae": checklistItems.slice(0, 6).map((item) => item.id),
  "guangzhou-jade": checklistItems.slice(0, 5).map((item) => item.id),
};

export const dataSources: DataSource[] = [
  { id: "pipeline", name: "Leo Pipeline", description: "酒店基础信息、开业日、HOI 与团队联系人", records: "468 家酒店", updatedAt: "今天 08:30", cadence: "每月导入 + 按需更新", status: "正常", quality: 96 },
  { id: "tracking", name: "Opening Tracking", description: "开业阶段、里程碑、风险与 66 维跟踪字段", records: "30,888 条字段", updatedAt: "今天 09:42", cadence: "每日同步", status: "需关注", quality: 91 },
  { id: "products", name: "Hotel Product Library", description: "13 类技术产品主数据与单酒店部署状态", records: "5,486 条部署记录", updatedAt: "今天 09:15", cadence: "实时更新", status: "正常", quality: 94 },
  { id: "migration", name: "Migration Projects", description: "PMS 迁移批次、校验结果与短期项目", records: "76 个项目", updatedAt: "昨天 18:10", cadence: "按项目更新", status: "待处理", quality: 88 },
  { id: "knowledge", name: "Opening Knowledge", description: "品牌标准、操作手册、检查模板与复盘资料", records: "126 份文档", updatedAt: "8月12日 16:20", cadence: "版本发布时", status: "正常", quality: 97 },
];

export const knowledgeDocuments: KnowledgeDocument[] = [
  {
    id: "opening-playbook",
    title: "新酒店开业 IT 交付手册",
    owner: "大中华区新开业团队",
    version: "v6.2",
    updatedAt: "2026-07-30",
    category: "开业标准",
    summary: "定义从签约到开业运营的阶段门、交付物、角色与升级路径。",
    sections: ["五阶段门与关键交付物", "T-90 / T-60 / T-30 / T-7 检查点", "红色风险升级与人工确认要求"],
  },
  {
    id: "pms-cutover",
    title: "PMS 迁移与开业切换 Runbook",
    owner: "酒店系统交付团队",
    version: "v4.8",
    updatedAt: "2026-08-05",
    category: "系统交付",
    summary: "覆盖数据迁移、接口联调、模拟切换、正式切换和回退方案。",
    sections: ["两轮迁移校验", "接口联调验收条件", "War Room 角色与回退触发条件"],
  },
  {
    id: "product-standard",
    title: "酒店技术产品部署标准",
    owner: "数字化产品团队",
    version: "2026.Q3",
    updatedAt: "2026-07-18",
    category: "产品标准",
    summary: "说明 13 类产品的适用品牌、必选条件、依赖项和验收口径。",
    sections: ["品牌与产品适配矩阵", "部署依赖与前置条件", "上线验收与证据要求"],
  },
  {
    id: "readiness-scorecard",
    title: "Opening Readiness Scorecard 指引",
    owner: "开业项目管理办公室",
    version: "v3.1",
    updatedAt: "2026-08-01",
    category: "检查清单",
    summary: "规定就绪度计分、阻塞项判定以及开业前联合验收流程。",
    sections: ["阻塞项必须 100% 关闭", "风险豁免需区域负责人批准", "验收证据与审计留痕"],
  },
];

export const agentWorkflows: AgentWorkflow[] = [
  {
    id: "risk-review",
    name: "开业风险巡检",
    description: "按开业日、阶段基线、阻塞任务与产品依赖，找出需要本周介入的酒店。",
    icon: "01",
    tone: "red",
    resources: ["Pipeline", "Tracking", "Checklist", "Knowledge"],
    output: "风险酒店清单 + 责任人 + 建议时限",
    guardrail: "Agent 只给风险判断和行动建议；开业日、风险等级及豁免由项目负责人确认。",
    prompt: "运行开业风险巡检：结合开业日期、阶段进度、阻塞项和技术产品依赖，列出本周最需要介入的酒店，并给出责任人和建议时限。",
    lastRun: "今天 09:45",
  },
  {
    id: "product-gap",
    name: "产品部署缺口检查",
    description: "对照品牌适配标准与 13 类产品状态，识别缺项、依赖冲突和晚于基线的部署。",
    icon: "02",
    tone: "blue",
    resources: ["Product Library", "Tracking", "Knowledge"],
    output: "部署缺口 + 前置依赖 + 升级建议",
    guardrail: "产品范围和采购承诺必须由产品负责人及业主方确认。",
    prompt: "检查当前项目的 13 类技术产品部署缺口，指出阻塞项、前置依赖、目标日期和需要谁确认。",
    lastRun: "昨天 17:20",
  },
  {
    id: "weekly-brief",
    name: "项目周报生成",
    description: "汇总项目进展、里程碑变化、产品上线情况和下周行动，形成可审阅周报。",
    icon: "03",
    tone: "teal",
    resources: ["Pipeline", "Tracking", "Product Library"],
    output: "管理层摘要 + 项目明细 + 下周行动",
    guardrail: "对外发送前由项目经理审阅；Agent 不会自动发送邮件或改变项目状态。",
    prompt: "为当前开业项目生成本周周报：先给管理层摘要，再列完成事项、风险变化、下周行动和待决策事项。",
    lastRun: "8月8日 16:30",
  },
  {
    id: "data-quality",
    name: "数据质量复核",
    description: "检查 Pipeline、Tracking 与产品库之间的空值、冲突和过期记录。",
    icon: "04",
    tone: "amber",
    resources: ["Pipeline", "Tracking", "Product Library", "Migration"],
    output: "质量问题清单 + 建议修复顺序",
    guardrail: "修复动作须由数据责任人确认后执行，保留原始导入和审计记录。",
    prompt: "运行数据质量复核：检查酒店主数据、开业日期、负责人、产品状态和迁移记录之间的冲突，并按影响排序。",
    lastRun: "8月12日 14:00",
  },
];

export const recentActivity = [
  { time: "09:42", title: "上海临港曜境酒店更新里程碑", detail: "PMS 模拟切换调整至 8月19日", tone: "red" },
  { time: "09:15", title: "产品库完成自动同步", detail: "更新 42 家在建酒店的 168 条状态", tone: "green" },
  { time: "08:56", title: "重庆江北 Veya 提交验收记录", detail: "Studio 剩余 18 间客房待复核", tone: "amber" },
  { time: "昨天", title: "Agent 完成风险巡检", detail: "识别 5 个需本周介入的项目", tone: "blue" },
];

export function getProject(projectId?: string) {
  return hotelProjects.find((project) => project.id === projectId) ?? hotelProjects[0];
}

export function getProduct(productId?: string) {
  return productModules.find((product) => product.id === productId) ?? productModules[0];
}

export function getChecklistCompletion(projectId: string) {
  const completed = completedChecklistByProject[projectId]?.length ?? 0;
  return Math.round((completed / checklistItems.length) * 100);
}
