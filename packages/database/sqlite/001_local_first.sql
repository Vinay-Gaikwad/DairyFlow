PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_context (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_customers (
  id TEXT NOT NULL,
  dairy_id TEXT NOT NULL,
  customer_code TEXT NOT NULL,
  name TEXT NOT NULL,
  mobile TEXT,
  address TEXT,
  milk_type TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  PRIMARY KEY (dairy_id, id),
  UNIQUE (dairy_id, customer_code)
);
CREATE INDEX IF NOT EXISTS local_customers_search_idx ON local_customers(dairy_id, name, customer_code, mobile);

CREATE TABLE IF NOT EXISTS local_rate_chart_versions (
  id TEXT NOT NULL,
  dairy_id TEXT NOT NULL,
  rate_chart_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  basis TEXT NOT NULL,
  milk_type TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  entries_json TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  PRIMARY KEY (dairy_id, id),
  UNIQUE (dairy_id, rate_chart_id, version)
);

CREATE TABLE IF NOT EXISTS local_collections (
  id TEXT NOT NULL,
  dairy_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  receipt_number TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  collection_date TEXT NOT NULL,
  collection_time TEXT NOT NULL,
  shift TEXT NOT NULL,
  milk_type TEXT NOT NULL,
  quantity_liters TEXT NOT NULL,
  fat TEXT NOT NULL,
  snf TEXT,
  clr TEXT,
  rate_chart_id TEXT NOT NULL,
  rate_chart_version_id TEXT NOT NULL,
  rate_chart_version INTEGER NOT NULL,
  rate TEXT NOT NULL,
  gross_amount TEXT NOT NULL,
  bonus TEXT NOT NULL,
  reduction TEXT NOT NULL,
  loan_recovery TEXT NOT NULL,
  other_adjustment TEXT NOT NULL,
  net_amount TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  voided_at TEXT,
  sync_status TEXT NOT NULL DEFAULT 'PENDING',
  sync_attempts INTEGER NOT NULL DEFAULT 0,
  last_sync_error TEXT,
  server_id TEXT,
  PRIMARY KEY (dairy_id, id),
  UNIQUE (dairy_id, idempotency_key),
  UNIQUE (dairy_id, receipt_number)
);
CREATE INDEX IF NOT EXISTS local_collections_by_date_idx ON local_collections(dairy_id, collection_date DESC, id);
CREATE INDEX IF NOT EXISTS local_collections_by_customer_idx ON local_collections(dairy_id, customer_id, collection_date DESC);

CREATE TABLE IF NOT EXISTS collection_drafts (
  id TEXT PRIMARY KEY,
  dairy_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  draft_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receipt_sequences (
  dairy_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  collection_date TEXT NOT NULL,
  next_value INTEGER NOT NULL CHECK (next_value > 0),
  PRIMARY KEY (dairy_id, device_id, collection_date)
);

CREATE TABLE IF NOT EXISTS sync_outbox (
  operation_id TEXT PRIMARY KEY,
  dairy_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'PENDING',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  last_error_code TEXT,
  last_error_message TEXT,
  created_at TEXT NOT NULL,
  acked_at TEXT,
  UNIQUE (dairy_id, operation_id)
);
CREATE INDEX IF NOT EXISTS sync_outbox_due_idx ON sync_outbox(dairy_id, state, next_attempt_at, created_at);
