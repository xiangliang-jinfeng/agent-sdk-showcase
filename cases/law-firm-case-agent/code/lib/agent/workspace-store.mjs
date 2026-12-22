import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { seedCrmDatabase } from "./crm-seed.mjs";

const schema = `
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS crm_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    practice_group TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'inactive'))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    industry TEXT NOT NULL,
    region TEXT NOT NULL,
    contact_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id),
    risk TEXT NOT NULL,
    conflict_status TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
    last_contact_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL,
    is_primary INTEGER NOT NULL CHECK (is_primary IN (0, 1))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS matters (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    client_id TEXT NOT NULL REFERENCES clients(id),
    type TEXT NOT NULL,
    phase TEXT NOT NULL,
    status TEXT NOT NULL,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CNY',
    materials INTEGER NOT NULL DEFAULT 0,
    missing_evidence INTEGER NOT NULL DEFAULT 0,
    next_deadline TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id),
    updated_at TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    closed_at TEXT,
    summary TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS matter_team (
    matter_id TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    role TEXT NOT NULL,
    PRIMARY KEY (matter_id, user_id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS matter_parties (
    id TEXT PRIMARY KEY,
    matter_id TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    side TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS work_items (
    id TEXT PRIMARY KEY,
    matter_id TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('deadline', 'client', 'review', 'approval')),
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    due_at TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id),
    priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
    status TEXT NOT NULL CHECK (status IN ('todo', 'doing', 'done')),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    client_id TEXT REFERENCES clients(id),
    matter_id TEXT REFERENCES matters(id),
    type TEXT NOT NULL,
    subject TEXT NOT NULL,
    detail TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    matter_id TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL,
    pages INTEGER NOT NULL,
    source_id TEXT NOT NULL UNIQUE,
    uploaded_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS time_entries (
    id TEXT PRIMARY KEY,
    matter_id TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    work_date TEXT NOT NULL,
    minutes INTEGER NOT NULL,
    billable INTEGER NOT NULL CHECK (billable IN (0, 1)),
    rate INTEGER NOT NULL,
    description TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id),
    matter_id TEXT NOT NULL REFERENCES matters(id),
    number TEXT NOT NULL UNIQUE,
    issue_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    amount INTEGER NOT NULL,
    paid_amount INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft', 'issued', 'paid', 'overdue'))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company TEXT NOT NULL,
    source TEXT NOT NULL,
    stage TEXT NOT NULL,
    estimated_value INTEGER NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id),
    next_action_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS conflict_checks (
    id TEXT PRIMARY KEY,
    client_id TEXT REFERENCES clients(id),
    matter_id TEXT REFERENCES matters(id),
    status TEXT NOT NULL CHECK (status IN ('cleared', 'review', 'blocked')),
    notes TEXT NOT NULL,
    checked_at TEXT NOT NULL,
    checked_by TEXT NOT NULL REFERENCES users(id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS knowledge_searches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    provider TEXT NOT NULL,
    result_count INTEGER NOT NULL,
    searched_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS saved_searches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    query TEXT NOT NULL,
    provider TEXT NOT NULL
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_matters_client ON matters(client_id);
  CREATE INDEX IF NOT EXISTS idx_matters_status ON matters(status);
  CREATE INDEX IF NOT EXISTS idx_matters_deadline ON matters(next_deadline);
  CREATE INDEX IF NOT EXISTS idx_work_items_due ON work_items(due_at, status);
  CREATE INDEX IF NOT EXISTS idx_activities_client ON activities(client_id, occurred_at DESC);
  CREATE INDEX IF NOT EXISTS idx_time_entries_matter ON time_entries(matter_id, work_date DESC);
  CREATE INDEX IF NOT EXISTS idx_invoices_client ON invoices(client_id, status);
`;

const savedSearchSeeds = [
  ["saved-1", "买卖合同逾期付款与证据链", "sale contract late payment evidence", "CourtListener"],
  ["saved-2", "股权转让先决条件", "share transfer conditions precedent", "CourtListener"],
  ["saved-3", "董事信义义务与商业判断", "fiduciary duty business judgment rule", "CourtListener"],
];

function rows(database, sql, ...parameters) {
  return database.prepare(sql).all(...parameters);
}

function one(database, sql, ...parameters) {
  return database.prepare(sql).get(...parameters);
}

function inputError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function requiredText(value, label, maxLength = 160) {
  const normalized = String(value ?? "").trim();
  if (!normalized) throw inputError(`请填写${label}`);
  if (normalized.length > maxLength) throw inputError(`${label}不能超过 ${maxLength} 个字符`);
  return normalized;
}

function optionalText(value, maxLength = 500) {
  const normalized = String(value ?? "").trim();
  if (normalized.length > maxLength) throw inputError(`输入内容不能超过 ${maxLength} 个字符`);
  return normalized;
}

function positiveMoney(value, label = "金额") {
  const normalized = Math.round(Number(value ?? 0));
  if (!Number.isFinite(normalized) || normalized < 0 || normalized > 10_000_000_000_000) {
    throw inputError(`${label}格式不正确`);
  }
  return normalized;
}

function normalizedDate(value, label) {
  const normalized = requiredText(value, label, 40);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || Number.isNaN(Date.parse(`${normalized}T00:00:00+08:00`))) {
    throw inputError(`${label}格式不正确`);
  }
  return normalized;
}

function resolveOwner(database, value) {
  const owner = requiredText(value, "负责人", 80);
  const row = one(database, "SELECT id, name FROM users WHERE status = 'active' AND (id = ? OR name = ?) LIMIT 1", owner, owner);
  if (!row) throw inputError(`未找到负责人：${owner}`);
  return row;
}

function runTransaction(database, action) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function findNameConflicts(database, name) {
  const normalized = String(name ?? "").trim();
  if (!normalized) return [];
  return rows(database, `
    SELECT name, '现有客户' AS source FROM clients
    WHERE name = ? OR instr(name, ?) > 0 OR instr(?, name) > 0
    UNION ALL
    SELECT name, '历史案件当事人' AS source FROM matter_parties
    WHERE name = ? OR instr(name, ?) > 0 OR instr(?, name) > 0
    LIMIT 8
  `, normalized, normalized, normalized, normalized, normalized, normalized);
}

function nextMatterNumber(database, year) {
  const prefix = `LS-${year}-`;
  const maximum = rows(database, "SELECT number FROM matters WHERE number LIKE ?", `${prefix}%`)
    .reduce((current, item) => {
      const suffix = Number(String(item.number).slice(prefix.length));
      return Number.isInteger(suffix) ? Math.max(current, suffix) : current;
    }, 0);
  return `${prefix}${String(maximum + 1).padStart(4, "0")}`;
}

function mapMatter(row) {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    clientId: row.client_id,
    type: row.type,
    phase: row.phase,
    status: row.status,
    amount: Number(row.amount),
    currency: row.currency,
    materials: Number(row.materials),
    missingEvidence: Number(row.missing_evidence),
    nextDeadline: row.next_deadline,
    owner: row.owner,
    team: String(row.team_names ?? row.owner).split("、").filter(Boolean),
    updatedAt: row.updated_at,
    openedAt: row.opened_at,
    summary: row.summary,
    clientName: row.client_name,
  };
}

function mapClient(row) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    industry: row.industry,
    region: row.region,
    contact: row.contact_name,
    phone: row.phone,
    email: row.email,
    owner: row.owner,
    risk: row.risk,
    conflictStatus: row.conflict_status,
    source: row.source,
    status: row.status,
    lastContactAt: row.last_contact_at,
    matterCount: Number(row.matter_count ?? 0),
    totalBilled: Number(row.total_billed ?? 0),
    outstanding: Number(row.outstanding ?? 0),
  };
}

function mapWorkItem(row) {
  return {
    id: row.id,
    matterId: row.matter_id,
    kind: row.kind,
    title: row.title,
    detail: row.detail,
    dueAt: row.due_at,
    owner: row.owner,
    priority: row.priority,
    status: row.status,
  };
}

const SEARCH_STOP_WORDS = new Set(["一个", "这个", "那个", "案件", "相关", "涉及", "具体", "一下", "帮我", "找到", "记得", "可能", "公司"]);

function normalizedSearchText(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function workspaceSearchTerms(query) {
  const compact = normalizedSearchText(query);
  const segmented = String(query ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map(normalizedSearchText)
    .filter((term) => term.length >= 2 && !SEARCH_STOP_WORDS.has(term));
  const terms = segmented.length ? segmented : compact ? [compact] : [];
  for (const term of [...terms]) {
    if (term.length < 6 || !/\p{Script=Han}/u.test(term)) continue;
    for (let index = 0; index < term.length - 1; index += 1) {
      const pair = term.slice(index, index + 2);
      if (!SEARCH_STOP_WORDS.has(pair)) terms.push(pair);
    }
  }
  return { compact, terms: [...new Set(terms)].slice(0, 24) };
}

function scoreWorkspaceRecord(fields, query) {
  const { compact, terms } = workspaceSearchTerms(query);
  let score = 0;
  const matches = [];
  for (const field of fields) {
    const normalized = normalizedSearchText(field.text);
    if (!normalized) continue;
    let hits = 0;
    if (compact.length >= 2 && normalized.includes(compact)) score += field.weight * 8;
    for (const term of terms) {
      if (!normalized.includes(term)) continue;
      hits += 1;
      score += field.weight * (term.length >= 4 ? 3 : 1);
    }
    if (hits > 0 || (compact.length >= 2 && normalized.includes(compact))) {
      matches.push({ source: field.source, text: String(field.text).slice(0, 280) });
    }
  }
  return { score, matches: matches.slice(0, 5) };
}

function boundedLimit(value, fallback = 10, maximum = 50) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

export function createWorkspaceStore(dataRoot) {
  let database;
  let ready;
  const databasePath = path.join(dataRoot, "lvshu-crm.sqlite");

  async function open() {
    if (database) return database;
    if (!ready) {
      ready = (async () => {
        await mkdir(dataRoot, { recursive: true });
        database = new DatabaseSync(databasePath);
        database.exec(schema);
        const seedResult = seedCrmDatabase(database);
        const insertSaved = database.prepare("INSERT OR IGNORE INTO saved_searches (id, title, query, provider) VALUES (?, ?, ?, ?)");
        for (const saved of savedSearchSeeds) insertSaved.run(...saved);
        return { database, seedResult };
      })();
    }
    return (await ready).database;
  }

  async function buildWorkspace() {
    const db = await open();
    const users = rows(db, `
      SELECT id, name, role, practice_group AS practiceGroup
      FROM users
      WHERE status = 'active'
      ORDER BY CASE role WHEN '合伙人' THEN 0 WHEN '资深律师' THEN 1 WHEN '律师' THEN 2 ELSE 3 END, name
    `);
    const matters = rows(db, `
      SELECT m.*, c.name AS client_name, u.name AS owner,
        GROUP_CONCAT(tu.name, '、') AS team_names
      FROM matters m
      JOIN clients c ON c.id = m.client_id
      JOIN users u ON u.id = m.owner_id
      LEFT JOIN matter_team mt ON mt.matter_id = m.id
      LEFT JOIN users tu ON tu.id = mt.user_id
      GROUP BY m.id
      ORDER BY CASE WHEN m.status = '已结案' THEN 1 ELSE 0 END, m.updated_at DESC
    `).map(mapMatter);
    const clients = rows(db, `
      SELECT c.*, u.name AS owner,
        (SELECT COUNT(*) FROM matters m WHERE m.client_id = c.id) AS matter_count,
        (SELECT COALESCE(SUM(i.amount), 0) FROM invoices i WHERE i.client_id = c.id) AS total_billed,
        (SELECT COALESCE(SUM(i.amount - i.paid_amount), 0) FROM invoices i WHERE i.client_id = c.id) AS outstanding
      FROM clients c
      JOIN users u ON u.id = c.owner_id
      ORDER BY c.status, c.last_contact_at DESC
    `).map(mapClient);
    const workItems = rows(db, `
      SELECT w.*, u.name AS owner
      FROM work_items w JOIN users u ON u.id = w.owner_id
      WHERE w.due_at >= '2026-08-14T00:00:00+08:00'
        AND w.due_at < '2026-08-15T00:00:00+08:00'
      ORDER BY CASE w.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, w.due_at
    `).map(mapWorkItem);
    const leads = rows(db, `
      SELECT l.*, u.name AS owner
      FROM leads l JOIN users u ON u.id = l.owner_id
      ORDER BY CASE l.stage
        WHEN '待签约' THEN 0 WHEN '报价中' THEN 1 WHEN '冲突审查' THEN 2
        WHEN '需求澄清' THEN 3 WHEN '初步接洽' THEN 4 WHEN '已赢单' THEN 5 ELSE 6 END,
        l.next_action_at
    `).map((item) => ({
      id: item.id,
      name: item.name,
      company: item.company,
      source: item.source,
      stage: item.stage,
      estimatedValue: Number(item.estimated_value),
      owner: item.owner,
      nextActionAt: item.next_action_at,
      createdAt: item.created_at,
    }));
    const stats = one(db, `
      SELECT
        (SELECT COUNT(*) FROM users WHERE status = 'active') AS users_total,
        (SELECT COUNT(*) FROM clients) AS clients_total,
        (SELECT COUNT(*) FROM clients WHERE status = 'active') AS active_clients,
        (SELECT COUNT(*) FROM contacts) AS contacts_total,
        (SELECT COUNT(*) FROM matters) AS matters_total,
        (SELECT COUNT(*) FROM matters WHERE status <> '已结案') AS active_matters,
        (SELECT COUNT(*) FROM leads) AS leads_total,
        (SELECT COUNT(*) FROM leads WHERE stage NOT IN ('已赢单', '已失单')) AS open_leads,
        (SELECT COALESCE(SUM(estimated_value), 0) FROM leads WHERE stage NOT IN ('已赢单', '已失单')) AS pipeline_value,
        (SELECT COUNT(*) FROM work_items) AS work_items_total,
        (SELECT COUNT(*) FROM work_items WHERE status <> 'done') AS open_work_items,
        (SELECT COUNT(*) FROM invoices) AS invoices_total,
        (SELECT COALESCE(SUM(amount), 0) FROM invoices) AS total_billed,
        (SELECT COALESCE(SUM(amount - paid_amount), 0) FROM invoices WHERE status <> 'paid') AS outstanding,
        (SELECT COALESCE(SUM(minutes), 0) FROM time_entries) AS total_minutes,
        (SELECT COUNT(*) FROM documents) AS documents,
        (SELECT COUNT(*) FROM activities) AS activities
    `);
    const savedSearches = rows(db, "SELECT * FROM saved_searches ORDER BY id").map((item) => ({
      id: item.id,
      title: item.title,
      query: item.query,
      provider: item.provider,
    }));
    const recentSearches = rows(db, "SELECT * FROM knowledge_searches ORDER BY searched_at DESC LIMIT 20").map((item) => ({
      id: String(item.id),
      query: item.query,
      provider: item.provider,
      searchedAt: item.searched_at,
      resultCount: Number(item.result_count),
    }));
    const metaRows = rows(db, "SELECT key, value FROM crm_meta");
    const meta = Object.fromEntries(metaRows.map((item) => [item.key, item.value]));
    return {
      version: Number(meta.dataset_version ?? 2),
      updatedAt: new Date().toISOString(),
      database: {
        engine: "SQLite",
        path: databasePath,
        dataset: meta.dataset_name ?? "律枢案管 CRM Mock 数据集",
        asOfDate: meta.as_of_date ?? "2026-08-14",
      },
      stats: Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, Number(value)])),
      users,
      matters,
      clients,
      leads,
      workItems,
      knowledge: { savedSearches, recentSearches },
    };
  }

  return {
    path: databasePath,
    async getWorkspace() {
      return buildWorkspace();
    },
    async getDatabaseStats() {
      const workspace = await buildWorkspace();
      return { database: workspace.database, stats: workspace.stats };
    },
    async getMatterContext(matterId) {
      const db = await open();
      const matterRow = one(db, `
        SELECT m.*, c.name AS client_name, u.name AS owner,
          GROUP_CONCAT(tu.name, '、') AS team_names
        FROM matters m
        JOIN clients c ON c.id = m.client_id
        JOIN users u ON u.id = m.owner_id
        LEFT JOIN matter_team mt ON mt.matter_id = m.id
        LEFT JOIN users tu ON tu.id = mt.user_id
        WHERE m.id = ? GROUP BY m.id
      `, matterId);
      if (!matterRow) return null;
      const matter = mapMatter(matterRow);
      const parties = rows(db, "SELECT name, role, side FROM matter_parties WHERE matter_id = ? ORDER BY side", matterId);
      const documents = rows(db, "SELECT id, name, category, pages, source_id AS sourceId, status, uploaded_at AS uploadedAt FROM documents WHERE matter_id = ? ORDER BY uploaded_at DESC", matterId);
      const deadlines = rows(db, `
        SELECT w.id, w.due_at AS dueAt, w.title, u.name AS owner, w.priority, w.status
        FROM work_items w JOIN users u ON u.id = w.owner_id
        WHERE w.matter_id = ? AND w.kind = 'deadline' AND w.status <> 'done'
        ORDER BY w.due_at LIMIT 12
      `, matterId);
      const activities = rows(db, `
        SELECT a.id, a.type, a.subject, a.detail, a.occurred_at AS occurredAt, u.name AS user
        FROM activities a JOIN users u ON u.id = a.user_id
        WHERE a.matter_id = ? ORDER BY a.occurred_at DESC LIMIT 20
      `, matterId);
      const financials = one(db, `
        SELECT
          COALESCE((SELECT SUM(minutes) FROM time_entries WHERE matter_id = ?), 0) AS minutes,
          COALESCE((SELECT SUM(amount) FROM invoices WHERE matter_id = ?), 0) AS billed,
          COALESCE((SELECT SUM(amount - paid_amount) FROM invoices WHERE matter_id = ?), 0) AS outstanding
      `, matterId, matterId, matterId);
      return { ...matter, parties, documents, deadlines, activities, financials };
    },
    async searchWorkspace({ query, limit = 10, includeClosed = true } = {}) {
      const db = await open();
      const normalizedQuery = requiredText(query, "检索内容", 500);
      const resultLimit = boundedLimit(limit);
      const matterRows = rows(db, `
        SELECT m.*, c.name AS client_name, u.name AS owner,
          COALESCE((SELECT GROUP_CONCAT(mp.name || ' ' || mp.role, '｜') FROM matter_parties mp WHERE mp.matter_id = m.id), '') AS parties_text,
          COALESCE((SELECT GROUP_CONCAT(d.name || ' ' || d.category || ' ' || d.status || ' ' || d.source_id, '｜') FROM documents d WHERE d.matter_id = m.id), '') AS documents_text,
          COALESCE((SELECT GROUP_CONCAT(w.title || ' ' || w.detail, '｜') FROM work_items w WHERE w.matter_id = m.id), '') AS work_items_text,
          COALESCE((SELECT GROUP_CONCAT(a.subject || ' ' || a.detail, '｜') FROM activities a WHERE a.matter_id = m.id), '') AS activities_text
        FROM matters m
        JOIN clients c ON c.id = m.client_id
        JOIN users u ON u.id = m.owner_id
        ${includeClosed ? "" : "WHERE m.status <> '已结案'"}
      `);
      const rankedMatters = matterRows.map((row) => {
        const relevance = scoreWorkspaceRecord([
          { source: "案件名称与案号", text: `${row.title} ${row.number}`, weight: 8 },
          { source: "客户", text: row.client_name, weight: 6 },
          { source: "案件摘要", text: row.summary, weight: 7 },
          { source: "案件类型与阶段", text: `${row.type} ${row.phase} ${row.status}`, weight: 4 },
          { source: "当事人", text: row.parties_text, weight: 6 },
          { source: "材料索引", text: row.documents_text, weight: 3 },
          { source: "工作事项", text: row.work_items_text, weight: 4 },
          { source: "办理记录", text: row.activities_text, weight: 2 },
          { source: "负责人", text: row.owner, weight: 4 },
        ], normalizedQuery);
        return {
          matterId: row.id,
          matterNumber: row.number,
          title: row.title,
          client: row.client_name,
          type: row.type,
          phase: row.phase,
          status: row.status,
          owner: row.owner,
          amount: Number(row.amount),
          currency: row.currency,
          nextDeadline: row.next_deadline,
          summary: row.summary,
          matchedSources: relevance.matches,
          relevance: relevance.score,
        };
      }).filter((item) => item.relevance > 0).sort((left, right) => right.relevance - left.relevance);

      const clientRows = rows(db, `
        SELECT c.*, u.name AS owner,
          COALESCE((SELECT GROUP_CONCAT(ct.name || ' ' || ct.title, '｜') FROM contacts ct WHERE ct.client_id = c.id), '') AS contacts_text,
          COALESCE((SELECT GROUP_CONCAT(m.number || ' ' || m.title || ' ' || m.summary, '｜') FROM matters m WHERE m.client_id = c.id), '') AS matters_text,
          (SELECT COUNT(*) FROM matters m WHERE m.client_id = c.id) AS matter_count
        FROM clients c JOIN users u ON u.id = c.owner_id
      `);
      const rankedClients = clientRows.map((row) => {
        const relevance = scoreWorkspaceRecord([
          { source: "客户名称", text: row.name, weight: 8 },
          { source: "客户信息", text: `${row.kind} ${row.industry} ${row.region} ${row.risk} ${row.source}`, weight: 4 },
          { source: "联系人", text: `${row.contact_name} ${row.contacts_text}`, weight: 5 },
          { source: "关联案件", text: row.matters_text, weight: 5 },
          { source: "负责人", text: row.owner, weight: 4 },
        ], normalizedQuery);
        return {
          clientId: row.id,
          name: row.name,
          kind: row.kind,
          industry: row.industry,
          region: row.region,
          owner: row.owner,
          risk: row.risk,
          conflictStatus: row.conflict_status,
          linkedMatterCount: Number(row.matter_count),
          matchedSources: relevance.matches,
          relevance: relevance.score,
        };
      }).filter((item) => item.relevance > 0).sort((left, right) => right.relevance - left.relevance);

      const workRows = rows(db, `
        SELECT w.*, u.name AS owner, m.number AS matter_number, m.title AS matter_title, c.name AS client_name
        FROM work_items w
        JOIN users u ON u.id = w.owner_id
        JOIN matters m ON m.id = w.matter_id
        JOIN clients c ON c.id = m.client_id
      `);
      const rankedWorkItems = workRows.map((row) => {
        const relevance = scoreWorkspaceRecord([
          { source: "工作事项", text: `${row.title} ${row.detail}`, weight: 7 },
          { source: "关联案件", text: `${row.matter_number} ${row.matter_title} ${row.client_name}`, weight: 5 },
          { source: "负责人", text: row.owner, weight: 4 },
        ], normalizedQuery);
        return {
          id: row.id,
          matterId: row.matter_id,
          matterNumber: row.matter_number,
          matterTitle: row.matter_title,
          client: row.client_name,
          title: row.title,
          detail: row.detail,
          dueAt: row.due_at,
          owner: row.owner,
          priority: row.priority,
          status: row.status,
          matchedSources: relevance.matches,
          relevance: relevance.score,
        };
      }).filter((item) => item.relevance > 0).sort((left, right) => right.relevance - left.relevance);

      return {
        query: normalizedQuery,
        matters: rankedMatters.slice(0, resultLimit),
        clients: rankedClients.slice(0, resultLimit),
        workItems: rankedWorkItems.slice(0, resultLimit),
        totalMatched: {
          matters: rankedMatters.length,
          clients: rankedClients.length,
          workItems: rankedWorkItems.length,
        },
      };
    },
    async listWorkItems({ dateFrom, dateTo, owner, status = "open", matterId, limit = 100 } = {}) {
      const db = await open();
      const clauses = [];
      const parameters = [];
      if (dateFrom) {
        clauses.push("julianday(w.due_at) >= julianday(?)");
        parameters.push(`${normalizedDate(dateFrom, "开始日期")}T00:00:00+08:00`);
      }
      if (dateTo) {
        clauses.push("julianday(w.due_at) <= julianday(?)");
        parameters.push(`${normalizedDate(dateTo, "结束日期")}T23:59:59+08:00`);
      }
      if (owner) {
        const normalizedOwner = requiredText(owner, "负责人", 80);
        clauses.push("(u.id = ? OR u.name = ?)");
        parameters.push(normalizedOwner, normalizedOwner);
      }
      if (matterId) {
        clauses.push("w.matter_id = ?");
        parameters.push(requiredText(matterId, "案件", 160));
      }
      if (status === "open") clauses.push("w.status <> 'done'");
      else if (["todo", "doing", "done"].includes(status)) {
        clauses.push("w.status = ?");
        parameters.push(status);
      } else if (status !== "all") {
        throw inputError("不支持的工作项状态");
      }
      const items = rows(db, `
        SELECT w.*, u.name AS owner, m.number AS matter_number, m.title AS matter_title,
          m.status AS matter_status, c.name AS client_name
        FROM work_items w
        JOIN users u ON u.id = w.owner_id
        JOIN matters m ON m.id = w.matter_id
        JOIN clients c ON c.id = m.client_id
        ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
        ORDER BY w.due_at,
          CASE w.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END
        LIMIT ?
      `, ...parameters, boundedLimit(limit, 100, 500)).map((row) => ({
        ...mapWorkItem(row),
        matterNumber: row.matter_number,
        matterTitle: row.matter_title,
        matterStatus: row.matter_status,
        client: row.client_name,
      }));
      return items;
    },
    async createClient(input) {
      const db = await open();
      const name = requiredText(input?.name, "客户名称", 120);
      if (one(db, "SELECT id FROM clients WHERE name = ? LIMIT 1", name)) {
        throw inputError(`客户“${name}”已经存在`, 409);
      }

      const owner = resolveOwner(db, input?.owner);
      const contact = requiredText(input?.contact, "主要联系人", 80);
      const phone = requiredText(input?.phone, "联系电话", 40);
      const email = optionalText(input?.email, 160);
      if (email && !/^\S+@\S+\.\S+$/.test(email)) throw inputError("邮箱格式不正确");

      const id = `client-${randomUUID()}`;
      const now = new Date().toISOString();
      const potentialConflicts = findNameConflicts(db, name);
      const conflictStatus = potentialConflicts.length ? "人工复核" : "初筛通过";

      runTransaction(db, () => {
        db.prepare(`
          INSERT INTO clients (
            id, name, kind, industry, region, contact_name, phone, email, owner_id,
            risk, conflict_status, source, status, last_contact_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
        `).run(
          id,
          name,
          requiredText(input?.kind, "客户类型", 60),
          requiredText(input?.industry, "所属行业", 80),
          requiredText(input?.region, "所在地区", 80),
          contact,
          phone,
          email,
          owner.id,
          potentialConflicts.length ? "重点关注" : "正常",
          conflictStatus,
          requiredText(input?.source, "客户来源", 80),
          now,
          now,
        );
        db.prepare("INSERT INTO contacts (id, client_id, name, title, phone, email, is_primary) VALUES (?, ?, ?, ?, ?, ?, 1)")
          .run(`contact-${randomUUID()}`, id, contact, "主要联系人", phone, email);
        db.prepare("INSERT INTO conflict_checks (id, client_id, matter_id, status, notes, checked_at, checked_by) VALUES (?, ?, NULL, ?, ?, ?, ?)")
          .run(
            `conflict-${randomUUID()}`,
            id,
            potentialConflicts.length ? "review" : "cleared",
            potentialConflicts.length
              ? `发现 ${potentialConflicts.length} 条名称相近记录，需完成正式利益冲突审查。`
              : "名称初筛未发现直接匹配；正式接案仍需按律所流程确认。",
            now,
            owner.id,
          );
        db.prepare("INSERT INTO activities (id, client_id, matter_id, type, subject, detail, occurred_at, user_id) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)")
          .run(`activity-${randomUUID()}`, id, "client-created", "新建客户档案", `${owner.name} 创建客户并登记主要联系人 ${contact}`, now, owner.id);
      });

      const workspace = await buildWorkspace();
      return {
        workspace,
        client: workspace.clients.find((item) => item.id === id),
        conflictCheck: { status: conflictStatus, matches: potentialConflicts },
      };
    },
    async createMatter(input) {
      const db = await open();
      const clientId = requiredText(input?.clientId, "委托客户", 120);
      const client = one(db, "SELECT id, name FROM clients WHERE id = ? AND status = 'active' LIMIT 1", clientId);
      if (!client) throw inputError("所选客户不存在或已停用");
      const owner = resolveOwner(db, input?.owner);
      const title = requiredText(input?.title, "案件名称", 160);
      const counterparty = requiredText(input?.counterparty, "相对方", 160);
      const summary = requiredText(input?.summary, "案情摘要", 1_200);
      const nextDeadline = normalizedDate(input?.nextDeadline, "下一期限");
      const amount = positiveMoney(input?.amount, "标的金额");
      const now = new Date().toISOString();
      const year = new Date().getFullYear();
      const id = `matter-${randomUUID()}`;
      const number = nextMatterNumber(db, year);
      const potentialConflicts = findNameConflicts(db, counterparty)
        .filter((item) => item.name !== client.name);
      const workDue = new Date(Date.now() + 24 * 60 * 60 * 1_000).toISOString();

      runTransaction(db, () => {
        db.prepare(`
          INSERT INTO matters (
            id, number, title, client_id, type, phase, status, amount, currency,
            materials, missing_evidence, next_deadline, owner_id, updated_at, opened_at, closed_at, summary
          ) VALUES (?, ?, ?, ?, ?, ?, '审查中', ?, 'CNY', 0, 4, ?, ?, ?, ?, NULL, ?)
        `).run(
          id,
          number,
          title,
          client.id,
          requiredText(input?.type, "业务类型", 100),
          requiredText(input?.phase, "办理阶段", 80),
          amount,
          nextDeadline,
          owner.id,
          now,
          now.slice(0, 10),
          summary,
        );
        db.prepare("INSERT INTO matter_team (matter_id, user_id, role) VALUES (?, ?, ?)")
          .run(id, owner.id, "主办律师");
        db.prepare("INSERT INTO matter_parties (id, matter_id, name, role, side) VALUES (?, ?, ?, ?, ?)")
          .run(`party-${randomUUID()}`, id, client.name, "委托人", "client");
        db.prepare("INSERT INTO matter_parties (id, matter_id, name, role, side) VALUES (?, ?, ?, ?, ?)")
          .run(`party-${randomUUID()}`, id, counterparty, "相对方", "opposing");
        db.prepare("INSERT INTO conflict_checks (id, client_id, matter_id, status, notes, checked_at, checked_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(
            `conflict-${randomUUID()}`,
            client.id,
            id,
            potentialConflicts.length ? "review" : "cleared",
            potentialConflicts.length
              ? `相对方“${counterparty}”命中 ${potentialConflicts.length} 条历史记录，需合伙人人工复核。`
              : `相对方“${counterparty}”未命中直接名称冲突；正式接案仍需审批。`,
            now,
            owner.id,
          );
        db.prepare(`
          INSERT INTO work_items (id, matter_id, kind, title, detail, due_at, owner_id, priority, status, created_at)
          VALUES (?, ?, 'review', ?, ?, ?, ?, 'high', 'todo', ?)
        `).run(
          `work-${randomUUID()}`,
          id,
          "完成新案初筛与利益冲突复核",
          potentialConflicts.length
            ? `发现 ${potentialConflicts.length} 条潜在冲突记录；同时确认委托材料、管辖和关键期限。`
            : "确认委托材料、相对方、管辖、关键期限与首轮补证清单。",
          workDue,
          owner.id,
          now,
        );
        db.prepare("INSERT INTO activities (id, client_id, matter_id, type, subject, detail, occurred_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(`activity-${randomUUID()}`, client.id, id, "matter-created", "新建案件", `${owner.name} 创建案件 ${number} 并登记相对方 ${counterparty}`, now, owner.id);
      });

      const workspace = await buildWorkspace();
      return {
        workspace,
        matter: workspace.matters.find((item) => item.id === id),
        conflictCheck: {
          status: potentialConflicts.length ? "人工复核" : "初筛通过",
          matches: potentialConflicts,
        },
      };
    },
    async createLead(input) {
      const db = await open();
      const owner = resolveOwner(db, input?.owner);
      const id = `lead-${randomUUID()}`;
      const now = new Date().toISOString();
      const nextActionDate = normalizedDate(input?.nextActionAt, "下次行动日期");
      db.prepare(`
        INSERT INTO leads (id, name, company, source, stage, estimated_value, owner_id, next_action_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        requiredText(input?.name, "联系人", 80),
        requiredText(input?.company, "潜在客户", 140),
        requiredText(input?.source, "线索来源", 80),
        requiredText(input?.stage, "商机阶段", 60),
        positiveMoney(input?.estimatedValue, "预计金额"),
        owner.id,
        `${nextActionDate}T10:00:00+08:00`,
        now,
      );
      const workspace = await buildWorkspace();
      return { workspace, lead: workspace.leads.find((item) => item.id === id) };
    },
    async importMatterMaterials(matterId, inputMaterials) {
      const db = await open();
      const normalizedMatterId = requiredText(matterId, "案件", 160);
      const matter = one(db, "SELECT id, number, client_id, owner_id FROM matters WHERE id = ? LIMIT 1", normalizedMatterId);
      if (!matter) throw inputError("所选案件不存在", 404);
      if (!Array.isArray(inputMaterials) || inputMaterials.length === 0) throw inputError("请选择需要导入的资料");
      if (inputMaterials.length > 20) throw inputError("单次最多导入 20 份资料");
      const now = new Date().toISOString();
      const materials = inputMaterials.map((item) => {
        const size = Math.round(Number(item?.size ?? 0));
        if (!Number.isFinite(size) || size < 0 || size > 25 * 1_048_576) throw inputError("单个资料不能超过 25 MB");
        const id = `document-${randomUUID()}`;
        return {
          id,
          name: requiredText(item?.name, "资料名称", 180),
          category: requiredText(item?.category, "资料分类", 80),
          mimeType: optionalText(item?.mimeType, 120),
          size,
          note: optionalText(item?.note, 500),
          sourceId: `${matter.number}-UPLOAD-${id.slice(-8).toUpperCase()}`,
          status: "已导入",
          uploadedAt: now,
        };
      });

      runTransaction(db, () => {
        const insertDocument = db.prepare("INSERT INTO documents (id, matter_id, name, category, status, pages, source_id, uploaded_at) VALUES (?, ?, ?, ?, '已导入', ?, ?, ?)");
        for (const material of materials) {
          insertDocument.run(
            material.id,
            matter.id,
            material.name,
            material.category,
            Math.max(1, Math.ceil(material.size / 500_000)),
            material.sourceId,
            now,
          );
        }
        db.prepare("UPDATE matters SET materials = materials + ?, updated_at = ? WHERE id = ?")
          .run(materials.length, now, matter.id);
        db.prepare("INSERT INTO activities (id, client_id, matter_id, type, subject, detail, occurred_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(
            `activity-${randomUUID()}`,
            matter.client_id,
            matter.id,
            "document-upload",
            `导入 ${materials.length} 份案件资料`,
            materials.map((item) => item.name).join("、").slice(0, 1_000),
            now,
            matter.owner_id,
          );
      });

      return { workspace: await buildWorkspace(), materials };
    },
    async updateWorkItem(workItemId, patch) {
      const db = await open();
      const allowedStatuses = new Set(["todo", "doing", "done"]);
      if (!allowedStatuses.has(patch?.status)) throw new Error("不支持的工作项状态");
      const result = db.prepare("UPDATE work_items SET status = ? WHERE id = ?").run(patch.status, workItemId);
      if (result.changes === 0) throw new Error(`工作项不存在：${workItemId}`);
      return { workspace: await buildWorkspace(), workItem: { id: workItemId, status: patch.status } };
    },
    async recordKnowledgeSearch({ query, provider, resultCount }) {
      const db = await open();
      db.prepare("INSERT INTO knowledge_searches (query, provider, result_count, searched_at) VALUES (?, ?, ?, ?)")
        .run(query, provider, Number(resultCount), new Date().toISOString());
      return buildWorkspace();
    },
    async close() {
      if (!database) return;
      database.close();
      database = undefined;
      ready = undefined;
    },
  };
}
