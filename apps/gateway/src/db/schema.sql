-- FinCrew schema. Valid on both SQLite (node:sqlite) and PostgreSQL 16.
-- Every financial row carries group_id and/or entity_id, so per-company books
-- and group consolidation come out of the same tables.
-- Money: BIGINT paise (exact integers, never floats). JSON: TEXT. Bool: INTEGER.

DROP TABLE IF EXISTS settlement_edge;
DROP TABLE IF EXISTS stream_event;
DROP TABLE IF EXISTS context_item;
DROP TABLE IF EXISTS decision_trace;
DROP TABLE IF EXISTS task;
DROP TABLE IF EXISTS risk_alert;
DROP TABLE IF EXISTS obligation;
DROP TABLE IF EXISTS budget;
DROP TABLE IF EXISTS device;
DROP TABLE IF EXISTS intercompany_txn;
DROP TABLE IF EXISTS bank_txn;
DROP TABLE IF EXISTS payment;
DROP TABLE IF EXISTS invoice;
DROP TABLE IF EXISTS purchase_order;
DROP TABLE IF EXISTS journal_line;
DROP TABLE IF EXISTS journal_entry;
DROP TABLE IF EXISTS bank_account;
DROP TABLE IF EXISTS account;
DROP TABLE IF EXISTS counterparty;
DROP TABLE IF EXISTS role_binding;
DROP TABLE IF EXISTS app_user;
DROP TABLE IF EXISTS agent;
DROP TABLE IF EXISTS department;
DROP TABLE IF EXISTS entity;
DROP TABLE IF EXISTS "group";

CREATE TABLE "group" (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  base_currency TEXT NOT NULL DEFAULT 'INR'
);

CREATE TABLE entity (
  id                TEXT PRIMARY KEY,
  group_id          TEXT NOT NULL REFERENCES "group"(id),
  name              TEXT NOT NULL,
  gstin             TEXT,
  pan               TEXT,
  fiscal_year_start TEXT NOT NULL,
  map_x             INTEGER NOT NULL DEFAULT 0,
  map_z             INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE department (
  id        TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entity(id),
  name      TEXT NOT NULL,
  floor     INTEGER NOT NULL
);

CREATE TABLE agent (
  id            TEXT PRIMARY KEY,
  entity_id     TEXT NOT NULL REFERENCES entity(id),
  department_id TEXT NOT NULL REFERENCES department(id),
  role          TEXT NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE app_user (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  email TEXT NOT NULL
);

-- Mirrored in OpenFGA in production; authoritative here for the MVP.
CREATE TABLE role_binding (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES app_user(id),
  scope      TEXT NOT NULL,
  scope_id   TEXT NOT NULL,
  permission TEXT NOT NULL
);

CREATE TABLE counterparty (
  id                          TEXT PRIMARY KEY,
  group_id                    TEXT NOT NULL REFERENCES "group"(id),
  name                        TEXT NOT NULL,
  type                        TEXT NOT NULL,
  gstin                       TEXT,
  risk_score                  INTEGER NOT NULL DEFAULT 0,
  entity_id                   TEXT,
  payment_terms_days          INTEGER NOT NULL DEFAULT 30,
  early_payment_discount_pct  INTEGER,
  early_payment_discount_days INTEGER,
  onboarded_on                TEXT NOT NULL,
  kyc_status                  TEXT NOT NULL DEFAULT 'none'
);

CREATE TABLE account (
  id        TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entity(id),
  code      TEXT NOT NULL,
  name      TEXT NOT NULL,
  type      TEXT NOT NULL,
  parent_id TEXT
);

CREATE TABLE bank_account (
  id                TEXT PRIMARY KEY,
  entity_id         TEXT NOT NULL REFERENCES entity(id),
  bank_name         TEXT NOT NULL,
  account_no_masked TEXT NOT NULL,
  balance           BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE journal_entry (
  id                 TEXT PRIMARY KEY,
  entity_id          TEXT NOT NULL REFERENCES entity(id),
  date               TEXT NOT NULL,
  memo               TEXT NOT NULL,
  source             TEXT NOT NULL,
  -- Agents may only ever create 'proposed'.
  status             TEXT NOT NULL CHECK (status IN ('proposed','posted','rejected')),
  idempotency_key    TEXT NOT NULL UNIQUE,
  created_by         TEXT NOT NULL,
  approved_by        TEXT,
  eliminates_txn_id  TEXT
);

CREATE TABLE journal_line (
  id              TEXT PRIMARY KEY,
  entry_id        TEXT NOT NULL REFERENCES journal_entry(id),
  account_id      TEXT NOT NULL REFERENCES account(id),
  debit           BIGINT NOT NULL DEFAULT 0,
  credit          BIGINT NOT NULL DEFAULT 0,
  counterparty_id TEXT,
  -- A line is one-sided; the entry-level debit=credit check lives in
  -- services/ledger.ts (enforced before any insert) because neither engine can
  -- express a cross-row CHECK portably.
  CHECK (debit >= 0 AND credit >= 0),
  CHECK (NOT (debit > 0 AND credit > 0))
);

CREATE TABLE purchase_order (
  id              TEXT PRIMARY KEY,
  entity_id       TEXT NOT NULL REFERENCES entity(id),
  counterparty_id TEXT NOT NULL REFERENCES counterparty(id),
  number          TEXT NOT NULL,
  amount          BIGINT NOT NULL,
  received        INTEGER NOT NULL DEFAULT 0,
  date            TEXT NOT NULL
);

CREATE TABLE invoice (
  id                     TEXT PRIMARY KEY,
  entity_id              TEXT NOT NULL REFERENCES entity(id),
  counterparty_id        TEXT NOT NULL REFERENCES counterparty(id),
  direction              TEXT NOT NULL CHECK (direction IN ('payable','receivable')),
  number                 TEXT NOT NULL,
  amount                 BIGINT NOT NULL,
  tax_amount             BIGINT NOT NULL DEFAULT 0,
  issue_date             TEXT NOT NULL,
  due_date               TEXT NOT NULL,
  po_number              TEXT,
  doc_url                TEXT,
  hash                   TEXT NOT NULL,
  status                 TEXT NOT NULL,
  extraction_confidence  INTEGER
);

CREATE TABLE payment (
  id              TEXT PRIMARY KEY,
  entity_id       TEXT NOT NULL REFERENCES entity(id),
  invoice_id      TEXT,
  counterparty_id TEXT NOT NULL REFERENCES counterparty(id),
  amount          BIGINT NOT NULL,
  scheduled_for   TEXT NOT NULL,
  status          TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by      TEXT NOT NULL,
  approved_by     TEXT,
  reason          TEXT NOT NULL DEFAULT ''
);

CREATE TABLE bank_txn (
  id               TEXT PRIMARY KEY,
  entity_id        TEXT NOT NULL REFERENCES entity(id),
  bank_account_id  TEXT NOT NULL REFERENCES bank_account(id),
  date             TEXT NOT NULL,
  amount           BIGINT NOT NULL,
  ref              TEXT NOT NULL,
  counterparty_id  TEXT,
  matched_entry_id TEXT
);

CREATE TABLE intercompany_txn (
  id                   TEXT PRIMARY KEY,
  group_id             TEXT NOT NULL REFERENCES "group"(id),
  from_entity          TEXT NOT NULL REFERENCES entity(id),
  to_entity            TEXT NOT NULL REFERENCES entity(id),
  amount               BIGINT NOT NULL,
  type                 TEXT NOT NULL,
  date                 TEXT NOT NULL,
  memo                 TEXT NOT NULL DEFAULT '',
  elimination_entry_id TEXT,
  status               TEXT NOT NULL
);

CREATE TABLE device (
  id                   TEXT PRIMARY KEY,
  fingerprint          TEXT NOT NULL,
  first_seen           TEXT NOT NULL,
  linked_counterparties TEXT NOT NULL DEFAULT '[]',
  liveness_score       INTEGER NOT NULL DEFAULT 100,
  deepfake_score       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE budget (
  id            TEXT PRIMARY KEY,
  entity_id     TEXT NOT NULL REFERENCES entity(id),
  department_id TEXT NOT NULL REFERENCES department(id),
  period        TEXT NOT NULL,
  budget_amount BIGINT NOT NULL,
  actual_amount BIGINT NOT NULL
);

CREATE TABLE obligation (
  id        TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entity(id),
  type      TEXT NOT NULL,
  label     TEXT NOT NULL,
  due_date  TEXT NOT NULL,
  status    TEXT NOT NULL
);

CREATE TABLE risk_alert (
  id            TEXT PRIMARY KEY,
  entity_id     TEXT NOT NULL REFERENCES entity(id),
  subject_id    TEXT NOT NULL,
  subject_label TEXT NOT NULL,
  score         INTEGER NOT NULL,
  rule_or_model TEXT NOT NULL,
  status        TEXT NOT NULL,
  detail        TEXT NOT NULL DEFAULT '',
  path          TEXT NOT NULL DEFAULT '[]',
  created_at    TEXT NOT NULL
);

CREATE TABLE task (
  id         TEXT PRIMARY KEY,
  entity_id  TEXT NOT NULL REFERENCES entity(id),
  agent_id   TEXT NOT NULL,
  type       TEXT NOT NULL,
  status     TEXT NOT NULL,
  title      TEXT NOT NULL,
  payload    TEXT NOT NULL DEFAULT '{}',
  assignee   TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  maker      TEXT NOT NULL
);

-- Hash-chained append-only audit log. prev_hash links to the previous row.
CREATE TABLE decision_trace (
  id         TEXT PRIMARY KEY,
  entity_id  TEXT NOT NULL,
  agent_id   TEXT,
  task_id    TEXT,
  action     TEXT NOT NULL,
  reason     TEXT NOT NULL,
  meko_refs  TEXT NOT NULL DEFAULT '[]',
  actor      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL,
  seq        INTEGER NOT NULL
);

-- Local ContextStore: the Meko fallback. Same scopes, same API surface.
CREATE TABLE context_item (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  scope         TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  group_id      TEXT NOT NULL,
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  source        TEXT NOT NULL,
  shareable     INTEGER NOT NULL DEFAULT 0,
  role_lock     TEXT,
  created_at    TEXT NOT NULL,
  promoted_from TEXT
);

CREATE TABLE stream_event (
  id        TEXT PRIMARY KEY,
  topic     TEXT NOT NULL,
  offset_no INTEGER NOT NULL,
  day       INTEGER NOT NULL,
  entity_id TEXT NOT NULL,
  payload   TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE settlement_edge (
  id                TEXT PRIMARY KEY,
  group_id          TEXT NOT NULL,
  from_counterparty TEXT NOT NULL,
  to_counterparty   TEXT NOT NULL,
  amount            BIGINT NOT NULL,
  date              TEXT NOT NULL,
  channel           TEXT NOT NULL,
  txn_count         INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX idx_entry_entity ON journal_entry(entity_id, status);
CREATE INDEX idx_line_entry ON journal_line(entry_id);
CREATE INDEX idx_line_account ON journal_line(account_id);
CREATE INDEX idx_invoice_entity ON invoice(entity_id, status);
CREATE INDEX idx_invoice_hash ON invoice(hash);
CREATE INDEX idx_task_status ON task(status, entity_id);
CREATE INDEX idx_task_agent ON task(agent_id, status);
CREATE INDEX idx_trace_seq ON decision_trace(seq);
CREATE INDEX idx_alert_entity ON risk_alert(entity_id, status);
CREATE INDEX idx_context_scope ON context_item(group_id, scope, scope_id);
CREATE INDEX idx_stream_day ON stream_event(day);
CREATE INDEX idx_settle_from ON settlement_edge(from_counterparty);
CREATE INDEX idx_settle_to ON settlement_edge(to_counterparty);
CREATE INDEX idx_bank_txn_entity ON bank_txn(entity_id, date);
