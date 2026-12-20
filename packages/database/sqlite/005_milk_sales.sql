CREATE TABLE IF NOT EXISTS local_milk_sales (
  id TEXT NOT NULL,
  dairy_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  receipt_number TEXT NOT NULL,
  sold_at TEXT NOT NULL,
  sale_date TEXT NOT NULL,
  milk_type TEXT NOT NULL CHECK (milk_type IN ('COW', 'BUFFALO')),
  quantity_liters TEXT NOT NULL,
  rate TEXT NOT NULL,
  total_amount TEXT NOT NULL,
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  voided_at TEXT,
  sync_status TEXT NOT NULL DEFAULT 'PENDING',
  server_id TEXT,
  PRIMARY KEY (dairy_id, id),
  UNIQUE (dairy_id, receipt_number)
);
CREATE INDEX IF NOT EXISTS local_milk_sales_by_date_idx
  ON local_milk_sales(dairy_id, sale_date DESC, sold_at DESC);

CREATE TABLE IF NOT EXISTS milk_sale_receipt_sequences (
  dairy_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  sale_date TEXT NOT NULL,
  next_value INTEGER NOT NULL CHECK (next_value > 0),
  PRIMARY KEY (dairy_id, device_id, sale_date)
);
