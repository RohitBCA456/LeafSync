CREATE TYPE quality_grade AS ENUM (
'FINE',
'FINE_PLUS',
'STANDARD'
);


CREATE TYPE status AS ENUM (
'IN_TRANSIT',
'COLLECTED',
'DELIVERED'
);

CREATE TABLE IF NOT EXISTS daily_leaf_payloads (
payload_id SERIAL PRIMARY KEY,
assignment_id INT REFERENCES driver_stg_assignments(assignment_id) ON DELETE SET NULL,
stg_id INT NOT NULL REFERENCES stg(stg_id) ON DELETE CASCADE,
driver_id INT NOT NULL REFERENCES driver(driver_id) ON DELETE SET NULL,
manager_id INT NOT NULL REFERENCES manager(manager_id) ON DELETE CASCADE,
gross_weight NUMERIC(8, 2) NOT NULL,
net_weight NUMERIC(8, 2) NOT NULL,
quality_grade quality_grade DEFAULT 'STANDARD'::quality_grade,
plucking_time TIMESTAMP WITHOUT TIME ZONE NOT NULL,
collected_at TIMESTAMP WITHOUT TIME ZONE NOT NULL,
status status DEFAULT 'IN_TRANSIT'::status
);