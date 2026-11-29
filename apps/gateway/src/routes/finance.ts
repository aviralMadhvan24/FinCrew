import { Router } from "express";
import { DecisionRequest } from "@fincrew/schema";
import { getDb, parseJson } from "../db/index.js";
import { publish } from "../lib/bus.js";
import { exportChain, listTraces, verifyChain } from "../services/audit.js";
import {
  consolidate,
  entityTotals,
  listEntries,
  monthlySeries,
  reconciliation,
} from "../services/ledger.js";
import { decideTask, listTasks, queueCount } from "../services/tasks.js";

export const financeRouter = Router();

/* ---------------------------------------------------------------- approvals */

financeRouter.get("/tasks", async (req, res) => {
  const tasks = await listTasks({
    entity_id: req.query.entity_id ? String(req.query.entity_id) : undefined,
    agent_id: req.query.agent_id ? String(req.query.agent_id) : undefined,
    group_id: req.query.group_id ? String(req.query.group_id) : undefined,
    status: req.query.status ? (String(req.query.status) as never) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
  });
  res.json(tasks);
});

financeRouter.post("/tasks/:id/decision", async (req, res) => {
  const parsed = DecisionRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "bad request" });
    return;
  }
  const result = await decideTask(
    req.params.id,
    parsed.data.decision,
    parsed.data.actor,
    parsed.data.note,
  );
  if (result.task) {
    publish({ type: "task_decided", task: result.task });
    publish({ type: "queue", agent_id: result.task.agent_id, count: await queueCount(result.task.agent_id) });
  }
  res.status(result.ok ? 200 : 409).json(result);
});

/* ------------------------------------------------------------------- ledger */

financeRouter.get("/ledger/entries", async (req, res) => {
  res.json(
    await listEntries({
      entity_id: req.query.entity_id ? String(req.query.entity_id) : undefined,
      status: req.query.status ? (String(req.query.status) as never) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    }),
  );
});

financeRouter.get("/ledger/totals/:entityId", async (req, res) => {
  res.json(await entityTotals(req.params.entityId));
});

financeRouter.get("/ledger/series/:entityId", async (req, res) => {
  res.json(await monthlySeries(req.params.entityId));
});

financeRouter.get("/ledger/reconciliation/:entityId", async (req, res) => {
  res.json(await reconciliation(req.params.entityId));
});

financeRouter.get("/ledger/consolidation/:groupId", async (req, res) => {
  res.json(await consolidate(req.params.groupId));
});

financeRouter.get("/ledger/intercompany/:groupId", async (req, res) => {
  const db = await getDb();
  res.json(
    await db.all(
      "SELECT * FROM intercompany_txn WHERE group_id = ? ORDER BY date DESC",
      [req.params.groupId],
    ),
  );
});

/* ------------------------------------------------------------------- audit */

financeRouter.get("/audit/traces", async (req, res) => {
  res.json(
    await listTraces({
      entity_id: req.query.entity_id ? String(req.query.entity_id) : undefined,
      agent_id: req.query.agent_id ? String(req.query.agent_id) : undefined,
      task_id: req.query.task_id ? String(req.query.task_id) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    }),
  );
});

financeRouter.get("/audit/verify", async (_req, res) => {
  res.json(await verifyChain());
});

financeRouter.get("/audit/export", async (_req, res) => {
  const out = await exportChain();
  res.setHeader("content-disposition", 'attachment; filename="fincrew-audit-trail.json"');
  res.json(out);
});

/* ------------------------------------------------- reference / lookup data */

financeRouter.get("/invoices", async (req, res) => {
  const db = await getDb();
  const where: string[] = [];
  const params: unknown[] = [];
  if (req.query.entity_id) {
    where.push("i.entity_id = ?");
    params.push(String(req.query.entity_id));
  }
  if (req.query.direction) {
    where.push("i.direction = ?");
    params.push(String(req.query.direction));
  }
  res.json(
    await db.all(
      `SELECT i.*, c.name AS counterparty_name, c.risk_score AS counterparty_risk
         FROM invoice i JOIN counterparty c ON c.id = i.counterparty_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY i.issue_date DESC`,
      params,
    ),
  );
});

financeRouter.get("/payments", async (req, res) => {
  const db = await getDb();
  res.json(
    await db.all(
      `SELECT p.*, c.name AS counterparty_name FROM payment p
         JOIN counterparty c ON c.id = p.counterparty_id
        ${req.query.entity_id ? "WHERE p.entity_id = ?" : ""}
        ORDER BY p.scheduled_for DESC`,
      req.query.entity_id ? [String(req.query.entity_id)] : [],
    ),
  );
});

financeRouter.get("/counterparties/:groupId", async (req, res) => {
  const db = await getDb();
  const rows = await db.all<Record<string, unknown>>(
    `SELECT c.*,
            (SELECT COALESCE(SUM(amount + tax_amount),0) FROM invoice i
              WHERE i.counterparty_id = c.id AND i.status <> 'paid') AS exposure
       FROM counterparty c WHERE c.group_id = ? ORDER BY c.risk_score DESC, c.name`,
    [req.params.groupId],
  );
  res.json(rows);
});

financeRouter.get("/counterparty/:id", async (req, res) => {
  const db = await getDb();
  const cp = await db.get<Record<string, unknown>>("SELECT * FROM counterparty WHERE id = ?", [
    req.params.id,
  ]);
  if (!cp) {
    res.status(404).json({ error: "unknown counterparty" });
    return;
  }
  const invoices = await db.all(
    "SELECT * FROM invoice WHERE counterparty_id = ? ORDER BY issue_date DESC",
    [req.params.id],
  );
  const payments = await db.all(
    "SELECT * FROM payment WHERE counterparty_id = ? ORDER BY scheduled_for DESC",
    [req.params.id],
  );
  const devices = await db.all<{ id: string; fingerprint: string; linked_counterparties: string }>(
    "SELECT * FROM device",
    [],
  );
  res.json({
    counterparty: cp,
    invoices,
    payments,
    devices: devices.filter((d) =>
      parseJson<string[]>(d.linked_counterparties, []).includes(req.params.id),
    ),
  });
});

financeRouter.get("/obligations/:entityId", async (req, res) => {
  const db = await getDb();
  res.json(
    await db.all("SELECT * FROM obligation WHERE entity_id = ? ORDER BY due_date", [
      req.params.entityId,
    ]),
  );
});

financeRouter.get("/budgets/:entityId", async (req, res) => {
  const db = await getDb();
  res.json(
    await db.all(
      `SELECT b.*, d.name AS department_name FROM budget b
         JOIN department d ON d.id = b.department_id
        WHERE b.entity_id = ? ORDER BY d.floor`,
      [req.params.entityId],
    ),
  );
});

financeRouter.get("/bank/:entityId", async (req, res) => {
  const db = await getDb();
  res.json({
    accounts: await db.all("SELECT * FROM bank_account WHERE entity_id = ? ORDER BY id", [
      req.params.entityId,
    ]),
    transactions: await db.all(
      `SELECT * FROM bank_txn WHERE entity_id = ? ORDER BY date DESC LIMIT 60`,
      [req.params.entityId],
    ),
  });
});
