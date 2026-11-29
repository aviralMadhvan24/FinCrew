# FinCrew — Project Spec

Nov 28, 2026 · @Aviral Madhvan

## Overview

FinCrew is an AI finance department for tech-only startups and small multi-company groups: 13 finance roles run as AI agents, all sharing one company memory (Meko), with humans approving every money movement.

**One-line pitch:** "Your CFO, controller, AP/AR, tax, treasury, compliance and fraud team — as agents that remember everything your company knows."

**Problem.** Small companies juggle a CA firm, spreadsheets and 5–8 disconnected tools (accounting, payroll, KYC, fraud, GST, reconciliation). None share context, so decisions get lost, fraud slips through the gaps, and audits are painful. Groups of related companies (e.g. a motors company and a scooter company) have it worse: shared vendors, inter-company sales and pooled cash are tracked by hand.

**Target users**

- **Tech-only startups (5–50 people)** with no finance hire; founders + an outsourced CA.
- **Small corporate groups (2–5 entities)** that need separate books per company but a shared view of cash, vendors and risk.

**Core idea**

- Each finance role is an **agent** with its own tools and duties.
- All agents read and write **one shared context layer** (Meko): uploaded documents, facts extracted from chats, full conversations and decision traces.
- Context is **scoped** (group → company → role → private), so subsidiaries share what they should and nothing more.
- A **3D company map** lets users start at the whole group and drill down into a company, a department, then a single agent's work.
- **Maker-checker everywhere:** agents propose, humans approve.

## Problem & market evidence

Fraud and compliance load in India are large and growing, and regulators are actively pushing for AI-based detection. Use the reported figures as facts and the projections only with "could reach".

| Claim | Figure | Source |
| --- | --- | --- |
| Reported cyber-fraud losses, 2025 | ₹19,813 crore across 21.7 lakh complaints (I4C) | [GKToday](https://www.gktoday.in/why-indias-cyber-fraud-losses-are-surging-and-what-the-data-reveals-about-the-new-crime-economy) |
| Growth of reported losses | ₹2,290 cr (2022) → ₹7,463 cr (2023) → ₹22,849 cr (2024) | [GKToday](https://www.gktoday.in/why-indias-cyber-fraud-losses-are-surging-and-what-the-data-reveals-about-the-new-crime-economy) |
| Projected 2025 losses (I4C estimate) | Could reach ₹1.2 lakh crore, \~0.7% of GDP | [Moneylife](https://moneylife.in/article/housing-society-problems-and-solutions-occupancy-rights-leakage-disputes-and-agm-decisions/article/fraud-alert-india-is-losing-over-22000-crore-a-year-in-cyber-scams-and-the-worst-is-yet-to-come/80612.html) |
| UPI fraud, FY26 to 15 Mar | 16.29 lakh incidents, ₹1,226 crore — highest yet | [Kashmir Life](https://kashmirlife.net/upi-frauds-spike-to-rs-3867-crore-cases-cross-53-lakh-since-2022-429408/) |
| Bank fraud, FY25 (RBI) | ₹36,014 crore; most cases in digital payments, most value in loans (jump partly from reclassified old cases) | [Scroll](https://scroll.in/latest/1083006/scroll_in) |
| Regulator push on mule accounts | RBI Innovation Hub built MuleHunter.AI and asked banks to collaborate | [Business Standard](https://www.business-standard.com/finance/personal-finance/explained-rbi-is-using-an-ai-tool-mulehunter-ai-to-cut-down-digital-frauds-124120900250_1.html) |
| Video-KYC attack surface | 11 lakh+ video KYC calls daily | [Deccan Chronicle](https://deccanchronicle.com/technology/jamtara-20-and-deepfake-fraud-india-to-lose-rs-70k-crore-in-2025-pi-labs-1843980) |
| India RegTech market | USD 606 M (2025) → USD 2.4 B (2034), one estimate; others differ widely | [IMARC](https://www.imarcgroup.com/India-RegTech-Market) |

**Pitch rules:** never call the ₹1.2 lakh crore projection "losses"; add RBI's caveat that fraud amounts are not losses; quote one named market-size source, not a mix.

**Our own numbers (from the demo):** fraud-ring detection rate vs. rules-only baseline, minutes to flag a mule chain, ₹ stopped, time to draft a suspicious-transaction report, and tools replaced (5–8 → 1).

## Finance roles & agents

FinCrew covers 13 finance roles, each run by an agent; a human keeps final ownership of every decision that moves money or is filed with a regulator.

| # | Role / department | Agent does | Human owns | MVP? |
| --- | --- | --- | --- | --- |
| 1 | CFO / Head of Finance | Weekly brief, runway and scenarios, board-deck drafts, "can we afford this?" answers | Strategy, fundraising, sign-off | Chat only |
| 2 | Financial Controller | Month-end close checklist, entry review, shared chart of accounts, group consolidation and inter-company eliminations | Close approval, judgment calls | Yes |
| 3 | Accountant / Bookkeeper | Categorise bank and UPI lines, invoice OCR, post entries, bank reconciliation | Flagged edge cases | Partial |
| 4 | Accounts Payable | Match invoice ↔ PO ↔ receipt, catch duplicates, schedule payments for discounts and cash | Approving every payment | Yes |
| 5 | Accounts Receivable / Credit Control | Raise invoices, WhatsApp and email reminders, customer credit scores, collection forecast | Disputes, write-offs | Mock |
| 6 | Treasury | Daily cash across banks and companies, 13-week forecast, idle-cash and inter-company loan suggestions | Moving money, bank relationships | Yes |
| 7 | FP&A | Budgets per company and department, budget vs. actual, forecasts, unit economics | Targets | Mock |
| 8 | Tax | GST purchase-register reconciliation, TDS deductions and deadlines, advance tax, transfer-pricing notes | Filing (with a CA) | Mock |
| 9 | Payroll | Salary runs, PF/ESI/PT, reimbursements, payslips, full-and-final | Salary approval | No |
| 10 | Compliance / Company Secretary | ROC calendar, board minutes from chat, regulatory circular tracking | Signing filings | Mock |
| 11 | Risk, Fraud & Internal Audit | Vendor and customer KYC, payment anomaly and mule detection, segregation-of-duties checks, continuous audit | Investigations | Yes |
| 12 | Procurement & Spend | Purchase requests, vendor onboarding, renewal alerts, cross-company spend | Vendor choice | No |
| 13 | Investor Relations | Investor update drafts, cap table and ESOPs, data room from the knowledge base | Investor conversations | No |

**Packaging:** a 5-person startup enables roles 3, 4, 5, 8, 10, 11 with a CA reviewing; a two-company group enables all 13 plus the group CFO view.

## Shared context design (Meko)

Every agent and user reads and writes one context layer in Meko, split into four scopes so group companies share what they should and nothing more. Meko stores knowledge, memory and conversations, and can share memory and knowledge-base documents selectively ([Meko connector](https://claude.com/connectors/meko)); learnings in one agent are promoted to the shared layer for others ([Yugabyte blog](https://www.yugabyte.com/blog/meko-data-infrastructure-for-agents-that-work-and-learn-together/)). Confirm SDK/MCP access and scoping limits in Meko's docs on day 1.

| Scope | Example content | Who can read |
| --- | --- | --- |
| Group | Group policies, shared vendor list, consolidated cash, board decisions | Group CFO; all company agents (read) |
| Company | That company's books, contracts, GST registrations, budgets | Company team and agents; group CFO |
| Role | Payroll files, salary data, tax workings | Payroll/tax agents and named people only |
| Private | Drafts, personal notes | Owner only |

**What goes in**

- **Knowledge base:** uploaded artifacts — invoices, contracts, loan agreements, board minutes, expense policy, GST returns, cap table.
- **Memory:** facts extracted from chat, e.g. "Scooter Co buys motors at cost + 8%".
- **Conversations:** every chat, searchable.
- **Decision traces:** each agent action with its reason — doubles as the audit trail.

**Rules**

- Permission filter runs **before** retrieval, never after.
- A fact written in a company scope is promoted to group scope only if tagged shareable (vendor terms yes, salaries never).
- Each memory keeps its source (doc, chat message, agent) so answers can cite it.

**Motors Co + Scooter Co example**

1. Motors Co sells motors to Scooter Co: the Controller agent books both sides and eliminates them in group accounts.
2. Both buy from the same battery vendor: one shared vendor profile, combined spend, one risk score.
3. Scooter Co is short on cash: Treasury suggests an inter-company loan from Motors Co and drafts the agreement for CA review.
4. A chat at Motors Co notes a 2% early-payment discount from the battery vendor; Scooter Co's AP agent schedules its invoice to capture it.

## Feature modules

Seven modules sit on the shared ledger, risk graph and Meko context; each one feeds the others, which is the product's moat.

| Module | Key features | Roles served |
| --- | --- | --- |
| **Onboard** (identity) | Liveness and deepfake/replay detection, Aadhaar/PAN tamper checks, face match, device fingerprint linked to the risk graph | Risk, AR, Procurement |
| **Watch** (transaction monitoring) | Kafka stream scoring, GraphSAGE mule and layering detection, no-code rules builder | Risk, Treasury |
| **Underwrite** (credit) | Cash-flow scoring from Account Aggregator/UPI data, graph-linked fraud signals, SHAP explanations | AR, CFO |
| **Ledger** (money movement) | Event-sourced double-entry ledger, three-way reconciliation (ledger ↔ gateway ↔ bank), inter-company eliminations, anomaly alerts | Controller, Accountant, AP, Treasury |
| **Comply** (regulatory) | Circular tracking with obligation mapping, GST/TDS/ROC calendar, auto-drafted suspicious-transaction reports, model-decision audit | Tax, Company Secretary |
| **Command Center** | Approvals inbox, investigator case view, role dashboards, board metrics | All |
| **Ask Finance** (chat) | Questions answered from Meko with cited docs and decisions; actions proposed as approval cards | All |

**Chain-of-catches story (demo):** Onboard flags a reused device → Watch links that account to a mule ring → Underwrite rejects a linked loan → Ledger blocks a suspicious refund → Comply drafts the report → an analyst files it from Command Center.

## 3D company map UI (top-down drill-down)

The home screen is a 3D map of the whole group: users start at the top and zoom into a company, then a department, then a role agent, then a single document or transaction. Each level shows only what that level needs, and every 3D view has a 2D panel beside it for real work.

**Drill-down levels**

| Level | What you see in 3D | What the side panel shows | Click to go down |
| --- | --- | --- | --- |
| L0 — Group | Each company is a building on one campus. Height = revenue; colour = cash runway (green > 12 months, amber 6–12, red < 6). Glowing links between buildings = inter-company sales and loans, with particles moving in the direction money flows | Consolidated cash, group P&L, top risks, upcoming deadlines | A building |
| L1 — Company | The building opens into floors, one per department: Finance, Operations, Sales, HR, Procurement | Company P&L, budget vs. actual, open approvals | A floor |
| L2 — Department | The Finance floor shows one room per role agent (AP, AR, Treasury, Tax…). Each room shows a queue counter and pulses red on alerts | Department KPIs: days to close, overdue payables, DSO, cash forecast | A room |
| L3 — Role agent | The room view: the agent's work queue as stacked cards, recent decisions on a wall, linked vendors and customers as nodes | Queue, decision traces, the agent's memory items, chat with that agent | A card or node |
| L4 — Item | One invoice, payment or account with its trace graph: who created it, which agents touched it, which docs back it | Full record, approve/reject, comments, source documents | — |

A breadcrumb (Group › Motors Co › Finance › Accounts Payable › INV-1042) and Esc / back step back up one level.

**Overlay modes** (toggle at any level, recolour the same scene)

- **Cash flow:** money as particle streams between companies, departments, vendors and customers; thickness = amount.
- **Risk:** fraud and vendor-risk heat; flagged accounts glow; mule chains drawn as red paths.
- **Compliance:** rooms and floors tinted by the nearest GST/TDS/ROC deadline.
- **Context:** shows which Meko facts and documents each department shares and with whom (group vs. company scope).

**Interactions**

- Smooth camera fly-to on every click; scroll to zoom by level (semantic zoom).
- Time scrubber to replay a month: watch cash move and alerts appear day by day.
- Search (Ctrl+K) jumps the camera straight to any company, agent, vendor or invoice.
- "Ask Finance" opens from any level with that level as its context (asking on the Scooter Co floor scopes the answer to Scooter Co).
- 2D mode toggle for low-end laptops, screen readers and keyboard-only use; the same data drives both views.

**How it maps to data**

| 3D element | Backed by |
| --- | --- |
| Building | `entity` row + consolidated ledger totals |
| Floor | `department` |
| Room | `agent` + its open `task` count |
| Money link / particles | `intercompany_txn` and `journal_line` aggregates |
| Risk glow | `risk_score` from the graph service |
| Context links | Meko scope and sharing settings |

**Tech**

- **React Three Fiber + drei** (scene, `Html` labels, camera controls) inside Next.js.
- **GSAP or @react-spring/three** for camera fly-to and floor-opening animations.
- **Instanced meshes** for thousands of transaction particles; level-of-detail so only the focused level renders fully.
- **@react-three/postprocessing** (bloom) for glow, used sparingly.
- **Zustand** for current level, selection and overlay; URL holds the path so any view is shareable.
- **WebSocket** stream from the API so alerts and queue counts update live.
- Low-poly building and room models built from simple primitives (no heavy assets) to keep load under \~3 s.

**Demo use:** open on the campus, show the money link between Motors Co and Scooter Co, switch to Risk mode to see a red mule chain, fly into Scooter Co › Finance › AP to approve the discounted battery invoice.

## Architecture & tech stack

A Next.js front end talks to a Node gateway; a Python agent service orchestrates role agents that act only through typed tools on the ledger, risk and document services, with Meko as the shared context.

```
Next.js + R3F 3D map ──► API Gateway (Node) ──► Auth + Approvals (OpenFGA)
                              │
                              ├──► Agent Orchestrator (LangGraph, FastAPI)
                              │       ├─ AP · AR · Treasury · Controller · Tax · Comply · Risk
                              │       └─ tools ──► Ledger svc (Postgres)
                              │                  ──► Risk svc (Neo4j + GNN)
                              │                  ──► Doc AI (OCR + LLM extract)
                              │                  ──► Meko (knowledge · memory · traces)
                              └──► WebSocket push (alerts, queues)
Kafka ◄── bank/UPI feeds · invoices · settlements · agent events
```

| Layer | Choice |
| --- | --- |
| Frontend | Next.js 15, TypeScript, Tailwind + shadcn/ui, TanStack Query |
| 3D | React Three Fiber, drei, GSAP, @react-three/postprocessing, Zustand |
| Charts / graph | Recharts or ECharts; Cytoscape.js for 2D graph views |
| Chat | Vercel AI SDK (streaming, tool-call steps) |
| Gateway | Node + NestJS or Express |
| Agents | Python FastAPI + LangGraph (human-approval interrupts) |
| LLMs | Claude or GPT for reasoning; small local model for classification |
| Shared context | Meko (one datapack per scope) |
| Ledger DB | PostgreSQL, event-sourced double entry, `NUMERIC` money |
| Graph DB | Neo4j (AWS Neptune in prod) |
| Streaming | Kafka (Redpanda locally) |
| Cache / features | Redis |
| Workflows | Temporal (Celery for MVP) |
| Document AI | PaddleOCR or docTR + LLM field extraction |
| ML | PyTorch Geometric (GraphSAGE), XGBoost, SHAP, Prophet |
| KYC / CV | MediaPipe liveness, InsightFace, open deepfake detector |
| Auth / permissions | Clerk or Auth0 + OpenFGA |
| Audit | Hash-chained append-only log; optional daily root anchored on Polygon |
| Integrations (sandbox) | Account Aggregator (Setu/Finvu), Razorpay test mode, GST JSON, Tally/Zoho CSV, Gupshup WhatsApp |
| Infra | AWS ECS Fargate, RDS, MSK, S3, KMS; Terraform; GitHub Actions |
| Observability | OpenTelemetry + Grafana; Langfuse for agent traces and cost |

## Data model

Every financial row carries `group_id` and `entity_id`, so per-company books and group consolidation come from the same tables.

| Table | Key columns | Notes |
| --- | --- | --- |
| `group` | id, name, base\_currency | Top of the hierarchy (L0) |
| `entity` | id, group\_id, name, gstin, pan, fiscal\_year\_start | One per company (L1) |
| `department` | id, entity\_id, name | Floors in the 3D map (L1→L2) |
| `agent` | id, entity\_id, department\_id, role, enabled | Rooms (L2→L3) |
| `user` / `role_binding` | user\_id, scope (group/entity/role), permission | Mirrored in OpenFGA |
| `account` | id, entity\_id, code, type, parent\_id | Shared chart of accounts template per group |
| `journal_entry` | id, entity\_id, date, source, status (proposed/posted), idempotency\_key | Agents can only create `proposed` |
| `journal_line` | entry\_id, account\_id, debit, credit (`NUMERIC(18,2)`), counterparty\_id | DB check: debits = credits per entry |
| `counterparty` | id, group\_id, name, type (vendor/customer), gstin, risk\_score | Shared across entities |
| `invoice` | id, entity\_id, counterparty\_id, number, amount, due\_date, doc\_url, hash | Hash catches duplicates |
| `payment` | id, entity\_id, invoice\_id, amount, status, approved\_by | Needs human approval |
| `bank_txn` | id, entity\_id, bank\_account\_id, amount, ref, matched\_entry\_id | From AA / statement import |
| `intercompany_txn` | id, from\_entity, to\_entity, amount, type (sale/loan), elimination\_entry\_id | Feeds group money links |
| `task` | id, agent\_id, type, status, payload, assignee | Agent work queue and approvals inbox |
| `decision_trace` | id, agent\_id, task\_id, action, reason, meko\_refs, prev\_hash, hash | Hash-chained audit log |
| `risk_alert` | id, entity\_id, subject\_id, score, rule\_or\_model, status | From Watch / Onboard |
| `obligation` | id, entity\_id, type (GST/TDS/ROC), due\_date, status | Compliance calendar |

Neo4j mirrors `counterparty`, `bank_account`, `device`, `entity` and payment edges for the risk graph; Meko stores documents, memories and conversations, referenced by id from `decision_trace.meko_refs`.

## Security & guardrails

Agents never move money or post to the books on their own: they propose through typed tools, and the services enforce the rules.

- **Maker-checker:** payments, posted journal entries, filings and inter-company loans require a human approver.
- **Typed tools only:** `propose_payment`, `propose_journal_entry`, `flag_risk`, `draft_filing`. No raw SQL or free-form writes from the LLM.
- **Ledger checks:** entries must balance; amounts in `NUMERIC`; idempotency key on every payment and entry so a replayed Kafka message can't double-pay.
- **Segregation of duties:** whoever creates a vendor or invoice cannot approve paying it (checked in OpenFGA).
- **Scoped context:** permission filter before Meko retrieval; payroll and tax data role-locked; company data isolated unless shared.
- **Prompt-injection defence:** text inside uploaded invoices or emails is treated as data; agents ignore instructions found in documents and flag them.
- **Audit:** hash-chained `decision_trace` for every agent action, exportable for auditors.
- **Data protection:** encryption at rest (KMS) and in transit; PII masked in LLM prompts where possible; follow DPDP Act consent and retention rules.
- **Payment limits:** per-agent and per-entity daily caps, plus anomaly holds for first-time payees.

## Hackathon MVP, build plan & demo

The MVP shows two companies (Motors Co, Scooter Co) in one group, four real agents, Meko shared memory and the 3D map; everything else uses seeded data.

**In scope (real):** AP agent (invoice OCR → PO match → duplicate check → approval), Treasury agent (group cash + inter-company loan suggestion), Controller agent (inter-company sale + elimination), Watch (mule ring on seeded transactions), Ask Finance chat over Meko, 3D map levels L0–L3 with Cash and Risk overlays.

**Mocked:** AR, FP&A, Tax, Compliance, Payroll screens with seeded data; bank and GST integrations via JSON files.

**Build plan (48 hours, 2–4 people)**

| Hours | Frontend / 3D | Backend / data | Agents / ML |
| --- | --- | --- | --- |
| 0–4 | Next.js + shadcn shell, R3F campus with 2 buildings | Docker compose: Postgres, Neo4j, Redpanda; schema + seed script | Meko connection test, LangGraph skeleton |
| 4–12 | Drill-down L0→L2, breadcrumb, camera fly-to | Ledger service + balance checks, approvals API | AP agent with invoice extraction |
| 12–20 | Room view (L3), approvals inbox, side panels | Inter-company txns, consolidation endpoint | Controller + Treasury agents |
| 20–30 | Cash and Risk overlays, particles, WebSocket alerts | Kafka transaction replay | Watch: GraphSAGE or heuristics on seeded mule ring |
| 30–38 | Ask Finance chat panel, 2D fallback | Decision-trace hash chain | Meko memory promotion across companies |
| 38–44 | Polish, loading states | Deploy (Vercel + Railway/Render) | Prompt hardening |
| 44–48 | Rehearse demo, record backup video | Freeze | Freeze |

**Demo script (5 minutes)**

1. **Campus (L0):** two buildings, Scooter Co amber (low runway); money link shows motors sold at cost + 8%.
2. **Shared memory:** in chat at Motors Co, type "battery vendor gives 2% off if paid in 10 days".
3. **Fly into Scooter Co › Finance › AP:** a new battery invoice is already scheduled for the discount, citing the Motors Co chat.
4. **Approve it** from the room view; the decision trace appears on the wall.
5. **Treasury:** suggests an inter-company loan from Motors Co; Controller shows the eliminated entries in group accounts.
6. **Risk overlay:** replay transactions; a red mule chain lights up on a new "vendor"; Watch flags it and blocks payment in both companies.
7. **Close on metrics:** detection time, ₹ saved via discount, tools replaced.

## Repo, setup, metrics, risks & roadmap

**Monorepo layout**

```
fincrew/
├─ apps/
│  ├─ web/            # Next.js, 3D map (R3F), dashboards, chat
│  └─ gateway/        # Node API: auth, approvals, WebSocket
├─ services/
│  ├─ agents/         # FastAPI + LangGraph role agents, Meko client
│  ├─ ledger/         # double-entry ledger, consolidation
│  ├─ risk/           # Neo4j sync, GNN + rules
│  └─ docai/          # OCR + invoice extraction
├─ packages/
│  ├─ schema/         # shared types (zod / pydantic)
│  └─ ui/             # shadcn components, 3D primitives
├─ data/seed/        # Motors Co + Scooter Co synthetic data, mule ring
├─ infra/            # docker-compose, Terraform
└─ docs/
```

**Local setup**

1. `docker compose up` — Postgres, Neo4j, Redpanda, Redis.
2. `pnpm install && pnpm dev` — web + gateway.
3. `uv sync && uvicorn services.agents.main:app` — agents.
4. `python data/seed/seed.py` — load both companies and the replay stream.
5. `.env`: LLM key, Meko credentials, database URLs (never commit).

**Success metrics**

| Metric | MVP target |
| --- | --- |
| Mule ring detection on seeded data | Flagged within 3 hops |
| Duplicate invoice catch rate (seeded) | 100% |
| Ask Finance answers with a cited source | 9 of 10 demo questions |
| 3D map load time | Under 3 s on a laptop |
| Approval flow end to end | Under 30 s |

**Risks and fallbacks**

| Risk | Fallback |
| --- | --- |
| Meko SDK limits or access delay | Wrap context behind an interface; fall back to Postgres + pgvector with the same scopes |
| 3D scene too slow | LOD + instancing; 2D mode toggle |
| GNN not trained in time | Rule-based fan-in/fan-out + velocity heuristics, same UI |
| LLM extraction errors | Show confidence; send low-confidence fields to human review |
| Scope creep | Freeze features at hour 38 |

**Roadmap after the hackathon**

1. **Phase 1 (pilot):** AP, AR, Treasury, Controller live for 3–5 startups via Tally/Zoho import; CA partner reviews.
2. **Phase 2:** real Account Aggregator and GST integrations, Tax and Compliance agents, payroll.
3. **Phase 3:** Onboard (KYC) and Watch as paid add-ons for fintech and marketplace customers; group consolidation for 2–5 entity groups.
4. **Phase 4:** SOC 2 / ISO 27001, partner CA-firm channel, usage-based pricing per entity and per agent.
