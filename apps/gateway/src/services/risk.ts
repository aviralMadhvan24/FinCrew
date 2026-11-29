/**
 * Risk service: the "Watch" and "Onboard" modules.
 *
 * The spec's fallback row is what ships here: instead of a trained GraphSAGE
 * model, this is an explainable rule ensemble over the same graph — fan-in,
 * fan-out, pass-through ratio, velocity, device reuse, newness — plus a bounded
 * path search that finds layering chains within N hops. Same inputs, same
 * alerts, same UI; every score comes with the features that produced it, which
 * a GNN would not give you for free.
 *
 * The graph is built in-process from the settlement feed (Account Aggregator /
 * payment-gateway shaped), the counterparty table and the device table. The
 * production shape mirrors this into Neo4j; that sync is NOT implemented in
 * this build — see docs/ARCHITECTURE.md.
 */
import type { Counterparty, RiskAlert, SettlementEdge } from "@fincrew/schema";
import { getDb, jsonCol, parseJson } from "../db/index.js";
import { TODAY, daysBetween, newId } from "../lib/ids.js";

export interface GraphNode {
  id: string;
  label: string;
  kind: "counterparty" | "entity" | "device";
  risk_score: number;
  in_amount: number;
  out_amount: number;
  in_degree: number;
  out_degree: number;
  first_seen: string;
  kyc_status: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  amount: number;
  count: number;
  kind: "settlement" | "device";
}

export interface RiskGraph {
  nodes: Map<string, GraphNode>;
  out: Map<string, GraphEdge[]>;
  in: Map<string, GraphEdge[]>;
  edges: GraphEdge[];
}

export async function buildGraph(groupId: string): Promise<RiskGraph> {
  const db = await getDb();
  const counterparties = await db.all<Counterparty & { onboarded_on: string }>(
    "SELECT * FROM counterparty WHERE group_id = ?",
    [groupId],
  );
  const settlements = await db.all<SettlementEdge>(
    "SELECT * FROM settlement_edge WHERE group_id = ?",
    [groupId],
  );
  const devices = await db.all<{
    id: string;
    fingerprint: string;
    first_seen: string;
    linked_counterparties: string;
    liveness_score: number;
    deepfake_score: number;
  }>("SELECT * FROM device", []);

  const nodes = new Map<string, GraphNode>();
  for (const cp of counterparties) {
    nodes.set(cp.id, {
      id: cp.id,
      label: cp.name,
      kind: cp.entity_id ? "entity" : "counterparty",
      risk_score: Number(cp.risk_score ?? 0),
      in_amount: 0,
      out_amount: 0,
      in_degree: 0,
      out_degree: 0,
      first_seen: cp.onboarded_on,
      kyc_status: String(cp.kyc_status ?? "none"),
    });
  }
  for (const d of devices) {
    nodes.set(d.id, {
      id: d.id,
      label: d.fingerprint,
      kind: "device",
      risk_score: 0,
      in_amount: 0,
      out_amount: 0,
      in_degree: 0,
      out_degree: 0,
      first_seen: d.first_seen,
      kyc_status: "n/a",
    });
  }

  const out = new Map<string, GraphEdge[]>();
  const inn = new Map<string, GraphEdge[]>();
  const edges: GraphEdge[] = [];

  const addEdge = (edge: GraphEdge) => {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) return;
    edges.push(edge);
    (out.get(edge.from) ?? out.set(edge.from, []).get(edge.from)!).push(edge);
    (inn.get(edge.to) ?? inn.set(edge.to, []).get(edge.to)!).push(edge);
    const f = nodes.get(edge.from)!;
    const t = nodes.get(edge.to)!;
    f.out_amount += edge.amount;
    f.out_degree += 1;
    t.in_amount += edge.amount;
    t.in_degree += 1;
  };

  for (const s of settlements) {
    addEdge({
      from: s.from_counterparty,
      to: s.to_counterparty,
      amount: Number(s.amount),
      count: Number(s.txn_count ?? 1),
      kind: "settlement",
    });
  }
  for (const d of devices) {
    const linked = parseJson<string[]>(d.linked_counterparties, []);
    for (const cp of linked) addEdge({ from: d.id, to: cp, amount: 0, count: 1, kind: "device" });
  }

  return { nodes, out, in: inn, edges };
}

export interface Feature {
  name: string;
  value: string;
  /** Points this feature contributed to the score. */
  points: number;
}

export interface Finding {
  subject: GraphNode;
  score: number;
  features: Feature[];
  /** The layering chain, as node ids. */
  path: string[];
  rule: string;
  detail: string;
}

/** Longest value-preserving chain out of `start`, up to `maxHops` hops. */
function traceChain(graph: RiskGraph, start: string, maxHops: number): string[] {
  let best: string[] = [start];
  const walk = (node: string, path: string[]) => {
    if (path.length - 1 >= maxHops) return;
    const next = (graph.out.get(node) ?? [])
      .filter((e) => e.kind === "settlement" && !path.includes(e.to))
      .sort((a, b) => b.amount - a.amount);
    for (const edge of next.slice(0, 2)) {
      const candidate = [...path, edge.to];
      if (candidate.length > best.length) best = candidate;
      walk(edge.to, candidate);
    }
  };
  walk(start, [start]);
  return best;
}

const MAX_HOPS = 3;

/**
 * Score one node. Points are additive and capped at 100; each one names itself
 * so the investigator view can show "why this fired".
 */
export function scoreNode(graph: RiskGraph, node: GraphNode): Finding | null {
  if (node.kind !== "counterparty") return null;

  const features: Feature[] = [];
  const inflow = node.in_amount;
  const outflow = node.out_amount;
  const passThrough = inflow > 0 ? outflow / inflow : 0;
  const ageDays = daysBetween(node.first_seen, TODAY);

  // Fan-in: many distinct payers into one account.
  if (node.in_degree >= 5) {
    features.push({
      name: "fan_in",
      value: `${node.in_degree} distinct payers`,
      points: Math.min(30, 10 + (node.in_degree - 4) * 4),
    });
  }
  // Fan-out: money leaves to several accounts straight after arriving.
  if (node.out_degree >= 2 && node.in_degree >= 3) {
    features.push({
      name: "fan_out",
      value: `${node.out_degree} onward payees`,
      points: Math.min(20, 8 + node.out_degree * 3),
    });
  }
  // Pass-through: an account that keeps nothing is not a trading business.
  if (inflow > 0 && passThrough >= 0.85) {
    features.push({
      name: "pass_through",
      value: `${Math.round(passThrough * 100)}% of inflow forwarded`,
      points: 22,
    });
  }
  // Velocity: high value through a brand-new account.
  if (ageDays <= 30 && inflow >= 500_000) {
    features.push({
      name: "velocity_new_account",
      value: `₹${Math.round(inflow / 100).toLocaleString("en-IN")} in ${ageDays} days of life`,
      points: 18,
    });
  }
  if (ageDays <= 14) {
    features.push({ name: "account_age", value: `onboarded ${ageDays} days ago`, points: 8 });
  }
  if (node.kyc_status === "pending" || node.kyc_status === "failed") {
    features.push({ name: "kyc", value: `KYC ${node.kyc_status}`, points: 10 });
  }

  // Device reuse from Onboard: the same device onboarded more than one party.
  const deviceEdges = (graph.in.get(node.id) ?? []).filter((e) => e.kind === "device");
  for (const edge of deviceEdges) {
    const shared = (graph.out.get(edge.from) ?? []).filter((e) => e.kind === "device");
    if (shared.length > 1) {
      const others = shared
        .map((e) => graph.nodes.get(e.to)?.label ?? e.to)
        .filter((l) => l !== node.label);
      features.push({
        name: "device_reuse",
        value: `same device as ${others.join(", ")}`,
        points: 20,
      });
    }
  }

  const path = traceChain(graph, node.id, MAX_HOPS);
  if (path.length >= 3) {
    features.push({
      name: "layering_chain",
      value: `${path.length - 1}-hop chain to ${graph.nodes.get(path[path.length - 1]!)?.label ?? "unknown"}`,
      points: 10 * (path.length - 2),
    });
  }

  const score = Math.min(100, features.reduce((a, f) => a + f.points, 0));
  if (score < 45) return null;

  const chainLabels = path.map((id) => graph.nodes.get(id)?.label ?? id);
  const detail = [
    `${node.label}: ${features.map((f) => `${f.name} (${f.value})`).join("; ")}.`,
    path.length >= 3 ? `Chain: ${chainLabels.join(" → ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    subject: node,
    score,
    features,
    path,
    rule: features.some((f) => f.name === "layering_chain")
      ? "watch.mule_ring.v1"
      : "watch.anomaly.v1",
    detail,
  };
}

export interface ScanResult {
  scanned: number;
  findings: Finding[];
  alerts: RiskAlert[];
  /** Hops of the longest chain found, for the "flagged within 3 hops" metric. */
  max_hops: number;
  ms: number;
}

/**
 * Full scan. Writes/updates `risk_alert` rows and the counterparty risk score,
 * and returns everything it found so the caller can push alerts over the socket.
 */
export async function scanGroup(
  groupId: string,
  opts: { created_at?: string } = {},
): Promise<ScanResult> {
  const started = Date.now();
  const db = await getDb();
  const graph = await buildGraph(groupId);

  const findings: Finding[] = [];
  for (const node of graph.nodes.values()) {
    const finding = scoreNode(graph, node);
    if (finding) findings.push(finding);
  }
  findings.sort((a, b) => b.score - a.score);

  // Which entities have exposure to the subject (an invoice, a payment or a
  // settlement). An alert is raised per exposed entity so both companies in the
  // group see it, which is the point of a shared risk graph.
  const alerts: RiskAlert[] = [];
  for (const finding of findings) {
    const exposed = await db.all<{ entity_id: string }>(
      `SELECT DISTINCT entity_id FROM invoice WHERE counterparty_id = ?
       UNION SELECT DISTINCT entity_id FROM payment WHERE counterparty_id = ?
       UNION SELECT DISTINCT entity_id FROM bank_txn WHERE counterparty_id = ?`,
      [finding.subject.id, finding.subject.id, finding.subject.id],
    );
    const entityIds = exposed.map((e) => e.entity_id);
    if (entityIds.length === 0) {
      const fallback = await db.get<{ id: string }>(
        "SELECT id FROM entity WHERE group_id = ? ORDER BY id LIMIT 1",
        [groupId],
      );
      if (fallback) entityIds.push(fallback.id);
    }

    for (const entityId of entityIds) {
      const existing = await db.get<{ id: string; status: string }>(
        "SELECT id, status FROM risk_alert WHERE entity_id = ? AND subject_id = ? AND rule_or_model = ?",
        [entityId, finding.subject.id, finding.rule],
      );
      const createdAt = opts.created_at ?? new Date().toISOString();
      if (existing) {
        await db.run("UPDATE risk_alert SET score = ?, detail = ?, path = ? WHERE id = ?", [
          finding.score,
          finding.detail,
          jsonCol(finding.path),
          existing.id,
        ]);
        alerts.push({
          id: existing.id,
          entity_id: entityId,
          subject_id: finding.subject.id,
          subject_label: finding.subject.label,
          score: finding.score,
          rule_or_model: finding.rule,
          status: existing.status as RiskAlert["status"],
          detail: finding.detail,
          path: finding.path,
          created_at: createdAt,
        });
      } else {
        const alert: RiskAlert = {
          id: newId("alert"),
          entity_id: entityId,
          subject_id: finding.subject.id,
          subject_label: finding.subject.label,
          score: finding.score,
          rule_or_model: finding.rule,
          status: "open",
          detail: finding.detail,
          path: finding.path,
          created_at: createdAt,
        };
        await db.run(
          `INSERT INTO risk_alert
             (id, entity_id, subject_id, subject_label, score, rule_or_model, status, detail, path, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [
            alert.id,
            alert.entity_id,
            alert.subject_id,
            alert.subject_label,
            alert.score,
            alert.rule_or_model,
            alert.status,
            alert.detail,
            jsonCol(alert.path),
            alert.created_at,
          ],
        );
        alerts.push(alert);
      }
    }

    await db.run("UPDATE counterparty SET risk_score = ? WHERE id = ?", [
      finding.score,
      finding.subject.id,
    ]);
  }

  const maxHops = findings.reduce((a, f) => Math.max(a, f.path.length - 1), 0);
  return {
    scanned: graph.nodes.size,
    findings,
    alerts,
    max_hops: maxHops,
    ms: Date.now() - started,
  };
}

export async function listAlerts(filter: {
  entity_id?: string;
  group_id?: string;
  status?: string;
  limit?: number;
}): Promise<RiskAlert[]> {
  const db = await getDb();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.entity_id) {
    where.push("entity_id = ?");
    params.push(filter.entity_id);
  }
  if (filter.group_id) {
    where.push("entity_id IN (SELECT id FROM entity WHERE group_id = ?)");
    params.push(filter.group_id);
  }
  if (filter.status) {
    where.push("status = ?");
    params.push(filter.status);
  }
  const rows = await db.all<Omit<RiskAlert, "path"> & { path: string }>(
    `SELECT * FROM risk_alert ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY score DESC, created_at DESC LIMIT ?`,
    [...params, filter.limit ?? 50],
  );
  return rows.map((r) => ({ ...r, score: Number(r.score), path: parseJson<string[]>(r.path, []) }));
}

export async function setAlertStatus(
  alertId: string,
  status: RiskAlert["status"],
): Promise<RiskAlert | null> {
  const db = await getDb();
  await db.run("UPDATE risk_alert SET status = ? WHERE id = ?", [status, alertId]);
  const row = await db.get<Omit<RiskAlert, "path"> & { path: string }>(
    "SELECT * FROM risk_alert WHERE id = ?",
    [alertId],
  );
  return row ? { ...row, score: Number(row.score), path: parseJson<string[]>(row.path, []) } : null;
}

/** Investigator case view: the subject, its neighbours and the chain. */
export async function caseView(groupId: string, subjectId: string) {
  const graph = await buildGraph(groupId);
  const node = graph.nodes.get(subjectId);
  if (!node) return null;
  const finding = scoreNode(graph, node);
  const neighbours = [
    ...(graph.in.get(subjectId) ?? []).map((e) => ({
      direction: "in" as const,
      node: graph.nodes.get(e.from)!,
      amount: e.amount,
      kind: e.kind,
    })),
    ...(graph.out.get(subjectId) ?? []).map((e) => ({
      direction: "out" as const,
      node: graph.nodes.get(e.to)!,
      amount: e.amount,
      kind: e.kind,
    })),
  ].filter((n) => n.node);

  return {
    subject: node,
    score: finding?.score ?? node.risk_score,
    features: finding?.features ?? [],
    path: finding?.path ?? [subjectId],
    path_labels: (finding?.path ?? [subjectId]).map((id) => graph.nodes.get(id)?.label ?? id),
    neighbours,
  };
}
