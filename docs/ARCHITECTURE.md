# Architecture

Three processes, one database, one rule: **the only way anything money-shaped gets written is a
typed tool call that opens a human approval.**

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ apps/web — Next.js 15, React 19                                              │
│   3D map (R3F): L0 campus → L1 building → L2 floor → L3 room → L4 item       │
│   overlays: cash · risk · compliance · context      2D fallback, same data   │
│   Command Center · Risk · Dashboards · Agents · Context · Audit · Ask        │
└───────────────┬──────────────────────────────────────────────┬───────────────┘
                │ REST (TanStack Query)                        │ WebSocket /ws
                ▼                                              ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ apps/gateway — Express                                                       │
│   services/ledger   double entry, balance check, idempotency, consolidation  │
│   services/risk     graph build · rule ensemble · bounded path search        │
│   services/tasks    approvals inbox, decision effects                        │
│   services/authz    maker-checker, SoD, KYC, payee hold, daily cap           │
│   services/audit    hash-chained decision trace + verification               │
│   services/context  scoped context store (Meko interface + local impl)       │
│   services/tools    the 7 typed tools — the only write path for agents       │
│   services/views    one builder per map level, overlays, replay, search      │
│   lib/bus           in-process event bus (the Kafka seam)                    │
└───────────────▲──────────────────────────────────────────────────────────────┘
                │ POST /api/agents/tools/:tool   (+ reads over the same API)
┌───────────────┴──────────────────────────────────────────────────────────────┐
│ services/agents — FastAPI                                                    │
│   runtime.py   LangGraph when installed, API-compatible shim otherwise       │
│   agents/ap · controller · treasury · watch   (live)                         │
│   agents/mocks   AR · FP&A · Tax · Compliance · Accountant · CFO (read-only) │
│   agents/ask     Ask Finance: facts + scoped context → answer + proposals    │
│   docai.py     field extraction, confidence, prompt-injection scan           │
│   llm.py       Claude when ANTHROPIC_API_KEY is set, heuristics otherwise    │
│   NO DATABASE CONNECTION — by design                                         │
└──────────────────────────────────────────────────────────────────────────────┘
```

## Why the agent service holds no database handle

Everything else is a consequence of this. An agent that can write SQL can pay someone; an agent that
can only call `propose_payment` cannot, no matter what a prompt or an invoice tells it. The
guardrails, the idempotency keys and the audit chain all live on the far side of that boundary, so
they cannot be skipped by a clever agent, a retried message, or a future contributor in a hurry.

The seven tools: `propose_payment`, `propose_journal_entry`, `propose_intercompany_loan`,
`flag_risk`, `draft_filing`, `write_memory`, `search_context`. Each is zod-validated at the
boundary. Each write lands as `proposed` plus a task plus a trace.

## Data model

Every financial row carries `group_id` and/or `entity_id`, so per-company books and group
consolidation come from the same tables. Money is `BIGINT` paise everywhere — exact integers, never
floats (see `packages/schema/src/money.ts` for why this replaces the spec's `NUMERIC(18,2)`).

| Table | Holds | Note |
| --- | --- | --- |
| `group`, `entity`, `department`, `agent` | the hierarchy | also the 3D map's levels: campus, building, floor, room |
| `account`, `journal_entry`, `journal_line` | the ledger | entries balance before insert; `idempotency_key` unique; agents create `proposed` only |
| `counterparty` | vendors and customers | **group-scoped**: one profile, combined spend, one risk score across companies |
| `invoice`, `purchase_order`, `payment` | the AP/AR working set | `invoice.hash` = sha256(vendor, normalised number, amount) → duplicates collide |
| `bank_account`, `bank_txn` | the bank feed | `matched_entry_id` drives reconciliation |
| `intercompany_txn` | sales and loans between companies | `status`: proposed → booked → eliminated |
| `settlement_edge` | observed money movement between counterparties | the risk graph's edges; our ledger only ever sees our own side |
| `device` | onboarding fingerprints | reuse across parties is a risk feature |
| `task` | the approvals inbox | `maker` is who proposed it; maker ≠ approver is enforced |
| `decision_trace` | the audit log | `prev_hash` + `hash` + `seq`; append-only |
| `risk_alert` | what Watch found | never seeded — always computed |
| `obligation`, `budget` | compliance calendar, FP&A | |
| `context_item` | the shared context layer | scope + scope_id + shareable + role_lock + promoted_from |
| `stream_event` | the replayable event log | drives the time scrubber |

## Consolidation

Motors sells motors to Scooter at cost + 8%. Both sides sit in their own books, so group revenue is
overstated until the pair is removed:

```
Motors books:   Dr Bank                      Cr Intercompany Revenue (4100)
Scooter books:  Dr Intercompany Purchases    Cr Bank
Elimination:    Dr Intercompany Revenue      Cr Intercompany Receivable (1300)
```

`consolidate()` reports gross, eliminated and **pending** separately rather than quietly netting:
anything still `booked` is work the Controller agent has to propose, and hiding it would hide the
product's own job. Group revenue falls by the eliminated amount; group profit does not move, because
both sides drop out.

## Risk scoring

`buildGraph()` assembles counterparties, entities and devices as nodes, with settlement edges and
device-link edges. `scoreNode()` then applies an additive rule ensemble, each feature naming its own
contribution:

| Feature | Fires when | Points |
| --- | --- | --- |
| `fan_in` | ≥ 5 distinct payers | 10 + 4 per extra payer, max 30 |
| `fan_out` | ≥ 2 onward payees with ≥ 3 payers in | 8 + 3 per payee, max 20 |
| `pass_through` | ≥ 85% of inflow forwarded on | 22 |
| `velocity_new_account` | ≥ ₹5,00,000 through an account < 30 days old | 18 |
| `account_age` | onboarded ≤ 14 days ago | 8 |
| `kyc` | KYC pending or failed | 10 |
| `device_reuse` | the onboarding device also onboarded another party | 20 |
| `layering_chain` | a value-preserving chain ≥ 2 hops | 10 per hop beyond the first |

Score ≥ 45 raises an alert; ≥ 70 blocks payments group-wide; ≥ 85 gets a drafted suspicious-
transaction report. `traceChain()` is a depth-limited search (3 hops, top-2 branches) over
settlement edges, which is what produces the red path in the risk overlay.

This is the spec's documented GNN fallback, and it buys something a trained GraphSAGE would not: the
case view can show exactly which features fired and by how much, which is what a compliance officer
has to sign their name under.

## Payment release

In order, stopping at the first refusal — `checkPaymentRelease()`:

1. **maker-checker** — the proposer cannot approve
2. **risk block** — an open alert ≥ 70 on the payee, in any company of the group
3. **KYC** — pending or failed blocks release
4. **segregation of duties** — whoever onboarded the vendor or entered the invoice cannot approve
   paying it (read from the trace, so it survives a restart)
5. **first-time-payee hold** — a first payment above the threshold waits for out-of-band
   verification
6. **daily cap** — per agent, per day, excluding the payment under decision (counting it against
   itself was a real bug; `pnpm test` now pins it)

A refused payment becomes `blocked`, not `rejected`: an investigator still needs it.

## The 3D map

The five levels are not five scenes. The same campus is re-framed and progressively opened, so a
drill-down is one continuous camera move:

- `shotFor()` computes the camera position and target per level from the data; `CameraRig` lerps
  toward it with an exponential approach that is frame-rate independent.
- Only the focused building loads its floors — that is the level-of-detail budget; the others stay
  single boxes.
- `Flows` carries every particle in **one** instanced mesh with per-instance colour, so cash, vendor
  outflow and mule paths animate together at one draw call.
- Overlays recolour the existing scene from a `heat` map rather than building a second scene.
- Zooming far out at a nested level steps up a level (semantic zoom); `Esc` and clicking empty space
  do the same.
- The URL carries the drill-down path (`/?at=ent_scooter/dep_scooter_finance/ag_scooter_ap`), so any
  view is shareable.
- `2D mode` renders the same payloads as panels and tables for keyboard-only use, screen readers and
  machines without usable WebGL.

## Where the production stack plugs in

| Seam | Today | Production |
| --- | --- | --- |
| `lib/bus.ts` | in-process emitter | Kafka / Redpanda topics |
| `db/index.ts` | SQLite or Postgres behind one interface | Postgres + RDS |
| `services/context.ts` | `ContextStore` interface, local impl | Meko (one datapack per scope) |
| `services/risk.ts` | in-process graph | Neo4j / Neptune mirror + GNN scoring |
| `services/authz.ts` | explicit functions | OpenFGA tuples, same model |
| `stream_event` | replayable table | Kafka offsets |
| `runtime.py` | shim or LangGraph | LangGraph + Temporal for long-running work |

Each one is a single file, which is the point of the boundaries.
