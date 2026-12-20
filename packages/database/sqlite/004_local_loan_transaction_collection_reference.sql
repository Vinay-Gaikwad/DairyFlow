-- A loan transaction may reference a collection created on another device.
-- Keep that server-side identifier, but don't require the collection to be
-- mirrored into this phone's local-only collection table.
BEGIN IMMEDIATE;

CREATE TABLE local_loan_transactions_v4 (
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
  FOREIGN KEY (dairy_id, loan_id) REFERENCES local_loans(dairy_id, id)
);

INSERT INTO local_loan_transactions_v4 (
  id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note,
  created_by, created_at, sync_status
)
SELECT
  id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note,
  created_by, created_at, sync_status
FROM local_loan_transactions;

DROP TABLE local_loan_transactions;
ALTER TABLE local_loan_transactions_v4 RENAME TO local_loan_transactions;

CREATE INDEX local_loan_transactions_ledger_idx
  ON local_loan_transactions(dairy_id, loan_id, created_at, id);

COMMIT;
