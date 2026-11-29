/**
 * The approvals inbox and what happens when a human decides.
 *
 * Agents propose; this module is the only place a proposal turns into posted
 * money. Approving a payment runs the full guardrail stack first, then writes
 * the ledger entry, marks the payment paid and records the decision in the
 * hash-chained trace. Rejecting is equally recorded — the audit trail has to
 * show the roads not taken.
 */
import type { DecisionResponse, Task, TaskStatus, TaskType } from "@fincrew/schema";
import { getDb, jsonCol, parseJson } from "../db/index.js";
import { newId, nowIso } from "../lib/ids.js";
import { appendTrace } from "./audit.js";
import { checkMakerChecker, checkPaymentRelease } from "./authz.js";
import { createEntry, postEntry, rejectEntry, syncBankBalances } from "./ledger.js";

interface TaskRow {
  id: string;
  entity_id: string;
  agent_id: string;
  type: TaskType;
  status: TaskStatus;
  title: string;
  payload: string;
  assignee: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  maker: string;
}

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    entity_id: row.entity_id,
    agent_id: row.agent_id,
    type: row.type,
    status: row.status,
    title: row.title,
    payload: parseJson<Record<string, unknown>>(row.payload, {}),
    assignee: row.assignee,
    created_at: row.created_at,
    decided_at: row.decided_at,
    decided_by: row.decided_by,
    maker: row.maker,
  };
}

export async function createTask(input: {
  entity_id: string;
  agent_id: string;
  type: TaskType;
  title: string;
  payload: Record<string, unknown>;
  assignee?: string | null;
  maker: string;
}): Promise<Task> {
  const db = await getDb();
  const task: Task = {
    id: newId("task"),
    entity_id: input.entity_id,
    agent_id: input.agent_id,
    type: input.type,
    status: "open",
    title: input.title,
    payload: input.payload,
    assignee: input.assignee ?? null,
    created_at: nowIso(),
    decided_at: null,
    decided_by: null,
    maker: input.maker,
  };
  await db.run(
    `INSERT INTO task (id, entity_id, agent_id, type, status, title, payload, assignee, created_at, decided_at, decided_by, maker)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      task.id,
      task.entity_id,
      task.agent_id,
      task.type,
      task.status,
      task.title,
      jsonCol(task.payload),
      task.assignee,
      task.created_at,
      null,
      null,
      task.maker,
    ],
  );
  return task;
}

export async function getTask(id: string): Promise<Task | null> {
  const db = await getDb();
  const row = await db.get<TaskRow>("SELECT * FROM task WHERE id = ?", [id]);
  return row ? toTask(row) : null;
}

export async function listTasks(filter: {
  entity_id?: string;
  agent_id?: string;
  status?: TaskStatus;
  group_id?: string;
  limit?: number;
}): Promise<Task[]> {
  const db = await getDb();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.entity_id) {
    where.push("entity_id = ?");
    params.push(filter.entity_id);
  }
  if (filter.agent_id) {
    where.push("agent_id = ?");
    params.push(filter.agent_id);
  }
  if (filter.status) {
    where.push("status = ?");
    params.push(filter.status);
  }
  if (filter.group_id) {
    where.push("entity_id IN (SELECT id FROM entity WHERE group_id = ?)");
    params.push(filter.group_id);
  }
  const rows = await db.all<TaskRow>(
    `SELECT * FROM task ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'blocked' THEN 1 ELSE 2 END,
               created_at DESC
      LIMIT ?`,
    [...params, filter.limit ?? 100],
  );
  return rows.map(toTask);
}

export async function queueCount(agentId: string): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM task WHERE agent_id = ? AND status IN ('open','blocked')",
    [agentId],
  );
  return Number(row?.n ?? 0);
}

async function setStatus(
  taskId: string,
  status: TaskStatus,
  actor: string | null,
): Promise<Task | null> {
  const db = await getDb();
  await db.run("UPDATE task SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?", [
    status,
    status === "open" ? null : nowIso(),
    actor,
    taskId,
  ]);
  return getTask(taskId);
}

/** Vendor → expense account, for the entry an approved payment posts. */
const EXPENSE_ACCOUNT_BY_VENDOR: Record<string, string> = {
  cp_nimbus: "5400",
  cp_vahan: "5600",
  cp_amara: "5000",
  cp_steelcraft: "5000",
  cp_volt: "5000",
};

/**
 * Apply a human decision. Every branch records a trace; nothing posts without
 * passing the guardrails, and a blocked payment stays blocked (status
 * `blocked`, not `rejected`) so the investigator can pick it up.
 */
export async function decideTask(
  taskId: string,
  decision: "approve" | "reject",
  actor: string,
  note: string,
): Promise<DecisionResponse> {
  const db = await getDb();
  const task = await getTask(taskId);
  if (!task) {
    return { ok: false, task: null, message: `unknown task ${taskId}`, guardrail: null, effects: {} };
  }
  if (task.status !== "open" && task.status !== "blocked") {
    return {
      ok: false,
      task,
      message: `task is already ${task.status}`,
      guardrail: "already_decided",
      effects: {},
    };
  }

  if (decision === "reject") {
    const payload = task.payload as Record<string, string>;
    if (payload.entry_id) await rejectEntry(payload.entry_id, actor);
    if (payload.payment_id) {
      await db.run("UPDATE payment SET status = 'rejected', approved_by = ? WHERE id = ?", [
        actor,
        payload.payment_id,
      ]);
    }
    const updated = await setStatus(taskId, "rejected", actor);
    await appendTrace({
      entity_id: task.entity_id,
      agent_id: task.agent_id,
      task_id: task.id,
      action: `reject_${task.type}`,
      reason: note || `${actor} rejected: ${task.title}`,
      meko_refs: (task.payload.context_refs as string[]) ?? [],
      actor,
    });
    return {
      ok: true,
      task: updated,
      message: "Rejected and recorded in the audit trail.",
      guardrail: null,
      effects: {},
    };
  }

  // ---- approve ----
  const makerCheck = checkMakerChecker(task, actor);
  if (!makerCheck.ok) {
    return {
      ok: false,
      task,
      message: makerCheck.message,
      guardrail: makerCheck.guardrail,
      effects: {},
    };
  }

  const effects: Record<string, string> = {};
  const payload = task.payload as Record<string, unknown>;

  switch (task.type) {
    case "approve_payment": {
      const paymentId = String(payload.payment_id ?? "");
      const payment = await db.get<{
        id: string;
        entity_id: string;
        invoice_id: string | null;
        counterparty_id: string;
        amount: number;
        scheduled_for: string;
        created_by: string;
        reason: string;
      }>("SELECT * FROM payment WHERE id = ?", [paymentId]);
      if (!payment) {
        return {
          ok: false,
          task,
          message: `payment ${paymentId} not found`,
          guardrail: "missing_payment",
          effects: {},
        };
      }

      const verdict = await checkPaymentRelease({
        task,
        approver: actor,
        counterparty_id: payment.counterparty_id,
        invoice_id: payment.invoice_id,
        amount: Number(payment.amount),
        agent_id: payment.created_by,
        scheduled_for: payment.scheduled_for,
        payment_id: payment.id,
      });
      if (!verdict.ok) {
        await db.run("UPDATE payment SET status = 'blocked' WHERE id = ?", [paymentId]);
        await setStatus(taskId, "blocked", null);
        await appendTrace({
          entity_id: task.entity_id,
          agent_id: task.agent_id,
          task_id: task.id,
          action: "block_payment",
          reason: `${verdict.guardrail}: ${verdict.message}`,
          meko_refs: [],
          actor: "guardrail",
        });
        const blocked = await getTask(taskId);
        return {
          ok: false,
          task: blocked,
          message: verdict.message,
          guardrail: verdict.guardrail,
          effects: {},
        };
      }

      const account =
        EXPENSE_ACCOUNT_BY_VENDOR[payment.counterparty_id] ??
        (payload.account_code as string | undefined) ??
        "5000";
      const entry = await createEntry({
        entity_id: payment.entity_id,
        date: payment.scheduled_for,
        memo: `Payment to vendor${payment.invoice_id ? ` for ${payment.invoice_id}` : ""}: ${payment.reason}`,
        source: `human:${actor}`,
        status: "proposed",
        idempotency_key: `pay:${payment.id}`,
        created_by: task.maker,
        lines: [
          { account_code: account, debit: Number(payment.amount), counterparty_id: payment.counterparty_id },
          { account_code: "1000", credit: Number(payment.amount) },
        ],
      });
      await postEntry(entry.entry.id, actor);
      await db.run("UPDATE payment SET status = 'paid', approved_by = ? WHERE id = ?", [
        actor,
        paymentId,
      ]);
      if (payment.invoice_id) {
        await db.run("UPDATE invoice SET status = 'paid' WHERE id = ?", [payment.invoice_id]);
      }
      await syncBankBalances(payment.entity_id);
      effects.payment_id = paymentId;
      effects.entry_id = entry.entry.id;
      break;
    }

    case "approve_journal_entry": {
      const entryId = String(payload.entry_id ?? "");
      const posted = await postEntry(entryId, actor);
      await syncBankBalances(posted.entity_id);
      effects.entry_id = entryId;
      if (payload.intercompany_txn_id) {
        await db.run(
          "UPDATE intercompany_txn SET status = 'eliminated', elimination_entry_id = ? WHERE id = ?",
          [entryId, String(payload.intercompany_txn_id)],
        );
        effects.intercompany_txn_id = String(payload.intercompany_txn_id);
      }
      break;
    }

    case "approve_intercompany_loan": {
      const txnId = String(payload.intercompany_txn_id ?? "");
      const txn = await db.get<{
        id: string;
        from_entity: string;
        to_entity: string;
        amount: number;
        date: string;
        memo: string;
      }>("SELECT * FROM intercompany_txn WHERE id = ?", [txnId]);
      if (!txn) {
        return {
          ok: false,
          task,
          message: `inter-company txn ${txnId} not found`,
          guardrail: "missing_txn",
          effects: {},
        };
      }
      // Lender: cash out, inter-company receivable in. Borrower: mirror image.
      const lender = await createEntry({
        entity_id: txn.from_entity,
        date: txn.date,
        memo: `Inter-company loan to ${txn.to_entity}: ${txn.memo}`,
        source: `human:${actor}`,
        status: "proposed",
        idempotency_key: `icloan:lender:${txn.id}`,
        created_by: task.maker,
        lines: [
          { account_code: "1300", debit: Number(txn.amount) },
          { account_code: "1000", credit: Number(txn.amount) },
        ],
      });
      const borrower = await createEntry({
        entity_id: txn.to_entity,
        date: txn.date,
        memo: `Inter-company loan from ${txn.from_entity}: ${txn.memo}`,
        source: `human:${actor}`,
        status: "proposed",
        idempotency_key: `icloan:borrower:${txn.id}`,
        created_by: task.maker,
        lines: [
          { account_code: "1000", debit: Number(txn.amount) },
          { account_code: "2400", credit: Number(txn.amount) },
        ],
      });
      await postEntry(lender.entry.id, actor);
      await postEntry(borrower.entry.id, actor);
      await db.run("UPDATE intercompany_txn SET status = 'booked' WHERE id = ?", [txn.id]);
      await syncBankBalances(txn.from_entity);
      await syncBankBalances(txn.to_entity);
      effects.lender_entry_id = lender.entry.id;
      effects.borrower_entry_id = borrower.entry.id;
      effects.intercompany_txn_id = txn.id;
      break;
    }

    case "approve_filing": {
      if (payload.obligation_id) {
        await db.run("UPDATE obligation SET status = 'filed' WHERE id = ?", [
          String(payload.obligation_id),
        ]);
        effects.obligation_id = String(payload.obligation_id);
      }
      if (payload.alert_id) {
        await db.run("UPDATE risk_alert SET status = 'reported' WHERE id = ?", [
          String(payload.alert_id),
        ]);
        effects.alert_id = String(payload.alert_id);
      }
      break;
    }

    case "investigate_alert": {
      if (payload.alert_id) {
        await db.run("UPDATE risk_alert SET status = 'confirmed' WHERE id = ?", [
          String(payload.alert_id),
        ]);
        effects.alert_id = String(payload.alert_id);
      }
      break;
    }

    case "review_extraction": {
      if (payload.invoice_id) {
        await db.run("UPDATE invoice SET status = 'matched' WHERE id = ?", [
          String(payload.invoice_id),
        ]);
        effects.invoice_id = String(payload.invoice_id);
      }
      break;
    }

    default:
      break;
  }

  const updated = await setStatus(taskId, task.type === "close_checklist_item" ? "done" : "approved", actor);
  const trace = await appendTrace({
    entity_id: task.entity_id,
    agent_id: task.agent_id,
    task_id: task.id,
    action: `approve_${task.type}`,
    reason:
      note ||
      `${actor} approved: ${task.title}${
        Object.keys(effects).length ? ` (${Object.entries(effects).map(([k, v]) => `${k}=${v}`).join(", ")})` : ""
      }`,
    meko_refs: (task.payload.context_refs as string[]) ?? [],
    actor,
  });
  effects.trace_id = trace.id;

  return {
    ok: true,
    task: updated,
    message: "Approved. Posted to the ledger and recorded in the audit trail.",
    guardrail: null,
    effects,
  };
}
