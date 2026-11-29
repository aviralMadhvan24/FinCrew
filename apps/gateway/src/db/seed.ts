/**
 * Seeds the demo group: Rishi Motors Pvt Ltd + Volt Scooters Pvt Ltd.
 *
 * Deterministic on purpose — the same ids, the same numbers and the same mule
 * ring every run, so the 5-minute demo script and the success metrics mean
 * something. Run with `pnpm seed` (add DATABASE_URL to seed Postgres instead).
 *
 * What is seeded vs. what is computed:
 *   seeded    books, invoices, vendors, settlement feed, devices, documents
 *   computed  risk alerts (the risk service scans the seeded graph), bank
 *             balances (from the posted ledger), every agent proposal
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Loads the repo-root .env as well as any app-local one.
import "../lib/env.js";
import { boolCol, describeDb, getDb, jsonCol } from "./index.js";
import { createEntry, syncBankBalances } from "../services/ledger.js";
import { LocalContextStore } from "../services/context.js";
import { appendTrace } from "../services/audit.js";
import { scanGroup } from "../services/risk.js";
import { invoiceHash, TODAY } from "../lib/ids.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const R = (rupees: number) => Math.round(rupees * 100);

export const GROUP_ID = "grp_rishi";
export const MOTORS = "ent_motors";
export const SCOOTER = "ent_scooter";

const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"] as const;

/** Shared chart-of-accounts template, instantiated per entity. */
const COA: Array<{ code: string; name: string; type: string }> = [
  { code: "1000", name: "Bank", type: "asset" },
  { code: "1100", name: "Accounts Receivable", type: "asset" },
  { code: "1200", name: "Inventory", type: "asset" },
  { code: "1300", name: "Intercompany Receivable", type: "asset" },
  { code: "1500", name: "Fixed Assets", type: "asset" },
  { code: "2000", name: "Accounts Payable", type: "liability" },
  { code: "2100", name: "GST Payable", type: "liability" },
  { code: "2200", name: "TDS Payable", type: "liability" },
  { code: "2300", name: "Intercompany Payable", type: "liability" },
  { code: "2400", name: "Intercompany Loan", type: "liability" },
  { code: "3000", name: "Share Capital", type: "equity" },
  { code: "3100", name: "Retained Earnings", type: "equity" },
  { code: "4000", name: "Product Revenue", type: "income" },
  { code: "4100", name: "Intercompany Revenue", type: "income" },
  { code: "4200", name: "Service Revenue", type: "income" },
  { code: "5000", name: "Cost of Goods Sold", type: "expense" },
  { code: "5100", name: "Intercompany Purchases", type: "expense" },
  { code: "5200", name: "Salaries & Wages", type: "expense" },
  { code: "5300", name: "Rent", type: "expense" },
  { code: "5400", name: "Software & Subscriptions", type: "expense" },
  { code: "5500", name: "Marketing", type: "expense" },
  { code: "5600", name: "Logistics", type: "expense" },
  { code: "5700", name: "Professional Fees", type: "expense" },
];

const DEPARTMENTS = ["Finance", "Operations", "Sales", "HR", "Procurement"];

const AGENT_PLAN: Array<{ role: string; department: string; enabled: boolean }> = [
  { role: "cfo", department: "Finance", enabled: true },
  { role: "controller", department: "Finance", enabled: true },
  { role: "accountant", department: "Finance", enabled: true },
  { role: "ap", department: "Finance", enabled: true },
  { role: "ar", department: "Finance", enabled: true },
  { role: "treasury", department: "Finance", enabled: true },
  { role: "fpa", department: "Finance", enabled: true },
  { role: "tax", department: "Finance", enabled: true },
  { role: "payroll", department: "HR", enabled: false },
  { role: "compliance", department: "Finance", enabled: true },
  { role: "risk", department: "Finance", enabled: true },
  { role: "procurement", department: "Procurement", enabled: false },
  { role: "ir", department: "Finance", enabled: false },
];

/** Monthly operating shape per entity, in rupees. */
const MONTHLY = {
  [MOTORS]: {
    opening_capital: 15_000_000,
    revenue: 3_800_000,
    intercompany_sale: 1_080_000,
    expenses: [
      { code: "5000", amount: 2_100_000 },
      { code: "5200", amount: 900_000 },
      { code: "5300", amount: 150_000 },
      { code: "5400", amount: 60_000 },
      { code: "5500", amount: 120_000 },
      { code: "5600", amount: 90_000 },
      { code: "5700", amount: 40_000 },
    ],
  },
  [SCOOTER]: {
    opening_capital: 15_000_000,
    revenue: 2_200_000,
    intercompany_purchase: 1_080_000,
    expenses: [
      { code: "5000", amount: 620_000 },
      { code: "5200", amount: 1_100_000 },
      { code: "5300", amount: 120_000 },
      { code: "5400", amount: 80_000 },
      { code: "5500", amount: 260_000 },
      { code: "5600", amount: 70_000 },
    ],
  },
} as const;

async function main() {
  const db = await getDb();
  console.log(`[seed] target: ${describeDb()}`);

  const schema = fs.readFileSync(path.join(here, "schema.sql"), "utf8");
  await db.exec(schema);
  console.log("[seed] schema applied");

  // ---------------------------------------------------------------- group
  await db.run(`INSERT INTO "group" (id, name, base_currency) VALUES (?,?,?)`, [
    GROUP_ID,
    "Rishi Mobility Group",
    "INR",
  ]);

  const entities = [
    {
      id: MOTORS,
      name: "Rishi Motors Pvt Ltd",
      gstin: "29AABCR1234M1Z5",
      pan: "AABCR1234M",
      map_x: -10,
      map_z: 0,
    },
    {
      id: SCOOTER,
      name: "Volt Scooters Pvt Ltd",
      gstin: "29AAGCV8765S1Z2",
      pan: "AAGCV8765S",
      map_x: 10,
      map_z: 3,
    },
  ];
  for (const e of entities) {
    await db.run(
      `INSERT INTO entity (id, group_id, name, gstin, pan, fiscal_year_start, map_x, map_z)
       VALUES (?,?,?,?,?,?,?,?)`,
      [e.id, GROUP_ID, e.name, e.gstin, e.pan, "2026-04-01", e.map_x, e.map_z],
    );
  }

  const departmentIds = new Map<string, string>();
  for (const e of entities) {
    for (const [floor, name] of DEPARTMENTS.entries()) {
      const id = `dep_${e.id.replace("ent_", "")}_${name.toLowerCase()}`;
      departmentIds.set(`${e.id}:${name}`, id);
      await db.run("INSERT INTO department (id, entity_id, name, floor) VALUES (?,?,?,?)", [
        id,
        e.id,
        name,
        floor,
      ]);
    }
  }

  for (const e of entities) {
    for (const plan of AGENT_PLAN) {
      await db.run(
        "INSERT INTO agent (id, entity_id, department_id, role, enabled) VALUES (?,?,?,?,?)",
        [
          `ag_${e.id.replace("ent_", "")}_${plan.role}`,
          e.id,
          departmentIds.get(`${e.id}:${plan.department}`)!,
          plan.role,
          boolCol(plan.enabled),
        ],
      );
    }
  }

  // ---------------------------------------------------------------- people
  const users = [
    { id: "u_founder", name: "Aviral Madhvan", email: "founder@fincrew.dev" },
    { id: "u_ca", name: "Meera Iyer (CA)", email: "ca@fincrew.dev" },
    { id: "u_controller", name: "Ravi Shetty", email: "controller@fincrew.dev" },
    { id: "u_analyst", name: "Sana Khan", email: "analyst@fincrew.dev" },
  ];
  for (const u of users) {
    await db.run("INSERT INTO app_user (id, name, email) VALUES (?,?,?)", [u.id, u.name, u.email]);
  }
  const bindings: Array<[string, string, string, string]> = [
    ["u_founder", "group", GROUP_ID, "group_cfo"],
    ["u_founder", "group", GROUP_ID, "approver"],
    ["u_founder", "role", "payroll", "approver"],
    ["u_ca", "entity", MOTORS, "approver"],
    ["u_ca", "entity", SCOOTER, "approver"],
    ["u_ca", "role", "tax", "approver"],
    ["u_controller", "entity", MOTORS, "approver"],
    ["u_controller", "entity", SCOOTER, "viewer"],
    ["u_analyst", "entity", MOTORS, "investigator"],
    ["u_analyst", "entity", SCOOTER, "investigator"],
  ];
  for (const [i, b] of bindings.entries()) {
    await db.run(
      "INSERT INTO role_binding (id, user_id, scope, scope_id, permission) VALUES (?,?,?,?,?)",
      [`rb_${i}`, b[0], b[1], b[2], b[3]],
    );
  }

  // ---------------------------------------------------------------- accounts
  for (const e of entities) {
    for (const a of COA) {
      await db.run(
        "INSERT INTO account (id, entity_id, code, name, type, parent_id) VALUES (?,?,?,?,?,?)",
        [`acc_${e.id.replace("ent_", "")}_${a.code}`, e.id, a.code, a.name, a.type, null],
      );
    }
  }

  const bankAccounts = [
    { id: "bank_motors_hdfc", entity_id: MOTORS, bank_name: "HDFC Bank", masked: "****4412" },
    { id: "bank_motors_icici", entity_id: MOTORS, bank_name: "ICICI Bank", masked: "****9087" },
    { id: "bank_scooter_axis", entity_id: SCOOTER, bank_name: "Axis Bank", masked: "****2231" },
    { id: "bank_scooter_hdfc", entity_id: SCOOTER, bank_name: "HDFC Bank", masked: "****7765" },
  ];
  for (const b of bankAccounts) {
    await db.run(
      "INSERT INTO bank_account (id, entity_id, bank_name, account_no_masked, balance) VALUES (?,?,?,?,?)",
      [b.id, b.entity_id, b.bank_name, b.masked, 0],
    );
  }

  // ---------------------------------------------------------------- counterparties
  // Shared across the group: one vendor profile, combined spend, one risk score.
  const counterparties: Array<{
    id: string;
    name: string;
    type: string;
    gstin: string | null;
    entity_id?: string | null;
    terms?: number;
    onboarded: string;
    kyc: string;
  }> = [
    { id: "cp_motors", name: "Rishi Motors Pvt Ltd", type: "both", gstin: "29AABCR1234M1Z5", entity_id: MOTORS, onboarded: "2024-04-01", kyc: "verified" },
    { id: "cp_scooter", name: "Volt Scooters Pvt Ltd", type: "both", gstin: "29AAGCV8765S1Z2", entity_id: SCOOTER, onboarded: "2025-06-12", kyc: "verified" },
    { id: "cp_amara", name: "Amara Cells Pvt Ltd", type: "vendor", gstin: "27AAACA4321C1Z9", terms: 30, onboarded: "2025-08-04", kyc: "verified" },
    { id: "cp_steelcraft", name: "Steelcraft Laminations", type: "vendor", gstin: "29AADFS9988K1ZB", terms: 45, onboarded: "2024-09-19", kyc: "verified" },
    { id: "cp_nimbus", name: "Nimbus Cloud Services", type: "vendor", gstin: "29AABCN5566P1Z4", terms: 15, onboarded: "2025-01-22", kyc: "verified" },
    { id: "cp_vahan", name: "Vahan Logistics", type: "vendor", gstin: "29AAECV1122L1Z7", terms: 30, onboarded: "2025-03-30", kyc: "verified" },
    { id: "cp_prime", name: "Prime Dealers LLP", type: "customer", gstin: "29AAFCP3344D1Z1", terms: 30, onboarded: "2024-11-05", kyc: "verified" },
    { id: "cp_urbanride", name: "UrbanRide Mobility", type: "customer", gstin: "29AAGCU7788R1Z6", terms: 30, onboarded: "2025-07-15", kyc: "verified" },
    { id: "cp_greenfleet", name: "GreenFleet Rentals", type: "customer", gstin: "29AAHCG2211F1Z3", terms: 30, onboarded: "2025-09-02", kyc: "verified" },
    // The ring. Volt Spares is the new "vendor" that invoiced both companies.
    { id: "cp_volt", name: "Volt Spares Trading", type: "vendor", gstin: "29AAZCV0001X1Z8", terms: 7, onboarded: "2026-11-18", kyc: "pending" },
    { id: "cp_shell1", name: "Zenith Traders", type: "vendor", gstin: null, onboarded: "2026-11-10", kyc: "pending" },
    { id: "cp_shell2", name: "Orbit Enterprises", type: "vendor", gstin: null, onboarded: "2026-11-10", kyc: "pending" },
    { id: "cp_shell3", name: "Kaveri Supply Co", type: "vendor", gstin: null, onboarded: "2026-11-11", kyc: "pending" },
    { id: "cp_cashout", name: "QuickCash Payments (wallet)", type: "vendor", gstin: null, onboarded: "2026-11-12", kyc: "failed" },
  ];
  for (let i = 1; i <= 6; i++) {
    counterparties.push({
      id: `cp_feed${i}`,
      name: `UPI payee 98••••${20 + i}`,
      type: "customer",
      gstin: null,
      onboarded: "2026-11-19",
      kyc: "none",
    });
  }
  for (const cp of counterparties) {
    await db.run(
      `INSERT INTO counterparty
         (id, group_id, name, type, gstin, risk_score, entity_id, payment_terms_days,
          early_payment_discount_pct, early_payment_discount_days, onboarded_on, kyc_status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        cp.id,
        GROUP_ID,
        cp.name,
        cp.type,
        cp.gstin,
        0,
        cp.entity_id ?? null,
        cp.terms ?? 30,
        // Deliberately empty: the 2% / 10-day Amara term is learned from chat
        // during the demo and written back by the AP agent.
        null,
        null,
        cp.onboarded,
        cp.kyc,
      ],
    );
  }

  // ---------------------------------------------------------------- ledger
  for (const entity of [MOTORS, SCOOTER] as const) {
    const plan = MONTHLY[entity];
    await createEntry({
      entity_id: entity,
      date: "2026-04-01",
      memo: "Opening share capital",
      source: "import:incorporation",
      status: "posted",
      idempotency_key: `${entity}:opening`,
      created_by: "import:seed",
      lines: [
        { account_code: "1000", debit: R(plan.opening_capital) },
        { account_code: "3000", credit: R(plan.opening_capital) },
      ],
    });

    for (const month of MONTHS) {
      const revenueDate = `${month}-28`;
      await createEntry({
        entity_id: entity,
        date: revenueDate,
        memo: `Product revenue ${month}`,
        source: "agent:accountant",
        status: "posted",
        idempotency_key: `${entity}:rev:${month}`,
        created_by: "agent:accountant",
        lines: [
          { account_code: "1000", debit: R(plan.revenue) },
          { account_code: "4000", credit: R(plan.revenue) },
        ],
      });

      for (const expense of plan.expenses) {
        await createEntry({
          entity_id: entity,
          date: `${month}-25`,
          memo: `${month} ${expense.code} operating cost`,
          source: "agent:accountant",
          status: "posted",
          idempotency_key: `${entity}:exp:${expense.code}:${month}`,
          created_by: "agent:accountant",
          lines: [
            { account_code: expense.code, debit: R(expense.amount) },
            { account_code: "1000", credit: R(expense.amount) },
          ],
        });
      }
    }
  }

  // ------------------------------------------- inter-company: motors -> scooter
  // Motors sells motors to Scooter at cost + 8%. Both sides are booked, then the
  // Controller eliminates the pair at group level. November is left `booked` on
  // purpose: that elimination is what the Controller agent proposes in the demo.
  for (const [i, month] of MONTHS.entries()) {
    const amount = R(MONTHLY[MOTORS].intercompany_sale);
    const date = `${month}-26`;
    const txnId = `ic_${month.replace("-", "")}`;
    const isLast = i === MONTHS.length - 1;

    await createEntry({
      entity_id: MOTORS,
      date,
      memo: `Sale of traction motors to Volt Scooters (cost + 8%) ${month}`,
      source: "agent:controller",
      status: "posted",
      idempotency_key: `${MOTORS}:ic:${month}`,
      created_by: "agent:controller",
      lines: [
        { account_code: "1000", debit: amount },
        { account_code: "4100", credit: amount, counterparty_id: "cp_scooter" },
      ],
    });
    await createEntry({
      entity_id: SCOOTER,
      date,
      memo: `Purchase of traction motors from Rishi Motors ${month}`,
      source: "agent:controller",
      status: "posted",
      idempotency_key: `${SCOOTER}:ic:${month}`,
      created_by: "agent:controller",
      lines: [
        { account_code: "5100", debit: amount, counterparty_id: "cp_motors" },
        { account_code: "1000", credit: amount },
      ],
    });

    let eliminationEntryId: string | null = null;
    if (!isLast) {
      const elimination = await createEntry({
        entity_id: MOTORS,
        date,
        memo: `Group elimination: inter-company sale ${month}`,
        source: "agent:controller",
        status: "posted",
        idempotency_key: `elim:${month}`,
        created_by: "agent:controller",
        lines: [
          { account_code: "4100", debit: amount, counterparty_id: "cp_scooter" },
          { account_code: "1300", credit: amount, counterparty_id: "cp_scooter" },
        ],
        eliminates_txn_id: txnId,
      });
      eliminationEntryId = elimination.entry.id;
    }

    await db.run(
      `INSERT INTO intercompany_txn
         (id, group_id, from_entity, to_entity, amount, type, date, memo, elimination_entry_id, status)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        txnId,
        GROUP_ID,
        MOTORS,
        SCOOTER,
        amount,
        "sale",
        date,
        `Traction motors at cost + 8% (${month})`,
        eliminationEntryId,
        isLast ? "booked" : "eliminated",
      ],
    );
  }

  // ---------------------------------------------------------------- POs
  const pos = [
    { id: "po_m_556", entity: MOTORS, cp: "cp_steelcraft", number: "PO-M-556", amount: R(620_000), received: 1, date: "2026-11-02" },
    { id: "po_s_311", entity: SCOOTER, cp: "cp_amara", number: "PO-S-311", amount: R(840_000), received: 1, date: "2026-11-14" },
    { id: "po_s_312", entity: SCOOTER, cp: "cp_amara", number: "PO-S-312", amount: R(1_200_000), received: 0, date: "2026-11-26" },
    { id: "po_m_557", entity: MOTORS, cp: "cp_nimbus", number: "PO-M-557", amount: R(118_000), received: 1, date: "2026-10-30" },
    { id: "po_s_313", entity: SCOOTER, cp: "cp_vahan", number: "PO-S-313", amount: R(145_000), received: 1, date: "2026-11-08" },
  ];
  for (const po of pos) {
    await db.run(
      "INSERT INTO purchase_order (id, entity_id, counterparty_id, number, amount, received, date) VALUES (?,?,?,?,?,?,?)",
      [po.id, po.entity, po.cp, po.number, po.amount, po.received, po.date],
    );
  }

  // ---------------------------------------------------------------- invoices
  const invoices = [
    // Payables awaiting the AP agent.
    { id: "inv_m_steel", entity: MOTORS, cp: "cp_steelcraft", dir: "payable", number: "SCL-9901", amount: R(620_000), tax: R(111_600), issue: "2026-11-10", due: "2026-12-10", po: "PO-M-556", status: "matched", conf: 97 },
    { id: "inv_m_nimbus1", entity: MOTORS, cp: "cp_nimbus", dir: "payable", number: "SRV-2291", amount: R(118_000), tax: R(21_240), issue: "2026-11-05", due: "2026-11-25", po: "PO-M-557", status: "matched", conf: 96 },
    // The same invoice re-sent by the vendor a fortnight later. Identical hash.
    { id: "inv_m_nimbus2", entity: MOTORS, cp: "cp_nimbus", dir: "payable", number: "SRV 2291", amount: R(118_000), tax: R(21_240), issue: "2026-11-18", due: "2026-12-03", po: null, status: "received", conf: 94 },
    { id: "inv_m_volt", entity: MOTORS, cp: "cp_volt", dir: "payable", number: "VST-0012", amount: R(475_000), tax: R(85_500), issue: "2026-11-22", due: "2026-11-29", po: null, status: "received", conf: 71 },
    // The demo's star: Amara battery invoice at Scooter Co.
    { id: "inv_s_amara", entity: SCOOTER, cp: "cp_amara", dir: "payable", number: "INV-1042", amount: R(840_000), tax: R(151_200), issue: "2026-11-24", due: "2026-12-24", po: "PO-S-311", status: "received", conf: 98 },
    { id: "inv_s_nimbus", entity: SCOOTER, cp: "cp_nimbus", dir: "payable", number: "SRV-7781", amount: R(89_000), tax: R(16_020), issue: "2026-11-12", due: "2026-11-27", po: null, status: "matched", conf: 95 },
    { id: "inv_s_vahan", entity: SCOOTER, cp: "cp_vahan", dir: "payable", number: "LOG-5521", amount: R(145_000), tax: R(26_100), issue: "2026-11-15", due: "2026-12-15", po: "PO-S-313", status: "matched", conf: 93 },
    { id: "inv_s_volt", entity: SCOOTER, cp: "cp_volt", dir: "payable", number: "VST-0013", amount: R(360_000), tax: R(64_800), issue: "2026-11-23", due: "2026-11-30", po: null, status: "received", conf: 68 },
    // Receivables for AR / DSO.
    { id: "inv_m_prime1", entity: MOTORS, cp: "cp_prime", dir: "receivable", number: "PD-2201", amount: R(1_800_000), tax: R(324_000), issue: "2026-11-05", due: "2026-12-05", po: null, status: "matched", conf: null },
    { id: "inv_m_prime2", entity: MOTORS, cp: "cp_prime", dir: "receivable", number: "PD-2188", amount: R(940_000), tax: R(169_200), issue: "2026-10-16", due: "2026-11-15", po: null, status: "matched", conf: null },
    { id: "inv_s_urban", entity: SCOOTER, cp: "cp_urbanride", dir: "receivable", number: "UR-3310", amount: R(760_000), tax: R(136_800), issue: "2026-11-12", due: "2026-12-12", po: null, status: "matched", conf: null },
    { id: "inv_s_green", entity: SCOOTER, cp: "cp_greenfleet", dir: "receivable", number: "GF-1120", amount: R(520_000), tax: R(93_600), issue: "2026-10-03", due: "2026-11-02", po: null, status: "matched", conf: null },
  ] as const;

  for (const inv of invoices) {
    await db.run(
      `INSERT INTO invoice
         (id, entity_id, counterparty_id, direction, number, amount, tax_amount, issue_date,
          due_date, po_number, doc_url, hash, status, extraction_confidence)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        inv.id,
        inv.entity,
        inv.cp,
        inv.dir,
        inv.number,
        inv.amount,
        inv.tax,
        inv.issue,
        inv.due,
        inv.po,
        `/data/seed/invoices/${inv.id}.txt`,
        invoiceHash({ counterparty_id: inv.cp, number: inv.number, amount: inv.amount }),
        inv.status,
        inv.conf,
      ],
    );
  }

  // -------------------------------------------------- payment history (imported)
  // The first-time-payee control reads settled payments, so an established
  // vendor needs its history or the control fires on everyone. These are
  // imported records: the cash itself is already in the monthly operating
  // entries above, so they carry no ledger entry of their own.
  const history: Array<[string, string, number, string]> = [
    [MOTORS, "cp_steelcraft", 580_000, "2026-09-12"],
    [MOTORS, "cp_steelcraft", 610_000, "2026-10-14"],
    [MOTORS, "cp_nimbus", 118_000, "2026-09-20"],
    [MOTORS, "cp_nimbus", 118_000, "2026-10-21"],
    [MOTORS, "cp_vahan", 132_000, "2026-10-09"],
    [SCOOTER, "cp_amara", 790_000, "2026-09-18"],
    [SCOOTER, "cp_amara", 845_000, "2026-10-24"],
    [SCOOTER, "cp_nimbus", 89_000, "2026-10-13"],
    [SCOOTER, "cp_vahan", 145_000, "2026-10-16"],
  ];
  for (const [i, h] of history.entries()) {
    await db.run(
      `INSERT INTO payment
         (id, entity_id, invoice_id, counterparty_id, amount, scheduled_for, status,
          idempotency_key, created_by, approved_by, reason)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        `pay_hist_${String(i + 1).padStart(3, "0")}`,
        h[0],
        null,
        h[1],
        R(h[2]),
        h[3],
        "paid",
        `history:${h[0]}:${h[1]}:${h[3]}`,
        "import:tally",
        "founder@fincrew.dev",
        "Imported from the previous accounting system",
      ],
    );
  }

  // ---------------------------------------------------------------- bank feed
  let bankSeq = 0;
  let streamSeq = 0;
  const bankTxn = async (
    entity: string,
    bankAccount: string,
    date: string,
    amount: number,
    ref: string,
    cp: string | null,
    matched: boolean,
  ) => {
    const id = `bt_${String(++bankSeq).padStart(4, "0")}`;
    await db.run(
      `INSERT INTO bank_txn (id, entity_id, bank_account_id, date, amount, ref, counterparty_id, matched_entry_id)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, entity, bankAccount, date, amount, ref, cp, matched ? `je_matched_${id}` : null],
    );
    if (date >= "2026-10-30") {
      await db.run(
        "INSERT INTO stream_event (id, topic, offset_no, day, entity_id, payload) VALUES (?,?,?,?,?,?)",
        [
          `ev_${String(++streamSeq).padStart(4, "0")}`,
          "bank.txn",
          streamSeq,
          dayIndex(date),
          entity,
          jsonCol({ bank_txn_id: id, amount, ref, counterparty_id: cp, date }),
        ],
      );
    }
    return id;
  };

  for (const month of MONTHS) {
    for (const entity of [MOTORS, SCOOTER] as const) {
      const plan = MONTHLY[entity];
      const bank = entity === MOTORS ? "bank_motors_hdfc" : "bank_scooter_axis";
      await bankTxn(entity, bank, `${month}-28`, R(plan.revenue), `NEFT/CR/SALES/${month}`, entity === MOTORS ? "cp_prime" : "cp_urbanride", true);
      for (const expense of plan.expenses) {
        await bankTxn(entity, bank, `${month}-25`, -R(expense.amount), `NEFT/DR/${expense.code}/${month}`, null, true);
      }
      await bankTxn(
        entity,
        bank,
        `${month}-26`,
        entity === MOTORS ? R(MONTHLY[MOTORS].intercompany_sale) : -R(MONTHLY[MOTORS].intercompany_sale),
        `IMPS/INTERCO/${month}`,
        entity === MOTORS ? "cp_scooter" : "cp_motors",
        true,
      );
    }
  }

  // Unreconciled November UPI collections — the Accountant agent's queue.
  const upiLines = [
    { entity: SCOOTER, bank: "bank_scooter_hdfc", date: "2026-11-21", amount: R(48_500), ref: "UPI/CR/urbanride@hdfc/4471", cp: "cp_urbanride" },
    { entity: SCOOTER, bank: "bank_scooter_hdfc", date: "2026-11-24", amount: R(12_250), ref: "UPI/CR/retail/8821", cp: null },
    { entity: MOTORS, bank: "bank_motors_icici", date: "2026-11-23", amount: R(96_000), ref: "UPI/CR/primedealers/2290", cp: "cp_prime" },
    { entity: MOTORS, bank: "bank_motors_icici", date: "2026-11-26", amount: -R(18_400), ref: "UPI/DR/fuel-card/7781", cp: null },
  ];
  for (const line of upiLines) {
    await bankTxn(line.entity, line.bank, line.date, line.amount, line.ref, line.cp, false);
  }

  // ---------------------------------------------------------------- settlement feed
  // What the risk graph walks. Legitimate flows first, then the ring.
  const settlements: Array<[string, string, number, string, string, number]> = [
    ["cp_prime", "cp_motors", R(1_800_000), "2026-11-06", "RTGS", 1],
    ["cp_urbanride", "cp_scooter", R(760_000), "2026-11-13", "NEFT", 1],
    ["cp_motors", "cp_steelcraft", R(620_000), "2026-11-11", "NEFT", 1],
    ["cp_scooter", "cp_amara", R(840_000), "2026-10-24", "NEFT", 1],
    ["cp_amara", "cp_steelcraft", R(200_000), "2026-11-04", "NEFT", 1],
    // Fan-in: six unrelated payers into a 10-day-old "vendor".
    ["cp_feed1", "cp_volt", R(214_000), "2026-11-20", "UPI", 9],
    ["cp_feed2", "cp_volt", R(188_000), "2026-11-20", "UPI", 7],
    ["cp_feed3", "cp_volt", R(236_000), "2026-11-21", "UPI", 11],
    ["cp_feed4", "cp_volt", R(197_000), "2026-11-22", "UPI", 6],
    ["cp_feed5", "cp_volt", R(221_000), "2026-11-23", "UPI", 8],
    ["cp_feed6", "cp_volt", R(204_000), "2026-11-24", "UPI", 10],
    // Fan-out and layering: 3 hops to a wallet cash-out.
    ["cp_volt", "cp_shell1", R(980_000), "2026-11-24", "IMPS", 3],
    ["cp_volt", "cp_shell2", R(210_000), "2026-11-25", "UPI", 2],
    ["cp_shell1", "cp_shell3", R(930_000), "2026-11-25", "IMPS", 2],
    ["cp_shell3", "cp_cashout", R(910_000), "2026-11-26", "wallet", 4],
    ["cp_shell2", "cp_cashout", R(195_000), "2026-11-26", "wallet", 2],
  ];
  for (const [i, s] of settlements.entries()) {
    await db.run(
      `INSERT INTO settlement_edge
         (id, group_id, from_counterparty, to_counterparty, amount, date, channel, txn_count)
       VALUES (?,?,?,?,?,?,?,?)`,
      [`se_${String(i + 1).padStart(3, "0")}`, GROUP_ID, s[0], s[1], s[2], s[3], s[4], s[5]],
    );
    if (s[3] >= "2026-10-30") {
      await db.run(
        "INSERT INTO stream_event (id, topic, offset_no, day, entity_id, payload) VALUES (?,?,?,?,?,?)",
        [
          `ev_${String(++streamSeq).padStart(4, "0")}`,
          "settlement",
          streamSeq,
          dayIndex(s[3]),
          MOTORS,
          jsonCol({ from: s[0], to: s[1], amount: s[2], channel: s[4], date: s[3] }),
        ],
      );
    }
  }

  // ---------------------------------------------------------------- devices (Onboard)
  const devices = [
    {
      id: "dev_7731",
      fingerprint: "fp-a19c77 · Chromium/Win · 103.21.58.x",
      first_seen: "2026-11-18",
      linked: ["cp_volt", "cp_shell2"],
      liveness: 44,
      deepfake: 71,
    },
    {
      id: "dev_2210",
      fingerprint: "fp-55de02 · Safari/iOS · 49.37.11.x",
      first_seen: "2025-08-04",
      linked: ["cp_amara"],
      liveness: 96,
      deepfake: 3,
    },
    {
      id: "dev_9004",
      fingerprint: "fp-9bb410 · Chrome/Android · 157.32.9.x",
      first_seen: "2026-11-11",
      linked: ["cp_shell1", "cp_shell3"],
      liveness: 58,
      deepfake: 44,
    },
  ];
  for (const d of devices) {
    await db.run(
      `INSERT INTO device (id, fingerprint, first_seen, linked_counterparties, liveness_score, deepfake_score)
       VALUES (?,?,?,?,?,?)`,
      [d.id, d.fingerprint, d.first_seen, jsonCol(d.linked), d.liveness, d.deepfake],
    );
  }

  // ---------------------------------------------------------------- compliance calendar
  const obligations = [
    { entity: MOTORS, type: "GST", label: "GSTR-1 (Nov 2026)", due: "2026-12-11", status: "upcoming" },
    { entity: MOTORS, type: "GST", label: "GSTR-3B (Nov 2026)", due: "2026-12-20", status: "upcoming" },
    { entity: MOTORS, type: "AdvanceTax", label: "Advance tax Q3 FY27", due: "2026-12-15", status: "upcoming" },
    { entity: MOTORS, type: "ROC", label: "MGT-7 annual return", due: "2026-12-30", status: "upcoming" },
    { entity: MOTORS, type: "TDS", label: "TDS payment (Nov 2026)", due: "2026-12-07", status: "due" },
    { entity: SCOOTER, type: "GST", label: "GSTR-1 (Nov 2026)", due: "2026-12-11", status: "upcoming" },
    { entity: SCOOTER, type: "GST", label: "GSTR-3B (Nov 2026)", due: "2026-12-20", status: "upcoming" },
    { entity: SCOOTER, type: "TDS", label: "TDS payment (Nov 2026)", due: "2026-12-07", status: "due" },
    { entity: SCOOTER, type: "ROC", label: "AOC-4 financial statements", due: "2026-12-30", status: "upcoming" },
    { entity: SCOOTER, type: "PF", label: "PF/ESI challan (Nov 2026)", due: "2026-12-15", status: "upcoming" },
  ];
  for (const [i, o] of obligations.entries()) {
    await db.run(
      "INSERT INTO obligation (id, entity_id, type, label, due_date, status) VALUES (?,?,?,?,?,?)",
      [`ob_${String(i + 1).padStart(3, "0")}`, o.entity, o.type, o.label, o.due, o.status],
    );
  }

  // ---------------------------------------------------------------- budgets (FP&A)
  const budgetPlan: Array<[string, string, number, number]> = [
    [MOTORS, "Finance", 450_000, 418_000],
    [MOTORS, "Operations", 2_400_000, 2_610_000],
    [MOTORS, "Sales", 820_000, 776_000],
    [MOTORS, "HR", 950_000, 900_000],
    [MOTORS, "Procurement", 640_000, 712_000],
    [SCOOTER, "Finance", 320_000, 344_000],
    [SCOOTER, "Operations", 1_700_000, 1_820_000],
    [SCOOTER, "Sales", 1_100_000, 1_265_000],
    [SCOOTER, "HR", 1_150_000, 1_100_000],
    [SCOOTER, "Procurement", 520_000, 498_000],
  ];
  for (const [i, b] of budgetPlan.entries()) {
    await db.run(
      "INSERT INTO budget (id, entity_id, department_id, period, budget_amount, actual_amount) VALUES (?,?,?,?,?,?)",
      [
        `bud_${String(i + 1).padStart(3, "0")}`,
        b[0],
        departmentIds.get(`${b[0]}:${b[1]}`)!,
        "2026-11",
        R(b[2]),
        R(b[3]),
      ],
    );
  }

  // ---------------------------------------------------------------- shared context
  const context = new LocalContextStore();
  const ctx = async (opts: Parameters<LocalContextStore["write"]>[0]) => context.write(opts);

  await ctx({
    group_id: GROUP_ID,
    scope: "group",
    scope_id: GROUP_ID,
    kind: "document",
    title: "Group expense & approval policy v4",
    body:
      "Every payment above ₹25,000 needs a second approver. Vendors must clear KYC before the first payment. " +
      "New vendors are on 7-day hold. Inter-company sales are priced at cost + 8%. Capex above ₹5,00,000 needs board approval.",
    source: "doc:policy-v4.pdf",
    shareable: true,
    created_at: "2026-04-12T09:00:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "group",
    scope_id: GROUP_ID,
    kind: "memory",
    title: "Transfer pricing: motors at cost + 8%",
    body:
      "Volt Scooters buys traction motors from Rishi Motors at cost plus 8%. Booked monthly and eliminated at group level. " +
      "Agreed with the CA in April 2026; documented in the transfer pricing note.",
    source: "chat:group-finance",
    shareable: true,
    created_at: "2026-04-18T11:20:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "entity",
    scope_id: MOTORS,
    kind: "memory",
    title: "Nimbus Cloud re-sends invoices",
    body:
      "Nimbus Cloud Services re-sends the same invoice number when payment is late, sometimes with the number spaced differently. " +
      "Always duplicate-check SRV-series invoices against the hash before scheduling.",
    source: "chat:motors-finance",
    shareable: true,
    created_at: "2026-09-02T06:40:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "entity",
    scope_id: MOTORS,
    kind: "document",
    title: "Amara Cells supply agreement (FY27)",
    body:
      "Amara Cells Pvt Ltd supplies 18650 cells and battery packs to the group. Payment terms 30 days from invoice. " +
      "Clause 7.2: a 2% discount applies on invoices settled within 10 days of the invoice date. Price list revised each April.",
    source: "doc:amara-agreement-fy27.pdf",
    shareable: true,
    created_at: "2026-04-05T10:00:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "entity",
    scope_id: SCOOTER,
    kind: "document",
    title: "Board minutes 14 Oct 2026 (Volt Scooters)",
    body:
      "Board noted a 7-month cash runway and approved exploring an inter-company facility from Rishi Motors of up to ₹40,00,000 " +
      "at 9% p.a., subject to a written agreement reviewed by the CA.",
    source: "doc:vs-board-minutes-2026-10-14.pdf",
    shareable: false,
    created_at: "2026-10-14T13:00:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "role",
    scope_id: "payroll",
    kind: "memory",
    title: "Payroll cycle and CTC revisions",
    body:
      "Salaries are credited on the 1st. CTC revisions take effect each April. Founder salaries are ₹1,80,000/month each. " +
      "This is role-locked payroll data and must never be promoted to group scope.",
    source: "chat:payroll",
    shareable: false,
    role_lock: "payroll",
    created_at: "2026-04-02T05:30:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "private",
    scope_id: "founder@fincrew.dev",
    kind: "memory",
    title: "Founder note: fundraise timing",
    body: "Hold the Series A conversation until the scooter gross margin is above 22%.",
    source: "chat:private",
    shareable: false,
    created_at: "2026-11-01T04:10:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "entity",
    scope_id: SCOOTER,
    kind: "document",
    title: "GSTR-3B filed (Oct 2026) — Volt Scooters",
    body:
      "Output tax ₹3,96,000, input tax credit ₹3,12,400, net paid ₹83,600 on 2026-11-20. " +
      "Two purchase-register mismatches carried forward: Nimbus SRV-7781 and an unregistered vendor invoice VST-0013.",
    source: "doc:gstr3b-oct-2026.json",
    shareable: false,
    created_at: "2026-11-20T12:00:00.000Z",
  });
  await ctx({
    group_id: GROUP_ID,
    scope: "entity",
    scope_id: MOTORS,
    kind: "conversation",
    title: "Procurement thread: Volt Spares onboarding",
    body:
      "Ops asked to onboard Volt Spares Trading for urgent spare parts on 18 Nov. No GST verification on file at the time; " +
      "the vendor asked to be paid within 7 days and shared bank details over WhatsApp.",
    source: "chat:motors-procurement",
    shareable: true,
    created_at: "2026-11-18T09:15:00.000Z",
  });

  // ---------------------------------------------------------------- seeded tasks
  const closeEntry = await createEntry({
    entity_id: MOTORS,
    date: "2026-10-31",
    memo: "October close: amortise prepaid software (12-month Nimbus plan)",
    source: "agent:controller",
    status: "proposed",
    idempotency_key: "motors:close:oct:prepaid",
    created_by: "agent:controller",
    lines: [
      { account_code: "5400", debit: R(32_000) },
      { account_code: "1200", credit: R(32_000) },
    ],
  });

  const seededTasks = [
    {
      id: "task_seed_close",
      entity: MOTORS,
      agent: "ag_motors_controller",
      type: "approve_journal_entry",
      title: "October close: amortise prepaid software ₹32,000",
      payload: { entry_id: closeEntry.entry.id, amount: R(32_000) },
      maker: "agent:controller",
      assignee: "controller@fincrew.dev",
    },
    {
      id: "task_seed_gst",
      entity: SCOOTER,
      agent: "ag_scooter_tax",
      type: "approve_filing",
      title: "GSTR-3B (Nov 2026) draft — ₹1,04,800 net payable",
      payload: { obligation_id: "ob_007", net_payable: R(104_800), mismatches: 2 },
      maker: "agent:tax",
      assignee: "ca@fincrew.dev",
    },
    {
      id: "task_seed_ar",
      entity: SCOOTER,
      agent: "ag_scooter_ar",
      type: "investigate_alert",
      title: "GreenFleet Rentals ₹5,20,000 overdue 26 days — escalate or write off?",
      payload: { invoice_id: "inv_s_green", days_overdue: 26 },
      maker: "agent:ar",
      assignee: "founder@fincrew.dev",
    },
  ];
  for (const t of seededTasks) {
    await db.run(
      `INSERT INTO task (id, entity_id, agent_id, type, status, title, payload, assignee, created_at, decided_at, decided_by, maker)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        t.id,
        t.entity,
        t.agent,
        t.type,
        "open",
        t.title,
        jsonCol(t.payload),
        t.assignee,
        "2026-11-27T05:00:00.000Z",
        null,
        null,
        t.maker,
      ],
    );
  }

  // ---------------------------------------------------------------- audit history
  await appendTrace({
    entity_id: MOTORS,
    agent_id: null,
    task_id: null,
    action: "onboard_counterparty",
    reason: "Ops requested urgent spares vendor cp_volt (Volt Spares Trading); GSTIN unverified at onboarding.",
    meko_refs: [],
    actor: "ops@fincrew.dev",
    created_at: "2026-11-18T09:40:00.000Z",
  });
  await appendTrace({
    entity_id: MOTORS,
    agent_id: "ag_motors_accountant",
    task_id: null,
    action: "capture_invoice",
    reason: "Captured inv_m_volt (VST-0012, ₹4,75,000) from email attachment; no PO found, confidence 71%.",
    meko_refs: [],
    actor: "agent:accountant",
    created_at: "2026-11-22T11:05:00.000Z",
  });
  await appendTrace({
    entity_id: SCOOTER,
    agent_id: "ag_scooter_controller",
    task_id: null,
    action: "post_entry",
    reason: "Booked October inter-company purchase of traction motors from Rishi Motors at cost + 8%.",
    meko_refs: [],
    actor: "agent:controller",
    created_at: "2026-10-26T07:00:00.000Z",
  });

  // ---------------------------------------------------------------- derived state
  for (const entity of [MOTORS, SCOOTER]) await syncBankBalances(entity);

  const scan = await scanGroup(GROUP_ID, { created_at: "2026-11-26T10:12:00.000Z" });

  const counts = await db.get<{ entries: number }>(
    "SELECT COUNT(*) AS entries FROM journal_entry",
  );
  console.log(
    [
      "[seed] done",
      `  today            ${TODAY}`,
      `  journal entries  ${counts?.entries ?? 0}`,
      `  invoices         ${invoices.length}`,
      `  settlement edges ${settlements.length}`,
      `  risk alerts      ${scan.alerts.length} (max ${scan.max_hops} hops, ${scan.ms}ms)`,
      ...scan.findings.map(
        (f) => `    ${f.score.toString().padStart(3)} ${f.subject.label} — ${f.rule}`,
      ),
    ].join("\n"),
  );
  await db.close();
}

/** Day 1 = 2026-10-30, the first day of the 30-day replay window. */
function dayIndex(date: string): number {
  const start = Date.parse("2026-10-30T00:00:00Z");
  return Math.max(1, Math.round((Date.parse(`${date}T00:00:00Z`) - start) / 86_400_000) + 1);
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
