const DATASET_VERSION = "3";
const TODAY = "2026-08-14";

function createRandom(seed = 20260814) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function pad(value, width = 3) {
  return String(value).padStart(width, "0");
}

function isoAt(dayOffset, hour = 9, minute = 0) {
  const base = new Date("2026-08-14T00:00:00+08:00");
  base.setDate(base.getDate() + dayOffset);
  base.setHours(hour, minute, 0, 0);
  const local = new Date(base.getTime() - base.getTimezoneOffset() * 60_000);
  return local.toISOString().replace("Z", "+08:00");
}

function dateOnly(dayOffset) {
  return isoAt(dayOffset).slice(0, 10);
}

function pick(random, values) {
  return values[Math.floor(random() * values.length)];
}

function insertMany(database, sql, rows) {
  const statement = database.prepare(sql);
  for (const row of rows) statement.run(...row);
}

export function seedCrmDatabase(database) {
  const existing = database.prepare("SELECT value FROM crm_meta WHERE key = 'dataset_version'").get();
  if (existing?.value) {
    const anchorCounterparties = [
      ["深圳市远景供应链有限公司", "huachen"],
      ["海通物流有限公司", "xinglian"],
      ["周某、林某", "jingyao"],
    ];
    const updateCounterparty = database.prepare("UPDATE matter_parties SET name = ? WHERE matter_id = ? AND side <> 'client'");
    for (const item of anchorCounterparties) updateCounterparty.run(...item);
    database.prepare("UPDATE clients SET name = ?, region = ?, contact_name = ?, email = ? WHERE id = 'client-huachen'")
      .run("广州华辰科技有限公司", "广州", "许岚", "xulan@huachen-demo.example");
    database.prepare("UPDATE contacts SET name = ?, title = ?, email = ? WHERE client_id = 'client-huachen' AND is_primary = 1")
      .run("许岚", "财务负责人", "xulan@huachen-demo.example");
    database.prepare("UPDATE matter_parties SET name = ? WHERE matter_id = 'huachen' AND side = 'client'")
      .run("广州华辰科技有限公司");
    database.prepare("UPDATE matters SET summary = ? WHERE id = 'huachen'")
      .run("编号 HC-YJ-2023-0315 的设备采购合同总价 320 万元；12 批设备已交付并终验，银行到账 72 万元，现需核查 248 万元本金、12 万元抵扣差异、代签授权及诉讼时效。");
    database.prepare("UPDATE crm_meta SET value = ? WHERE key = 'dataset_version'").run(DATASET_VERSION);
    return { seeded: false, version: DATASET_VERSION };
  }

  const random = createRandom();
  const people = ["陈予安", "王明川", "刘思远", "孙雅宁", "周叙白", "林知夏", "赵清和", "许庭舟", "顾言蹊", "蒋文澜", "罗景行", "唐若衡", "沈知行", "谢南乔", "陆怀瑾", "叶书宁", "何砚秋", "宋遥岑"];
  const roles = ["高级合伙人", "权益合伙人", "资深律师", "主办律师", "律师", "律师助理"];
  const practiceGroups = ["争议解决", "公司与并购", "劳动与合规", "知识产权", "金融与资本市场", "房地产与建设工程"];
  const users = people.map((name, index) => [
    `user-${pad(index + 1, 2)}`,
    name,
    roles[Math.min(Math.floor(index / 3), roles.length - 1)],
    practiceGroups[index % practiceGroups.length],
    `lawyer${index + 1}@lvshu.example`,
    `13${(index % 8) + 1}****${pad(1700 + index, 4)}`,
    "active",
  ]);

  const cityNames = ["上海", "北京", "深圳", "杭州", "苏州", "南京", "广州", "成都", "武汉", "宁波", "青岛", "厦门"];
  const brands = ["华辰", "星联", "景曜", "沐屿", "澜拓", "云衡", "博川", "乾元", "简成", "辰海", "岳诚", "知微", "启呈", "新砺", "远珩", "砚舟", "和光", "嘉澍", "凌越", "清岚", "原象", "德序", "明策", "云栖", "北辰", "青衡", "致远", "卓行", "景澄", "丰望", "越岭", "松泉"];
  const companyKinds = ["科技有限公司", "供应链有限公司", "智能制造有限公司", "企业管理有限公司", "新材料股份有限公司", "数字技术有限公司", "商贸有限公司", "生物医药有限公司", "文化发展有限公司", "工程建设有限公司", "投资管理有限公司", "信息服务有限公司"];
  const industries = ["工业设备", "进出口贸易", "企业服务", "建筑设计", "软件与信息技术", "新能源", "生物医药", "智能制造", "金融服务", "消费零售", "物流运输", "文化传媒", "房地产", "专业服务"];
  const sources = ["老客户转介", "合伙人拓展", "行业活动", "官网咨询", "商会合作", "公开招标", "研讨会", "内部转介"];
  const clientOwners = users.filter((_, index) => index < 15).map((row) => row[0]);
  const anchorClients = [
    ["client-huachen", "广州华辰科技有限公司", "企业客户", "工业设备", "广州", "许岚", "138****2048", "xulan@huachen-demo.example", "user-01", "正常", "已通过", "老客户转介", "active", isoAt(-1, 9, 20), isoAt(-520)],
    ["client-xinglian", "星联贸易有限公司", "企业客户", "进出口贸易", "宁波", "顾总", "139****6812", "gu@xinglian.example", "user-02", "正常", "已通过", "行业活动", "active", isoAt(-2, 15, 10), isoAt(-410)],
    ["client-jingyao", "景曜有限公司", "企业客户", "企业服务", "深圳", "林先生", "136****9921", "lin@jingyao.example", "user-01", "重点关注", "人工复核", "合伙人拓展", "active", isoAt(-3, 17, 30), isoAt(-300)],
    ["client-muyu", "沐屿设计（上海）有限公司", "顾问客户", "建筑设计", "上海", "何女士", "137****3170", "he@muyu.example", "user-04", "正常", "已通过", "老客户转介", "active", isoAt(-4, 14), isoAt(-280)],
  ];
  const clients = [...anchorClients];
  for (let index = 4; index < 64; index += 1) {
    const city = cityNames[index % cityNames.length];
    const brand = brands[index % brands.length];
    const companyKind = companyKinds[Math.floor(index / brands.length) % companyKinds.length];
    const contactSurname = pick(random, ["张", "李", "王", "赵", "周", "吴", "郑", "顾", "林", "何", "许", "沈"]);
    const contactTitle = pick(random, ["女士", "先生", "总", "经理"]);
    clients.push([
      `client-${pad(index + 1)}`,
      `${city}${brand}${companyKind}`,
      index % 7 === 0 ? "顾问客户" : "企业客户",
      industries[index % industries.length],
      city,
      `${contactSurname}${contactTitle}`,
      `13${index % 10}****${pad(2300 + index, 4)}`,
      `contact${index + 1}@client.example`,
      clientOwners[index % clientOwners.length],
      index % 13 === 0 ? "重点关注" : "正常",
      index % 17 === 0 ? "人工复核" : "已通过",
      sources[index % sources.length],
      index % 19 === 0 ? "inactive" : "active",
      isoAt(-(index % 45), 9 + (index % 8), (index * 7) % 60),
      isoAt(-600 + index * 7),
    ]);
  }

  const contacts = [];
  clients.forEach((client, clientIndex) => {
    const count = 2 + (clientIndex % 3);
    for (let index = 0; index < count; index += 1) {
      const surname = pick(random, ["张", "李", "王", "赵", "周", "吴", "郑", "顾", "林", "何", "许", "沈"]);
      const given = pick(random, ["晨", "宁", "远", "岚", "川", "悦", "泽", "然", "清", "桐", "璟", "航"]);
      contacts.push([
        `contact-${pad(clientIndex + 1)}-${index + 1}`,
        client[0],
        index === 0 ? client[5] : `${surname}${given}`,
        index === 0 && clientIndex === 0 ? "财务负责人" : index === 0 ? pick(random, ["法务总监", "总经理", "财务负责人", "董事会秘书"]) : pick(random, ["法务经理", "项目负责人", "人力资源总监", "财务经理"]),
        index === 0 ? client[6] : `13${(clientIndex + index) % 10}****${pad(3100 + clientIndex * 3 + index, 4)}`,
        index === 0 ? client[7] : `person${clientIndex + 1}_${index + 1}@client.example`,
        index === 0 ? 1 : 0,
      ]);
    }
  });

  const matterTypes = ["买卖合同纠纷", "服务合同纠纷", "建设工程施工合同纠纷", "股权转让纠纷", "劳动争议", "知识产权侵权纠纷", "金融借款合同纠纷", "公司治理专项", "常年法律顾问", "合规调查", "数据合规专项", "投资并购专项"];
  const phasesByType = {
    "常年法律顾问": ["日常服务", "专项审阅", "客户反馈"],
    "公司治理专项": ["尽职调查", "方案设计", "文件修订"],
    "合规调查": ["材料收集", "访谈核验", "报告起草"],
    "数据合规专项": ["数据盘点", "风险评估", "整改建议"],
    "投资并购专项": ["尽职调查", "交易文件", "交割准备"],
    default: ["立案前审查", "证据整理", "诉讼策略", "一审审理", "二审审理", "执行阶段"],
  };
  const matterStatuses = ["审查中", "办理中", "办理中", "待客户反馈", "待律师复核", "已结案"];
  const anchorMatters = [
    ["huachen", "LS-2026-0813", "华辰科技诉远景供应链", "client-huachen", "买卖合同纠纷", "立案前审查", "审查中", 2480000, "CNY", 37, 5, "2026-08-19", "user-01", isoAt(-1, 10, 2), "2026-01-12", null, "编号 HC-YJ-2023-0315 的设备采购合同总价 320 万元；12 批设备已交付并终验，银行到账 72 万元，现需核查 248 万元本金、12 万元抵扣差异、代签授权及诉讼时效。"],
    ["xinglian", "LS-2026-0821", "星联贸易与海通物流合同纠纷", "client-xinglian", "运输合同纠纷", "证据整理", "办理中", 860000, "CNY", 24, 3, "2026-08-26", "user-02", isoAt(-2, 16, 40), "2026-02-03", null, "围绕运输延误、货损范围与费用扣减的合同争议。"],
    ["jingyao", "LS-2026-0903", "景曜有限公司股权转让纠纷", "client-jingyao", "股权转让纠纷", "诉讼策略", "办理中", 6120000, "CNY", 52, 8, "2026-09-03", "user-01", isoAt(-2, 11, 25), "2026-03-18", null, "股权转让价款、工商变更配合及陈述保证责任争议。"],
    ["muyu", "LS-2026-0730", "沐屿设计劳动用工专项", "client-muyu", "常年法律顾问", "专项审阅", "待客户反馈", 0, "CNY", 16, 1, "2026-08-20", "user-04", isoAt(-3, 18, 5), "2026-06-20", null, "劳动合同、员工手册与加班审批流程的合规审阅。"],
  ];
  const matters = [...anchorMatters];
  for (let index = 4; index < 118; index += 1) {
    const client = clients[index % clients.length];
    const matterType = matterTypes[index % matterTypes.length];
    const phases = phasesByType[matterType] ?? phasesByType.default;
    const phase = phases[index % phases.length];
    const status = matterStatuses[index % matterStatuses.length];
    const counterparty = `${pick(random, brands)}${pick(random, ["实业", "商贸", "投资", "科技", "建设", "供应链"])}公司`;
    const shortClient = String(client[1]).replace(/（.*?）/g, "").replace(/有限公司|股份有限公司/g, "");
    const isNonContentious = ["公司治理专项", "常年法律顾问", "合规调查", "数据合规专项", "投资并购专项"].includes(matterType);
    const title = isNonContentious ? `${shortClient}${matterType}` : `${shortClient}与${counterparty}${matterType}`;
    const openedOffset = -420 + (index * 11) % 390;
    matters.push([
      `matter-${pad(index + 1, 4)}`,
      `LS-2026-${pad(1000 + index, 4)}`,
      title,
      client[0],
      matterType,
      phase,
      status,
      isNonContentious ? 0 : Math.round((100000 + random() * 29800000) / 10000) * 10000,
      "CNY",
      8 + Math.floor(random() * 190),
      Math.floor(random() * 11),
      dateOnly(-18 + (index * 7) % 120),
      clientOwners[index % clientOwners.length],
      isoAt(-(index % 50), 9 + (index % 9), (index * 13) % 60),
      dateOnly(openedOffset),
      status === "已结案" ? dateOnly(openedOffset + 90 + (index % 80)) : null,
      isNonContentious ? `围绕${matterType}开展资料审阅、风险识别与交付文件准备。` : `围绕${matterType}梳理事实、证据、期限与争议解决策略。`,
    ]);
  }

  const matterTeams = [];
  const matterParties = [];
  const anchorCounterparties = {
    huachen: "深圳市远景供应链有限公司",
    xinglian: "海通物流有限公司",
    jingyao: "周某、林某",
  };
  matters.forEach((matter, index) => {
    const teamSize = 2 + (index % 3);
    for (let member = 0; member < teamSize; member += 1) {
      matterTeams.push([matter[0], users[(index + member * 3) % users.length][0], member === 0 ? "主办律师" : member === 1 ? "协办律师" : "律师助理"]);
    }
    const client = clients.find((item) => item[0] === matter[3]);
    matterParties.push([`party-${matter[0]}-1`, matter[0], client?.[1] ?? "委托人", "委托人", "client"]);
    if (!["常年法律顾问", "公司治理专项", "合规调查", "数据合规专项", "投资并购专项"].includes(matter[4])) {
      matterParties.push([`party-${matter[0]}-2`, matter[0], anchorCounterparties[matter[0]] ?? `${pick(random, brands)}${pick(random, ["科技有限公司", "实业有限公司", "投资有限公司", "供应链有限公司"])}`, "相对方", "counterparty"]);
    }
  });

  const workKinds = ["deadline", "client", "review", "approval"];
  const workTitles = {
    deadline: ["完成案件材料内部复核", "提交诉讼策略初稿", "核对程序期限", "准备庭前会议材料"],
    client: ["向客户确认事实差异", "跟进补充证据", "反馈本周办理进展", "确认交易文件修改意见"],
    review: ["复核证据矩阵", "审阅合同风险清单", "核查案件时间线", "复核检索报告"],
    approval: ["批准文书草稿", "批准客户沟通口径", "批准费用预算", "批准外部专家委托"],
  };
  const workItems = [
    ["work-0813-1", "huachen", "deadline", "完成立案材料内部复核", "核对管辖依据、金额计算和证据原件清单", isoAt(0, 9, 30), "user-01", "high", "todo", isoAt(-3)],
    ["work-0813-2", "huachen", "client", "向客户确认 12 万元对账差额", "需要银行流水原件及年度对账单经办人说明", isoAt(0, 11), "user-03", "high", "doing", isoAt(-2)],
    ["work-0813-3", "xinglian", "review", "复核货损证据矩阵", "Agent 已标出 3 处评估口径不一致，等待律师确认", isoAt(0, 15), "user-02", "medium", "todo", isoAt(-2)],
    ["work-0813-4", "jingyao", "approval", "批准诉讼策略备忘录草稿", "文书仅保存在本地草稿区，批准后由 Agent 生成", isoAt(0, 17, 30), "user-01", "medium", "todo", isoAt(-1)],
  ];
  let workIndex = 5;
  matters.forEach((matter, matterIndex) => {
    const count = 3 + (matterIndex % 3);
    for (let index = 0; index < count; index += 1) {
      const kind = workKinds[(matterIndex + index) % workKinds.length];
      const priority = (matterIndex + index) % 9 === 0 ? "high" : (matterIndex + index) % 3 === 0 ? "medium" : "low";
      const status = (matterIndex * 3 + index) % 7 === 0 ? "done" : (matterIndex + index) % 5 === 0 ? "doing" : "todo";
      workItems.push([
        `work-${pad(workIndex, 5)}`,
        matter[0],
        kind,
        workTitles[kind][(matterIndex + index) % workTitles[kind].length],
        `关联${matter[4]}，需结合最新材料与客户沟通记录完成。`,
        isoAt(-12 + (matterIndex * 5 + index * 3) % 75, 9 + ((matterIndex + index) % 9), ((matterIndex + index) * 10) % 60),
        users[(matterIndex + index) % users.length][0],
        priority,
        status,
        isoAt(-30 + (matterIndex + index) % 25),
      ]);
      workIndex += 1;
    }
  });

  const activityTypes = ["client_call", "meeting", "email", "internal_note", "court_update", "document_review"];
  const activities = [];
  let activityIndex = 1;
  matters.forEach((matter, matterIndex) => {
    const count = 5 + (matterIndex % 5);
    for (let index = 0; index < count; index += 1) {
      const type = activityTypes[(matterIndex + index) % activityTypes.length];
      activities.push([
        `activity-${pad(activityIndex, 5)}`,
        matter[3],
        matter[0],
        type,
        type === "client_call" ? "与客户电话确认案件进展" : type === "meeting" ? "案件工作会议" : type === "email" ? "发送阶段性工作邮件" : type === "court_update" ? "更新法院程序进展" : type === "document_review" ? "完成材料审阅" : "添加内部办理备注",
        `已围绕${matter[4]}更新办理记录，关联材料与下一步任务均已归档。`,
        isoAt(-(matterIndex % 90) - index * 2, 9 + ((matterIndex + index) % 9), ((matterIndex + index) * 7) % 60),
        users[(matterIndex + index) % users.length][0],
      ]);
      activityIndex += 1;
    }
  });

  const documentCategories = ["合同", "证据", "沟通", "法院文书", "研究报告", "内部工作成果", "客户材料"];
  const documentStatuses = ["已解析", "已解析", "需复核", "待归档", "金额待核"];
  const documents = [];
  let documentIndex = 1;
  matters.forEach((matter, matterIndex) => {
    const count = 4 + (matterIndex % 6);
    for (let index = 0; index < count; index += 1) {
      const category = documentCategories[(matterIndex + index) % documentCategories.length];
      documents.push([
        `document-${pad(documentIndex, 5)}`,
        matter[0],
        `${category}-${pad(index + 1, 2)}.${index % 4 === 0 ? "docx" : "pdf"}`,
        category,
        documentStatuses[(matterIndex + index) % documentStatuses.length],
        2 + ((matterIndex * 7 + index * 3) % 58),
        `${matter[1]}-DOC-${pad(index + 1, 3)}`,
        isoAt(-120 + (matterIndex * 3 + index) % 115),
      ]);
      documentIndex += 1;
    }
  });

  const timeDescriptions = ["案件事实梳理", "证据材料审阅", "法律检索", "客户会议", "诉讼策略讨论", "文书起草", "交易文件审阅", "项目管理"];
  const timeEntries = [];
  let timeIndex = 1;
  matters.forEach((matter, matterIndex) => {
    const count = 8 + (matterIndex % 6);
    for (let index = 0; index < count; index += 1) {
      const user = users[(matterIndex + index) % users.length];
      const roleIndex = roles.indexOf(user[2]);
      const rate = [3200, 2800, 2200, 1800, 1400, 800][Math.max(0, roleIndex)];
      timeEntries.push([
        `time-${pad(timeIndex, 6)}`,
        matter[0],
        user[0],
        dateOnly(-120 + (matterIndex * 5 + index * 3) % 118),
        30 + ((matterIndex * 17 + index * 23) % 420),
        index % 7 === 0 ? 0 : 1,
        rate,
        timeDescriptions[(matterIndex + index) % timeDescriptions.length],
      ]);
      timeIndex += 1;
    }
  });

  const invoices = [];
  let invoiceIndex = 1;
  matters.forEach((matter, matterIndex) => {
    if (matterIndex % 4 === 3) return;
    const count = matterIndex % 5 === 0 ? 2 : 1;
    for (let index = 0; index < count; index += 1) {
      const amount = Math.round((18000 + random() * 280000) / 1000) * 1000;
      const status = (matterIndex + index) % 7 === 0 ? "overdue" : (matterIndex + index) % 3 === 0 ? "paid" : "issued";
      invoices.push([
        `invoice-${pad(invoiceIndex, 5)}`,
        matter[3],
        matter[0],
        `INV-2026-${pad(invoiceIndex, 5)}`,
        dateOnly(-100 + (matterIndex * 4 + index * 20) % 95),
        dateOnly(-70 + (matterIndex * 4 + index * 20) % 95),
        amount,
        status === "paid" ? amount : status === "issued" && index % 2 === 0 ? Math.round(amount * 0.4) : 0,
        status,
      ]);
      invoiceIndex += 1;
    }
  });

  const leadStages = ["初步接洽", "需求澄清", "冲突审查", "报价中", "待签约", "已赢单", "已失单"];
  const leads = [];
  for (let index = 0; index < 72; index += 1) {
    const city = cityNames[index % cityNames.length];
    const brand = brands[(index + 11) % brands.length];
    const company = `${city}${brand}${companyKinds[(index + 3) % companyKinds.length]}`;
    leads.push([
      `lead-${pad(index + 1, 4)}`,
      `${pick(random, ["张", "李", "王", "赵", "周", "吴", "顾", "林"])}${pick(random, ["先生", "女士", "总", "经理"])}`,
      company,
      sources[(index + 2) % sources.length],
      leadStages[index % leadStages.length],
      Math.round((30000 + random() * 970000) / 10000) * 10000,
      clientOwners[index % clientOwners.length],
      isoAt(-5 + (index * 3) % 45, 9 + (index % 8)),
      isoAt(-160 + index * 2),
    ]);
  }

  const conflictChecks = matters.map((matter, index) => [
    `conflict-${pad(index + 1, 4)}`,
    matter[3],
    matter[0],
    index % 19 === 0 ? "review" : "cleared",
    index % 19 === 0 ? "发现名称相近的历史相对方记录，需合伙人人工确认。" : "未发现阻碍接案的直接冲突；正式接案仍按律所流程审批。",
    isoAt(-200 + index),
    users[index % users.length][0],
  ]);

  database.exec("BEGIN IMMEDIATE");
  try {
    insertMany(database, "INSERT INTO users (id, name, role, practice_group, email, phone, status) VALUES (?, ?, ?, ?, ?, ?, ?)", users);
    insertMany(database, "INSERT INTO clients (id, name, kind, industry, region, contact_name, phone, email, owner_id, risk, conflict_status, source, status, last_contact_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", clients);
    insertMany(database, "INSERT INTO contacts (id, client_id, name, title, phone, email, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?)", contacts);
    insertMany(database, "INSERT INTO matters (id, number, title, client_id, type, phase, status, amount, currency, materials, missing_evidence, next_deadline, owner_id, updated_at, opened_at, closed_at, summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", matters);
    insertMany(database, "INSERT INTO matter_team (matter_id, user_id, role) VALUES (?, ?, ?)", matterTeams);
    insertMany(database, "INSERT INTO matter_parties (id, matter_id, name, role, side) VALUES (?, ?, ?, ?, ?)", matterParties);
    insertMany(database, "INSERT INTO work_items (id, matter_id, kind, title, detail, due_at, owner_id, priority, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", workItems);
    insertMany(database, "INSERT INTO activities (id, client_id, matter_id, type, subject, detail, occurred_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", activities);
    insertMany(database, "INSERT INTO documents (id, matter_id, name, category, status, pages, source_id, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", documents);
    insertMany(database, "INSERT INTO time_entries (id, matter_id, user_id, work_date, minutes, billable, rate, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", timeEntries);
    insertMany(database, "INSERT INTO invoices (id, client_id, matter_id, number, issue_date, due_date, amount, paid_amount, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", invoices);
    insertMany(database, "INSERT INTO leads (id, name, company, source, stage, estimated_value, owner_id, next_action_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", leads);
    insertMany(database, "INSERT INTO conflict_checks (id, client_id, matter_id, status, notes, checked_at, checked_by) VALUES (?, ?, ?, ?, ?, ?, ?)", conflictChecks);
    database.prepare("INSERT INTO crm_meta (key, value) VALUES ('dataset_version', ?)").run(DATASET_VERSION);
    database.prepare("INSERT INTO crm_meta (key, value) VALUES ('dataset_name', '律枢案管 CRM Mock 数据集')").run();
    database.prepare("INSERT INTO crm_meta (key, value) VALUES ('as_of_date', ?)").run(TODAY);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return {
    seeded: true,
    version: DATASET_VERSION,
    counts: {
      users: users.length,
      clients: clients.length,
      contacts: contacts.length,
      leads: leads.length,
      matters: matters.length,
      workItems: workItems.length,
      activities: activities.length,
      documents: documents.length,
      timeEntries: timeEntries.length,
      invoices: invoices.length,
      conflictChecks: conflictChecks.length,
    },
  };
}
