-- Run on an empty database: npm run db:schema
-- Prerequisite (run once as postgres superuser):
--   CREATE EXTENSION IF NOT EXISTS postgis;

BEGIN;

CREATE TYPE verification_doc_type_enum AS ENUM ('AADHAAR', 'PAN', 'DRIVING_LICENSE');
CREATE TYPE doc_verification_status_enum AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');
CREATE TYPE request_status_enum AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');
CREATE TYPE assignment_status_type_enum AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');
CREATE TYPE quality_grade AS ENUM ('FINE', 'FINE_PLUS', 'STANDARD');
CREATE TYPE status AS ENUM ('IN_TRANSIT', 'COLLECTED', 'DELIVERED');

CREATE TABLE users (
  user_id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  ph_number VARCHAR(15) UNIQUE NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('stg', 'driver', 'manager')),
  avatar_url TEXT,
  location GEOGRAPHY(Point, 4326),
  is_email_verified BOOLEAN DEFAULT FALSE,
  refresh_token TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE manager (
  manager_id SERIAL PRIMARY KEY,
  user_id INT UNIQUE NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  factory_verification TEXT,
  doc_verification_status doc_verification_status_enum NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE driver (
  driver_id SERIAL PRIMARY KEY,
  user_id INT UNIQUE NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  verification_doc_type verification_doc_type_enum,
  verification_doc_url TEXT,
  doc_verification_status doc_verification_status_enum NOT NULL DEFAULT 'PENDING',
  request_status request_status_enum,
  requested_garden_manager_id INT REFERENCES manager(manager_id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE stg (
  stg_id SERIAL PRIMARY KEY,
  user_id INT UNIQUE NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  verification_doc_type verification_doc_type_enum,
  verification_doc_url TEXT,
  doc_verification_status doc_verification_status_enum NOT NULL DEFAULT 'PENDING',
  request_status request_status_enum,
  requested_garden_manager_id INT REFERENCES manager(manager_id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE driver_stg_assignments (
  assignment_id SERIAL PRIMARY KEY,
  driver_id INT NOT NULL REFERENCES driver(driver_id) ON DELETE CASCADE,
  stg_id INT NOT NULL REFERENCES stg(stg_id) ON DELETE CASCADE,
  manager_id INT NOT NULL REFERENCES manager(manager_id) ON DELETE CASCADE,
  status assignment_status_type_enum NOT NULL DEFAULT 'ACTIVE',
  assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  distance NUMERIC
);

-- A grower has at most one ACTIVE assignment, and any number of finished ones.
CREATE UNIQUE INDEX unique_active_stg ON driver_stg_assignments (stg_id) WHERE status = 'ACTIVE';

CREATE TABLE driver_routes (
  route_id SERIAL PRIMARY KEY,
  driver_id INT UNIQUE NOT NULL REFERENCES driver(driver_id) ON DELETE CASCADE,
  waypoint_order JSONB NOT NULL,
  geometry JSONB NOT NULL,
  distance_meters FLOAT NOT NULL,
  duration_seconds FLOAT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE daily_leaf_payloads (
  payload_id SERIAL PRIMARY KEY,
  assignment_id INT REFERENCES driver_stg_assignments(assignment_id) ON DELETE SET NULL,
  stg_id INT NOT NULL REFERENCES stg(stg_id) ON DELETE CASCADE,
  driver_id INT REFERENCES driver(driver_id) ON DELETE SET NULL,
  manager_id INT NOT NULL REFERENCES manager(manager_id) ON DELETE CASCADE,
  gross_weight NUMERIC(8, 2) NOT NULL CHECK (gross_weight > 0),
  net_weight NUMERIC(8, 2) NOT NULL CHECK (net_weight > 0 AND net_weight <= gross_weight),
  quality_grade quality_grade NOT NULL DEFAULT 'STANDARD',
  plucking_time TIMESTAMP NOT NULL,
  collected_at TIMESTAMP NOT NULL,
  status status NOT NULL DEFAULT 'IN_TRANSIT',
  verified_by_driver BOOLEAN NOT NULL DEFAULT FALSE,
  driver_gross_weight NUMERIC(8, 2),
  driver_net_weight NUMERIC(8, 2),
  CONSTRAINT daily_leaf_payloads_driver_weight_check CHECK (
    (driver_gross_weight IS NULL AND driver_net_weight IS NULL) OR
    (driver_gross_weight > 0 AND driver_net_weight > 0 AND driver_net_weight <= driver_gross_weight)
  )
);

COMMIT;