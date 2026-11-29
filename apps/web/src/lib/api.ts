import type {
  AgentRoleMeta,
  AgentRoomResponse,
  AskResponse,
  ContextItem,
  DecisionResponse,
  EntityMapResponse,
  GroupMapResponse,
  ItemResponse,
  Obligation,
  OverlayMode,
  OverlayResponse,
  ReplayResponse,
  RiskAlert,
  SearchHit,
  Task,
} from "@fincrew/schema";

export const GROUP_ID = "grp_rishi";

export const GATEWAY =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") || "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${GATEWAY}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const message =
      (body as { message?: string; error?: string } | null)?.message ??
      (body as { error?: string } | null)?.error ??
      `${res.status} ${res.statusText}`;
    throw new ApiError(message, res.status, body);
  }
  return body as T;
}

/* ------------------------------------------------------------------ reads */

export interface HealthResponse {
  ok: boolean;
  today: string;
  db: string;
  context_store: string;
  group: { id: string; name: string } | null;
  audit_chain: { ok: boolean; length: number; broken_at: string | null; tip_hash: string };
  seeded: boolean;
  hint?: string;
}

export const api = {
  health: () => request<HealthResponse>("/api/health"),
  groupMap: () => request<GroupMapResponse>(`/api/map/group/${GROUP_ID}`),
  entityMap: (entityId: string) => request<EntityMapResponse>(`/api/map/entity/${entityId}`),
  agentRoom: (agentId: string) => request<AgentRoomResponse>(`/api/map/agent/${agentId}`),
  item: (kind: string, id: string) => request<ItemResponse>(`/api/map/item/${kind}/${id}`),
  overlay: (mode: OverlayMode) =>
    request<OverlayResponse>(`/api/map/overlay/${GROUP_ID}/${mode}`),
  replay: () => request<ReplayResponse>(`/api/map/replay/${GROUP_ID}`),
  search: (q: string) =>
    request<SearchHit[]>(`/api/map/search/${GROUP_ID}?q=${encodeURIComponent(q)}`),

  tasks: (params: Record<string, string | undefined> = {}) => {
    const search = new URLSearchParams({ group_id: GROUP_ID });
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
    return request<Task[]>(`/api/tasks?${search.toString()}`);
  },
  decide: (taskId: string, decision: "approve" | "reject", actor: string, note = "") =>
    request<DecisionResponse>(`/api/tasks/${taskId}/decision`, {
      method: "POST",
      body: JSON.stringify({ decision, actor, note }),
    }),

  alerts: (params: Record<string, string | undefined> = {}) => {
    const search = new URLSearchParams({ group_id: GROUP_ID, limit: "50" });
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
    return request<RiskAlert[]>(`/api/risk/alerts?${search.toString()}`);
  },
  riskScan: () => request<RiskScanResponse>(`/api/risk/scan/${GROUP_ID}`, { method: "POST" }),
  riskCase: (subjectId: string) => request<RiskCaseResponse>(`/api/risk/case/${GROUP_ID}/${subjectId}`),
  riskGraph: () => request<RiskGraphResponse>(`/api/risk/graph/${GROUP_ID}`),
  setAlertStatus: (alertId: string, status: string) =>
    request<RiskAlert>(`/api/risk/alerts/${alertId}/status`, {
      method: "POST",
      body: JSON.stringify({ status }),
    }),

  consolidation: () => request<ConsolidationResponse>(`/api/ledger/consolidation/${GROUP_ID}`),
  series: (entityId: string) => request<MonthPoint[]>(`/api/ledger/series/${entityId}`),
  entries: (entityId?: string) =>
    request<LedgerEntry[]>(
      `/api/ledger/entries?limit=40${entityId ? `&entity_id=${entityId}` : ""}`,
    ),
  reconciliation: (entityId: string) =>
    request<ReconciliationResponse>(`/api/ledger/reconciliation/${entityId}`),
  intercompany: () => request<IntercompanyTxnRow[]>(`/api/ledger/intercompany/${GROUP_ID}`),
  invoices: (entityId: string, direction?: "payable" | "receivable") =>
    request<InvoiceRow[]>(
      `/api/invoices?entity_id=${entityId}${direction ? `&direction=${direction}` : ""}`,
    ),
  payments: (entityId: string) => request<PaymentRow[]>(`/api/payments?entity_id=${entityId}`),
  counterparties: () => request<CounterpartyRow[]>(`/api/counterparties/${GROUP_ID}`),
  obligations: (entityId: string) => request<Obligation[]>(`/api/obligations/${entityId}`),
  budgets: (entityId: string) => request<BudgetRow[]>(`/api/budgets/${entityId}`),
  bank: (entityId: string) => request<BankResponse>(`/api/bank/${entityId}`),

  traces: (params: Record<string, string | undefined> = {}) => {
    const search = new URLSearchParams({ limit: "60" });
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
    return request<TraceRow[]>(`/api/audit/traces?${search.toString()}`);
  },
  verifyChain: () => request<HealthResponse["audit_chain"]>("/api/audit/verify"),

  contextItems: (params: Record<string, string | undefined> = {}) => {
    const search = new URLSearchParams({ group_id: GROUP_ID, limit: "200" });
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
    return request<ContextItem[]>(`/api/agents/context?${search.toString()}`);
  },
  writeMemory: (body: {
    scope: string;
    scope_id: string;
    title: string;
    body: string;
    shareable: boolean;
    actor: string;
  }) =>
    request<{
      ok: boolean;
      message: string;
      created: Record<string, string>;
      injection_warning: string[] | null;
    }>("/api/agents/context/memory", {
      method: "POST",
      body: JSON.stringify({ ...body, group_id: GROUP_ID, source: "chat:web" }),
    }),

  agentCatalog: () =>
    request<{ roles: AgentRoleMeta[]; instances: AgentInstance[] }>(
      `/api/agents/catalog?group_id=${GROUP_ID}`,
    ),
  agentStatus: () => request<AgentServiceStatus>("/api/agents/status"),
  runAgent: (role: string, entityId: string) =>
    request<AgentRunResponse>(`/api/agents/run/${role}`, {
      method: "POST",
      body: JSON.stringify({ entity_id: entityId, group_id: GROUP_ID }),
    }),
  chatHistory: (entityId?: string | null, limit = 20) => {
    const search = new URLSearchParams({ group_id: GROUP_ID, limit: String(limit) });
    if (entityId) search.set("entity_id", entityId);
    return request<ChatTurn[]>(`/api/context/chat/history?${search.toString()}`);
  },
  ask: (body: { question: string; entity_id?: string | null; role?: string | null }) =>
    request<AskResponse & { stored?: { conversation_item_id: string; meko_message_id: string | null } | null }>("/api/agents/ask", {
      method: "POST",
      body: JSON.stringify({ ...body, group_id: GROUP_ID, actor: "founder@fincrew.dev" }),
    }),
};

/* ---------------------------------------------------- response row shapes */

/** One recorded chat turn, from the conversation store. */
export interface ChatTurn {
  id: string;
  question: string;
  answer: string;
  actor: string;
  scope_id: string;
  created_at: string;
}

export interface RiskScanResponse {
  scanned: number;
  alerts: number;
  max_hops: number;
  ms: number;
  findings: Array<{
    subject_id: string;
    subject: string;
    score: number;
    rule: string;
    features: Array<{ name: string; value: string; points: number }>;
    path: string[];
  }>;
}

export interface RiskCaseResponse {
  subject: { id: string; label: string; kind: string; kyc_status: string; first_seen: string };
  score: number;
  features: Array<{ name: string; value: string; points: number }>;
  path: string[];
  path_labels: string[];
  neighbours: Array<{
    direction: "in" | "out";
    node: { id: string; label: string; kind: string };
    amount: number;
    kind: string;
  }>;
}

export interface RiskGraphResponse {
  nodes: Array<{
    id: string;
    label: string;
    kind: string;
    risk_score: number;
    in_amount: number;
    out_amount: number;
    in_degree: number;
    out_degree: number;
    kyc_status: string;
  }>;
  edges: Array<{ from: string; to: string; amount: number; count: number; kind: string }>;
}

export interface ConsolidationResponse {
  group_id: string;
  entities: Array<{
    entity_id: string;
    revenue: number;
    expenses: number;
    profit: number;
    cash: number;
    intercompany_revenue: number;
    intercompany_cost: number;
  }>;
  gross: { revenue: number; expenses: number; cash: number; profit: number };
  eliminated: number;
  pending_elimination: number;
  consolidated: { revenue: number; expenses: number; cash: number; profit: number };
}

export interface MonthPoint {
  month: string;
  revenue: number;
  expenses: number;
  profit: number;
  cash_close: number;
}

export interface LedgerEntry {
  id: string;
  entity_id: string;
  date: string;
  memo: string;
  source: string;
  status: string;
  created_by: string;
  approved_by: string | null;
  lines: Array<{
    id: string;
    debit: number;
    credit: number;
    account: { code: string; name: string; type: string } | null;
  }>;
}

export interface ReconciliationResponse {
  bank_lines: number;
  matched: number;
  unmatched: number;
  unmatched_value: number;
  book_cash: number;
  bank_balance: number;
  difference: number;
}

export interface IntercompanyTxnRow {
  id: string;
  from_entity: string;
  to_entity: string;
  amount: number;
  type: string;
  date: string;
  memo: string;
  status: string;
  elimination_entry_id: string | null;
}

export interface InvoiceRow {
  id: string;
  entity_id: string;
  counterparty_id: string;
  counterparty_name: string;
  counterparty_risk: number;
  direction: "payable" | "receivable";
  number: string;
  amount: number;
  tax_amount: number;
  issue_date: string;
  due_date: string;
  po_number: string | null;
  status: string;
  extraction_confidence: number | null;
  doc_url: string | null;
  /** sha256(supplier, normalised number, amount) — equal hashes are duplicates. */
  hash: string;
}

export interface PaymentRow {
  id: string;
  entity_id: string;
  invoice_id: string | null;
  counterparty_id: string;
  counterparty_name: string;
  amount: number;
  scheduled_for: string;
  status: string;
  created_by: string;
  approved_by: string | null;
  reason: string;
}

export interface CounterpartyRow {
  id: string;
  name: string;
  type: string;
  gstin: string | null;
  risk_score: number;
  kyc_status: string;
  onboarded_on: string;
  exposure: number;
  entity_id: string | null;
}

export interface BudgetRow {
  id: string;
  department_name: string;
  period: string;
  budget_amount: number;
  actual_amount: number;
}

export interface BankResponse {
  accounts: Array<{
    id: string;
    bank_name: string;
    account_no_masked: string;
    balance: number;
  }>;
  transactions: Array<{
    id: string;
    date: string;
    amount: number;
    ref: string;
    matched_entry_id: string | null;
  }>;
}

export interface TraceRow {
  id: string;
  entity_id: string;
  agent_id: string | null;
  task_id: string | null;
  action: string;
  reason: string;
  meko_refs: string[];
  actor: string;
  created_at: string;
  prev_hash: string;
  hash: string;
}

export interface AgentInstance {
  id: string;
  entity_id: string;
  department_id: string;
  role: string;
  enabled: boolean;
  entity_name: string;
  department_name: string;
  queue: number;
}

export interface AgentServiceStatus {
  reachable: boolean;
  url: string;
  detail: {
    engine?: string;
    model?: string | null;
    graph_runtime?: string;
    real_agents?: string[];
    read_only_agents?: string[];
  } | null;
  error?: string;
}

export interface AgentRunResponse {
  role: string;
  entity_id: string;
  engine: string;
  runtime: string;
  narrative: string;
  steps: Array<{ node: string; summary: string; detail: Record<string, unknown> }>;
  proposals: Array<{
    task_id: string | null;
    type: string;
    title: string;
    summary: string;
    ok: boolean;
    guardrail: string | null;
    created: Record<string, string>;
  }>;
  citations: Array<{ ref: string; title: string; kind: string; scope: string }>;
  metrics: Record<string, number | string>;
  warnings: string[];
  error?: string;
  message?: string;
}
