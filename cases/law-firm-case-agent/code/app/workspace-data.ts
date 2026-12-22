import seed from "../shared/workspace-seed.json";

export type Matter = {
  id: string;
  number: string;
  title: string;
  clientId: string;
  type: string;
  phase: string;
  status: string;
  amount: number;
  currency: string;
  materials: number;
  missingEvidence: number;
  nextDeadline: string;
  owner: string;
  team: string[];
  updatedAt: string;
  openedAt?: string;
  summary?: string;
  clientName?: string;
};

export type WorkspaceUser = {
  id: string;
  name: string;
  role: string;
  practiceGroup: string;
};

export type Client = {
  id: string;
  name: string;
  kind: string;
  industry: string;
  contact: string;
  phone: string;
  email: string;
  owner: string;
  risk: string;
  conflictStatus: string;
  lastContactAt: string;
  region?: string;
  source?: string;
  status?: string;
  matterCount?: number;
  totalBilled?: number;
  outstanding?: number;
};

export type Lead = {
  id: string;
  name: string;
  company: string;
  source: string;
  stage: string;
  estimatedValue: number;
  owner: string;
  nextActionAt: string;
  createdAt: string;
};

export type CreateClientInput = {
  name: string;
  kind: string;
  industry: string;
  region: string;
  contact: string;
  phone: string;
  email: string;
  owner: string;
  source: string;
};

export type CreateMatterInput = {
  title: string;
  clientId: string;
  type: string;
  phase: string;
  amount: number;
  nextDeadline: string;
  owner: string;
  counterparty: string;
  summary: string;
};

export type MatterMaterialInput = {
  name: string;
  category: string;
  mimeType: string;
  size: number;
  note: string;
};

export type MatterMaterialRecord = MatterMaterialInput & {
  id: string;
  sourceId: string;
  status: string;
  uploadedAt: string;
};

export type CreateLeadInput = {
  name: string;
  company: string;
  source: string;
  stage: string;
  estimatedValue: number;
  owner: string;
  nextActionAt: string;
};

export type WorkspaceStats = {
  users_total: number;
  clients_total: number;
  active_clients: number;
  contacts_total: number;
  matters_total: number;
  active_matters: number;
  leads_total: number;
  open_leads: number;
  pipeline_value: number;
  work_items_total: number;
  open_work_items: number;
  invoices_total: number;
  total_billed: number;
  outstanding: number;
  total_minutes: number;
  documents: number;
  activities: number;
};

export type WorkItem = {
  id: string;
  matterId: string;
  kind: "deadline" | "client" | "review" | "approval";
  title: string;
  detail: string;
  dueAt: string;
  owner: string;
  priority: "high" | "medium" | "low";
  status: "todo" | "doing" | "done";
};

export type WorkspaceData = {
  version: number;
  updatedAt: string;
  database?: { engine: string; path: string; dataset: string; asOfDate: string };
  stats?: WorkspaceStats;
  users?: WorkspaceUser[];
  matters: Matter[];
  clients: Client[];
  leads?: Lead[];
  workItems: WorkItem[];
  knowledge: {
    savedSearches: Array<{ id: string; title: string; query: string; provider: string }>;
    recentSearches: Array<{ id: string; query: string; provider: string; searchedAt: string; resultCount: number }>;
  };
};

export type LegalCaseResult = {
  id: string;
  title: string;
  court: string;
  dateFiled: string;
  citation: string;
  docketNumber: string;
  snippet: string;
  url: string;
};

export type LegalSearchResponse = {
  provider: "CourtListener";
  source: "official-mcp" | "official-rest";
  query: string;
  resultCount: number;
  results: LegalCaseResult[];
  searchedAt: string;
  notice: string;
};

export const previewWorkspaceData = seed as WorkspaceData;
