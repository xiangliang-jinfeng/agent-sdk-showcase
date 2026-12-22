import {
  agentWorkflows,
  checklistItems,
  completedChecklistByProject,
  dataSources,
  getProject,
  hotelProjects,
  knowledgeDocuments,
  openingStageSummary,
  productModules,
  type HotelProject,
} from "../demo-data";

export type AgentView = "overview" | "projects" | "products" | "checklist" | "data" | "agent";

export type AgentResourceSummary = {
  id: string;
  name: string;
  shortName: string;
  description: string;
  recordCount: number;
};

export type AgentWorkflowStep = {
  id: string;
  label: string;
  detail: string;
  status: "done" | "running" | "waiting";
};

export type AgentAction = {
  id: string;
  label: string;
  prompt: string;
};

type AgentResourceInput = {
  question: string;
  activeView?: AgentView;
  projectId?: string;
};

type AgentResourceResult = {
  summary: AgentResourceSummary;
  context: string;
};

const resourceDefinitions = {
  portfolio: {
    id: "portfolio",
    name: "开业组合全景",
    shortName: "组合全景",
    description: "42 个活跃开业项目的阶段、时限与风险摘要",
    recordCount: 42,
  },
  projects: {
    id: "projects",
    name: "Opening Tracking",
    shortName: "项目跟踪",
    description: "酒店主数据、阶段里程碑、负责人和风险记录",
    recordCount: hotelProjects.length,
  },
  products: {
    id: "products",
    name: "Hotel Product Library",
    shortName: "产品部署",
    description: "13 类酒店技术产品与单店部署状态",
    recordCount: productModules.length,
  },
  checklist: {
    id: "checklist",
    name: "Opening Readiness Checklist",
    shortName: "开业检查",
    description: "五阶段检查项、阻塞项和验收证据",
    recordCount: checklistItems.length,
  },
  data: {
    id: "data",
    name: "Data Source Registry",
    shortName: "数据源",
    description: "Pipeline、Tracking、产品、迁移与知识库健康度",
    recordCount: dataSources.length,
  },
  knowledge: {
    id: "knowledge",
    name: "Opening Knowledge",
    shortName: "知识库",
    description: "开业标准、系统交付手册与验收指引",
    recordCount: knowledgeDocuments.length,
  },
} satisfies Record<string, AgentResourceSummary>;

export function getAgentResourceCatalog() {
  return Object.values(resourceDefinitions);
}

export function prepareAgentContext(input: AgentResourceInput) {
  const resourceIds = selectResourceIds(input);
  const results = resourceIds.map((resourceId) => readResource(resourceId, input));
  const resources = results.map((result) => result.summary);
  const activeProject = input.projectId ? getProject(input.projectId) : undefined;

  const workflow: AgentWorkflowStep[] = [
    {
      id: "scope",
      label: "理解任务与权限",
      detail: activeProject ? `锁定 ${activeProject.innCode} · ${activeProject.name}` : "识别组合、项目或数据范围",
      status: "done",
    },
    {
      id: "retrieve",
      label: "读取授权数据资源",
      detail: resources.map((resource) => resource.shortName).join("、"),
      status: "done",
    },
    {
      id: "reason",
      label: "形成可审阅建议",
      detail: "区分事实、Agent 建议与人工确认动作",
      status: "running",
    },
  ];

  return {
    resources,
    workflow,
    actions: suggestedActions(input.activeView, activeProject),
    contextText: [
      "以下内容由本地宿主资源适配器按当前问题实时组装。所有酒店、人员、日期与经营记录均为产品演示用合成数据，不代表真实 AUREVIA 系统或项目。",
      ...results.map((result) => `【数据资源：${result.summary.name}】\n${result.context}`),
      "回答要求：先给明确结论，再给不超过 5 条行动建议。明确标注已确认事实、Agent 推断和需人工确认的动作。不得声称已经修改开业日、批准风险豁免、写回源系统、发送消息或关闭任务。",
    ].join("\n\n"),
  };
}

function selectResourceIds(input: AgentResourceInput) {
  const question = input.question.toLocaleLowerCase("zh-CN");
  const ids = new Set<keyof typeof resourceDefinitions>();

  if (input.activeView === "overview" || /全景|组合|整体|优先|风险|本周|今天/.test(question)) ids.add("portfolio");
  if (input.activeView === "projects" || input.projectId || /酒店|项目|开业|里程碑|负责人|延期/.test(question)) ids.add("projects");
  if (input.activeView === "products" || /产品|部署|上线|接口|pms|connect|studio|rcu|门锁|机器人/.test(question)) ids.add("products");
  if (input.activeView === "checklist" || /检查|清单|任务|阻塞|验收|证据|完成/.test(question)) ids.add("checklist");
  if (input.activeView === "data" || /数据|导入|同步|质量|空值|冲突|迁移/.test(question)) ids.add("data");
  if (input.activeView === "agent" || /标准|手册|规则|依据|知识|周报|怎么做/.test(question)) ids.add("knowledge");

  if (ids.size === 0) {
    ids.add("portfolio");
    ids.add("projects");
    ids.add("knowledge");
  }
  if (input.projectId && ids.size === 1) ids.add("knowledge");
  return [...ids];
}

function readResource(resourceId: keyof typeof resourceDefinitions, input: AgentResourceInput): AgentResourceResult {
  switch (resourceId) {
    case "portfolio": return readPortfolio();
    case "projects": return readProjects(input);
    case "products": return readProducts(input);
    case "checklist": return readChecklist(input);
    case "data": return readDataSources();
    case "knowledge": return readKnowledge(input);
  }
}

function readPortfolio(): AgentResourceResult {
  const highRisk = hotelProjects.filter((project) => project.risk === "高");
  const mediumRisk = hotelProjects.filter((project) => project.risk === "中");
  return {
    summary: resourceDefinitions.portfolio,
    context: [
      "活跃项目：42；2026 年计划开业：31；高风险：5；中风险：11；13 类产品平均就绪度：70%。",
      `阶段分布：${openingStageSummary.map((item) => `${item.stage} ${item.count} 家${item.delayed ? `（${item.delayed} 家偏离）` : ""}`).join("；")}`,
      `当前样例中的高风险项目：${highRisk.map((project) => `${project.name}（${project.issue}）`).join("；")}`,
      `当前样例中的中风险项目：${mediumRisk.map((project) => project.name).join("、")}`,
    ].join("\n"),
  };
}

function readProjects(input: AgentResourceInput): AgentResourceResult {
  const broadQuery = /所有|全部|组合|本周|未来|30\s*天|优先|风险/.test(input.question);
  const projects = input.projectId
    ? [getProject(input.projectId)]
    : rankProjects(input.question).slice(0, broadQuery ? hotelProjects.length : 3);
  return {
    summary: { ...resourceDefinitions.projects, recordCount: projects.length },
    context: projects.map(formatProject).join("\n\n"),
  };
}

function readProducts(input: AgentResourceInput): AgentResourceResult {
  const project = input.projectId ? getProject(input.projectId) : undefined;
  const question = input.question.toLocaleLowerCase("zh-CN");
  const matchedProducts = productModules.filter((product) => {
    const text = `${product.shortName} ${product.name} ${product.category}`.toLocaleLowerCase("zh-CN");
    return text.split(/[\s、，。/]+/).some((term) => term.length > 1 && question.includes(term));
  });
  const products = matchedProducts.length ? matchedProducts : productModules;
  const context = project
    ? [
      `${project.name}（${project.innCode}）产品部署：`,
      ...products.map((product) => `- ${product.name}：${project.deployments[product.id]}；区域负责人：${product.owner}`),
      `阻塞产品：${products.filter((product) => project.deployments[product.id] === "阻塞").map((product) => product.name).join("、") || "无"}`,
    ].join("\n")
    : products.map((product) => `${product.name}：组合就绪度 ${product.readiness}%，覆盖 ${product.activeHotels}/42 家，负责人 ${product.owner}`).join("\n");
  return {
    summary: { ...resourceDefinitions.products, recordCount: products.length },
    context,
  };
}

function readChecklist(input: AgentResourceInput): AgentResourceResult {
  if (!input.projectId) {
    const isThirtyDayWindow = /30\s*天|未来一个月|一个月内/.test(input.question);
    const projects = isThirtyDayWindow
      ? hotelProjects.filter((project) => project.daysToOpen <= 30)
      : [...hotelProjects].sort((a, b) => (b.risk === "高" ? 3 : b.risk === "中" ? 2 : 1) - (a.risk === "高" ? 3 : a.risk === "中" ? 2 : 1) || a.daysToOpen - b.daysToOpen).slice(0, 5);
    return {
      summary: { ...resourceDefinitions.checklist, recordCount: projects.length * checklistItems.length },
      context: projects.map((project) => {
        const completed = new Set(completedChecklistByProject[project.id] ?? []);
        const blockers = checklistItems.filter((item) => item.blocking && !completed.has(item.id));
        return [
          `${project.name}（${project.innCode}）：${completed.size}/${checklistItems.length} 已完成。`,
          `未完成阻塞项：${blockers.map((item) => `${item.dueOffset} ${item.title}（${item.owner}）`).join("；") || "无"}`,
        ].join("\n");
      }).join("\n\n"),
    };
  }

  const project = getProject(input.projectId);
  const completed = new Set(completedChecklistByProject[project.id] ?? []);
  const pending = checklistItems.filter((item) => !completed.has(item.id));
  const blockers = pending.filter((item) => item.blocking);
  return {
    summary: { ...resourceDefinitions.checklist, recordCount: checklistItems.length },
    context: [
      `${project.name}（${project.innCode}）开业检查：${completed.size}/${checklistItems.length} 已完成。`,
      `未完成项：${pending.map((item) => `${item.dueOffset} ${item.title}（${item.owner}）`).join("；") || "无"}`,
      `未完成阻塞项：${blockers.map((item) => `${item.title}，证据要求：${item.evidence}`).join("；") || "无"}`,
      "状态变更规则：项目成员可以提交证据；阻塞项关闭及风险豁免必须由有权限人员确认。",
    ].join("\n"),
  };
}

function readDataSources(): AgentResourceResult {
  return {
    summary: resourceDefinitions.data,
    context: dataSources.map((source) => [
      `${source.name}：${source.status}，质量分 ${source.quality}/100`,
      `数据量 ${source.records}；更新时间 ${source.updatedAt}；频率 ${source.cadence}`,
      `内容：${source.description}`,
    ].join("；")).join("\n"),
  };
}

function readKnowledge(input: AgentResourceInput): AgentResourceResult {
  const question = input.question.toLocaleLowerCase("zh-CN");
  const ranked = knowledgeDocuments
    .map((document) => {
      const text = `${document.title} ${document.category} ${document.summary} ${document.sections.join(" ")}`.toLocaleLowerCase("zh-CN");
      const score = question.split(/[\s、，。；：/]+/).filter((term) => term.length > 1 && text.includes(term)).length;
      return { document, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.document);
  return {
    summary: { ...resourceDefinitions.knowledge, recordCount: ranked.length },
    context: ranked.map((document, index) => [
      `[K${index + 1}] ${document.title} · ${document.version}`,
      `责任团队：${document.owner}；更新：${document.updatedAt}`,
      `摘要：${document.summary}`,
      ...document.sections.map((section) => `- ${section}`),
    ].join("\n")).join("\n\n"),
  };
}

function rankProjects(question: string) {
  const normalized = question.toLocaleLowerCase("zh-CN");
  return hotelProjects
    .map((project, index) => {
      const terms = [project.name, project.innCode, project.brand, project.city, project.owner, project.issue]
        .join(" ")
        .toLocaleLowerCase("zh-CN")
        .split(/[\s、，。/]+/);
      const direct = terms.filter((term) => term.length > 1 && normalized.includes(term)).length * 10;
      const risk = /风险|优先|介入|阻塞|延期/.test(normalized) ? (project.risk === "高" ? 6 : project.risk === "中" ? 3 : 0) : 0;
      const urgency = /本周|今天|近期|先做/.test(normalized) ? Math.max(0, 5 - Math.floor(project.daysToOpen / 30)) : 0;
      return { project, score: direct + risk + urgency - index * 0.01 };
    })
    .sort((a, b) => b.score - a.score)
    .map((item) => item.project);
}

function formatProject(project: HotelProject) {
  const blocked = productModules.filter((product) => project.deployments[product.id] === "阻塞").map((product) => product.name);
  return [
    `${project.name}（${project.innCode}，${project.brand}，${project.city}）`,
    `开业：${project.openingDateLabel}，距今 ${project.daysToOpen} 天；阶段：${project.stage}；总体进度：${project.progress}%`,
    `风险：${project.risk}；当前问题：${project.issue}`,
    `下一里程碑：${project.nextMilestone}（${project.nextMilestoneDate}）`,
    `项目经理：${project.owner}；HOI：${project.hoi}；检查项：${project.completedTasks}/${project.totalTasks}`,
    `阻塞产品：${blocked.join("、") || "无"}；最后更新：${project.updatedAt}`,
  ].join("\n");
}

function suggestedActions(activeView?: AgentView, project?: HotelProject): AgentAction[] {
  const projectName = project?.name ?? "当前项目";
  if (activeView === "products") {
    return [
      { id: "product-gap", label: "检查部署缺口", prompt: `检查${projectName}的 13 类技术产品部署缺口，按阻塞程度排序。` },
      { id: "product-dependency", label: "分析前置依赖", prompt: `分析${projectName}当前未上线产品的前置依赖和最晚确认时间。` },
      { id: "product-owner", label: "生成责任清单", prompt: `把${projectName}的待推进产品整理为责任人、下一步和目标日期清单。` },
    ];
  }
  if (activeView === "checklist") {
    return [
      { id: "check-blockers", label: "检查阻塞项", prompt: `检查${projectName}开业清单中未完成的阻塞项，并给出关闭顺序。` },
      { id: "check-evidence", label: "核对验收证据", prompt: `列出${projectName}待完成检查项所需的验收证据和责任人。` },
      { id: "check-brief", label: "生成就绪简报", prompt: `生成${projectName}的开业就绪简报，区分已完成、风险和待决策事项。` },
    ];
  }
  if (activeView === "data") {
    return [
      { id: "data-quality", label: "运行质量复核", prompt: agentWorkflows[3].prompt },
      { id: "data-conflict", label: "检查数据冲突", prompt: "检查 Pipeline、Tracking 与产品库之间的日期、负责人和状态冲突。" },
      { id: "data-fix", label: "生成修复顺序", prompt: "按业务影响生成数据质量问题的建议修复顺序，标出需人工确认的写入。" },
    ];
  }
  if (activeView === "agent") {
    return agentWorkflows.slice(0, 3).map((workflow) => ({ id: workflow.id, label: workflow.name, prompt: workflow.prompt }));
  }
  if (project) {
    return [
      { id: "project-risk", label: "分析项目风险", prompt: `分析${project.name}当前风险，按影响和紧迫度给出行动顺序。` },
      { id: "project-weekly", label: "生成项目周报", prompt: `为${project.name}生成本周项目周报，包含进展、风险、下周行动和待决策事项。` },
      { id: "project-milestone", label: "检查里程碑", prompt: `检查${project.name}下一里程碑是否具备按时完成条件。` },
    ];
  }
  return [
    { id: "portfolio-risk", label: "今日风险巡检", prompt: agentWorkflows[0].prompt },
    { id: "opening-30", label: "30 天内开业", prompt: "汇总未来 30 天内开业的酒店，按风险和未完成阻塞项排序。" },
    { id: "management-brief", label: "生成管理层简报", prompt: "生成今日开业组合管理层简报：总体健康度、重点风险、需决策事项和建议行动。" },
  ];
}
