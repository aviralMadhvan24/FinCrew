/**
 * View builders for the 3D map. One function per drill-down level, each
 * returning exactly what that level needs — the 3D scene and the 2D side panel
 * are driven by the same payload, which is what keeps the 2D fallback honest.
 */
import {
  AGENT_ROLE_META,
  formatINR,
  formatINRShort,
  type Account,
  type AgentMapNode,
  type AgentRole,
  type AgentRoomResponse,
  type Counterparty,
  type DepartmentMapNode,
  type EntityMapNode,
  type EntityMapResponse,
  type GroupMapResponse,
  type ItemResponse,
  type ItemTraceNode,
  type MoneyLink,
  type Obligation,
  type OverlayMode,
  type OverlayResponse,
  type ReplayDay,
  type SearchHit,
} from "@fincrew/schema";
import { bool, getDb, parseJson } from "../db/index.js";
import { TODAY, daysBetween } from "../lib/ids.js";
import { listTraces } from "./audit.js";
import { getContextStore } from "./context.js";
import {
  burnAndRunway,
  consolidate,
  entityTotals,
  monthlySeries,
  reconciliation,
} from "./ledger.js";
import { buildGraph, listAlerts } from "./risk.js";
import { listTasks, queueCount, toTask } from "./tasks.js";

/* ------------------------------------------------------------------ L0 group */

export async function groupMap(groupId: string): Promise<GroupMapResponse> {
  const db = await getDb();
  const group = await db.get<{ id: string; name: string; base_currency: string }>(
    `SELECT * FROM "group" WHERE id = ?`,
    [groupId],
  );
  if (!group) throw new Error(`unknown group ${groupId}`);

  const entities = await db.all<{
    id: string;
    group_id: string;
    name: string;
    gstin: string | null;
    pan: string | null;
    fiscal_year_start: string;
    map_x: number;
    map_z: number;
  }>("SELECT * FROM entity WHERE group_id = ? ORDER BY id", [groupId]);

  const nodes: EntityMapNode[] = [];
  for (const entity of entities) {
    const totals = await entityTotals(entity.id);
    const runway = await burnAndRunway(entity.id);
    const approvals = await db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM task WHERE entity_id = ? AND status IN ('open','blocked')",
      [entity.id],
    );
    const alerts = await db.get<{ n: number; max: number }>(
      `SELECT COUNT(*) AS n, COALESCE(MAX(score),0) AS max FROM risk_alert
        WHERE entity_id = ? AND status IN ('open','investigating','confirmed')`,
      [entity.id],
    );
    const nextOb = await db.get<{ due_date: string }>(
      `SELECT due_date FROM obligation WHERE entity_id = ? AND status IN ('upcoming','due')
        ORDER BY due_date ASC LIMIT 1`,
      [entity.id],
    );
    const departments = await db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM department WHERE entity_id = ?",
      [entity.id],
    );
    const agents = await db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM agent WHERE entity_id = ? AND enabled = 1",
      [entity.id],
    );

    nodes.push({
      entity: {
        id: entity.id,
        group_id: entity.group_id,
        name: entity.name,
        gstin: entity.gstin,
        pan: entity.pan,
        fiscal_year_start: entity.fiscal_year_start,
        map_x: Number(entity.map_x),
        map_z: Number(entity.map_z),
      },
      revenue: totals.revenue,
      expenses: totals.expenses,
      cash: totals.cash,
      runway_months: runway.runway_months,
      net_burn_per_month: runway.net_burn_per_month,
      open_approvals: Number(approvals?.n ?? 0),
      open_alerts: Number(alerts?.n ?? 0),
      max_risk_score: Number(alerts?.max ?? 0),
      days_to_next_obligation: nextOb ? daysBetween(TODAY, nextOb.due_date) : null,
      departments: Number(departments?.n ?? 0),
      agents_enabled: Number(agents?.n ?? 0),
    });
  }

  // Money links between buildings: inter-company sales and loans, aggregated.
  const txns = await db.all<{
    from_entity: string;
    to_entity: string;
    type: MoneyLink["type"];
    total: number;
    n: number;
  }>(
    `SELECT from_entity, to_entity, type, SUM(amount) AS total, COUNT(*) AS n
       FROM intercompany_txn WHERE group_id = ? AND status IN ('booked','eliminated')
      GROUP BY from_entity, to_entity, type`,
    [groupId],
  );
  const links: MoneyLink[] = txns.map((t, i) => ({
    id: `link_${i}`,
    from_entity: t.from_entity,
    to_entity: t.to_entity,
    amount: Number(t.total),
    type: t.type,
    count: Number(t.n),
  }));

  const cons = await consolidate(groupId);
  const topRisks = await listAlerts({ group_id: groupId, limit: 5 });
  const obligations = await db.all<Obligation>(
    `SELECT * FROM obligation WHERE entity_id IN (SELECT id FROM entity WHERE group_id = ?)
        AND status IN ('upcoming','due')
      ORDER BY due_date ASC LIMIT 6`,
    [groupId],
  );

  return {
    group,
    entities: nodes,
    links,
    consolidated: {
      cash: cons.consolidated.cash,
      revenue: cons.consolidated.revenue,
      expenses: cons.consolidated.expenses,
      profit: cons.consolidated.profit,
      eliminated: cons.eliminated,
      open_approvals: nodes.reduce((a, n) => a + n.open_approvals, 0),
      open_alerts: nodes.reduce((a, n) => a + n.open_alerts, 0),
    },
    top_risks: topRisks,
    upcoming_obligations: obligations,
  };
}

/* ----------------------------------------------------------------- L1 entity */

async function agentNodes(entityId: string, departmentId: string): Promise<AgentMapNode[]> {
  const db = await getDb();
  const agents = await db.all<{
    id: string;
    entity_id: string;
    department_id: string;
    role: AgentRole;
    enabled: number;
  }>("SELECT * FROM agent WHERE entity_id = ? AND department_id = ? ORDER BY role", [
    entityId,
    departmentId,
  ]);

  const out: AgentMapNode[] = [];
  for (const a of agents) {
    const meta = AGENT_ROLE_META[a.role];
    const alerts =
      a.role === "risk"
        ? await db.get<{ n: number }>(
            "SELECT COUNT(*) AS n FROM risk_alert WHERE entity_id = ? AND status IN ('open','investigating')",
            [entityId],
          )
        : { n: 0 };
    out.push({
      agent: { ...a, enabled: bool(a.enabled) },
      role: a.role,
      title: meta.title,
      mvp: meta.mvp,
      queue: await queueCount(a.id),
      alerts: Number(alerts?.n ?? 0),
      enabled: bool(a.enabled),
    });
  }
  return out;
}

export async function entityMap(entityId: string): Promise<EntityMapResponse> {
  const db = await getDb();
  const entity = await db.get<EntityMapNode["entity"]>("SELECT * FROM entity WHERE id = ?", [
    entityId,
  ]);
  if (!entity) throw new Error(`unknown entity ${entityId}`);

  const totals = await entityTotals(entityId);
  const departments = await db.all<{ id: string; entity_id: string; name: string; floor: number }>(
    "SELECT * FROM department WHERE entity_id = ? ORDER BY floor",
    [entityId],
  );

  const deptNodes: DepartmentMapNode[] = [];
  for (const d of departments) {
    const agents = await agentNodes(entityId, d.id);
    const budget = await db.get<{ budget_amount: number; actual_amount: number }>(
      "SELECT budget_amount, actual_amount FROM budget WHERE department_id = ? ORDER BY period DESC LIMIT 1",
      [d.id],
    );
    deptNodes.push({
      department: { ...d, floor: Number(d.floor) },
      agents,
      kpis: await departmentKpis(entityId, d.name),
      budget: budget
        ? { budget_amount: Number(budget.budget_amount), actual_amount: Number(budget.actual_amount) }
        : null,
      open_tasks: agents.reduce((a, n) => a + n.queue, 0),
      alerts: agents.reduce((a, n) => a + n.alerts, 0),
    });
  }

  const banks = await db.all<{
    id: string;
    entity_id: string;
    bank_name: string;
    account_no_masked: string;
    balance: number;
  }>("SELECT * FROM bank_account WHERE entity_id = ? ORDER BY id", [entityId]);

  const approvals = await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM task WHERE entity_id = ? AND status IN ('open','blocked')",
    [entityId],
  );
  const obligations = await db.all<Obligation>(
    "SELECT * FROM obligation WHERE entity_id = ? ORDER BY due_date ASC",
    [entityId],
  );

  return {
    entity: { ...entity, map_x: Number(entity.map_x), map_z: Number(entity.map_z) },
    pnl: { revenue: totals.revenue, expenses: totals.expenses, profit: totals.profit },
    cash: totals.cash,
    bank_accounts: banks.map((b) => ({ ...b, balance: Number(b.balance) })),
    departments: deptNodes,
    open_approvals: Number(approvals?.n ?? 0),
    obligations,
    alerts: await listAlerts({ entity_id: entityId, limit: 20 }),
  };
}

/* ------------------------------------------------------------- L2 department */

export async function departmentKpis(
  entityId: string,
  departmentName: string,
): Promise<Record<string, string>> {
  const db = await getDb();

  if (departmentName !== "Finance") {
    const budget = await db.get<{ b: number; a: number }>(
      `SELECT COALESCE(SUM(budget_amount),0) AS b, COALESCE(SUM(actual_amount),0) AS a
         FROM budget WHERE entity_id = ? AND department_id IN
           (SELECT id FROM department WHERE entity_id = ? AND name = ?)`,
      [entityId, entityId, departmentName],
    );
    const b = Number(budget?.b ?? 0);
    const a = Number(budget?.a ?? 0);
    return {
      "Budget (Nov)": formatINRShort(b),
      "Actual (Nov)": formatINRShort(a),
      Variance: `${b ? Math.round(((a - b) / b) * 100) : 0}%`,
    };
  }

  // Finance floor: the numbers a controller actually looks at.
  const payablesDue = await db.get<{ total: number; n: number }>(
    `SELECT COALESCE(SUM(amount + tax_amount),0) AS total, COUNT(*) AS n FROM invoice
      WHERE entity_id = ? AND direction = 'payable' AND status IN ('received','matched','scheduled')`,
    [entityId],
  );
  const overdueRecv = await db.all<{ amount: number; tax_amount: number; due_date: string }>(
    `SELECT amount, tax_amount, due_date FROM invoice
      WHERE entity_id = ? AND direction = 'receivable' AND status <> 'paid'`,
    [entityId],
  );
  const receivable = overdueRecv.reduce((a, r) => a + Number(r.amount) + Number(r.tax_amount), 0);
  const overdue = overdueRecv
    .filter((r) => r.due_date < TODAY)
    .reduce((a, r) => a + Number(r.amount) + Number(r.tax_amount), 0);
  const weightedDays = overdueRecv.length
    ? Math.round(
        overdueRecv.reduce(
          (a, r) => a + Math.max(0, daysBetween(r.due_date, TODAY)) * (Number(r.amount) + Number(r.tax_amount)),
          0,
        ) / Math.max(1, receivable),
      )
    : 0;
  const rec = await reconciliation(entityId);
  const totals = await entityTotals(entityId);
  const runway = await burnAndRunway(entityId);

  return {
    Cash: formatINRShort(totals.cash),
    Runway: runway.runway_months === null ? "profitable" : `${runway.runway_months} months`,
    "Open payables": `${formatINRShort(Number(payablesDue?.total ?? 0))} (${payablesDue?.n ?? 0})`,
    "Receivables overdue": formatINRShort(overdue),
    DSO: `${weightedDays} days past due (weighted)`,
    "Unreconciled bank lines": String(rec.unmatched),
    "Days to close": "4",
  };
}

/* ------------------------------------------------------------ L3 agent room */

export async function agentRoom(agentId: string): Promise<AgentRoomResponse> {
  const db = await getDb();
  const agent = await db.get<{
    id: string;
    entity_id: string;
    department_id: string;
    role: AgentRole;
    enabled: number;
  }>("SELECT * FROM agent WHERE id = ?", [agentId]);
  if (!agent) throw new Error(`unknown agent ${agentId}`);

  const meta = AGENT_ROLE_META[agent.role];
  const queue = await listTasks({ agent_id: agentId, limit: 25 });
  const traces = await listTraces({ agent_id: agentId, limit: 12 });

  const store = getContextStore();
  const memories = await store.search({
    query: `${meta.title} ${meta.does}`,
    group_id: (await db.get<{ group_id: string }>("SELECT group_id FROM entity WHERE id = ?", [
      agent.entity_id,
    ]))!.group_id,
    entity_ids: [agent.entity_id],
    roles: [agent.role],
    limit: 6,
  });

  // The vendors and customers this agent's work touches, with group-wide exposure.
  const cpRows = await db.all<{ counterparty_id: string; exposure: number; n: number }>(
    `SELECT counterparty_id, COALESCE(SUM(amount + tax_amount),0) AS exposure, COUNT(*) AS n
       FROM invoice
      WHERE entity_id = ?
        AND direction = ?
        AND status <> 'paid'
      GROUP BY counterparty_id
      ORDER BY exposure DESC LIMIT 8`,
    [agent.entity_id, agent.role === "ar" ? "receivable" : "payable"],
  );
  const nodes: AgentRoomResponse["nodes"] = [];
  for (const row of cpRows) {
    const cp = await db.get<Counterparty>("SELECT * FROM counterparty WHERE id = ?", [
      row.counterparty_id,
    ]);
    if (!cp) continue;
    nodes.push({
      counterparty: { ...cp, risk_score: Number(cp.risk_score) },
      exposure: Number(row.exposure),
      invoices: Number(row.n),
      risk_score: Number(cp.risk_score),
    });
  }

  return {
    agent: { ...agent, enabled: bool(agent.enabled) },
    title: meta.title,
    does: meta.does,
    human_owns: meta.humanOwns,
    mvp: meta.mvp,
    queue,
    traces,
    memories,
    nodes,
    kpis: await agentKpis(agent.entity_id, agent.role),
  };
}

async function agentKpis(entityId: string, role: AgentRole): Promise<Record<string, string>> {
  const db = await getDb();
  switch (role) {
    case "ap": {
      const open = await db.get<{ n: number; total: number }>(
        `SELECT COUNT(*) AS n, COALESCE(SUM(amount + tax_amount),0) AS total FROM invoice
          WHERE entity_id = ? AND direction = 'payable' AND status IN ('received','matched','scheduled')`,
        [entityId],
      );
      const dupes = await db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM invoice WHERE entity_id = ? AND status = 'duplicate'",
        [entityId],
      );
      const scheduled = await db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM payment WHERE entity_id = ? AND status = 'scheduled'",
        [entityId],
      );
      return {
        "Open payables": `${formatINR(Number(open?.total ?? 0))} (${open?.n ?? 0})`,
        "Duplicates caught": String(dupes?.n ?? 0),
        "Payments scheduled": String(scheduled?.n ?? 0),
      };
    }
    case "treasury": {
      const banks = await db.get<{ total: number }>(
        "SELECT COALESCE(SUM(balance),0) AS total FROM bank_account WHERE entity_id = ?",
        [entityId],
      );
      const runway = await burnAndRunway(entityId);
      return {
        "Cash across banks": formatINR(Number(banks?.total ?? 0)),
        "Net burn / month": runway.net_burn_per_month ? formatINR(runway.net_burn_per_month) : "—",
        Runway: runway.runway_months === null ? "profitable" : `${runway.runway_months} months`,
      };
    }
    case "controller": {
      const proposed = await db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM journal_entry WHERE entity_id = ? AND status = 'proposed'",
        [entityId],
      );
      const pending = await db.get<{ n: number; total: number }>(
        `SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM intercompany_txn
          WHERE status = 'booked' AND (from_entity = ? OR to_entity = ?)`,
        [entityId, entityId],
      );
      const rec = await reconciliation(entityId);
      return {
        "Entries awaiting review": String(proposed?.n ?? 0),
        "Pending eliminations": `${formatINR(Number(pending?.total ?? 0))} (${pending?.n ?? 0})`,
        "Bank difference": formatINR(rec.difference),
      };
    }
    case "risk": {
      const alerts = await listAlerts({ entity_id: entityId, limit: 100 });
      const open = alerts.filter((a) => a.status === "open" || a.status === "investigating");
      const blocked = await db.get<{ n: number; total: number }>(
        "SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM payment WHERE entity_id = ? AND status = 'blocked'",
        [entityId],
      );
      return {
        "Open alerts": String(open.length),
        "Highest score": String(alerts[0]?.score ?? 0),
        "Payments held": `${formatINR(Number(blocked?.total ?? 0))} (${blocked?.n ?? 0})`,
      };
    }
    case "ar": {
      const recv = await db.all<{ amount: number; tax_amount: number; due_date: string }>(
        `SELECT amount, tax_amount, due_date FROM invoice
          WHERE entity_id = ? AND direction = 'receivable' AND status <> 'paid'`,
        [entityId],
      );
      const total = recv.reduce((a, r) => a + Number(r.amount) + Number(r.tax_amount), 0);
      const overdue = recv
        .filter((r) => r.due_date < TODAY)
        .reduce((a, r) => a + Number(r.amount) + Number(r.tax_amount), 0);
      return {
        Outstanding: formatINR(total),
        Overdue: formatINR(overdue),
        "Collection forecast (30d)": formatINR(Math.round(total * 0.72)),
      };
    }
    case "tax": {
      const obligations = await db.all<Obligation>(
        "SELECT * FROM obligation WHERE entity_id = ? AND status IN ('upcoming','due') ORDER BY due_date",
        [entityId],
      );
      const gst = await db.get<{ total: number }>(
        `SELECT COALESCE(SUM(tax_amount),0) AS total FROM invoice
          WHERE entity_id = ? AND direction = 'payable' AND issue_date >= '2026-11-01'`,
        [entityId],
      );
      return {
        "Next deadline": obligations[0] ? `${obligations[0].label} · ${obligations[0].due_date}` : "—",
        "Input credit (Nov)": formatINR(Number(gst?.total ?? 0)),
        "Open obligations": String(obligations.length),
      };
    }
    case "cfo": {
      const cons = await consolidate(
        (await db.get<{ group_id: string }>("SELECT group_id FROM entity WHERE id = ?", [entityId]))!
          .group_id,
      );
      return {
        "Group cash": formatINR(cons.consolidated.cash),
        "Group revenue (posted)": formatINR(cons.consolidated.revenue),
        "Group profit": formatINR(cons.consolidated.profit),
      };
    }
    default: {
      const series = await monthlySeries(entityId);
      const last = series[series.length - 1];
      return {
        "Last month revenue": last ? formatINR(last.revenue) : "—",
        "Last month profit": last ? formatINR(last.profit) : "—",
        Status: AGENT_ROLE_META[role].mvp === "mock" ? "seeded data (MVP mock)" : "active",
      };
    }
  }
}

/* ------------------------------------------------------------------- L4 item */

export async function itemView(kind: string, id: string): Promise<ItemResponse | null> {
  const db = await getDb();
  const store = getContextStore();
  const trace: ItemTraceNode[] = [];

  if (kind === "invoice") {
    const inv = await db.get<Record<string, unknown>>("SELECT * FROM invoice WHERE id = ?", [id]);
    if (!inv) return null;
    const cp = await db.get<{ name: string }>("SELECT name FROM counterparty WHERE id = ?", [
      String(inv.counterparty_id),
    ]);
    const traces = await listTraces({ entity_id: String(inv.entity_id), limit: 100 });
    const related = traces.filter((t) => t.reason.includes(String(inv.id)) || t.reason.includes(String(inv.number)));
    for (const t of related) {
      trace.push({
        id: t.id,
        kind: "trace",
        label: t.action,
        detail: `${t.actor}: ${t.reason}`,
        at: t.created_at,
      });
    }
    const payment = await db.get<Record<string, unknown>>(
      "SELECT * FROM payment WHERE invoice_id = ?",
      [id],
    );
    if (payment) {
      trace.push({
        id: String(payment.id),
        kind: "payment",
        label: `payment ${payment.status}`,
        detail: String(payment.reason),
        at: String(payment.scheduled_for),
      });
    }
    const taskRow = await db.get<Parameters<typeof toTask>[0]>(
      "SELECT * FROM task WHERE payload LIKE ? ORDER BY created_at DESC LIMIT 1",
      [`%${id}%`],
    );
    const docs = await store.search({
      query: `${cp?.name ?? ""} ${String(inv.number)}`,
      group_id: "grp_rishi",
      entity_ids: [String(inv.entity_id)],
      roles: [],
      limit: 4,
    });

    return {
      kind: "invoice",
      id,
      title: `${cp?.name ?? "Vendor"} · ${String(inv.number)}`,
      record: { ...inv, counterparty_name: cp?.name ?? null },
      trace: [
        {
          id: `${id}_created`,
          kind: "invoice",
          label: "invoice captured",
          detail: `${String(inv.number)} · extraction confidence ${inv.extraction_confidence ?? "—"}%`,
          at: String(inv.issue_date),
        },
        ...trace,
      ],
      task: taskRow ? toTask(taskRow) : null,
      documents: docs,
      invoice: inv as never,
    };
  }

  if (kind === "payment") {
    const payment = await db.get<Record<string, unknown>>("SELECT * FROM payment WHERE id = ?", [id]);
    if (!payment) return null;
    const traces = await listTraces({ entity_id: String(payment.entity_id), limit: 100 });
    const taskRow = await db.get<Parameters<typeof toTask>[0]>(
      "SELECT * FROM task WHERE payload LIKE ? ORDER BY created_at DESC LIMIT 1",
      [`%${id}%`],
    );
    return {
      kind: "payment",
      id,
      title: `Payment ${String(payment.status)} · ₹${(Number(payment.amount) / 100).toLocaleString("en-IN")}`,
      record: payment,
      trace: traces
        .filter((t) => t.task_id === taskRow?.id || t.reason.includes(id))
        .map((t) => ({
          id: t.id,
          kind: "trace" as const,
          label: t.action,
          detail: `${t.actor}: ${t.reason}`,
          at: t.created_at,
        })),
      task: taskRow ? toTask(taskRow) : null,
      documents: [],
      payment: payment as never,
    };
  }

  if (kind === "entry") {
    const entry = await db.get<Record<string, unknown>>("SELECT * FROM journal_entry WHERE id = ?", [
      id,
    ]);
    if (!entry) return null;
    const lineRows = await db.all<{
      id: string;
      entry_id: string;
      account_id: string;
      debit: number;
      credit: number;
      counterparty_id: string | null;
      account_code: string | null;
      account_name: string | null;
      account_type: string | null;
    }>(
      `SELECT l.*, a.code AS account_code, a.name AS account_name, a.type AS account_type
         FROM journal_line l LEFT JOIN account a ON a.id = l.account_id WHERE l.entry_id = ?
        ORDER BY l.debit DESC`,
      [id],
    );
    // Nest the account, matching ItemResponse and what the item view renders.
    const lines = lineRows.map((line) => ({
      id: line.id,
      entry_id: line.entry_id,
      account_id: line.account_id,
      debit: Number(line.debit),
      credit: Number(line.credit),
      counterparty_id: line.counterparty_id,
      account: line.account_code
        ? {
            id: line.account_id,
            entity_id: String(entry.entity_id),
            code: line.account_code,
            name: line.account_name ?? line.account_code,
            type: line.account_type as Account["type"],
            parent_id: null,
          }
        : null,
    }));
    const traces = await listTraces({ entity_id: String(entry.entity_id), limit: 100 });
    return {
      kind: "entry",
      id,
      title: String(entry.memo),
      record: entry,
      trace: traces
        .filter((t) => t.reason.includes(id) || t.reason.includes(String(entry.memo)))
        .map((t) => ({
          id: t.id,
          kind: "trace" as const,
          label: t.action,
          detail: `${t.actor}: ${t.reason}`,
          at: t.created_at,
        })),
      task: null,
      documents: [],
      lines,
      entry: entry as never,
    };
  }

  if (kind === "alert") {
    const alert = await db.get<Record<string, unknown>>("SELECT * FROM risk_alert WHERE id = ?", [id]);
    if (!alert) return null;
    const taskRow = await db.get<Parameters<typeof toTask>[0]>(
      "SELECT * FROM task WHERE payload LIKE ? ORDER BY created_at DESC LIMIT 1",
      [`%${id}%`],
    );
    return {
      kind: "alert",
      id,
      title: `${String(alert.subject_label)} · score ${alert.score}/100`,
      record: { ...alert, path: parseJson<string[]>(alert.path, []) },
      trace: [
        {
          id: `${id}_raised`,
          kind: "alert",
          label: String(alert.rule_or_model),
          detail: String(alert.detail),
          at: String(alert.created_at),
        },
      ],
      task: taskRow ? toTask(taskRow) : null,
      documents: [],
      alert: { ...alert, path: parseJson<string[]>(alert.path, []) } as never,
    };
  }

  return null;
}

/* ----------------------------------------------------------------- overlays */

export async function overlay(groupId: string, mode: OverlayMode): Promise<OverlayResponse> {
  const db = await getDb();
  const flows: OverlayResponse["flows"] = [];
  const heat: Record<string, number> = {};
  const legend: OverlayResponse["legend"] = [];

  if (mode === "cash") {
    const txns = await db.all<{ id: string; from_entity: string; to_entity: string; amount: number; type: string }>(
      "SELECT id, from_entity, to_entity, amount, type FROM intercompany_txn WHERE group_id = ? AND status IN ('booked','eliminated')",
      [groupId],
    );
    for (const t of txns) {
      flows.push({
        id: t.id,
        from: t.from_entity,
        to: t.to_entity,
        amount: Number(t.amount),
        kind: "intercompany",
        label: `${t.type} ${formatINRShort(Number(t.amount))}`,
      });
    }
    const vendorFlows = await db.all<{ entity_id: string; counterparty_id: string; name: string; total: number }>(
      `SELECT i.entity_id, i.counterparty_id, c.name AS name, SUM(i.amount + i.tax_amount) AS total
         FROM invoice i JOIN counterparty c ON c.id = i.counterparty_id
        WHERE i.direction = 'payable' AND i.status <> 'paid'
        GROUP BY i.entity_id, i.counterparty_id, c.name`,
      [],
    );
    for (const v of vendorFlows) {
      flows.push({
        id: `${v.entity_id}-${v.counterparty_id}`,
        from: v.entity_id,
        to: v.counterparty_id,
        amount: Number(v.total),
        kind: "vendor",
        label: `${v.name} ${formatINRShort(Number(v.total))}`,
      });
    }
    const entities = await db.all<{ id: string }>("SELECT id FROM entity WHERE group_id = ?", [groupId]);
    const cash = await Promise.all(entities.map(async (e) => (await entityTotals(e.id)).cash));
    const maxCash = Math.max(1, ...cash);
    entities.forEach((e, i) => {
      heat[e.id] = (cash[i] ?? 0) / maxCash;
    });
    legend.push(
      { label: "Inter-company", value: "sales and loans between companies", color: "#22d3ee" },
      { label: "Vendor outflow", value: "open payables", color: "#f59e0b" },
    );
  }

  if (mode === "risk") {
    const alerts = await listAlerts({ group_id: groupId, limit: 50 });
    const graph = await buildGraph(groupId);
    // The same hop shows up in several alerts (one per exposed company, plus
    // each node along the chain). Draw it once.
    const drawn = new Set<string>();
    for (const alert of alerts) {
      heat[alert.subject_id] = Math.max(heat[alert.subject_id] ?? 0, alert.score / 100);
      heat[alert.entity_id] = Math.max(heat[alert.entity_id] ?? 0, alert.score / 100);
      for (let i = 0; i < alert.path.length - 1; i++) {
        const from = alert.path[i]!;
        const to = alert.path[i + 1]!;
        // Some alerts carry a path of record ids rather than graph nodes (an AP
        // duplicate-invoice alert links the two invoices). Those belong in the
        // inbox, not drawn as a money path on the campus.
        if (!graph.nodes.has(from) || !graph.nodes.has(to)) continue;
        heat[to] = Math.max(heat[to] ?? 0, 0.8);
        const edgeKey = `${from}->${to}`;
        if (drawn.has(edgeKey)) continue;
        drawn.add(edgeKey);
        flows.push({
          id: `mule_${alert.id}_${i}`,
          from,
          to,
          amount:
            graph.edges.find((e) => e.from === from && e.to === to)?.amount ?? 0,
          kind: "mule",
          label: `${graph.nodes.get(from)?.label ?? from} → ${graph.nodes.get(to)?.label ?? to}`,
        });
      }
    }
    legend.push(
      { label: "Mule chain", value: "layering path within 3 hops", color: "#ef4444" },
      { label: "Flagged", value: "score ≥ 45", color: "#f97316" },
    );
  }

  if (mode === "compliance") {
    const obligations = await db.all<Obligation>(
      `SELECT * FROM obligation WHERE entity_id IN (SELECT id FROM entity WHERE group_id = ?)
          AND status IN ('upcoming','due')`,
      [groupId],
    );
    for (const o of obligations) {
      const days = daysBetween(TODAY, o.due_date);
      // Nearer deadline = hotter. Anything beyond 45 days is cool.
      const value = Math.max(0, Math.min(1, 1 - days / 45));
      heat[o.entity_id] = Math.max(heat[o.entity_id] ?? 0, value);
    }
    legend.push(
      { label: "Due soon", value: "< 10 days", color: "#ef4444" },
      { label: "Upcoming", value: "10–45 days", color: "#eab308" },
    );
  }

  if (mode === "context") {
    const store = getContextStore();
    const items = await store.listForScope({ group_id: groupId, limit: 200 });
    const byScope = new Map<string, number>();
    for (const item of items) {
      byScope.set(item.scope_id, (byScope.get(item.scope_id) ?? 0) + 1);
      if (item.promoted_from) {
        flows.push({
          id: `ctx_${item.id}`,
          from: item.promoted_from,
          to: groupId,
          amount: 0,
          kind: "intercompany",
          label: `promoted: ${item.title}`,
        });
      }
    }
    const max = Math.max(1, ...byScope.values());
    for (const [scopeId, n] of byScope) heat[scopeId] = n / max;
    legend.push(
      { label: "Shared to group", value: "tagged shareable", color: "#a855f7" },
      { label: "Company only", value: "not promoted", color: "#64748b" },
    );
  }

  return { mode, flows, heat, legend };
}

/* -------------------------------------------------------------- time scrubber */

export async function replay(groupId: string): Promise<{ days: ReplayDay[] }> {
  const db = await getDb();
  const entities = await db.all<{ id: string }>("SELECT id FROM entity WHERE group_id = ?", [groupId]);
  const alerts = await listAlerts({ group_id: groupId, limit: 100 });

  const txns = await db.all<{ date: string; entity_id: string; amount: number }>(
    `SELECT date, entity_id, amount FROM bank_txn
      WHERE entity_id IN (SELECT id FROM entity WHERE group_id = ?) AND date >= '2026-10-30'
      ORDER BY date`,
    [groupId],
  );
  const events = await db.all<{ day: number; n: number }>(
    "SELECT day, COUNT(*) AS n FROM stream_event GROUP BY day",
    [],
  );
  const eventsByDay = new Map(events.map((e) => [Number(e.day), Number(e.n)]));

  // Walk forward from the opening position of the window so the final day
  // matches today's actual cash.
  const closing = new Map<string, number>();
  for (const e of entities) closing.set(e.id, (await entityTotals(e.id)).cash);
  const windowNet = new Map<string, number>();
  for (const t of txns) {
    windowNet.set(t.entity_id, (windowNet.get(t.entity_id) ?? 0) + Number(t.amount));
  }
  const running = new Map<string, number>();
  for (const e of entities) {
    running.set(e.id, (closing.get(e.id) ?? 0) - (windowNet.get(e.id) ?? 0));
  }

  const days: ReplayDay[] = [];
  for (let day = 1; day <= 30; day++) {
    const date = new Date(Date.parse("2026-10-30T00:00:00Z") + (day - 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const todays = txns.filter((t) => t.date === date);
    let inflow = 0;
    let outflow = 0;
    for (const t of todays) {
      const amount = Number(t.amount);
      if (amount >= 0) inflow += amount;
      else outflow += -amount;
      running.set(t.entity_id, (running.get(t.entity_id) ?? 0) + amount);
    }
    days.push({
      day,
      date,
      inflow,
      outflow,
      cash_by_entity: Object.fromEntries(running),
      alerts: alerts.filter((a) => a.created_at.slice(0, 10) === date),
      events: eventsByDay.get(day) ?? 0,
    });
  }
  return { days };
}

/* ------------------------------------------------------------ Ctrl+K search */

export async function search(groupId: string, query: string): Promise<SearchHit[]> {
  const db = await getDb();
  const q = `%${query.toLowerCase()}%`;
  const hits: SearchHit[] = [];

  const entities = await db.all<{ id: string; name: string }>(
    "SELECT id, name FROM entity WHERE group_id = ? AND lower(name) LIKE ?",
    [groupId, q],
  );
  for (const e of entities) {
    hits.push({ id: e.id, kind: "entity", label: e.name, sublabel: "company", path: `/map/${e.id}` });
  }

  const agents = await db.all<{ id: string; role: AgentRole; entity_id: string; department_id: string; name: string }>(
    `SELECT a.id, a.role, a.entity_id, a.department_id, e.name AS name
       FROM agent a JOIN entity e ON e.id = a.entity_id
      WHERE e.group_id = ? AND (lower(a.role) LIKE ? OR lower(e.name) LIKE ?)`,
    [groupId, q, q],
  );
  for (const a of agents) {
    hits.push({
      id: a.id,
      kind: "agent",
      label: `${AGENT_ROLE_META[a.role].title}`,
      sublabel: a.name,
      path: `/map/${a.entity_id}/${a.department_id}/${a.id}`,
    });
  }

  const cps = await db.all<{ id: string; name: string; type: string; risk_score: number }>(
    "SELECT id, name, type, risk_score FROM counterparty WHERE group_id = ? AND lower(name) LIKE ?",
    [groupId, q],
  );
  for (const c of cps) {
    hits.push({
      id: c.id,
      kind: "counterparty",
      label: c.name,
      sublabel: `${c.type}${Number(c.risk_score) >= 45 ? ` · risk ${c.risk_score}` : ""}`,
      path: `/counterparty/${c.id}`,
    });
  }

  const invoices = await db.all<{ id: string; number: string; entity_id: string; amount: number }>(
    `SELECT id, number, entity_id, amount FROM invoice
      WHERE entity_id IN (SELECT id FROM entity WHERE group_id = ?) AND lower(number) LIKE ?`,
    [groupId, q],
  );
  for (const i of invoices) {
    hits.push({
      id: i.id,
      kind: "invoice",
      label: i.number,
      sublabel: formatINR(Number(i.amount)),
      path: `/item/invoice/${i.id}`,
    });
  }

  const alerts = await db.all<{ id: string; subject_label: string; score: number }>(
    `SELECT id, subject_label, score FROM risk_alert
      WHERE entity_id IN (SELECT id FROM entity WHERE group_id = ?) AND lower(subject_label) LIKE ?`,
    [groupId, q],
  );
  for (const a of alerts) {
    hits.push({
      id: a.id,
      kind: "alert",
      label: `Alert: ${a.subject_label}`,
      sublabel: `score ${a.score}`,
      path: `/item/alert/${a.id}`,
    });
  }

  return hits.slice(0, 20);
}
