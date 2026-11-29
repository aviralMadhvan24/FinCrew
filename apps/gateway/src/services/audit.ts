/**
 * Hash-chained, append-only decision trace.
 *
 * Every agent action and every human decision lands here with its reason and
 * the context ids that backed it. Each row hashes (prev_hash + payload), so a
 * silently edited or deleted row breaks verification — that is the audit story
 * the spec sells, and `verifyChain()` is what the demo runs on stage.
 */
import crypto from "node:crypto";
import type { DecisionTrace } from "@fincrew/schema";
import { getDb, jsonCol, parseJson } from "../db/index.js";
import { newId, nowIso } from "../lib/ids.js";

export const GENESIS_HASH = "0".repeat(64);

export interface TraceInput {
  entity_id: string;
  agent_id: string | null;
  task_id: string | null;
  action: string;
  reason: string;
  meko_refs?: string[];
  actor: string;
  /** Overrides the wall clock for seeded history. */
  created_at?: string;
}

function hashRow(row: {
  id: string;
  entity_id: string;
  agent_id: string | null;
  task_id: string | null;
  action: string;
  reason: string;
  meko_refs: string[];
  actor: string;
  created_at: string;
  prev_hash: string;
}): string {
  const canonical = [
    row.id,
    row.entity_id,
    row.agent_id ?? "",
    row.task_id ?? "",
    row.action,
    row.reason,
    row.meko_refs.join(","),
    row.actor,
    row.created_at,
    row.prev_hash,
  ].join("|");
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

interface TraceRow {
  id: string;
  entity_id: string;
  agent_id: string | null;
  task_id: string | null;
  action: string;
  reason: string;
  meko_refs: string;
  actor: string;
  created_at: string;
  prev_hash: string;
  hash: string;
  seq: number;
}

function toTrace(row: TraceRow): DecisionTrace {
  return {
    id: row.id,
    entity_id: row.entity_id,
    agent_id: row.agent_id,
    task_id: row.task_id,
    action: row.action,
    reason: row.reason,
    meko_refs: parseJson<string[]>(row.meko_refs, []),
    actor: row.actor,
    created_at: row.created_at,
    prev_hash: row.prev_hash,
    hash: row.hash,
  };
}

export async function appendTrace(input: TraceInput): Promise<DecisionTrace> {
  const db = await getDb();
  const tip = await db.get<{ hash: string; seq: number }>(
    "SELECT hash, seq FROM decision_trace ORDER BY seq DESC LIMIT 1",
  );
  const row = {
    id: newId("tr"),
    entity_id: input.entity_id,
    agent_id: input.agent_id,
    task_id: input.task_id,
    action: input.action,
    reason: input.reason,
    meko_refs: input.meko_refs ?? [],
    actor: input.actor,
    created_at: input.created_at ?? nowIso(),
    prev_hash: tip?.hash ?? GENESIS_HASH,
  };
  const hash = hashRow(row);
  const seq = (tip?.seq ?? 0) + 1;
  await db.run(
    `INSERT INTO decision_trace
       (id, entity_id, agent_id, task_id, action, reason, meko_refs, actor, created_at, prev_hash, hash, seq)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      row.id,
      row.entity_id,
      row.agent_id,
      row.task_id,
      row.action,
      row.reason,
      jsonCol(row.meko_refs),
      row.actor,
      row.created_at,
      row.prev_hash,
      hash,
      seq,
    ],
  );
  return { ...row, hash };
}

export async function listTraces(filter: {
  entity_id?: string;
  agent_id?: string;
  task_id?: string;
  limit?: number;
}): Promise<DecisionTrace[]> {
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
  if (filter.task_id) {
    where.push("task_id = ?");
    params.push(filter.task_id);
  }
  const sql = `SELECT * FROM decision_trace ${
    where.length ? `WHERE ${where.join(" AND ")}` : ""
  } ORDER BY seq DESC LIMIT ?`;
  const rows = await db.all<TraceRow>(sql, [...params, filter.limit ?? 50]);
  return rows.map(toTrace);
}

export interface ChainVerification {
  ok: boolean;
  length: number;
  /** First row whose stored hash disagrees with a recomputed one. */
  broken_at: string | null;
  tip_hash: string;
}

export async function verifyChain(): Promise<ChainVerification> {
  const db = await getDb();
  const rows = await db.all<TraceRow>("SELECT * FROM decision_trace ORDER BY seq ASC");
  let prev = GENESIS_HASH;
  for (const row of rows) {
    const expected = hashRow({
      id: row.id,
      entity_id: row.entity_id,
      agent_id: row.agent_id,
      task_id: row.task_id,
      action: row.action,
      reason: row.reason,
      meko_refs: parseJson<string[]>(row.meko_refs, []),
      actor: row.actor,
      created_at: row.created_at,
      prev_hash: row.prev_hash,
    });
    if (row.prev_hash !== prev || row.hash !== expected) {
      return { ok: false, length: rows.length, broken_at: row.id, tip_hash: prev };
    }
    prev = row.hash;
  }
  return { ok: true, length: rows.length, broken_at: null, tip_hash: prev };
}

/** Auditor export: the whole chain, newest last, with its verification result. */
export async function exportChain(): Promise<{
  verification: ChainVerification;
  traces: DecisionTrace[];
}> {
  const db = await getDb();
  const rows = await db.all<TraceRow>("SELECT * FROM decision_trace ORDER BY seq ASC");
  return { verification: await verifyChain(), traces: rows.map(toTrace) };
}
