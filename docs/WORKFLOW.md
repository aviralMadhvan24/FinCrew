# FinCrew — how it all fits together

Every feature, every screen, and what each section on each screen does.
Diagrams are Mermaid, so they render on GitHub and in most Markdown viewers.

---

## 1. The whole system at a glance

```mermaid
flowchart TB
    subgraph browser["Browser — http://localhost:3000"]
        UI["12 screens<br/>light / dark theme"]
        ASK["Ask Finance<br/>chat drawer"]
        UP["Knowledge base<br/>file upload"]
    end

    subgraph gw["API Gateway :4000 — the only thing that writes money"]
        LED["Ledger<br/>double entry, balance enforced"]
        RISK["Risk engine<br/>graph + rule ensemble"]
        TASK["Approvals<br/>maker-checker"]
        GUARD["6 release controls"]
        AUD["Audit chain<br/>hash-linked"]
        CTX["Context store<br/>4 scopes"]
        TOOLS["7 typed tools<br/>the only write path"]
    end

    subgraph ag["Agent service :8000 — no database access"]
        REAL["4 live agents<br/>AP · Treasury · Controller · Risk"]
        RO["6 read-only agents"]
        DOC["Doc AI<br/>extract + injection scan"]
        LLM["LLM adapter<br/>Groq / Gemini / Claude / none"]
    end

    subgraph ext["External"]
        MEKO[("Meko<br/>4 datapacks")]
        GROQ[("Groq<br/>gpt-oss-120b")]
        DB[("SQLite / Postgres")]
    end

    UI -->|REST| gw
    UI -.->|WebSocket: alerts, approvals| gw
    ASK --> gw
    UP --> gw
    gw --> DB
    CTX <--> MEKO
    gw -->|proxy run / ask| ag
    ag -->|"typed tools only"| TOOLS
    LLM --> GROQ
    REAL --> DOC

    style gw fill:#eff5ff,stroke:#2563eb
    style ag fill:#f4f3ff,stroke:#5925dc
    style ext fill:#f9fafb,stroke:#98a2b3
```

**The one rule everything else follows:** the agent service holds no database
connection. It reasons, then calls a typed tool. Guardrails, idempotency and the
audit trail live on the other side of that boundary, so they cannot be skipped.

---

## 2. The core workflow — proposal to payment

```mermaid
sequenceDiagram
    participant P as Person
    participant W as Web UI
    participant G as Gateway
    participant A as Agent service
    participant M as Meko

    P->>W: "Remember: Amara gives 2% within 10 days"
    W->>G: write_memory (company scope, shareable)
    G->>M: memory_add → promoted to group scope
    Note over G,M: A vendor term may cross companies.<br/>Payroll data never can.

    P->>W: Run the AP agent (other company)
    W->>G: POST /api/agents/run/ap
    G->>A: proxy
    A->>G: search_context
    G->>M: memory_search + knowledgebase_search
    M-->>G: the discount term + contract passages
    A->>G: propose_payment (typed tool)
    G->>G: risk block? KYC? → opens approval
    G-->>W: live task over WebSocket

    P->>W: Approve
    W->>G: decision
    G->>G: 6 controls in order
    alt all pass
        G->>G: post balanced entry, move cash, mark invoice paid
        G->>G: append hash-chained trace
    else any fails
        G-->>W: refused, payment held (not rejected)
    end
```

---

## 3. The six release controls, in order

```mermaid
flowchart LR
    S["Approve clicked"] --> C1{"Maker ≠<br/>approver?"}
    C1 -->|no| X1["refused"]
    C1 -->|yes| C2{"Payee free of<br/>open alert ≥70?"}
    C2 -->|no| X2["held"]
    C2 -->|yes| C3{"KYC clear?"}
    C3 -->|no| X3["held"]
    C3 -->|yes| C4{"Didn't onboard<br/>the vendor?"}
    C4 -->|no| X4["refused"]
    C4 -->|yes| C5{"Known payee, or<br/>under hold limit?"}
    C5 -->|no| X5["held"]
    C5 -->|yes| C6{"Within agent's<br/>daily cap?"}
    C6 -->|no| X6["refused"]
    C6 -->|yes| OK["Entry posts.<br/>Cash moves."]

    style OK fill:#ecfdf3,stroke:#067647
    style X2 fill:#fef3f2,stroke:#b42318
    style X3 fill:#fef3f2,stroke:#b42318
    style X5 fill:#fffaeb,stroke:#b54708
```

A held payment stays `blocked`, never `rejected` — an investigator still needs it.

---

## 4. Shared context: the four scopes

```mermaid
flowchart TB
    subgraph G["group — fincrew-group datapack"]
        GP["Group policy"]
        TP["Transfer pricing: cost + 8%"]
        VT["Vendor terms, once promoted"]
    end
    subgraph M["ent_motors — fincrew-motors"]
        MC["Motors contracts, uploads"]
    end
    subgraph S["ent_scooter — fincrew-scooter"]
        SC["Scooter contracts, uploads"]
    end
    subgraph R["role:payroll — fincrew-role-payroll"]
        PR["Salary data<br/>never promotable"]
    end
    PV["private:founder@…<br/>owner only"]

    MC -->|"tagged shareable"| VT
    VT -->|"readable by"| S
    PR -.->|"blocked by design"| G

    style R fill:#fffaeb,stroke:#b54708
    style G fill:#f4f3ff,stroke:#5925dc
```

In Meko the **datapack is the permission boundary** (`memory_search` is
cross-agent within one), so each scope gets its own. The permission filter is
part of the query, never a filter applied to results afterwards.

---

## 5. Every screen, section by section

### Dashboard — `/`
| Section | What it shows |
| --- | --- |
| 5 headline stats | Cash, revenue (net of inter-company), profit, shortest runway, value awaiting approval |
| Red banner | Appears only when payments are held or a high-risk alert is open |
| Revenue & cost chart | Posted entries by month, bars |
| Cash at month end | Running cash close, area chart |
| Companies table | Per company: cash, revenue, burn, runway pill, approvals, alerts, agents on. Click a name to scope the whole app to it |
| Consolidation footer | Gross revenue → eliminated → still to eliminate |
| Waiting on you | Up to 3 live approval cards |
| Open risk alerts | Score, subject, why |
| Upcoming deadlines | Obligation, company, type, days left |
| Activity | Live feed over WebSocket |

### Approvals — `/approvals`
| Section | What it shows |
| --- | --- |
| 4 stats | Count and value waiting; count and value held by controls |
| Tabs | Waiting · Held by controls · Decided · All, each with a count |
| Type filter | Payments, journal entries, loans, filings, investigations |
| Grouped cards | Grouped by what is being approved, with a subtotal |
| Each card | Status, proposer, amount, the agent's reason, draft documents, approve-as selector, note field |

### Payables — `/payables`
| Section | What it shows |
| --- | --- |
| 4 stats | Open payables, due within 7 days, overdue, value held |
| Red notice | Names payees whose payments a control stopped |
| Supplier invoices | Supplier, invoice, PO, net/tax/total, due, status, **flags**: risk score, duplicate, no PO, low extraction confidence |
| Payment runs | Every payment proposed, its status, who proposed and approved, and the stated reason |

### Receivables — `/receivables`
| Section | What it shows |
| --- | --- |
| 4 stats | Outstanding, overdue, weighted days past due, 30-day forecast |
| Ageing | Not yet due / 1–30 / 31–60 / 60+ with bars |
| By customer | Exposure, invoice count, worst age, share of book |
| Open invoices | Full list with age |

> The AR agent is read-only: it ages the book and says what it would chase.

### Treasury — `/treasury`
| Section | What it shows |
| --- | --- |
| 4 stats | Cash across banks, monthly burn, shortest runway, book-vs-bank difference |
| 13-week forecast | Bars from the last three closed months; red where it breaches the one-month floor, with the breach week named |
| Bank accounts | Each account and balance, with a total |
| Inter-company position | Sales and loans between companies, and whether eliminated |
| Bank reconciliation | Unmatched bank lines, and the book-to-bank difference |

### Ledger — `/ledger`
| Section | What it shows |
| --- | --- |
| 4 stats | Revenue, expenses, profit, entries awaiting review |
| Group consolidation | Per company → sum → **less eliminations** → consolidated. Shows why group revenue is lower while profit is unchanged |
| Journal entries | Click any row to expand its lines, with a debits-equal-credits check and the idempotency note |

### Risk & fraud — `/risk`
| Section | What it shows |
| --- | --- |
| 4 stats | Open alerts, highest score, value held, flagged counterparties |
| Re-scan button | Re-runs detection; reports nodes scanned, alerts, hops, milliseconds |
| Alert queue | Score bar, status, rule, company |
| Case file | **Why it fired** — each feature with its points and a bar; **where the money went** — the hop chain; **counterparties** — in/out edges. Status buttons: investigating, confirmed, dismissed, reported |
| Payments held | What the detection actually stopped |
| Settlement graph | Every party: received, sent on, payers, payees, KYC, score |

### Compliance — `/compliance`
| Section | What it shows |
| --- | --- |
| 4 stats | Overdue, due within 7 days, due this month, filed |
| Urgency buckets | Overdue → next 7 days → this month → later |
| Drafted filings | Prepared by an agent, awaiting a human signature |

### Audit trail — `/audit`
| Section | What it shows |
| --- | --- |
| 4 stats | Chain integrity (verified/BROKEN), agent actions, human decisions, blocks |
| Verification banner | Recomputes the chain and names the first broken row |
| Timeline | Every action with actor, reason, cited context ids, and the hash link |
| Export | Whole chain as JSON for an auditor |

### Agents — `/agents`
| Section | What it shows |
| --- | --- |
| Service stats | Reasoning engine (Groq/Gemini/Claude/deterministic), model, orchestration runtime, live vs read-only counts |
| Last run panel | **What it did** (every step), **what it proposed** (with any guardrail refusal), **measured** metrics, **cited context** |
| Roster | All 13 roles × company: what the agent does, what the human owns, state pill, queue, Run button |

### Shared context — `/context`
| Section | What it shows |
| --- | --- |
| **Add to the knowledge base** | Drop zone, scope selector, shareable flag, indexing progress, injection warning |
| 5 stats | Items per scope, and how many were promoted |
| Facts that crossed companies | Each promotion, from id → to id |
| Role-lock notice | Count of items that can never be promoted |
| Items | Every item with scope, kind, sharing flag, source, id |

### Group map (3D) — `/map`
| Section | What it shows |
| --- | --- |
| Legend | What height, colour, lines and particles mean |
| Overlays | Cash flow · Risk · Compliance · Shared context |
| View toggle | 3D, or an accessible view with the same data as tables |
| Breadcrumb | Group › Company › Floor › Agent, with Esc to go up |
| Time scrubber | Replay the last 30 days; alerts appear on the day they were raised |
| Side panel | Facts for the level you are on, with links into the real screens |

### Everywhere
| Element | What it does |
| --- | --- |
| Company switcher | Scopes **every** screen to one company or all |
| Ctrl+K | Jump to a company, agent, vendor, invoice or alert |
| Ask Finance | Answers from the books and shared context, scoped to the current company; **History** shows past turns; "Remember: …" stores a fact |
| System status | Live events, agent service, audit chain, context store, database, books-as-of date |
| Theme | Light · Dark · Match system |

---

## 6. Agent run: what the AP agent actually does

```mermaid
flowchart LR
    L["load<br/>open payables"] --> D["doc_ai<br/>extract fields,<br/>scan for injection"]
    D --> DUP["duplicate_check<br/>vendor+number+amount hash"]
    DUP --> M3["three_way_match<br/>invoice ↔ PO ↔ receipt"]
    M3 --> CTX["context_lookup<br/>payment terms from<br/>shared memory"]
    CTX --> PR["propose<br/>schedule early if a<br/>discount pays for it"]
    PR --> N["narrate"]

    style D fill:#fffaeb,stroke:#b54708
    style PR fill:#eff5ff,stroke:#2563eb
```

The other three live agents: **Treasury** (13-week forecast → inter-company loan
with a draft agreement), **Controller** (close checks → elimination entries),
**Risk** (graph scan → triage → suspicious-transaction report).

---

## 7. What is real, and what is demo data

| | |
| --- | --- |
| **Real logic** | Double-entry ledger, consolidation, duplicate detection, three-way match, risk scoring and path search, all six controls, hash-chained audit, scope enforcement, document indexing and retrieval |
| **Real external services** | Meko (4 datapacks, live), Groq (`openai/gpt-oss-120b`) |
| **Demo data** | Two companies, six months of books, 12 invoices, the settlement feed, devices, obligations, budgets |
| **Computed, never seeded** | Every risk alert, every total, every agent proposal |
| **Read-only agents** | AR, FP&A, Tax, Compliance, Bookkeeper, CFO — real numbers, no writes |
| **Off** | Payroll, Procurement, Investor Relations |
