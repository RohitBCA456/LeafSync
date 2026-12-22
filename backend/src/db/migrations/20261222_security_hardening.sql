BEGIN;

ALTER TABLE daily_leaf_payloads
  ADD COLUMN IF NOT EXISTS driver_gross_weight NUMERIC(8, 2),
  ADD COLUMN IF NOT EXISTS driver_net_weight NUMERIC(8, 2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'daily_leaf_payloads_driver_weight_check'
  ) THEN
    ALTER TABLE daily_leaf_payloads
      ADD CONSTRAINT daily_leaf_payloads_driver_weight_check
      CHECK (
        (driver_gross_weight IS NULL AND driver_net_weight IS NULL) OR
        (driver_gross_weight > 0 AND driver_net_weight > 0 AND driver_net_weight <= driver_gross_weight)
      );
  END IF;
END $$;

COMMIT;