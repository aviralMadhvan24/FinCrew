/**
 * Guardrails. In production these live in OpenFGA; here they are explicit
 * functions the approval route calls before anything moves.
 *
 *  - maker-checker: the maker of a proposal can never be its approver;
 *  - segregation of duties: whoever created a vendor or an invoice cannot
 *    approve paying it;
 *  - payment limits: per-agent daily cap, plus a hold on first-time payees
 *    above a threshold;
 *  - risk blocks: a confirmed/open high-score alert on the payee blocks payment
 *    in every entity of the group, not just the one that saw it.
 */
import type { Task } from "@fincrew/schema";
import { getDb } from "../db/index.js";

export interface GuardrailVerdict {
  ok: boolean;
  /** Short machine code, e.g. "maker_checker". */
  guardrail: string | null;
  message: string;
}

const OK: GuardrailVerdict = { ok: true, guardrail: null, message: "ok" };

function rupeesEnv(name: string, fallback: number): number {
  const raw = Number.parseFloat(process.env[name] ?? "");
  return Number.isFinite(raw) && raw > 0 ? raw * 100 : fallback * 100;
}

export function agentDailyCapPaise(): number {
  // A control, not an obstacle: high enough for ordinary supplier invoices,
  // low enough that an agent cannot drain an account in one run.
  return rupeesEnv("AGENT_DAILY_PAYMENT_CAP_INR", 2_500_000);
}

export function firstTimePayeeHoldPaise(): number {
  return rupeesEnv("FIRST_TIME_PAYEE_HOLD_INR", 50_000);
}

/** The maker of a task can never approve it. */
export function checkMakerChecker(task: Task, approver: string): GuardrailVerdict {
  if (task.maker.trim().toLowerCase() === approver.trim().toLowerCase()) {
    return {
      ok: false,
      guardrail: "maker_checker",
      message: `${approver} created this proposal and cannot also approve it. Route it to a second approver.`,
    };
  }
  return OK;
}

/** Whoever onboarded the vendor or entered the invoice cannot approve its payment. */
export async function checkSegregationOfDuties(
  approver: string,
  counterpartyId: string | null,
  invoiceId: string | null,
): Promise<GuardrailVerdict> {
  const db = await getDb();
  if (counterpartyId) {
    const onboarder = await db.get<{ actor: string }>(
      `SELECT actor FROM decision_trace
        WHERE action = 'onboard_counterparty' AND reason LIKE ?
        ORDER BY seq DESC LIMIT 1`,
      [`%${counterpartyId}%`],
    );
    if (onboarder && onboarder.actor.toLowerCase() === approver.toLowerCase()) {
      return {
        ok: false,
        guardrail: "segregation_of_duties",
        message: `${approver} onboarded this vendor, so they cannot approve a payment to it.`,
      };
    }
  }
  if (invoiceId) {
    const enterer = await db.get<{ actor: string }>(
      `SELECT actor FROM decision_trace
        WHERE action IN ('capture_invoice','enter_invoice') AND reason LIKE ?
        ORDER BY seq DESC LIMIT 1`,
      [`%${invoiceId}%`],
    );
    if (enterer && enterer.actor.toLowerCase() === approver.toLowerCase()) {
      return {
        ok: false,
        guardrail: "segregation_of_duties",
        message: `${approver} entered this invoice, so they cannot approve paying it.`,
      };
    }
  }
  return OK;
}

/**
 * Per-agent daily cap across everything that agent has already scheduled.
 *
 * `exceptPaymentId` is the payment being decided right now: it is already in
 * the table with status `scheduled`, and counting it against its own cap would
 * make every payment look like a double spend.
 */
export async function checkDailyCap(
  agentId: string,
  amountPaise: number,
  day: string,
  exceptPaymentId?: string | null,
): Promise<GuardrailVerdict> {
  const db = await getDb();
  const row = await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(p.amount),0) AS total
       FROM payment p
      WHERE p.created_by = ? AND p.scheduled_for = ?
        AND p.status IN ('scheduled','approved','paid')
        AND p.id <> ?`,
    [agentId, day, exceptPaymentId ?? ""],
  );
  const already = Number(row?.total ?? 0);
  const cap = agentDailyCapPaise();
  if (already + amountPaise > cap) {
    return {
      ok: false,
      guardrail: "daily_cap",
      message: `Daily cap for ${agentId} is ₹${(cap / 100).toLocaleString("en-IN")}; this payment would take today's total to ₹${(
        (already + amountPaise) /
        100
      ).toLocaleString("en-IN")}. Needs a second approver or a raised cap.`,
    };
  }
  return OK;
}

/** First-time payee above the threshold gets held for a human look. */
export async function checkFirstTimePayee(
  counterpartyId: string,
  amountPaise: number,
): Promise<GuardrailVerdict> {
  const db = await getDb();
  const prior = await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM payment WHERE counterparty_id = ? AND status = 'paid'",
    [counterpartyId],
  );
  const isFirst = Number(prior?.n ?? 0) === 0;
  if (isFirst && amountPaise >= firstTimePayeeHoldPaise()) {
    return {
      ok: false,
      guardrail: "first_time_payee_hold",
      message: `First payment to this payee and it is above the hold threshold of ₹${(
        firstTimePayeeHoldPaise() / 100
      ).toLocaleString("en-IN")}. Verify bank details out of band before approving.`,
    };
  }
  return OK;
}

/** An open or confirmed alert on the payee blocks payment group-wide. */
export async function checkRiskBlock(counterpartyId: string): Promise<GuardrailVerdict> {
  const db = await getDb();
  const alert = await db.get<{ id: string; score: number; detail: string; entity_id: string }>(
    `SELECT id, score, detail, entity_id FROM risk_alert
      WHERE subject_id = ? AND status IN ('open','investigating','confirmed')
      ORDER BY score DESC LIMIT 1`,
    [counterpartyId],
  );
  if (alert && Number(alert.score) >= 70) {
    return {
      ok: false,
      guardrail: "risk_block",
      message: `Blocked: open risk alert ${alert.id} scores ${alert.score}/100 on this payee. ${alert.detail}`,
    };
  }
  return OK;
}

export async function checkKyc(counterpartyId: string): Promise<GuardrailVerdict> {
  const db = await getDb();
  const cp = await db.get<{ kyc_status: string; name: string }>(
    "SELECT kyc_status, name FROM counterparty WHERE id = ?",
    [counterpartyId],
  );
  if (cp && (cp.kyc_status === "pending" || cp.kyc_status === "failed")) {
    return {
      ok: false,
      guardrail: "kyc_incomplete",
      message: `KYC for ${cp.name} is ${cp.kyc_status}. Onboard must clear before money leaves.`,
    };
  }
  return OK;
}

/** Everything a payment must clear, in order, stopping at the first failure. */
export async function checkPaymentRelease(input: {
  task: Task;
  approver: string;
  counterparty_id: string;
  invoice_id: string | null;
  amount: number;
  agent_id: string;
  scheduled_for: string;
  payment_id?: string | null;
}): Promise<GuardrailVerdict> {
  const checks: GuardrailVerdict[] = [
    checkMakerChecker(input.task, input.approver),
    await checkRiskBlock(input.counterparty_id),
    await checkKyc(input.counterparty_id),
    await checkSegregationOfDuties(input.approver, input.counterparty_id, input.invoice_id),
    await checkFirstTimePayee(input.counterparty_id, input.amount),
    await checkDailyCap(input.agent_id, input.amount, input.scheduled_for, input.payment_id),
  ];
  for (const verdict of checks) if (!verdict.ok) return verdict;
  return OK;
}

/**
 * Read scopes a user may see. The permission filter runs BEFORE retrieval, so
 * this is what the context store is handed, never a post-filter on results.
 */
export async function readableScopes(userEmail: string): Promise<{
  group_ids: string[];
  entity_ids: string[];
  roles: string[];
  is_group_cfo: boolean;
}> {
  const db = await getDb();
  const user = await db.get<{ id: string }>("SELECT id FROM app_user WHERE email = ?", [userEmail]);
  if (!user) return { group_ids: [], entity_ids: [], roles: [], is_group_cfo: false };
  const bindings = await db.all<{ scope: string; scope_id: string; permission: string }>(
    "SELECT scope, scope_id, permission FROM role_binding WHERE user_id = ?",
    [user.id],
  );
  const groupIds = bindings.filter((b) => b.scope === "group").map((b) => b.scope_id);
  const entityIds = new Set(bindings.filter((b) => b.scope === "entity").map((b) => b.scope_id));
  const isGroupCfo = bindings.some((b) => b.permission === "group_cfo");
  if (groupIds.length > 0) {
    // Group-scoped users can read every entity in their group.
    for (const gid of groupIds) {
      const entities = await db.all<{ id: string }>("SELECT id FROM entity WHERE group_id = ?", [
        gid,
      ]);
      for (const e of entities) entityIds.add(e.id);
    }
  }
  return {
    group_ids: groupIds,
    entity_ids: [...entityIds],
    roles: bindings.filter((b) => b.scope === "role").map((b) => b.scope_id),
    is_group_cfo: isGroupCfo,
  };
}
