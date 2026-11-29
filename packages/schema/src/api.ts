import { z } from "zod";
import type { AgentRole, OverlayMode } from "./enums";
import type {
  Account,
  Agent,
  BankAccount,
  ContextItem,
  Counterparty,
  DecisionTrace,
  Department,
  Entity,
  IntercompanyTxn,
  Invoice,
  JournalEntry,
  JournalLine,
  Obligation,
  Payment,
  RiskAlert,
  Task,
} from "./records";

/** ---------- L0: group campus ---------- */

export interface EntityMapNode {
  entity: Entity;
  /** Building height driver. */
  revenue: number;
  expenses: number;
  cash: number;
  /** Months of runway; drives building colour. */
  runway_months: number | null;
  net_burn_per_month: number;
  open_approvals: number;
  open_alerts: number;
  max_risk_score: number;
  /** Nearest compliance deadline, for the compliance overlay. */
  days_to_next_obligation: number | null;
  departments: number;
  agents_enabled: number;
}

export interface MoneyLink {
  id: string;
  from_entity: string;
  to_entity: string;
  amount: number;
  type: IntercompanyTxn["type"];
  count: number;
}

export interface GroupMapResponse {
  group: { id: string; name: string; base_currency: string };
  entities: EntityMapNode[];
  links: MoneyLink[];
  consolidated: {
    cash: number;
    revenue: number;
    expenses: number;
    profit: number;
    /** After inter-company eliminations. */
    eliminated: number;
    open_approvals: number;
    open_alerts: number;
  };
  top_risks: RiskAlert[];
  upcoming_obligations: Obligation[];
}

/** ---------- L1: company ---------- */

export interface DepartmentMapNode {
  department: Department;
  agents: AgentMapNode[];
  kpis: Record<string, string>;
  budget: { budget_amount: number; actual_amount: number } | null;
  open_tasks: number;
  alerts: number;
}

export interface EntityMapResponse {
  entity: Entity;
  pnl: { revenue: number; expenses: number; profit: number };
  cash: number;
  bank_accounts: BankAccount[];
  departments: DepartmentMapNode[];
  open_approvals: number;
  obligations: Obligation[];
  alerts: RiskAlert[];
}

/** ---------- L2 / L3: department + agent room ---------- */

export interface AgentMapNode {
  agent: Agent;
  role: AgentRole;
  title: string;
  mvp: string;
  queue: number;
  alerts: number;
  enabled: boolean;
}

export interface AgentRoomResponse {
  agent: Agent;
  title: string;
  does: string;
  human_owns: string;
  mvp: string;
  queue: Task[];
  traces: DecisionTrace[];
  memories: ContextItem[];
  /** Vendors / customers this agent has touched — the room's node graph. */
  nodes: Array<{
    counterparty: Counterparty;
    exposure: number;
    invoices: number;
    risk_score: number;
  }>;
  kpis: Record<string, string>;
}

/** ---------- L4: single item ---------- */

export interface ItemTraceNode {
  id: string;
  kind: "invoice" | "payment" | "entry" | "task" | "trace" | "document" | "memory" | "alert";
  label: string;
  detail: string;
  at: string;
}

export interface ItemResponse {
  kind: "invoice" | "payment" | "entry" | "alert";
  id: string;
  title: string;
  record: Record<string, unknown>;
  /** Who created it, which agents touched it, which docs back it. */
  trace: ItemTraceNode[];
  task: Task | null;
  documents: ContextItem[];
  lines?: Array<JournalLine & { account: Account | null }>;
  entry?: JournalEntry;
  invoice?: Invoice;
  payment?: Payment;
  alert?: RiskAlert;
}

/** ---------- overlays ---------- */

export interface OverlayResponse {
  mode: OverlayMode;
  /** Particle streams for the cash overlay, risk paths for risk mode. */
  flows: Array<{
    id: string;
    from: string;
    to: string;
    amount: number;
    kind: "intercompany" | "vendor" | "customer" | "mule";
    label: string;
  }>;
  /** node id -> 0..1 heat, used to recolour the existing scene. */
  heat: Record<string, number>;
  legend: Array<{ label: string; value: string; color: string }>;
}

/** ---------- time scrubber ---------- */

export interface ReplayDay {
  day: number;
  date: string;
  inflow: number;
  outflow: number;
  cash_by_entity: Record<string, number>;
  alerts: RiskAlert[];
  events: number;
}

export interface ReplayResponse {
  days: ReplayDay[];
}

/** ---------- approvals ---------- */

export const DecisionRequest = z.object({
  decision: z.enum(["approve", "reject"]),
  actor: z.string().min(1),
  note: z.string().default(""),
});
export type DecisionRequest = z.infer<typeof DecisionRequest>;

export interface DecisionResponse {
  ok: boolean;
  task: Task | null;
  message: string;
  guardrail: string | null;
  /** Ids the decision posted (entry, payment, elimination). */
  effects: Record<string, string>;
}

/** ---------- Ask Finance ---------- */

export const AskRequest = z.object({
  question: z.string().min(1),
  group_id: z.string(),
  /** The 3D level the question was asked from scopes the answer. */
  entity_id: z.string().nullable().default(null),
  role: z.string().nullable().default(null),
  actor: z.string().default("founder@fincrew.dev"),
});
export type AskRequest = z.infer<typeof AskRequest>;

export interface Citation {
  ref: string;
  title: string;
  kind: string;
  scope: string;
}

export interface AskResponse {
  answer: string;
  citations: Citation[];
  /** Actions the agent proposes; rendered as approval cards. */
  proposals: Array<{
    task_id: string;
    type: string;
    title: string;
    summary: string;
  }>;
  /** "claude" when an LLM answered, "heuristic" when running keyless. */
  engine: "claude" | "heuristic";
  agent_role: string;
}

/** ---------- websocket ---------- */

export type WsEvent =
  | { type: "alert"; alert: RiskAlert }
  | { type: "task"; task: Task }
  | { type: "task_decided"; task: Task }
  | { type: "queue"; agent_id: string; count: number }
  | { type: "replay"; day: ReplayDay }
  | { type: "trace"; trace: DecisionTrace }
  | { type: "hello"; at: string };

/** ---------- search (Ctrl+K) ---------- */

export interface SearchHit {
  id: string;
  kind: "entity" | "department" | "agent" | "counterparty" | "invoice" | "payment" | "alert";
  label: string;
  sublabel: string;
  /** Deep link path the camera flies to. */
  path: string;
}
