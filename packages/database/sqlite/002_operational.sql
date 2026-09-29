ALTER TABLE local_rate_chart_versions ADD COLUMN chart_name TEXT NOT NULL DEFAULT '';
ALTER TABLE local_rate_chart_versions ADD COLUMN effective_until TEXT;
ALTER TABLE local_rate_chart_versions ADD COLUMN active INTEGER NOT NULL DEFAULT 0;

CREATE TABLE local_loans (
  id TEXT NOT NULL,
  dairy_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  loan_code TEXT NOT NULL,
  principal_amount TEXT NOT NULL,
  reduction_per_collection TEXT NOT NULL DEFAULT '0.00',
  started_on TEXT NOT NULL,
  due_on TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  PRIMARY KEY (dairy_id, id),
  UNIQUE (dairy_id, loan_code),
  FOREIGN KEY (dairy_id, customer_id) REFERENCES local_customers(dairy_id, id)
);
CREATE INDEX local_loans_customer_status_idx ON local_loans(dairy_id, customer_id, status, created_at DESC);

CREATE TABLE local_loan_transactions (
  id TEXT NOT NULL,
  dairy_id TEXT NOT NULL,
  loan_id TEXT NOT NULL,
  collection_id TEXT,
  idempotency_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount TEXT NOT NULL,
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  PRIMARY KEY (dairy_id, id),
  UNIQUE (dairy_id, idempotency_key),
  FOREIGN KEY (dairy_id, loan_id) REFERENCES local_loans(dairy_id, id),
  FOREIGN KEY (dairy_id, collection_id) REFERENCES local_collections(dairy_id, id)
);
CREATE INDEX local_loan_transactions_ledger_idx ON local_loan_transactions(dairy_id, loan_id, created_at, id);

CREATE TABLE local_audit_events (
  id TEXT NOT NULL PRIMARY KEY,
  dairy_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX local_audit_events_recent_idx ON local_audit_events(dairy_id, created_at DESC);
