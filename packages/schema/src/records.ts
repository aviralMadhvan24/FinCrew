import { z } from "zod";
import {
  AccountType,
  AgentRole,
  AlertStatus,
  ContextScope,
  CounterpartyType,
  EntryStatus,
  ObligationType,
  PaymentStatus,
  TaskStatus,
  TaskType,
} from "./enums";

/** Amounts are integer paise (see money.ts). */
const Paise = z.number().int();
const Id = z.string().min(1);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

export const Group = z.object({
  id: Id,
  name: z.string(),
  base_currency: z.string().default("INR"),
});
export type Group = z.infer<typeof Group>;

export const Entity = z.object({
  id: Id,
  group_id: Id,
  name: z.string(),
  gstin: z.string().nullable(),
  pan: z.string().nullable(),
  fiscal_year_start: IsoDate,
  /** 3D map: building footprint position on the campus. */
  map_x: z.number().default(0),
  map_z: z.number().default(0),
});
export type Entity = z.infer<typeof Entity>;

export const Department = z.object({
  id: Id,
  entity_id: Id,
  name: z.string(),
  /** Floor index in the building, 0 = ground. */
  floor: z.number().int(),
});
export type Department = z.infer<typeof Department>;

export const Agent = z.object({
  id: Id,
  entity_id: Id,
  department_id: Id,
  role: AgentRole,
  enabled: z.boolean(),
});
export type Agent = z.infer<typeof Agent>;

export const User = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
});
export type User = z.infer<typeof User>;

export const RoleBinding = z.object({
  id: Id,
  user_id: Id,
  scope: ContextScope,
  scope_id: Id,
  /** e.g. approver, viewer, maker, group_cfo */
  permission: z.string(),
});
export type RoleBinding = z.infer<typeof RoleBinding>;

export const Account = z.object({
  id: Id,
  entity_id: Id,
  code: z.string(),
  name: z.string(),
  type: AccountType,
  parent_id: Id.nullable(),
});
export type Account = z.infer<typeof Account>;

export const JournalEntry = z.object({
  id: Id,
  entity_id: Id,
  date: IsoDate,
  memo: z.string(),
  /** agent:<role> | import:<file> | human:<user> */
  source: z.string(),
  status: EntryStatus,
  idempotency_key: z.string(),
  created_by: z.string(),
  approved_by: z.string().nullable(),
  /** Set on the elimination entry that cancels an inter-company pair. */
  eliminates_txn_id: Id.nullable().default(null),
});
export type JournalEntry = z.infer<typeof JournalEntry>;

export const JournalLine = z.object({
  id: Id,
  entry_id: Id,
  account_id: Id,
  debit: Paise,
  credit: Paise,
  counterparty_id: Id.nullable(),
});
export type JournalLine = z.infer<typeof JournalLine>;

export const Counterparty = z.object({
  id: Id,
  group_id: Id,
  name: z.string(),
  type: CounterpartyType,
  gstin: z.string().nullable(),
  /** 0-100, from the risk service. Shared across every entity in the group. */
  risk_score: z.number().int().min(0).max(100),
  /** Only set when the counterparty is another entity in the group. */
  entity_id: Id.nullable().default(null),
  payment_terms_days: z.number().int().default(30),
  /** Captured from chat/memory, e.g. "2% if paid within 10 days". */
  early_payment_discount_pct: z.number().nullable().default(null),
  early_payment_discount_days: z.number().int().nullable().default(null),
  onboarded_on: IsoDate,
  kyc_status: z.enum(["verified", "pending", "failed", "none"]).default("none"),
});
export type Counterparty = z.infer<typeof Counterparty>;

export const Invoice = z.object({
  id: Id,
  entity_id: Id,
  counterparty_id: Id,
  /** payable = we owe them; receivable = they owe us. */
  direction: z.enum(["payable", "receivable"]),
  number: z.string(),
  amount: Paise,
  tax_amount: Paise.default(0),
  issue_date: IsoDate,
  due_date: IsoDate,
  po_number: z.string().nullable(),
  doc_url: z.string().nullable(),
  /** sha256 of normalised (vendor, number, amount) — catches duplicates. */
  hash: z.string(),
  status: z.enum(["received", "matched", "scheduled", "paid", "disputed", "duplicate"]),
  /** 0-100 integer, from Doc AI field extraction. */
  extraction_confidence: z.number().int().min(0).max(100).nullable().default(null),
});
export type Invoice = z.infer<typeof Invoice>;

export const PurchaseOrder = z.object({
  id: Id,
  entity_id: Id,
  counterparty_id: Id,
  number: z.string(),
  amount: Paise,
  received: z.boolean(),
  date: IsoDate,
});
export type PurchaseOrder = z.infer<typeof PurchaseOrder>;

export const Payment = z.object({
  id: Id,
  entity_id: Id,
  invoice_id: Id.nullable(),
  counterparty_id: Id,
  amount: Paise,
  scheduled_for: IsoDate,
  status: PaymentStatus,
  idempotency_key: z.string(),
  created_by: z.string(),
  approved_by: z.string().nullable(),
  reason: z.string(),
});
export type Payment = z.infer<typeof Payment>;

export const BankAccount = z.object({
  id: Id,
  entity_id: Id,
  bank_name: z.string(),
  account_no_masked: z.string(),
  balance: Paise,
});
export type BankAccount = z.infer<typeof BankAccount>;

export const BankTxn = z.object({
  id: Id,
  entity_id: Id,
  bank_account_id: Id,
  date: IsoDate,
  amount: Paise,
  /** UPI/NEFT reference or narration. */
  ref: z.string(),
  counterparty_id: Id.nullable(),
  matched_entry_id: Id.nullable(),
});
export type BankTxn = z.infer<typeof BankTxn>;

export const IntercompanyTxn = z.object({
  id: Id,
  group_id: Id,
  from_entity: Id,
  to_entity: Id,
  amount: Paise,
  type: z.enum(["sale", "loan", "service"]),
  date: IsoDate,
  memo: z.string(),
  elimination_entry_id: Id.nullable(),
  status: z.enum(["proposed", "booked", "eliminated"]),
});
export type IntercompanyTxn = z.infer<typeof IntercompanyTxn>;

export const Task = z.object({
  id: Id,
  entity_id: Id,
  agent_id: Id,
  type: TaskType,
  status: TaskStatus,
  title: z.string(),
  /** JSON payload: the proposal the human is approving. */
  payload: z.record(z.unknown()),
  assignee: z.string().nullable(),
  created_at: z.string(),
  decided_at: z.string().nullable(),
  decided_by: z.string().nullable(),
  /** Whoever made the thing cannot approve it (segregation of duties). */
  maker: z.string(),
});
export type Task = z.infer<typeof Task>;

export const DecisionTrace = z.object({
  id: Id,
  entity_id: Id,
  agent_id: Id.nullable(),
  task_id: Id.nullable(),
  action: z.string(),
  reason: z.string(),
  /** Meko / ContextStore ids backing the reason, so answers can cite them. */
  meko_refs: z.array(z.string()),
  actor: z.string(),
  created_at: z.string(),
  prev_hash: z.string(),
  hash: z.string(),
});
export type DecisionTrace = z.infer<typeof DecisionTrace>;

export const RiskAlert = z.object({
  id: Id,
  entity_id: Id,
  /** counterparty id, bank account id or device id. */
  subject_id: Id,
  subject_label: z.string(),
  score: z.number().int().min(0).max(100),
  rule_or_model: z.string(),
  status: AlertStatus,
  detail: z.string(),
  /** The hop path that triggered it, for the Risk overlay. */
  path: z.array(z.string()).default([]),
  created_at: z.string(),
});
export type RiskAlert = z.infer<typeof RiskAlert>;

export const Obligation = z.object({
  id: Id,
  entity_id: Id,
  type: ObligationType,
  label: z.string(),
  due_date: IsoDate,
  status: z.enum(["upcoming", "due", "filed", "late"]),
});
export type Obligation = z.infer<typeof Obligation>;

export const Budget = z.object({
  id: Id,
  entity_id: Id,
  department_id: Id,
  period: z.string(),
  budget_amount: Paise,
  actual_amount: Paise,
});
export type Budget = z.infer<typeof Budget>;

export const Device = z.object({
  id: Id,
  fingerprint: z.string(),
  first_seen: IsoDate,
  /** Counterparty ids seen onboarding from this device. */
  linked_counterparties: z.array(Id),
  /** 0-100 integers. */
  liveness_score: z.number().int().min(0).max(100),
  deepfake_score: z.number().int().min(0).max(100),
});
export type Device = z.infer<typeof Device>;

/**
 * Observed money movement between counterparties, from the settlement /
 * Account Aggregator feed. This is what the risk graph walks to find mule
 * chains; the ledger only ever sees our own side of a transaction.
 */
export const SettlementEdge = z.object({
  id: Id,
  group_id: Id,
  from_counterparty: Id,
  to_counterparty: Id,
  amount: Paise,
  date: IsoDate,
  channel: z.enum(["UPI", "IMPS", "NEFT", "RTGS", "wallet"]),
  txn_count: z.number().int().default(1),
});
export type SettlementEdge = z.infer<typeof SettlementEdge>;

export const ContextItem = z.object({
  id: Id,
  kind: z.enum(["document", "memory", "conversation", "trace"]),
  scope: ContextScope,
  scope_id: Id,
  group_id: Id,
  title: z.string(),
  body: z.string(),
  /** doc:<id> | chat:<id> | agent:<role> */
  source: z.string(),
  /** Vendor terms yes, salaries never. Only shareable items promote to group. */
  shareable: z.boolean(),
  role_lock: AgentRole.nullable().default(null),
  created_at: z.string(),
  promoted_from: Id.nullable().default(null),
});
export type ContextItem = z.infer<typeof ContextItem>;

export const StreamEvent = z.object({
  id: Id,
  /** Kafka-shaped: topic + offset, replayable. */
  topic: z.enum(["bank.txn", "invoice.received", "settlement", "agent.event"]),
  offset: z.number().int(),
  day: z.number().int(),
  entity_id: Id,
  payload: z.record(z.unknown()),
});
export type StreamEvent = z.infer<typeof StreamEvent>;
