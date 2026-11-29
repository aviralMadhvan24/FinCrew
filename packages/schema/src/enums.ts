import { z } from "zod";

/** The 13 finance roles from the spec. `mvp` mirrors the spec's MVP column. */
export const AGENT_ROLES = [
  "cfo",
  "controller",
  "accountant",
  "ap",
  "ar",
  "treasury",
  "fpa",
  "tax",
  "payroll",
  "compliance",
  "risk",
  "procurement",
  "ir",
] as const;

export const AgentRole = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof AgentRole>;

export type AgentMvpLevel = "real" | "partial" | "chat-only" | "mock" | "off";

export interface AgentRoleMeta {
  role: AgentRole;
  title: string;
  /** What the agent does (spec column 3). */
  does: string;
  /** What the human keeps (spec column 4). */
  humanOwns: string;
  mvp: AgentMvpLevel;
  /** Department the room lives on in the 3D map. */
  department: string;
}

export const AGENT_ROLE_META: Record<AgentRole, AgentRoleMeta> = {
  cfo: {
    role: "cfo",
    title: "CFO / Head of Finance",
    does: "Weekly brief, runway and scenarios, board-deck drafts, \"can we afford this?\" answers",
    humanOwns: "Strategy, fundraising, sign-off",
    mvp: "chat-only",
    department: "Finance",
  },
  controller: {
    role: "controller",
    title: "Financial Controller",
    does: "Month-end close checklist, entry review, shared chart of accounts, group consolidation and inter-company eliminations",
    humanOwns: "Close approval, judgment calls",
    mvp: "real",
    department: "Finance",
  },
  accountant: {
    role: "accountant",
    title: "Accountant / Bookkeeper",
    does: "Categorise bank and UPI lines, invoice OCR, post entries, bank reconciliation",
    humanOwns: "Flagged edge cases",
    mvp: "partial",
    department: "Finance",
  },
  ap: {
    role: "ap",
    title: "Accounts Payable",
    does: "Match invoice ↔ PO ↔ receipt, catch duplicates, schedule payments for discounts and cash",
    humanOwns: "Approving every payment",
    mvp: "real",
    department: "Finance",
  },
  ar: {
    role: "ar",
    title: "Accounts Receivable / Credit Control",
    does: "Raise invoices, WhatsApp and email reminders, customer credit scores, collection forecast",
    humanOwns: "Disputes, write-offs",
    mvp: "mock",
    department: "Finance",
  },
  treasury: {
    role: "treasury",
    title: "Treasury",
    does: "Daily cash across banks and companies, 13-week forecast, idle-cash and inter-company loan suggestions",
    humanOwns: "Moving money, bank relationships",
    mvp: "real",
    department: "Finance",
  },
  fpa: {
    role: "fpa",
    title: "FP&A",
    does: "Budgets per company and department, budget vs. actual, forecasts, unit economics",
    humanOwns: "Targets",
    mvp: "mock",
    department: "Finance",
  },
  tax: {
    role: "tax",
    title: "Tax",
    does: "GST purchase-register reconciliation, TDS deductions and deadlines, advance tax, transfer-pricing notes",
    humanOwns: "Filing (with a CA)",
    mvp: "mock",
    department: "Finance",
  },
  payroll: {
    role: "payroll",
    title: "Payroll",
    does: "Salary runs, PF/ESI/PT, reimbursements, payslips, full-and-final",
    humanOwns: "Salary approval",
    mvp: "off",
    department: "HR",
  },
  compliance: {
    role: "compliance",
    title: "Compliance / Company Secretary",
    does: "ROC calendar, board minutes from chat, regulatory circular tracking",
    humanOwns: "Signing filings",
    mvp: "mock",
    department: "Finance",
  },
  risk: {
    role: "risk",
    title: "Risk, Fraud & Internal Audit",
    does: "Vendor and customer KYC, payment anomaly and mule detection, segregation-of-duties checks, continuous audit",
    humanOwns: "Investigations",
    mvp: "real",
    department: "Finance",
  },
  procurement: {
    role: "procurement",
    title: "Procurement & Spend",
    does: "Purchase requests, vendor onboarding, renewal alerts, cross-company spend",
    humanOwns: "Vendor choice",
    mvp: "off",
    department: "Procurement",
  },
  ir: {
    role: "ir",
    title: "Investor Relations",
    does: "Investor update drafts, cap table and ESOPs, data room from the knowledge base",
    humanOwns: "Investor conversations",
    mvp: "off",
    department: "Finance",
  },
};

/** Context scopes. The permission filter runs before retrieval, never after. */
export const ContextScope = z.enum(["group", "entity", "role", "private"]);
export type ContextScope = z.infer<typeof ContextScope>;

export const TaskType = z.enum([
  "approve_payment",
  "approve_journal_entry",
  "approve_intercompany_loan",
  "approve_filing",
  "review_extraction",
  "investigate_alert",
  "close_checklist_item",
]);
export type TaskType = z.infer<typeof TaskType>;

export const TaskStatus = z.enum(["open", "approved", "rejected", "blocked", "done"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const EntryStatus = z.enum(["proposed", "posted", "rejected"]);
export type EntryStatus = z.infer<typeof EntryStatus>;

export const PaymentStatus = z.enum([
  "proposed",
  "scheduled",
  "approved",
  "paid",
  "blocked",
  "rejected",
]);
export type PaymentStatus = z.infer<typeof PaymentStatus>;

export const AccountType = z.enum(["asset", "liability", "equity", "income", "expense"]);
export type AccountType = z.infer<typeof AccountType>;

export const CounterpartyType = z.enum(["vendor", "customer", "both", "bank", "employee"]);
export type CounterpartyType = z.infer<typeof CounterpartyType>;

export const ObligationType = z.enum(["GST", "TDS", "ROC", "AdvanceTax", "PF", "ESI"]);
export type ObligationType = z.infer<typeof ObligationType>;

export const AlertStatus = z.enum(["open", "investigating", "confirmed", "dismissed", "reported"]);
export type AlertStatus = z.infer<typeof AlertStatus>;

/** 3D map drill-down levels, L0 (group campus) → L4 (single item). */
export const MapLevel = z.enum(["group", "entity", "department", "agent", "item"]);
export type MapLevel = z.infer<typeof MapLevel>;

export const OverlayMode = z.enum(["cash", "risk", "compliance", "context"]);
export type OverlayMode = z.infer<typeof OverlayMode>;

/** Only these tools can mutate money or the books. No raw SQL from an LLM. */
export const AgentToolName = z.enum([
  "propose_payment",
  "propose_journal_entry",
  "propose_intercompany_loan",
  "flag_risk",
  "draft_filing",
  "write_memory",
  "search_context",
]);
export type AgentToolName = z.infer<typeof AgentToolName>;
