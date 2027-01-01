-- Safe to run more than once.
BEGIN;

ALTER TABLE driver ADD COLUMN IF NOT EXISTS vehicle_capacity_kg NUMERIC(8,2) NOT NULL DEFAULT 1000
  CHECK (vehicle_capacity_kg > 0);

CREATE TABLE IF NOT EXISTS trips (
  trip_id SERIAL PRIMARY KEY,
  driver_id INT NOT NULL REFERENCES driver(driver_id),
  manager_id INT NOT NULL REFERENCES manager(manager_id),
  status VARCHAR(20) NOT NULL DEFAULT 'CREATED'
    CHECK (status IN ('CREATED','RECEIVED','PAID','SETTLED')),
  total_weight_kg NUMERIC(10,2) NOT NULL,
  weighted_pluck_time TIMESTAMPTZ NOT NULL,
  buying_rate_paise BIGINT,
  freight_fee_paise BIGINT,
  leaf_value_paise BIGINT,
  invoice_total_paise BIGINT,
  platform_fee_paise BIGINT,
  platform_fee_bps INT,
  gateway_order_id TEXT UNIQUE,
  gateway_payment_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ
);

-- Plucking times were stored without a zone, which silently dropped the offset.
-- Existing values are read as UTC.
DO $$ BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'daily_leaf_payloads'
        AND column_name = 'plucking_time') = 'timestamp without time zone' THEN
    ALTER TABLE daily_leaf_payloads
      ALTER COLUMN plucking_time TYPE TIMESTAMPTZ USING plucking_time AT TIME ZONE 'UTC';
  END IF;
END $$;

ALTER TABLE daily_leaf_payloads
  ADD COLUMN IF NOT EXISTS trip_id INT REFERENCES trips(trip_id),
  ADD COLUMN IF NOT EXISTS client_batch_id VARCHAR(64),
  ADD COLUMN IF NOT EXISTS tag_code VARCHAR(64),
  ADD COLUMN IF NOT EXISTS signed_message TEXT,
  ADD COLUMN IF NOT EXISTS signature CHAR(64),
  ADD COLUMN IF NOT EXISTS accepted_weight NUMERIC(8,2) CHECK (accepted_weight >= 0),
  ADD COLUMN IF NOT EXISTS quality_multiplier NUMERIC(5,4) CHECK (quality_multiplier BETWEEN 0 AND 1);

CREATE UNIQUE INDEX IF NOT EXISTS unique_client_batch
  ON daily_leaf_payloads (stg_id, client_batch_id) WHERE client_batch_id IS NOT NULL;

-- Only gateway references and a masked hint are kept, never full account numbers.
CREATE TABLE IF NOT EXISTS payout_accounts (
  user_id INT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  account_type VARCHAR(20) NOT NULL CHECK (account_type IN ('vpa','bank_account')),
  masked_hint VARCHAR(80) NOT NULL,
  contact_id TEXT NOT NULL,
  fund_account_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payouts (
  payout_id SERIAL PRIMARY KEY,
  trip_id INT NOT NULL REFERENCES trips(trip_id),
  user_id INT NOT NULL REFERENCES users(user_id),
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('GROWER','FREIGHT')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','PROCESSING','PAID','FAILED','ON_HOLD')),
  attempt INT NOT NULL DEFAULT 1,
  gateway_payout_id TEXT UNIQUE,
  failure_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trip_id, user_id, kind)
);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
