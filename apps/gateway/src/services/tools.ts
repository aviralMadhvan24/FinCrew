/**
 * The typed tool surface. This is the entire write vocabulary available to an
 * agent — no raw SQL, no free-form writes, no "just this once".
 *
 * Each tool:
 *   1. validates its input with the shared zod schema,
 *   2. writes a `proposed` record (never posted money),
 *   3. opens a task in the approvals inbox with the maker recorded,
 *   4. appends a decision trace carrying the reason and the context ids.
 */
import {
  DraftFilingInput,
  FlagRiskInput,
  ProposeIntercompanyLoanInput,
  ProposeJournalEntryInput,
  ProposePaymentInput,
  SearchContextInput,
  WriteMemoryInput,
  type ContextItem,
  type ToolResult,
} from "@fincrew/schema";
import { getDb, jsonCol } from "../db/index.js";
import { newId } from "../lib/ids.js";
import { appendTrace } from "./audit.js";
import { checkKyc, checkRiskBlock } from "./authz.js";
import { getContextStore } from "./context.js";
import { createEntry, LedgerError } from "./ledger.js";
import { createTask } from "./tasks.js";

export interface ToolContext {
  /** "agent:ap" — the maker, recorded on every task and trace. */
  actor: string;
  agent_id: string;
  group_id: string;
}

function ok(tool: string, message: string, created: Record<string, string> = {}): ToolResult {
  return { ok: true, tool, created, message, guardrail: null };
}

function fail(tool: string, message: string, guardrail: string | null = null): ToolResult {
  return { ok: false, tool, created: {}, message, guardrail };
}

/** Proposes a payment. Risk and KYC are checked at proposal time too, so a
 *  blocked payee never even reaches a human's inbox as "ready to pay". */
export async function proposePayment(raw: unknown, ctx: ToolContext): Promise<ToolResult> {
  const parsed = ProposePaymentInput.safeParse(raw);
  if (!parsed.success) return fail("propose_payment", parsed.error.issues[0]?.message ?? "bad input");
  const input = parsed.data;
  const db = await getDb();

  const existing = await db.get<{ id: string; status: string }>(
    "SELECT id, status FROM payment WHERE idempotency_key = ?",
    [input.idempotency_key],
  );
  if (existing) {
    // A replay must report the state the payment is actually in. Saying "ok,
    // already proposed" about a payment the guardrails are holding would be the
    // most dangerous kind of true.
    if (existing.status === "blocked") {
      const risk = await checkRiskBlock(input.counterparty_id);
      const kyc = await checkKyc(input.counterparty_id);
      const held = !risk.ok ? risk : !kyc.ok ? kyc : null;
      return {
        ok: false,
        tool: "propose_payment",
        created: { payment_id: existing.id },
        message: held?.message ?? "This payment is held by a guardrail.",
        guardrail: held?.guardrail ?? "held",
      };
    }
    if (existing.status === "rejected") {
      return fail(
        "propose_payment",
        `An identical payment was already rejected (${existing.id}).`,
        "already_rejected",
      );
    }
    return ok("propose_payment", `Payment already proposed (${existing.status}).`, {
      payment_id: existing.id,
    });
  }

  if (input.invoice_id) {
    // Already settled? Nothing to propose — this is the double-pay guard.
    const settled = await db.get<{ id: string; status: string }>(
      `SELECT id, status FROM payment
        WHERE invoice_id = ? AND status IN ('approved','paid')`,
      [input.invoice_id],
    );
    if (settled) {
      return fail(
        "propose_payment",
        `Invoice already has an ${settled.status} payment (${settled.id}).`,
        "invoice_already_paid",
      );
    }

    // An un-approved payment for the same invoice is a prior decision that this
    // proposal replaces (e.g. AP moved the date earlier to catch a discount).
    // Supersede it rather than leaving two live cards for one invoice.
    const superseded = await db.all<{ id: string }>(
      `SELECT id FROM payment
        WHERE invoice_id = ? AND status IN ('proposed','scheduled','blocked')`,
      [input.invoice_id],
    );
    for (const prior of superseded) {
      await db.run("UPDATE payment SET status = 'rejected' WHERE id = ?", [prior.id]);
      await db.run(
        `UPDATE task SET status = 'rejected', decided_at = ?, decided_by = ?
          WHERE type = 'approve_payment' AND status IN ('open','blocked') AND payload LIKE ?`,
        [new Date().toISOString(), ctx.actor, `%${prior.id}%`],
      );
      await appendTrace({
        entity_id: input.entity_id,
        agent_id: ctx.agent_id,
        task_id: null,
        action: "supersede_payment",
        reason: `Superseded payment ${prior.id} for invoice ${input.invoice_id}: ${input.reason}`,
        meko_refs: input.context_refs,
        actor: ctx.actor,
      });
    }
  }

  const risk = await checkRiskBlock(input.counterparty_id);
  const kyc = await checkKyc(input.counterparty_id);
  const blocked = !risk.ok ? risk : !kyc.ok ? kyc : null;

  const paymentId = newId("pay");
  await db.run(
    `INSERT INTO payment
       (id, entity_id, invoice_id, counterparty_id, amount, scheduled_for, status, idempotency_key, created_by, approved_by, reason)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      paymentId,
      input.entity_id,
      input.invoice_id,
      input.counterparty_id,
      input.amount,
      input.scheduled_for,
      blocked ? "blocked" : "scheduled",
      input.idempotency_key,
      ctx.agent_id,
      null,
      input.reason,
    ],
  );
  if (input.invoice_id && !blocked) {
    await db.run("UPDATE invoice SET status = 'scheduled' WHERE id = ?", [input.invoice_id]);
  }

  const cp = await db.get<{ name: string }>("SELECT name FROM counterparty WHERE id = ?", [
    input.counterparty_id,
  ]);
  const task = await createTask({
    entity_id: input.entity_id,
    agent_id: ctx.agent_id,
    type: "approve_payment",
    title: `Pay ${cp?.name ?? input.counterparty_id} ₹${(input.amount / 100).toLocaleString("en-IN")} on ${input.scheduled_for}`,
    payload: {
      payment_id: paymentId,
      invoice_id: input.invoice_id,
      counterparty_id: input.counterparty_id,
      amount: input.amount,
      reason: input.reason,
      context_refs: input.context_refs,
      blocked_by: blocked?.guardrail ?? null,
    },
    assignee: "founder@fincrew.dev",
    maker: ctx.actor,
  });

  await appendTrace({
    entity_id: input.entity_id,
    agent_id: ctx.agent_id,
    task_id: task.id,
    action: blocked ? "block_payment" : "propose_payment",
    reason: blocked ? `${blocked.guardrail}: ${blocked.message}` : input.reason,
    meko_refs: input.context_refs,
    actor: ctx.actor,
  });

  if (blocked) {
    await db.run("UPDATE task SET status = 'blocked' WHERE id = ?", [task.id]);
    return {
      ok: false,
      tool: "propose_payment",
      created: { payment_id: paymentId, task_id: task.id },
      message: blocked.message,
      guardrail: blocked.guardrail,
    };
  }

  return ok("propose_payment", "Payment proposed and queued for approval.", {
    payment_id: paymentId,
    task_id: task.id,
  });
}

export async function proposeJournalEntry(raw: unknown, ctx: ToolContext): Promise<ToolResult> {
  const parsed = ProposeJournalEntryInput.safeParse(raw);
  if (!parsed.success)
    return fail("propose_journal_entry", parsed.error.issues[0]?.message ?? "bad input");
  const input = parsed.data;

  try {
    const { entry, replayed } = await createEntry({
      entity_id: input.entity_id,
      date: input.date,
      memo: input.memo,
      source: ctx.actor,
      status: "proposed",
      idempotency_key: input.idempotency_key,
      created_by: ctx.agent_id,
      lines: input.lines,
      eliminates_txn_id: input.eliminates_txn_id,
    });
    if (replayed) {
      return ok("propose_journal_entry", "Entry already proposed (idempotent replay).", {
        entry_id: entry.id,
      });
    }

    const total = input.lines.reduce((a, l) => a + (l.debit ?? 0), 0);
    const task = await createTask({
      entity_id: input.entity_id,
      agent_id: ctx.agent_id,
      type: "approve_journal_entry",
      title: `${input.memo} — ₹${(total / 100).toLocaleString("en-IN")}`,
      payload: {
        entry_id: entry.id,
        amount: total,
        reason: input.reason,
        context_refs: input.context_refs,
        intercompany_txn_id: input.eliminates_txn_id,
      },
      assignee: "controller@fincrew.dev",
      maker: ctx.actor,
    });

    await appendTrace({
      entity_id: input.entity_id,
      agent_id: ctx.agent_id,
      task_id: task.id,
      action: "propose_journal_entry",
      reason: input.reason,
      meko_refs: input.context_refs,
      actor: ctx.actor,
    });

    return ok("propose_journal_entry", "Entry proposed and queued for the Controller.", {
      entry_id: entry.id,
      task_id: task.id,
    });
  } catch (err) {
    if (err instanceof LedgerError) return fail("propose_journal_entry", err.message, err.code);
    throw err;
  }
}

export async function proposeIntercompanyLoan(raw: unknown, ctx: ToolContext): Promise<ToolResult> {
  const parsed = ProposeIntercompanyLoanInput.safeParse(raw);
  if (!parsed.success)
    return fail("propose_intercompany_loan", parsed.error.issues[0]?.message ?? "bad input");
  const input = parsed.data;
  const db = await getDb();

  const existing = await db.get<{ id: string }>(
    "SELECT id FROM intercompany_txn WHERE id = ?",
    [`icl_${input.idempotency_key}`],
  );
  const txnId = `icl_${input.idempotency_key}`;
  if (!existing) {
    await db.run(
      `INSERT INTO intercompany_txn
         (id, group_id, from_entity, to_entity, amount, type, date, memo, elimination_entry_id, status)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        txnId,
        ctx.group_id,
        input.from_entity,
        input.to_entity,
        input.amount,
        "loan",
        input.date,
        input.memo,
        null,
        "proposed",
      ],
    );
  }

  const task = await createTask({
    entity_id: input.to_entity,
    agent_id: ctx.agent_id,
    type: "approve_intercompany_loan",
    title: `Inter-company loan ₹${(input.amount / 100).toLocaleString("en-IN")} — ${input.memo}`,
    payload: {
      intercompany_txn_id: txnId,
      from_entity: input.from_entity,
      to_entity: input.to_entity,
      amount: input.amount,
      reason: input.reason,
      context_refs: input.context_refs,
      /** The draft agreement the CA reviews. */
      draft_agreement: draftLoanAgreement(input),
    },
    assignee: "ca@fincrew.dev",
    maker: ctx.actor,
  });

  await appendTrace({
    entity_id: input.to_entity,
    agent_id: ctx.agent_id,
    task_id: task.id,
    action: "propose_intercompany_loan",
    reason: input.reason,
    meko_refs: input.context_refs,
    actor: ctx.actor,
  });

  return ok("propose_intercompany_loan", "Loan proposed with a draft agreement for CA review.", {
    intercompany_txn_id: txnId,
    task_id: task.id,
  });
}

function draftLoanAgreement(input: {
  from_entity: string;
  to_entity: string;
  amount: number;
  date: string;
  memo: string;
}): string {
  const amount = `₹${(input.amount / 100).toLocaleString("en-IN")}`;
  return [
    "INTER-COMPANY LOAN AGREEMENT (DRAFT — for CA review, not executed)",
    "",
    `1. The Lender (${input.from_entity}) agrees to advance ${amount} to the Borrower (${input.to_entity}) on ${input.date}.`,
    "2. Interest: 9% per annum, simple, payable quarterly. Rate benchmarked to the lender's opportunity cost of idle cash.",
    "3. Tenor: 6 months, repayable in full on or before maturity; prepayment permitted without penalty.",
    "4. Purpose: working capital. " + input.memo,
    "5. The parties are under common control; this facility is reported as a related-party transaction and",
    "   eliminated on consolidation. Transfer-pricing documentation to be retained.",
    "6. Governing law: India. Jurisdiction: Bengaluru.",
    "",
    "Signed for the Lender: ____________________    Signed for the Borrower: ____________________",
  ].join("\n");
}

export async function flagRisk(raw: unknown, ctx: ToolContext): Promise<ToolResult> {
  const parsed = FlagRiskInput.safeParse(raw);
  if (!parsed.success) return fail("flag_risk", parsed.error.issues[0]?.message ?? "bad input");
  const input = parsed.data;
  const db = await getDb();

  const alertId = newId("alert");
  await db.run(
    `INSERT INTO risk_alert
       (id, entity_id, subject_id, subject_label, score, rule_or_model, status, detail, path, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      alertId,
      input.entity_id,
      input.subject_id,
      input.subject_label,
      input.score,
      input.rule_or_model,
      "open",
      input.detail,
      jsonCol(input.path),
      new Date().toISOString(),
    ],
  );

  if (input.block_payments) {
    await db.run(
      `UPDATE payment SET status = 'blocked'
        WHERE counterparty_id = ? AND status IN ('proposed','scheduled')`,
      [input.subject_id],
    );
    await db.run(
      `UPDATE task SET status = 'blocked'
        WHERE type = 'approve_payment' AND status = 'open'
          AND payload LIKE ?`,
      [`%${input.subject_id}%`],
    );
  }

  const task = await createTask({
    entity_id: input.entity_id,
    agent_id: ctx.agent_id,
    type: "investigate_alert",
    title: `Investigate ${input.subject_label} — score ${input.score}/100`,
    payload: { alert_id: alertId, subject_id: input.subject_id, path: input.path },
    assignee: "analyst@fincrew.dev",
    maker: ctx.actor,
  });

  await appendTrace({
    entity_id: input.entity_id,
    agent_id: ctx.agent_id,
    task_id: task.id,
    action: "flag_risk",
    reason: `${input.rule_or_model}: ${input.detail}`,
    meko_refs: [],
    actor: ctx.actor,
  });

  return ok("flag_risk", "Alert raised and payments to this subject held.", {
    alert_id: alertId,
    task_id: task.id,
  });
}

export async function draftFiling(raw: unknown, ctx: ToolContext): Promise<ToolResult> {
  const parsed = DraftFilingInput.safeParse(raw);
  if (!parsed.success) return fail("draft_filing", parsed.error.issues[0]?.message ?? "bad input");
  const input = parsed.data;

  const store = getContextStore();
  const doc = await store.write({
    group_id: ctx.group_id,
    scope: "entity",
    scope_id: input.entity_id,
    kind: "document",
    title: input.title,
    body: input.body,
    source: `agent:${ctx.agent_id}`,
    shareable: false,
  });

  const task = await createTask({
    entity_id: input.entity_id,
    agent_id: ctx.agent_id,
    type: "approve_filing",
    title: input.title,
    payload: {
      filing_type: input.type,
      document_id: doc.id,
      obligation_id: input.obligation_id,
      alert_id: input.alert_id,
      context_refs: [...input.context_refs, doc.id],
      body: input.body,
    },
    assignee: input.type === "STR" ? "analyst@fincrew.dev" : "ca@fincrew.dev",
    maker: ctx.actor,
  });

  await appendTrace({
    entity_id: input.entity_id,
    agent_id: ctx.agent_id,
    task_id: task.id,
    action: "draft_filing",
    reason: `Drafted ${input.type}: ${input.title}`,
    meko_refs: [doc.id, ...input.context_refs],
    actor: ctx.actor,
  });

  return ok("draft_filing", "Draft prepared for human signature.", {
    document_id: doc.id,
    task_id: task.id,
  });
}

export async function writeMemory(raw: unknown, ctx: ToolContext): Promise<ToolResult> {
  const parsed = WriteMemoryInput.safeParse(raw);
  if (!parsed.success) return fail("write_memory", parsed.error.issues[0]?.message ?? "bad input");
  const input = parsed.data;
  const store = getContextStore();

  const item = await store.write({
    group_id: input.group_id,
    scope: input.scope,
    scope_id: input.scope_id,
    kind: "memory",
    title: input.title,
    body: input.body,
    source: input.source,
    shareable: input.shareable,
    role_lock: input.role_lock,
  });

  const created: Record<string, string> = { memory_id: item.id };
  // Shareable company facts rise to group scope so the sibling company's agents
  // can use them. Role-locked or private facts never do.
  if (input.shareable && input.scope === "entity") {
    const promoted = await store.promote(item.id, ctx.actor);
    if (promoted) created.group_memory_id = promoted.id;
  }

  await appendTrace({
    entity_id: input.scope === "entity" ? input.scope_id : ctx.group_id,
    agent_id: ctx.agent_id,
    task_id: null,
    action: "write_memory",
    reason: `${input.title}: ${input.body.slice(0, 160)}`,
    meko_refs: Object.values(created),
    actor: ctx.actor,
  });

  return ok(
    "write_memory",
    created.group_memory_id
      ? "Fact stored and promoted to group scope (tagged shareable)."
      : "Fact stored in its own scope.",
    created,
  );
}

export async function searchContext(
  raw: unknown,
): Promise<{ ok: boolean; items: ContextItem[]; message: string }> {
  const parsed = SearchContextInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, items: [], message: parsed.error.issues[0]?.message ?? "bad input" };
  }
  const input = parsed.data;
  const store = getContextStore();
  const items = await store.search({
    query: input.query,
    group_id: input.group_id,
    entity_ids: input.entity_id ? [input.entity_id] : [],
    roles: input.role ? [input.role] : [],
    limit: input.limit,
    // Documents, facts and traces are evidence; past chat turns are not.
    exclude_kinds: ["conversation"],
  });
  return { ok: true, items, message: `${items.length} item(s) within the caller's scopes` };
}

export const TOOLS = {
  propose_payment: proposePayment,
  propose_journal_entry: proposeJournalEntry,
  propose_intercompany_loan: proposeIntercompanyLoan,
  flag_risk: flagRisk,
  draft_filing: draftFiling,
  write_memory: writeMemory,
} as const;

export type ToolName = keyof typeof TOOLS;
