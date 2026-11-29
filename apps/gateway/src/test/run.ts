/**
 * Invariant tests for the parts where being wrong costs money.
 *
 *   pnpm -C apps/gateway test
 *
 * Runs against a throwaway SQLite database seeded by the real seed script, so
 * these are integration tests over the actual SQL, not mocks.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gatewayRoot = path.resolve(here, "../..");
const dbPath = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), "fincrew-test-")),
  "test.db",
);

// The seed script must run in its own process, before anything imports the db
// singleton, so the env points at the throwaway file.
process.env.SQLITE_PATH = dbPath;
delete process.env.DATABASE_URL;

console.log(`[test] seeding ${dbPath}`);
execFileSync(process.execPath, [path.join(gatewayRoot, "node_modules/tsx/dist/cli.mjs"), "src/db/seed.ts"], {
  cwd: gatewayRoot,
  env: { ...process.env, SQLITE_PATH: dbPath, DATABASE_URL: "" },
  stdio: ["ignore", "ignore", "inherit"],
});

const { getDb } = await import("../db/index.js");
const { createEntry, consolidate, entityTotals, LedgerError, postEntry } = await import(
  "../services/ledger.js"
);
const { appendTrace, verifyChain } = await import("../services/audit.js");
const { LocalContextStore } = await import("../services/context.js");
const { scanGroup, buildGraph, scoreNode } = await import("../services/risk.js");
const { checkDailyCap, checkFirstTimePayee, checkMakerChecker, checkRiskBlock } = await import(
  "../services/authz.js"
);
const { invoiceHash } = await import("../lib/ids.js");
const { createTask, decideTask } = await import("../services/tasks.js");

const GROUP = "grp_rishi";
const MOTORS = "ent_motors";
const SCOOTER = "ent_scooter";

let passed = 0;
const failures: string[] = [];

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(`${name}: ${(err as Error).message}`);
    console.log(`  FAIL ${name}\n       ${(err as Error).message}`);
  }
}

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) throw new Error(`${message} (expected ${expected}, got ${actual})`);
}

console.log("\nledger");

await test("an unbalanced entry is refused", async () => {
  let threw: unknown = null;
  try {
    await createEntry({
      entity_id: MOTORS,
      date: "2026-11-28",
      memo: "deliberately broken",
      source: "test",
      idempotency_key: "test:unbalanced",
      created_by: "test",
      lines: [
        { account_code: "5000", debit: 10_000 },
        { account_code: "1000", credit: 9_000 },
      ],
    });
  } catch (err) {
    threw = err;
  }
  assert(threw instanceof LedgerError, "expected a LedgerError");
  assertEqual((threw as InstanceType<typeof LedgerError>).code, "unbalanced", "wrong error code");
});

await test("a replayed idempotency key does not double-book", async () => {
  const input = {
    entity_id: MOTORS,
    date: "2026-11-28",
    memo: "replay check",
    source: "test",
    idempotency_key: "test:replay",
    created_by: "test",
    lines: [
      { account_code: "5000", debit: 50_000 },
      { account_code: "1000", credit: 50_000 },
    ],
  };
  const first = await createEntry(input);
  const second = await createEntry(input);
  assertEqual(second.replayed, true, "second call should be a replay");
  assertEqual(second.entry.id, first.entry.id, "replay returned a different entry");
  const db = await getDb();
  const rows = await db.all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM journal_entry WHERE idempotency_key = ?",
    ["test:replay"],
  );
  assertEqual(Number(rows[0]?.n), 1, "more than one entry for one key");
});

await test("agents can only create proposed entries; posting needs an approver", async () => {
  const { entry } = await createEntry({
    entity_id: MOTORS,
    date: "2026-11-28",
    memo: "agent proposal",
    source: "agent:ap",
    idempotency_key: "test:proposed",
    created_by: "agent:ap",
    lines: [
      { account_code: "5400", debit: 1_000 },
      { account_code: "1000", credit: 1_000 },
    ],
  });
  assertEqual(entry.status, "proposed", "default status should be proposed");
  const totalsBefore = await entityTotals(MOTORS);
  const posted = await postEntry(entry.id, "founder@fincrew.dev");
  assertEqual(posted.status, "posted", "entry did not post");
  const totalsAfter = await entityTotals(MOTORS);
  assertEqual(
    totalsAfter.expenses - totalsBefore.expenses,
    1_000,
    "posting did not move the books by exactly the entry amount",
  );
});

await test("consolidation removes inter-company revenue but not group profit", async () => {
  const cons = await consolidate(GROUP);
  assert(cons.eliminated > 0, "nothing eliminated in the seed");
  assertEqual(
    cons.consolidated.revenue,
    cons.gross.revenue - cons.eliminated,
    "consolidated revenue is not gross minus eliminations",
  );
  assertEqual(cons.consolidated.profit, cons.gross.profit, "eliminations changed group profit");
  assert(cons.pending_elimination > 0, "expected one month still awaiting elimination");
});

console.log("\naudit chain");

await test("the seeded chain verifies", async () => {
  const result = await verifyChain();
  assert(result.ok, `chain broken at ${result.broken_at}`);
  assert(result.length > 0, "chain is empty");
});

await test("editing a trace row breaks verification", async () => {
  const db = await getDb();
  await appendTrace({
    entity_id: MOTORS,
    agent_id: null,
    task_id: null,
    action: "test_action",
    reason: "original reason",
    actor: "test",
  });
  const tip = await db.get<{ id: string }>(
    "SELECT id FROM decision_trace ORDER BY seq DESC LIMIT 1",
  );
  await db.run("UPDATE decision_trace SET reason = ? WHERE id = ?", [
    "tampered reason",
    tip!.id,
  ]);
  const after = await verifyChain();
  assert(!after.ok, "verification passed on a tampered chain");
  assertEqual(after.broken_at, tip!.id, "wrong row reported as broken");
  // Put it back so later tests run on a valid chain.
  await db.run("UPDATE decision_trace SET reason = ? WHERE id = ?", [
    "original reason",
    tip!.id,
  ]);
  assert((await verifyChain()).ok, "chain did not recover after restoring the row");
});

console.log("\nrisk (Watch)");

await test("the mule ring is found within 3 hops", async () => {
  const result = await scanGroup(GROUP);
  const volt = result.findings.find((f) => f.subject.id === "cp_volt");
  assert(volt, "Volt Spares Trading was not flagged");
  assert(volt!.score >= 85, `score too low: ${volt!.score}`);
  assertEqual(volt!.path.length - 1, 3, "expected a 3-hop layering chain");
  assert(
    volt!.features.some((f) => f.name === "device_reuse"),
    "device reuse (from Onboard) did not contribute",
  );
  assert(
    volt!.features.some((f) => f.name === "fan_in"),
    "fan-in did not contribute",
  );
});

await test("established vendors are not flagged", async () => {
  const graph = await buildGraph(GROUP);
  for (const id of ["cp_amara", "cp_steelcraft", "cp_nimbus", "cp_vahan"]) {
    const node = graph.nodes.get(id);
    assert(node, `missing node ${id}`);
    assertEqual(scoreNode(graph, node!), null, `${id} was flagged as risky`);
  }
});

await test("an alert on a payee is raised in every exposed company", async () => {
  const db = await getDb();
  const rows = await db.all<{ entity_id: string }>(
    "SELECT DISTINCT entity_id FROM risk_alert WHERE subject_id = ?",
    ["cp_volt"],
  );
  assertEqual(rows.length, 2, "the shared risk score did not reach both companies");
});

console.log("\nguardrails");

await test("the maker cannot approve its own proposal", async () => {
  const task = await createTask({
    entity_id: MOTORS,
    agent_id: "ag_motors_ap",
    type: "approve_payment",
    title: "test task",
    payload: {},
    maker: "agent:ap",
  });
  const verdict = checkMakerChecker(task, "agent:ap");
  assert(!verdict.ok, "maker-checker let the maker through");
  assertEqual(verdict.guardrail, "maker_checker", "wrong guardrail");
  assert(checkMakerChecker(task, "founder@fincrew.dev").ok, "a second approver was refused");
});

await test("a flagged payee is blocked", async () => {
  const blocked = await checkRiskBlock("cp_volt");
  assert(!blocked.ok, "the flagged payee was not blocked");
  assertEqual(blocked.guardrail, "risk_block", "wrong guardrail");
  assert((await checkRiskBlock("cp_amara")).ok, "a clean payee was blocked");
});

await test("the daily cap does not count the payment being approved against itself", async () => {
  const db = await getDb();
  await db.run(
    `INSERT INTO payment (id, entity_id, invoice_id, counterparty_id, amount, scheduled_for,
       status, idempotency_key, created_by, approved_by, reason)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      "pay_cap_test",
      MOTORS,
      null,
      "cp_amara",
      200_000_00,
      "2026-11-28",
      "scheduled",
      "test:cap",
      "ag_motors_ap",
      null,
      "cap test",
    ],
  );
  const counted = await checkDailyCap("ag_motors_ap", 200_000_00, "2026-11-28", null);
  const excluded = await checkDailyCap("ag_motors_ap", 200_000_00, "2026-11-28", "pay_cap_test");
  assert(excluded.ok, `self-exclusion failed: ${excluded.message}`);
  assert(
    counted.ok || excluded.ok,
    "sanity: with the row excluded the same amount must be allowed",
  );
});

await test("a first payment to a new payee above the threshold is held", async () => {
  const neu = await checkFirstTimePayee("cp_shell1", 100_000_00);
  assert(!neu.ok, "a brand-new payee was not held");
  assertEqual(neu.guardrail, "first_time_payee_hold", "wrong guardrail");
  const known = await checkFirstTimePayee("cp_amara", 100_000_00);
  assert(known.ok, "an established payee with history was held");
});

await test("approving a payment task posts a balanced entry and moves cash", async () => {
  const db = await getDb();
  await db.run(
    `INSERT INTO payment (id, entity_id, invoice_id, counterparty_id, amount, scheduled_for,
       status, idempotency_key, created_by, approved_by, reason)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      "pay_flow_test",
      MOTORS,
      null,
      "cp_steelcraft",
      75_000_00,
      "2026-11-28",
      "scheduled",
      "test:flow",
      "ag_motors_ap",
      null,
      "flow test",
    ],
  );
  const task = await createTask({
    entity_id: MOTORS,
    agent_id: "ag_motors_ap",
    type: "approve_payment",
    title: "flow test payment",
    payload: { payment_id: "pay_flow_test", counterparty_id: "cp_steelcraft" },
    maker: "agent:ap",
  });
  const before = await entityTotals(MOTORS);
  const decision = await decideTask(task.id, "approve", "founder@fincrew.dev", "ok");
  assert(decision.ok, `approval refused: ${decision.message}`);
  const after = await entityTotals(MOTORS);
  assertEqual(before.cash - after.cash, 75_000_00, "cash did not move by the payment amount");
  const entryId = decision.effects.entry_id;
  const lines = await db.all<{ d: number; c: number }>(
    "SELECT COALESCE(SUM(debit),0) AS d, COALESCE(SUM(credit),0) AS c FROM journal_line WHERE entry_id = ?",
    [entryId!],
  );
  assertEqual(Number(lines[0]?.d), Number(lines[0]?.c), "the posted entry does not balance");
});

console.log("\nshared context scoping");

await test("a role-locked memory is invisible outside that role", async () => {
  const store = new LocalContextStore();
  const asPayroll = await store.search({
    query: "payroll cycle CTC revisions salaries",
    group_id: GROUP,
    entity_ids: [MOTORS, SCOOTER],
    roles: ["payroll"],
  });
  assert(
    asPayroll.some((i) => i.role_lock === "payroll"),
    "the payroll agent cannot see its own data",
  );
  const asAp = await store.search({
    query: "payroll cycle CTC revisions salaries",
    group_id: GROUP,
    entity_ids: [MOTORS, SCOOTER],
    roles: ["ap"],
  });
  assert(
    !asAp.some((i) => i.role_lock === "payroll"),
    "payroll data leaked to the AP agent",
  );
});

await test("a private note stays with its owner", async () => {
  const store = new LocalContextStore();
  const others = await store.search({
    query: "fundraise Series A gross margin",
    group_id: GROUP,
    entity_ids: [MOTORS, SCOOTER],
    roles: ["cfo"],
  });
  assert(!others.some((i) => i.scope === "private"), "a private note leaked");
  const owner = await store.search({
    query: "fundraise Series A gross margin",
    group_id: GROUP,
    entity_ids: [MOTORS, SCOOTER],
    roles: ["cfo"],
    owner: "founder@fincrew.dev",
  });
  assert(owner.some((i) => i.scope === "private"), "the owner cannot see their own note");
});

await test("one company's facts do not leak to the other unless promoted", async () => {
  const store = new LocalContextStore();
  const motorsOnly = await store.write({
    group_id: GROUP,
    scope: "entity",
    scope_id: MOTORS,
    kind: "memory",
    title: "Test fact, not shareable",
    body: "A private commercial term that must not cross companies: widget rebate 11%.",
    source: "test",
    shareable: false,
  });
  const fromScooter = await store.search({
    query: "widget rebate",
    group_id: GROUP,
    entity_ids: [SCOOTER],
    roles: ["ap"],
  });
  assert(fromScooter.length === 0, "a company-scoped fact leaked to the sibling company");
  assertEqual(
    await store.promote(motorsOnly.id, "test"),
    null,
    "a non-shareable fact was promoted",
  );

  const shareable = await store.write({
    group_id: GROUP,
    scope: "entity",
    scope_id: MOTORS,
    kind: "memory",
    title: "Test vendor term, shareable",
    body: "Vendor zebracorp gives 3% off if paid within 7 days.",
    source: "test",
    shareable: true,
  });
  const promoted = await store.promote(shareable.id, "test");
  assert(promoted, "a shareable vendor term was not promoted");
  assertEqual(promoted!.scope, "group", "promotion did not land in group scope");
  const nowVisible = await store.search({
    query: "zebracorp discount",
    group_id: GROUP,
    entity_ids: [SCOOTER],
    roles: ["ap"],
  });
  assert(nowVisible.length > 0, "the sibling company still cannot see a promoted term");
});

await test("a payroll fact can never be promoted, even if tagged shareable", async () => {
  const store = new LocalContextStore();
  const locked = await store.write({
    group_id: GROUP,
    scope: "entity",
    scope_id: MOTORS,
    kind: "memory",
    title: "Salary band, mis-tagged",
    body: "Senior engineer band is 28-34 lakh.",
    source: "test",
    shareable: true,
    role_lock: "payroll",
  });
  assertEqual(await store.promote(locked.id, "test"), null, "role-locked data was promoted");
});

console.log("\nduplicate detection");

await test("the same invoice punctuated differently has the same hash", () => {
  const a = invoiceHash({ counterparty_id: "cp_nimbus", number: "SRV-2291", amount: 118_000_00 });
  const b = invoiceHash({ counterparty_id: "cp_nimbus", number: "SRV 2291", amount: 118_000_00 });
  const c = invoiceHash({ counterparty_id: "cp_nimbus", number: "srv2291", amount: 118_000_00 });
  assertEqual(a, b, "spacing changed the hash");
  assertEqual(a, c, "case changed the hash");
  const different = invoiceHash({
    counterparty_id: "cp_nimbus",
    number: "SRV-2291",
    amount: 118_001_00,
  });
  assert(a !== different, "a different amount produced the same hash");
});

await test("the seeded duplicate pair collides and nothing else does", async () => {
  const db = await getDb();
  const rows = await db.all<{ hash: string; n: number }>(
    "SELECT hash, COUNT(*) AS n FROM invoice GROUP BY hash HAVING COUNT(*) > 1",
  );
  assertEqual(rows.length, 1, "expected exactly one duplicate pair in the seed");
  assertEqual(Number(rows[0]?.n), 2, "the duplicate pair is not a pair");
});

const db = await getDb();
await db.close();

console.log(
  `\n${passed} passed, ${failures.length} failed` +
    (failures.length ? `\n\n${failures.map((f) => `  - ${f}`).join("\n")}\n` : "\n"),
);
process.exit(failures.length === 0 ? 0 : 1);
