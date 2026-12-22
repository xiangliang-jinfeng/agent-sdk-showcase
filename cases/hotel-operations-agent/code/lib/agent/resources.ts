import {
  businessSkills,
  businessWorkItems,
  customerProfiles,
  getBusinessSkill,
  type BusinessWorkItem,
  type CustomerProfile,
} from "../demo-business";
import {
  demoKnowledgeDocuments,
  retrieveKnowledgeDocuments,
} from "../demo-knowledge";

export type AgentView = "home" | "work" | "agent" | "customers" | "resources";

export type AgentResourceSummary = {
  id: string;
  name: string;
  shortName: string;
  icon: string;
  description: string;
  recordCount: number;
  status: "connected";
  demo: true;
};

export type AgentWorkflowStep = {
  id: string;
  label: string;
  detail: string;
  status: "done" | "running" | "pending";
};

export type AgentAction = {
  id: string;
  label: string;
  prompt: string;
};

type AgentResourceResult = {
  summary: AgentResourceSummary;
  context: string;
};

type AgentResourceInput = {
  question: string;
  activeView: AgentView;
  activeBusiness?: BusinessWorkItem;
};

type AgentResourceAdapter = {
  id: AgentResourceSummary["id"];
  shouldUse: (input: AgentResourceInput) => boolean;
  read: (input: AgentResourceInput) => AgentResourceResult;
};

const resourceDefinitions = {
  operations: {
    id: "hotel-operations",
    name: "酒店业务队列",
    shortName: "业务工单",
    icon: "业",
    description: "当值待办、责任部门、截止时间与交付物",
    recordCount: businessWorkItems.length,
    status: "connected",
    demo: true,
  },
  guests: {
    id: "pms-guests",
    name: "PMS 宾客档案",
    shortName: "PMS 宾客",
    icon: "宾",
    description: "抵离店、会员等级、服务偏好与旅程记录",
    recordCount: customerProfiles.length,
    status: "connected",
    demo: true,
  },
  knowledge: {
    id: "hotel-knowledge",
    name: "酒店运营知识库",
    shortName: "运营知识",
    icon: "知",
    description: "已授权 SOP、品牌指引与安全规范",
    recordCount: demoKnowledgeDocuments.length,
    status: "connected",
    demo: true,
  },
  skills: {
    id: "agent-skills",
    name: "Agent 技能库",
    shortName: "Agent 技能",
    icon: "技",
    description: "抵店、礼宾、服务补救与交接工作流",
    recordCount: businessSkills.length,
    status: "connected",
    demo: true,
  },
} satisfies Record<string, AgentResourceSummary>;

export function getAgentResourceCatalog(): AgentResourceSummary[] {
  return Object.values(resourceDefinitions);
}

const resourceAdapters: AgentResourceAdapter[] = [
  {
    id: resourceDefinitions.operations.id,
    shouldUse: () => true,
    read: readOperations,
  },
  {
    id: resourceDefinitions.guests.id,
    shouldUse: ({ question, activeView, activeBusiness }) => Boolean(
      activeBusiness?.customerId
      || activeView === "customers"
      || /宾客|客人|会员|抵店|到店|入住|退房|房间|偏好|接机|行程|投诉|回访|陈婉宁|David|Miller|佐藤|李昊/.test(question),
    ),
    read: readGuests,
  },
  {
    id: resourceDefinitions.knowledge.id,
    shouldUse: ({ question, activeView, activeBusiness }) => Boolean(
      activeView === "resources"
      || activeBusiness
      || /SOP|规范|政策|指引|标准|风险|权限|隐私|安全|过敏|礼遇|补偿|升级|第三方|用车|交接/.test(question),
    ),
    read: readKnowledge,
  },
  {
    id: resourceDefinitions.skills.id,
    shouldUse: () => true,
    read: readSkills,
  },
];

export function prepareAgentContext(input: {
  question: string;
  activeView?: AgentView;
  businessId?: string;
}) {
  const question = input.question.trim();
  const activeView = input.activeView ?? "home";
  const activeBusiness = input.businessId
    ? businessWorkItems.find((item) => item.id === input.businessId)
    : undefined;
  const resourceInput: AgentResourceInput = { question, activeView, activeBusiness };
  const results = resourceAdapters
    .filter((adapter) => adapter.shouldUse(resourceInput))
    .map((adapter) => adapter.read(resourceInput));
  const resources = results.map((result) => result.summary);
  const workflow: AgentWorkflowStep[] = [
    {
      id: "understand",
      label: "识别任务",
      detail: activeBusiness ? `锁定「${activeBusiness.title}」` : `结合${viewLabel(activeView)}判断意图`,
      status: "done",
    },
    {
      id: "retrieve",
      label: "调用数据资源",
      detail: resources.map((resource) => resource.shortName).join("、"),
      status: "done",
    },
    {
      id: "compose",
      label: "生成行动建议",
      detail: "对外发送与业务写入保留人工确认",
      status: "running",
    },
  ];

  return {
    resources,
    workflow,
    actions: suggestedActions(activeView, activeBusiness),
    contextText: [
      "以下内容由宿主服务的数据资源适配器按当前问题实时读取，并作为本次 Agent SDK 任务的受控上下文。所有记录均为产品演示用合成数据，不代表任何真实酒店集团、系统或宾客。",
      ...results.map((result) => `【数据资源：${result.summary.name}】\n${result.context}`),
      "请综合这些数据回答，并明确区分：已确认事实、Agent 建议、需要人工确认的动作。不得声称已发送消息、修改 PMS、完成预订或关闭工单。",
    ].join("\n\n"),
  };
}

function readOperations({ question, activeBusiness }: AgentResourceInput): AgentResourceResult {
  const matched = activeBusiness
    ? [activeBusiness]
    : rankBusinesses(question).slice(0, /今天|全部|优先|先做|待办|风险/.test(question) ? 5 : 3);
  return {
    summary: { ...resourceDefinitions.operations, recordCount: matched.length },
    context: matched.map(formatBusiness).join("\n\n"),
  };
}

function readGuests({ question, activeBusiness, activeView }: AgentResourceInput): AgentResourceResult {
  const businessCustomer = activeBusiness?.customerId
    ? customerProfiles.find((customer) => customer.id === activeBusiness.customerId)
    : undefined;
  const namedCustomers = customerProfiles.filter((customer) => {
    const searchText = `${customer.name} ${customer.englishName}`.toLocaleLowerCase("zh-CN");
    return searchText.split(/\s+/).some((term) => term.length > 1 && question.toLocaleLowerCase("zh-CN").includes(term));
  });
  const guests = uniqueCustomers([
    ...(businessCustomer ? [businessCustomer] : []),
    ...namedCustomers,
    ...((activeView === "customers" || /宾客|会员|抵店|入住|偏好/.test(question)) ? customerProfiles : []),
  ]).slice(0, 4);
  return {
    summary: { ...resourceDefinitions.guests, recordCount: guests.length },
    context: guests.map((customer) => [
      `${customer.name}（${customer.tier}）`,
      `入住：${customer.arrival} 至 ${customer.departure}；状态/预计抵店：${customer.eta}`,
      `本次需求：${customer.requests.join("；")}`,
      `已知偏好：${customer.preferences.map((preference) => `${preference.label}=${preference.value}`).join("；")}`,
      `服务提醒：${customer.serviceNotes.join("；")}`,
    ].join("\n")).join("\n\n"),
  };
}

function readKnowledge({ question, activeBusiness }: AgentResourceInput): AgentResourceResult {
  const searchQuestion = [question, activeBusiness?.brief, activeBusiness?.checkpoints.join(" ")].filter(Boolean).join(" ");
  const documents = retrieveKnowledgeDocuments(searchQuestion).slice(0, 3);
  return {
    summary: { ...resourceDefinitions.knowledge, recordCount: documents.length },
    context: documents.map((document, index) => [
      `[K${index + 1}] ${document.title} · ${document.version}`,
      `管理部门：${document.owner}`,
      `摘要：${document.summary}`,
      ...document.sections.map((section) => `- ${section}`),
    ].join("\n")).join("\n\n"),
  };
}

function readSkills({ question, activeBusiness }: AgentResourceInput): AgentResourceResult {
  const activeSkill = activeBusiness ? getBusinessSkill(activeBusiness.skillId) : undefined;
  const matched = businessSkills.filter((skill) => {
    const text = `${skill.name} ${skill.category} ${skill.summary} ${skill.trigger}`;
    return text.split(/[\s、，。；（）／]+/).some((term) => term.length >= 3 && question.includes(term));
  });
  const skills = uniqueSkills([
    ...(activeSkill ? [activeSkill] : []),
    ...matched,
    ...businessSkills,
  ]).slice(0, activeSkill ? 2 : 4);
  return {
    summary: { ...resourceDefinitions.skills, recordCount: skills.length },
    context: skills.map((skill) => [
      `${skill.name}（${skill.category}）`,
      `触发：${skill.trigger}`,
      `输入：${skill.inputs.join("、")}`,
      `输出：${skill.outputs.join("、")}`,
      `人工确认边界：${skill.guardrail}`,
    ].join("\n")).join("\n\n"),
  };
}

function rankBusinesses(question: string) {
  const normalized = question.toLocaleLowerCase("zh-CN");
  return businessWorkItems
    .map((business, index) => {
      const customer = business.customerId ? customerProfiles.find((item) => item.id === business.customerId) : undefined;
      const haystack = [business.title, business.subtitle, business.type, business.brief, customer?.name, customer?.englishName]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("zh-CN");
      let score = business.priority === "紧急" ? 6 : business.priority === "高" ? 3 : 1;
      for (const token of normalized.split(/[\s，。！？、；：,.!?;:()（）/\\-]+/)) {
        if (token.length >= 2 && haystack.includes(token)) score += token.length;
      }
      return { business, score, index };
    })
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ business }) => business);
}

function formatBusiness(business: BusinessWorkItem) {
  return [
    `${business.title}｜${business.priority}｜${business.status}｜${business.due}`,
    `责任：${business.owner}`,
    `背景：${business.brief}`,
    `关键事实：${business.facts.map((fact) => `${fact.label}=${fact.value}`).join("；")}`,
    `待确认：${business.checkpoints.join("；")}`,
    `可生成：${business.materials.map((material) => material.title).join("、")}`,
  ].join("\n");
}

function suggestedActions(activeView: AgentView, activeBusiness?: BusinessWorkItem): AgentAction[] {
  if (activeBusiness) {
    return activeBusiness.materials.slice(0, 3).map((material) => ({
      id: `${activeBusiness.id}-${material.id}`,
      label: material.title,
      prompt: `请基于当前业务生成${material.title}，先列出已确认信息和待人工确认项。`,
    }));
  }
  if (activeView === "customers") {
    return [
      { id: "vip-arrivals", label: "重要抵店准备", prompt: "汇总今日重要抵店宾客，并生成跨部门准备清单。" },
      { id: "guest-needs", label: "需求缺口检查", prompt: "检查今日宾客个性化需求里还有哪些未闭环项。" },
      { id: "guest-risk", label: "服务风险核查", prompt: "按时限和风险检查今日宾客服务事项，并给出升级建议。" },
    ];
  }
  if (activeView === "resources") {
    return [
      { id: "allergen-sop", label: "过敏原 SOP", prompt: "检索资料：宾客告知严重坚果过敏时，餐厅和当值经理需要执行哪些步骤？" },
      { id: "elite-standard", label: "会员抵店标准", prompt: "检索资料：高等级会员提前抵店但房间未准备时，应如何处理？" },
      { id: "concierge-check", label: "礼宾预订核查", prompt: "检索资料：礼宾代订用车或第三方体验前，需要确认哪些信息和风险？" },
    ];
  }
  return [
    { id: "shift-priority", label: "今日优先级", prompt: "运行今日值班优先级工作流：按风险和截止时间列出先做什么、谁负责。" },
    { id: "arrival-ready", label: "抵店准备", prompt: "运行高等级会员抵店准备工作流，列出跨部门动作与人工确认项。" },
    { id: "handover-risk", label: "交接风险", prompt: "运行未闭环风险检查工作流，找出需要升级或明确责任人的事项。" },
  ];
}

function uniqueCustomers(customers: CustomerProfile[]) {
  return customers.filter((customer, index) => customers.findIndex((candidate) => candidate.id === customer.id) === index);
}

function uniqueSkills(skills: typeof businessSkills) {
  return skills.filter((skill, index) => skills.findIndex((candidate) => candidate.id === skill.id) === index);
}

function viewLabel(view: AgentView) {
  if (view === "work") return "业务中心";
  if (view === "agent") return "Agent 中心";
  if (view === "customers") return "宾客管理";
  if (view === "resources") return "知识中心";
  return "工作中心";
}
