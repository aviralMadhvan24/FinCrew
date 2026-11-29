import { z } from "zod";
import { AgentRole, ObligationType } from "./enums";

/**
 * The only writes an agent can perform. Every one of these lands as a
 * `proposed` record plus a task in the approvals inbox — never as posted money.
 */

export const ProposePaymentInput = z.object({
  entity_id: z.string(),
  invoice_id: z.string().nullable().default(null),
  counterparty_id: z.string(),
  /** integer paise */
  amount: z.number().int().positive(),
  scheduled_for: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(1),
  idempotency_key: z.string().min(1),
  context_refs: z.array(z.string()).default([]),
});
export type ProposePaymentInput = z.infer<typeof ProposePaymentInput>;

export const ProposeJournalEntryInput = z.object({
  entity_id: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memo: z.string().min(1),
  lines: z
    .array(
      z.object({
        account_code: z.string(),
        debit: z.number().int().nonnegative().default(0),
        credit: z.number().int().nonnegative().default(0),
        counterparty_id: z.string().nullable().default(null),
      }),
    )
    .min(2),
  idempotency_key: z.string().min(1),
  reason: z.string().min(1),
  context_refs: z.array(z.string()).default([]),
  eliminates_txn_id: z.string().nullable().default(null),
});
export type ProposeJournalEntryInput = z.infer<typeof ProposeJournalEntryInput>;

export const ProposeIntercompanyLoanInput = z.object({
  from_entity: z.string(),
  to_entity: z.string(),
  amount: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memo: z.string(),
  reason: z.string(),
  idempotency_key: z.string().min(1),
  context_refs: z.array(z.string()).default([]),
});
export type ProposeIntercompanyLoanInput = z.infer<typeof ProposeIntercompanyLoanInput>;

export const FlagRiskInput = z.object({
  entity_id: z.string(),
  subject_id: z.string(),
  subject_label: z.string(),
  score: z.number().int().min(0).max(100),
  rule_or_model: z.string(),
  detail: z.string(),
  path: z.array(z.string()).default([]),
  block_payments: z.boolean().default(false),
});
export type FlagRiskInput = z.infer<typeof FlagRiskInput>;

export const DraftFilingInput = z.object({
  entity_id: z.string(),
  type: ObligationType.or(z.literal("STR")),
  title: z.string(),
  body: z.string(),
  obligation_id: z.string().nullable().default(null),
  alert_id: z.string().nullable().default(null),
  context_refs: z.array(z.string()).default([]),
});
export type DraftFilingInput = z.infer<typeof DraftFilingInput>;

export const WriteMemoryInput = z.object({
  group_id: z.string(),
  scope: z.enum(["group", "entity", "role", "private"]),
  scope_id: z.string(),
  title: z.string(),
  body: z.string(),
  source: z.string(),
  shareable: z.boolean().default(false),
  role_lock: AgentRole.nullable().default(null),
});
export type WriteMemoryInput = z.infer<typeof WriteMemoryInput>;

export const SearchContextInput = z.object({
  group_id: z.string(),
  query: z.string(),
  /** Read scopes the caller is allowed to see — filter runs BEFORE retrieval. */
  entity_id: z.string().nullable().default(null),
  role: AgentRole.nullable().default(null),
  limit: z.number().int().min(1).max(50).default(8),
});
export type SearchContextInput = z.infer<typeof SearchContextInput>;

export const ToolResult = z.object({
  ok: z.boolean(),
  tool: z.string(),
  /** Ids created, so the caller can cite and the UI can deep-link. */
  created: z.record(z.string()).default({}),
  message: z.string(),
  /** Guardrail that stopped it, when ok = false. */
  guardrail: z.string().nullable().default(null),
});
export type ToolResult = z.infer<typeof ToolResult>;
