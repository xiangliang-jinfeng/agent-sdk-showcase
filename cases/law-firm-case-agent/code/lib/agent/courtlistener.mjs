const MCP_URL = "https://mcp.courtlistener.com/";
const REST_URL = "https://www.courtlistener.com/api/rest/v4/search/";

export class CourtListenerConfigurationError extends Error {
  constructor() {
    super("CourtListener 尚未授权。请在本机配置 COURTLISTENER_API_TOKEN 后重新启动应用。");
    this.name = "CourtListenerConfigurationError";
    this.statusCode = 428;
  }
}

export function getCourtListenerStatus() {
  const configured = Boolean(process.env.COURTLISTENER_API_TOKEN);
  return {
    id: "courtlistener",
    name: "CourtListener",
    jurisdiction: "美国联邦及州法院",
    transport: "Streamable HTTP MCP",
    mcpUrl: MCP_URL,
    configured,
    status: configured ? "ready" : "needs-credentials",
    auth: configured ? "API Token（仅保存在本机环境）" : "需要免费的 CourtListener API Token",
    capabilities: ["判例检索", "案卷检索", "引用核验", "法官检索"],
  };
}

export function getChinaCaseProviderStatus() {
  const configured = Boolean(process.env.LVSHU_LEGAL_RESEARCH_MCP_URL);
  return {
    id: "china-case-law",
    name: "中国案例授权库",
    jurisdiction: "中国大陆",
    transport: "Streamable HTTP MCP",
    configured,
    status: configured ? "ready" : "needs-provider",
    auth: configured ? "已由中国法规检索 MCP 提供" : "待接入律所采购或法院授权接口",
    capabilities: ["人民法院案例库映射", "裁判文书检索", "效力与来源核验"],
  };
}

export function courtListenerMcpConfig() {
  const token = process.env.COURTLISTENER_API_TOKEN;
  if (!token) return null;
  return {
    type: "http",
    url: process.env.LVSHU_COURTLISTENER_MCP_URL || MCP_URL,
    headers: { Authorization: `Token ${token}` },
  };
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCitation(value) {
  if (Array.isArray(value)) return value.filter(Boolean).join("; ");
  return cleanText(value);
}

function normalizeResult(item, index) {
  const absoluteUrl = item.absolute_url || item.resource_uri || "";
  const url = absoluteUrl.startsWith("http")
    ? absoluteUrl
    : `https://www.courtlistener.com${absoluteUrl}`;
  return {
    id: String(item.cluster_id || item.id || `result-${index}`),
    title: cleanText(item.caseNameFull || item.caseName || item.case_name || item.caption || "未命名案件"),
    court: cleanText(item.court_citation_string || item.court || item.court_id || "法院信息未返回"),
    dateFiled: cleanText(item.dateFiled || item.date_filed || ""),
    citation: normalizeCitation(item.citation || item.citations),
    docketNumber: cleanText(item.docketNumber || item.docket_number || ""),
    snippet: cleanText(item.snippet || item.syllabus || item.summary || ""),
    url,
  };
}

export async function searchCourtListenerCases({ query, limit = 10, court, dateFrom, dateTo, signal } = {}) {
  const token = process.env.COURTLISTENER_API_TOKEN;
  if (!token) throw new CourtListenerConfigurationError();
  const normalizedQuery = String(query ?? "").trim();
  if (normalizedQuery.length < 2) throw new Error("请输入至少两个字符的检索词");

  const url = new URL(REST_URL);
  url.searchParams.set("q", normalizedQuery);
  url.searchParams.set("type", "o");
  url.searchParams.set("order_by", "score desc");
  if (court) url.searchParams.set("court", court);
  if (dateFrom) url.searchParams.set("filed_after", dateFrom);
  if (dateTo) url.searchParams.set("filed_before", dateTo);

  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Token ${token}`,
      "User-Agent": "LvshuLegalAgent/0.2 (local desktop legal research)",
    },
    signal,
  });
  if (!response.ok) {
    const detail = cleanText((await response.text()).slice(0, 600));
    throw new Error(`CourtListener 返回 ${response.status}${detail ? `：${detail}` : ""}`);
  }
  const payload = await response.json();
  const results = (Array.isArray(payload.results) ? payload.results : [])
    .slice(0, Math.max(1, Math.min(Number(limit) || 10, 20)))
    .map(normalizeResult);
  return {
    provider: "CourtListener",
    source: "official-rest",
    query: normalizedQuery,
    resultCount: Number(payload.count ?? results.length),
    results,
    searchedAt: new Date().toISOString(),
    notice: "真实结果来自 CourtListener。该库覆盖美国判例，不替代中国法检索；引用前仍需律师核验原文、管辖区与现行效力。",
  };
}
