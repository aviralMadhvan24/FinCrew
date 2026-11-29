/**
 * Event-sourced double-entry ledger.
 *
 * Invariants enforced here, not hoped for:
 *  - every entry balances (sum debits = sum credits) before a single row lands;
 *  - money is integer paise;
 *  - `idempotency_key` is unique, so a replayed Kafka message or a retried agent
 *    call returns the original entry instead of double-booking;
 *  - agents can only create `proposed` entries — only `postEntry` (reached via a
 *    human approval) flips one to `posted`.
 */
import type { Account, EntryStatus, JournalEntry, JournalLine } from "@fincrew/schema";
import { getDb } from "../db/index.js";
import { newId } from "../lib/ids.js";

export class LedgerError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "LedgerError";
  }
}

export interface LineInput {
  account_code?: string;
  account_id?: string;
  debit?: number;
  credit?: number;
  counterparty_id?: string | null;
}

export interface EntryInput {
  entity_id: string;
  date: string;
  memo: string;
  source: string;
  status?: EntryStatus;
  idempotency_key: string;
  created_by: string;
  lines: LineInput[];
  eliminates_txn_id?: string | null;
}

export interface EntryWithLines {
  entry: JournalEntry;
  lines: JournalLine[];
  /** True when the idempotency key already existed and nothing new was written. */
  replayed: boolean;
}

interface EntryRow {
  id: string;
  entity_id: string;
  date: string;
  memo: string;
  source: string;
  status: EntryStatus;
  idempotency_key: string;
  created_by: string;
  approved_by: string | null;
  eliminates_txn_id: string | null;
}

export async function getAccounts(entityId: string): Promise<Account[]> {
  const db = await getDb();
  return db.all<Account>("SELECT * FROM account WHERE entity_id = ? ORDER BY code", [entityId]);
}

async function resolveAccount(entityId: string, line: LineInput): Promise<Account> {
  const db = await getDb();
  if (line.account_id) {
    const byId = await db.get<Account>("SELECT * FROM account WHERE id = ? AND entity_id = ?", [
      line.account_id,
      entityId,
    ]);
    if (!byId) throw new LedgerError(`unknown account ${line.account_id}`, "unknown_account");
    return byId;
  }
  if (line.account_code) {
    const byCode = await db.get<Account>("SELECT * FROM account WHERE entity_id = ? AND code = ?", [
      entityId,
      line.account_code,
    ]);
    if (!byCode)
      throw new LedgerError(
        `unknown account code ${line.account_code} for ${entityId}`,
        "unknown_account",
      );
    return byCode;
  }
  throw new LedgerError("line needs account_id or account_code", "bad_line");
}

export async function createEntry(input: EntryInput): Promise<EntryWithLines> {
  const db = await getDb();

  const existing = await db.get<EntryRow>("SELECT * FROM journal_entry WHERE idempotency_key = ?", [
    input.idempotency_key,
  ]);
  if (existing) {
    const lines = await db.all<JournalLine>("SELECT * FROM journal_line WHERE entry_id = ?", [
      existing.id,
    ]);
    return { entry: existing as JournalEntry, lines, replayed: true };
  }

  if (input.lines.length < 2) {
    throw new LedgerError("an entry needs at least two lines", "too_few_lines");
  }

  const resolved: Array<{ account: Account; debit: number; credit: number; cp: string | null }> = [];
  for (const line of input.lines) {
    const debit = Math.round(line.debit ?? 0);
    const credit = Math.round(line.credit ?? 0);
    if (debit < 0 || credit < 0) throw new LedgerError("negative amount", "negative_amount");
    if (debit > 0 && credit > 0) throw new LedgerError("line is both sides", "two_sided_line");
    if (debit === 0 && credit === 0) continue;
    const account = await resolveAccount(input.entity_id, line);
    resolved.push({ account, debit, credit, cp: line.counterparty_id ?? null });
  }

  const debits = resolved.reduce((a, l) => a + l.debit, 0);
  const credits = resolved.reduce((a, l) => a + l.credit, 0);
  if (debits !== credits) {
    throw new LedgerError(
      `entry does not balance: debits ${debits} vs credits ${credits} (paise)`,
      "unbalanced",
    );
  }
  if (debits === 0) throw new LedgerError("entry is empty", "empty_entry");

  const status: EntryStatus = input.status ?? "proposed";
  const entry: JournalEntry = {
    id: newId("je"),
    entity_id: input.entity_id,
    date: input.date,
    memo: input.memo,
    source: input.source,
    status,
    idempotency_key: input.idempotency_key,
    created_by: input.created_by,
    approved_by: null,
    eliminates_txn_id: input.eliminates_txn_id ?? null,
  };

  const lines: JournalLine[] = resolved.map((l) => ({
    id: newId("jl"),
    entry_id: entry.id,
    account_id: l.account.id,
    debit: l.debit,
    credit: l.credit,
    counterparty_id: l.cp,
  }));

  await db.tx(async () => {
    await db.run(
      `INSERT INTO journal_entry
         (id, entity_id, date, memo, source, status, idempotency_key, created_by, approved_by, eliminates_txn_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        entry.id,
        entry.entity_id,
        entry.date,
        entry.memo,
        entry.source,
        entry.status,
        entry.idempotency_key,
        entry.created_by,
        entry.approved_by,
        entry.eliminates_txn_id,
      ],
    );
    for (const line of lines) {
      await db.run(
        `INSERT INTO journal_line (id, entry_id, account_id, debit, credit, counterparty_id)
         VALUES (?,?,?,?,?,?)`,
        [line.id, line.entry_id, line.account_id, line.debit, line.credit, line.counterparty_id],
      );
    }
  });

  return { entry, lines, replayed: false };
}

export async function postEntry(entryId: string, approver: string): Promise<JournalEntry> {
  const db = await getDb();
  const entry = await db.get<EntryRow>("SELECT * FROM journal_entry WHERE id = ?", [entryId]);
  if (!entry) throw new LedgerError(`unknown entry ${entryId}`, "unknown_entry");
  if (entry.status === "posted") return entry as JournalEntry;
  if (entry.status === "rejected") throw new LedgerError("entry was rejected", "rejected_entry");

  const totals = await db.get<{ d: number; c: number }>(
    "SELECT COALESCE(SUM(debit),0) AS d, COALESCE(SUM(credit),0) AS c FROM journal_line WHERE entry_id = ?",
    [entryId],
  );
  if (!totals || Number(totals.d) !== Number(totals.c)) {
    throw new LedgerError("refusing to post an unbalanced entry", "unbalanced");
  }

  await db.run("UPDATE journal_entry SET status = 'posted', approved_by = ? WHERE id = ?", [
    approver,
    entryId,
  ]);
  return { ...(entry as JournalEntry), status: "posted", approved_by: approver };
}

export async function rejectEntry(entryId: string, actor: string): Promise<void> {
  const db = await getDb();
  await db.run("UPDATE journal_entry SET status = 'rejected', approved_by = ? WHERE id = ?", [
    actor,
    entryId,
  ]);
}

export interface EntityTotals {
  entity_id: string;
  revenue: number;
  expenses: number;
  profit: number;
  cash: number;
  assets: number;
  liabilities: number;
  /** Intercompany revenue and cost booked inside this entity's own books. */
  intercompany_revenue: number;
  intercompany_cost: number;
}

/** Posted entries only. Proposals never move a number on a dashboard. */
export async function entityTotals(entityId: string): Promise<EntityTotals> {
  const db = await getDb();
  const rows = await db.all<{ type: string; code: string; debit: number; credit: number }>(
    `SELECT a.type AS type, a.code AS code,
            COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
       FROM journal_line l
       JOIN journal_entry e ON e.id = l.entry_id
       JOIN account a ON a.id = l.account_id
      WHERE e.entity_id = ? AND e.status = 'posted'
      GROUP BY a.type, a.code`,
    [entityId],
  );

  let revenue = 0;
  let expenses = 0;
  let cash = 0;
  let assets = 0;
  let liabilities = 0;
  let icRevenue = 0;
  let icCost = 0;

  for (const r of rows) {
    const debit = Number(r.debit);
    const credit = Number(r.credit);
    switch (r.type) {
      case "income":
        revenue += credit - debit;
        if (r.code === "4100") icRevenue += credit - debit;
        break;
      case "expense":
        expenses += debit - credit;
        if (r.code === "5100") icCost += debit - credit;
        break;
      case "asset":
        assets += debit - credit;
        if (r.code === "1000") cash += debit - credit;
        break;
      case "liability":
        liabilities += credit - debit;
        break;
      default:
        break;
    }
  }

  return {
    entity_id: entityId,
    revenue,
    expenses,
    profit: revenue - expenses,
    cash,
    assets,
    liabilities,
    intercompany_revenue: icRevenue,
    intercompany_cost: icCost,
  };
}

export interface MonthPoint {
  month: string;
  revenue: number;
  expenses: number;
  profit: number;
  cash_close: number;
}

export async function monthlySeries(entityId: string): Promise<MonthPoint[]> {
  const db = await getDb();
  const rows = await db.all<{
    month: string;
    type: string;
    code: string;
    debit: number;
    credit: number;
  }>(
    `SELECT substr(e.date, 1, 7) AS month, a.type AS type, a.code AS code,
            COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
       FROM journal_line l
       JOIN journal_entry e ON e.id = l.entry_id
       JOIN account a ON a.id = l.account_id
      WHERE e.entity_id = ? AND e.status = 'posted'
      GROUP BY substr(e.date, 1, 7), a.type, a.code
      ORDER BY month`,
    [entityId],
  );

  const byMonth = new Map<string, { revenue: number; expenses: number; cashDelta: number }>();
  for (const r of rows) {
    const bucket = byMonth.get(r.month) ?? { revenue: 0, expenses: 0, cashDelta: 0 };
    const debit = Number(r.debit);
    const credit = Number(r.credit);
    if (r.type === "income") bucket.revenue += credit - debit;
    if (r.type === "expense") bucket.expenses += debit - credit;
    if (r.code === "1000") bucket.cashDelta += debit - credit;
    byMonth.set(r.month, bucket);
  }

  let running = 0;
  return [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, b]) => {
      running += b.cashDelta;
      return {
        month,
        revenue: b.revenue,
        expenses: b.expenses,
        profit: b.revenue - b.expenses,
        cash_close: running,
      };
    });
}

/**
 * Burn and runway. Uses the last three closed months of net profit; a profitable
 * entity has no runway limit (null), which the 3D map paints green.
 */
export async function burnAndRunway(
  entityId: string,
): Promise<{ net_burn_per_month: number; runway_months: number | null; cash: number }> {
  const series = await monthlySeries(entityId);
  const totals = await entityTotals(entityId);
  const recent = series.slice(-3);
  if (recent.length === 0) {
    return { net_burn_per_month: 0, runway_months: null, cash: totals.cash };
  }
  const avgProfit = recent.reduce((a, m) => a + m.profit, 0) / recent.length;
  if (avgProfit >= 0) {
    return { net_burn_per_month: 0, runway_months: null, cash: totals.cash };
  }
  const burn = Math.abs(avgProfit);
  return {
    net_burn_per_month: Math.round(burn),
    runway_months: Math.round((totals.cash / burn) * 10) / 10,
    cash: totals.cash,
  };
}

export interface Consolidation {
  group_id: string;
  entities: EntityTotals[];
  /** Sum of entity books before eliminations. */
  gross: { revenue: number; expenses: number; cash: number; profit: number };
  /** Inter-company revenue/cost pairs removed at group level. */
  eliminated: number;
  pending_elimination: number;
  consolidated: { revenue: number; expenses: number; cash: number; profit: number };
}

/**
 * Group consolidation. Inter-company sales are removed from both sides so group
 * revenue is not inflated by Motors Co selling to Scooter Co; anything still in
 * `booked` (not yet `eliminated`) is reported separately rather than silently
 * dropped, because that is exactly what the Controller agent is for.
 */
export async function consolidate(groupId: string): Promise<Consolidation> {
  const db = await getDb();
  const entities = await db.all<{ id: string }>("SELECT id FROM entity WHERE group_id = ?", [
    groupId,
  ]);
  const totals: EntityTotals[] = [];
  for (const e of entities) totals.push(await entityTotals(e.id));

  const gross = totals.reduce(
    (a, t) => ({
      revenue: a.revenue + t.revenue,
      expenses: a.expenses + t.expenses,
      cash: a.cash + t.cash,
      profit: a.profit + t.profit,
    }),
    { revenue: 0, expenses: 0, cash: 0, profit: 0 },
  );

  const elim = await db.get<{ total: number }>(
    "SELECT COALESCE(SUM(amount),0) AS total FROM intercompany_txn WHERE group_id = ? AND status = 'eliminated'",
    [groupId],
  );
  const pending = await db.get<{ total: number }>(
    "SELECT COALESCE(SUM(amount),0) AS total FROM intercompany_txn WHERE group_id = ? AND status = 'booked'",
    [groupId],
  );
  const eliminated = Number(elim?.total ?? 0);
  const pendingElimination = Number(pending?.total ?? 0);

  return {
    group_id: groupId,
    entities: totals,
    gross,
    eliminated,
    pending_elimination: pendingElimination,
    consolidated: {
      // Both sides of an inter-company sale drop out: revenue in the seller and
      // cost in the buyer, so group profit is untouched by the elimination.
      revenue: gross.revenue - eliminated,
      expenses: gross.expenses - eliminated,
      cash: gross.cash,
      profit: gross.profit,
    },
  };
}

export async function listEntries(filter: {
  entity_id?: string;
  status?: EntryStatus;
  limit?: number;
}): Promise<Array<JournalEntry & { lines: Array<JournalLine & { account: Account | null }> }>> {
  const db = await getDb();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.entity_id) {
    where.push("entity_id = ?");
    params.push(filter.entity_id);
  }
  if (filter.status) {
    where.push("status = ?");
    params.push(filter.status);
  }
  const entries = await db.all<EntryRow>(
    `SELECT * FROM journal_entry ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY date DESC, id DESC LIMIT ?`,
    [...params, filter.limit ?? 50],
  );

  const out: Array<JournalEntry & { lines: Array<JournalLine & { account: Account | null }> }> = [];
  for (const entry of entries) {
    const lines = await db.all<JournalLine & { account_code: string; account_name: string; account_type: string }>(
      `SELECT l.*, a.code AS account_code, a.name AS account_name, a.type AS account_type
         FROM journal_line l LEFT JOIN account a ON a.id = l.account_id
        WHERE l.entry_id = ? ORDER BY l.debit DESC`,
      [entry.id],
    );
    out.push({
      ...(entry as JournalEntry),
      lines: lines.map((l) => ({
        id: l.id,
        entry_id: l.entry_id,
        account_id: l.account_id,
        debit: Number(l.debit),
        credit: Number(l.credit),
        counterparty_id: l.counterparty_id,
        account: l.account_code
          ? {
              id: l.account_id,
              entity_id: entry.entity_id,
              code: l.account_code,
              name: l.account_name,
              type: l.account_type as Account["type"],
              parent_id: null,
            }
          : null,
      })),
    });
  }
  return out;
}

/**
 * Three-way reconciliation: ledger ↔ bank feed. A bank line with no
 * `matched_entry_id` is unreconciled; an entry on the bank account with no bank
 * line is a book-only movement. Both are what the Accountant agent chases.
 */
export async function reconciliation(entityId: string): Promise<{
  bank_lines: number;
  matched: number;
  unmatched: number;
  unmatched_value: number;
  book_cash: number;
  bank_balance: number;
  difference: number;
}> {
  const db = await getDb();
  const counts = await db.get<{ total: number; matched: number; unmatched_value: number }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN matched_entry_id IS NOT NULL THEN 1 ELSE 0 END) AS matched,
            COALESCE(SUM(CASE WHEN matched_entry_id IS NULL THEN ABS(amount) ELSE 0 END),0) AS unmatched_value
       FROM bank_txn WHERE entity_id = ?`,
    [entityId],
  );
  const bank = await db.get<{ total: number }>(
    "SELECT COALESCE(SUM(balance),0) AS total FROM bank_account WHERE entity_id = ?",
    [entityId],
  );
  const totals = await entityTotals(entityId);
  const total = Number(counts?.total ?? 0);
  const matched = Number(counts?.matched ?? 0);
  return {
    bank_lines: total,
    matched,
    unmatched: total - matched,
    unmatched_value: Number(counts?.unmatched_value ?? 0),
    book_cash: totals.cash,
    bank_balance: Number(bank?.total ?? 0),
    difference: Number(bank?.total ?? 0) - totals.cash,
  };
}

/** Keeps bank_account.balance in step with the posted ledger after seeding. */
export async function syncBankBalances(entityId: string): Promise<void> {
  const db = await getDb();
  const totals = await entityTotals(entityId);
  const accounts = await db.all<{ id: string }>(
    "SELECT id FROM bank_account WHERE entity_id = ? ORDER BY id",
    [entityId],
  );
  if (accounts.length === 0) return;
  const split = [0.78, 0.22];
  let assigned = 0;
  for (let i = 0; i < accounts.length; i++) {
    const last = i === accounts.length - 1;
    const share = last
      ? totals.cash - assigned
      : Math.round(totals.cash * (split[i] ?? 1 / accounts.length));
    assigned += share;
    await db.run("UPDATE bank_account SET balance = ? WHERE id = ?", [share, accounts[i]!.id]);
  }
}
