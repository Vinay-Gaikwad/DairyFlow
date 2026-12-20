ALTER TABLE local_customers ADD COLUMN milk_types_json TEXT NOT NULL DEFAULT '["COW"]';
UPDATE local_customers SET milk_types_json = json_array(upper(milk_type));

CREATE TRIGGER IF NOT EXISTS local_collection_customer_shift_type_guard
BEFORE INSERT ON local_collections
WHEN NEW.voided_at IS NULL AND EXISTS (
  SELECT 1 FROM local_collections AS existing
  WHERE existing.dairy_id = NEW.dairy_id
    AND existing.customer_id = NEW.customer_id
    AND existing.collection_date = NEW.collection_date
    AND existing.shift = NEW.shift
    AND existing.milk_type = NEW.milk_type
    AND existing.voided_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'A collection already exists for this customer, date, shift and milk type');
END;
